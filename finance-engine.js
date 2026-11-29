/* finance-engine.js : pure, dependency-free. Educational planning only. */

const DEFAULT_RULES = {
  rent_max: 0.30, rent_warn: 0.25,
  needs: 0.5, wants: 0.3, savings: 0.2,
  efund_months: 6, emi_max: 0.35,
  min_runway_after_purchase: 3,        // months of essentials left after buying
  returns: { equity: 0.10, debt: 0.065, cash: 0.03 }, // annual
  inflation: 0.06,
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

/* ---------- purchase decision ----------
 s    = { income, expenses, essentials, liquid, emiTotal, goals, rules?, now? }
        (liquid = cash+savings NOT earmarked for goals; goals[].saved is separate)
 item = { name, price, kind: 'need'|'want', months }  months = when you want it
 Priority order: efund -> main goal -> cash -> sinking -> EMI -> defer */
function evaluatePurchase(s, item) {
  const rules = s.rules || DEFAULT_RULES, now = s.now || new Date();
  const surplus = s.income - s.expenses;
  const mg = mainGoal(s.goals || [], now);
  const mgMonthly = mg ? mg.monthly : 0;
  const freeSurplus = surplus - mgMonthly;                       // what's left after main goal
  const efundNow = efundMonths(s.liquid, s.essentials);
  const efundGap = Math.max(0, rules.efund_months * s.essentials - s.liquid);
  const excessCash = Math.max(0, s.liquid - rules.efund_months * s.essentials);
  const runwayAfter = efundMonths(s.liquid - item.price, s.essentials);

  const sink = sinkingMonthly(item.price, 0, item.months);
  const sinkMonthsAtFree = monthsToTarget(item.price, 0, freeSurplus);
  const loanMonths = Math.max(item.months, 12);
  const loanRate = rules.returns.debt + 0.06;                    // assumed loan rate, edit as needed
  const e = emi(item.price, loanRate, loanMonths);
  const emiAfter = emiRatio(s.emiTotal + e, s.income);
  const years = item.months / 12;
  const vehicle = item.months >= 60 ? 'equity' : item.months >= 36 ? 'debt' : 'cash';
  const calc = {
    surplus: r2(surplus), main_goal: mg && mg.name, main_goal_monthly: r2(mgMonthly), free_surplus: r2(freeSurplus),
    sinking_monthly: r2(sink), sinking_months_at_free_surplus: sinkMonthsAtFree,
    emi: r2(e), emi_extra_cost: r2(e * loanMonths - item.price), emi_ratio_after: r2(emiAfter),
    invest_fv: r2(fvLump(item.price, rules.returns[vehicle], years)), vehicle,
    efund_months: r2(efundNow), runway_after_cash_buy: r2(runwayAfter),
  };

  const out = (verdict, light, why) => ({ verdict, light, why, calc });
  const isWant = item.kind === 'want';

  if (efundGap > 0 && isWant) return out('BUILD_EFUND_FIRST', 'red', `Emergency fund is ${r2(efundNow)} of ${rules.efund_months} months (short by ${r2(efundGap)}).`);
  if (mg && mgMonthly > surplus) return out('MAIN_GOAL_FIRST', 'red', `Main goal "${mg.name}" needs ${r2(mgMonthly)}/mo but surplus is ${r2(surplus)}.`);
  if (item.price <= excessCash && runwayAfter >= rules.min_runway_after_purchase)
    return out('PAY_CASH', 'green', 'Affordable from cash above your emergency fund; main goal unaffected.');
  if (sink <= freeSurplus && freeSurplus > 0)
    return out(item.months >= 60 ? 'INVEST_FOR_IT' : 'SINKING_FUND', 'green', `Save ${r2(sink)}/mo; fits in free surplus ${r2(freeSurplus)} after main goal.`);
  if (!isWant && emiAfter <= rules.emi_max)
    return out('EMI', 'amber', `Need item; EMI ${r2(e)}/mo keeps debt at ${r2(emiAfter * 100)}% of income.`);
  return out('DEFER', 'red', `Needs ${r2(sink)}/mo but free surplus is ${r2(freeSurplus)}. Extend the date (earliest ~${sinkMonthsAtFree} months).`);
}

const FinanceEngine = { DEFAULT_RULES, rentRatio, efundMonths, savingsRate, emiRatio, split, emi, fvLump, fvSip, inflate, sinkingMonthly, monthsToTarget, monthsUntil, mainGoal, evaluatePurchase };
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
