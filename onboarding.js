/* onboarding.js : 6-step wizard + editable summary. Needs: store, render, FinanceEngine (globals). */
const Wizard = (() => {
  const pct = (x) => Math.round(x * 1000) / 10 + '%';
  const sum = (a, k) => a.reduce((t, x) => t + (+x[k] || 0), 0);
  const num = (v) => v !== '' && v != null && !isNaN(v);
  const at = (d, o) => (o ? d[o] : d);

  /* Field = [obj, key, label, type, options]  types: n number, p percent, t text, d date, s select
     List col = [key, label, type, options] */
  const STEPS = [
    { t: 'Income', f: [['profile', 'net_income', 'Net monthly income (take-home)', 'n'], ['profile', 'income_type', 'Income type', 's', ['fixed', 'variable']]] },
    { t: 'Rent & fixed bills', f: [['profile', 'rent', 'Monthly rent (0 if none)', 'n']],
      list: { obj: 'profile', key: 'fixed_bills', add: 'Add bill', cols: [['name', 'Bill', 't'], ['amount', 'Amount per month', 'n']] } },
    { t: 'Cash, savings & investments', f: [['balances', 'cash', 'Cash and bank balance', 'n'], ['balances', 'savings', 'Savings (FD, savings account)', 'n']],
      list: { obj: 'balances', key: 'investments', add: 'Add investment', cols: [['name', 'Name', 't'], ['value', 'Current value', 'n'], ['type', 'Type', 's', ['equity', 'debt', 'gold', 'other']]] } },
    { t: 'Debts & EMIs', list: { key: 'debts', add: 'Add debt', cols: [['name', 'Debt', 't'], ['outstanding', 'Outstanding', 'n'], ['emi', 'EMI per month', 'n'], ['rate', 'Interest per year %', 'p'], ['months_left', 'Months left', 'n']] } },
    { t: 'Goals', list: { key: 'goals', add: 'Add goal', min: 1, cols: [['name', 'Goal', 't'], ['target', 'Target amount', 'n'], ['saved', 'Saved so far', 'n'], ['due', 'Target date', 'd'], ['kind', 'Type', 's', ['need', 'want']], ['priority', 'Priority (1 = main goal)', 'n']] } },
    { t: 'Preferences', f: [['profile', 'risk', 'Risk preference', 's', ['low', 'med', 'high']], ['rules', 'rent_max', 'Max rent share of income %', 'p'],
      ['rules', 'efund_months', 'Emergency fund (months of essentials)', 'n'], ['rules', 'emi_max', 'Max EMI share of income %', 'p'],
      ['rules', 'needs', 'Needs %', 'p'], ['rules', 'wants', 'Wants %', 'p'], ['rules', 'savings', 'Savings and investing %', 'p']] },
  ];
  const SUMMARY = STEPS.length;

  let W = null; // { i: step, d: draft, err: [], ret: returning to summary }
  const draft = () => {
    const d = JSON.parse(JSON.stringify(store.get()));
    if (!d.onboarded) { // don't present sample numbers as the user's own
      Object.assign(d.profile, { net_income: '', rent: '', fixed_bills: [] });
      Object.assign(d.balances, { cash: '', savings: '', investments: [] });
      d.debts = []; d.goals = [];
    }
    return d;
  };
  const lst = (st) => at(W.d, st.list.obj)[st.list.key];
  const newRow = (st, n) => Object.fromEntries(st.list.cols.map(([k, , t, o]) => [k, t === 's' ? o[0] : k === 'priority' ? n + 1 : '']));

  /* ---------- validation: every required input, tagged with its step ---------- */
  function issues(d) {
    const m = [], add = (s, t) => m.push({ s, t }), p = d.profile, b = d.balances, r = d.rules;
    if (!(p.net_income > 0)) add(0, 'Net monthly income');
    if (!num(p.rent)) add(1, 'Monthly rent (enter 0 if none)');
    if (p.fixed_bills.some((x) => !x.name || !num(x.amount))) add(1, 'Each bill needs a name and amount');
    if (!num(b.cash)) add(2, 'Cash balance');
    if (!num(b.savings)) add(2, 'Savings balance');
    if (b.investments.some((x) => !x.name || !num(x.value))) add(2, 'Each investment needs a name and value');
    if (d.debts.some((x) => !x.name || !(x.emi > 0))) add(3, 'Each debt needs a name and EMI');
    if (!d.goals.length) add(4, 'At least one goal');
    d.goals.forEach((g) => { if (!g.name || !(g.target > 0) || !g.due || !(g.priority >= 1)) add(4, `Goal "${g.name || 'unnamed'}" needs a name, target, date and priority`); });
    if (!(r.efund_months > 0)) add(5, 'Emergency fund months');
    if (Math.abs(r.needs + r.wants + r.savings - 1) > 0.005) add(5, 'Needs + wants + savings must total 100%');
    return m;
  }

  /* ---------- read inputs from the DOM into the draft ---------- */
  const val = (el, t) => (t === 'p' ? (el.value === '' ? '' : +el.value / 100) : t === 'n' ? (el.value === '' ? '' : +el.value) : el.value.trim());
  function pull() {
    const st = STEPS[W.i];
    document.querySelectorAll('#wz [data-f]').forEach((el) => { const [o, k, t] = el.dataset.f.split('|'); W.d[o][k] = val(el, t); });
    if (st.list) document.querySelectorAll('#wz [data-r]').forEach((el) => { const [i, k, t] = el.dataset.r.split('|'); lst(st)[i][k] = val(el, t); });
  }
  const prune = (st) => { // drop fully blank list rows
    if (!st.list) return;
    const c = st.list.cols[1][0], o = at(W.d, st.list.obj);
    o[st.list.key] = o[st.list.key].filter((r) => r.name || r[c] !== '');
  };

  /* ---------- views ---------- */
  const ctl = (attr, v, t, opts) => {
    if (t === 's') return `<select ${attr}>${opts.map((o) => `<option ${o === v ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
    const shown = t === 'p' && v !== '' ? +(v * 100).toFixed(2) : v;
    const kind = t === 'd' ? 'date' : t === 't' ? 'text' : 'number" min="0" step="any" inputmode="decimal';
    return `<input ${attr} type="${kind}" value="${esc(shown)}">`;
  };
  const stepView = () => {
    const st = STEPS[W.i];
    let h = `<p class="sub">Step ${W.i + 1} of ${SUMMARY}</p><h2 tabindex="-1">${st.t}</h2>`;
    (st.f || []).forEach(([o, k, l, t, opts]) => { h += `<label class="fld">${l}${ctl(`data-f="${o}|${k}|${t}"`, W.d[o][k], t, opts)}</label>`; });
    if (st.list) {
      const L = lst(st);
      if (st.list.min && !L.length) L.push(newRow(st, 0));
      L.forEach((r, i) => { h += `<div class="rowg">${st.list.cols.map(([k, l, t, o]) => `<label class="fld">${l}${ctl(`data-r="${i}|${k}|${t}"`, r[k], t, o)}</label>`).join('')}<button data-w="del" data-i="${i}">Remove</button></div>`; });
      h += `<button data-w="add">${st.list.add}</button>`;
    }
    if (W.err.length) h += `<ul class="err" role="alert">${W.err.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`;
    return h + `<div class="row">${W.i > 0 || W.ret ? '<button data-w="back">Back</button>' : ''}<button data-w="skip">Skip</button>
      <button class="primary" data-w="next">${W.ret ? 'Save' : W.i === SUMMARY - 1 ? 'Review' : 'Next'}</button></div>`;
  };
  function summaryView() {
    const d = W.d, p = d.profile, b = d.balances, r = d.rules, m = issues(d);
    const bills = sum(p.fixed_bills, 'amount'), liquid = (+b.cash || 0) + (+b.savings || 0), ess = (+p.rent || 0) + bills;
    const body = [
      `${inr(p.net_income)} per month, ${p.income_type}`,
      `Rent ${inr(p.rent)}, other bills ${inr(bills)} (${p.fixed_bills.length})`,
      `Cash ${inr(b.cash)}, savings ${inr(b.savings)}, investments ${inr(sum(b.investments, 'value'))}` + (ess > 0 ? `<br>Emergency fund now: ${FinanceEngine.efundMonths(liquid, ess).toFixed(1)} months of rent and bills` : ''),
      d.debts.length ? `${d.debts.length} debt(s), EMIs ${inr(sum(d.debts, 'emi'))} per month` : 'No debts',
      d.goals.map((g) => `${esc(g.name)}: ${inr(g.target)} by ${esc(g.due)} (priority ${g.priority})`).join('<br>') || 'None yet',
      `Risk ${p.risk}. Rent up to ${pct(r.rent_max)}, EMI up to ${pct(r.emi_max)}, ${r.efund_months} months emergency fund. Split ${pct(r.needs)} / ${pct(r.wants)} / ${pct(r.savings)}`,
    ];
    return `<h2 tabindex="-1">Review your details</h2>
      ${STEPS.map((s, i) => `<div class="sumrow"><div><b>${s.t}</b><div>${body[i]}</div></div><button data-w="edit" data-i="${i}">Edit</button></div>`).join('')}
      ${m.length ? `<h3>Still needed</h3><ul class="err">${m.map((x) => `<li>${esc(x.t)} <button data-w="edit" data-i="${x.s}">Fix</button></li>`).join('')}</ul>` : '<p class="ok">All required details are filled.</p>'}
      <div class="row"><button data-w="back">Back</button><button class="primary" data-w="finish" ${m.length ? 'disabled' : ''}>Finish setup</button></div>`;
  }
  const view = () => {
    if (!W) W = { i: 0, d: draft(), err: [], ret: false };
    return `<h1>Set up your finances</h1><div class="bar" role="progressbar" aria-valuemin="1" aria-valuemax="${SUMMARY + 1}" aria-valuenow="${W.i + 1}"><i style="width:${((W.i + 1) / (SUMMARY + 1)) * 100}%"></i></div>
      <div id="wz">${W.i === SUMMARY ? summaryView() : stepView()}</div>`;
  };

  /* ---------- actions ---------- */
  function finish() {
    if (issues(W.d).length) return;
    STEPS.forEach((st) => st.list && lst(st).forEach((r) => st.list.cols.forEach(([k, , t]) => { if ((t === 'n' || t === 'p') && r[k] === '') r[k] = 0; })));
    const d = W.d; W = null;
    location.hash = '#/overview'; // set first so the re-render below lands on Overview
    store.set((s) => Object.assign(s, { profile: d.profile, balances: d.balances, debts: d.debts, rules: d.rules, goals: d.goals, ledger: [], onboarded: true }));
  }
  document.addEventListener('click', (e) => {
    const a = e.target.dataset && e.target.dataset.w;
    if (!a || !W) return;
    const i = +e.target.dataset.i, st = STEPS[W.i];
    if (W.i < SUMMARY) pull();
    W.err = [];
    if (a === 'add') lst(st).push(newRow(st, lst(st).length));
    else if (a === 'del') lst(st).splice(i, 1);
    else if (a === 'edit') { W.i = i; W.ret = true; }
    else if (a === 'back') { W.i = W.ret ? SUMMARY : W.i - 1; W.ret = false; }
    else if (a === 'next' || a === 'skip') {
      prune(st);
      const bad = a === 'next' ? issues(W.d).filter((x) => x.s === W.i) : [];
      if (bad.length) W.err = bad.map((x) => x.t);
      else { W.i = W.ret ? SUMMARY : W.i + 1; W.ret = false; }
    } else if (a === 'finish') return finish();
    if (W.i === SUMMARY) STEPS.forEach(prune);
    render();
    const h = document.querySelector('#wz h2'); if (h) h.focus();
  });
  return { view, issues, STEPS };
})();
