
/* finance-engine.js : pure, dependency-free. Educational planning only. */

const DEFAULT_RULES = {
  rent_max: 0.30,
  rent_warn: 0.25,
  needs: 0.5,
  wants: 0.3,
  savings: 0.2,
  efund_months: 6,
  emi_max: 0.35,
  min_runway_after_purchase: 3,
  returns: { equity: 0.10, debt: 0.065, cash: 0.03 },
  inflation: 0.06,
};

const r2 = (x) => Math.round(x * 100) / 100;
const div = (a, b) => (b > 0 ? a / b : 0);

/* ---------- basic ratios ---------- */

const rentRatio = (rent, income) => div(rent, income);
const efundMonths = (liquid, essentials) => div(liquid, essentials);
const savingsRate = (income, expenses) => div(income - expenses, income);
const emiRatio = (emiTotal, income) => div(emiTotal, income);

/** Needs/wants/savings actual % vs target. */
function split(totals, income, rules = DEFAULT_RULES) {
  const a = {
    needs: div(totals.need, income),
    wants: div(totals.want, income),
    savings: div(totals.saving, income)
  };

  return {
    actual: a,
    flags: {
      needs_high: a.needs > rules.needs,
      wants_high: a.wants > rules.wants,
      savings_low: a.savings < rules.savings
    }
  };
}

/* ---------- time value ---------- */

function emi(P, annualRate, n) {
  const r = annualRate / 12;
  return r
    ? (P * r * (1 + r) ** n) / ((1 + r) ** n - 1)
    : P / n;
}

const fvLump = (P, annualRate, years) =>
  P * (1 + annualRate) ** years;

function fvSip(monthly, annualRate, months) {
  const r = annualRate / 12;
  return r
    ? monthly * (((1 + r) ** months - 1) / r)
    : monthly * months;
}

const inflate = (target, rate, years) =>
  target * (1 + rate) ** years;

/* ---------- sinking fund ---------- */

const sinkingMonthly = (target, saved, months) =>
  months > 0
    ? Math.max(0, target - saved) / months
    : Math.max(0, target - saved);

const monthsToTarget = (target, saved, monthly) =>
  target <= saved
    ? 0
    : monthly > 0
      ? Math.ceil((target - saved) / monthly)
      : Infinity;

function monthsUntil(dateStr, now = new Date()) {
  const d = new Date(dateStr);

  return Math.max(
    0,
    (d.getFullYear() - now.getFullYear()) * 12 +
    d.getMonth() - now.getMonth()
  );
}

/* ---------- main goal compatibility helper ---------- */

/** Main goal = lowest priority number among unfinished goals. */
function mainGoal(goals = [], now = new Date()) {
  const open = goals
    .filter((g) => (+g.saved || 0) < (+g.target || 0))
    .sort((a, b) => a.priority - b.priority);

  if (!open.length) return null;

  const g = open[0];

  return {
    ...g,
    monthly: sinkingMonthly(
      +g.target || 0,
      +g.saved || 0,
      monthsUntil(g.due, now)
    )
  };
}

/* ---------- protected goals ---------- */

/**
 * Returns every unfinished goal with priority 1, 2 or 3.
 * Goals are sorted by priority.
 *
 * Each goal's required monthly contribution is calculated
 * independently using its target, saved amount and due date.
 */
function protectedGoals(goals = [], now = new Date()) {
  return goals
    .filter((g) =>
      Number(g.priority) >= 1 &&
      Number(g.priority) <= 3 &&
      (+g.saved || 0) < (+g.target || 0)
    )
    .sort((a, b) => a.priority - b.priority)
    .map((g) => ({
      ...g,
      monthly: sinkingMonthly(
        +g.target || 0,
        +g.saved || 0,
        monthsUntil(g.due, now)
      )
    }));
}

/* ---------- purchase decision ----------

s = {
  income,
  expenses,
  essentials,
  liquid,
  emiTotal,
  goals,
  rules?,
  now?
}

liquid = cash + savings available for this calculation,
         excluding money already earmarked for goals.

Goal.saved is a virtual allocation and is not added again
to account balances.

Purchase priority:
Emergency fund -> Protected goals (1-3) -> Cash ->
Sinking fund -> EMI -> Defer.
*/

function evaluatePurchase(s, item) {
  const rules = s.rules || DEFAULT_RULES;
  const now = s.now || new Date();

  const surplus = s.income - s.expenses;

  // Calculate all unfinished priority 1, 2 and 3 goals.
  const protectedList = protectedGoals(s.goals || [], now);

  // Combine their monthly contribution requirements.
  const protectedMonthly = protectedList.reduce(
    (total, goal) => total + goal.monthly,
    0
  );

  // Money left after funding all protected goals.
  const freeSurplus = surplus - protectedMonthly;

  const efundNow = efundMonths(s.liquid, s.essentials);

  const efundGap = Math.max(
    0,
    rules.efund_months * s.essentials - s.liquid
  );

  const excessCash = Math.max(
    0,
    s.liquid - rules.efund_months * s.essentials
  );

  const runwayAfter = efundMonths(
    s.liquid - item.price,
    s.essentials
  );

  const sink = sinkingMonthly(item.price, 0, item.months);

  const sinkMonthsAtFree = monthsToTarget(
    item.price,
    0,
    freeSurplus
  );

  const loanMonths = Math.max(item.months, 12);
  const loanRate = rules.returns.debt + 0.06;

  const e = emi(item.price, loanRate, loanMonths);

  const emiAfter = emiRatio(
    s.emiTotal + e,
    s.income
  );

  const years = item.months / 12;

  const vehicle =
    item.months >= 60 ? 'equity' :
    item.months >= 36 ? 'debt' :
    'cash';

  const calc = {
    surplus: r2(surplus),

    // Compatibility with existing code.
    main_goal: protectedList[0]?.name || null,
    main_goal_monthly: r2(protectedList[0]?.monthly || 0),

    // New protected-goal information.
    protected_goals: protectedList.map((g) => ({
      name: g.name,
      priority: g.priority,
      monthly: r2(g.monthly)
    })),

    protected_goal_monthly: r2(protectedMonthly),
    free_surplus: r2(freeSurplus),

    sinking_monthly: r2(sink),
    sinking_months_at_free_surplus: sinkMonthsAtFree,

    emi: r2(e),
    emi_extra_cost: r2(e * loanMonths - item.price),
    emi_ratio_after: r2(emiAfter),

    invest_fv: r2(
      fvLump(item.price, rules.returns[vehicle], years)
    ),

    vehicle,

    efund_months: r2(efundNow),
    runway_after_cash_buy: r2(runwayAfter)
  };

  const out = (verdict, light, why) => ({
    verdict,
    light,
    why,
    calc
  });

  const isWant = item.kind === 'want';

  // 1. Emergency fund protection.
  if (efundGap > 0 && isWant) {
    return out(
      'BUILD_EFUND_FIRST',
      'red',
      `Emergency fund is ${r2(efundNow)} of ${rules.efund_months} months (short by ${r2(efundGap)}).`
    );
  }

  // 2. Priority 1-3 goals must fit within the monthly surplus.
  if (protectedMonthly > surplus) {
    return out(
      'MAIN_GOAL_FIRST',
      'red',
      `Your priority 1-3 goals require ${r2(protectedMonthly)}/month, but your monthly surplus is only ${r2(surplus)}.`
    );
  }

  // 3. Cash purchase is allowed only from money above the emergency fund.
  if (
    item.price <= excessCash &&
    runwayAfter >= rules.min_runway_after_purchase
  ) {
    return out(
      'PAY_CASH',
      'green',
      'Affordable from cash above your emergency fund; priority 1-3 goals remain protected.'
    );
  }

  // 4. Check whether the purchase can be funded after protected goals.
  if (sink <= freeSurplus && freeSurplus > 0) {
    return out(
      item.months >= 60 ? 'INVEST_FOR_IT' : 'SINKING_FUND',
      'green',
      `Save ${r2(sink)}/month. This fits within your ${r2(freeSurplus)} free surplus after priority 1-3 goals.`
    );
  }

  // 5. EMI is considered for necessary purchases.
  if (!isWant && emiAfter <= rules.emi_max) {
    return out(
      'EMI',
      'amber',
      `Need item; EMI ${r2(e)}/month keeps debt at ${r2(emiAfter * 100)}% of income.`
    );
  }

  // 6. Otherwise, defer the purchase.
  return out(
    'DEFER',
    'red',
    `Needs ${r2(sink)}/month, but free surplus after priority 1-3 goals is ${r2(freeSurplus)}. Extend the date (earliest ~${sinkMonthsAtFree} months).`
  );
}

/* ---------- public API ---------- */

const FinanceEngine = {
  DEFAULT_RULES,
  rentRatio,
  efundMonths,
  savingsRate,
  emiRatio,
  split,
  emi,
  fvLump,
  fvSip,
  inflate,
  sinkingMonthly,
  monthsToTarget,
  monthsUntil,
  mainGoal,
  protectedGoals,
  evaluatePurchase
};

if (typeof module !== 'undefined') {
  module.exports = FinanceEngine;
}

/* ---------- tests: run with `node finance-engine.js` ---------- */

if (typeof require !== 'undefined' && require.main === module) {
  const E = FinanceEngine;
  const now = new Date('2026-01-15');

  const near = (a, b, t = 0.01) =>
    Math.abs(a - b) <= t;

  const base = {
    income: 80000,
    expenses: 60000,
    essentials: 38000,
    liquid: 100000,
    emiTotal: 0,
    now,
    goals: [
      {
        name: 'Home down payment',
        target: 600000,
        saved: 0,
        due: '2027-01-15',
        priority: 1
      }
    ]
  };

  const tests = [
    ['rent ratio', () => near(E.rentRatio(24000, 80000), 0.3)],
    ['emergency fund', () => near(E.efundMonths(114000, 38000), 3)],
    ['savings rate', () => near(E.savingsRate(80000, 60000), 0.25)],
    ['EMI calculation', () => near(E.emi(100000, 0.12, 12), 8884.88)],
    ['sinking fund', () => E.sinkingMonthly(60000, 0, 4) === 15000],
    ['main goal monthly', () => E.mainGoal(base.goals, now).monthly === 50000],

    [
      'all priority 1-3 goals are protected',
      () => {
        const goals = [
          { name: 'Goal 1', target: 120000, saved: 0, due: '2027-01-15', priority: 1 },
          { name: 'Goal 2', target: 60000, saved: 0, due: '2027-01-15', priority: 2 },
          { name: 'Goal 3', target: 24000, saved: 0, due: '2027-01-15', priority: 3 },
          { name: 'Goal 4', target: 120000, saved: 0, due: '2027-01-15', priority: 4 }
        ];

        const result = E.evaluatePurchase(
          { ...base, goals },
          { name: 'Phone', price: 10000, kind: 'want', months: 4 }
        );

        return result.calc.protected_goals.length === 3;
      }
    ],

    [
      'priority 4 goal is excluded',
      () => {
        const goals = [
          { name: 'Goal 4', target: 120000, saved: 0, due: '2027-01-15', priority: 4 }
        ];

        const result = E.evaluatePurchase(
          { ...base, goals },
          { name: 'Phone', price: 10000, kind: 'want', months: 4 }
        );

        return result.calc.protected_goal_monthly === 0;
      }
    ],

    [
      'monthly amounts of protected goals are combined',
      () => {
        const goals = [
          { name: 'Goal 1', target: 120000, saved: 0, due: '2027-01-15', priority: 1 },
          { name: 'Goal 2', target: 60000, saved: 0, due: '2027-01-15', priority: 2 }
        ];

        const result = E.evaluatePurchase(
          { ...base, goals },
          { name: 'Phone', price: 10000, kind: 'want', months: 4 }
        );

        return result.calc.protected_goal_monthly === 15000;
      }
    ]
  ];

  let fail = 0;

  tests.forEach(([name, test]) => {
    const ok = test();
    if (!ok) fail++;
    console.log(ok ? 'PASS' : 'FAIL', name);
  });

  console.log(fail ? `${fail} failed` : 'All passed');
}
