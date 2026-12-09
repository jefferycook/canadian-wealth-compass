/**
 * Issue #141: the guided journey through the real server functions of
 * `plans.functions.ts`, with an in-memory plan store. Synthetic data only.
 *
 * AC1: from an empty profile, through a scripted set of answers for an
 * Ontario employee, to a complete journey and an outlook.
 * AC3: "I don't know", "none" and not answered stay distinct through a save
 * and a reload; a skipped amount reaches the engine as missing, never zero.
 * AC4: every blocking condition gives the blocked state, no figure and no
 * capability label.
 * AC8 (behaviour): for a plan that carries a blocked profile, every figure
 * function returns the blocked state and no figure, and promotion refuses.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@tanstack/react-start",
  async () => (await import("./testing/server-harness")).reactStartMock,
);
vi.mock(
  "@tanstack/react-start/server-rpc",
  async () => (await import("./testing/server-harness")).serverRpcMock,
);
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import type { PlanDraft } from "../planning/draft";
import { normalizeDraft } from "../planning/draft";
import { buildProfileView } from "../planning/profile/serverView";
import { profileToDraft } from "../planning/profile/toDraft";
import type { HouseholdProfile } from "../planning/profile/types";
import { projectionBlockOf, PROFILE_PLAN_PROMOTION_REFUSED } from "./gate";
import type { AnswerInput, QuestionId } from "./journey";
import { readMarks, type GuidedSnapshot } from "./store";
import { FakeDb, serverFunctions, useDb } from "./testing/server-harness";
import { DONT_KNOW, NONE, employeeJob, ontarioEmployee, value } from "./testing/ontario-employee";

const {
  analyzePlan,
  compareScenarios,
  compareStrategiesFn,
  createPlan,
  createScenario,
  getPlan,
  guidedOutlookFn,
  loadGuidedJourney,
  planOpportunities,
  previewScenarioPromotion,
  promoteScenarioToBaseline,
  runProjection,
  runScenarioFn,
  saveGuidedAnswer,
  simulatePlan,
  simulateScenario,
} = await serverFunctions();

// The engine reads today's date for ages and the first projection year.
vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date(2026, 11, 9));

let db: FakeDb;
beforeEach(() => {
  db = new FakeDb();
  useDb(db);
});

async function newPlan(): Promise<string> {
  const row = (await createPlan({ data: { name: "Synthetic" } })) as { id: string };
  return row.id;
}

async function load(planId: string): Promise<GuidedSnapshot> {
  const r = await loadGuidedJourney({ data: { planId } });
  if (r.status !== "ok") throw new Error(`refused: ${r.reason}`);
  return r;
}

async function answer(
  planId: string,
  questionId: QuestionId,
  personId: string | null,
  a: AnswerInput,
): Promise<GuidedSnapshot> {
  const r = await saveGuidedAnswer({ data: { planId, questionId, personId, answer: a } });
  if (r.status !== "saved") throw new Error(`${questionId}: ${JSON.stringify(r)}`);
  return r.snapshot;
}

async function completeOntarioPlan(): Promise<{ planId: string; pid: string }> {
  const planId = await newPlan();
  const pid = (await load(planId)).profile.people[0]!.id;
  for (const [q, who, a] of ontarioEmployee(pid)) await answer(planId, q, who, a);
  return { planId, pid };
}

async function storedDraft(planId: string): Promise<PlanDraft> {
  return ((await getPlan({ data: { id: planId } })) as { draft: PlanDraft }).draft;
}

/* ------------------------------------------------------------------ */
/* AC1                                                                 */
/* ------------------------------------------------------------------ */

describe("AC1: empty profile to a complete journey and an outlook", () => {
  it("a scripted Ontario employee reaches the results summary and a ready outlook", async () => {
    const planId = await newPlan();
    const first = await load(planId);
    expect(first.stored).toBe(false);
    expect(first.profile.people).toHaveLength(1);
    expect(first.state.completeness.responded).toBe(0);
    expect(first.entry).toMatchObject({ kind: "stage", stageId: "household" });
    // Nothing is prefilled: even the relationship of a new plan is unanswered.
    expect(first.profile.relationship).toEqual({ status: "unknown" });

    const pid = first.profile.people[0]!.id;
    const before = await storedDraft(planId);
    let last: GuidedSnapshot = first;
    for (const [q, who, a] of ontarioEmployee(pid)) {
      last = await answer(planId, q, who, a);
      // Each answer is saved on its own and survives a reload.
      const reloaded = await load(planId);
      expect(reloaded.stored).toBe(true);
      expect(reloaded.state).toEqual(last.state);
    }
    expect(last.missing).toEqual([]);
    expect(last.state.firstIncompleteStage).toBeNull();
    expect(last.state.stages.every((s) => s.status === "complete")).toBe(true);
    expect(last.entry).toEqual({ kind: "results_summary" });

    // Estimates from the existing estimators are stored as estimated.
    const person = last.profile.people[0]!;
    expect(person.cpp.entitlementAt65.amount.status).toBe("estimated");
    expect(person.oas.entitlementAt65.amount.status).toBe("estimated");
    expect(person.dateOfBirth.status).toBe("known");

    // Saved through attachProfile: the engine fields are now the profile's.
    const after = await storedDraft(planId);
    expect(after).not.toEqual(before);
    expect(after.profile).toBeDefined();
    expect(normalizeDraft(after)).toEqual(
      normalizeDraft(profileToDraft(after.profile as HouseholdProfile).draft),
    );

    const outlook = await guidedOutlookFn({ data: { planId } });
    expect(outlook.status).toBe("ready");
    if (outlook.status !== "ready") return;
    expect(["verified", "approximate", "unsupported", "unavailable"]).toContain(outlook.capability);
    // The figures are the gated view's own, and come from nowhere else.
    const view = buildProfileView(after);
    expect(view.status).toBe("ready");
    if (view.status !== "ready") return;
    expect(outlook.outlook).toEqual(view.outlook);
    expect(outlook.capability).toBe(view.capability);
    expect(outlook.notUsedYet.every((i) => !i.blocking)).toBe(true);
    // Priorities are carried, and reported as not used yet.
    expect(outlook.notUsedYet.map((i) => i.path)).toContain("priorities");

    // A ready profile passes the gate of every figure function.
    await expect(runProjection({ data: { draft: after } })).resolves.toBeDefined();
  });

  it("a second answer to the relationship adds a partner, who is then asked every per-person question", async () => {
    const planId = await newPlan();
    const s = await answer(planId, "household.relationship", null, value("married"));
    expect(s.profile.people).toHaveLength(2);
    const partner = s.profile.people[1]!;
    expect(partner.id).not.toBe(s.profile.people[0]!.id);
    const household = s.state.stages.find((x) => x.stageId === "household")!;
    expect(household.unanswered.map((q) => q.key)).toContain(`person.dateOfBirth@${partner.id}`);
  });

  it("refuses an invalid answer and stores nothing", async () => {
    const planId = await newPlan();
    const pid = (await load(planId)).profile.people[0]!.id;
    const before = await storedDraft(planId);
    const r = await saveGuidedAnswer({
      data: {
        planId,
        questionId: "person.dateOfBirth",
        personId: pid,
        answer: value("1981-02-30"),
      },
    });
    expect(r.status).toBe("invalid");
    expect(await storedDraft(planId)).toEqual(before);
  });
});

/* ------------------------------------------------------------------ */
/* AC3                                                                 */
/* ------------------------------------------------------------------ */

/** One question in each stage that offers both "I don't know" and "none". */
const ONE_PER_STAGE: [string, QuestionId, boolean][] = [
  ["household", "household.home", false],
  ["goals", "household.priorities", false],
  ["income", "person.employment", true],
  ["accounts", "household.accounts", false],
  ["workplace", "person.workplacePlans", true],
  ["debts", "household.debts", false],
  ["spending", "household.plannedExpenses", false],
  ["benefits", "person.cppEntitlement", true],
  ["protection", "person.survivorScenario", true],
];

describe("AC3: I don't know, none and not answered stay distinct through a save and a reload", () => {
  it.each(ONE_PER_STAGE)("%s: %s", async (_stage, questionId, perPerson) => {
    const plans = { dontKnow: await newPlan(), none: await newPlan(), skipped: await newPlan() };
    const pid = (await load(plans.dontKnow)).profile.people[0]!.id;
    const pidOf = async (planId: string) =>
      perPerson ? (await load(planId)).profile.people[0]!.id : null;
    // Something else is saved on the skipped plan so that it, too, is stored.
    await answer(plans.skipped, "household.province", null, value("ON"));
    await answer(plans.dontKnow, questionId, perPerson ? pid : null, DONT_KNOW);
    await answer(plans.none, questionId, await pidOf(plans.none), NONE);

    const response = async (planId: string) => {
      const s = await load(planId);
      const who = perPerson ? s.profile.people[0]!.id : null;
      const q = s.state.stages
        .flatMap((st) => st.questions)
        .find((x) => x.questionId === questionId && x.personId === who)!;
      return { response: q.response, profile: s.profile, marks: s.marks };
    };
    const dk = await response(plans.dontKnow);
    const no = await response(plans.none);
    const sk = await response(plans.skipped);
    expect(dk.response).toBe("dont_know");
    expect(no.response).toBe("none");
    expect(sk.response).toBe("not_answered");
    // Stored as different things.
    const stored = await Promise.all(Object.values(plans).map(storedDraft));
    const keys = stored.map((d) => JSON.stringify([d.profile, readMarks(d)]));
    expect(new Set(keys).size).toBe(3);
  });

  it("a skipped amount, or one answered 'I don't know', reaches the engine as missing, never as zero", async () => {
    const planId = await newPlan();
    const pid = (await load(planId)).profile.people[0]!.id;
    await answer(planId, "person.cppEntitlement", pid, DONT_KNOW);
    const s = await load(planId);
    const mapped = profileToDraft(s.profile).draft;
    // Skipped: retirement spending; "I don't know": the CPP entitlement.
    expect(mapped.spendNeed).toBeNull();
    expect(mapped.people[0]!.cpp.amt).toBeNull();
    expect(s.missing.map((g) => g.path)).toEqual(
      expect.arrayContaining([`people[${pid}].cpp.entitlementAt65`, "spending.retirementTarget"]),
    );
    // "None" is a recorded zero, which is a different thing.
    await answer(planId, "person.cppEntitlement", pid, NONE);
    const none = profileToDraft((await load(planId)).profile).draft;
    expect(none.people[0]!.cpp.amt).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* AC4                                                                 */
/* ------------------------------------------------------------------ */

async function expectBlockedOutlook(planId: string, code?: string) {
  const o = await guidedOutlookFn({ data: { planId } });
  expect(o.status).toBe("blocked");
  expect(o).not.toHaveProperty("capability");
  expect(o).not.toHaveProperty("outlook");
  expect(JSON.stringify(o)).not.toMatch(/sustainableSpend|spendTarget|projection/);
  if (o.status === "blocked" && code) expect(o.gaps.map((g) => g.code)).toContain(code);
  return o;
}

describe("AC4: every blocking condition gives the blocked state, no figure and no label", () => {
  it("a missing required answer is a named gap", async () => {
    const { planId, pid } = await completeOntarioPlan();
    const s = await answer(planId, "person.dateOfBirth", pid, DONT_KNOW);
    expect(s.missing).toContainEqual(
      expect.objectContaining({
        path: `people[${pid}].dateOfBirth`,
        stageId: "household",
        questionId: "person.dateOfBirth",
        personId: pid,
      }),
    );
    expect(s.entry).toMatchObject({
      kind: "stage",
      stageId: "household",
      reason: "required_answer_missing",
    });
    await expectBlockedOutlook(planId, "REQUIRED_VALUE_UNKNOWN");
  });

  it("unsupported income: self-employment", async () => {
    const { planId, pid } = await completeOntarioPlan();
    await answer(planId, "person.employment", pid, value([employeeJob(pid, "self_employed")]));
    const o = await expectBlockedOutlook(planId, "UNMAPPED_EMPLOYMENT_KIND");
    expect(o.status === "blocked" && o.gaps.every((g) => g.stageId)).toBe(true);
  });

  it("an unanswered collection", async () => {
    const { planId } = await completeOntarioPlan();
    await answer(planId, "household.debts", null, DONT_KNOW);
    await expectBlockedOutlook(planId, "COLLECTION_NOT_ANSWERED");
  });

  it("contradictory information: retired, with employment", async () => {
    const { planId, pid } = await completeOntarioPlan();
    await answer(planId, "person.retirement", pid, value({ status: "retired_or_not_working" }));
    await expectBlockedOutlook(planId, "CONTRADICTORY_INFORMATION");
  });

  it("a malformed stored profile", async () => {
    const { planId } = await completeOntarioPlan();
    const draft = await storedDraft(planId);
    const row = db.rows("plans").find((r) => r["id"] === planId)!;
    row["draft"] = { ...draft, profile: { schemaVersion: 1, people: "not a list" } };
    const o = await expectBlockedOutlook(planId);
    expect(o).toMatchObject({
      status: "blocked",
      reason: "PROFILE_REFUSED",
      profileRefused: "MALFORMED",
    });
    expect(await loadGuidedJourney({ data: { planId } })).toEqual({
      status: "refused",
      reason: "MALFORMED",
    });
  });

  it("Ontario alpha rule: another province is saved, and its outlook is 'not yet available'", async () => {
    const { planId } = await completeOntarioPlan();
    const s = await answer(planId, "household.province", null, value("BC"));
    expect(s.profile.provinceOfResidence).toEqual({ status: "known", value: "BC" });
    expect(await guidedOutlookFn({ data: { planId } })).toEqual({
      status: "not_yet_available",
      reason: "PROVINCE_NOT_YET_AVAILABLE",
      province: "BC",
    });
    // A province the engine has no tables for is saved too, and blocks.
    await answer(planId, "household.province", null, value("NS"));
    await expectBlockedOutlook(planId, "UNMAPPED_PROVINCE");
  });
});

/* ------------------------------------------------------------------ */
/* AC8, behaviour                                                       */
/* ------------------------------------------------------------------ */

describe("AC8: a plan that carries a blocked profile gets no figure from any function", () => {
  it("every figure function returns the blocked state, and promotion refuses", async () => {
    const { planId, pid } = await completeOntarioPlan();
    await answer(planId, "person.dateOfBirth", pid, DONT_KNOW);
    const draft = await storedDraft(planId);
    const scenario = (await createScenario({
      data: { planId, name: "Later", patch: { retireDeferYears: 1 } },
    })) as { id: string };

    const calls: [string, () => Promise<unknown>][] = [
      ["runProjection", () => runProjection({ data: { draft } })],
      ["analyzePlan", () => analyzePlan({ data: { draft } })],
      ["simulatePlan", () => simulatePlan({ data: { draft, levers: {} as never } })],
      ["runScenarioFn", () => runScenarioFn({ data: { draft, patch: {} } })],
      ["compareStrategiesFn", () => compareStrategiesFn({ data: { draft } })],
      ["simulateScenario", () => simulateScenario({ data: { draft, patch: {} } })],
      ["planOpportunities", () => planOpportunities({ data: { draft } })],
      [
        "compareScenarios",
        () => compareScenarios({ data: { planId, scenarioIds: [scenario.id] } }),
      ],
      [
        "previewScenarioPromotion",
        () => previewScenarioPromotion({ data: { planId, scenarioId: scenario.id } }),
      ],
    ];
    for (const [name, call] of calls) {
      const error = await call().then(
        () => null,
        (e: unknown) => e,
      );
      const blocked = projectionBlockOf(error);
      expect(blocked, name).not.toBeNull();
      expect(blocked!.reason, name).toBe("MAPPING_BLOCKED");
      expect(
        blocked!.blockingIssues.map((i) => i.path),
        name,
      ).toContain(`people[${pid}].dateOfBirth`);
      expect(JSON.stringify(blocked), name).not.toMatch(/sustainableSpend|capability|"outlook"/);
      // The state also survives a trip through the error's message alone.
      expect(projectionBlockOf(new Error((error as Error).message)), name).toEqual(
        JSON.parse(JSON.stringify(blocked)),
      );
    }

    const before = await storedDraft(planId);
    await expect(
      promoteScenarioToBaseline({ data: { planId, scenarioId: scenario.id, confirm: true } }),
    ).rejects.toThrow(PROFILE_PLAN_PROMOTION_REFUSED);
    expect(await storedDraft(planId)).toEqual(before);
  });

  it("promotion refuses for a plan whose profile is ready, too", async () => {
    const { planId } = await completeOntarioPlan();
    const scenario = (await createScenario({
      data: { planId, name: "Later", patch: { retireDeferYears: 1 } },
    })) as { id: string };
    const before = await storedDraft(planId);
    await expect(
      promoteScenarioToBaseline({ data: { planId, scenarioId: scenario.id, confirm: true } }),
    ).rejects.toThrow(PROFILE_PLAN_PROMOTION_REFUSED);
    expect(await storedDraft(planId)).toEqual(before);
  });
});
