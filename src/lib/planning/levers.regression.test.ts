/**
 * Regression tests for the scenario lever bookkeeping helpers
 * `activeLevers` and `isolatePatch` (issue #95, CWC-T-06).
 *
 * Tests only. Pure patch manipulation: no engine run, no source change, and
 * no financial, tax, golden or reference value is asserted. All inputs are
 * synthetic.
 *
 * Provenance: ported from stale PR #65 (`scenario-levers.test.ts`, head
 * 528712f), re-homed to the permitted file name and extended against the
 * current `scenario.ts` on main.
 *
 * Overlap statement — complementary to, not a copy of, existing coverage:
 * - Before this file, no test imported `activeLevers` or `isolatePatch`
 *   directly. They were exercised only indirectly through scenario runs.
 * - `scenario.test.ts` calls `isLeverActive` directly for one case only: the
 *   `extraMonthlySaving` owner rule (two eligible owners with and without a
 *   chosen `savingOwner`). This file repeats that rule only as seen through
 *   `activeLevers`, and adds the single-owner and no-account cases.
 * - `scenario.validation.test.ts` iterates `PATCH_LEVERS` only to check that
 *   every lever is a storable key; it does not test activity or isolation.
 * This file adds: neutral-value handling for every lever family, baseline
 * comparison (equal-to-baseline is inactive), the monthly -> annual spending
 * comparison, per-person maps, canonical `PATCH_LEVERS` ordering, and the
 * `isolatePatch` contract (selector carry-over, no undefined selector keys,
 * no input mutation, one lever per isolated patch).
 */

import { describe, expect, it } from "vitest";

import { emptyPerson, newPlanDraft } from "./defaults";
import type { PlanDraft } from "./draft";
import { PATCH_LEVERS, activeLevers, isolatePatch } from "./scenario";
import type { PatchLeverKey, ScenarioPatch } from "./scenario";
import type { AccountInput } from "./types";

function nonReg(id: string, owner: "A" | "B"): AccountInput {
  return {
    id,
    name: `Non-registered (${owner})`,
    type: "NONREG",
    owner,
    bal: 100000,
  } as AccountInput;
}

function draft(): PlanDraft {
  const d = newPlanDraft(2026);
  d.people = [
    {
      ...emptyPerson("A"),
      curAge: 60,
      retAge: 65,
      cpp: { amt: 12000, age: 65 },
      oas: { amt: 8000, age: 65 },
    },
  ];
  d.accounts = [nonReg("nr", "A")];
  d.spendNeed = 48000;
  d.currentSpend = 60000;
  return d;
}

function coupleDraft(): PlanDraft {
  const d = draft();
  d.planType = "married";
  d.people = [
    ...d.people,
    {
      ...emptyPerson("B"),
      curAge: 58,
      retAge: 63,
      cpp: { amt: 9000, age: 65 },
      oas: { amt: 8000, age: 65 },
    },
  ];
  return d;
}

/* ---------------- activeLevers ---------------- */

describe("activeLevers: neutral values", () => {
  it("is empty for an empty patch", () => {
    expect(activeLevers({}, draft())).toEqual([]);
  });

  it("ignores undefined and null values for every lever", () => {
    const d = draft();
    const allNull = Object.fromEntries(PATCH_LEVERS.map((k) => [k, null])) as ScenarioPatch;
    const allUndef = Object.fromEntries(PATCH_LEVERS.map((k) => [k, undefined])) as ScenarioPatch;
    expect(activeLevers(allNull, d)).toEqual([]);
    expect(activeLevers(allUndef, d)).toEqual([]);
  });

  it("ignores zero numeric adjustments and a zero one-time expense", () => {
    const patch: ScenarioPatch = {
      retireDeferYears: 0,
      returnAdjustment: 0,
      extraMonthlySaving: 0,
      oneTimeExpense: { amt: 0, age: 70 },
    };
    expect(activeLevers(patch, draft())).toEqual([]);
  });

  it("ignores values equal to the baseline draft", () => {
    const d = draft();
    const patch: ScenarioPatch = {
      cppAgeByPerson: { A: 65 },
      oasAgeByPerson: { A: 65 },
      retireAgeByPerson: { A: 65 },
      strategy: d.strategy,
      eqRet: d.eqRet,
      fiRet: d.fiRet,
      inflation: d.inflation,
      retSpendMonthly: 4000, // 4000 x 12 = 48000 = spendNeed
      currentSpendMonthly: 5000, // 5000 x 12 = 60000 = currentSpend
    };
    expect(activeLevers(patch, d)).toEqual([]);
  });

  it("does not count savingAccount / savingOwner alone as levers", () => {
    expect(activeLevers({ savingAccount: "NONREG", savingOwner: "A" }, draft())).toEqual([]);
  });

  it("negative saving is not an active saving lever", () => {
    expect(activeLevers({ extraMonthlySaving: -100 }, draft())).toEqual([]);
  });
});

describe("activeLevers: differences from baseline", () => {
  it("reports each lever family when it differs from the baseline", () => {
    const d = draft();
    const cases: [PatchLeverKey, ScenarioPatch][] = [
      ["retireDeferYears", { retireDeferYears: 2 }],
      ["retireAgeByPerson", { retireAgeByPerson: { A: 67 } }],
      ["cppAgeByPerson", { cppAgeByPerson: { A: 70 } }],
      ["oasAgeByPerson", { oasAgeByPerson: { A: 70 } }],
      ["retSpendMonthly", { retSpendMonthly: 4100 }],
      ["currentSpendMonthly", { currentSpendMonthly: 4900 }],
      ["extraMonthlySaving", { extraMonthlySaving: 250 }],
      [
        "strategy",
        { strategy: d.strategy === "auto" ? "nonreg_reg_tfsa" : "auto" } as ScenarioPatch,
      ],
      ["eqRet", { eqRet: (d.eqRet ?? 0) + 0.01 }],
      ["fiRet", { fiRet: (d.fiRet ?? 0) + 0.01 }],
      ["returnAdjustment", { returnAdjustment: -0.5 }],
      ["inflation", { inflation: (d.inflation ?? 0) + 0.01 }],
      ["oneTimeExpense", { oneTimeExpense: { amt: 1, age: 70 } }],
      ["propertySale", { propertySale: { index: 0, saleAge: 75 } }],
    ];
    expect(cases.map(([k]) => k)).toEqual([...PATCH_LEVERS]);
    for (const [key, patch] of cases) {
      expect(activeLevers(patch, d), key).toEqual([key]);
    }
  });

  it("negative numeric adjustments are active (non-zero, not just positive)", () => {
    expect(activeLevers({ retireDeferYears: -1, returnAdjustment: -1 }, draft())).toEqual([
      "retireDeferYears",
      "returnAdjustment",
    ]);
  });

  it("reports active levers in PATCH_LEVERS order, not patch key order", () => {
    const patch: ScenarioPatch = {
      returnAdjustment: 1,
      retireDeferYears: 2,
      cppAgeByPerson: { A: 70 },
    };
    const out = activeLevers(patch, draft());
    expect(out).toEqual(["retireDeferYears", "cppAgeByPerson", "returnAdjustment"]);
    const idx = out.map((k) => PATCH_LEVERS.indexOf(k));
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
  });

  it("returns each lever at most once", () => {
    const d = draft();
    const patch: ScenarioPatch = {
      retireDeferYears: 1,
      cppAgeByPerson: { A: 70 },
      oasAgeByPerson: { A: 70 },
      returnAdjustment: 1,
      propertySale: { index: 0, saleAge: 75 },
    };
    const out = activeLevers(patch, d);
    expect(new Set(out).size).toBe(out.length);
  });
});

describe("activeLevers: per-person maps", () => {
  it("a per-person entry for someone not in the plan is not active", () => {
    expect(activeLevers({ cppAgeByPerson: { B: 70 } }, draft())).toEqual([]);
  });

  it("an empty per-person map is not active", () => {
    expect(activeLevers({ oasAgeByPerson: {} }, coupleDraft())).toEqual([]);
  });

  it("one changed person is enough, even when the other matches baseline", () => {
    expect(activeLevers({ cppAgeByPerson: { A: 65, B: 70 } }, coupleDraft())).toEqual([
      "cppAgeByPerson",
    ]);
  });

  it("both people at baseline is inactive", () => {
    expect(activeLevers({ retireAgeByPerson: { A: 65, B: 63 } }, coupleDraft())).toEqual([]);
  });
});

describe("activeLevers: extra saving needs a real destination", () => {
  it("is inactive when the plan has no non-registered account", () => {
    const d = draft();
    d.accounts = [];
    expect(activeLevers({ extraMonthlySaving: 500 }, d)).toEqual([]);
  });

  it("a single eligible owner needs no explicit choice", () => {
    expect(activeLevers({ extraMonthlySaving: 500 }, draft())).toEqual(["extraMonthlySaving"]);
  });

  it("two eligible owners require a valid savingOwner", () => {
    const d = coupleDraft();
    d.accounts = [nonReg("nrA", "A"), nonReg("nrB", "B")];
    expect(activeLevers({ extraMonthlySaving: 500 }, d)).toEqual([]);
    expect(activeLevers({ extraMonthlySaving: 500, savingOwner: "B" }, d)).toEqual([
      "extraMonthlySaving",
    ]);
  });
});

/* ---------------- isolatePatch ---------------- */

describe("isolatePatch", () => {
  const full: ScenarioPatch = {
    retireDeferYears: 2,
    returnAdjustment: 1,
    extraMonthlySaving: 400,
    savingAccount: "NONREG",
    savingOwner: "A",
  };

  it("keeps only the chosen lever plus the saving account and owner selectors", () => {
    expect(isolatePatch(full, "returnAdjustment")).toEqual({
      returnAdjustment: 1,
      savingAccount: "NONREG",
      savingOwner: "A",
    });
  });

  it("omits selectors that were not set, without adding undefined keys", () => {
    const out = isolatePatch({ retireDeferYears: 2, returnAdjustment: 1 }, "retireDeferYears");
    expect(out).toEqual({ retireDeferYears: 2 });
    expect(Object.keys(out)).toEqual(["retireDeferYears"]);
  });

  it("does not mutate the input patch", () => {
    const copy = JSON.parse(JSON.stringify(full));
    isolatePatch(full, "extraMonthlySaving");
    expect(full).toEqual(copy);
  });

  it("returns a new object, never the input", () => {
    const only: ScenarioPatch = { retireDeferYears: 2 };
    expect(isolatePatch(only, "retireDeferYears")).not.toBe(only);
  });

  it("isolating a lever absent from the patch yields only the selectors as values", () => {
    const out = isolatePatch(full, "inflation");
    expect(Object.keys(out).sort()).toEqual(["inflation", "savingAccount", "savingOwner"].sort());
    expect(out.inflation).toBeUndefined();
  });

  it("carries object-valued levers through by reference", () => {
    const sale = { index: 0, saleAge: 75 };
    const out = isolatePatch({ propertySale: sale, retireDeferYears: 1 }, "propertySale");
    expect(out).toEqual({ propertySale: sale });
    expect(out.propertySale).toBe(sale);
  });

  it("every PATCH_LEVERS key isolates to exactly one active lever", () => {
    const d = draft();
    const patch: ScenarioPatch = {
      retireDeferYears: 2,
      retireAgeByPerson: { A: 67 },
      cppAgeByPerson: { A: 70 },
      oasAgeByPerson: { A: 70 },
      retSpendMonthly: 4100,
      currentSpendMonthly: 4900,
      extraMonthlySaving: 250,
      savingAccount: "NONREG",
      savingOwner: "A",
      strategy: d.strategy === "auto" ? "nonreg_reg_tfsa" : "auto",
      eqRet: (d.eqRet ?? 0) + 0.01,
      fiRet: (d.fiRet ?? 0) + 0.01,
      returnAdjustment: 1,
      inflation: (d.inflation ?? 0) + 0.01,
      oneTimeExpense: { amt: 1, age: 70 },
      propertySale: { index: 0, saleAge: 75 },
    } as ScenarioPatch;
    expect(activeLevers(patch, d)).toEqual([...PATCH_LEVERS]);
    for (const key of PATCH_LEVERS) {
      expect(activeLevers(isolatePatch(patch, key), d), key).toEqual([key]);
    }
  });
});
