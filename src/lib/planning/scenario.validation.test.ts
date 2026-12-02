/**
 * Stored-scenario structural validation regression tests (issue #94, CWC-T-05).
 *
 * Tests only. No source, engine, tax, golden or reference value is changed or
 * asserted here; no legal or tax assumption is encoded. All values are
 * synthetic.
 *
 * Overlap statement — complementary to, not a copy of, existing coverage:
 * - `scenario-persist.test.ts` already checks one unknown top-level field is
 *   refused and one round trip. `scenario-persist.fields.test.ts` (the port of
 *   stale PR #42, landed on main as 5b07fec) already checks serialize-side key
 *   filtering, non-finite numbers, one-time expense / property sale shapes,
 *   enum values and `cppAgeByPerson` only.
 * - `scenario.test.ts` already pins returnAdjustmentFraction(±1) and
 *   scenarioOverride(+1 pp) -> retDelta 0.01.
 * This file adds: unknown-field edge cases (case-sensitivity, prototype-like
 * keys, all-or-nothing rejection, the lever/storage key contract), the same
 * per-person contract for all three timing fields (`retireAgeByPerson`,
 * `oasAgeByPerson` were previously untested at the storage boundary), and a
 * percentage-point -> decimal pin covering null/zero/fractional inputs and the
 * rule that storage keeps percentage points while only the projection
 * override carries the decimal fraction.
 */

import { describe, expect, it } from "vitest";

import { emptyPerson, newPlanDraft } from "./defaults";
import type { PlanDraft } from "./draft";
import {
  PATCH_LEVERS,
  returnAdjustmentFraction,
  scenarioInputs,
  scenarioOverride,
} from "./scenario";
import type { ScenarioPatch } from "./scenario";
import {
  SCENARIO_SCHEMA_VERSION,
  STORED_PATCH_KEYS,
  parseStoredScenario,
  serializeScenarioPatch,
} from "./scenario-persist";

const V = SCENARIO_SCHEMA_VERSION;

/* ---------------- unknown fields ---------------- */

describe("stored scenario: unknown fields", () => {
  it("every scenario lever is a storable key (no lever is silently unsaveable)", () => {
    for (const lever of PATCH_LEVERS) {
      expect(STORED_PATCH_KEYS).toContain(lever);
    }
  });

  it("field names are case-sensitive", () => {
    const parsed = parseStoredScenario({ EqRet: 5 }, V);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reason).toContain("EqRet");
  });

  it("rejects the whole payload when an unknown field sits beside valid ones", () => {
    const parsed = parseStoredScenario(
      { eqRet: 5, inflation: 2, retDelta: 0.01, retSpendMonthly: 4000 },
      V,
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reason).toContain("retDelta");
  });

  it("refuses prototype-like keys arriving from JSON", () => {
    for (const json of ['{"__proto__":{"eqRet":5}}', '{"constructor":1}', '{"toString":1}']) {
      expect(parseStoredScenario(JSON.parse(json), V).ok).toBe(false);
    }
  });

  it("an undefined unknown-looking value is still an unknown key", () => {
    // Keys are checked before values: presence of the key alone is refused.
    expect(parseStoredScenario({ mystery: undefined }, V).ok).toBe(false);
  });

  it("accepts an empty patch", () => {
    expect(parseStoredScenario({}, V)).toEqual({ ok: true, patch: {} });
  });
});

/* ---------------- per-person timing fields ---------------- */

const BY_PERSON_FIELDS = ["retireAgeByPerson", "cppAgeByPerson", "oasAgeByPerson"] as const;

describe.each(BY_PERSON_FIELDS)("stored scenario: per-person field %s", (field) => {
  it("accepts A and B and round-trips through serialize", () => {
    const patch = { [field]: { A: 61, B: 67 } } as ScenarioPatch;
    const parsed = parseStoredScenario(serializeScenarioPatch(patch), V);
    expect(parsed).toEqual({ ok: true, patch });
  });

  it("accepts a single person and an empty map", () => {
    expect(parseStoredScenario({ [field]: { B: 66 } }, V)).toEqual({
      ok: true,
      patch: { [field]: { B: 66 } },
    });
    expect(parseStoredScenario({ [field]: {} }, V)).toEqual({ ok: true, patch: { [field]: {} } });
  });

  it("keeps an explicit whole-field null as null", () => {
    expect(parseStoredScenario({ [field]: null }, V)).toEqual({
      ok: true,
      patch: { [field]: null },
    });
  });

  it("drops null per-person entries rather than storing them", () => {
    expect(parseStoredScenario({ [field]: { A: null, B: 64 } }, V)).toEqual({
      ok: true,
      patch: { [field]: { B: 64 } },
    });
  });

  it("refuses unknown or wrongly-cased person keys", () => {
    for (const bad of [{ C: 65 }, { a: 65 }, { A: 65, spouse: 65 }]) {
      const parsed = parseStoredScenario({ [field]: bad }, V);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.reason).toContain(field);
    }
  });

  it("refuses non-numeric or non-finite ages", () => {
    for (const bad of [
      { A: "65" },
      { A: true },
      { B: Number.POSITIVE_INFINITY },
      { A: { y: 65 } },
    ]) {
      expect(parseStoredScenario({ [field]: bad }, V).ok).toBe(false);
    }
  });

  it("refuses non-object containers", () => {
    for (const bad of [65, "A:65", [65, 70], true]) {
      expect(parseStoredScenario({ [field]: bad }, V).ok).toBe(false);
    }
  });
});

/* ---------------- retDelta: percentage points -> decimal ---------------- */

/** Minimal synthetic single-person draft; only used to build override inputs. */
function syntheticDraft(): PlanDraft {
  const d = newPlanDraft(2026);
  d.people = [{ ...emptyPerson("A"), firstName: "Test", curAge: 60, retAge: 65 }];
  return d;
}

describe("returnAdjustment percentage points -> retDelta decimal fraction", () => {
  it("treats absent / null as zero", () => {
    expect(returnAdjustmentFraction(undefined)).toBe(0);
    expect(returnAdjustmentFraction(null)).toBe(0);
    expect(returnAdjustmentFraction(0)).toBe(0);
  });

  it("divides by 100 for fractional and larger inputs", () => {
    expect(returnAdjustmentFraction(0.5)).toBeCloseTo(0.005, 12);
    expect(returnAdjustmentFraction(-0.25)).toBeCloseTo(-0.0025, 12);
    expect(returnAdjustmentFraction(2.5)).toBeCloseTo(0.025, 12);
    expect(returnAdjustmentFraction(-3)).toBeCloseTo(-0.03, 12);
  });

  it("storage keeps percentage points; only the projection override is a fraction", () => {
    const stored = serializeScenarioPatch({ returnAdjustment: 1.5 });
    expect(stored).toEqual({ returnAdjustment: 1.5 });

    const parsed = parseStoredScenario(stored, V);
    expect(parsed).toEqual({ ok: true, patch: { returnAdjustment: 1.5 } });
    if (!parsed.ok) return;

    const draft = syntheticDraft();
    const o = scenarioOverride(parsed.patch, scenarioInputs(draft, parsed.patch));
    expect(o.retDelta).toBeCloseTo(0.015, 12);
  });

  it("a zero or null adjustment sets no retDelta override", () => {
    const draft = syntheticDraft();
    for (const patch of [
      { returnAdjustment: 0 },
      { returnAdjustment: null },
      {},
    ] as ScenarioPatch[]) {
      const o = scenarioOverride(patch, scenarioInputs(draft, patch));
      expect(o.retDelta).toBeUndefined();
    }
  });

  it("refuses a non-numeric stored adjustment instead of coercing it", () => {
    expect(parseStoredScenario({ returnAdjustment: "1" }, V).ok).toBe(false);
    expect(parseStoredScenario({ returnAdjustment: "1%" }, V).ok).toBe(false);
  });
});
