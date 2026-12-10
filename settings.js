
/* settings.js : profile, rules, assumptions, AI settings, notes, data tools. Needs: store, render, toast, esc, sampleState, Wizard, FinanceEngine. */
const Settings = (() => {
  const E = FinanceEngine, ST = Wizard.STEPS, KEYK = 'ledgerly_ai_key';

  const RULES = [
    ['rent_max', 'Max rent share of income %', 'p'],
    ['rent_warn', 'Rent warning level %', 'p'],
    ['needs', 'Needs %', 'p'],
    ['wants', 'Wants %', 'p'],
    ['savings', 'Savings and investing %', 'p'],
    ['efund_months', 'Emergency fund (months of essentials)', 'n'],
    ['emi_max', 'Max EMI share of income %', 'p'],
    ['min_runway_after_purchase', 'Min runway after a purchase (months)', 'n'],
    ['loan_premium', 'Loan rate above debt return %', 'p'],
    ['returns.equity', 'Equity return per year %', 'p'],
    ['returns.debt', 'Debt return per year %', 'p'],
    ['returns.cash', 'Savings return per year %', 'p'],
    ['inflation', 'Inflation per year %', 'p']
  ];

  let D = null, SRC = null;
  const c = (x) => JSON.parse(JSON.stringify(x));
  const lab = (t, h) => `<label class="fld">${t}${h}</label>`;
  const gp = (o, p) => p.split('.').reduce((a, k) => a && a[k], o);
  const sp = (o, p, v) => {
    const k = p.split('.'), l = k.pop();
    k.reduce((a, x) => a[x], o)[l] = v;
  };
  const today = () => new Date().toLocaleDateString('en-CA');

  const getKey = () => {
    try { return localStorage.getItem(KEYK) || ''; }
    catch (e) { return ''; }
  };

  const setKey = (v) => {
    try {
      v ? localStorage.setItem(KEYK, v) : localStorage.removeItem(KEYK);
    } catch (e) {
      toast('Could not store the key in this browser');
    }
  };

  const lst = (si) => {
    const l = ST[si].list;
    const owner = l.obj ? D[l.obj] : D;
    if (!Array.isArray(owner[l.key])) owner[l.key] = [];
    return owner[l.key];
  };

  function fresh() {
    const s = store.get();
    SRC = s;
    D = {
      profile: {
        net_income: 0, income_type: 'fixed', rent: 0,
        fixed_bills: [], risk: 'med', ...(s.profile || {})
      },
      balances: {
        cash: 0, savings: 0, investments: [], ...(s.balances || {})
      },
      debts: Array.isArray(s.debts) ? c(s.debts) : [],
      notes: s.notes || '',
      rules: {
        ...E.DEFAULT_RULES,
        ...(s.rules || {}),
        returns: {
          ...E.DEFAULT_RULES.returns,
          ...((s.rules || {}).returns || {})
        }
      },
      ai: {
        enabled: false, rag: false, provider: 'gemini',
        daily_cap: 5, ...(s.ai || {})
      }
    };

    if (!Array.isArray(D.profile.fixed_bills)) D.profile.fixed_bills = [];
    if (!Array.isArray(D.balances.investments)) D.balances.investments = [];
  }

  window.addEventListener('hashchange', () => { D = null; });

  function profileHTML() {
    let h = '';

    [0, 1, 2, 3].forEach((si) => {
      const st = ST[si];
      h += `<h3>${st.t}</h3>`;

      (st.f || []).forEach(([o, k, l, t, opts]) => {
        h += lab(l, Wizard.ctl(`data-sf="${o}|${k}|${t}"`, D[o][k], t, opts));
      });

      if (st.list) {
        lst(si).forEach((r, i) => {
          h += `<div class="rowg">${st.list.cols.map(([k, l, t, o]) =>
            lab(l, Wizard.ctl(`data-sr="${si}|${i}|${k}|${t}"`, r[k], t, o))
          ).join('')}<button data-s="del" data-si="${si}" data-i="${i}">Remove</button></div>`;
        });

        h += `<button data-s="add" data-si="${si}">${st.list.add}</button>`;
      }
    });

    return h + '<h3>Risk</h3>' +
      lab('Risk preference', Wizard.ctl('data-sf="profile|risk|s"', D.profile.risk, 's', ['low', 'med', 'high']));
  }

  const ruleFields = (a) => RULES.slice(a[0], a[1]).map(([p, l, t]) =>
    lab(l, Wizard.ctl(`data-rl="${p}|${t}"`, gp(D.rules, p) ?? '', t))
  ).join('');

  function aiHTML() {
    const a = D.ai;
    const u = a.usage && a.usage.date === today()
      ? a.usage
      : { calls: 0, tokens: 0 };

    const chk = (k, v, t) =>
      `<label class="chk"><input type="checkbox" data-ai="${k}|b" ${v ? 'checked' : ''}>${t}</label>`;

    return `${chk('enabled', a.enabled, 'Turn on the AI advisor (it only runs when you press Ask)')}
      ${chk('rag', a.rag, 'Use my notes as context (local keyword search, nothing uploaded)')}
      ${lab('Provider', `<select data-ai="provider|s">${['gemini', 'groq', 'other'].map((o) =>
        `<option ${o === a.provider ? 'selected' : ''}>${o}</option>`
      ).join('')}</select>`)}
      ${lab('API key (kept in this browser only, never exported)', `<input data-key type="password" autocomplete="off" value="${esc(getKey())}">`)}
      ${lab('Daily call limit', `<input data-ai="daily_cap|n" type="number" min="1" step="1" value="${esc(a.daily_cap)}">`)}
      <p>Today: ${u.calls} of ${a.daily_cap} calls, about ${u.tokens} tokens. Saved answers: ${Object.keys(a.cache || {}).length}. <button data-s="clearcache">Clear saved answers</button></p>
      ${lab('Rulebook and notes (your own rules, used as context when enabled)', `<textarea data-ai="notes|x" rows="6" maxlength="8000">${esc(D.notes)}</textarea>`)}`;
  }

  function view() {
    if (!D || SRC !== store.get()) fresh();

    const sec = (t, body, id, btns) =>
      `<div class="sec"><h2>${t}</h2>${body}<p class="err" id="err-${id}" role="alert"></p><div class="row">${btns}</div></div>`;

    return `<h1>Settings</h1>
      <p class="sub">Change anything at any time. Each section saves on its own.</p>
      <div id="st">
        ${sec('Profile and finances', profileHTML(), 'p', '<button class="primary" data-s="saveP">Save profile</button>')}
        ${sec('Rules and assumptions', `<h3>Thresholds</h3>${ruleFields([0, 9])}<h3>Assumptions</h3>${ruleFields([9, 13])}`, 'r', '<button class="primary" data-s="saveR">Save rules</button><button data-s="resetR">Reset rules to defaults</button>')}
        ${sec('AI advisor and notes', aiHTML(), 'a', '<button class="primary" data-s="saveA">Save AI settings</button>')}
        <div class="sec">
          <h2>Your data</h2>
          <div class="box">Your data stays in this browser. The API key is stored separately and is not included in exports.
            <div class="row">
              <button class="primary" data-act="export">Export JSON</button>
              <button data-act="import">Import JSON</button>
              <button data-act="reset">Reset to sample data</button>
              <button data-s="wipe">Delete all data</button>
            </div>
            <input id="file" type="file" accept="application/json" hidden>
          </div>
        </div>
      </div>`;
  }

  function pull() {
    if (!document.getElementById('st')) return;
    const q = (s) => document.querySelectorAll('#st ' + s);

    q('[data-sf]').forEach((el) => {
      const [o, k, t] = el.dataset.sf.split('|');
      D[o][k] = Wizard.val(el, t);
    });

    q('[data-sr]').forEach((el) => {
      const [si, i, k, t] = el.dataset.sr.split('|');
      lst(+si)[i][k] = Wizard.val(el, t);
    });

    q('[data-rl]').forEach((el) => {
      const [p, t] = el.dataset.rl.split('|');
      sp(D.rules, p, Wizard.val(el, t));
    });

    q('[data-ai]').forEach((el) => {
      const [k, t] = el.dataset.ai.split('|');
      const v = t === 'b' ? el.checked : Wizard.val(el, t === 'x' ? 't' : t);
      if (k === 'notes') D.notes = el.value;
      else D.ai[k] = v;
    });
  }

  const say = (id, msgs) => {
    document.getElementById('err-' + id).textContent = msgs.join('. ');
    return msgs.length > 0;
  };

  const prune = (si) => {
    const l = ST[si].list, c1 = l.cols[1][0], o = l.obj ? D[l.obj] : D;
    o[l.key] = o[l.key].filter((r) => r.name || r[c1] !== '');
  };

  const zero = (si) => lst(si).forEach((r) =>
    ST[si].list.cols.forEach(([k, , t]) => {
      if ((t === 'n' || t === 'p') && r[k] === '') r[k] = 0;
    })
  );

  const issues = (d) => Wizard.issues({
    profile: d.profile, balances: d.balances, debts: d.debts,
    goals: store.get().goals, rules: d.rules
  });

  function saveP() {
    pull();
    [1, 2, 3].forEach(prune);

    if (say('p', issues(D).filter((x) => x.s <= 3).map((x) => x.t))) return;

    [1, 2, 3].forEach(zero);
    store.set((s) => {
      s.profile = c(D.profile);
      s.balances = c(D.balances);
      s.debts = c(D.debts);
    });
    toast('Profile saved');
  }

  function saveR() {
    pull();
    const m = issues(D).filter((x) => x.s === 5).map((x) => x.t);

    if (RULES.some(([p]) => {
      const v = gp(D.rules, p);
      return v === '' || v == null || isNaN(v) || v < 0;
    })) m.push('Fill in every rule and assumption with a number of 0 or more');

    if (D.rules.rent_warn > D.rules.rent_max) {
      m.push('Rent warning level must not exceed the rent limit');
    }

    if (say('r', m)) return;

    store.set((s) => { s.rules = { ...s.rules, ...c(D.rules) }; });
    toast('Rules saved');
  }

  function saveA() {
    pull();
    if (say('a', D.ai.daily_cap >= 1 ? [] : ['Daily call limit must be at least 1'])) return;

    const key = document.querySelector('#st [data-key]').value.trim();
    setKey(key);

    store.set((s) => {
      s.ai = {
        ...(s.ai || {}),
        enabled: D.ai.enabled,
        rag: D.ai.rag,
        provider: D.ai.provider,
        daily_cap: Math.floor(D.ai.daily_cap)
      };
      s.notes = D.notes;
    });
    toast('AI settings saved');
  }

  function wipe() {
    if (!confirm('Delete all your data from this browser? Export a backup first if you want one.')) return;

    setKey('');
    const b = sampleState();
    Object.assign(b, { onboarded: false, ledger: [], goals: [], debts: [], notes: '' });
    Object.assign(b.profile, { net_income: '', rent: '', fixed_bills: [] });
    Object.assign(b.balances, { cash: '', savings: '', investments: [] });

    Wizard.reset();
    location.hash = '#/start';
    store.replace(b);
    toast('All data deleted');
  }

  document.addEventListener('click', (e) => {
    const a = e.target.dataset && e.target.dataset.s;
    if (!a || !document.getElementById('st')) return;

    const si = +e.target.dataset.si, i = +e.target.dataset.i;

    if (a === 'add') {
      pull();
      lst(si).push(Object.fromEntries(ST[si].list.cols.map(([k, , t, o]) => [k, t === 's' ? o[0] : ''])));
      render();
    } else if (a === 'del') {
      pull();
      lst(si).splice(i, 1);
      render();
    } else if (a === 'saveP') saveP();
    else if (a === 'saveR') saveR();
    else if (a === 'saveA') saveA();
    else if (a === 'resetR') {
      if (confirm('Reset all rules and assumptions to defaults?')) {
        store.set((s) => { s.rules = c(E.DEFAULT_RULES); });
        fresh();
        render();
        toast('Rules reset');
      }
    } else if (a === 'clearcache') {
      store.set((s) => { if (s.ai) s.ai.cache = {}; });
      D.ai.cache = {};
      render();
      toast('Saved answers cleared');
    } else if (a === 'wipe') wipe();
  });

  return { view, getKey };
})();
