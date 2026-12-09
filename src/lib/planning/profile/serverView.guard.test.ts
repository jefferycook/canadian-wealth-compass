/**
 * Issue #130: the gated profile view never fails a request because the
 * engine's own input check refuses a draft, or because the engine stops
 * part-way through a run. Synthetic data only.
 *
 * `profileToDraft` reports every input the engine is known to refuse or fail
 * on as a blocking issue, so no real profile reaches these guards today. They
 * exist for a case the mapping misses, and this file forces one of each by
 * making the input check refuse, and the run fail, on demand.
 */
import { describe, expect, it, vi } from "vitest";

import type { PlanDraft } from "../draft";
import { newPlanDraft } from "../defaults";
import { draftToProfile } from "./fromDraft";
import { known } from "./frequency";
import { buildProfileView } from "./serverView";
import { attachProfile } from "./sync";

// The engine reads today's date for ages and for the first projection year.
vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date(2026, 11, 8));

const check = vi.hoisted(() => ({ refuse: false, fail: false }));

vi.mock("../draft", async (importOriginal) => {
  const real = await importOriginal<typeof import("../draft")>();
  return {
    ...real,
    normalizeDraft: (d: PlanDraft) => {
      if (check.refuse) throw new Error("refused by the input check");
      return real.normalizeDraft(d);
    },
  };
});

vi.mock("../engine", async (importOriginal) => {
  const real = await importOriginal<typeof import("../engine")>();
  return {
    ...real,
    runPlan: (...args: Parameters<typeof real.runPlan>) => {
      if (check.fail) throw new TypeError("stopped part-way through the run");
      return real.runPlan(...args);
    },
  };
});

/** A single retired adult with every fact stated, saved through the one writer. */
function completeDraft(): PlanDraft {
  let n = 0;
  const { profile } = draftToProfile(newPlanDraft(2026), { newId: () => `p${++n}` });
  const person = profile.people[0]!;
  profile.people = [person];
  profile.primaryPersonId = person.id;
  profile.relationship = known("single");
  profile.provinceOfResidence = known("ON");
  person.dateOfBirth = known("1958-03-01");
  person.retirement = { status: "retired_or_not_working" };
  person.survivorScenario = { modelled: false };
  for (const benefit of [person.cpp, person.oas]) {
    benefit.entitlementAt65 = { amount: known(800), frequency: "monthly" };
    benefit.startAge = known(65);
  }
  for (const entry of Object.values(person.room)) entry.amount = known(0);
  profile.spending.retirementTarget = { amount: known(1500), frequency: "monthly" };
  profile.spending.current = { amount: known(1500), frequency: "monthly" };
  profile.employment = { answerByPerson: { [person.id]: "has_none" }, items: [] };
  profile.pensions = { answerByPerson: { [person.id]: "has_none" }, items: [] };
  for (const list of [
    "accounts",
    "debts",
    "realProperty",
    "plannedExpenses",
    "otherIncome",
    "windfalls",
  ] as const) {
    profile[list] = { answer: "has_none", items: [] };
  }
  const { draft, issues, engineFieldsWritten } = attachProfile(newPlanDraft(2026), profile);
  expect(issues.filter((i) => i.blocking)).toEqual([]);
  expect(engineFieldsWritten).toBe(true);
  return JSON.parse(JSON.stringify(draft)) as PlanDraft;
}

describe("the gated view when the engine's input check refuses a draft", () => {
  it("gives a blocked plan with the reason and no figures, never a failed request", () => {
    const d = completeDraft();
    check.refuse = false;
    expect(buildProfileView(d).status).toBe("ready");

    check.refuse = true;
    try {
      const v = buildProfileView(d);
      expect(v).toMatchObject({
        status: "blocked",
        reason: "DRAFT_REFUSED",
        draftRefused: "refused by the input check",
        blockingIssues: [],
      });
      for (const key of ["capability", "outlook", "projection"]) {
        expect(Object.keys(v)).not.toContain(key);
      }
    } finally {
      check.refuse = false;
    }
  });
});

describe("the gated view when the engine stops part-way through a run", () => {
  it("gives a blocked plan with the reason and no figures, never a failed request", () => {
    const d = completeDraft();
    expect(buildProfileView(d).status).toBe("ready");

    check.fail = true;
    try {
      const v = buildProfileView(d);
      expect(v).toMatchObject({
        status: "blocked",
        reason: "ENGINE_FAILED",
        engineFailed: "stopped part-way through the run",
        blockingIssues: [],
      });
      for (const key of ["capability", "outlook", "projection"]) {
        expect(Object.keys(v)).not.toContain(key);
      }
    } finally {
      check.fail = false;
    }
  });
});
