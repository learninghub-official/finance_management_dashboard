/* ledger.js : table, filters, quick-add, inline edit, CSV. Needs: store, render, toast, esc, inr (globals). */
const Ledger = (() => {
  const TYPES = ['income', 'expense', 'invest'], BUCKETS = ['need', 'want', 'saving'];
  const F0 = { from: '', to: '', type: '', bucket: '', cat: '', q: '', sort: 'date', dir: -1 };
  let F = { ...F0 }, editing = null;
  const today = () => new Date().toLocaleDateString('en-CA'); // local YYYY-MM-DD
  const uid = () => 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const cats = () => [...new Set(store.get().ledger.map((r) => r.category))].sort();
  const opts = (list, v, all) => (all ? `<option value="">${all}</option>` : '') + list.map((o) => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('');

  const field = (n, v, attr) => ({
    date: `<input ${attr}="date" type="date" value="${esc(v.date)}" aria-label="Date">`,
    type: `<select ${attr}="type" aria-label="Type">${opts(TYPES, v.type)}</select>`,
    category: `<input ${attr}="category" list="cats" value="${esc(v.category)}" aria-label="Category">`,
    bucket: `<select ${attr}="bucket" aria-label="Bucket">${opts(BUCKETS, v.bucket)}</select>`,
    amount: `<input ${attr}="amount" type="number" min="0.01" step="any" inputmode="decimal" value="${esc(v.amount)}" aria-label="Amount">`,
  }[n]);

  const visible = () => {
    const q = F.q.toLowerCase();
    return store.get().ledger
      .filter((r) => (!F.from || r.date >= F.from) && (!F.to || r.date <= F.to) && (!F.type || r.type === F.type) &&
        (!F.bucket || r.bucket === F.bucket) && (!F.cat || r.category === F.cat) && (!q || `${r.category} ${r.note}`.toLowerCase().includes(q)))
      .sort((a, b) => F.dir * (F.sort === 'amount' ? a.amount - b.amount : a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  };

  const th = (k, label, cls) => `<th class="${cls || ''}" aria-sort="${F.sort === k ? (F.dir > 0 ? 'ascending' : 'descending') : 'none'}">
    <button class="lnk" data-l="sort" data-k="${k}">${label}${F.sort === k ? (F.dir > 0 ? ' ▲' : ' ▼') : ''}</button></th>`;
  function tbl() {
    const rs = visible(), t = { income: 0, expense: 0, invest: 0 };
    rs.forEach((r) => { t[r.type] += r.amount; });
    const body = rs.map((r) => r.id === editing
      ? `<tr>${['date', 'type', 'category', 'bucket', 'amount'].map((n) => `<td>${field(n, r, 'data-e')}</td>`).join('')}
         <td><button class="primary" data-l="save" data-id="${r.id}">Save</button> <button data-l="cancel">Cancel</button></td></tr>`
      : `<tr><td>${esc(r.date)}</td><td>${r.type}</td><td>${esc(r.category)}</td><td>${r.bucket}</td><td class="num">${inr(r.amount)}</td>
         <td><button data-l="edit" data-id="${r.id}">Edit</button> <button data-l="del" data-id="${r.id}">Delete</button></td></tr>`).join('');
    return `<thead><tr>${th('date', 'Date')}<th>Type</th><th>Category</th><th>Bucket</th>${th('amount', 'Amount', 'num')}<th></th></tr></thead>
      <tbody>${body || '<tr><td colspan="6">No entries match. Add one above or import a CSV.</td></tr>'}</tbody>
      <tfoot><tr><td colspan="4">${rs.length} entries. Income ${inr(t.income)}, expenses ${inr(t.expense)}, invested ${inr(t.invest)}</td>
      <td class="num">Net ${inr(t.income - t.expense)}</td><td></td></tr></tfoot>`;
  }
  const paint = () => { const el = document.getElementById('lt'); if (el) el.innerHTML = tbl(); };
  const err = (m) => { document.getElementById('lerr').textContent = m || ''; };

  function view() {
    const v = { date: today(), type: 'expense', category: '', bucket: 'need', amount: '' };
    const lab = (t, h) => `<label class="fld">${t}${h}</label>`;
    return `<h1>Ledger</h1><p class="sub">Income, expenses and investments. Edits save automatically.</p>
      <div class="ledger-add-grid" id="lq">${lab('Date', field('date', v, 'data-q'))}${lab('Type', field('type', v, 'data-q'))}${lab('Category', field('category', v, 'data-q'))}
        ${lab('Bucket', field('bucket', v, 'data-q'))}${lab('Amount', field('amount', v, 'data-q'))}<button class="primary" data-l="add">Add entry</button></div>
      <datalist id="cats">${cats().map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <p class="err" id="lerr" role="alert"></p>
      <div class="ledger-filter-grid" id="lf">
        ${lab('From', `<input data-f="from" type="date" value="${F.from}">`)}${lab('To', `<input data-f="to" type="date" value="${F.to}">`)}
        ${lab('Type', `<select data-f="type">${opts(TYPES, F.type, 'All')}</select>`)}${lab('Bucket', `<select data-f="bucket">${opts(BUCKETS, F.bucket, 'All')}</select>`)}
        ${lab('Category', `<select data-f="cat">${opts(cats(), F.cat, 'All')}</select>`)}${lab('Search', `<input data-f="q" type="search" value="${esc(F.q)}">`)}</div>
      <div class="row ledger-actions" style="margin:0 0 12px"><button data-l="clear">Clear filters</button><button data-l="csvout">Export CSV</button><button data-l="csvin">Import CSV</button>
        <input id="lcsv" type="file" accept=".csv,text/csv" hidden></div>
      <div class="tbl ledger-table-wrap"><table id="lt">${tbl()}</table></div>`;
  }

  /* ---------- data actions ---------- */
  const grab = (sel, attr) => { const o = {}; document.querySelectorAll(`${sel} [${attr}]`).forEach((el) => { o[el.getAttribute(attr)] = el.value.trim(); }); o.amount = +o.amount; return o; };
  const check = (o) => (!o.date ? 'Enter a date.' : !o.category ? 'Enter a category.' : !(o.amount > 0) ? 'Enter an amount above 0.' : '');
  function add() {
    const o = grab('#lq', 'data-q'), m = check(o);
    if (m) return err(m);
    store.set((s) => s.ledger.push({ id: uid(), note: '', ...o }));
    const c = document.querySelector('#lq [data-q=category]'); if (c) c.focus();
  }
  function save(id) {
    const o = grab('#lt', 'data-e'), m = check(o);
    if (m) return err(m);
    editing = null;
    store.set((s) => Object.assign(s.ledger.find((r) => r.id === id), o));
  }
  const quote = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const safe = (v) => (/^[=+\-@]/.test(v) ? "'" + v : v); // stop spreadsheet formula injection
  function csvOut() {
    const L = store.get().ledger, head = 'date,type,category,bucket,amount,note';
    const csv = [head, ...L.map((r) => [r.date, r.type, quote(safe(r.category)), r.bucket, r.amount, quote(safe(r.note || ''))].join(','))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'ledger.csv'; a.click(); URL.revokeObjectURL(a.href);
  }
  function parse(t) {
    const rows = []; let r = [], c = '', q = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (q) { if (ch === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { r.push(c); c = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; r.push(c); c = ''; rows.push(r); r = []; }
      else c += ch;
    }
    if (c || r.length) { r.push(c); rows.push(r); }
    return rows.filter((x) => x.some((v) => v.trim()));
  }
  function csvIn(text) {
    const [h, ...rs] = parse(text), ix = (n) => (h || []).findIndex((x) => x.trim().toLowerCase() === n);
    if (['date', 'type', 'category', 'amount'].some((n) => ix(n) < 0)) return toast('CSV needs columns: date, type, category, amount');
    const good = [];
    rs.forEach((r) => {
      const g = (n) => (ix(n) < 0 ? '' : (r[ix(n)] || '').trim());
      const o = { id: uid(), date: g('date'), type: g('type').toLowerCase(), category: g('category'), bucket: g('bucket').toLowerCase() || 'need', amount: +g('amount'), note: g('note') };
      if (/^\d{4}-\d{2}-\d{2}$/.test(o.date) && TYPES.includes(o.type) && BUCKETS.includes(o.bucket) && o.category && o.amount > 0) good.push(o);
    });
    store.set((s) => s.ledger.push(...good));
    toast(`Imported ${good.length}, skipped ${rs.length - good.length}`);
  }

  /* ---------- events ---------- */
  document.addEventListener('click', (e) => {
    const a = e.target.dataset && e.target.dataset.l, id = e.target.dataset && e.target.dataset.id;
    if (!a) return;
    err('');
    if (a === 'add') add();
    else if (a === 'edit') { editing = id; paint(); }
    else if (a === 'cancel') { editing = null; paint(); }
    else if (a === 'save') save(id);
    else if (a === 'del') { if (confirm('Delete this entry?')) store.set((s) => { s.ledger = s.ledger.filter((r) => r.id !== id); }); }
    else if (a === 'sort') { const k = e.target.dataset.k; F.dir = F.sort === k ? -F.dir : -1; F.sort = k; paint(); }
    else if (a === 'clear') { F = { ...F0 }; render(); }
    else if (a === 'csvout') csvOut();
    else if (a === 'csvin') document.getElementById('lcsv').click();
  });
  document.addEventListener('input', (e) => { const k = e.target.dataset && e.target.dataset.f; if (k && document.getElementById('lt')) { F[k] = e.target.value; paint(); } });
  document.addEventListener('change', (e) => {
    if (e.target.id !== 'lcsv' || !e.target.files[0]) return;
    const rd = new FileReader(); rd.onload = () => csvIn(String(rd.result)); rd.readAsText(e.target.files[0]); e.target.value = '';
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.closest && e.target.closest('#lq') && e.target.tagName !== 'BUTTON') { e.preventDefault(); add(); }
    const row = e.target.closest && e.target.closest('#lt tbody tr');
    if (row && editing && e.target.hasAttribute('data-e')) {
      if (e.key === 'Enter') { e.preventDefault(); save(editing); }
      if (e.key === 'Escape') { editing = null; paint(); }
    }
  });
  return { view };
})();
