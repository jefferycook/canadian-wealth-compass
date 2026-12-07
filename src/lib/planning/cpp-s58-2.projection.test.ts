/**
 * CPP-5 (issue #98): end-to-end s.58(2) component path through `projection()`.
 *
 * FINANCIAL METHODOLOGY (ratified 2026-12-02, APPROXIMATE). Synthetic couples only; the
 * component amounts are invented, NOT Service Canada cases. Expected values are
 * derived by hand from CPP Act s.58(2)(c) (read with s.46(1), s.45(2) and the
 * s.42(1) MPEA definition) and written out next to each assertion. Published
 * parameters used: 2026 MPEA 69,180 (CRA YMPE 2022-2026, see taxYears.ts) and
 * the engine's existing 2026 CPP survivor table (flat rate 238.17/mo, survivor
 * max 65+ 904.59/mo, combined max 1,531.56/mo) for the LEGACY comparison.
 * Derivations: docs/CPP-5-S58-2-IMPLEMENTATION-EVIDENCE.md §4b.
 *
 * Indexation-off mode is `inflation: 0` (infFac = 1). Indexed mode uses 2%.
 */
import { describe, expect, it } from "vitest";

import { adviceGateFromStatuses } from "./advice-gate";
import {
  CPP_S58_LIMITATIONS,
  cppFactor,
  cppS58SurvivorForYear,
  validateCppComponentInput,
} from "./benefits";
import { runPlan } from "./engine";
import { regressionFixturePlan } from "./fixtures";
import { projection } from "./projection";
import { TAX_2026, cppMpea, cppMpeaPublished } from "./taxYears";
import type {
  CppComponentInput,
  CppSurvivorS58RowEntry,
  PlanInputs,
  ProjectionResult,
  ProjectionRow,
} from "./types";

/** Deceased spouse B: 15,000 + 900 + 120 = 16,020 / yr at 65 (synthetic). */
const B_REC: CppComponentInput = { base: 15000, firstAdditional: 900, secondAdditional: 120 };
const B_AMT = 16020;
/** Survivor A, ceiling not binding: 11,000 + 600 + 0 = 11,600 (synthetic). */
const A_REC: CppComponentInput = { base: 11000, firstAdditional: 600, secondAdditional: 0 };
const A_AMT = 11600;
/** Survivor A, ceiling binding in 2028: 13,095 + 600 + 0 = 13,695 (synthetic). */
const A_REC_BIND: CppComponentInput = { base: 13095, firstAdditional: 600, secondAdditional: 0 };
const A_AMT_BIND = 13695;
/*
 * Base ceiling = 25% of the s.42(1) MPEA for the ceiling year: the average of
 * the five YMPE values ending in that year. Published YMPE (CRA): 2022 64,900;
 * 2023 66,600; 2024 68,500; 2025 71,300; 2026 74,600; 2027 76,700. A later year
 * has no published YMPE; it is projected from 76,700 at the plan inflation rate
 * and THEN averaged. Published values always take precedence. With indexation
 * off (inflation 0):
 *   2026: (64,900 + 66,600 + 68,500 + 71,300 + 74,600) / 5 = 69,180 → 17,295
 *   2027: (66,600 + 68,500 + 71,300 + 74,600 + 76,700) / 5 = 71,540 → 17,885
 *   2028: (68,500 + 71,300 + 74,600 + 2 × 76,700) / 5     = 73,560 → 18,390
 *   2029: (71,300 + 74,600 + 3 × 76,700) / 5              = 75,200 → 18,800
 *   2030: (74,600 + 4 × 76,700) / 5                       = 76,280 → 19,070
 *   2031 and later: 76,700                                          → 19,175
 */
const CEILING_2028 = 18390;
const CEILING_2030 = 19070;

interface CoupleOpts {
  aCurAge: number;
  aCppAge: number;
  aAmt: number;
  aRec?: CppComponentInput | null | undefined;
  bCurAge: number;
  bDeathAge: number;
  bRec?: CppComponentInput | null | undefined;
  inflation?: number;
  endAge?: number;
}

/** Married couple; B dies in-plan. A is person index 0 (the survivor). */
function couple(o: CoupleOpts): PlanInputs {
  const base = regressionFixturePlan();
  return {
    ...base,
    taxYear: 2026,
    planType: "married",
    endAge: o.endAge ?? 80,
    inflation: o.inflation ?? 0,
    indexationRate: o.inflation ?? 0,
    spendNeed: 40000,
    strategy: "nonreg_reg_tfsa",
    expenses: [],
    otherIncome: [],
    lumpSums: [],
    hardAssets: [],
    liabilities: [],
    people: [
      {
        id: "A",
        firstName: "",
        lastName: "",
        curAge: o.aCurAge,
        retAge: 999,
        employ: 0,
        deathAge: 0,
        cpp: { amt: o.aAmt, age: o.aCppAge },
        ...(o.aRec !== undefined ? { cppComponents: o.aRec } : {}),
        oas: { amt: 9024, age: 65 },
        pen: { amt: 0, age: 65 },
        bridge: { amt: 0, end: 65 },
      },
      {
        id: "B",
        firstName: "",
        lastName: "",
        curAge: o.bCurAge,
        retAge: 999,
        employ: 0,
        deathAge: o.bDeathAge,
        cpp: { amt: B_AMT, age: 65 },
        ...(o.bRec !== undefined ? { cppComponents: o.bRec } : {}),
        oas: { amt: 9024, age: 65 },
        pen: { amt: 0, age: 65 },
        bridge: { amt: 0, end: 65 },
      },
    ],
    accounts: base.accounts
      .filter((a) => a.type === "TFSA" || a.type === "NONREG")
      .map((a) => ({ ...a, owner: "A", bal: 50_000, acb: 50_000 })),
  };
}

const run = (p: PlanInputs) => projection(p, { startYear: 2026 });
const legacyOf = (o: CoupleOpts) => run(couple({ ...o, aRec: undefined, bRec: undefined }));
const rowAt = (P: ProjectionResult, ageA: number): ProjectionRow => {
  const r = P.rows.find((x) => x.ages[0] === ageA);
  if (!r) throw new Error(`no row for A at ${ageA}`);
  return r;
};
const entry = (r: ProjectionRow): CppSurvivorS58RowEntry => {
  expect(r.cppSurvivorS58).toHaveLength(1);
  return r.cppSurvivorS58![0]!;
};
const comp = (P: ProjectionResult, id: string) =>
  P.componentStatuses.find((c) => c.component === id)!;
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

/*
 * Hand derivation, ceiling NOT binding (A = 11,000 / 600 / 0; B = 15,000 / 900 / 120),
 * indexation off, s.58(2)(c):
 *   ceiling (year 2030) = 0.25 × MPEA 76,280 = 19,070; room = 19,070 − 11,000 = 8,070
 *   (ceiling year 2028: 18,390, room 7,390; not binding either way).
 *   base:   A = 0.6 × 15,000 = 9,000; 0.4A = 3,600; 0.4 × 11,000 = 4,400; B = 3,600;
 *           A − B = 5,400; min(5,400, 8,070) = 5,400.
 *   first:  A = 0.6 × 900 = 540; 0.4A = 216; 0.4 × 600 = 240; B = 216; 324.
 *   second: A = 0.6 × 120 = 72; 0.4A = 28.8; 0.4 × 0 = 0; B = 0; 72.
 *   s.58(2) survivor's pension = 5,400 + 324 + 72 = 5,796 / yr.
 * Legacy scalar (age 65+): min(0.6 × 16,020 = 9,612, 10,855.08,
 *   18,378.72 − 11,600 = 6,778.72) = 6,778.72 / yr.
 */
const S58_NONBINDING = 5796;
const LEGACY_NONBINDING = 6778.72;

describe("deferrer: own pension starts AFTER the death year (s.58(2)(c))", () => {
  // A is 66 in 2026 and defers CPP to 70 (commences 2030). B is 68 and dies
  // at 70 (2028). 2028-2029: own pension not yet payable → legacy s.58(1).
  const o: CoupleOpts = {
    aCurAge: 66,
    aCppAge: 70,
    aAmt: A_AMT,
    aRec: A_REC,
    bCurAge: 68,
    bDeathAge: 70,
    bRec: B_REC,
  };
  const P = run(couple(o));
  const L = legacyOf(o);

  it("before own CPP starts, falls back to the legacy figure with the reason reported", () => {
    for (const age of [68, 69]) {
      const r = rowAt(P, age);
      const e = entry(r);
      expect(e.path).toBe("legacy-fallback");
      if (e.path === "legacy-fallback")
        expect(e.reasonCode).toBe("OWN_RETIREMENT_PENSION_NOT_PAYABLE");
      expect(r.cpp).toBe(rowAt(L, age).cpp);
    }
  });

  it("from 70 pays the s.58(2) amount 5,796 instead of the legacy 6,778.72", () => {
    const r = rowAt(P, 70);
    const e = entry(r);
    expect(e.path).toBe("s58(2)-components");
    if (e.path !== "s58(2)-components") return;
    expect(e.branch).toBe("s58(2)(c)");
    expect(e.baseCeilingYear).toBe(2030); // later of 2028 (death) and 2030 (commencement)
    expect(e.annualBaseCeiling).toBeCloseTo(CEILING_2030, 8);
    // the row itself states what the figure depends on
    expect(e.limitations.map((x) => x.code)).toEqual([
      "INTERNATIONAL_AGREEMENT_NOT_ASSESSED",
      "FUTURE_VALUES_PROJECTED_AT_PLAN_INFLATION",
    ]);
    expect(e.ledger.base).toBeCloseTo(5400, 8);
    expect(e.ledger.firstAdditional).toBeCloseTo(324, 8);
    expect(e.ledger.secondAdditional).toBeCloseTo(72, 8);
    expect(e.ledger.baseCeilingTrim).toBeCloseTo(0, 8);
    expect(e.annualSurvivorPension).toBeCloseTo(S58_NONBINDING, 8);
    expect(e.legacyAnnualSurvivorPension).toBeCloseTo(LEGACY_NONBINDING, 8);
    // The pension actually paid keeps its claiming-age factor: 11,600 × 1.42.
    const own = A_AMT * cppFactor(70);
    expect(own).toBeCloseTo(16472, 8);
    expect(r.cpp).toBeCloseTo(own + S58_NONBINDING, 6);
    expect(rowAt(L, 70).cpp).toBeCloseTo(own + LEGACY_NONBINDING, 6);
  });

  it("lifetime survivor CPP differs by 11 × −982.72 = −10,809.92 over ages 70-80", () => {
    const ages = P.rows.filter((r) => r.ages[0]! >= 70).map((r) => r.ages[0]);
    expect(ages).toEqual([70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80]);
    const diff = sum(P.rows.map((r) => r.cpp)) - sum(L.rows.map((r) => r.cpp));
    expect(diff).toBeCloseTo(-10809.92, 6);
  });

  it("engages the new advice gate and blocks automatic selection", () => {
    expect(comp(P, "cpp.survivorS58Components").engaged).toBe(true);
    const gate = adviceGateFromStatuses(P.componentStatuses);
    expect(gate.adviceWithheld).toBe(true);
    expect(gate.adviceBlockers).toContain("cpp.survivorS58Components");
    expect(rowAt(P, 70).validityReasons.map((x) => x.code)).toContain(
      "CPP_SURVIVOR_S58_COMPONENT_APPROXIMATE",
    );
    const R = runPlan({ ...couple(o), strategy: "auto" }, { startYear: 2026 });
    expect(R.autoSelected).toBe(false);
  });
});

describe("indexed mode (2%): every s.58(2) term moves with the s.45(2) basis", () => {
  // Same couple, inflation 2%. Deceased and own portions are × infFac (the
  // engine's verified survivor indexation basis). The ceiling year is 2030.
  // YMPE 2026 and 2027 are published; 2028-2030 are projected from 76,700 at 2%:
  //   MPEA 2030 = (74,600 + 76,700 × (1 + 1.02 + 1.02² + 1.02³)) / 5
  //             = (74,600 + 76,700 × 4.121608) / 5 = 78,145.46672
  //   ceiling 2030 = 25% = 19,536.36668, then × 1.02^(yr − 2030) under s.45(2).
  // It does not bind (own base 11,000 × infFac), so the amount is still
  // 5,796 × infFac and the legacy figure 6,778.72 × infFac.
  const MPEA_2030 = (74600 + 76700 * (1 + 1.02 + 1.02 ** 2 + 1.02 ** 3)) / 5;
  const o: CoupleOpts = {
    aCurAge: 66,
    aCppAge: 70,
    aAmt: A_AMT,
    aRec: A_REC,
    bCurAge: 68,
    bDeathAge: 70,
    bRec: B_REC,
    inflation: 0.02,
  };
  const P = run(couple(o));
  it.each([70, 75, 80])("A aged %i", (age) => {
    const r = rowAt(P, age);
    const f = Math.pow(1.02, r.yr - 2026);
    expect(r.infFac).toBeCloseTo(f, 12);
    const e = entry(r);
    if (e.path !== "s58(2)-components") throw new Error("expected component path");
    expect(MPEA_2030).toBeCloseTo(78145.46672, 4);
    expect(e.annualBaseCeiling).toBeCloseTo(0.25 * MPEA_2030 * Math.pow(1.02, r.yr - 2030), 6);
    expect(e.annualSurvivorPension).toBeCloseTo(S58_NONBINDING * f, 6);
    expect(e.legacyAnnualSurvivorPension).toBeCloseTo(LEGACY_NONBINDING * f, 6);
  });
});

describe("indexed plan, published ceiling year: the indexation is still a stated limitation", () => {
  // Independent review of PR #121. 2026 start, inflation 2%. A is 66 and has
  // received CPP since 65 (commenced 2025). B is 69 and dies at 70 (2027).
  // Ceiling year = max(2027, 2025) = 2027: the published 17,885, not carried
  // forward. Both spouses' portions are × infFac 1.02, so
  //   s.58(2) = 5,796 × 1.02 = 5,911.92 (room 17,885 − 11,220 = 6,665, not binding).
  const P = run(
    couple({
      aCurAge: 66,
      aCppAge: 65,
      aAmt: A_AMT,
      aRec: A_REC,
      bCurAge: 69,
      bDeathAge: 70,
      bRec: B_REC,
      inflation: 0.02,
    }),
  );
  it("reports the projected-values limitation on the 2027 row", () => {
    const r = rowAt(P, 67);
    expect(r.yr).toBe(2027);
    expect(r.infFac).toBeCloseTo(1.02, 12);
    const e = entry(r);
    if (e.path !== "s58(2)-components") throw new Error("expected component path");
    expect(e.baseCeilingYear).toBe(2027);
    expect(e.annualBaseCeiling).toBe(17885);
    expect(e.annualSurvivorPension).toBeCloseTo(5911.92, 6);
    expect(e.limitations.map((x) => x.code)).toEqual([
      "INTERNATIONAL_AGREEMENT_NOT_ASSESSED",
      "FUTURE_VALUES_PROJECTED_AT_PLAN_INFLATION",
    ]);
  });
});

describe("own pension starts IN the death year", () => {
  // A is 65 in 2026, starts CPP at 67 (2028); B is 68 and dies at 70 (2028).
  const o: CoupleOpts = {
    aCurAge: 65,
    aCppAge: 67,
    aAmt: A_AMT,
    aRec: A_REC,
    bCurAge: 68,
    bDeathAge: 70,
    bRec: B_REC,
  };
  const P = run(couple(o));
  it("uses the component path from the first survivor year, ceiling year 2028", () => {
    const e = entry(rowAt(P, 67));
    if (e.path !== "s58(2)-components") throw new Error("expected component path");
    expect(e.baseCeilingYear).toBe(2028);
    expect(e.annualSurvivorPension).toBeCloseTo(S58_NONBINDING, 8);
    // Claiming age does not enter s.58(2): 67-starter gets the same 5,796.
    expect(rowAt(P, 67).cpp).toBeCloseTo(A_AMT * cppFactor(67) + S58_NONBINDING, 6);
  });
});

describe("binding base ceiling; own pension started BEFORE the death year", () => {
  /*
   * A is 66 in 2026 and has received CPP since 65 (commenced 2025). B is 68,
   * dies at 70 (2028). Ceiling year = max(2028, 2025) = 2028; ceiling 18,390.
   *   room = 18,390 − 13,095 = 5,295.
   *   base: A − B = 9,000 − min(3,600, 5,238) = 5,400 → min(5,400, 5,295) = 5,295; trim 105.
   *   first: 540 − min(216, 240) = 324.  second: 72 − 0 = 72.
   *   s.58(2) = 5,295 + 324 + 72 = 5,691.
   * Legacy: min(9,612, 10,855.08, 18,378.72 − 13,695 = 4,683.72) = 4,683.72.
   */
  const o: CoupleOpts = {
    aCurAge: 66,
    aCppAge: 65,
    aAmt: A_AMT_BIND,
    aRec: A_REC_BIND,
    bCurAge: 68,
    bDeathAge: 70,
    bRec: B_REC,
  };
  const P = run(couple(o));
  const L = legacyOf(o);
  it("caps only the base component: 5,691 vs legacy 4,683.72", () => {
    const r = rowAt(P, 68);
    const e = entry(r);
    if (e.path !== "s58(2)-components") throw new Error("expected component path");
    expect(e.baseCeilingYear).toBe(2028);
    expect(e.annualBaseCeiling).toBeCloseTo(CEILING_2028, 8);
    expect(e.ledger.base).toBeCloseTo(5295, 8);
    expect(e.ledger.baseCeilingTrim).toBeCloseTo(105, 8);
    expect(e.ledger.firstAdditional).toBeCloseTo(324, 8);
    expect(e.ledger.secondAdditional).toBeCloseTo(72, 8);
    expect(e.annualSurvivorPension).toBeCloseTo(5691, 8);
    expect(e.legacyAnnualSurvivorPension).toBeCloseTo(4683.72, 8);
    expect(r.cpp).toBeCloseTo(A_AMT_BIND + 5691, 6);
  });
  it("lifetime difference over ages 68-80 is 13 × 1,007.28 = 13,094.64", () => {
    const diff = sum(P.rows.map((r) => r.cpp)) - sum(L.rows.map((r) => r.cpp));
    expect(diff).toBeCloseTo(13094.64, 6);
  });
  it("does not engage the legacy reduction in component-only years", () => {
    expect(comp(P, "cpp.survivorReduction").engaged).toBe(false);
    expect(comp(P, "cpp.survivorBaseCap").engaged).toBe(false);
    expect(comp(P, "cpp.survivorS58Components").engaged).toBe(true);
    expect(comp(P, "cpp.survivorS58Fallback").engaged).toBe(false);
  });
});

describe("survivor crossing 65", () => {
  // A is 63 in 2026, CPP at 65 (2028). B is 64 and dies at 65 (2027).
  // 2027 (A 64): own pension not payable → s.58(1), legacy figure.
  // 2028 (A 65): own pension payable → s.58(2)(c) component path.
  const o: CoupleOpts = {
    aCurAge: 63,
    aCppAge: 65,
    aAmt: A_AMT,
    aRec: A_REC,
    bCurAge: 64,
    bDeathAge: 65,
    bRec: B_REC,
  };
  const P = run(couple(o));
  const L = legacyOf(o);
  it("64: legacy under-65 figure, reason reported; 65: component path", () => {
    const r64 = rowAt(P, 64);
    const e64 = entry(r64);
    expect(e64.path).toBe("legacy-fallback");
    // Legacy under 65: 2,858.04 + 0.375 × 16,020 = 8,865.54 (below both maximums).
    expect(e64.legacyAnnualSurvivorPension).toBeCloseTo(8865.54, 8);
    expect(r64.cpp).toBe(rowAt(L, 64).cpp);
    const e65 = entry(rowAt(P, 65));
    if (e65.path !== "s58(2)-components") throw new Error("expected component path");
    expect(e65.branch).toBe("s58(2)(c)");
    expect(e65.annualSurvivorPension).toBeCloseTo(S58_NONBINDING, 8);
  });
});

describe("unsupported and missing-input cases fall back with the gate engaged", () => {
  const base: CoupleOpts = {
    aCurAge: 66,
    aCppAge: 65,
    aAmt: A_AMT,
    aRec: A_REC,
    bCurAge: 68,
    bDeathAge: 70,
    bRec: B_REC,
  };
  const expectFallback = (o: CoupleOpts, code: string) => {
    const P = run(couple(o));
    const L = legacyOf(o);
    expect(P.rows.map((r) => r.cpp)).toEqual(L.rows.map((r) => r.cpp));
    const survivorRows = P.rows.filter((r) => r.anyDeceased);
    expect(survivorRows.length).toBeGreaterThan(0);
    for (const r of survivorRows) {
      const e = entry(r);
      expect(e.path).toBe("legacy-fallback");
      if (e.path === "legacy-fallback") expect(e.reasonCode).toBe(code);
      expect(r.validityReasons.map((x) => x.code)).toEqual(
        expect.arrayContaining([
          "CPP_SURVIVOR_REDUCTION_APPROXIMATE",
          "CPP_SURVIVOR_S58_COMPONENT_FALLBACK",
        ]),
      );
    }
    expect(comp(P, "cpp.survivorReduction").engaged).toBe(true);
    expect(comp(P, "cpp.survivorS58Fallback").engaged).toBe(true);
    expect(comp(P, "cpp.survivorS58Components").engaged).toBe(false);
    expect(adviceGateFromStatuses(P.componentStatuses).adviceWithheld).toBe(true);
  };

  it("early starter (CPP at 62): s.46(5) not modelled", () =>
    expectFallback({ ...base, aCppAge: 62 }, "S46_5_DOWNWARD_ADJUSTMENT"));
  it("deceased spouse has no component record", () =>
    expectFallback({ ...base, bRec: undefined }, "MISSING_COMPONENT_INPUTS"));
  it("survivor has no component record", () =>
    expectFallback({ ...base, aRec: undefined }, "MISSING_COMPONENT_INPUTS"));
  it("components do not add up to the CPP amount", () =>
    expectFallback(
      { ...base, aRec: { ...A_REC, base: 10999 } },
      "COMPONENTS_INCONSISTENT_WITH_CPP_AMOUNT",
    ));
  it("negative component amount", () =>
    expectFallback(
      { ...base, bRec: { base: 16100, firstAdditional: 900, secondAdditional: -980 } },
      "INVALID_COMPONENT_INPUTS",
    ));
  it("own base above the s.58(2) ceiling (negative room)", () =>
    expectFallback(
      {
        ...base,
        // above every ceiling this plan can reach (19,175 from 2031 on)
        aAmt: 20000,
        aRec: { base: 20000, firstAdditional: 0, secondAdditional: 0 },
      },
      "NEGATIVE_BASE_CEILING_ROOM",
    ));
  it("ceiling year before the published rules data (spouse died before 2026)", () =>
    // B is 70 and died at 68 (2024); A's own pension commenced 2025.
    expectFallback({ ...base, bCurAge: 70, bDeathAge: 68 }, "BASE_CEILING_YEAR_NOT_IN_RULES_DATA"));
});

describe("plans without the new record are unchanged", () => {
  const o: CoupleOpts = {
    aCurAge: 66,
    aCppAge: 70,
    aAmt: A_AMT,
    bCurAge: 68,
    bDeathAge: 70,
  };
  const P = run(couple(o));
  it("carries no cppSurvivorS58 key and engages no new component", () => {
    expect(P.rows.some((r) => "cppSurvivorS58" in r)).toBe(false);
    expect(comp(P, "cpp.survivorS58Components").engaged).toBe(false);
    expect(comp(P, "cpp.survivorS58Fallback").engaged).toBe(false);
    expect(comp(P, "cpp.survivorReduction").engaged).toBe(true);
  });
  it("an explicit null record behaves exactly like an absent one", () => {
    const N = run(couple({ ...o, aRec: null, bRec: null }));
    expect(N.rows).toEqual(P.rows);
    expect(N.componentStatuses).toEqual(P.componentStatuses);
  });
});

describe("adapter-only unsupported branches (not reachable from a 2026 ON/BC/AB plan)", () => {
  const ctx = {
    survivor: { cpp: { amt: A_AMT, age: 65 }, cppComponents: A_REC },
    deceased: { cpp: { amt: B_AMT, age: 65 }, cppComponents: B_REC },
    survivorAge: 70,
    payableYear: 2030,
    qualificationYear: 2028,
    infFac: 1,
    inflation: 0,
    provinceKey: "ON",
    ty: TAX_2026,
  };
  it("computes the hand-derived 5,796 for the base context", () => {
    const r = cppS58SurvivorForYear(ctx);
    expect(r.status).toBe("computed");
    if (r.status === "computed") expect(r.annualSurvivorPension).toBeCloseTo(5796, 8);
  });
  it("QPP: Quebec residence is not modelled", () => {
    const r = cppS58SurvivorForYear({ ...ctx, provinceKey: "QC" });
    expect(r).toMatchObject({ status: "unsupported", code: "QPP_NOT_MODELLED" });
  });
  it("s.58(2)(d): 65+ survivor whose own pension commenced before 1998", () => {
    // Age 99 in 2030 → born 1931; commencement 1931 + 65 = 1996.
    const r = cppS58SurvivorForYear({ ...ctx, survivorAge: 99, qualificationYear: 2030 });
    expect(r).toMatchObject({ status: "unsupported", code: "S58_2_D" });
  });
  it("2026 MPEA is the s.42(1) five-year YMPE average 69,180", () => {
    expect(cppMpeaPublished(2026)).toBe(69180);
    expect(cppMpeaPublished(2025)).toBeNull(); // YMPE 2021 not in rules data
    // 2027 YMPE 76,700 is published: (66,600 + 68,500 + 71,300 + 74,600 + 76,700) / 5
    expect(cppMpeaPublished(2027)).toBe(71540);
    expect(cppMpeaPublished(2028)).toBeNull(); // never estimated
  });
  it("a later MPEA averages the five YMPE values, projecting only the missing years", () => {
    // Independent review of PR #121: growing the 2026 average is not s.42(1).
    expect(cppMpea(2026, 0)).toBe(69180);
    // Published figures take precedence: 2027 is 71,540 whatever the plan inflation.
    expect(cppMpea(2027, 0)).toBe(71540);
    expect(cppMpea(2027, 0.02)).toBe(71540);
    expect(0.25 * cppMpea(2027, 0.05)!).toBe(17885);
    expect(cppMpea(2028, 0)).toBeCloseTo(73560, 8);
    expect(cppMpea(2029, 0)).toBeCloseTo(75200, 8);
    expect(cppMpea(2030, 0)).toBeCloseTo(76280, 8);
    expect(cppMpea(2031, 0)).toBeCloseTo(76700, 8);
    expect(cppMpea(2040, 0)).toBeCloseTo(76700, 8);
    // 2%: YMPE 2028 = 76,700 × 1.02 = 78,234;
    // (68,500 + 71,300 + 74,600 + 76,700 + 78,234) / 5 = 73,866.8
    expect(cppMpea(2028, 0.02)).toBeCloseTo(73866.8, 8);
    // no back-casting, and unusable inputs are refused
    expect(cppMpea(2025, 0)).toBeNull();
    expect(cppMpea(2028.5, 0)).toBeNull();
    expect(cppMpea(2028, Number.NaN)).toBeNull();
    expect(cppMpea(2028, -1)).toBeNull();
  });
  it("qualification in 2027 uses the published 2027 ceiling 17,885", () => {
    // Own 12,000 / 600 / 0, ceiling year 2027 (published MPEA 71,540).
    //   room = 17,885 − 12,000 = 5,885; base min(5,400, 5,885) = 5,400;
    //   5,400 + 324 + 72 = 5,796 (the grown-average ceiling 17,295 gave 5,691).
    const own = { base: 12000, firstAdditional: 600, secondAdditional: 0 };
    const r = cppS58SurvivorForYear({
      ...ctx,
      survivor: { cpp: { amt: 12600, age: 65 }, cppComponents: own },
      survivorAge: 67,
      payableYear: 2027,
      qualificationYear: 2027,
      inflation: 0.02, // a published ceiling does not move with plan inflation
    });
    expect(r.status).toBe("computed");
    if (r.status !== "computed") return;
    expect(r.baseCeilingYear).toBe(2027);
    expect(r.annualBaseCeiling).toBe(17885);
    expect(r.annualSurvivorPension).toBeCloseTo(5796, 8);
    // nothing was projected, so only the standing limitation is reported
    expect(r.limitations.map((x) => x.code)).toEqual(["INTERNATIONAL_AGREEMENT_NOT_ASSESSED"]);
    // Independent review of PR #121: once the component amounts are indexed
    // by the plan (infFac 1.02) a projected value IS in play, even though the
    // ceiling is the published one. 5,796 × 1.02 = 5,911.92.
    const indexed = cppS58SurvivorForYear({
      ...ctx,
      survivor: { cpp: { amt: A_AMT, age: 65 }, cppComponents: A_REC },
      survivorAge: 67,
      payableYear: 2027,
      qualificationYear: 2027,
      infFac: 1.02,
      inflation: 0.02,
    });
    expect(indexed.status).toBe("computed");
    if (indexed.status !== "computed") return;
    expect(indexed.annualBaseCeiling).toBe(17885);
    expect(indexed.annualSurvivorPension).toBeCloseTo(5911.92, 8);
    expect(indexed.limitations.map((x) => x.code)).toEqual([
      "INTERNATIONAL_AGREEMENT_NOT_ASSESSED",
      "FUTURE_VALUES_PROJECTED_AT_PLAN_INFLATION",
    ]);
  });
  it("every computed result states its limitations; none is assumed away", () => {
    // Owner decision 2026-12-02: international agreements, the post-retirement
    // disability benefit and projected future values are explicit limitations.
    const projected = cppS58SurvivorForYear(ctx); // ceiling 2028, payable 2030
    expect(projected.status).toBe("computed");
    if (projected.status !== "computed") return;
    expect(projected.limitations.map((x) => x.code)).toEqual([
      "INTERNATIONAL_AGREEMENT_NOT_ASSESSED",
      "FUTURE_VALUES_PROJECTED_AT_PLAN_INFLATION",
    ]);
    for (const item of projected.limitations) {
      expect(item.detail).toBe(CPP_S58_LIMITATIONS[item.code]);
      expect(item.detail.length).toBeGreaterThan(40);
    }
    expect(CPP_S58_LIMITATIONS.INTERNATIONAL_AGREEMENT_NOT_ASSESSED).toMatch(/not been confirmed/);
    expect(CPP_S58_LIMITATIONS.POST_RETIREMENT_DISABILITY_BENEFIT_NOT_MODELLED).toMatch(
      /flat rate alone/,
    );
  });
});

describe("validateCppComponentInput (shared by engine and plan-entry UI)", () => {
  it("accepts portions that add up to the CPP amount within half a cent", () => {
    expect(validateCppComponentInput(A_REC, 11600)).toEqual({ ok: true });
    expect(validateCppComponentInput(A_REC, 11600.004)).toEqual({ ok: true });
  });
  it("reports, never reconciles, a conflict of a cent or more", () => {
    expect(validateCppComponentInput(A_REC, 11600.01)).toMatchObject({
      ok: false,
      code: "COMPONENTS_INCONSISTENT_WITH_CPP_AMOUNT",
    });
  });
  it("rejects non-finite or negative portions", () => {
    for (const bad of [NaN, Infinity, -1]) {
      expect(validateCppComponentInput({ ...A_REC, firstAdditional: bad }, 11600)).toMatchObject({
        ok: false,
        code: "INVALID_COMPONENT_INPUTS",
      });
    }
  });
});
