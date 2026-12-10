
/* overview.js : KPIs, rule health, charts, goals, purchase simulator. All math via FinanceEngine. Needs: store, esc, inr. */
const Overview = (() => {
  const E = FinanceEngine, MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const sum = (a, k) => a.reduce((t, x) => t + (+x[k] || 0), 0);
  const pct = (x) => Math.round(x * 100) + '%';
  const SIM = { price: '', months: 4, kind: 'want' };
  const LBL = { g: 'Good', a: 'Watch', r: 'Act' };
  const lvl = (v, good, ok) => (v <= good ? 'g' : v <= ok ? 'a' : 'r');
  const dot = (l) => `<span class="dot ${l}"></span>${LBL[l]}`;

  /* Monthly figures come from the latest ledger month; with no ledger they are estimated from the profile. */
  function stats() {
    const s = store.get(), p = s.profile, b = s.balances, L = s.ledger;
    const bills = sum(p.fixed_bills, 'amount'), essProfile = (+p.rent || 0) + bills;

    const by = (k) => {
      const o = { income: 0, expense: 0, need: 0, want: 0 };

      L.filter((r) => r.date.startsWith(k)).forEach((r) => {
        if (r.type === 'income') o.income += r.amount;

        if (r.type === 'expense') {
          o.expense += r.amount;
          if (r.bucket === 'need') o.need += r.amount;
          if (r.bucket === 'want') o.want += r.amount;
        }
      });

      return o;
    };

    const keys = [...new Set(L.map((r) => r.date.slice(0, 7)))].sort();
    const last = keys[keys.length - 1];
    const has = !!last;

    const m = has
      ? by(last)
      : { income: 0, expense: essProfile, need: essProfile, want: 0 };

    let y = has ? +last.slice(0, 4) : 0;
    let mo = has ? +last.slice(5) : 0;
    const series = [];

    for (let i = 0; has && i < 6; i++) {
      series.unshift({
        ...by(`${y}-${String(mo).padStart(2, '0')}`),
        label: MN[mo - 1]
      });

      if (--mo === 0) {
        mo = 12;
        y--;
      }
    }

    const recent = series.slice(-3).filter((x) => x.expense > 0);
    const income = m.income > 0 ? m.income : +p.net_income || 0;

    return {
      has,
      last,
      series,
      income,
      expense: m.expense,
      need: m.need,
      want: m.want,
      essentials: m.need > 0 ? m.need : essProfile,
      liquid: (+b.cash || 0) + (+b.savings || 0),

      // Goal.saved is a virtual allocation, not a separate asset.
      netWorth:
        (+b.cash || 0) +
        (+b.savings || 0) +
        sum(b.investments, 'value') -
        sum(s.debts, 'outstanding'),

      emiTotal: sum(s.debts, 'emi'),
      avgExp: recent.length
        ? sum(recent, 'expense') / recent.length
        : m.expense
    };
  }

  /* ---------- charts (inline SVG) ---------- */

  function cashChart(ser) {
    const W = 560;
    const H = 190;
    const base = H - 24;
    const gw = W / ser.length;
    const mx = Math.max(1, ...ser.flatMap((x) => [x.income, x.expense]));
    const h = (v) => ((base - 8) * v) / mx;

    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Income and expenses, last ${ser.length} months">` +
      ser.map((x, i) => {
        const c = i * gw + gw / 2;

        return `
          <rect class="b-inc" x="${c - 20}" y="${base - h(x.income)}" width="18" height="${h(x.income)}" rx="2">
            <title>${x.label} income ${inr(x.income)}</title>
          </rect>
          <rect class="b-exp" x="${c + 2}" y="${base - h(x.expense)}" width="18" height="${h(x.expense)}" rx="2">
            <title>${x.label} expenses ${inr(x.expense)}</title>
          </rect>
          <text class="ax" x="${c}" y="${H - 6}" text-anchor="middle">${x.label}</text>`;
      }).join('') +
      `<line class="axl" x1="0" x2="${W}" y1="${base}" y2="${base}"/></svg>`;
  }

  /* Net-worth composition: asset mix is shown as a donut; debts are disclosed separately. */
  function netWorthHTML() {
    const s = store.get();
    const b = s.balances || {};

    const investments = sum(b.investments || [], 'value');

    const parts = [
      { name: 'Cash', value: Math.max(0, +b.cash || 0), color: '#62B6A5' },
      { name: 'Savings', value: Math.max(0, +b.savings || 0), color: '#6C8FE5' },
      { name: 'Investments', value: Math.max(0, investments), color: '#D6A65D' }
    ];

    const assets = parts.reduce((t, x) => t + x.value, 0);
    const liabilities = sum(s.debts || [], 'outstanding');
    const net = assets - liabilities;

    if (assets <= 0) {
      return `
        <p class="sub">
          Add your cash, savings and investment balances in Start or Settings
          to see how your assets are distributed. Any debts will be shown separately.
        </p>
        <div class="nums">
          <div><small>Total assets</small><b>${inr(assets)}</b></div>
          <div><small>Outstanding debts</small><b>${inr(liabilities)}</b></div>
          <div><small>Net worth</small><b>${inr(net)}</b></div>
        </div>`;
    }

    const radius = 76;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;

    const circles = parts
      .filter((x) => x.value > 0)
      .map((x) => {
        const length = circumference * x.value / assets;

        const circle = `
          <circle
            cx="110"
            cy="110"
            r="${radius}"
            fill="none"
            stroke="${x.color}"
            stroke-width="24"
            stroke-dasharray="${length} ${circumference - length}"
            stroke-dashoffset="${-offset}"
            transform="rotate(-90 110 110)">
            <title>${x.name}: ${inr(x.value)} (${pct(x.value / assets)})</title>
          </circle>`;

        offset += length;
        return circle;
      })
      .join('');

    const legend = parts
      .filter((x) => x.value > 0)
      .map((x) => `
        <div class="nw-item">
          <span class="nw-swatch" style="background:${x.color}"></span>
          <span>
            <b>${x.name}</b>
            <small>${pct(x.value / assets)} of assets</small>
          </span>
          <b>${inr(x.value)}</b>
        </div>`)
      .join('');

    return `
      <div class="networth-layout">
        <svg class="networth-donut" viewBox="0 0 220 220"
             role="img" aria-label="Asset distribution donut chart">
          ${circles}
          <text x="110" y="103" text-anchor="middle"
                fill="currentColor" font-size="12">Net worth</text>
          <text x="110" y="125" text-anchor="middle"
                fill="currentColor" font-size="17" font-weight="700">
            ${inr(net)}
          </text>
        </svg>

        <div class="nw-legend">
          ${legend}
          <div class="sumrow">
            <span>Total assets</span>
            <b>${inr(assets)}</b>
          </div>
          <div class="sumrow">
            <span>Outstanding debts</span>
            <b>${inr(liabilities)}</b>
          </div>
          <div class="sumrow">
            <span>Net worth</span>
            <b class="nw-total">${inr(net)}</b>
          </div>
          <small class="sub">
            The chart shows the composition of assets.
            Debts are deducted separately to calculate net worth.
          </small>
        </div>
      </div>`;
  }

  function allocChart(a, t) {
    const x0 = 80;
    const tw = 330;

    return `<svg class="chart" viewBox="0 0 560 110" role="img" aria-label="Spending split compared with target">` +
      [
        ['Needs', a.needs, t.needs],
        ['Wants', a.wants, t.wants],
        ['Savings', a.savings, t.savings]
      ].map(([l, v, g], i) => {
        const y = 10 + i * 32;

        return `
          <text class="ax" x="0" y="${y + 12}">${l}</text>
          <rect class="trk" x="${x0}" y="${y}" width="${tw}" height="16" rx="3"/>
          <rect class="b-inc" x="${x0}" y="${y}" width="${Math.min(1, v) * tw}" height="16" rx="3"/>
          <line class="tgt" x1="${x0 + g * tw}" x2="${x0 + g * tw}" y1="${y - 4}" y2="${y + 20}"/>
          <text class="ax" x="${x0 + tw + 10}" y="${y + 12}">
            ${pct(v)} (target ${pct(g)})
          </text>`;
      }).join('') +
      '</svg>';
  }

  /* ---------- sections ---------- */

  function goalsHTML(surplus) {
    const gs = [...store.get().goals].sort((a, b) => a.priority - b.priority);
    const now = new Date();
    let run = 0;

    if (!gs.length) {
      return '<p class="sub">No goals yet. Add one on the Goals page.</p>';
    }

    return gs.map((g) => {
      const done = g.saved >= g.target;
      const req = E.sinkingMonthly(
        g.target,
        g.saved,
        E.monthsUntil(g.due)
      );

      if (!done) run += req;

      const late = !done && new Date(g.due) < now;
      const l = done || (!late && run <= surplus) ? 'g' : 'r';
      const txt = done
        ? 'Done'
        : late
          ? 'Overdue'
          : l === 'g'
            ? 'On track'
            : 'Behind';

      return `
        <div class="goal">
          <div class="gh">
            <b>${esc(g.name)}</b>
            <span><span class="dot ${l}"></span>${txt}</span>
          </div>
          <div class="trk2">
            <i style="width:${Math.min(100, (g.saved / g.target) * 100) || 0}%"></i>
          </div>
          <small>
            ${inr(g.saved)} of ${inr(g.target)} by ${esc(g.due)}
            ${done ? '' : `. Needs ${inr(req)} per month`}
          </small>
        </div>`;
    }).join('');
  }

  const VERDICT = {
    BUILD_EFUND_FIRST: 'Build the emergency fund first',
    MAIN_GOAL_FIRST: 'Protect priority 1-3 goals first',
    PAY_CASH: 'Pay with cash',
    SINKING_FUND: 'Save up for it',
    INVEST_FOR_IT: 'Invest toward it',
    EMI: 'EMI is acceptable',
    DEFER: 'Defer it'
  };

  /* ---------- affordability simulator ---------- */

  function simOut() {
    const price = +SIM.price;
    const months = Math.max(1, +SIM.months || 1);
    const s = store.get();
    const st = stats();

    if (!(price > 0)) {
      return '<p class="sub">Enter a price to see a verdict.</p>';
    }

    if (!(st.essentials > 0)) {
      return '<p class="sub">Add rent and bills (Start page) or ledger entries first.</p>';
    }

    const r = E.evaluatePurchase({
      income: st.income,
      expenses: st.expense,
      essentials: st.essentials,
      liquid: st.liquid,
      emiTotal: st.emiTotal,
      goals: s.goals,
      rules: s.rules
    }, {
      name: 'Item',
      price,
      kind: SIM.kind,
      months
    });

    const c = r.calc;
    const n = (l, v) =>
      `<div><small>${l}</small><b>${v}</b></div>`;

    const protectedList = c.protected_goals || [];

    const protectedDetails = protectedList.length
      ? `<div class="protected-goals">
          <small>Monthly contributions reserved for protected goals</small>
          ${protectedList.map((g) => `
            <div class="sumrow">
              <span>${esc(g.name)} (Priority ${g.priority})</span>
              <b>${inr(g.monthly)}</b>
            </div>`).join('')}
          <div class="sumrow">
            <b>Total protected goal contributions</b>
            <b>${inr(c.protected_goal_monthly || 0)}</b>
          </div>
        </div>`
      : '<p class="sub">No unfinished priority 1-3 goals are currently being reserved.</p>';

    return `
      <p>
        <span class="dot ${r.light[0]}"></span>
        <b>${VERDICT[r.verdict]}</b>.
        ${esc(r.why)}
      </p>

      ${protectedDetails}

      <div class="nums">
        ${n('Save per month to hit the date', inr(c.sinking_monthly))}
        ${n('Free surplus after priority 1-3 goals', inr(c.free_surplus))}
        ${n('EMI per month', inr(c.emi))}
        ${n('Extra cost of EMI', inr(c.emi_extra_cost))}
        ${n(`If invested instead (${c.vehicle})`, inr(c.invest_fv))}
        ${n('Runway after cash purchase', c.runway_after_cash_buy.toFixed(1) + ' months')}
      </div>`;
  }

  /* ---------- main overview page ---------- */

  function view() {
    const s = store.get();
    const r = s.rules;
    const p = s.profile;
    const st = stats();
    const surplus = st.income - st.expense;

    const split = E.split({
      need: st.need,
      want: st.want,
      saving: Math.max(0, st.income - st.need - st.want)
    }, st.income, r);

    const a = split.actual;

    const ef = E.efundMonths(st.liquid, st.essentials);
    const runway = E.efundMonths(st.liquid, st.avgExp);
    const rr = E.rentRatio(p.rent, p.net_income);
    const er = E.emiRatio(st.emiTotal, p.net_income);

    const bad = Object.values(split.flags).filter(Boolean).length;

    const k = (l, v, sub) =>
      `<div class="kpi"><small>${l}</small><b>${v}</b><small>${sub}</small></div>`;

    const chip = (l, v, lim, light) =>
      `<a class="chip" href="#/settings" title="Edit this threshold in Settings">${dot(light)} <b>${l}</b> ${v} <small>${lim}</small></a>`;

    return `
      <h1>Overview</h1>

      <p class="sub">
        ${st.has
          ? `Monthly figures are from ${MN[+st.last.slice(5) - 1]} ${st.last.slice(0, 4)}.`
          : 'No ledger entries yet, so monthly figures are estimated from your profile.'}
        ${s.onboarded ? '' : ' Showing sample data: <a href="#/start">finish setup</a> to use your own.'}
      </p>

      <div class="kpis">
        ${k('Net worth', inr(st.netWorth), 'assets minus debts')}
        ${k('Monthly surplus', inr(surplus), `income ${inr(st.income)}`)}
        ${k('Savings rate', st.income > 0 ? pct(E.savingsRate(st.income, st.expense)) : '-', `target ${pct(r.savings)}`)}
        ${k('Emergency fund', ef.toFixed(1) + ' months', `target ${r.efund_months}`)}
        ${k('Runway', runway.toFixed(1) + ' months', `at ${inr(st.avgExp)} per month`)}
      </div>

      <h2>Rule health</h2>

      <div class="chips">
        ${chip('Rent', pct(rr), `limit ${pct(r.rent_max)}`, lvl(rr, r.rent_warn ?? 0.25, r.rent_max))}
        ${chip('EMIs', er ? pct(er) : 'none', `limit ${pct(r.emi_max)}`, lvl(er, r.emi_max * 0.85, r.emi_max))}
        ${chip('50/30/20 split', `${pct(a.needs)} / ${pct(a.wants)} / ${pct(a.savings)}`, `target ${pct(r.needs)} / ${pct(r.wants)} / ${pct(r.savings)}`, bad === 0 ? 'g' : bad === 1 ? 'a' : 'r')}
        ${chip('Emergency fund', ef.toFixed(1) + ' months', `target ${r.efund_months}`, ef >= r.efund_months ? 'g' : ef >= r.efund_months / 2 ? 'a' : 'r')}
      </div>

      <div class="sec">
        <h2>Net worth distribution</h2>
        <p class="sub">See how your current assets are split across cash, savings and investments.</p>
        ${netWorthHTML()}
      </div>

      <div class="sec">
        <h2>Income and expenses</h2>
        ${st.series.length
          ? cashChart(st.series) + '<p><small><span class="sw b-inc"></span> Income <span class="sw b-exp"></span> Expenses</small></p>'
          : '<p class="sub">Add ledger entries to see the last 6 months.</p>'}
      </div>

      <div class="sec">
        <h2>Spending split</h2>
        ${allocChart(a, r)}
      </div>

      <div class="sec">
        <h2>Goals</h2>
        ${goalsHTML(surplus)}
      </div>

      <div class="sec">
        <h2>Can I afford it?</h2>

        <div class="rowg">
          <label class="fld">
            Price
            <input data-sim="price" type="number" min="0" step="any"
                   inputmode="decimal" value="${esc(SIM.price)}">
          </label>

          <label class="fld">
            Needed in (months)
            <input data-sim="months" type="number" min="1"
                   value="${esc(SIM.months)}">
          </label>

          <label class="fld">
            Type
            <select data-sim="kind">
              <option ${SIM.kind === 'want' ? 'selected' : ''}>want</option>
              <option ${SIM.kind === 'need' ? 'selected' : ''}>need</option>
            </select>
          </label>
        </div>

        <div id="simout" aria-live="polite">${simOut()}</div>
      </div>`;
  }

  function evalItem(item) {
    const s = store.get();
    const st = stats();

    return E.evaluatePurchase({
      income: st.income,
      expenses: st.expense,
      essentials: st.essentials,
      liquid: st.liquid,
      emiTotal: st.emiTotal,
      goals: s.goals,
      rules: s.rules
    }, item);
  }

  document.addEventListener('input', (e) => {
    const k = e.target.dataset && e.target.dataset.sim;
    if (!k) return;

    SIM[k] = e.target.value;

    const out = document.getElementById('simout');
    if (out) out.innerHTML = simOut();
  });

  return { view, stats, evalItem, VERDICT };
})();
