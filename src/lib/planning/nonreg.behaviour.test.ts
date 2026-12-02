/**
 * CWC-T-07 — non-registered distribution / ACB behaviour pins.
 *
 * Pins the behaviours the 2026-08-21 Batch 0D audit of `nonreg.ts` confirmed
 * correct (docs/ENGINE-CORRECTNESS-BACKLOG.md, "Batch 0D audit of nonreg.ts"):
 *
 *  1. Distributions accrue off the EXPECTED return in a loss year, while the
 *     balance moves by the actual (shocked) return.
 *  2. Return of capital that drives ACB through zero realizes the excess as a
 *     capital gain instead of leaving a negative ACB (§6.3).
 *  3. Capital-gains distributions are taxed at the 50% inclusion rate, on the
 *     same line as realized gains.
 *  4. Reinvested distributions raise ACB.
 *
 * Plus ONE test documenting the CURRENT all-zero explicit-yields fallback
 * (finding D0D-1). That test pins present behaviour only; it is not an
 * endorsement of it. `resolveYields` is intentionally not changed here.
 *
 * Expected values are hand-derived from the plan inputs in each test, not
 * read back from the engine.
 */

import { describe, expect, it } from "vitest";
import { applyDistributionsToAcb, decomposeReturn, resolveYields, type YieldInput } from "./nonreg";
import { projection } from "./projection";
import { regressionFixturePlan } from "./fixtures";
import type { AccountInput, PlanInputs, ReturnMix } from "./types";

const ACCT = "acc_nonreg_pin";

/**
 * A single 60-year-old with one non-registered account and no other income:
 * no CPP/OAS in payment, no pension, no other assets or expenses. Every dollar
 * of taxable income in the first row comes from that account.
 */
function nonregOnlyPlan(opts: {
  bal: number;
  acb: number;
  mix: ReturnMix;
  yields?: YieldInput;
  ret: number;
  spendNeed?: number;
}): PlanInputs {
  const base = regressionFixturePlan();
  const account: AccountInput = {
    id: ACCT,
    name: "Pinned non-registered",
    type: "NONREG",
    owner: "A",
    bal: opts.bal,
    acb: opts.acb,
    eq: 100,
    mix: opts.mix,
    ...(opts.yields ? { yields: opts.yields } : {}),
    juris: "ON",
    conv: 0,
    unlock: 0,
    contrib: 0,
    contribEnd: 0,
    wd: 0,
    wdStart: 0,
    wdEnd: 0,
  };
  return {
    ...base,
    planType: "single",
    endAge: 62,
    spendNeed: opts.spendNeed ?? 0,
    indexationRate: 0,
    eqRet: opts.ret,
    fiRet: opts.ret,
    people: [
      {
        ...base.people[0]!,
        curAge: 60,
        retAge: 60,
        cpp: { amt: 0, age: 65 },
        oas: { amt: 0, age: 65 },
      },
    ],
    accounts: [account],
    expenses: [],
    hardAssets: [],
    liabilities: [],
  };
}

describe("pin: distributions accrue off the expected return in a loss year", () => {
  // Legacy mix, no explicit yields: 6% expected return, half interest, half
  // eligible dividends. Hand-derived: 500,000 × 6% × 0.5 = 15,000 interest and
  // 15,000 eligible dividends; distributionsTaxable (pre-gross-up) = 30,000.
  const plan = nonregOnlyPlan({
    bal: 500_000,
    acb: 500_000,
    mix: { int: 0.5, div: 0.5, cg: 0 },
    ret: 0.06,
  });

  it("unit: yields come from the expected return; the shock lands on price", () => {
    const y = resolveYields({ int: 0.5, div: 0.5, cg: 0 }, 0.06, null);
    const d = decomposeReturn(500_000, -0.3, y);
    expect(d.growth).toBeCloseTo(-150_000, 6);
    expect(d.interest).toBeCloseTo(15_000, 6);
    expect(d.eligDiv).toBeCloseTo(15_000, 6);
    // -150,000 total = -180,000 price + 30,000 distributions.
    expect(d.price).toBeCloseTo(-180_000, 6);
  });

  it("projection: a -30% shock year distributes exactly what an expected year does", () => {
    const calm = projection(plan).rows[0]!;
    const shocked = projection(plan, {
      shocks: [{ age: 60, pct: -30, years: 1 }],
    }).rows[0]!;

    expect(calm.distributionsTaxable).toBeCloseTo(30_000, 6);
    expect(shocked.distributionsTaxable).toBeCloseTo(30_000, 6);

    // The balance genuinely fell in the shock year: 500,000 × 0.70 = 350,000
    // versus 500,000 × 1.06 = 530,000. Identical distributions mean identical
    // tax, so the closing balances differ by exactly the 180,000 price gap.
    expect(shocked.balances[ACCT]!).toBeLessThan(500_000);
    expect(shocked.tax).toBeCloseTo(calm.tax, 6);
    expect(calm.balances[ACCT]! - shocked.balances[ACCT]!).toBeCloseTo(180_000, 6);
  });
});

describe("pin: ROC through zero ACB realizes the excess as a gain (§6.3)", () => {
  it("unit: ACB floors at zero and the excess is a realized gain", () => {
    // 500,000 × 4% ROC = 20,000 against an ACB of 8,000 → ACB 0, gain 12,000.
    const d = decomposeReturn(500_000, 0.04, {
      interest: 0,
      eligDiv: 0,
      cgDist: 0,
      roc: 0.04,
    });
    const mv = applyDistributionsToAcb(8_000, d);
    expect(mv.acb).toBe(0);
    expect(mv.realizedGain).toBeCloseTo(12_000, 6);
  });

  it("unit: ROC that stops exactly at zero realizes nothing", () => {
    const d = decomposeReturn(100_000, 0.05, {
      interest: 0,
      eligDiv: 0,
      cgDist: 0,
      roc: 0.05,
    });
    const mv = applyDistributionsToAcb(5_000, d);
    expect(mv.acb).toBeCloseTo(0, 9);
    expect(mv.realizedGain).toBe(0);
  });

  it("projection: the excess is taxable at 50% in that year and disclosed", () => {
    const r = projection(
      nonregOnlyPlan({
        bal: 500_000,
        acb: 8_000,
        mix: { int: 1, div: 0, cg: 0 },
        yields: { roc: 0.04 },
        ret: 0.04,
      }),
    );
    // 12,000 realized gain × 50% inclusion = 6,000.
    expect(r.rows[0]!.distributionsTaxable).toBeCloseTo(6_000, 6);
    expect(r.nonregDisclosures.some((s) => s.includes("below zero") && s.includes("§6.3"))).toBe(
      true,
    );
  });
});

describe("pin: cgDist is taxed at 50% inclusion on the realized-gain line", () => {
  it("projection: a capital-gains distribution enters taxable income at 50%", () => {
    // 500,000 × 2% cgDist = 10,000 → 5,000 taxable. Total return equals the
    // yield (price 0) and ACB starts at the balance, so no other gain arises.
    const row = projection(
      nonregOnlyPlan({
        bal: 500_000,
        acb: 500_000,
        mix: { int: 1, div: 0, cg: 0 },
        yields: { cgDist: 0.02 },
        ret: 0.02,
      }),
    ).rows[0]!;
    expect(row.distributionsTaxable).toBeCloseTo(5_000, 6);
    expect(row.taxable).toBeCloseTo(5_000, 0);
  });

  it("projection: equal cgDist and ROC-excess gains produce equal taxable amounts", () => {
    // cgDist: 500,000 × 2% = 10,000.
    const cg = projection(
      nonregOnlyPlan({
        bal: 500_000,
        acb: 500_000,
        mix: { int: 1, div: 0, cg: 0 },
        yields: { cgDist: 0.02 },
        ret: 0.02,
      }),
    ).rows[0]!;
    // ROC: 500,000 × 2% = 10,000 against ACB 0 → realized gain 10,000.
    const roc = projection(
      nonregOnlyPlan({
        bal: 500_000,
        acb: 0,
        mix: { int: 1, div: 0, cg: 0 },
        yields: { roc: 0.02 },
        ret: 0.02,
      }),
    ).rows[0]!;
    expect(cg.distributionsTaxable).toBeCloseTo(5_000, 6);
    expect(roc.distributionsTaxable).toBeCloseTo(cg.distributionsTaxable, 6);
  });
});

describe("pin: reinvested distributions raise ACB", () => {
  it("unit: interest, dividends and cgDist all add to ACB, even in a loss year", () => {
    // 200,000 × (1% + 2% + 0.5%) = 7,000 of reinvested, already-taxed income.
    const d = decomposeReturn(200_000, -0.15, {
      interest: 0.01,
      eligDiv: 0.02,
      cgDist: 0.005,
      roc: 0,
    });
    const mv = applyDistributionsToAcb(150_000, d);
    expect(mv.acb).toBeCloseTo(157_000, 6);
    expect(mv.realizedGain).toBe(0);
    // Balance falls to 170,000 while ACB rises to 157,000: the loss is
    // unrealized and nothing is taxed twice on disposition.
    expect(200_000 + d.growth).toBeCloseTo(170_000, 6);
  });

  it("unit: ROC is netted against the raise before the zero floor applies", () => {
    // ACB 1,000 + 3,000 interest − 2,000 ROC = 2,000; no gain realized.
    const d = decomposeReturn(100_000, 0.05, {
      interest: 0.03,
      eligDiv: 0,
      cgDist: 0,
      roc: 0.02,
    });
    const mv = applyDistributionsToAcb(1_000, d);
    expect(mv.acb).toBeCloseTo(2_000, 6);
    expect(mv.realizedGain).toBe(0);
  });
});

describe("D0D-1 current behaviour", () => {
  // pins PRE-D0D-1 behaviour; updated by CWC-T-11
  it("PRE-D0D-1 PIN: an all-zero explicit yield vector falls back to the legacy mix", () => {
    // D0D-1 (docs/ENGINE-CORRECTNESS-BACKLOG.md) records this as a defect: an
    // explicit "pays no distributions" vector is overruled by mix inference.
    // This test documents CURRENT behaviour only and is expected to be
    // updated by CWC-T-11 when resolveYields branches on presence instead.
    const zero = { interest: 0, eligDiv: 0, cgDist: 0, roc: 0 };
    const v = resolveYields({ int: 1, div: 0, cg: 0 }, 0.05, zero);
    expect(v).toEqual({ interest: 0.05, eligDiv: 0, cgDist: 0, roc: 0 });

    // End to end: 500,000 × 5% × mix.int 1 = 25,000 of interest is taxed even
    // though the account was told it distributes nothing.
    const row = projection(
      nonregOnlyPlan({
        bal: 500_000,
        acb: 500_000,
        mix: { int: 1, div: 0, cg: 0 },
        yields: zero,
        ret: 0.05,
      }),
    ).rows[0]!;
    expect(row.distributionsTaxable).toBeCloseTo(25_000, 6);
  });
});
