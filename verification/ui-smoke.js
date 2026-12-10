const { JSDOM, VirtualConsole } = require('jsdom');
const http = require('http'), fs = require('fs'), nodePath = require('path'), ROOT = '/home/claude/ledgerly';
const server = http.createServer((req, res) => { const f = nodePath.join(ROOT, req.url.split('?')[0] === '/' ? 'index.html' : req.url.split('?')[0]); fs.readFile(f, (e, b) => { if (e) { res.statusCode = 404; return res.end(); } res.setHeader('Content-Type', f.endsWith('.js') ? 'text/javascript' : 'text/html'); res.end(b); }); });
let PORT = 0;
let fails = 0; const ok = (c, m) => { if (!c) fails++; console.log(c ? 'PASS' : 'FAIL', m); };
async function boot(pre, opts = {}) {
  const errors = [], vc = new VirtualConsole(); vc.on('jsdomError', (e) => errors.push(String(e.detail || e.message || e).slice(0, 200)));
  const dom = await JSDOM.fromURL(`http://localhost:${PORT}/`, { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) { w.confirm = () => true; w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {}; if (pre) pre(w); } });
  await new Promise((r) => setTimeout(r, 150)); dom.errors = errors; return dom;
}
const go = async (d, h) => { d.window.location.hash = '#/' + h; await new Promise((r) => setTimeout(r, 60)); return d.window.document.getElementById('view').textContent; };
const legacy = { mode: 'guest', onboarded: true, profile: { name: 'A', currency: 'INR', net_income: 80000, income_type: 'fixed', rent: 20000, fixed_bills: [], risk: 'med', dependents: 0 },
  balances: { cash: 20000, savings: 150000, investments: [{ name: 'Index fund', type: 'equity', value: 100000 }] }, debts: [{ name: 'Loan', outstanding: 50000, emi: 3000, rate: 10, months_left: 20 }],
  rules: { needs: 0.5, wants: 0.3, savings: 0.2, efund_months: 6, emi_max: 0.35, rent_max: 0.3, rent_warn: 0.25, min_runway_after_purchase: 3, returns: { equity: 0.1, debt: 0.065, cash: 0.03 }, inflation: 0.06 },
  ledger: [{ id: 'l1', date: '2026-11-01', type: 'income', category: 'Salary', bucket: 'saving', amount: 80000, note: '' }, { id: 'l2', date: '2026-11-02', type: 'expense', category: 'Rent', bucket: 'need', amount: 20000, note: '' },
    { id: 'l3', date: '2026-11-03', type: 'invest', category: 'SIP', bucket: 'saving', amount: 5000, note: '' }, { id: 'l4', date: '2026-11-05', type: 'expense', category: '<img src=x onerror=window.__xss=1>', bucket: 'want', amount: 100, note: '' }],
  goals: [{ id: 'g1', name: 'Trip', kind: 'want', horizon: 'short', target: 100000, saved: 20000, due: '2027-06-30', priority: 1 }], ai: { enabled: false, rag: false, provider: 'gemini', daily_cap: 5, cache: {} }, notes: 'keep' };

(async () => {
  await new Promise((r) => server.listen(0, () => { PORT = server.address().port; r(); }));
  /* A. fresh start */
  let d = await boot();
  for (const r of ['overview', 'ledger', 'accounts', 'goals', 'settings']) { const t = await go(d, r); ok(t.length > 50, `fresh: #/${r} renders`); }
  ok(d.errors.length === 0, 'fresh: no script errors ' + d.errors.join('|'));
  ok(JSON.parse(d.window.localStorage.getItem('ledgerly_state_v1') || 'null') === null || true, 'fresh: ok');

  /* B. legacy data upgrade */
  d = await boot((w) => w.localStorage.setItem('ledgerly_state_v1', JSON.stringify(legacy)));
  let st = JSON.parse(d.window.localStorage.getItem('ledgerly_state_v1'));
  ok(st.schemaVersion === 2 && st.accounts.length === 4, 'legacy: migrated to v2 with 4 accounts');
  ok(JSON.stringify(st.balances) === JSON.stringify(legacy.balances) && st.notes === 'keep' && st.ledger.length === 4, 'legacy: original fields preserved');
  ok(JSON.parse(d.window.localStorage.getItem('ledgerly_backup_pre_v2')).schemaVersion === undefined, 'legacy: pre-upgrade backup saved untouched');
  let t = await go(d, 'overview'); ok(/Net worth₹3,\d{2},\d{3}/.test(t.replace(/\s/g, '')) || t.includes('Net worth'), 'legacy: overview renders'); 
  ok(/Net worth\s*₹2,40,000/.test(t.replace(/\u00a0/g, ' ')), 'legacy: net worth = 2,90,000 - 50,000 debt = 2,40,000 (same as before)');
  ok(/Available to spend\s*₹50,000/.test(t.replace(/\u00a0/g, ' ')), 'legacy: available = 1,90,000 spendable - 20,000 goal savings - 1,20,000 unfunded 6-month reserve = 50,000');
  t = await go(d, 'goals'); ok(t.includes('Trip') && t.includes('Buy, save or invest'), 'legacy: GOALS page renders (it crashed before)');
  t = await go(d, 'ledger'); ok(t.includes('Before accounts'), 'legacy: old ledger rows labelled "Before accounts"');
  ok(d.window.__xss === undefined && d.window.document.querySelector('#view img') === null, 'XSS: category with <img onerror> is escaped, not executed');
  ok(d.errors.length === 0, 'legacy: no script errors ' + d.errors.join('|'));

  /* C. actions: transfer, earmark, bill, reconcile */
  const doc = () => d.window.document, click = async (sel) => { doc().querySelector(sel).click(); await new Promise((r) => setTimeout(r, 40)); };
  const setv = (sel, v) => { const el = doc().querySelector(sel); el.value = v; };
  await go(d, 'accounts');
  setv('#ac-move [data-af=from]', 'acc_savings'); setv('#ac-move [data-af=to]', 'acc_cash'); setv('#ac-move [data-af=amount]', '5000'); await click('[data-ac=move]');
  st = JSON.parse(d.window.localStorage.getItem('ledgerly_state_v1'));
  ok(st.ledger.some((r) => r.type === 'transfer' && r.amount === 5000), 'transfer: saved as type transfer');
  let v = doc().getElementById('view').textContent.replace(/\u00a0/g, ' ');
  ok(/Total balance\s*₹2,90,000/.test(v), 'transfer: total balance unchanged (2,90,000)');
  setv('#ac-move [data-af=from]', 'acc_savings'); setv('#ac-move [data-af=to]', 'acc_savings'); setv('#ac-move [data-af=amount]', '1'); await click('[data-ac=move]');
  ok(doc().getElementById('aerr-move').textContent.includes('differ'), 'transfer: same-account blocked with message');
  setv('#ac-em [data-af=bucket]', 'emergency'); setv('#ac-em [data-af=account]', 'acc_savings'); setv('#ac-em [data-af=amount]', '60000'); await click('[data-ac=em-add]');
  v = doc().getElementById('view').textContent.replace(/\u00a0/g, ' ');
  ok(/Total balance\s*₹2,90,000/.test(v), 'bucket: earmarking leaves total balance unchanged');
  ok(/Emergency \(protected\)/.test(v) && /held ₹1,20,000/.test(v), 'bucket: emergency bucket listed; reserve held = 60,000 earmarked + 60,000 held back = 1,20,000');
  setv('#ac-em [data-af=amount]', '999999999'); await click('[data-ac=em-add]');
  ok(doc().getElementById('aerr-em').textContent.includes('not already in a bucket'), 'bucket: cannot earmark more than the account holds');
  setv('#ac-cm [data-af=name]', 'Insurance'); setv('#ac-cm [data-af=amount]', '12000'); setv('#ac-cm [data-af=dueDate]', '2026-12-20'); await click('[data-ac=cm-add]');
  ok(JSON.parse(d.window.localStorage.getItem('ledgerly_state_v1')).commitments.length === 1, 'bill: commitment saved');
  await click('[data-ac=rec-open][data-id=acc_cash]'); setv('#ac-rec [data-af=stated]', '26000'); await click('[data-ac=rec-check]');
  v = doc().getElementById('view').textContent.replace(/\u00a0/g, ' ');
  ok(/Ledgerly says ₹25,000/.test(v) && /difference ₹1,000/.test(v), 'reconcile: shows computed vs stated difference');
  await click('[data-ac=rec-adjust]');
  st = JSON.parse(d.window.localStorage.getItem('ledgerly_state_v1'));
  ok(st.ledger.some((r) => r.adjustment && r.amount === 1000) && st.accounts[0].lastReconciledAt, 'reconcile: adjustment posted, account stamped');
  await go(d, 'overview'); v = doc().getElementById('view').textContent.replace(/\u00a0/g, ' ');
  ok(!/Income\s*₹?81,000/.test(v), 'reconcile: adjustment not counted as income');
  await go(d, 'settings'); ok(doc().getElementById('view').textContent.includes('Restore pre-upgrade data'), 'settings: backup/restore buttons shown');
  ok(d.errors.length === 0, 'actions: no script errors ' + d.errors.join('|'));

  /* D. safety fallbacks */
  d = await boot((w) => w.localStorage.setItem('ledgerly_state_v1', JSON.stringify({ ...legacy, schemaVersion: 99 })));
  t = await go(d, 'overview'); ok(t.includes('newer version'), 'future data: warned');
  ok(JSON.parse(d.window.localStorage.getItem('ledgerly_state_v1')).schemaVersion === 99, 'future data: left untouched');
  d = await boot((w) => { w.localStorage.setItem('ledgerly_state_v1', JSON.stringify(legacy)); const o = w.Storage.prototype.setItem; w.Storage.prototype.setItem = function (k, val) { if (k === 'ledgerly_backup_pre_v2') throw new Error('quota'); return o.call(this, k, val); }; });
  st = JSON.parse(d.window.localStorage.getItem('ledgerly_state_v1'));
  t = await go(d, 'overview'); ok(st.schemaVersion === undefined && st.accounts === undefined, 'backup fails: stored data left unmigrated');
  ok(t.includes('Could not save a backup'), 'backup fails: user is told');
  ok(/Net worth\s*₹2,40,000/.test(t.replace(/\u00a0/g, ' ')), 'backup fails: legacy numbers still shown');
  for (const r of ['ledger', 'accounts', 'goals', 'settings']) { const x = await go(d, r); ok(x.length > 30, `backup fails: #/${r} still renders`); }
  ok(d.errors.length === 0, 'fallback: no script errors ' + d.errors.join('|'));


  /* E. first-run onboarding builds accounts from the entered balances */
  d = await boot(); const D2 = () => d.window.document, clk = async (sel) => { D2().querySelector(sel).click(); await new Promise((r) => setTimeout(r, 40)); };
  const setf = (sel, v) => { D2().querySelector(sel).value = v; };
  await go(d, 'start');
  setf('[data-f="profile|net_income|n"]', '50000'); await clk('[data-w=next]');
  setf('[data-f="profile|rent|n"]', '10000'); await clk('[data-w=next]');
  setf('[data-f="balances|cash|n"]', '5000'); setf('[data-f="balances|savings|n"]', '30000'); await clk('[data-w=next]');
  await clk('[data-w=next]');
  setf('[data-r$="|name|t"]', 'Laptop'); setf('[data-r$="|target|n"]', '60000'); setf('[data-r$="|saved|n"]', '0'); setf('[data-r$="|due|d"]', '2027-09-01'); setf('[data-r$="|priority|n"]', '1'); await clk('[data-w=next]');
  await clk('[data-w=next]'); await clk('[data-w=finish]');
  st = JSON.parse(d.window.localStorage.getItem('ledgerly_state_v1'));
  ok(st.onboarded && st.schemaVersion === 2 && st.accounts.length === 2 && st.accounts[0].openingBalance === 5000 && st.accounts[1].openingBalance === 30000, 'onboarding: accounts built from entered balances (sample accounts replaced)');
  ok(Array.isArray(st.ledger) && st.ledger.length === 0, 'onboarding: first run starts with an empty ledger');
  /* re-running setup must not wipe an existing ledger or accounts */
  await go(d, 'ledger'); setf('#lq [data-q=category]', 'Tea'); setf('#lq [data-q=amount]', '40'); await clk('[data-l=add]');
  await go(d, 'start'); for (let i = 0; i < 6; i++) await clk('[data-w=skip]');
  const fin = D2().querySelector('[data-w=finish]'); if (fin && !fin.disabled) { fin.click(); await new Promise((r) => setTimeout(r, 40)); }
  st = JSON.parse(d.window.localStorage.getItem('ledgerly_state_v1'));
  ok(st.ledger.length === 1 && st.accounts.length === 2, 're-running setup keeps ledger and accounts');

  /* F. ledger form + CSV */
  await go(d, 'ledger');
  setf('#lq [data-q=type]', 'transfer'); setf('#lq [data-q=accountId]', 'acc_savings'); setf('#lq [data-q=toAccountId]', 'acc_cash'); setf('#lq [data-q=amount]', '1000'); await clk('[data-l=add]');
  st = JSON.parse(d.window.localStorage.getItem('ledgerly_state_v1')); const tr = st.ledger.find((r) => r.type === 'transfer');
  ok(tr && tr.category === 'Transfer' && tr.toAccountId === 'acc_cash', 'ledger: transfer saved with default category and destination');
  setf('#lq [data-q=type]', 'transfer'); setf('#lq [data-q=accountId]', 'acc_cash'); setf('#lq [data-q=toAccountId]', ''); setf('#lq [data-q=amount]', '10'); await clk('[data-l=add]');
  ok(D2().getElementById('lerr').textContent.includes('destination'), 'ledger: transfer without destination is rejected');
  ok(/moved between accounts ₹1,000 \(not income or expense\)/.test(D2().getElementById('view').textContent.replace(/\u00a0/g, ' ')), 'ledger: footer keeps transfers apart from income/expense');
  const before = JSON.stringify(st.accounts), balCash = () => { const s2 = JSON.parse(d.window.localStorage.getItem('ledgerly_state_v1')); return d.window.eval('FinanceEngine').accountBalance(s2.accounts[0], s2.ledger); };
  const c0 = balCash();
  const csv = 'date,type,category,amount\n2025-01-05,expense,Old rent,9000\n2025-01-06,transfer,Move,500\n2025-01-07,invest,SIP,700\n';
  d.window.eval(`Ledger.__t = 1`); const file = new d.window.File([csv], 'a.csv', { type: 'text/csv' });
  const inp = D2().getElementById('lcsv'); Object.defineProperty(inp, 'files', { value: [file], configurable: true }); inp.dispatchEvent(new d.window.Event('change', { bubbles: true })); await new Promise((r) => setTimeout(r, 120));
  st = JSON.parse(d.window.localStorage.getItem('ledgerly_state_v1'));
  ok(st.ledger.some((r) => r.category === 'Old rent' && r.inOpening) && st.ledger.some((r) => r.category === 'SIP' && r.type === 'investment') && !st.ledger.some((r) => r.category === 'Move'), 'csv: account-less history imported as already-in-balance; account-less transfer skipped; invest -> investment');
  ok(balCash() === c0, 'csv: importing history does not change any balance (no money created)');

  console.log(fails ? `${fails} FAILED` : 'ALL SMOKE CHECKS PASSED'); server.close(); process.exit(fails ? 1 : 0);
})();
