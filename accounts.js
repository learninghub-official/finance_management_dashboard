/* accounts.js : accounts, money buckets (earmarks), upcoming bills, transfers, reconciliation.
   All arithmetic is done by FinanceEngine. Needs: store, render, toast, esc, Overview (globals). */
const Accounts = (() => {
  const E = FinanceEngine, TYPES = E.ACCOUNT_TYPES, KINDS = E.EARMARK_KINDS;
  const KIND = { emergency: 'Emergency (protected)', education: 'Education', travel: 'Travel', investments: 'Investments', other: 'Other' };
  let editing = null, recon = null; // recon = { id, stated, checked }
  const today = () => new Date().toLocaleDateString('en-CA');
  const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const money = (n, cur) => { const v = Math.abs(+n || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); return (n < 0 ? '-' : '') + (!cur || cur === 'INR' ? '₹' : esc(cur) + ' ') + v; };
  const lab = (t, h) => `<label class="fld">${t}${h}</label>`;
  const num = (attr, v = '', extra = '') => `<input data-af="${attr}" type="number" step="any" inputmode="decimal" value="${esc(v)}" ${extra}>`;
  const pick = (attr, list, v) => `<select data-af="${attr}">${list.map(([val, text]) => `<option value="${esc(val)}" ${val === v ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select>`;
  const grab = (sel) => { const o = {}; document.querySelectorAll(`${sel} [data-af]`).forEach((el) => { o[el.dataset.af] = el.type === 'checkbox' ? el.checked : el.value.trim(); }); return o; };
  const err = (id, m) => { const e = document.getElementById('aerr-' + id); if (e) e.textContent = m || ''; };

  function view() {
    const s = store.get(), A = s.accounts;
    if (!A) return '<h1>Accounts</h1><p class="sub">Accounts are unavailable because the data upgrade did not run (see the notice above). Your data is unchanged.</p>';
    const L = s.ledger, cur = s.profile.currency || 'INR', asOf = today(), st = Overview.stats(), f = st.funds;
    const bal = E.accountBalances(A, L, asOf), eff = E.effectiveEarmarks(s.earmarks, bal), earBy = {};
    eff.forEach((e) => { earBy[e.accountId] = (earBy[e.accountId] || 0) + e.effective; });
    const total = E.totalBalance(A, L, { currency: cur, netWorthOnly: true, asOf });
    const up = E.upcomingCommitments(s.commitments, asOf, s.rules.commitment_horizon_days || 30), inWin = new Set(up.items);
    const held = Math.max(0, f.uncommitted) - f.availableToSpend;
    const k = (l, v, sub) => `<div class="kpi"><small>${l}</small><b>${v}</b><small>${sub}</small></div>`;
    const acctList = A.map((a) => [a.id, a.name]), spend = A.filter((a) => E.SPENDABLE_TYPES.includes(a.type)).map((a) => [a.id, a.name]);

    const rows = A.map((a) => {
      const id = esc(a.id), r = recon && recon.id === a.id ? recon : null;
      if (a.id === editing) return `<tr id="ac-edit"><td><input data-af="name" value="${esc(a.name)}" aria-label="Name"></td><td>${pick('type', TYPES.map((t) => [t, t]), a.type)}</td>
        <td>${num('openingBalance', a.openingBalance, 'aria-label="Opening balance"')}</td><td colspan="3"><label class="chk"><input type="checkbox" data-af="include" ${a.includeInNetWorth !== false ? 'checked' : ''}>Count in net worth and spendable money</label></td>
        <td><button class="primary" data-ac="acc-save" data-id="${id}">Save</button> <button data-ac="acc-cancel">Cancel</button></td></tr>`;
      const sp = E.SPENDABLE_TYPES.includes(a.type), ear = earBy[a.id] || 0;
      let out = `<tr><td>${esc(a.name)}${a.includeInNetWorth === false ? ' <small>(not counted)</small>' : ''}</td><td>${esc(a.type)}</td><td class="num">${money(bal[a.id], a.currency)}</td>
        <td class="num">${ear ? money(ear, a.currency) : '-'}</td><td class="num">${sp ? money(bal[a.id] - ear, a.currency) : '-'}</td><td>${esc(a.lastReconciledAt || 'never')}</td>
        <td><button data-ac="rec-open" data-id="${id}">Reconcile</button> <button data-ac="acc-edit" data-id="${id}">Edit</button> <button data-ac="acc-del" data-id="${id}">Delete</button></td></tr>`;
      if (r) {
        const x = r.checked ? E.reconcile(a, L, r.stated, asOf) : null;
        const verdict = !x ? '' : x.error ? `<span class="err">${esc(x.error)}</span>` : x.matches
          ? `<span class="ok">Matches: ${money(x.computed, a.currency)}.</span> <button class="primary" data-ac="rec-mark" data-id="${id}">Mark reconciled</button>`
          : `Ledgerly says ${money(x.computed, a.currency)}, you entered ${money(x.stated, a.currency)}: difference ${money(x.difference, a.currency)}. Check for a missing entry first. <button data-ac="rec-adjust" data-id="${id}">Post ${money(x.adjustment.amount, a.currency)} ${x.adjustment.type === 'income' ? 'gain' : 'loss'} adjustment</button>`;
        out += `<tr><td colspan="7"><div id="ac-rec" class="calc">${lab('Balance shown by your bank or wallet', num('stated', r.stated))}<button data-ac="rec-check">Check</button><button data-ac="rec-close">Close</button><span>${verdict}</span></div></td></tr>`;
      }
      return out;
    }).join('');

    const earRows = eff.map((e) => { const a = A.find((x) => x.id === e.accountId);
      return `<tr><td>${esc(KIND[e.bucket] || e.bucket)}</td><td>${esc(a ? a.name : 'Missing account')}</td><td class="num">${money(e.effective, a && a.currency)}${e.clipped ? ` <small>(set ${money(e.amount, a && a.currency)}, only this much is in the account)</small>` : ''}</td>
        <td><button data-ac="em-del" data-id="${esc(e.id)}">Remove</button></td></tr>`; }).join('');
    const bills = [...(s.commitments || [])].sort((a, b) => (a.dueDate > b.dueDate ? 1 : -1)).map((c) => {
      const stat = c.paid ? 'Paid' : inWin.has(c) ? (c.dueDate < asOf ? 'Overdue, reserved' : 'Reserved') : 'Later, not reserved yet';
      return `<tr><td>${esc(c.name)}</td><td>${esc(c.dueDate)}</td><td class="num">${money(c.amount, cur)}</td><td>${stat}</td>
        <td>${c.paid ? '' : `<button data-ac="cm-paid" data-id="${esc(c.id)}">Mark paid</button> `}<button data-ac="cm-del" data-id="${esc(c.id)}">Delete</button></td></tr>`; }).join('');

    return `<h1>Accounts</h1><p class="sub">Balances are your opening balance plus ledger entries dated today or earlier.</p>
      <div class="kpis">${k('Total balance', money(total, cur), 'accounts counted in net worth')}${k('Spendable', money(f.spendable, cur), 'cash, bank and savings')}${k('In buckets', money(f.earmarkedTotal, cur), 'earmarked, not extra money')}
        ${k('Bills due soon', money(f.commitments, cur), `next ${s.rules.commitment_horizon_days || 30} days${f.commitmentsOverdue ? ', some overdue' : ''}`)}${k('Available to spend', money(f.availableToSpend, cur), 'what is really free')}</div>
      <p class="note">Spendable ${money(f.spendable, cur)} − buckets ${money(f.earmarkedOnSpendable, cur)} − bills ${money(f.commitments, cur)} − emergency reserve still to build ${money(held, cur)} = <b>${money(f.availableToSpend, cur)}</b>${f.overCommitted > 0 ? `. Bills exceed free money by ${money(f.overCommitted, cur)}.` : ''}
        Emergency reserve target ${money(f.reserveTarget, cur)}, held ${money(f.protectedReserve, cur)}.</p>
      <div class="sec"><h2>Your accounts</h2><div class="tbl"><table><thead><tr><th>Account</th><th>Type</th><th class="num">Balance</th><th class="num">In buckets</th><th class="num">Free</th><th>Reconciled</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="7">No accounts yet.</td></tr>'}</tbody></table></div>
        <h3>Add an account</h3><div class="rowg" id="ac-new">${lab('Name', '<input data-af="name">')}${lab('Type', pick('type', TYPES.map((t) => [t, t]), 'bank'))}${lab('Opening balance', num('opening', ''))}${lab('Currency', `<input data-af="currency" maxlength="3" value="${esc(cur)}">`)}<button class="primary" data-ac="acc-add">Add account</button></div>
        <p class="sub">Opening balance = what the account held before the first entry you track here. <span id="aerr-acc" class="err" role="alert"></span></p></div>
      <div class="sec"><h2>Move money between your accounts</h2><div class="rowg" id="ac-move">${lab('From', pick('from', acctList))}${lab('To', pick('to', acctList, (A[1] || {}).id))}${lab('Amount', num('amount', '', 'min="0.01"'))}${lab('Date', `<input data-af="date" type="date" value="${asOf}">`)}<button class="primary" data-ac="move">Move money</button></div>
        <p class="sub">A transfer is not income or expense. Net worth does not change. <span id="aerr-move" class="err" role="alert"></span></p></div>
      <div class="sec"><h2>Money buckets</h2><p class="sub">Earmark money you already hold. It stays in the account and in your net worth, but it is no longer counted as free to spend.</p>
        <div class="tbl"><table><thead><tr><th>Bucket</th><th>Account</th><th class="num">Amount</th><th></th></tr></thead><tbody>${earRows || '<tr><td colspan="4">No buckets yet.</td></tr>'}</tbody></table></div>
        <div class="rowg" id="ac-em">${lab('Bucket', pick('bucket', KINDS.map((x) => [x, KIND[x]]), 'emergency'))}${lab('Account', pick('account', spend.length ? spend : acctList))}${lab('Amount', num('amount', '', 'min="0.01"'))}<button class="primary" data-ac="em-add">Set aside</button></div>
        <p class="err" id="aerr-em" role="alert"></p></div>
      <div class="sec"><h2>Upcoming bills and known obligations</h2><div class="tbl"><table><thead><tr><th>Bill</th><th>Due</th><th class="num">Amount</th><th>Status</th><th></th></tr></thead><tbody>${bills || '<tr><td colspan="5">None yet.</td></tr>'}</tbody></table></div>
        <div class="rowg" id="ac-cm">${lab('Bill', '<input data-af="name">')}${lab('Amount', num('amount', '', 'min="0.01"'))}${lab('Due date', '<input data-af="dueDate" type="date">')}<button class="primary" data-ac="cm-add">Add bill</button></div>
        <p class="sub">Bills due soon are set aside from available money. After you pay one, record it in the Ledger and mark it paid here. <span id="aerr-cm" class="err" role="alert"></span></p></div>`;
  }

  /* ---------- actions ---------- */
  const acc = (id) => (store.get().accounts || []).find((a) => a.id === id);
  const valid = (o) => (!o.name ? 'Enter a name.' : !Number.isFinite(+o.opening) || o.opening === '' ? 'Enter an opening balance (0 is fine).' : '');
  function addAccount() {
    const o = grab('#ac-new'), m = valid(o); if (m) return err('acc', m);
    store.set((s) => s.accounts.push({ id: uid('acc_'), name: o.name, type: o.type, currency: (o.currency || s.profile.currency || 'INR').toUpperCase(), openingBalance: Math.round(+o.opening * 100) / 100, includeInNetWorth: true, lastReconciledAt: null }));
  }
  function saveAccount(id) {
    const o = grab('#ac-edit'), m = valid({ name: o.name, opening: o.openingBalance }); if (m) { toast(m); return; }
    editing = null;
    store.set((s) => Object.assign(s.accounts.find((a) => a.id === id), { name: o.name, type: o.type, openingBalance: Math.round(+o.openingBalance * 100) / 100, includeInNetWorth: !!o.include }));
  }
  function delAccount(id) {
    const s = store.get(), used = s.ledger.some((r) => !r.inOpening && (r.accountId === id || r.toAccountId === id)) || (s.earmarks || []).some((e) => e.accountId === id);
    if (used) return toast('This account has entries or buckets. Remove or move them first.');
    if (confirm('Delete this account? Its opening balance leaves your totals.')) store.set((x) => { x.accounts = x.accounts.filter((a) => a.id !== id); });
  }
  function move() {
    const o = grab('#ac-move'), t = { id: uid('l'), date: o.date, type: 'transfer', category: 'Transfer', bucket: 'saving', amount: +o.amount, note: '', accountId: o.from, toAccountId: o.to };
    const m = E.validateTransaction(t, store.get().accounts); if (m) return err('move', m);
    store.set((s) => s.ledger.push(t));
  }
  function addEarmark() {
    const o = grab('#ac-em'), s = store.get(), a = acc(o.account), amt = Math.round(+o.amount * 100) / 100;
    if (!a) return err('em', 'Choose an account.');
    if (!(amt > 0)) return err('em', 'Enter an amount above 0.');
    const bal = E.accountBalances(s.accounts, s.ledger, today()), used = E.effectiveEarmarks(s.earmarks, bal).filter((e) => e.accountId === a.id).reduce((t, e) => t + e.effective, 0);
    const free = Math.round((bal[a.id] - used) * 100) / 100;
    if (amt > free) return err('em', `Only ${money(Math.max(0, free), a.currency)} in ${a.name} is not already in a bucket.`);
    store.set((x) => { x.earmarks = x.earmarks || []; x.earmarks.push({ id: uid('em_'), bucket: o.bucket, accountId: a.id, amount: amt }); });
  }
  function addBill() {
    const o = grab('#ac-cm'), amt = +o.amount;
    if (!o.name) return err('cm', 'Enter a name.'); if (!(amt > 0)) return err('cm', 'Enter an amount above 0.'); if (!o.dueDate) return err('cm', 'Pick a due date.');
    store.set((s) => { s.commitments = s.commitments || []; s.commitments.push({ id: uid('cm_'), name: o.name, amount: Math.round(amt * 100) / 100, dueDate: o.dueDate, paid: false }); });
  }
  function postAdjustment(id) {
    const a = acc(id), x = recon && E.reconcile(a, store.get().ledger, recon.stated, today()); if (!x || x.error || x.matches) return;
    recon = null;
    store.set((s) => { s.ledger.push({ ...x.adjustment, id: uid('l'), date: today(), bucket: 'saving', note: 'Posted from reconciliation' }); s.accounts.find((q) => q.id === id).lastReconciledAt = today(); });
  }

  document.addEventListener('click', (e) => {
    const a = e.target.dataset && e.target.dataset.ac, id = e.target.dataset && e.target.dataset.id;
    if (!a) return;
    ['acc', 'move', 'em', 'cm'].forEach((x) => err(x, ''));
    if (a === 'acc-add') addAccount();
    else if (a === 'acc-edit') { editing = id; render(); }
    else if (a === 'acc-cancel') { editing = null; render(); }
    else if (a === 'acc-save') saveAccount(id);
    else if (a === 'acc-del') delAccount(id);
    else if (a === 'move') move();
    else if (a === 'em-add') addEarmark();
    else if (a === 'em-del') store.set((s) => { s.earmarks = s.earmarks.filter((x) => x.id !== id); });
    else if (a === 'cm-add') addBill();
    else if (a === 'cm-paid') store.set((s) => { s.commitments.find((c) => c.id === id).paid = true; });
    else if (a === 'cm-del') store.set((s) => { s.commitments = s.commitments.filter((c) => c.id !== id); });
    else if (a === 'rec-open') { recon = { id, stated: '', checked: false }; render(); }
    else if (a === 'rec-close') { recon = null; render(); }
    else if (a === 'rec-check') { const el = document.querySelector('#ac-rec [data-af=stated]'); if (recon && el) { recon.stated = el.value.trim(); recon.checked = true; render(); } }
    else if (a === 'rec-mark') { recon = null; store.set((s) => { s.accounts.find((q) => q.id === id).lastReconciledAt = today(); }); toast('Marked as reconciled'); }
    else if (a === 'rec-adjust') postAdjustment(id);
  });
  return { view };
})();
