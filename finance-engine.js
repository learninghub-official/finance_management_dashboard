/* finance-engine.js : pure, dependency-free. Educational planning only. */

const DEFAULT_RULES = {
  rent_max: 0.30, rent_warn: 0.25,
  needs: 0.5, wants: 0.3, savings: 0.2,
  efund_months: 6, emi_max: 0.35,
  min_runway_after_purchase: 3,        // months of essentials left after buying
  returns: { equity: 0.10, debt: 0.065, cash: 0.03 }, // annual
  inflation: 0.06,
  loan_premium: 0.06,                  // assumed loan rate = debt return + this
  commitment_horizon_days: 30,         // how far ahead known obligations are reserved
};

const r2 = (x) => Math.round(x * 100) / 100;
const div = (a, b) => (b > 0 ? a / b : 0);

/* ---------- basic ratios ---------- */
const rentRatio = (rent, income) => div(rent, income);
const efundMonths = (liquid, essentials) => div(liquid, essentials);
const savingsRate = (income, expenses) => div(income - expenses, income);
const emiRatio = (emiTotal, income) => div(emiTotal, income);

/** Needs/wants/savings actual % vs target. totals = {need, want, saving} in currency. */
function split(totals, income, rules = DEFAULT_RULES) {
  const a = { needs: div(totals.need, income), wants: div(totals.want, income), savings: div(totals.saving, income) };
  return { actual: a, flags: { needs_high: a.needs > rules.needs, wants_high: a.wants > rules.wants, savings_low: a.savings < rules.savings } };
}

/* ---------- time value ---------- */
function emi(P, annualRate, n) {
  const r = annualRate / 12;
  return r ? (P * r * (1 + r) ** n) / ((1 + r) ** n - 1) : P / n;
}
const fvLump = (P, annualRate, years) => P * (1 + annualRate) ** years;
function fvSip(monthly, annualRate, months) {
  const r = annualRate / 12;
  return r ? monthly * (((1 + r) ** months - 1) / r) : monthly * months;
}
const inflate = (target, rate, years) => target * (1 + rate) ** years;

/* ---------- sinking fund ---------- */
const sinkingMonthly = (target, saved, months) => (months > 0 ? Math.max(0, target - saved) / months : Math.max(0, target - saved));
const monthsToTarget = (target, saved, monthly) => (target <= saved ? 0 : monthly > 0 ? Math.ceil((target - saved) / monthly) : Infinity);
function monthsUntil(dateStr, now = new Date()) {
  const d = new Date(dateStr);
  return Math.max(0, (d.getFullYear() - now.getFullYear()) * 12 + d.getMonth() - now.getMonth());
}

/* ---------- main goal ---------- */
/** Main goal = lowest priority number among unfinished goals. */
function mainGoal(goals, now = new Date()) {
  const open = goals.filter((g) => g.saved < g.target).sort((a, b) => a.priority - b.priority);
  if (!open.length) return null;
  const g = open[0];
  return { ...g, monthly: sinkingMonthly(g.target, g.saved, monthsUntil(g.due, now)) };
}


/* ======================================================================
   Sprint 1: accounts, earmarks (money buckets), commitments, reconciliation.
   Every function is pure. Money is summed in integer cents, so 0.1 + 0.2 = 0.3.
   ====================================================================== */
const SCHEMA_VERSION = 2;
const ACCOUNT_TYPES = ['cash', 'bank', 'savings', 'investment', 'other'];
const SPENDABLE_TYPES = ['cash', 'bank', 'savings'];          // money you can actually spend
const EARMARK_KINDS = ['emergency', 'education', 'travel', 'investments', 'other'];
const TX_TYPES = ['income', 'expense', 'investment', 'transfer'];

const toCents = (x) => Math.round((Number(x) || 0) * 100);
const fromCents = (c) => c / 100;
const normType = (t) => (t === 'invest' ? 'investment' : t);   // legacy alias
const isSpendable = (a) => SPENDABLE_TYPES.includes(a.type);
const inBase = (a, currency) => !currency || !a.currency || a.currency === currency;
const counts = (a) => a.includeInNetWorth !== false;           // false = not "my" money

/** Signed effect (cents) of one transaction on one account. Legacy rows (inOpening) are already inside openingBalance. */
function txDelta(tx, accountId) {
  if (!tx || tx.inOpening) return 0;
  const c = toCents(tx.amount), t = normType(tx.type);
  if (!(c > 0)) return 0;
  if (t === 'income') return tx.accountId === accountId ? c : 0;
  if (t === 'expense') return tx.accountId === accountId ? -c : 0;
  if (t === 'transfer' || t === 'investment') {                 // money moves; it is not earned or spent
    let d = 0;
    if (tx.accountId === accountId) d -= c;
    if (tx.toAccountId && tx.toAccountId === accountId) d += c;
    return d;
  }
  return 0;
}
function accountBalanceCents(account, txs, asOf) {
  let c = toCents(account.openingBalance);
  for (const tx of txs || []) { if (asOf && tx.date > asOf) continue; c += txDelta(tx, account.id); }
  return c;
}
const accountBalance = (account, txs, asOf) => fromCents(accountBalanceCents(account, txs, asOf));
function accountBalances(accounts, txs, asOf) {
  const o = {}; (accounts || []).forEach((a) => { o[a.id] = accountBalance(a, txs, asOf); }); return o;
}
/** o = { currency, spendableOnly, netWorthOnly, asOf }. Accounts in another currency are skipped (no FX in Sprint 1). */
function totalBalance(accounts, txs, o = {}) {
  let c = 0;
  for (const a of accounts || []) {
    if (!inBase(a, o.currency)) continue;
    if (o.spendableOnly && !isSpendable(a)) continue;
    if ((o.netWorthOnly || o.spendableOnly) && !counts(a)) continue;
    c += accountBalanceCents(a, txs, o.asOf);
  }
  return fromCents(c);
}

/** Earmarks reserve part of an existing account balance. They never add money: each one is capped by what is left in its account. */
function effectiveEarmarks(earmarks, balances) {
  const left = {};
  Object.keys(balances).forEach((id) => { left[id] = Math.max(0, toCents(balances[id])); });
  return (earmarks || []).map((e) => {
    const want = Math.max(0, toCents(e.amount)), have = left[e.accountId] || 0, got = Math.min(want, have);
    left[e.accountId] = have - got;
    return { ...e, effective: fromCents(got), clipped: got < want };
  });
}
/** accounts: the ones in scope. Returns totals; onSpendable is the part that reduces spendable money. */
function earmarkSummary(accounts, txs, earmarks, asOf) {
  const bal = accountBalances(accounts, txs, asOf), byId = {}; accounts.forEach((a) => { byId[a.id] = a; });
  const rows = effectiveEarmarks(earmarks, bal), byKind = {}; EARMARK_KINDS.forEach((k) => { byKind[k] = 0; });
  let total = 0, onSp = 0, emOnSp = 0; const clipped = [];
  rows.forEach((e) => {
    const c = toCents(e.effective), k = EARMARK_KINDS.includes(e.bucket) ? e.bucket : 'other';
    total += c; byKind[k] = toCents(byKind[k]) + c; byKind[k] = fromCents(byKind[k]);
    if (byId[e.accountId] && isSpendable(byId[e.accountId])) { onSp += c; if (k === 'emergency') emOnSp += c; }
    if (e.clipped) clipped.push(e.id);
  });
  return { rows, byKind, total: fromCents(total), onSpendable: fromCents(onSp), emergencyOnSpendable: fromCents(emOnSp), clipped };
}
const earmarkedBalance = (accounts, txs, earmarks, asOf) => earmarkSummary(accounts, txs, earmarks, asOf).total;
const emergencyReserve = (accounts, txs, earmarks, asOf) => earmarkSummary(accounts, txs, earmarks, asOf).byKind.emergency;

const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Known obligations: unpaid items due by asOf + horizon (overdue ones included). Deterministic: dates are plain ISO strings. */
function upcomingCommitments(commitments, asOf, horizonDays = 30) {
  const end = addDays(asOf, horizonDays);
  const items = (commitments || []).filter((c) => !c.paid && +c.amount > 0 && c.dueDate && c.dueDate <= end);
  return { total: fromCents(items.reduce((t, c) => t + toCents(c.amount), 0)), items, overdue: items.filter((c) => c.dueDate < asOf).length };
}

/** Splits free money into "available" and "held back for the emergency reserve". The emergency earmark is already out of
    `uncommitted`, so only the unfunded part of the target is held back: nothing is subtracted twice. */
function applyReserve(uncommitted, emergency, target) {
  const free = Math.max(0, uncommitted), shortfall = Math.max(0, target - emergency), held = Math.min(shortfall, free);
  return { availableToSpend: free - held, protectedReserve: emergency + held, reserveCovered: emergency + free, reserveGap: Math.max(0, target - (emergency + free)) };
}
/** One call for every "how much can I spend" number. */
function availableFunds({ accounts, txs, earmarks, commitments, asOf, currency, reserveTarget = 0, horizonDays = 30 }) {
  const scope = (accounts || []).filter((a) => inBase(a, currency) && counts(a));
  const excluded = (accounts || []).filter((a) => !scope.includes(a)).map((a) => a.id);
  const spendable = totalBalance(scope, txs, { spendableOnly: true, asOf });
  const em = earmarkSummary(scope, txs, earmarks, asOf), cm = upcomingCommitments(commitments, asOf, horizonDays);
  const uncommitted = fromCents(toCents(spendable) - toCents(em.onSpendable) - toCents(cm.total));
  const r = applyReserve(uncommitted, em.emergencyOnSpendable, reserveTarget);
  return {
    spendable, earmarkedTotal: em.total, earmarkedOnSpendable: em.onSpendable, byKind: em.byKind, clippedEarmarks: em.clipped,
    emergencyReserve: em.emergencyOnSpendable, commitments: cm.total, commitmentsOverdue: cm.overdue, uncommitted, overCommitted: Math.max(0, -uncommitted),
    reserveTarget: r2(reserveTarget), reserveShortfall: r2(Math.max(0, reserveTarget - em.emergencyOnSpendable)),
    availableToSpend: r2(r.availableToSpend), protectedReserve: r2(r.protectedReserve), reserveCovered: r2(r.reserveCovered), reserveGap: r2(r.reserveGap), excludedAccounts: excluded,
  };
}

/** Net worth = counted accounts minus debts. Earmarks and transfers never change it. */
function netWorth(accounts, txs, debts, o = {}) {
  const assets = totalBalance(accounts, txs, { currency: o.currency, netWorthOnly: true, asOf: o.asOf });
  const liabilities = fromCents((debts || []).reduce((t, d) => t + toCents(d.outstanding), 0));
  return { assets, liabilities, netWorth: fromCents(toCents(assets) - toCents(liabilities)) };
}

/** Month cash flow ("YYYY-MM"). Transfers are never income or expense; investments are saving, not spending; adjustments are ignored. */
function monthlyFlow(txs, ym) {
  const c = { income: 0, expense: 0, investment: 0, transfer: 0 };
  (txs || []).forEach((t) => { if (t.adjustment || !String(t.date).startsWith(ym)) return; const k = normType(t.type); if (k in c) c[k] += toCents(t.amount); });
  return { income: fromCents(c.income), expense: fromCents(c.expense), investment: fromCents(c.investment), transferVolume: fromCents(c.transfer), net: fromCents(c.income - c.expense) };
}

/** Compare the computed balance with a statement balance. If they differ, `adjustment` is the entry that would close the gap. */
function reconcile(account, txs, statedBalance, asOf) {
  if (statedBalance === '' || statedBalance == null || !Number.isFinite(Number(statedBalance))) return { error: 'Enter the balance shown by your bank or wallet.' };
  const cc = accountBalanceCents(account, txs, asOf), dc = toCents(statedBalance) - cc;
  return { computed: fromCents(cc), stated: fromCents(toCents(statedBalance)), difference: fromCents(dc), matches: dc === 0,
    adjustment: dc === 0 ? null : { type: dc > 0 ? 'income' : 'expense', amount: fromCents(Math.abs(dc)), accountId: account.id, adjustment: true, category: 'Reconciliation adjustment' } };
}

/** '' when valid, otherwise a message. Used by the UI before anything is saved. */
function validateTransaction(tx, accounts) {
  const t = normType(tx.type), byId = (id) => (accounts || []).find((a) => a.id === id);
  if (!TX_TYPES.includes(t)) return 'Unknown transaction type.';
  if (!tx.date) return 'Enter a date.';
  if (!(+tx.amount > 0)) return 'Enter an amount above 0.';
  const from = byId(tx.accountId);
  if (!from) return 'Choose an account.';
  if (t === 'transfer' || t === 'investment') {
    const to = byId(tx.toAccountId);
    if (!to) return 'Choose a destination account.';
    if (to.id === from.id) return 'Source and destination accounts must differ.';
    if (to.currency !== from.currency) return 'Moving money between currencies is not supported yet.';
  }
  return '';
}

/* ---------- migration: v1 (balances + ledger) -> v2 (accounts, earmarks, commitments) ----------
   Pure and non-destructive: the input is never touched, every legacy field is kept, nothing is written anywhere.
   Returns { state, changed, ok, warnings }. On any doubt it returns the ORIGINAL object with ok:false. */
function migrateState(old, o = {}) {
  const fail = (w) => ({ state: old, changed: false, ok: false, warnings: [w] });
  if (!old || typeof old !== 'object' || Array.isArray(old)) return fail('Not a Ledgerly state object');
  try {
    const v = old.schemaVersion || 1;
    if (v > SCHEMA_VERSION) return fail('Data comes from a newer version of Ledgerly');
    if (v === SCHEMA_VERSION && Array.isArray(old.accounts)) return { state: old, changed: false, ok: true, warnings: [] };
    const s = JSON.parse(JSON.stringify(old)), b = s.balances || {}, cur = (s.profile && s.profile.currency) || 'INR';
    const accounts = [], num = (x) => (Number.isFinite(+x) ? r2(+x) : 0);
    const add = (id, name, type, bal) => accounts.push({ id, name, type, currency: cur, openingBalance: num(bal), includeInNetWorth: true, lastReconciledAt: null });
    add('acc_cash', 'Cash', 'cash', b.cash); add('acc_savings', 'Savings', 'savings', b.savings);
    (Array.isArray(b.investments) ? b.investments : []).forEach((x, i) => add('acc_inv_' + (i + 1), (x && x.name) || 'Investment ' + (i + 1), 'investment', x && x.value));
    const earmarks = Array.isArray(s.earmarks) ? s.earmarks : [];
    // Legacy net worth added goals[].saved on top of cash and savings. Keep that money visible, and ring-fenced so it is not "spendable".
    const goalsSaved = (Array.isArray(s.goals) ? s.goals : []).reduce((t, g) => t + toCents(g && g.saved), 0);
    if (goalsSaved > 0) {
      add('acc_goals', 'Goal savings (migrated)', 'savings', fromCents(goalsSaved));
      earmarks.push({ id: 'em_migrated_goals', bucket: 'other', accountId: 'acc_goals', amount: fromCents(goalsSaved), label: 'Saved toward goals' });
    }
    // Old ledger rows never changed any balance: they are already inside the opening balances.
    s.ledger = (Array.isArray(s.ledger) ? s.ledger : []).map((r) => (r && r.accountId === undefined && r.inOpening === undefined ? { ...r, inOpening: true } : r));
    const legacy = toCents(b.cash) + toCents(b.savings) + (Array.isArray(b.investments) ? b.investments : []).reduce((t, x) => t + toCents(x && x.value), 0) + goalsSaved;
    const after = accounts.reduce((t, a) => t + accountBalanceCents(a, s.ledger), 0);
    if (after !== legacy) return fail('Migration check failed: balances did not add up (' + fromCents(after) + ' vs ' + fromCents(legacy) + ')');
    Object.assign(s, { schemaVersion: SCHEMA_VERSION, accounts, earmarks, commitments: Array.isArray(s.commitments) ? s.commitments : [],
      migration: { from: v, at: o.now || new Date().toISOString() } });
    return { state: s, changed: true, ok: true, warnings: [] };
  } catch (e) { return fail('Migration error: ' + (e && e.message)); }
}

/* ---------- purchase decision ----------
 s    = { income, expenses, essentials, goals, rules?, now?, emiTotal,
          funds?  (result of availableFunds: earmarks and commitments already removed),
          liquid? (legacy: used only when funds is absent; then nothing is earmarked) }
 item = { name, price, kind: 'need'|'want', months, overrideProtected? }  months = when you want it
 Money that is earmarked or committed is never free cash. The emergency reserve is only touched when overrideProtected is true.
 Priority order: efund -> cash flow -> main goal -> cash -> sinking -> EMI -> defer */
function evaluatePurchase(s, item) {
  const rules = s.rules || DEFAULT_RULES, now = s.now || new Date();
  const surplus = s.income - s.expenses;
  const mg = mainGoal(s.goals || [], now);
  const mgMonthly = mg ? mg.monthly : 0;
  const freeSurplus = surplus - mgMonthly;                       // what's left after main goal
  const target = rules.efund_months * s.essentials;
  const emergency = s.funds ? s.funds.emergencyReserve : 0;
  const uncommitted = s.funds ? s.funds.uncommitted : s.liquid;  // spendable minus earmarks minus commitments
  const rv = applyReserve(uncommitted, emergency, target);
  const efundNow = efundMonths(rv.reserveCovered, s.essentials);
  const efundGap = rv.reserveGap;
  const excessCash = rv.availableToSpend;                        // above the reserve, unearmarked, uncommitted
  const runwayAfter = efundMonths(rv.reserveCovered - item.price, s.essentials);
  const overridePool = Math.max(0, uncommitted) + emergency;     // what an explicit override may use: never other earmarks or commitments

  const sink = sinkingMonthly(item.price, 0, item.months);
  const sinkMonthsAtFree = monthsToTarget(item.price, 0, freeSurplus);
  const loanMonths = Math.max(item.months, 12);
  const loanRate = rules.returns.debt + (rules.loan_premium ?? 0.06);   // assumed loan rate
  const e = emi(item.price, loanRate, loanMonths);
  const emiAfter = emiRatio(s.emiTotal + e, s.income);
  const years = item.months / 12;
  const vehicle = item.months >= 60 ? 'equity' : item.months >= 36 ? 'debt' : 'cash';
  const reserveUsed = Math.max(0, item.price - excessCash);
  const calc = {
    surplus: r2(surplus), main_goal: mg && mg.name, main_goal_monthly: r2(mgMonthly), free_surplus: r2(freeSurplus),
    sinking_monthly: r2(sink), sinking_months_at_free_surplus: sinkMonthsAtFree,
    emi: r2(e), emi_extra_cost: r2(e * loanMonths - item.price), emi_ratio_after: r2(emiAfter),
    invest_fv: r2(fvLump(item.price, rules.returns[vehicle], years)), vehicle,
    efund_months: r2(efundNow), runway_after_cash_buy: r2(runwayAfter),
    available_to_spend: r2(excessCash), protected_reserve: r2(rv.protectedReserve), reserve_used: r2(reserveUsed),
  };

  const out = (verdict, light, why) => ({ verdict, light, why, calc });
  const isWant = item.kind === 'want';

  if (item.overrideProtected && item.price > excessCash && item.price <= overridePool)
    return out('PAY_FROM_RESERVE', 'amber', `Override: this uses ${r2(reserveUsed)} of your protected emergency reserve. Earmarked buckets and upcoming bills stay untouched. Rebuild the reserve soon.`);
  if (efundGap > 0 && isWant) return out('BUILD_EFUND_FIRST', 'red', `Emergency fund is ${r2(efundNow)} of ${rules.efund_months} months (short by ${r2(efundGap)}).`);
  if (surplus < 0 && isWant) return out('FIX_CASH_FLOW', 'red', `You spend ${r2(-surplus)} more than you earn each month. Fix the monthly gap before adding a want.`);
  if (mg && mgMonthly > surplus) return out('MAIN_GOAL_FIRST', 'red', `Main goal \"${mg.name}\" needs ${r2(mgMonthly)}/mo but surplus is ${r2(surplus)}.`);
  if (item.price <= excessCash && runwayAfter >= rules.min_runway_after_purchase)
    return out('PAY_CASH', 'green', 'Affordable from cash above your emergency fund; main goal unaffected.');
  if (sink <= freeSurplus && freeSurplus > 0)
    return out(item.months >= 60 ? 'INVEST_FOR_IT' : 'SINKING_FUND', 'green', `Save ${r2(sink)}/mo; fits in free surplus ${r2(freeSurplus)} after main goal.`);
  if (!isWant && emiAfter <= rules.emi_max)
    return out('EMI', 'amber', `Need item; EMI ${r2(e)}/mo keeps debt at ${r2(emiAfter * 100)}% of income.`);
  return out('DEFER', 'red', `Needs ${r2(sink)}/mo but free surplus is ${r2(freeSurplus)}. Extend the date (earliest ~${sinkMonthsAtFree} months).`);
}

const FinanceEngine = { DEFAULT_RULES, SCHEMA_VERSION, ACCOUNT_TYPES, SPENDABLE_TYPES, EARMARK_KINDS, TX_TYPES,
  rentRatio, efundMonths, savingsRate, emiRatio, split, emi, fvLump, fvSip, inflate, sinkingMonthly, monthsToTarget, monthsUntil, mainGoal, evaluatePurchase,
  normType, txDelta, accountBalance, accountBalances, totalBalance, effectiveEarmarks, earmarkSummary, earmarkedBalance, emergencyReserve,
  upcomingCommitments, applyReserve, availableFunds, netWorth, monthlyFlow, reconcile, validateTransaction, migrateState };
if (typeof module !== 'undefined') module.exports = FinanceEngine;

/* ---------- tests: run with `node finance-engine.js` ---------- */
if (typeof require !== 'undefined' && require.main === module) {
  const E = FinanceEngine, now = new Date('2026-01-15');
  const near = (a, b, t = 0.01) => Math.abs(a - b) <= t;
  const base = { income: 80000, expenses: 60000, essentials: 38000, liquid: 100000, emiTotal: 0, now,
    goals: [{ name: 'Home down payment', target: 600000, saved: 0, due: '2027-01-15', priority: 1 }] };
  const tests = [
    ['rent ratio 24k/80k = 0.30', () => near(E.rentRatio(24000, 80000), 0.3)],
    ['efund 114k/38k = 3 months', () => near(E.efundMonths(114000, 38000), 3)],
    ['savings rate 20k/80k = 0.25', () => near(E.savingsRate(80000, 60000), 0.25)],
    ['split flags wants_high', () => E.split({ need: 38000, want: 30000, saving: 12000 }, 80000).flags.wants_high === true],
    ['EMI 100k@12%/12m ~ 8884.88', () => near(E.emi(100000, 0.12, 12), 8884.88)],
    ['FV lump 10k@10%/2y = 12100', () => near(E.fvLump(10000, 0.1, 2), 12100)],
    ['FV SIP 0% = monthly*n', () => E.fvSip(1000, 0, 12) === 12000],
    ['sinking 60k in 4m = 15000', () => E.sinkingMonthly(60000, 0, 4) === 15000],
    ['months to target 50k @5k = 10', () => E.monthsToTarget(50000, 0, 5000) === 10],
    ['main goal monthly = 600k/12 = 50000', () => E.mainGoal(base.goals, now).monthly === 50000],
    ['want blocked: efund low', () => E.evaluatePurchase({ ...base, liquid: 100000 }, { name: 'Phone', price: 60000, kind: 'want', months: 4 }).verdict === 'MAIN_GOAL_FIRST' || E.evaluatePurchase(base, { name: 'Phone', price: 60000, kind: 'want', months: 4 }).verdict === 'BUILD_EFUND_FIRST'],
    ['rich cash -> PAY_CASH', () => E.evaluatePurchase({ ...base, liquid: 500000, goals: [{ name: 'Trip', target: 120000, saved: 0, due: '2027-01-15', priority: 1 }] }, { name: 'Phone', price: 60000, kind: 'want', months: 4 }).verdict === 'PAY_CASH'],
    ['main goal too big -> MAIN_GOAL_FIRST', () => E.evaluatePurchase({ ...base, liquid: 500000 }, { name: 'Phone', price: 60000, kind: 'want', months: 4 }).verdict === 'MAIN_GOAL_FIRST'],
  ];
  let fail = 0;
  tests.forEach(([n, f]) => { const ok = f(); if (!ok) fail++; console.log(ok ? 'PASS' : 'FAIL', n); });
  console.log(fail ? `${fail} failed` : 'All passed');
}
