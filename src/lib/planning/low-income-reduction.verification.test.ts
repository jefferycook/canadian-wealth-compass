/**
 * Issue #101 (CR-1): independent verification of the applied low-income tax
 * reductions and of the four protected anchors they move.
 *
 * Written by the verifier, not by the session that implemented the reduction.
 * Nothing here calls `lowIncomeReductionCredit` or `applyLowIncomeReduction`,
 * and no statutory amount is read from the engine's records: each is keyed in
 * below from its source, with the arithmetic beside it.
 *
 * Three things are shown.
 *
 * 1. The engine's result equals a second calculation at every point of a
 *    grid. The second calculation takes the tax the engine computes with the
 *    reduction records removed (the calculation already on main, pinned by
 *    the existing hand benchmarks), finds the provincial tax inside it by
 *    difference, and subtracts the reduction worked out from the statute.
 * 2. The records are the whole change. With them removed the engine returns
 *    all seven frozen anchors of the previous engine.
 * 3. With them in place it returns the four new values the owner authorized
 *    as proposals on 2026-12-09, and the other three unchanged.
 *
 * Sources (re-read by the verifier on 2026-12-09):
 *  [BC-G] Province of B.C., "B.C. basic personal income tax credits" (last
 *         updated 2026-04-20): tax reduction credit for 2026: base amount
 *         $690, net income threshold $25,570, reduction factor 3.56%, maximum
 *         net income $44,952; "Budget 2026 increased the annual B.C. tax
 *         reduction credit from $575 to $690 for the 2026 to 2030 tax years";
 *         indexation paused for 2027 to 2030 and resuming for 2031.
 *  [BC-B] Province of B.C., "B.C. provincial budget tax changes" (last
 *         updated 2026-02-26): "Effective for the 2026 taxation year, the
 *         maximum B.C. tax reduction credit is increased by $115 to $690."
 *  [ON-L] Ontario Taxation Act, 2007, s.20 (e-Laws): (1) the credit is the
 *         amount by which twice the personal amount exceeds tax otherwise
 *         payable; (3) personal amount = A + B + C, A the basic reduction;
 *         (4) basic reduction $205 before indexation; (2) an individual with
 *         a cohabiting spouse "may include an eligible amount" only if their
 *         income is the higher. Subsection (2) governs the dependant amounts
 *         B and C and not the basic reduction, so each spouse has their own.
 *  [ON-F] CRA Form ON428, Ontario tax reduction: "74 Basic reduction"; "only
 *         the individual with the higher net income can claim the amounts on
 *         lines 75 and 76"; line 78 = line 77 x 2; line 79 = line 73; line 80
 *         = line 78 minus line 79; line 81 = line 73 minus line 80.
 *  [ON-M] Ontario Ministry of Finance, "Personal income tax rates and
 *         credits", 2026: basic reduction $300 (2025: $294; 294 x 1.019 =
 *         299.586). Read by the implementing session on 2026-12-08, and
 *         consistent with EY Global Tax News, "Canada: Ontario Budget 2026"
 *         (30 March 2026): no Ontario tax on taxable income up to $18,930,
 *         and (18,930 - 12,989) x 5.05% = 300.02.
 *  [ON-FS] Ontario, 2026 Ontario Economic Outlook and Fiscal Review (the 2026
 *         Fall Statement), descriptions of the tax provisions listed in the
 *         Taxation Transparency Report, 2026, "Ontario Tax Reduction": a
 *         basic exemption of $300 and a supplementary amount of $554 for
 *         each dependent child aged 18 or under and each dependant with a
 *         disability or infirmity. Read by the verifier on 2026-12-09, after
 *         PR #147 was integrated. It confirms the 300 keyed in below.
 */

import { describe, expect, it, vi } from "vitest";

import { lifetimeTax, runPlan } from "./engine";
import {
  frozenAccumulationPlan,
  frozenCouplePlan,
  frozenLockedInPlan,
  frozenRegressionPlan,
  frozenSurvivorPlan,
} from "./phase0-freeze.fixtures";
import { projection } from "./projection";
import { computeTax, householdTax, ontarioHealthPremium } from "./tax";
import type { ProvinceTax, TaxYear } from "./taxYears";
import type { IncomeComponents, ProvinceKey, TaxSettings } from "./types";

/** Set to true to make every tax year the engine asks for come back without reduction records. */
const records = vi.hoisted(() => ({ removed: false }));

const withoutRecords = (ty: TaxYear): TaxYear => ({
  ...ty,
  provinces: Object.fromEntries(
    Object.entries(ty.provinces).map(([key, p]) => {
      const { lowIncomeReduction: _removed, ...rest } = p;
      return [key, rest];
    }),
  ),
});

vi.mock("./taxYears", async (importOriginal) => {
  const real = await importOriginal<typeof import("./taxYears")>();
  return {
    ...real,
    getTaxYear: (...args: Parameters<typeof real.getTaxYear>) => {
      const ty = real.getTaxYear(...args);
      return records.removed ? withoutRecords(ty) : ty;
    },
  };
});

const { getTaxYear } = await import("./taxYears");

/* ------------------------------------------------------------------ */
/* 1. A second calculation, at every point of a grid                   */
/* ------------------------------------------------------------------ */

/**
 * The statutory amounts by year, keyed in by hand. Derived years follow the
 * engine's stated planning rule: the 2026 amount times the province's
 * indexation factor at 2% a year, rounded to the dollar, with B.C. paused for
 * 2027 to 2030 [BC-G].
 */
const STATUTE: Record<number, { bc: { max: number; threshold: number }; onBasic: number }> = {
  // [BC-G] and [ON-M].
  2026: { bc: { max: 690, threshold: 25570 }, onBasic: 300 },
  // B.C. paused. Ontario: 300 x 1.02^4 = 324.73 -> 325.
  2030: { bc: { max: 690, threshold: 25570 }, onBasic: 325 },
  // B.C. first indexed year: 690 x 1.02 = 703.8 -> 704; 25,570 x 1.02 =
  // 26,081.4 -> 26,081. Ontario: 300 x 1.02^5 = 331.22 -> 331.
  2031: { bc: { max: 704, threshold: 26081 }, onBasic: 331 },
  // B.C.: 1.02^15 = 1.345868; 690 x 1.345868 = 928.65 -> 929; 25,570 x
  // 1.345868 = 34,413.85 -> 34,414. Ontario: 1.02^19 = 1.456811; 300 x
  // 1.456811 = 437.04 -> 437.
  2045: { bc: { max: 929, threshold: 34414 }, onBasic: 437 },
};
const BC_RATE = 0.0356; // [BC-G]

/** A province that charges nothing, used to read the federal tax on its own. */
const noProvincialTax = (p: ProvinceTax): ProvinceTax => ({
  name: p.name,
  brackets: [{ up: Infinity, rate: 0 }],
  surtax: [],
  healthPremium: false,
  bpa: 0,
  ageAmt: 0,
  ageThresh: 0,
  penAmt: 0,
  divCredit: 0,
});

interface Second {
  /** The tax the second calculation expects. */
  tax: number;
  /** Provincial tax before the reduction (Ontario: Form ON428 line 73). */
  before: number;
  /** The reduction the statute gives, before it is limited to the tax. */
  credit: number;
}

function secondCalculation(
  province: "ON" | "BC",
  year: number,
  inc: IncomeComponents,
  opts: TaxSettings,
  ty: TaxYear,
): Second {
  const removed = withoutRecords(ty);
  const base = computeTax(inc, opts, removed);
  const federalOnly = computeTax(inc, opts, {
    ...removed,
    provinces: { ...removed.provinces, [province]: noProvincialTax(removed.provinces[province]!) },
  });
  // `marginalBase` is federal + provincial + health premium, before the OAS
  // recovery tax. The health premium is added after the reduction and is
  // never reduced by it (Taxation Act, 2007, Division C; ON428 line 89).
  const premium = province === "ON" ? ontarioHealthPremium(base.taxable) : 0;
  const before = base.marginalBase - federalOnly.marginalBase - premium;
  const s = STATUTE[year]!;
  const credit =
    province === "BC"
      ? Math.max(0, s.bc.max - BC_RATE * Math.max(0, base.netIncome - s.bc.threshold))
      : Math.max(0, 2 * s.onBasic - before);
  // Non-refundable: never more than the tax it reduces.
  return { tax: base.tax - Math.min(before, credit), before, credit };
}

describe("1. the applied reduction equals a second calculation from the statute", () => {
  const grid: IncomeComponents[] = [];
  for (const age of [45, 66, 72]) {
    for (const eligDiv of [0, 4000, 15000]) {
      for (const pensionShare of [0, 1]) {
        for (let ordinary = 0; ordinary <= 120000; ordinary += 250) {
          const pension = pensionShare * Math.min(ordinary, 20000);
          grid.push({
            ordinary,
            eligDiv,
            capGainsTaxable: 0,
            oasReceived: age >= 65 ? Math.min(ordinary, 8900) : 0,
            age,
            pensionEligible: pension,
          });
        }
      }
    }
  }

  it.each([
    ["ON", 2026],
    ["ON", 2030],
    ["ON", 2031],
    ["ON", 2045],
    ["BC", 2026],
    ["BC", 2030],
    ["BC", 2031],
    ["BC", 2045],
  ] as const)(
    "%s, %i: every grid point agrees to within a billionth of a dollar",
    (province, year) => {
      const ty = getTaxYear(year, 0.02);
      const prov = ty.provinces[province]!;
      const opts: TaxSettings = {
        provinceKey: province as ProvinceKey,
        fedBPA: ty.fedBpaMax,
        provBPA: prov.bpa,
        oasThresh: ty.oasThreshold,
        lifRate: 6,
      };
      let wholly = 0;
      let partly = 0;
      let none = 0;
      for (const inc of grid) {
        const second = secondCalculation(province, year, inc, opts, ty);
        const engine = computeTax(inc, opts, ty).tax;
        expect(Math.abs(engine - second.tax), JSON.stringify({ province, year, inc })).toBeLessThan(
          1e-9,
        );
        if (second.before > 0 && second.credit >= second.before) wholly++;
        else if (second.before > 0 && second.credit > 0) partly++;
        else if (second.before > 0) none++;
      }
      // The grid reaches all three cases: tax removed, tax reduced, no reduction.
      expect(wholly).toBeGreaterThan(50);
      expect(partly).toBeGreaterThan(50);
      expect(none).toBeGreaterThan(500);
    },
  );

  it("each spouse has their own basic reduction; no dependant amount is counted", () => {
    // Two Ontario spouses, each with 20,000 of ordinary income, age 45, 2026.
    // Each: Ontario (20,000 - 12,989) x 5.05% = 354.0555; reduction 600 -
    // 354.0555 = 245.9445; Ontario tax 108.111. Federal (20,000 - 16,452) x
    // 14% = 496.72. No health premium at 20,000. 604.831 each, 1,209.662.
    const ty = getTaxYear(2026);
    const opts: TaxSettings = {
      provinceKey: "ON",
      fedBPA: 16452,
      provBPA: 12989,
      oasThresh: ty.oasThreshold,
      lifRate: 6,
    };
    const spouse: IncomeComponents = {
      ordinary: 20000,
      eligDiv: 0,
      capGainsTaxable: 0,
      oasReceived: 0,
      age: 45,
    };
    const household = householdTax([spouse, { ...spouse }], opts, true, ty);
    expect(household.perPerson[0]!.tax).toBeCloseTo(604.831, 6);
    expect(household.perPerson[1]!.tax).toBeCloseTo(604.831, 6);
    expect(household.tax).toBeCloseTo(1209.662, 6);
    // With one dependant the higher-income spouse's reduction would be
    // 2 x (300 + 554) - 354.0555 = 1,353.9445, more than the tax, so that
    // spouse's Ontario tax would be nil and the household would pay 108.111
    // less. The engine has no dependant input and does not give that.
    expect(household.tax - 108.111).toBeCloseTo(1101.551, 6);
  });
});

/* ------------------------------------------------------------------ */
/* 2 and 3. The seven frozen anchors, without and with the records     */
/* ------------------------------------------------------------------ */

function anchors(): number[] {
  const single = frozenRegressionPlan();
  const locked = projection(frozenLockedInPlan(), { startYear: 2026 });
  return [
    lifetimeTax(runPlan(single, { startYear: 2026 })),
    lifetimeTax(runPlan({ ...single, indexationRate: 0 }, { startYear: 2026 })),
    lifetimeTax(projection(frozenCouplePlan(), { startYear: 2026 })),
    lifetimeTax(projection(frozenAccumulationPlan(), { startYear: 2026 })),
    lifetimeTax(locked),
    locked.rows[locked.rows.length - 1]!.totalPortfolio,
    lifetimeTax(projection(frozenSurvivorPlan(), { startYear: 2026 })),
  ];
}

/** F0-1 as frozen on main before this change (phase0-freeze.test.ts at 6622c0b). */
const BEFORE = [
  203810.54929381784, 282372.96093106666, 405474.4169965008, 1599948.233602659, 113282.75217087875,
  131458.02973093285, 274814.67627053545,
];
/** The values proposed under the owner's authorization of 2026-12-09. */
const AFTER = [
  197944.12011858987, 282372.96093106666, 405474.4169965008, 1599948.233602659, 112990.39880508474,
  134537.31124871472, 273943.4003945122,
];

describe("2. the records are the whole change", () => {
  it("with the reduction records removed, all seven anchors are the frozen values of the previous engine", () => {
    records.removed = true;
    try {
      const raw = anchors();
      raw.forEach((value, index) => expect(value).toBeCloseTo(BEFORE[index]!, 6));
    } finally {
      records.removed = false;
    }
  });
});

describe("3. with the records, four anchors move and three do not", () => {
  it("the new values, to the last digit the engine produces", () => {
    const raw = anchors();
    raw.forEach((value, index) => expect(value).toBeCloseTo(AFTER[index]!, 6));
    const moved = AFTER.map((value, index) => value !== BEFORE[index]);
    // Single (indexed), locked-in tax, locked-in terminal portfolio, survivor.
    expect(moved).toEqual([true, false, false, false, true, true, true]);
    // The movements, to the cent.
    expect(AFTER[0]! - BEFORE[0]!).toBeCloseTo(-5866.43, 2);
    expect(AFTER[4]! - BEFORE[4]!).toBeCloseTo(-292.35, 2);
    expect(AFTER[5]! - BEFORE[5]!).toBeCloseTo(3079.28, 2);
    expect(AFTER[6]! - BEFORE[6]!).toBeCloseTo(-871.28, 2);
  });

  it("the single plan: nothing moves before age 71, no year's tax rises, and the last five years pay only the health premium", () => {
    // Ages 91 to 95 (2057 to 2061): the plan's only tax is $450, the Ontario
    // Health Premium, which the reduction never touches. Ontario income tax
    // and federal tax are nil in each of those years.
    const rows = runPlan(frozenRegressionPlan(), { startYear: 2026 }).rows;
    for (const age of [91, 92, 93, 94, 95]) {
      expect(rows.find((row) => row.age === age)!.tax).toBeCloseTo(450, 6);
    }
    // No year's tax is higher than without the records, and none before 71 moves.
    records.removed = true;
    let previous: typeof rows;
    try {
      previous = runPlan(frozenRegressionPlan(), { startYear: 2026 }).rows;
    } finally {
      records.removed = false;
    }
    rows.forEach((row, index) => {
      const change = row.tax - previous[index]!.tax;
      expect(change).toBeLessThanOrEqual(1e-9);
      if (row.age < 71) expect(change).toBe(0);
    });
  });
});
