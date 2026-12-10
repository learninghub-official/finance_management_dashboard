/* Run: node --test     (Node 18+, no dependencies; auto-discovers *.test.js) */
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../finance-engine.js');

const acc = (id, type, opening, extra = {}) => ({ id, name: id, type, currency: 'INR', openingBalance: opening, includeInNetWorth: true, lastReconciledAt: null, ...extra });
const tx = (o) => ({ id: Math.random().toString(36).slice(2), date: '2026-11-10', category: 'x', ...o });
const ASOF = '2026-12-05';

/* ---------- accounts & balances ---------- */
test('balance = opening + income - expense per account; other accounts untouched', () => {
  const A = [acc('bank', 'bank', 1000), acc('cash', 'cash', 200)];
  const T = [tx({ type: 'income', accountId: 'bank', amount: 500 }), tx({ type: 'expense', accountId: 'bank', amount: 120.5 }), tx({ type: 'expense', accountId: 'cash', amount: 50 })];
  assert.equal(E.accountBalance(A[0], T), 1379.5);
  assert.equal(E.accountBalance(A[1], T), 150);
  assert.equal(E.totalBalance(A, T), 1529.5);
});
test('cents arithmetic: 0.1 + 0.2 is exactly 0.3', () => {
  const A = [acc('a', 'bank', 0.1)];
  assert.equal(E.accountBalance(A[0], [tx({ type: 'income', accountId: 'a', amount: 0.2 })]), 0.3);
});
test('future-dated transactions are ignored when asOf is given', () => {
  const a = acc('a', 'bank', 100);
  assert.equal(E.accountBalance(a, [tx({ type: 'income', accountId: 'a', amount: 50, date: '2027-01-01' })], ASOF), 100);
});
test('accounts in another currency are excluded from totals (no FX)', () => {
  const A = [acc('inr', 'bank', 1000), acc('usd', 'bank', 500, { currency: 'USD' })];
  assert.equal(E.totalBalance(A, [], { currency: 'INR' }), 1000);
});
test('includeInNetWorth=false leaves net worth and spendable money', () => {
  const A = [acc('mine', 'bank', 1000), acc('pool', 'bank', 900, { includeInNetWorth: false })];
  assert.equal(E.netWorth(A, [], []).netWorth, 1000);
  assert.equal(E.totalBalance(A, [], { spendableOnly: true }), 1000);
});
test('net worth subtracts debts', () => {
  assert.equal(E.netWorth([acc('a', 'bank', 5000)], [], [{ outstanding: 1500.25 }]).netWorth, 3499.75);
});

/* ---------- transfers & investments ---------- */
test('internal transfer moves money, total and net worth unchanged', () => {
  const A = [acc('bank', 'bank', 1000), acc('cash', 'cash', 0)];
  const T = [tx({ type: 'transfer', accountId: 'bank', toAccountId: 'cash', amount: 300 })];
  assert.equal(E.accountBalance(A[0], T), 700);
  assert.equal(E.accountBalance(A[1], T), 300);
  assert.equal(E.totalBalance(A, T), 1000);
  assert.equal(E.netWorth(A, T, []).netWorth, 1000);
});
test('transfers are never income or expense in monthly flow', () => {
  const T = [tx({ type: 'income', accountId: 'a', amount: 1000 }), tx({ type: 'expense', accountId: 'a', amount: 400 }),
    tx({ type: 'transfer', accountId: 'a', toAccountId: 'b', amount: 5000 })];
  const f = E.monthlyFlow(T, '2026-11');
  assert.equal(f.income, 1000); assert.equal(f.expense, 400); assert.equal(f.net, 600); assert.equal(f.transferVolume, 5000);
});
test('investment moves money to an investment account: not an expense, net worth unchanged, spendable falls', () => {
  const A = [acc('bank', 'bank', 10000), acc('mf', 'investment', 0)];
  const T = [tx({ type: 'investment', accountId: 'bank', toAccountId: 'mf', amount: 4000 })];
  assert.equal(E.monthlyFlow(T, '2026-11').expense, 0);
  assert.equal(E.monthlyFlow(T, '2026-11').investment, 4000);
  assert.equal(E.netWorth(A, T, []).netWorth, 10000);
  assert.equal(E.totalBalance(A, T, { spendableOnly: true }), 6000);
});
test('legacy "invest" type is treated as investment', () => {
  assert.equal(E.normType('invest'), 'investment');
  assert.equal(E.monthlyFlow([tx({ type: 'invest', accountId: 'a', amount: 10 })], '2026-11').investment, 10);
});
test('reconciliation adjustments change the balance but not income/expense', () => {
  const T = [tx({ type: 'income', accountId: 'a', amount: 25, adjustment: true })];
  assert.equal(E.accountBalance(acc('a', 'bank', 100), T), 125);
  assert.equal(E.monthlyFlow(T, '2026-11').income, 0);
});
test('validateTransaction guards transfers', () => {
  const A = [acc('a', 'bank', 0), acc('b', 'cash', 0), acc('u', 'bank', 0, { currency: 'USD' })];
  const base = { date: '2026-11-01', amount: 10, type: 'transfer', accountId: 'a', toAccountId: 'b' };
  assert.equal(E.validateTransaction(base, A), '');
  assert.match(E.validateTransaction({ ...base, toAccountId: 'a' }, A), /differ/);
  assert.match(E.validateTransaction({ ...base, toAccountId: 'zzz' }, A), /destination/);
  assert.match(E.validateTransaction({ ...base, toAccountId: 'u' }, A), /currenc/);
  assert.match(E.validateTransaction({ ...base, amount: 0 }, A), /amount/);
  assert.match(E.validateTransaction({ ...base, accountId: '' }, A), /account/);
  assert.equal(E.validateTransaction({ date: '2026-11-01', amount: 5, type: 'expense', accountId: 'a' }, A), '');
});

/* ---------- buckets / earmarks / reserve ---------- */
const funds = (o) => E.availableFunds({ asOf: ASOF, currency: 'INR', txs: [], earmarks: [], commitments: [], ...o });
test('earmarking creates no money and does not change total balance or net worth', () => {
  const A = [acc('bank', 'bank', 10000)];
  const em = [{ id: 'e1', bucket: 'travel', accountId: 'bank', amount: 3000 }];
  assert.equal(E.totalBalance(A, []), 10000);
  assert.equal(E.earmarkedBalance(A, [], em), 3000);
  assert.equal(E.netWorth(A, [], []).netWorth, 10000);
  assert.equal(funds({ accounts: A, earmarks: em }).availableToSpend, 7000);
});
test('an earmark is capped by the money in its account (cannot exceed the balance)', () => {
  const A = [acc('bank', 'bank', 1000)];
  const em = [{ id: 'e1', bucket: 'travel', accountId: 'bank', amount: 800 }, { id: 'e2', bucket: 'education', accountId: 'bank', amount: 800 }];
  const s = E.earmarkSummary(A, [], em);
  assert.equal(s.total, 1000); assert.deepEqual(s.clipped, ['e2']);
});
test('earmark on a missing or foreign-currency account counts for nothing', () => {
  const A = [acc('usd', 'bank', 500, { currency: 'USD' })];
  const f = funds({ accounts: A, earmarks: [{ id: 'e', bucket: 'other', accountId: 'usd', amount: 100 }] });
  assert.equal(f.earmarkedTotal, 0); assert.equal(f.spendable, 0);
});
test('per-bucket totals and protected emergency reserve', () => {
  const A = [acc('bank', 'bank', 100000)];
  const em = [{ id: '1', bucket: 'emergency', accountId: 'bank', amount: 60000 }, { id: '2', bucket: 'travel', accountId: 'bank', amount: 10000 }, { id: '3', bucket: 'travel', accountId: 'bank', amount: 5000 }];
  const s = E.earmarkSummary(A, [], em);
  assert.equal(s.byKind.travel, 15000); assert.equal(s.byKind.emergency, 60000); assert.equal(E.emergencyReserve(A, [], em), 60000);
});
test('available-to-spend: earmarks, commitments and reserve are each subtracted once', () => {
  const A = [acc('bank', 'bank', 100000)];
  const em = [{ id: '1', bucket: 'emergency', accountId: 'bank', amount: 60000 }, { id: '2', bucket: 'travel', accountId: 'bank', amount: 10000 }];
  const cm = [{ id: 'c', name: 'Rent', amount: 5000, dueDate: '2026-12-20' }];
  const f = funds({ accounts: A, earmarks: em, commitments: cm, reserveTarget: 80000 });
  assert.equal(f.uncommitted, 25000);          // 100k - 70k earmarked - 5k committed
  assert.equal(f.reserveShortfall, 20000);     // target 80k, only 60k earmarked
  assert.equal(f.availableToSpend, 5000);      // 25k free - 20k held for the unfunded reserve
  assert.equal(f.protectedReserve, 80000);     // 60k earmarked + 20k held back
});
test('no double subtraction when the emergency earmark already exceeds the target', () => {
  const A = [acc('bank', 'bank', 100000)];
  const f = funds({ accounts: A, earmarks: [{ id: '1', bucket: 'emergency', accountId: 'bank', amount: 60000 }], reserveTarget: 50000 });
  assert.equal(f.availableToSpend, 40000); assert.equal(f.protectedReserve, 60000);
});
test('available-to-spend never goes below zero; over-commitment is reported', () => {
  const f = funds({ accounts: [acc('bank', 'bank', 1000)], commitments: [{ id: 'c', amount: 4000, dueDate: '2026-12-10' }], reserveTarget: 0 });
  assert.equal(f.availableToSpend, 0); assert.equal(f.overCommitted, 3000);
});
test('investment accounts and excluded accounts are not spendable', () => {
  const A = [acc('bank', 'bank', 1000), acc('mf', 'investment', 9000), acc('pool', 'bank', 700, { includeInNetWorth: false })];
  assert.equal(funds({ accounts: A }).spendable, 1000);
});

/* ---------- commitments ---------- */
test('commitments: due within horizon or overdue count; paid and far-future do not', () => {
  const C = [{ amount: 100, dueDate: '2026-12-10' }, { amount: 200, dueDate: '2026-12-01' }, { amount: 400, dueDate: '2027-03-01' }, { amount: 800, dueDate: '2026-12-06', paid: true }];
  const r = E.upcomingCommitments(C, ASOF, 30);
  assert.equal(r.total, 300); assert.equal(r.overdue, 1);
  assert.equal(E.upcomingCommitments(C, ASOF, 120).total, 700);
});

/* ---------- affordability ---------- */
const base = (f, o = {}) => ({ income: 80000, expenses: 60000, essentials: 10000, emiTotal: 0, goals: [], now: new Date('2026-12-05'), funds: f, ...o });
const want = (price, o = {}) => ({ name: 'Item', price, kind: 'want', months: 4, ...o });

test('legacy path (no funds) is unchanged', () => {
  const r = E.evaluatePurchase({ ...base(undefined), liquid: 500000 }, want(60000));
  assert.equal(r.verdict, 'PAY_CASH');
  assert.equal(E.evaluatePurchase({ ...base(undefined), liquid: 20000 }, want(5000)).verdict, 'BUILD_EFUND_FIRST');
});
test('earmarked money is not free cash: a rich account that is fully earmarked cannot pay cash', () => {
  const A = [acc('bank', 'bank', 400000)];
  const f = funds({ accounts: A, earmarks: [{ id: '1', bucket: 'travel', accountId: 'bank', amount: 380000 }], reserveTarget: 60000 });
  const r = E.evaluatePurchase(base(f), want(50000));
  assert.notEqual(r.verdict, 'PAY_CASH');
  assert.equal(r.verdict, 'BUILD_EFUND_FIRST');
});
test('free money above the reserve pays cash', () => {
  const f = funds({ accounts: [acc('bank', 'bank', 400000)], reserveTarget: 60000 });
  const r = E.evaluatePurchase(base(f), want(50000));
  assert.equal(r.verdict, 'PAY_CASH'); assert.equal(r.calc.available_to_spend, 340000);
});
test('protected reserve is not spent without an explicit override', () => {
  const A = [acc('bank', 'bank', 100000)];
  const f = funds({ accounts: A, earmarks: [{ id: '1', bucket: 'emergency', accountId: 'bank', amount: 60000 }], reserveTarget: 60000 });
  assert.equal(f.availableToSpend, 40000);
  const no = E.evaluatePurchase(base(f), want(70000, { kind: 'need' }));
  assert.notEqual(no.verdict, 'PAY_FROM_RESERVE'); assert.notEqual(no.verdict, 'PAY_CASH');
  const yes = E.evaluatePurchase(base(f), want(70000, { kind: 'need', overrideProtected: true }));
  assert.equal(yes.verdict, 'PAY_FROM_RESERVE'); assert.equal(yes.calc.reserve_used, 30000);
});
test('override cannot touch other earmarks or commitments', () => {
  const A = [acc('bank', 'bank', 100000)];
  const f = funds({ accounts: A, earmarks: [{ id: '1', bucket: 'emergency', accountId: 'bank', amount: 20000 }, { id: '2', bucket: 'education', accountId: 'bank', amount: 70000 }], reserveTarget: 20000 });
  // free = 10k, emergency = 20k, so an override may use at most 30k
  assert.notEqual(E.evaluatePurchase(base(f), want(35000, { kind: 'need', overrideProtected: true })).verdict, 'PAY_FROM_RESERVE');
  assert.equal(E.evaluatePurchase(base(f), want(30000, { kind: 'need', overrideProtected: true })).verdict, 'PAY_FROM_RESERVE');
});
test('negative cash flow blocks wants but not needs', () => {
  const f = funds({ accounts: [acc('bank', 'bank', 900000)], reserveTarget: 60000 });
  const s = base(f, { income: 50000, expenses: 65000 });
  const w = E.evaluatePurchase(s, want(10000)); assert.equal(w.verdict, 'FIX_CASH_FLOW'); assert.equal(w.light, 'red');
  assert.equal(E.evaluatePurchase(s, want(10000, { kind: 'need' })).verdict, 'PAY_CASH');
});
test('commitments reduce what a purchase can use', () => {
  const A = [acc('bank', 'bank', 100000)];
  const f = funds({ accounts: A, commitments: [{ id: 'c', amount: 45000, dueDate: '2026-12-15' }], reserveTarget: 50000 });
  assert.equal(f.availableToSpend, 5000);
  assert.notEqual(E.evaluatePurchase(base(f), want(20000)).verdict, 'PAY_CASH');
});
test('monthly flow can be negative', () => {
  const f = E.monthlyFlow([tx({ type: 'income', accountId: 'a', amount: 100 }), tx({ type: 'expense', accountId: 'a', amount: 450 })], '2026-11');
  assert.equal(f.net, -350);
});

/* ---------- reconciliation ---------- */
test('reconcile: match, shortfall, surplus and bad input', () => {
  const a = acc('a', 'bank', 1000), T = [tx({ type: 'expense', accountId: 'a', amount: 100 })];
  assert.equal(E.reconcile(a, T, 900).matches, true);
  const lo = E.reconcile(a, T, 850); assert.equal(lo.difference, -50); assert.equal(lo.adjustment.type, 'expense'); assert.equal(lo.adjustment.amount, 50);
  const hi = E.reconcile(a, T, 925.5); assert.equal(hi.difference, 25.5); assert.equal(hi.adjustment.type, 'income');
  assert.ok(E.reconcile(a, T, '').error); assert.ok(E.reconcile(a, T, 'abc').error);
});
test('posting the suggested adjustment makes the account reconcile', () => {
  const a = acc('a', 'bank', 1000), r = E.reconcile(a, [], 1234.56);
  const T = [tx({ ...r.adjustment })];
  assert.equal(E.reconcile(a, T, 1234.56).matches, true);
});

/* ---------- migration ---------- */
const legacy = () => ({
  mode: 'guest', onboarded: true, profile: { currency: 'INR', net_income: 80000, rent: 20000, fixed_bills: [] },
  balances: { cash: 20000, savings: 150000, investments: [{ name: 'Index fund', type: 'equity', value: 100000 }] }, debts: [{ outstanding: 50000, emi: 3000 }],
  rules: { ...E.DEFAULT_RULES }, goals: [{ id: 'g1', name: 'Trip', target: 100000, saved: 20000, due: '2027-06-30', priority: 1 }],
  ledger: [{ id: 'l1', date: '2026-11-01', type: 'income', category: 'Salary', bucket: 'saving', amount: 80000, note: '' }, { id: 'l2', date: '2026-11-02', type: 'invest', category: 'SIP', bucket: 'saving', amount: 5000, note: '' }],
  ai: { enabled: false }, notes: 'keep me',
});
test('migration: legacy balances become accounts and the total is preserved to the paisa', () => {
  const old = legacy(), r = E.migrateState(old, { now: '2026-12-05T00:00:00Z' });
  assert.equal(r.ok, true); assert.equal(r.changed, true);
  const s = r.state;
  assert.equal(s.schemaVersion, 2);
  assert.equal(E.totalBalance(s.accounts, s.ledger), 20000 + 150000 + 100000 + 20000);
  assert.deepEqual(s.accounts.map((a) => a.type), ['cash', 'savings', 'investment', 'savings']);
  s.accounts.forEach((a) => ['id', 'name', 'type', 'currency', 'openingBalance', 'includeInNetWorth', 'lastReconciledAt'].forEach((k) => assert.ok(k in a, k)));
});
test('migration: legacy ledger rows do not change balances (no double counting)', () => {
  const s = E.migrateState(legacy()).state;
  assert.ok(s.ledger.every((r) => r.inOpening === true));
  assert.equal(E.accountBalance(s.accounts[0], s.ledger), 20000);
  assert.equal(E.monthlyFlow(s.ledger, '2026-11').income, 80000);   // reporting still works
});
test('migration: input is never mutated and every legacy field survives', () => {
  const old = legacy(), snapshot = JSON.stringify(old);
  const r = E.migrateState(old);
  assert.equal(JSON.stringify(old), snapshot);
  ['profile', 'balances', 'debts', 'goals', 'rules', 'ai', 'notes', 'mode', 'onboarded'].forEach((k) => assert.deepEqual(r.state[k], old[k], k));
  assert.equal(r.state.ledger.length, old.ledger.length);
  r.state.ledger.forEach((row, i) => { const { inOpening, ...rest } = row; assert.deepEqual(rest, old.ledger[i]); });
});
test('migration: ring-fences migrated goal savings so spendable money matches the legacy meaning', () => {
  const s = E.migrateState(legacy()).state;
  const f = E.availableFunds({ accounts: s.accounts, txs: s.ledger, earmarks: s.earmarks, commitments: s.commitments, asOf: ASOF, currency: 'INR', reserveTarget: 0 });
  assert.equal(f.spendable, 20000 + 150000 + 20000);
  assert.equal(f.availableToSpend, 170000);           // legacy "liquid" = cash + savings
  assert.equal(E.netWorth(s.accounts, s.ledger, s.debts).netWorth, 290000 - 50000);
});
test('migration is idempotent', () => {
  const once = E.migrateState(legacy()).state, twice = E.migrateState(once);
  assert.equal(twice.changed, false); assert.equal(twice.state, once);
});
test('migration: blank or odd legacy values become 0, never NaN', () => {
  const r = E.migrateState({ ...legacy(), balances: { cash: '', savings: 'abc', investments: null }, goals: [], ledger: undefined });
  assert.equal(r.ok, true); assert.equal(E.totalBalance(r.state.accounts, r.state.ledger), 0); assert.deepEqual(r.state.ledger, []);
});
test('migration fallback: newer data, garbage and exceptions return the original untouched', () => {
  const future = { schemaVersion: 99, x: 1 };
  assert.equal(E.migrateState(future).state, future); assert.equal(E.migrateState(future).ok, false);
  assert.equal(E.migrateState(null).ok, false); assert.equal(E.migrateState([]).ok, false);
  const bomb = {}; Object.defineProperty(bomb, 'balances', { get() { throw new Error('boom'); }, enumerable: true });
  const r = E.migrateState(bomb); assert.equal(r.ok, false); assert.equal(r.state, bomb); assert.match(r.warnings[0], /boom/);
});
test('migration: a legacy row later assigned an account still stays inside the opening balance', () => {
  const s = E.migrateState(legacy()).state;
  const edited = s.ledger.map((r) => ({ ...r, accountId: 'acc_cash' }));     // e.g. the user picks an account while editing the row
  assert.equal(E.accountBalance(s.accounts[0], edited), 20000);
  const fresh = [...edited, { id: 'n1', date: '2026-12-01', type: 'expense', category: 'Tea', amount: 40, accountId: 'acc_cash' }];
  assert.equal(E.accountBalance(s.accounts[0], fresh), 19960);                // new rows do count
});
