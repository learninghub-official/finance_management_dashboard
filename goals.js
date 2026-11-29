/* goals.js : goal cards, prioritiser, sinking-fund calculator, buy/save/invest advisor. Needs: store, render, toast, esc, inr, Overview. */
const Goals = (() => {
  const E = FinanceEngine, MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const ADV = { name: '', price: '', months: 4, kind: 'want' }, CALC = {};
  let editing = null;
  const uid = () => 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const kinds = (v) => ['need', 'want'].map((o) => `<option ${o === v ? 'selected' : ''}>${o}</option>`).join('');
  const lab = (t, h) => `<label class="fld">${t}${h}</label>`;
  const inp = (attr, k, type, v, extra = '') => `<input ${attr}="${k}" type="${type}" value="${esc(v)}" ${extra}>`;
  const when = (n) => { const t = new Date(), d = new Date(t.getFullYear(), t.getMonth() + n, 1); return `${MN[d.getMonth()]} ${d.getFullYear()}`; };

  /* Goals are funded in priority order from the monthly surplus; the first ones that fit are On track. */
  function plan() {
    const st = Overview.stats(), surplus = st.income - st.expense, now = new Date(); let run = 0;
    const rows = [...store.get().goals].sort((a, b) => a.priority - b.priority || (a.due > b.due ? 1 : -1)).map((g) => {
      const done = g.saved >= g.target, mo = E.monthsUntil(g.due), req = done ? 0 : E.sinkingMonthly(g.target, g.saved, mo); run += req;
      const late = !done && new Date(g.due) < now, ok = done || (!late && run <= surplus);
      return { g, done, mo, req, ok, status: done ? 'Done' : late ? 'Overdue' : ok ? 'On track' : 'Behind' };
    });
    return { rows, surplus, total: rows.reduce((t, x) => t + x.req, 0) };
  }
  const banner = (p) => {
    if (!p.rows.length) return '';
    if (p.total <= p.surplus) return `<p class="note">Your goals need ${inr(p.total)} per month and your surplus is ${inr(p.surplus)}. Everything fits.</p>`;
    const names = (ok) => p.rows.filter((x) => !x.done && x.ok === ok).map((x) => esc(x.g.name)).join(', ') || 'none';
    return `<p class="note warn">Your goals need ${inr(p.total)} per month but your surplus is ${inr(p.surplus)}: short by ${inr(p.total - p.surplus)}.
      Funded in priority order: ${names(true)}. Not covered yet: ${names(false)}. Extend a date, lower a target, or change priorities.</p>`;
  };

  const calcText = (g, req) => {
    const m = +CALC[g.id] || req;
    if (!(m > 0)) return 'Enter a monthly amount.';
    const n = E.monthsToTarget(g.target, g.saved, m);
    return `At ${inr(m)} per month you reach it in ${n} months (${when(n)}), ${n <= E.monthsUntil(g.due) ? 'by' : 'after'} the due date.`;
  };
  const card = (x) => {
    const g = x.g, id = esc(g.id), w = Math.min(100, (g.saved / g.target) * 100) || 0;
    if (g.id === editing) return `<div class="gcard" id="gedit"><div class="rowg">${lab('Name', inp('data-ge', 'name', 'text', g.name))}${lab('Type', `<select data-ge="kind">${kinds(g.kind)}</select>`)}
      ${lab('Target', inp('data-ge', 'target', 'number', g.target, 'min="1" step="any"'))}${lab('Due', inp('data-ge', 'due', 'date', g.due))}${lab('Priority', inp('data-ge', 'priority', 'number', g.priority, 'min="1"'))}</div>
      <div class="row"><button class="primary" data-g="save" data-id="${id}">Save</button><button data-g="cancel">Cancel</button></div></div>`;
    return `<div class="gcard"><div class="gh"><b>${esc(g.name)}</b><span><span class="dot ${x.ok ? 'g' : 'r'}"></span>${x.status}</span></div>
      <div class="trk2"><i style="width:${w}%"></i></div>
      <small>${inr(g.saved)} of ${inr(g.target)}, due ${esc(g.due)}, priority ${g.priority}.${x.done ? '' : ` Needs ${inr(x.req)} per month.`}</small>
      ${x.done ? '' : `<div class="calc">${lab('Try a monthly saving', `<input data-calc="${id}" type="number" min="0" step="any" placeholder="${Math.round(x.req)}" value="${esc(CALC[g.id] || '')}">`)}<span id="calc-${id}">${calcText(g, x.req)}</span></div>`}
      <div class="row"><input data-add="${id}" type="number" min="0" step="any" placeholder="Amount saved" aria-label="Amount to add"><button data-g="addsaved" data-id="${id}">Add to saved</button>
        <button data-g="edit" data-id="${id}">Edit</button><button data-g="del" data-id="${id}">Delete</button></div></div>`;
  };

  function advOut() {
    const price = +ADV.price, months = Math.max(1, +ADV.months || 1), st = Overview.stats();
    if (!(price > 0)) return '<p class="sub">Enter a price to compare your options.</p>';
    if (!(st.essentials > 0)) return '<p class="sub">Add rent and bills (Start page) or ledger entries first.</p>';
    const r = Overview.evalItem({ name: ADV.name || 'Item', price, kind: ADV.kind, months }), c = r.calc, rate = store.get().rules.returns[c.vehicle], loanM = Math.max(months, 12);
    const sip = price / E.fvSip(1, rate, months), row = (a, b, t, n) => `<tr><td>${a}</td><td>${b}</td><td>${t}</td><td class="wrap">${n}</td></tr>`;
    return `<p><span class="dot ${r.light[0]}"></span><b>${Overview.VERDICT[r.verdict]}</b>. ${esc(r.why)}</p>
      <div class="tbl"><table><thead><tr><th>Option</th><th>Per month</th><th>Total outlay</th><th>What to know</th></tr></thead><tbody>
      ${row('Pay cash now', '-', inr(price), `Leaves ${c.runway_after_cash_buy.toFixed(1)} months of runway. Invested instead it could grow by ${inr(c.invest_fv - price)} over ${months} months.`)}
      ${row('Save up', inr(c.sinking_monthly), inr(price), c.free_surplus > 0 ? `Uses ${Math.round((c.sinking_monthly / c.free_surplus) * 100)}% of your free surplus (${inr(c.free_surplus)}).` : 'No free surplus after your main goal.')}
      ${row('EMI', `${inr(c.emi)} x ${loanM}`, inr(c.emi * loanM), `Extra cost ${inr(c.emi_extra_cost)}. Debt would be ${Math.round(c.emi_ratio_after * 100)}% of income.`)}
      ${row(`Invest (${c.vehicle})`, inr(sip), inr(sip * months), `Assumes ${(rate * 100).toFixed(1)}% a year, which is not guaranteed.`)}</tbody></table></div>
      <div class="row"><button data-g="fromadv">Add as goal</button></div>`;
  }

  function view() {
    const p = plan(), G = [['need', 'Needs'], ['want', 'Wants']], H = [['short', 'short term, under 3 years', (x) => x.mo < 36], ['long', 'long term, 3 years or more', (x) => x.mo >= 36]];
    const groups = G.map(([k, t]) => H.map(([, ht, f]) => { const rs = p.rows.filter((x) => x.g.kind === k && f(x)); return rs.length ? `<h3>${t}, ${ht}</h3>${rs.map(card).join('')}` : ''; }).join('')).join('');
    const v = { name: '', kind: 'need', target: '', due: '', priority: p.rows.length + 1 };
    return `<h1>Goals</h1><p class="sub">Plan needs and wants, and test a purchase against your main goal and emergency fund.</p>${banner(p)}
      <div class="rowg" id="gform">${lab('Goal', inp('data-n', 'name', 'text', v.name))}${lab('Type', `<select data-n="kind">${kinds(v.kind)}</select>`)}${lab('Target', inp('data-n', 'target', 'number', '', 'min="1" step="any"'))}
        ${lab('Due', inp('data-n', 'due', 'date', ''))}${lab('Priority', inp('data-n', 'priority', 'number', v.priority, 'min="1"'))}<button class="primary" data-g="add">Add goal</button></div>
      <p class="err" id="gerr" role="alert"></p>${groups || '<p class="sub">No goals yet. Add one above.</p>'}
      <div class="sec"><h2>Buy, save or invest?</h2><div class="rowg">${lab('Item', inp('data-adv', 'name', 'text', ADV.name))}${lab('Price', inp('data-adv', 'price', 'number', ADV.price, 'min="0" step="any"'))}
        ${lab('Needed in (months)', inp('data-adv', 'months', 'number', ADV.months, 'min="1"'))}${lab('Type', `<select data-adv="kind">${kinds(ADV.kind)}</select>`)}</div><div id="advout" aria-live="polite">${advOut()}</div></div>`;
  }

  /* ---------- actions ---------- */
  const grab = (sel, attr) => { const o = {}; document.querySelectorAll(`${sel} [${attr}]`).forEach((el) => { o[el.getAttribute(attr)] = el.value.trim(); }); o.target = +o.target; o.priority = +o.priority; return o; };
  const check = (o) => (!o.name ? 'Enter a goal name.' : !(o.target > 0) ? 'Enter a target above 0.' : !o.due ? 'Pick a target date.' : !(o.priority >= 1) ? 'Priority starts at 1.' : '');
  const err = (m) => { const e = document.getElementById('gerr'); if (e) e.textContent = m || ''; };
  const horizon = (due) => (E.monthsUntil(due) < 36 ? 'short' : 'long');
  document.addEventListener('click', (e) => {
    const a = e.target.dataset && e.target.dataset.g, id = e.target.dataset && e.target.dataset.id;
    if (!a) return;
    err('');
    if (a === 'add') { const o = grab('#gform', 'data-n'), m = check(o); if (m) return err(m); store.set((s) => s.goals.push({ id: uid(), saved: 0, horizon: horizon(o.due), ...o })); }
    else if (a === 'addsaved') { const el = [...document.querySelectorAll('[data-add]')].find((x) => x.dataset.add === id), amt = +(el && el.value); if (!(amt > 0)) return err('Enter an amount to add.'); store.set((s) => { s.goals.find((g) => g.id === id).saved += amt; }); }
    else if (a === 'edit') { editing = id; render(); }
    else if (a === 'cancel') { editing = null; render(); }
    else if (a === 'save') { const o = grab('#gedit', 'data-ge'), m = check({ ...o }); if (m) return err(m); editing = null; store.set((s) => Object.assign(s.goals.find((g) => g.id === id), o, { horizon: horizon(o.due) })); }
    else if (a === 'del') { if (confirm('Delete this goal?')) store.set((s) => { s.goals = s.goals.filter((g) => g.id !== id); }); }
    else if (a === 'fromadv') {
      const price = +ADV.price, months = Math.max(1, +ADV.months || 1), d = new Date(); d.setMonth(d.getMonth() + months);
      if (!ADV.name.trim()) return toast('Name the item first');
      store.set((s) => s.goals.push({ id: uid(), name: ADV.name.trim(), kind: ADV.kind, horizon: months < 36 ? 'short' : 'long', target: price, saved: 0, due: d.toLocaleDateString('en-CA'), priority: s.goals.length + 1 }));
      toast('Goal added');
    }
  });
  document.addEventListener('input', (e) => {
    const t = e.target.dataset || {};
    if (t.calc) { CALC[t.calc] = e.target.value; const x = plan().rows.find((r) => r.g.id === t.calc), s = document.getElementById('calc-' + t.calc); if (x && s) s.textContent = calcText(x.g, x.req); }
    if (t.adv) { ADV[t.adv] = e.target.value; document.getElementById('advout').innerHTML = advOut(); }
  });
  return { view };
})();
