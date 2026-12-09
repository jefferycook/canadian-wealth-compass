/**
 * Issue #131: evaluation core, extra-payment lever and debt allocations.
 *
 * Every expected interest figure below is derived by hand (exact fractions,
 * year by year) in docs/OPTIMIZE-131-EVIDENCE.md, using the stated
 * convention: annual interest on the opening balance, then the scheduled
 * payment, then the extra payment, each capped at the balance. None is
 * copied from engine output.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { normalizeDraft } from "../draft";
import { runPlan } from "../engine";
import {
  frozenAccumulationPlan,
  frozenCouplePlan,
  frozenLockedInPlan,
  frozenRegressionPlan,
  frozenSurvivorPlan,
} from "../phase0-freeze.fixtures";
import { projection } from "../projection";
import { runScenario, runScenarioSet } from "../scenario";
import type { LiabilityInput, PlanInputs } from "../types";
import * as optimize from "./index";
import {
  classifyBasis,
  debtAllocations,
  debtFreeTimeline,
  debtSchedule,
  evaluateAction,
  interestAvoidedOn,
  DEFAULT_SENSITIVITY,
  LOWER_RETURN_SHIFT_PP,
  MAX_PREPAYABLE_DEBTS,
  orderEvaluations,
  PRIORITY_MEASURES,
  sensitivityShifts,
  VARIABLE_RATE_SHIFT_PP,
  type AllocationResult,
  type CandidateAction,
  type DebtAllocationReport,
  type Evaluation,
  type ShownAllocation,
} from "./index";
import { debt, workingHousehold } from "./optimize.fixtures";

const START = { startYear: 2026 };

// runScenario uses the calendar year; pin only the date, not timers.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-15T12:00:00Z"));
});
afterAll(() => vi.useRealTimers());

const known = (extra: Partial<LiabilityInput> = {}): Partial<LiabilityInput> => ({
  rateType: "fixed",
  interestDeductible: false,
  prepaymentAllowance: 5000,
  ...extra,
});

function labels(r: DebtAllocationReport): string[] {
  return r.allocations.map((a) => a.label);
}

/** The allocation, required to be one whose comparison is shown. */
function shown(a: AllocationResult): ShownAllocation {
  if (a.evaluation.basis === "withheld") throw new Error(`expected a shown allocation: ${a.label}`);
  return a as ShownAllocation;
}

function avoided(r: DebtAllocationReport, label: string) {
  return shown(r.allocations.find((a) => a.label === label)!).interestAvoided;
}

const DEDUCTIBILITY = "debt.interestDeductibility";

/* ------------------------------------------------------------------ */
/* AC2: the default path is unchanged                                  */
/* ------------------------------------------------------------------ */

describe("extra-payment lever and optional debt fields (AC2)", () => {
  const plans: [string, () => PlanInputs][] = [
    ["regression (mortgage)", frozenRegressionPlan],
    ["couple", frozenCouplePlan],
    ["accumulation", frozenAccumulationPlan],
    ["locked-in", frozenLockedInPlan],
    ["survivor", frozenSurvivorPlan],
  ];

  it.each(plans)("%s: an empty extra-payment list projects byte-identically", (_n, make) => {
    const plain = JSON.stringify(projection(make(), START));
    expect(JSON.stringify(projection(make(), { ...START, extraDebtPayments: [] }))).toBe(plain);
  });

  it("optional debt fields set to null do not change the projection", () => {
    const plan = frozenRegressionPlan();
    const withNulls: PlanInputs = {
      ...plan,
      liabilities: plan.liabilities.map((l) => ({
        ...l,
        kind: null,
        minPayment: null,
        rateType: null,
        prepaymentAllowance: null,
        interestDeductible: null,
        renewalDate: null,
      })),
    };
    const a = projection(plan, START);
    const b = projection(withNulls, START);
    expect(JSON.stringify(b.rows)).toBe(JSON.stringify(a.rows));
    expect(b.componentStatuses).toEqual(a.componentStatuses);
  });

  it("the deductibility component is never engaged without an extra payment", () => {
    for (const [, make] of plans) {
      const P = projection(make(), START);
      expect(P.componentStatuses.find((c) => c.component === DEDUCTIBILITY)).toMatchObject({
        engaged: false,
        status: "UNSUPPORTED",
      });
    }
  });

  it("an extra payment on a debt not stated as non-deductible engages the component in the run", () => {
    const engaged = (
      interestDeductible: boolean | null | undefined,
      over: { retAge?: number; annualCap?: number } = {},
    ) => {
      const inputs = normalizeDraft(
        workingHousehold({
          people: [{ ...workingHousehold().people[0]!, retAge: over.retAge ?? 65 }],
          liabilities: [
            debt(
              "A",
              10000,
              0.05,
              2000,
              interestDeductible === undefined ? {} : { interestDeductible },
            ),
          ],
        }),
      );
      const P = projection(inputs, {
        ...START,
        extraDebtPayments: [
          { liabilityIndex: 0, amt: 1200, owner: "A", annualCap: over.annualCap ?? null },
        ],
      });
      return {
        engaged: P.componentStatuses.find((c) => c.component === DEDUCTIBILITY)!.engaged,
        P,
      };
    };
    // Deductible, and unknown in either spelling: engaged.
    expect(engaged(true).engaged).toBe(true);
    expect(engaged(null).engaged).toBe(true);
    expect(engaged(undefined).engaged).toBe(true);
    // Stated as not deductible: not engaged.
    expect(engaged(false).engaged).toBe(false);
    // Engaged by the direction, not by whether a payment ends up being made
    // (a retired payer, or a zero cap), so the basis of a comparison never
    // turns on a rate or a timing detail.
    expect(engaged(true, { retAge: 45 }).engaged).toBe(true);
    expect(engaged(true, { annualCap: 0 }).engaged).toBe(true);
    expect(engaged(false, { retAge: 45 }).engaged).toBe(false);

    // It is an ordinary engaged, non-VERIFIED component: every row of such a
    // run carries its reason.
    const { P } = engaged(true);
    expect(P.rows[0]!.validity).toBe("APPROXIMATE");
    expect(P.rows[0]!.validityReasons.map((r) => r.code)).toContain(
      "DEBT_INTEREST_DEDUCTIBILITY_NOT_MODELLED",
    );
    expect(P.rows[P.rows.length - 1]!.validityReasons.map((r) => r.code)).toContain(
      "DEBT_INTEREST_DEDUCTIBILITY_NOT_MODELLED",
    );
  });

  it("the scenario layer carries the blocker on every path, not only through evaluateAction", () => {
    const d = workingHousehold({
      liabilities: [
        debt("Investment loan", 10000, 0.05, 2000, known({ interestDeductible: true })),
      ],
    });
    const patch = { extraDebtPayments: [{ liabilityIndex: 0, monthly: 100, owner: "A" as const }] };
    // A run requested directly (as a scenario surface or a server function would).
    const run = runScenario(d, patch);
    expect(run.adviceGate.adviceWithheld).toBe(true);
    expect(run.adviceGate.adviceBlockers).toContain(DEDUCTIBILITY);
    expect(run.adviceGate.adviceReasons.map((r) => r.code)).toContain(
      "DEBT_INTEREST_DEDUCTIBILITY_NOT_MODELLED",
    );
    // The existing comparison gate picks it up with no change to that code.
    const set = runScenarioSet(d, patch);
    expect(set.baselineAdviceGate.adviceBlockers).not.toContain(DEDUCTIBILITY);
    expect(set.comparisonAdviceGate.adviceBlockers).toContain(DEDUCTIBILITY);
    // Stated as not deductible, the same request engages nothing new.
    const plain = runScenario(
      workingHousehold({ liabilities: [debt("Loan", 10000, 0.05, 2000, known())] }),
      patch,
    );
    expect(plain.adviceGate.adviceBlockers).not.toContain(DEDUCTIBILITY);
  });

  it("an extra payment follows the hand-derived schedule, stops at retirement and respects the cap", () => {
    const inputs = normalizeDraft(
      workingHousehold({ liabilities: [debt("A", 10000, 0.05, 2000)] }),
    );
    // Hand schedule with $1,200 extra a year: 7300, 4465, 1488.25, 0.
    const P = projection(inputs, {
      ...START,
      extraDebtPayments: [{ liabilityIndex: 0, amt: 1200, owner: "A" }],
    });
    expect(P.rows.slice(0, 5).map((r) => r.liabTotal)).toEqual([
      expect.closeTo(7300, 9),
      expect.closeTo(4465, 9),
      expect.closeTo(1488.25, 9),
      0,
      0,
    ]);
    // Cash accounting: the extra is funded like the scheduled payment.
    expect(P.rows[0]!.liabPay).toBeCloseTo(3200, 9);

    // Capped at $600: 7900, 5695, 3379.75, 948.7375, 0 (final scheduled payment).
    const capped = projection(inputs, {
      ...START,
      extraDebtPayments: [{ liabilityIndex: 0, amt: 1200, owner: "A", annualCap: 600 }],
    });
    expect(capped.rows.slice(0, 5).map((r) => r.liabTotal)).toEqual([
      expect.closeTo(7900, 9),
      expect.closeTo(5695, 9),
      expect.closeTo(3379.75, 9),
      expect.closeTo(948.7375, 9),
      0,
    ]);

    // A retired payer makes no extra payment.
    const retired = normalizeDraft(
      workingHousehold({
        people: [{ ...workingHousehold().people[0]!, retAge: 45 }],
        liabilities: [debt("A", 10000, 0.05, 2000)],
      }),
    );
    const none = projection(retired, START);
    const withExtra = projection(retired, {
      ...START,
      extraDebtPayments: [{ liabilityIndex: 0, amt: 1200, owner: "A" }],
    });
    expect(withExtra.rows.map((r) => r.liabTotal)).toEqual(none.rows.map((r) => r.liabTotal));
  });

  it("debtSchedule mirrors the projection's debt balances", () => {
    const d = workingHousehold({
      inflation: 0.02,
      liabilities: [debt("A", 10000, 0.05, 2000), debt("B", 30000, 0.04, 3000)],
    });
    const inputs = normalizeDraft(d);
    const P = projection(inputs, {
      ...START,
      extraDebtPayments: [{ liabilityIndex: 1, amt: 2400, owner: "A", annualCap: 2500 }],
    });
    const years = P.rows.length;
    const a = debtSchedule(inputs.liabilities[0]!, { years, inflation: 0.02 });
    const b = debtSchedule(inputs.liabilities[1]!, {
      years,
      inflation: 0.02,
      extraAnnual: 2400,
      extraYears: 20,
      annualCap: 2500,
    });
    P.rows.forEach((r, k) => {
      expect(r.liabTotal).toBeCloseTo(a.balances[k]! + b.balances[k]!, 6);
    });
  });
});

/* ------------------------------------------------------------------ */
/* AC3: hand-derived allocation fixtures                               */
/* ------------------------------------------------------------------ */

describe("debt allocations, hand-derived fixtures (AC3)", () => {
  it("two debts at different rates, one amount", () => {
    const r = debtAllocations(
      workingHousehold({
        liabilities: [
          debt("Loan 5%", 10000, 0.05, 2000, known()),
          debt("Loan 8%", 10000, 0.08, 2000, known()),
        ],
      }),
      { monthly: 100 },
    );
    // Either debt can take the whole $1,200 (allowance $5,000), so filling
    // one then the other duplicates the single-debt allocation.
    expect(labels(r)).toEqual([
      "$100/mo saved (non-registered)",
      "$100/mo extra on Loan 5%",
      "$100/mo extra on Loan 8%",
    ]);
    expect(r.excluded).toEqual([]);
    expect(avoided(r, "$100/mo extra on Loan 5%")).toEqual([
      expect.objectContaining({ atStatedRate: 634.47, certainty: "contractual" }),
    ]);
    expect(avoided(r, "$100/mo extra on Loan 8%")).toEqual([
      expect.objectContaining({ atStatedRate: 1307.3, certainty: "contractual" }),
    ]);
    for (const a of r.allocations) expect(a.evaluation.basis).not.toBe("withheld");
  });

  it("a prepayment allowance smaller than the amount", () => {
    const r = debtAllocations(
      workingHousehold({
        liabilities: [debt("Mortgage", 20000, 0.06, 3000, known({ prepaymentAllowance: 600 }))],
      }),
      { monthly: 100 },
    );
    // $1,200 on the mortgage would exceed the $600 allowance: not generated.
    expect(labels(r)).toEqual([
      "$100/mo saved (non-registered)",
      "$50/mo extra on Mortgage, $50/mo saved (non-registered)",
    ]);
    const split = shown(r.allocations[1]!);
    expect(split.debts).toEqual([
      { liabilityIndex: 0, name: "Mortgage", monthly: 50, minimumTopUpAnnual: 0 },
    ]);
    expect(split.savingMonthly).toBe(50);
    expect(split.interestAvoided[0]!.atStatedRate).toBe(1260.84);
    expect(split.investment?.certainty).toBe("uncertain");
  });

  it("a debt with unknown prepayment terms", () => {
    const r = debtAllocations(
      workingHousehold({
        liabilities: [debt("Loan", 10000, 0.05, 2000, known({ prepaymentAllowance: null }))],
      }),
      { monthly: 100 },
    );
    expect(r.excluded).toEqual([
      expect.objectContaining({ liabilityIndex: 0, code: "PREPAYMENT_TERMS_UNKNOWN" }),
    ]);
    expect(labels(r)).toEqual(["$100/mo saved (non-registered)"]);
  });

  it("a variable-rate debt", () => {
    const r = debtAllocations(
      workingHousehold({
        liabilities: [debt("HELOC", 10000, 0.05, 2000, known({ rateType: "variable" }))],
      }),
      { monthly: 100 },
    );
    expect(labels(r)).toEqual(["$100/mo saved (non-registered)", "$100/mo extra on HELOC"]);
    const a = shown(r.allocations[1]!);
    expect(VARIABLE_RATE_SHIFT_PP).toBe(2);
    expect(a.interestAvoided).toEqual([
      {
        liabilityIndex: 0,
        name: "HELOC",
        atStatedRate: 634.47,
        certainty: "rate-dependent",
        atShiftedRate: { rate: 0.07, shiftPp: 2, interestAvoided: 1049.63 },
      },
    ]);
    expect(a.rateStress?.shiftPp).toBe(2);
    expect(a.rateStress?.evaluation.basis).not.toBe("withheld");
    // The second run really is at the higher rate: more debt in year one.
    const base = a.evaluation.baseline.debtByYear[0]!.value;
    const stressed =
      a.rateStress!.evaluation.basis !== "withheld"
        ? a.rateStress!.evaluation.baseline.debtByYear[0]!.value
        : 0;
    expect(base).toBe(8500);
    expect(stressed).toBe(8700);
  });

  it("the sensitivity sizes are defined once, stated in the output and configurable", () => {
    // One central definition.
    expect(DEFAULT_SENSITIVITY).toEqual({
      variableRateShiftPp: VARIABLE_RATE_SHIFT_PP,
      lowerReturnShiftPp: LOWER_RETURN_SHIFT_PP,
    });
    expect(DEFAULT_SENSITIVITY).toEqual({ variableRateShiftPp: 2, lowerReturnShiftPp: 2 });
    // A size that is not a positive number is treated as not stated.
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(sensitivityShifts({ variableRateShiftPp: bad, lowerReturnShiftPp: bad })).toEqual(
        DEFAULT_SENSITIVITY,
      );
    }
    expect(sensitivityShifts(null)).toEqual(DEFAULT_SENSITIVITY);

    const d = workingHousehold({
      liabilities: [debt("HELOC", 10000, 0.05, 2000, known({ rateType: "variable" }))],
    });
    // Defaults: the report states the sizes and what they are.
    const byDefault = debtAllocations(d, { monthly: 100 });
    expect(byDefault.sensitivity).toMatchObject({ variableRateShiftPp: 2, lowerReturnShiftPp: 2 });
    expect(byDefault.sensitivity.returnNote).toMatch(/2 percentage points lower/);
    expect(byDefault.sensitivity.returnNote).toMatch(/not a forecast/);
    expect(byDefault.sensitivity.returnNote).toMatch(/not a worst case/);
    expect(byDefault.sensitivity.rateNote).toMatch(/not a forecast/);
    const saved = shown(byDefault.allocations[0]!);
    expect(saved.investment?.note).toBe(byDefault.sensitivity.returnNote);
    expect(saved.investment?.lowerReturn.shiftPp).toBe(2);
    expect(shown(byDefault.allocations[1]!).rateStress?.note).toBe(byDefault.sensitivity.rateNote);

    // Stated sizes replace the defaults everywhere they are used. At 5% + 3
    // points the HELOC is the hand-derived 8% loan (figure B: 1,307.30).
    const stated = debtAllocations(d, {
      monthly: 100,
      sensitivity: { variableRateShiftPp: 3, lowerReturnShiftPp: 1 },
    });
    expect(stated.sensitivity).toMatchObject({ variableRateShiftPp: 3, lowerReturnShiftPp: 1 });
    expect(stated.sensitivity.returnNote).toMatch(/1 percentage points lower/);
    const heloc = shown(stated.allocations[1]!);
    expect(heloc.interestAvoided[0]!.atShiftedRate).toEqual({
      rate: 0.08,
      shiftPp: 3,
      interestAvoided: 1307.3,
    });
    expect(heloc.rateStress?.shiftPp).toBe(3);
    expect(shown(stated.allocations[0]!).investment?.lowerReturn.shiftPp).toBe(1);
    // The stated rate is untouched by the choice of shift.
    expect(heloc.interestAvoided[0]!.atStatedRate).toBe(634.47);
  });

  it("a deductible debt: the comparison is withheld", () => {
    const r = debtAllocations(
      workingHousehold({
        liabilities: [
          debt("Investment loan", 10000, 0.05, 2000, known({ interestDeductible: true })),
        ],
      }),
      { monthly: 100 },
    );
    expect(labels(r)).toEqual([
      "$100/mo saved (non-registered)",
      "$100/mo extra on Investment loan",
    ]);
    const w = r.allocations[1]!.evaluation;
    expect(w.basis).toBe("withheld");
    expect(w.blockers).toEqual([
      expect.objectContaining({ component: "taxYear.derived", canReverseComparison: false }),
      expect.objectContaining({
        component: DEDUCTIBILITY,
        engagedBy: ["alternative"],
        canReverseComparison: true,
        reason: expect.objectContaining({ code: "DEBT_INTEREST_DEDUCTIBILITY_NOT_MODELLED" }),
      }),
    ]);
    expect(Object.keys(w).sort()).toEqual(["action", "actionId", "basis", "blockers", "label"]);
    // The allocation around it carries the split that was asked about and
    // nothing calculated: no interest avoided, no sensitivity run. (At 5% the
    // pre-tax figure would be 634.47; it must not appear anywhere.)
    const allocation = r.allocations[1]!;
    expect(Object.keys(allocation).sort()).toEqual([
      "debts",
      "evaluation",
      "id",
      "label",
      "savingMonthly",
    ]);
    expect(allocation.debts).toEqual([
      { liabilityIndex: 0, name: "Investment loan", monthly: 100, minimumTopUpAnnual: 0 },
    ]);
    expect(JSON.stringify(allocation)).not.toMatch(/634|interestAvoided|rateStress|lowerReturn/);
    // The saving alternative beside it is shown, with its measures.
    expect(shown(r.allocations[0]!).evaluation.difference).toBeDefined();
    // Unknown deductibility is treated the same way.
    const unknown = debtAllocations(
      workingHousehold({
        liabilities: [debt("Loan", 10000, 0.05, 2000, known({ interestDeductible: null }))],
      }),
      { monthly: 100 },
    );
    expect(unknown.allocations[1]!.evaluation.basis).toBe("withheld");
    // Saving does not involve the debt, so it is not withheld.
    expect(r.allocations[0]!.evaluation.basis).not.toBe("withheld");
  });
});

/* ------------------------------------------------------------------ */
/* Feasibility rules                                                   */
/* ------------------------------------------------------------------ */

describe("feasibility", () => {
  it("tops up an unmet contractual minimum before anything else", () => {
    const r = debtAllocations(
      workingHousehold({
        liabilities: [
          debt("Card", 3000, 0.2, 600, known({ minPayment: 900, prepaymentAllowance: null })),
        ],
      }),
      { monthly: 100 },
    );
    // $300 a year of the $1,200 must reach the card; the rest has nowhere
    // confirmed to go but saving.
    expect(r.allocations).toHaveLength(1);
    expect(r.allocations[0]!.debts).toEqual([
      { liabilityIndex: 0, name: "Card", monthly: 25, minimumTopUpAnnual: 300 },
    ]);
    expect(r.allocations[0]!.savingMonthly).toBe(75);

    const short = debtAllocations(
      workingHousehold({
        liabilities: [debt("Card", 3000, 0.2, 600, known({ minPayment: 3000 }))],
      }),
      { monthly: 100 },
    );
    expect(short.allocations).toEqual([]);
    expect(short.rejected.map((x) => x.code)).toEqual(["MINIMUMS_EXCEED_AMOUNT"]);
  });

  it("does not draw down a stated reserve", () => {
    const d = workingHousehold({
      liabilities: [debt("Loan", 10000, 0.08, 2000, known())],
    });
    const free = debtAllocations(d, { monthly: 100 });
    expect(free.allocations).toHaveLength(2);
    // The baseline's accessible balance in year one is the reserve floor: the
    // debt payment lowers it below, the saving alternative does not.
    const floor = shown(free.allocations[0]!).evaluation.baseline.accessibleByYear[0]!.value;
    const r = debtAllocations(d, { monthly: 100, reserve: floor });
    expect(labels(r)).toEqual(["$100/mo saved (non-registered)"]);
    expect(r.rejected).toEqual([
      expect.objectContaining({ label: "$100/mo extra on Loan", code: "RESERVE_DRAWN_DOWN" }),
    ]);
  });

  it("applies the reserve to a withheld allocation too: withholding does not waive feasibility", () => {
    const d = workingHousehold({
      liabilities: [debt("Loan", 10000, 0.05, 2000, known({ interestDeductible: true }))],
    });
    // Without a reserve the repayment is listed, withheld.
    const free = debtAllocations(d, { monthly: 100 });
    expect(free.allocations.map((a) => a.evaluation.basis)).toEqual(["illustrative", "withheld"]);
    // With the baseline's first-year accessible balance as the reserve it is
    // rejected, exactly as the same repayment on a non-deductible debt is.
    const floor = shown(free.allocations[0]!).evaluation.baseline.accessibleByYear[0]!.value;
    const r = debtAllocations(d, { monthly: 100, reserve: floor });
    expect(labels(r)).toEqual(["$100/mo saved (non-registered)"]);
    expect(r.rejected).toEqual([
      expect.objectContaining({ label: "$100/mo extra on Loan", code: "RESERVE_DRAWN_DOWN" }),
    ]);
    // The rejection states the rule and carries no balance.
    expect(Object.keys(r.rejected[0]!).sort()).toEqual(["code", "detail", "id", "label"]);
  });

  it("refuses a remainder with nowhere to go rather than inventing an account", () => {
    const d = workingHousehold({
      accounts: workingHousehold().accounts.filter((a) => a.type !== "NONREG"),
      liabilities: [debt("Mortgage", 20000, 0.06, 3000, known({ prepaymentAllowance: 600 }))],
    });
    const r = debtAllocations(d, { monthly: 100 });
    expect(r.savingAlternative).toBe("unavailable");
    expect(r.allocations).toEqual([]);
    expect(r.rejected.map((x) => x.code)).toEqual(["REMAINDER_UNPLACED", "REMAINDER_UNPLACED"]);
  });

  it("a figure of the higher-rate run is never shown when that comparison is withheld", () => {
    // A deductible variable-rate debt that the scheduled payment clears in
    // year one at the stated rate (1,000 x 1.05 = 1,050 <= 1,060) but not at
    // the stated rate plus 2 points (1,070 > 1,060), with a contractual
    // minimum $100 above the scheduled payment. The top-up is directed at the
    // debt in every candidate. Before this rule the primary comparison was
    // shown and the 7% run was withheld while its interest figure (0.70)
    // was still returned.
    const r = debtAllocations(
      workingHousehold({
        liabilities: [
          debt(
            "HELOC",
            1000,
            0.05,
            1060,
            known({ rateType: "variable", interestDeductible: true, minPayment: 1160 }),
          ),
        ],
      }),
      { monthly: 100 },
    );
    expect(r.allocations.length).toBeGreaterThan(0);
    for (const a of r.allocations) {
      // Directed at a deductible debt: withheld at the stated rate too.
      expect(a.evaluation.basis).toBe("withheld");
      expect(Object.keys(a).sort()).toEqual([
        "debts",
        "evaluation",
        "id",
        "label",
        "savingMonthly",
      ]);
      expect(JSON.stringify(a)).not.toMatch(/interestAvoided|atShiftedRate|rateStress/);
    }
  });

  it("the shifted-rate figure is computed only when the higher-rate comparison is shown", () => {
    const heloc = debt("HELOC", 10000, 0.05, 2000, known({ rateType: "variable" }));
    const o = {
      years: 46,
      inflation: 0,
      extraAnnual: 1200,
      extraYears: 20,
      annualCap: 5000,
      shiftPp: 2,
    };
    // Shown: the hand-derived figures at 5% and at 7%.
    expect(interestAvoidedOn(heloc, 0, { ...o, stressShown: true })).toEqual({
      liabilityIndex: 0,
      name: "HELOC",
      atStatedRate: 634.47,
      certainty: "rate-dependent",
      atShiftedRate: { rate: 0.07, shiftPp: 2, interestAvoided: 1049.63 },
    });
    // Withheld higher-rate comparison: the label stays, the figure is absent.
    expect(interestAvoidedOn(heloc, 0, { ...o, stressShown: false })).toEqual({
      liabilityIndex: 0,
      name: "HELOC",
      atStatedRate: 634.47,
      certainty: "rate-dependent",
    });
    // A fixed rate never carries one.
    expect(
      interestAvoidedOn(debt("Loan", 10000, 0.05, 2000, known()), 0, { ...o, stressShown: true }),
    ).toEqual({ liabilityIndex: 0, name: "Loan", atStatedRate: 634.47, certainty: "contractual" });
  });

  it("holds for every allocation: no figure beside a withheld comparison", () => {
    // The invariant, over fixtures that mix shown and withheld results.
    const reports = [
      debtAllocations(
        workingHousehold({
          liabilities: [
            debt("Loan", 10000, 0.05, 2000, known()),
            debt("Investment loan", 10000, 0.06, 2000, known({ interestDeductible: true })),
            debt("HELOC", 10000, 0.05, 2000, known({ rateType: "variable" })),
            debt("Unknown", 10000, 0.07, 2000, known({ interestDeductible: null })),
          ],
        }),
        { monthly: 300, priorities: ["financial_security"] },
      ),
    ];
    let withheld = 0;
    let shownCount = 0;
    for (const r of reports) {
      for (const a of r.allocations) {
        if (a.evaluation.basis === "withheld") {
          withheld++;
          expect(Object.keys(a).sort()).toEqual([
            "debts",
            "evaluation",
            "id",
            "label",
            "savingMonthly",
          ]);
          continue;
        }
        shownCount++;
        const s = shown(a);
        // A shifted-rate figure only beside a shown higher-rate comparison.
        const stressShown = s.rateStress != null && s.rateStress.evaluation.basis !== "withheld";
        for (const i of s.interestAvoided) {
          if (i.atShiftedRate) expect(stressShown).toBe(true);
        }
        // A shown allocation never directs a payment at a debt that may be deductible.
        for (const d of s.debts) {
          expect(["Loan", "HELOC"]).toContain(d.name);
        }
      }
      // Withheld results take no position in the ordering.
      if (!r.ordering.ordered) throw new Error("expected ordered");
      expect(r.ordering.order).toHaveLength(shownCount);
      expect(r.ordering.withheld).toHaveLength(withheld);
    }
    expect(withheld).toBeGreaterThan(0);
    expect(shownCount).toBeGreaterThan(0);
  }, 60_000);

  it("refuses the whole request, with a reason, when it cannot be answered", () => {
    const loan = () => debt("Loan", 10000, 0.05, 2000, known());
    const refusal = (r: DebtAllocationReport) => {
      expect(r.allocations).toEqual([]);
      expect(r.ordering).toMatchObject({ ordered: false });
      expect(r.rejected).toHaveLength(1);
      expect(r.rejected[0]).toMatchObject({ id: "all" });
      return r.rejected[0]!.code;
    };
    // No amount.
    for (const monthly of [0, -50, Number.NaN]) {
      expect(
        refusal(debtAllocations(workingHousehold({ liabilities: [loan()] }), { monthly })),
      ).toBe("NO_AMOUNT_STATED");
    }
    // The payer has no working years: every lever here stops at retirement,
    // so an allocation would be listed with no effect at all.
    const retired = workingHousehold({
      people: [{ ...workingHousehold().people[0]!, curAge: 66, retAge: 65, employ: 0 }],
      liabilities: [loan()],
    });
    expect(refusal(debtAllocations(retired, { monthly: 100 }))).toBe("PAYER_NOT_WORKING");
    // More prepayable debts than are enumerated: refused, not truncated and
    // not thrown.
    const many = workingHousehold({
      liabilities: Array.from({ length: MAX_PREPAYABLE_DEBTS + 1 }, (_, k) =>
        debt(`Loan ${k + 1}`, 10000, 0.05, 2000, known()),
      ),
    });
    expect(refusal(debtAllocations(many, { monthly: 100 }))).toBe("TOO_MANY_PREPAYABLE_DEBTS");
    // Exactly the limit is still enumerated.
    const atLimit = workingHousehold({
      liabilities: many.liabilities.slice(0, MAX_PREPAYABLE_DEBTS),
    });
    expect(debtAllocations(atLimit, { monthly: 100 }).allocations).toHaveLength(
      MAX_PREPAYABLE_DEBTS + 1,
    );
  }, 60_000);

  it("the interest avoided describes the payments the projection actually makes", () => {
    const person = workingHousehold().people[0]!;
    // A single plan: the projection ignores a death age, so the extra runs
    // until the loan is gone (hand schedule A: 7300, 4465, 1488.25, 0 and
    // 634.47 avoided), whatever death age the draft carries.
    const single = debtAllocations(
      workingHousehold({
        people: [{ ...person, deathAge: 47 }],
        liabilities: [debt("Loan", 10000, 0.05, 2000, known())],
      }),
      { monthly: 100 },
    );
    const s = shown(single.allocations[1]!);
    expect(s.evaluation.alternative.debtByYear.slice(0, 4).map((y) => y.value)).toEqual([
      7300, 4465, 1488, 0,
    ]);
    expect(s.interestAvoided[0]!.atStatedRate).toBe(634.47);

    // A couple whose payer dies at 45 (two payments, at 43 and 44). By hand:
    // 7300; 4465; then scheduled only: 4465 x 1.05 - 2000 = 2688.25;
    // 2688.25 x 1.05 - 2000 = 822.6625; 822.6625 x 1.05 = 863.795625 paid.
    // Interest 500 + 365 + 223.25 + 134.4125 + 41.133125 = 1263.795625;
    // avoided 1797.13078125 - 1263.795625 = 533.33515625.
    const couple = debtAllocations(
      workingHousehold({
        planType: "married",
        people: [person, { ...person, id: "B", curAge: 43, employ: 70000, deathAge: 45 }],
        accounts: [
          ...workingHousehold().accounts,
          { ...workingHousehold().accounts[1]!, id: "acc_nonreg_b", owner: "B" },
        ],
        liabilities: [debt("Loan", 10000, 0.05, 2000, known())],
      }),
      { monthly: 100, payer: "B" },
    );
    const c = shown(couple.allocations[1]!);
    expect(c.evaluation.alternative.debtByYear.slice(0, 5).map((y) => y.value)).toEqual([
      7300, 4465, 2688, 823, 0,
    ]);
    expect(c.interestAvoided[0]!.atStatedRate).toBe(533.34);
  });

  it("measures the amount against the corrected first-year surplus", () => {
    const d = workingHousehold({ liabilities: [debt("Loan", 10000, 0.05, 2000, known())] });
    const inputs = normalizeDraft(d);
    const r0 = runPlan(inputs).rows[0]!;
    const surplus = Math.round(r0.afterTax) - 50000 - Math.round(r0.contribTotal) - 2000;
    expect(debtAllocations(d, { monthly: 100 }).surplus).toEqual({
      firstYear: surplus,
      status: "within",
    });
    expect(debtAllocations(d, { monthly: surplus }).surplus.status).toBe("exceeds");
    expect(debtAllocations({ ...d, currentSpend: null }, { monthly: 100 }).surplus.status).toBe(
      "unknown",
    );
  });
});

/* ------------------------------------------------------------------ */
/* AC4: basis                                                          */
/* ------------------------------------------------------------------ */

describe("basis (AC4)", () => {
  const extra: CandidateAction = {
    id: "extra",
    label: "$100/mo extra on Loan",
    patch: { extraDebtPayments: [{ liabilityIndex: 0, monthly: 100, owner: "A" }] },
  };
  const plan = (endAge: number, interestDeductible: boolean | null) =>
    workingHousehold({
      endAge,
      liabilities: [debt("Loan", 10000, 0.05, 2000, known({ interestDeductible }))],
    });

  it("the same allocation is verified, illustrative or withheld, with the reason", () => {
    // One 2026 year: every engaged component is VERIFIED.
    const v = evaluateAction(plan(45, false), extra);
    expect(v.basis).toBe("verified");
    expect(v.blockers).toEqual([]);

    // A second year uses an indexed tax year (APPROXIMATE).
    const i = evaluateAction(plan(46, false), extra);
    expect(i.basis).toBe("illustrative");
    expect(i.blockers).toEqual([
      expect.objectContaining({
        component: "taxYear.derived",
        engagedBy: ["baseline", "alternative"],
        canReverseComparison: false,
        reason: expect.objectContaining({ code: "TAX_YEAR_DERIVED" }),
      }),
    ]);
    expect(i.basis !== "withheld" && i.difference.debtByYear[0]!.value).toBe(-1200);

    // A component able to reverse the comparison withholds it, measures and all.
    const w = evaluateAction(plan(45, true), extra);
    expect(w.basis).toBe("withheld");
    expect(w.blockers.map((b) => [b.component, b.engagedBy, b.reason.code])).toEqual([
      [DEDUCTIBILITY, ["alternative"], "DEBT_INTEREST_DEDUCTIBILITY_NOT_MODELLED"],
    ]);
    expect("baseline" in w || "alternative" in w || "difference" in w).toBe(false);
  });

  it("reports the withdrawal order each projection ran, and when the two differ", () => {
    const d = plan(46, false);
    const same = evaluateAction(d, extra);
    if (same.basis === "withheld") throw new Error("expected a shown evaluation");
    expect(same.baseline.withdrawalOrder).toBe("nonreg_reg_tfsa");
    expect(same.alternative.withdrawalOrder).toBe("nonreg_reg_tfsa");
    expect(same.difference.withdrawalOrderChanged).toBe(false);
    // An alternative that runs another order says so, so its differences are
    // not read as the effect of the action alone.
    const other = evaluateAction(d, {
      id: "order",
      label: "Pro-rata withdrawals",
      patch: { strategy: "prorata" },
    });
    if (other.basis === "withheld") throw new Error("expected a shown evaluation");
    expect(other.alternative.withdrawalOrder).toBe("prorata");
    expect(other.difference.withdrawalOrderChanged).toBe(true);
  });

  it("classifyBasis applies the rule to any blocker set", () => {
    expect(classifyBasis({ baseline: [], alternative: [] }).basis).toBe("verified");
    expect(classifyBasis({ baseline: [], alternative: ["payroll.employeePremiums"] }).basis).toBe(
      "illustrative",
    );
    expect(
      classifyBasis({
        baseline: ["taxYear.derived"],
        alternative: ["taxYear.derived", DEDUCTIBILITY],
      }).basis,
    ).toBe("withheld");
  });

  it("the helper that holds a withheld evaluation's measures is not part of the public surface", () => {
    expect(Object.keys(optimize)).toContain("evaluateAction");
    expect(Object.keys(optimize)).not.toContain("evaluateWithMeasures");
  });
});

/* ------------------------------------------------------------------ */
/* AC5: ordering                                                       */
/* ------------------------------------------------------------------ */

describe("ordering by stated priorities (AC5)", () => {
  const d = workingHousehold({
    liabilities: [
      debt("Loan 5%", 10000, 0.05, 2000, known()),
      debt("Loan 8%", 10000, 0.08, 2000, known()),
    ],
  });
  let results: Evaluation[];
  beforeAll(() => {
    results = debtAllocations(d, { monthly: 100 }).allocations.map((a) => a.evaluation);
  });

  it("is unordered with no stated priorities", () => {
    for (const p of [null, undefined, []]) {
      const o = orderEvaluations(results, p);
      expect(o.ordered).toBe(false);
      expect(o.ordered === false && o.results).toEqual(results);
    }
    const report = debtAllocations(d, { monthly: 100 });
    expect(report.ordering).toMatchObject({ ordered: false, reason: "NO_STATED_PRIORITIES" });
  });

  it("two different priority lists order the same results differently", () => {
    const liquidity = orderEvaluations(results, ["liquidity"]);
    const security = orderEvaluations(results, ["financial_security"]);
    if (!liquidity.ordered || !security.ordered) throw new Error("expected ordered");
    const l = liquidity.order.map((r) => r.label);
    const s = security.order.map((r) => r.label);
    expect(l).toEqual([
      "$100/mo saved (non-registered)",
      "$100/mo extra on Loan 5%",
      "$100/mo extra on Loan 8%",
    ]);
    expect(s).toEqual([
      "$100/mo extra on Loan 8%",
      "$100/mo extra on Loan 5%",
      "$100/mo saved (non-registered)",
    ]);
    expect(liquidity.basis).toBe("illustrative");
    // Debt carried separates all three. The lowest accessible balance does
    // not separate the two repayments (each is $1,200 lower in year one), so
    // they share a position rather than being ranked by the order supplied.
    expect(security.ranks).toEqual([1, 2, 3]);
    expect(liquidity.ranks).toEqual([1, 2, 2]);
  });

  it("the priority-to-measure mapping is one table, and an ordering says what it compared", () => {
    expect(Object.keys(PRIORITY_MEASURES).sort()).toEqual([
      "financial_security",
      "legacy",
      "lifestyle",
      "liquidity",
      "retirement_age",
    ]);
    // Only the estate measure is approximate.
    expect(
      Object.entries(PRIORITY_MEASURES)
        .filter(([, m]) => m.approximate)
        .map(([p]) => p),
    ).toEqual(["legacy"]);
    const o = orderEvaluations(results, ["financial_security", "liquidity"]);
    if (!o.ordered) throw new Error("expected ordered");
    expect(o.comparedBy).toEqual([
      { priority: "financial_security", measure: PRIORITY_MEASURES.financial_security.measure },
      { priority: "liquidity", measure: PRIORITY_MEASURES.liquidity.measure },
    ]);
  });

  it("results the stated priorities do not separate share a position", () => {
    // Every alternative here meets the retirement age and has no shortfall.
    for (const p of [["retirement_age"], ["lifestyle"], ["retirement_age", "lifestyle"]] as const) {
      const o = orderEvaluations(results, [...p]);
      if (!o.ordered) throw new Error("expected ordered");
      expect(o.ranks).toEqual([1, 1, 1]);
      expect(o.order.map((r) => r.actionId)).toEqual(results.map((r) => r.actionId));
    }
    // A later priority breaks the tie the first one leaves.
    const o = orderEvaluations(results, ["retirement_age", "financial_security"]);
    expect(o.ordered && o.ranks).toEqual([1, 2, 3]);
    expect(o.ordered && o.order[0]!.label).toBe("$100/mo extra on Loan 8%");
  });

  it("legacy ordering is illustrative; withheld results take no position", () => {
    const legacy = orderEvaluations(results, ["legacy"]);
    expect(legacy.ordered && legacy.reasons.map((r) => r.code)).toContain(
      "ORDERING_BY_APPROXIMATE_ESTATE",
    );
    const verifiedOnly = results.map(
      (r) => ({ ...r, basis: "verified", blockers: [] }) as Evaluation,
    );
    const v = orderEvaluations(verifiedOnly, ["liquidity"]);
    const vl = orderEvaluations(verifiedOnly, ["liquidity", "legacy"]);
    expect(v.ordered && v.basis).toBe("verified");
    expect(vl.ordered && vl.basis).toBe("illustrative");

    const withheld: Evaluation = {
      actionId: "w",
      label: "w",
      action: { id: "w", label: "w", patch: {} },
      basis: "withheld",
      blockers: [],
    };
    const o = orderEvaluations([...results, withheld], ["liquidity"]);
    expect(o.ordered && o.order.map((r) => r.actionId)).not.toContain("w");
    expect(o.ordered && o.withheld.map((r) => r.actionId)).toEqual(["w"]);
  });
});

/* ------------------------------------------------------------------ */
/* Cash freed, and AC6                                                 */
/* ------------------------------------------------------------------ */

describe("debt-free timeline", () => {
  it("reports the year each debt ends and the payment freed", () => {
    const d = workingHousehold({
      liabilities: [
        debt("Loan 5%", 10000, 0.05, 2000),
        debt("Loan 8%", 10000, 0.08, 2000),
        debt("Never", 10000, 0.1, 500),
        debt("Paid", 0, 0.05, 1000),
      ],
    });
    // Hand schedules: the 5% loan clears in its sixth year (offset 5), the
    // 8% loan in its seventh (offset 6); $500 never covers $1,000 interest.
    expect(debtFreeTimeline(d, 2026)).toEqual([
      {
        liabilityIndex: 0,
        name: "Loan 5%",
        status: "ends_within_plan",
        endsYear: 2031,
        endsAtAge: 50,
        annualPaymentFreed: 2000,
      },
      {
        liabilityIndex: 1,
        name: "Loan 8%",
        status: "ends_within_plan",
        endsYear: 2032,
        endsAtAge: 51,
        annualPaymentFreed: 2000,
      },
      {
        liabilityIndex: 2,
        name: "Never",
        status: "not_within_plan",
        endsYear: null,
        endsAtAge: null,
        annualPaymentFreed: 0,
      },
      // No balance today: the projection pays nothing on it, so nothing is freed.
      {
        liabilityIndex: 3,
        name: "Paid",
        status: "already_repaid",
        endsYear: null,
        endsAtAge: null,
        annualPaymentFreed: 0,
      },
    ]);
    const P = runScenario(d, {});
    expect(P.output.years.find((y) => y.year === 2031)!.debtPayment).toBe(
      // Final 5% payment (hand schedule) + 8% loan + the never-ending loan.
      Math.round(1797.13078125 + 2000 + 500),
    );
  });
});

describe("determinism and run time (AC6)", () => {
  it("evaluation is deterministic; run time on the largest fixture is reported", () => {
    const d = workingHousehold({
      inflation: 0.02,
      people: [
        workingHousehold().people[0]!,
        { ...workingHousehold().people[0]!, id: "B", curAge: 43, employ: 70000 },
      ],
      planType: "married",
      accounts: [
        ...workingHousehold().accounts,
        { ...workingHousehold().accounts[1]!, id: "acc_nonreg_b", owner: "B" },
      ],
      liabilities: [
        debt(
          "Mortgage",
          350000,
          0.049,
          24000,
          known({ prepaymentAllowance: 3000, kind: "mortgage" }),
        ),
        debt("HELOC", 40000, 0.065, 6000, known({ rateType: "variable", kind: "line_of_credit" })),
        debt("Car", 18000, 0.079, 5400, known({ prepaymentAllowance: 2000, kind: "loan" })),
        debt("Card", 6000, 0.2, 1800, known({ prepaymentAllowance: 100000, kind: "credit_card" })),
      ],
    });
    const t0 = performance.now();
    const first = debtAllocations(d, {
      monthly: 500,
      priorities: ["financial_security", "liquidity"],
    });
    const ms = performance.now() - t0;
    const second = debtAllocations(d, {
      monthly: 500,
      priorities: ["financial_security", "liquidity"],
    });
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    // Reported in the pull request; not a pass/fail threshold.
    console.info(
      `[#131 AC6] largest fixture: ${first.allocations.length} allocations evaluated in ${Math.round(ms)} ms`,
    );
    expect(first.allocations.length).toBeGreaterThan(10);
  }, 60_000);
});
