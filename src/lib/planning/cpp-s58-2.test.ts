/**
 * CPP-5 (issue #98): component-level fixtures for the s.58(2) combined
 * retirement + survivor's pension.
 *
 * DRAFT — FINANCIAL METHODOLOGY UNDER REVIEW. Every amount below is a
 * SYNTHETIC monthly figure chosen for hand arithmetic, not a Service Canada
 * case. Expected values are derived by hand from the statute text (Canada
 * Pension Plan, R.S.C. 1985, c. C-8, s.58(2)(a) and (c), read with s.46(1)
 * and s.45(2); Justice Laws "current to 2026-11-12", read 2026-12-01) and are
 * written out line by line in the comments; none is copied from engine output.
 * Derivations: docs/CPP-5-S58-2-IMPLEMENTATION-EVIDENCE.md §4.
 */
import { describe, it, expect } from "vitest";
import {
  cppCombinedSurvivorPension,
  cppFactor,
  cppSurvivorBenefit,
  type CppCombinedSurvivorInput,
} from "./benefits";
import { TAX_2026 } from "./taxYears";

// Deceased contributor's portions per s.58(3), (3.1), (3.4) — synthetic.
const DECEASED = { base: 1000, firstAdditional: 60, secondAdditional: 30 };
// Survivor's own s.46(1)(a)-(c) portions WITHOUT the s.46(3)-(6) claim-age
// factor, indexed per s.45(2) — synthetic.
const OWN = { base: 800, firstAdditional: 50, secondAdditional: 10 };

function input(over: Partial<CppCombinedSurvivorInput> = {}): CppCombinedSurvivorInput {
  return {
    survivorAge: 70,
    survivorBirthYear: 1956,
    ownRetirementCommencementYear: 2021,
    deceasedPortions: DECEASED,
    survivorOwnUnadjustedPortions: OWN,
    survivorBaseCeiling: 1200,
    flatRate: 300,
    ...over,
  };
}

function computed(i: CppCombinedSurvivorInput) {
  const r = cppCombinedSurvivorPension(i);
  if (r.status !== "computed") throw new Error(`expected computed, got ${r.branch}: ${r.reason}`);
  return r;
}

describe("s.58(2)(c) — survivor 65+, component A − B (F1)", () => {
  // base:   A = 0.60 × 1000 = 600; 0.4A = 240; 0.4 × own 800 = 320; B = 240;
  //         A − B = 360; ceiling room = 1200 − 800 = 400; min(360, 400) = 360.
  // first:  A = 0.60 × 60 = 36; 0.4A = 14.4; 0.4 × 50 = 20; B = 14.4; 21.6.
  // second: A = 0.60 × 30 = 18; 0.4A = 7.2;  0.4 × 10 = 4;  B = 4;    14.
  // total = 360 + 21.6 + 14 = 395.6
  it("reduces each component separately and sums them", () => {
    const r = computed(input());
    expect(r.branch).toBe("s58(2)(c)");
    expect(r.components.base.entitlement).toBeCloseTo(600, 10);
    expect(r.components.base.offset).toBeCloseTo(240, 10);
    expect(r.components.base.amount).toBeCloseTo(360, 10);
    expect(r.components.firstAdditional.offset).toBeCloseTo(14.4, 10);
    expect(r.components.firstAdditional.amount).toBeCloseTo(21.6, 10);
    // second additional: the OWN limb (4) is the lesser, not 40% of A (7.2).
    expect(r.components.secondAdditional.offset).toBeCloseTo(4, 10);
    expect(r.components.secondAdditional.amount).toBeCloseTo(14, 10);
    expect(r.flatRateTerm).toBe(0);
    expect(r.baseCeilingRoom).toBeCloseTo(400, 10);
    expect(r.baseCeilingTrim).toBeCloseTo(0, 10);
    expect(r.survivorPension).toBeCloseTo(395.6, 10);
  });
});

describe("deferrer / early-starter: claiming age does not enter s.58(2)", () => {
  // The survivor's own portions enter "without regard to subsections 46(3) to
  // (6)", so a survivor who claimed at 60, 65 or 70 with the same earnings
  // record gets the same s.58(2) amount: 395.6 (F1).
  it("takes no claiming-age input, so a 60-, 65- and 70-starter with one record get 395.6", () => {
    // The claim age is deliberately NOT an input; only the unadjusted portions
    // are, and they are identical for all three starters.
    expect(computed(input()).survivorPension).toBeCloseTo(395.6, 10);
  });

  // Documents the direction of error of the legacy scalar ceiling when fed the
  // pension AS RECEIVED (backlog CPP-5). Legacy, annual, infFac = 1:
  //   60% × deceased total 1090 = 654/mo; survivor 65+ max 904.59 not binding.
  //   Deferrer (70): received own = 860 × 1.42 = 1221.2;
  //     ceiling room = 1531.56 − 1221.2 = 310.36 → 310.36/mo (< 395.6: understates).
  //   Early starter (60): received own = 860 × 0.64 = 550.4;
  //     ceiling room = 1531.56 − 550.4 = 981.16 → 654/mo (> 395.6: overstates).
  it("legacy scalar ceiling on the received pension understates deferrers and overstates early starters", () => {
    const TY = TAX_2026;
    expect(TY.cppCombinedMax).toBeCloseTo(1531.56 * 12, 6);
    const deceasedTotalAnnual = 1090 * 12;
    const ownTotal = 860;
    const deferrer = cppSurvivorBenefit(
      deceasedTotalAnnual,
      70,
      ownTotal * cppFactor(70) * 12,
      1,
      TY,
    );
    const early = cppSurvivorBenefit(deceasedTotalAnnual, 70, ownTotal * cppFactor(60) * 12, 1, TY);
    expect(deferrer).toBeCloseTo(310.36 * 12, 6);
    expect(early).toBeCloseTo(654 * 12, 6);
    const s58 = computed(input()).survivorPension * 12;
    expect(deferrer).toBeLessThan(s58);
    expect(early).toBeGreaterThan(s58);
  });
});

describe("base ceiling — s.58(2)(c)(i)(B), base component only", () => {
  // F2: own base 1000, ceiling 1200 → room 200. A − B: 0.4 × 1000 = 400 > 240
  // so B = 240, A − B = 360; min(360, 200) = 200; trim 160. No enhanced parts.
  it("caps the base component at the ceiling room (F2)", () => {
    const r = computed(
      input({
        deceasedPortions: { base: 1000, firstAdditional: 0, secondAdditional: 0 },
        survivorOwnUnadjustedPortions: { base: 1000, firstAdditional: 0, secondAdditional: 0 },
      }),
    );
    expect(r.baseCeilingRoom).toBeCloseTo(200, 10);
    expect(r.components.base.afterOffset).toBeCloseTo(360, 10);
    expect(r.components.base.amount).toBeCloseTo(200, 10);
    expect(r.baseCeilingTrim).toBeCloseTo(160, 10);
    expect(r.survivorPension).toBeCloseTo(200, 10);
  });

  // F5: own base 1000, ceiling 1100 → room 100; base = min(360, 100) = 100
  // (trim 260). Enhanced parts are uncapped: first 21.6, second 14 (as F1).
  // total = 100 + 21.6 + 14 = 135.6
  it("leaves the first and second additional components uncapped (F5)", () => {
    const r = computed(
      input({
        survivorOwnUnadjustedPortions: { base: 1000, firstAdditional: 50, secondAdditional: 10 },
        survivorBaseCeiling: 1100,
      }),
    );
    expect(r.components.base.amount).toBeCloseTo(100, 10);
    expect(r.baseCeilingTrim).toBeCloseTo(260, 10);
    expect(r.components.firstAdditional.amount).toBeCloseTo(21.6, 10);
    expect(r.components.secondAdditional.amount).toBeCloseTo(14, 10);
    expect(r.survivorPension).toBeCloseTo(135.6, 10);
  });

  // F3 (small own pension, e.g. a low earner who started early): own base 300
  // → 0.4 × 300 = 120 < 240, B = 120, A − B = 480; room 1200 − 300 = 900 → 480.
  it("uses the own-pension limb when it is the lesser (F3)", () => {
    const r = computed(
      input({
        deceasedPortions: { base: 1000, firstAdditional: 0, secondAdditional: 0 },
        survivorOwnUnadjustedPortions: { base: 300, firstAdditional: 0, secondAdditional: 0 },
      }),
    );
    expect(r.components.base.offset).toBeCloseTo(120, 10);
    expect(r.survivorPension).toBeCloseTo(480, 10);
  });

  it("fails closed when the own base exceeds the ceiling (open item, no clamp)", () => {
    const r = cppCombinedSurvivorPension(input({ survivorBaseCeiling: 799.99 }));
    expect(r.status).toBe("unsupported");
    if (r.status === "unsupported") expect(r.branch).toBe("negative-base-ceiling-room");
    // Exactly zero room is computed, not rejected: base = min(360, 0) = 0.
    const z = computed(input({ survivorBaseCeiling: 800 }));
    expect(z.components.base.amount).toBe(0);
    expect(z.survivorPension).toBeCloseTo(35.6, 10);
  });
});

describe("65-crossing: s.58(2)(a) at 64 → s.58(2)(c) at 65 (F4)", () => {
  // Age 64, s.58(2)(a), C = 37.5% of the deceased portion, D = lesser of 40%s:
  // base:   C = 375; 0.4C = 150; 0.4 × 800 = 320; D = 150; C − D = 225;
  //         room 400 → 225.
  // first:  C = 22.5; 0.4C = 9; 0.4 × 50 = 20; D = 9; 13.5.
  // second: C = 11.25; 0.4C = 4.5; 0.4 × 10 = 4; D = 4; 7.25.
  // flat rate 300 added outside the base minimum (s.58(2)(a)(i)(A)).
  // total = 300 + 225 + 13.5 + 7.25 = 545.75. At 65: 395.6 (F1).
  it("switches branch and rate at 65", () => {
    const at64 = computed(input({ survivorAge: 64 }));
    expect(at64.branch).toBe("s58(2)(a)");
    expect(at64.flatRateTerm).toBe(300);
    expect(at64.components.base.amount).toBeCloseTo(225, 10);
    expect(at64.components.firstAdditional.amount).toBeCloseTo(13.5, 10);
    expect(at64.components.secondAdditional.amount).toBeCloseTo(7.25, 10);
    expect(at64.survivorPension).toBeCloseTo(545.75, 10);

    const at65 = computed(input({ survivorAge: 65 }));
    expect(at65.branch).toBe("s58(2)(c)");
    expect(at65.survivorPension).toBeCloseTo(395.6, 10);
  });

  // s.58(2)(a)(i)(A): the greater of the flat rate and a post-retirement
  // disability benefit. PRDB 350 > 300 → 350 + 225 + 13.5 + 7.25 = 595.75.
  it("uses the post-retirement disability benefit when it exceeds the flat rate", () => {
    const r = computed(input({ survivorAge: 64, postRetirementDisabilityBenefit: 350 }));
    expect(r.flatRateTerm).toBe(350);
    expect(r.survivorPension).toBeCloseTo(595.75, 10);
    // A PRDB below the flat rate changes nothing.
    expect(
      computed(input({ survivorAge: 64, postRetirementDisabilityBenefit: 100 })).survivorPension,
    ).toBeCloseTo(545.75, 10);
  });

  it("ignores the flat rate and PRDB at 65+", () => {
    const r = computed(
      input({ survivorAge: 65, flatRate: 999, postRetirementDisabilityBenefit: 999 }),
    );
    expect(r.survivorPension).toBeCloseTo(395.6, 10);
  });
});

describe("cppCombinedMax is a cross-check only", () => {
  // F1 total with own unadjusted: 395.6 + (800 + 50 + 10) = 1255.6.
  it("reports but never applies the published combined maximum", () => {
    const loose = computed(input({ combinedMaxCrossCheck: 1531.56 }));
    expect(loose.survivorPension).toBeCloseTo(395.6, 10);
    expect(loose.crossCheck.survivorPlusOwnUnadjusted).toBeCloseTo(1255.6, 10);
    expect(loose.crossCheck.exceedsCombinedMax).toBe(false);

    const tight = computed(input({ combinedMaxCrossCheck: 1000 }));
    expect(tight.survivorPension).toBeCloseTo(395.6, 10);
    expect(tight.crossCheck.exceedsCombinedMax).toBe(true);

    const none = computed(input());
    expect(none.crossCheck.combinedMax).toBeNull();
    expect(none.crossCheck.exceedsCombinedMax).toBeNull();
  });
});

describe("branch selection and fail-closed inputs", () => {
  it("selects on the OWN retirement pension's commencement year (after 1997)", () => {
    expect(cppCombinedSurvivorPension(input({ ownRetirementCommencementYear: 1998 })).status).toBe(
      "computed",
    );
    const d = cppCombinedSurvivorPension(input({ ownRetirementCommencementYear: 1997 }));
    expect(d.status === "unsupported" && d.branch).toBe("s58(2)(d)");
    const b = cppCombinedSurvivorPension(
      input({ survivorAge: 60, ownRetirementCommencementYear: 1997 }),
    );
    expect(b.status === "unsupported" && b.branch).toBe("s58(2)(b)");
  });

  it("requires birth after December 31, 1932 for s.58(2)(c)", () => {
    expect(cppCombinedSurvivorPension(input({ survivorBirthYear: 1933 })).status).toBe("computed");
    const r = cppCombinedSurvivorPension(input({ survivorBirthYear: 1932 }));
    expect(r.status === "unsupported" && r.branch).toBe("s58(2)(d)");
  });

  it("rejects non-finite, negative or missing amounts", () => {
    const bad: Partial<CppCombinedSurvivorInput>[] = [
      { survivorBaseCeiling: Number.NaN },
      { flatRate: -1 },
      {
        deceasedPortions: {
          base: Number.POSITIVE_INFINITY,
          firstAdditional: 0,
          secondAdditional: 0,
        },
      },
      { survivorOwnUnadjustedPortions: { base: 1, firstAdditional: -0.01, secondAdditional: 0 } },
      { survivorBirthYear: 1956.5 },
      { combinedMaxCrossCheck: Number.NaN },
    ];
    for (const over of bad) {
      const r = cppCombinedSurvivorPension(input(over));
      expect(r.status === "unsupported" && r.branch).toBe("invalid-input");
    }
  });

  it("returns zero when the deceased has no portions", () => {
    const r = computed(
      input({ deceasedPortions: { base: 0, firstAdditional: 0, secondAdditional: 0 } }),
    );
    expect(r.survivorPension).toBe(0);
  });
});
