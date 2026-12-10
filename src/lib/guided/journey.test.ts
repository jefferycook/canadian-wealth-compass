/**
 * Issue #141: the journey as data, its state, its gaps and its entry rule,
 * without the server. Synthetic data only.
 *
 * AC2: a new profile enters at the first stage, a partly answered one at its
 * first incomplete stage, and a complete one at the results summary.
 * AC5: reordering two stages in the journey data moves state and entry with
 * it, with no other change.
 * Item 4: the required / helpful / carried table agrees with the mapping of
 * #130, and every blocking mapping issue is a gap.
 * Item 5: answers are checked before they are stored.
 */
import { describe, expect, it, vi } from "vitest";

import { newPlanDraft } from "../planning/defaults";
import { draftFromInputs, normalizeDraft, type PlanDraft } from "../planning/draft";
import * as fixtures from "../planning/fixtures";
import { profileToDraft } from "../planning/profile/toDraft";
import type { HouseholdProfile } from "../planning/profile/types";
import { estimateWithExistingEstimators } from "./estimate";
import {
  JOURNEY,
  QUESTIONS,
  applyAnswer,
  journeyProblems,
  type AnswerInput,
  type AnswerMarks,
  type JourneyStage,
  type QuestionId,
} from "./journey";
import { guidedEntry, journeyState, placeOfPath, whatIsMissing } from "./state";
import { journeyProfileOf, newGuidedProfile, readMarks, saveAnswerToDraft } from "./store";
import {
  DONT_KNOW,
  NONE,
  account,
  employeeJob,
  known,
  ontarioEmployee,
  value,
} from "./testing/ontario-employee";

vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date(2026, 11, 9));
const asOf = new Date(2026, 11, 9);

function ids() {
  let n = 0;
  return () => `t${++n}`;
}

const ctx = { asOf, estimate: estimateWithExistingEstimators, newPersonId: () => "person_partner" };

type Built = { profile: HouseholdProfile; marks: AnswerMarks; pid: string };

/** Apply answers in order to a new profile. */
function build(answers?: (pid: string) => [QuestionId, string | null, AnswerInput][]): Built {
  let profile = newGuidedProfile(ids());
  let marks: AnswerMarks = {};
  const pid = profile.people[0]!.id;
  for (const [q, who, a] of (answers ?? ontarioEmployee)(pid)) {
    const r = applyAnswer(profile, marks, q, who, a, ctx);
    if (!r.ok) throw new Error(`${q}: ${r.errors.join("; ")}`);
    profile = r.profile;
    marks = r.marks;
  }
  return { profile, marks, pid };
}

/** The employee with a spouse who has stopped working. */
function coupleAnswers(pid: string): [QuestionId, string | null, AnswerInput][] {
  const partner = "person_partner";
  const own = ontarioEmployee(pid).map(([q, who, a]): [QuestionId, string | null, AnswerInput] =>
    q === "household.relationship" ? [q, who, value("married")] : [q, who, a],
  );
  return [
    ...own,
    ["person.name", partner, value({ firstName: "Sam", lastName: "Synthetic" })],
    ["person.dateOfBirth", partner, value("1979-08-02")],
    ["person.retirement", partner, value({ status: "retired_or_not_working" })],
    ["person.employment", partner, NONE],
    ["person.rrspRoom", partner, DONT_KNOW],
    ["person.tfsaRoom", partner, DONT_KNOW],
    ["person.workplacePlans", partner, NONE],
    ["person.cppEntitlement", partner, value({ amount: 400, frequency: "monthly" })],
    ["person.cppStartAge", partner, value(65)],
    ["person.oasEntitlement", partner, { kind: "estimate", basis: { residenceYears: 40 } }],
    ["person.oasStartAge", partner, value(65)],
    ["person.survivorScenario", partner, NONE],
  ];
}

function answerOne(b: Built, q: QuestionId, a: AnswerInput, who: string | null = b.pid): Built {
  const r = applyAnswer(
    b.profile,
    b.marks,
    q,
    QUESTIONS[q].scope === "person" ? who : null,
    a,
    ctx,
  );
  if (!r.ok) throw new Error(`${q}: ${r.errors.join("; ")}`);
  return { profile: r.profile, marks: r.marks, pid: b.pid };
}

/* ------------------------------------------------------------------ */
/* The journey data                                                    */
/* ------------------------------------------------------------------ */

describe("the journey is data", () => {
  it("has the nine stages of the issue, each question asked once, every question in a stage", () => {
    expect(JOURNEY.map((s) => s.id)).toEqual([
      "household",
      "goals",
      "income",
      "accounts",
      "workplace",
      "debts",
      "spending",
      "benefits",
      "protection",
    ]);
    expect(journeyProblems(JOURNEY)).toEqual([]);
    const asked = JOURNEY.flatMap((s) => s.questions).sort();
    expect(asked).toEqual((Object.keys(QUESTIONS) as QuestionId[]).sort());
  });

  it("a question that offers 'none' and 'I don't know' keeps them apart in profile or marks", () => {
    for (const [id, q] of Object.entries(QUESTIONS)) {
      if (q.offers.none && !q.setNone) {
        // "none" lives in the marks; it must still be distinct from a value.
        expect(q.isNone, id).toBeUndefined();
      }
    }
  });

  it("a stage or question that does not exist is reported, not ignored", () => {
    const bad: JourneyStage[] = [
      { ...JOURNEY[0]!, questions: [...JOURNEY[0]!.questions, "nope" as QuestionId] },
      JOURNEY[1]!,
      { ...JOURNEY[2]!, questions: [JOURNEY[1]!.questions[0]!] },
    ];
    expect(journeyProblems(bad)).toHaveLength(2);
  });
});

/* ------------------------------------------------------------------ */
/* AC2                                                                 */
/* ------------------------------------------------------------------ */

describe("AC2: entry rule", () => {
  it("a new profile enters at the first stage", () => {
    const { profile, marks } = build(() => []);
    const state = journeyState(profile, marks);
    expect(state.stages.every((s) => s.status === "not_started")).toBe(true);
    expect(state.completeness.responded).toBe(0);
    expect(guidedEntry(profile, marks)).toMatchObject({
      kind: "stage",
      stageId: "household",
      reason: "first_incomplete_stage",
    });
  });

  it("a partly answered profile enters at its first incomplete stage", () => {
    const b = build((pid) => ontarioEmployee(pid).slice(0, 6)); // household done, goals half
    const state = journeyState(b.profile, b.marks);
    expect(state.stages[0]).toMatchObject({ stageId: "household", status: "complete" });
    expect(state.stages[1]).toMatchObject({ stageId: "goals", status: "in_progress" });
    expect(state.stages[1]!.unanswered.map((q) => q.questionId)).toEqual(["person.retirement"]);
    expect(state.stages[2]!.status).toBe("not_started");
    expect(state.firstIncompleteStage).toBe("goals");
    expect(guidedEntry(b.profile, b.marks)).toMatchObject({ kind: "stage", stageId: "goals" });
  });

  it("a stage skipped over does not hide an earlier incomplete one", () => {
    const b = build((pid) => [
      ...ontarioEmployee(pid).slice(0, 3),
      ...ontarioEmployee(pid).slice(5),
    ]); // province and home left
    expect(guidedEntry(b.profile, b.marks)).toMatchObject({ kind: "stage", stageId: "household" });
  });

  it("a complete profile enters at the results summary", () => {
    const b = build();
    expect(journeyState(b.profile, b.marks).firstIncompleteStage).toBeNull();
    expect(whatIsMissing(b.profile)).toEqual([]);
    expect(guidedEntry(b.profile, b.marks)).toEqual({ kind: "results_summary" });
  });

  it("every stage gone through but a required answer unknown: the stage of that gap, never results", () => {
    const b = answerOne(build(), "household.retirementSpending", DONT_KNOW);
    expect(journeyState(b.profile, b.marks).firstIncompleteStage).toBeNull();
    const entry = guidedEntry(b.profile, b.marks);
    expect(entry).toMatchObject({
      kind: "stage",
      stageId: "spending",
      reason: "required_answer_missing",
    });
    expect(entry.kind === "stage" && entry.gaps.map((g) => g.questionId)).toContain(
      "household.retirementSpending",
    );
  });

  it("the engine's own required-input check is a gap too: no account at all", () => {
    const b = answerOne(build(), "household.accounts", NONE);
    const gaps = whatIsMissing(b.profile);
    expect(gaps).toContainEqual(
      expect.objectContaining({
        source: "engine_required_input",
        detail: "at least one account or savings balance",
        questionId: "household.accounts",
        stageId: "accounts",
      }),
    );
    expect(guidedEntry(b.profile, b.marks)).toMatchObject({ kind: "stage", stageId: "accounts" });
  });
});

/* ------------------------------------------------------------------ */
/* AC5                                                                 */
/* ------------------------------------------------------------------ */

describe("AC5: reordering two stages moves state and entry, and nothing else changes", () => {
  const swapped = (a: number, b: number): JourneyStage[] => {
    const j = [...JOURNEY];
    [j[a], j[b]] = [j[b]!, j[a]!];
    return j;
  };

  it("a new profile enters at whichever stage is first", () => {
    const { profile, marks } = build(() => []);
    const j = swapped(0, 1);
    const state = journeyState(profile, marks, j);
    expect(state.stages.map((s) => s.stageId).slice(0, 2)).toEqual(["goals", "household"]);
    expect(state.firstIncompleteStage).toBe("goals");
    expect(guidedEntry(profile, marks, { journey: j })).toMatchObject({ stageId: "goals" });
    // The same questions, the same answers: only the order differs.
    const byStage = (s: ReturnType<typeof journeyState>) =>
      Object.fromEntries(s.stages.map((x) => [x.stageId, x]));
    expect(byStage(state)).toEqual(byStage(journeyState(profile, marks)));
  });

  it("with every stage gone through, entry goes to the gap whose stage now comes first", () => {
    let b = answerOne(build(), "person.dateOfBirth", DONT_KNOW);
    b = answerOne(b, "person.cppStartAge", DONT_KNOW);
    expect(guidedEntry(b.profile, b.marks)).toMatchObject({ stageId: "household" });
    const j = swapped(0, 7); // benefits first, household eighth
    expect(j[0]!.id).toBe("benefits");
    expect(guidedEntry(b.profile, b.marks, { journey: j })).toMatchObject({
      kind: "stage",
      stageId: "benefits",
      reason: "required_answer_missing",
    });
    expect(whatIsMissing(b.profile, { journey: j })[0]!.stageId).toBe("benefits");
  });
});

/* ------------------------------------------------------------------ */
/* Item 4: required, helpful, carried                                  */
/* ------------------------------------------------------------------ */

const engineInputs = (p: HouseholdProfile) => normalizeDraft(profileToDraft(p, { asOf }).draft);
const withoutNames = (p: HouseholdProfile) => {
  const inputs = engineInputs(p);
  return { ...inputs, people: inputs.people.map((x) => ({ ...x, firstName: "", lastName: "" })) };
};

describe("item 4: the required / helpful / carried table agrees with the mapping", () => {
  const base = build();
  // A survivor scenario needs two adults (for one, the mapping blocks it).
  const couple = build(coupleAnswers);
  const sample: Partial<Record<QuestionId, AnswerInput>> = {
    "person.rrspRoom": value({ amount: 5000 }),
    "person.tfsaRoom": value({ amount: 15000 }),
    "person.survivorScenario": value({ deathAge: 80 }),
    "person.name": value({ firstName: "Robin" }),
    "household.priorities": value(["legacy"]),
  };

  for (const [id, q] of Object.entries(QUESTIONS) as [
    QuestionId,
    (typeof QUESTIONS)[QuestionId],
  ][]) {
    it(`${id} is ${q.role}`, () => {
      const complete = id === "person.survivorScenario" ? couple : base;
      expect(whatIsMissing(complete.profile)).toEqual([]);
      if (q.role === "required") {
        expect(q.offers.dontKnow, "a required question can be answered 'I don't know'").toBe(true);
        const b = answerOne(complete, id, DONT_KNOW);
        const gaps = whatIsMissing(b.profile);
        expect(gaps.length).toBeGreaterThan(0);
        expect(gaps.map((g) => g.questionId)).toContain(id);
        expect(guidedEntry(b.profile, b.marks).kind).toBe("stage");
      } else {
        // Not required: no gap when it is unknown...
        const unknownB = q.offers.dontKnow ? answerOne(complete, id, DONT_KNOW) : complete;
        expect(whatIsMissing(unknownB.profile)).toEqual([]);
        const answered = answerOne(complete, id, sample[id]!);
        expect(whatIsMissing(answered.profile)).toEqual([]);
        if (q.role === "helpful") {
          // ...and the engine uses it.
          expect(engineInputs(answered.profile)).not.toEqual(engineInputs(unknownB.profile));
        } else {
          // carried: the engine's figures cannot change with it.
          expect(withoutNames(answered.profile)).toEqual(withoutNames(unknownB.profile));
        }
      }
    });
  }

  it("every blocking mapping issue is a gap, word for word, and none is described as optional", () => {
    const cases: Built[] = [
      build(() => []),
      answerOne(build(), "person.employment", value([employeeJob(build().pid, "self_employed")])),
      answerOne(build(), "person.retirement", value({ status: "retired_or_not_working" })),
      answerOne(build(), "household.debts", DONT_KNOW),
    ];
    for (const b of cases) {
      const blocking = profileToDraft(b.profile).issues.filter((i) => i.blocking);
      const gaps = whatIsMissing(b.profile).filter((g) => g.source === "profile_mapping");
      expect(gaps.map((g) => [g.code, g.path, g.detail]).sort()).toEqual(
        blocking.map((i) => [i.code, i.path, i.detail]).sort(),
      );
      expect(blocking.length).toBeGreaterThan(0);
    }
  });

  it("every issue path the mapping produced above is placed on a stage by the journey's own data", () => {
    const paths = new Set<string>();
    for (const b of [build(() => []), build((pid) => ontarioEmployee(pid).slice(0, 2))]) {
      for (const i of profileToDraft(b.profile).issues) paths.add(i.path);
    }
    for (const path of paths) {
      const place = placeOfPath(path);
      expect(
        JOURNEY.map((s) => s.id),
        path,
      ).toContain(place.stageId);
    }
    expect(placeOfPath("somethingNew.entirely")).toEqual({
      stageId: "household",
      questionId: null,
    });
    expect(placeOfPath("people[x].cpp.startAge").questionId).toBe("person.cppStartAge");
    expect(placeOfPath("people[x].room.fhsa")).toEqual({ stageId: "accounts", questionId: null });
    expect(placeOfPath("planning.taxYear")).toEqual({ stageId: "goals", questionId: null });
  });
});

/* ------------------------------------------------------------------ */
/* Item 5: answers                                                     */
/* ------------------------------------------------------------------ */

describe("item 5: answers are checked before they are stored", () => {
  const b = build();
  const refuse = (q: QuestionId, a: AnswerInput, who: string | null = b.pid) => {
    const r = applyAnswer(b.profile, b.marks, q, who, a, ctx);
    expect(r.ok, q).toBe(false);
    return r.ok ? [] : r.errors;
  };

  it("dates, ranges and start before end", () => {
    refuse("person.dateOfBirth", value("1981-13-01"));
    refuse("person.dateOfBirth", value("1850-01-01"));
    refuse("person.retirement", value({ status: "planned", age: 40 }));
    refuse("person.retirement", value({ status: "planned", age: 65.5 }));
    refuse("person.cppStartAge", value(-1));
    refuse("household.retirementSpending", value({ amount: -1, frequency: "monthly" }));
    refuse("household.retirementSpending", value({ amount: 10, frequency: "fortnightly" }));
    refuse(
      "person.employment",
      value([
        { ...employeeJob(b.pid), start: known("2030-01-01"), expectedEnd: known("2029-01-01") },
      ]),
    );
    refuse(
      "household.debts",
      value([
        {
          id: "d",
          name: "Loan",
          ownership: { status: "unknown" },
          balance: known(10),
          rate: known(4.5),
          payment: { amount: known(1), frequency: "monthly" },
        },
      ]),
    );
    refuse("household.province", value("XX"));
    refuse("person.survivorScenario", value({ deathAge: 30 }));
  });

  it("ownership rules come from the profile: an RRSP cannot be held jointly", () => {
    const joint = {
      ...account("acc_j", "RRSP", b.pid, 1),
      ownership: { kind: "joint", ownerIds: [b.pid, "other"] },
    };
    expect(refuse("household.accounts", value([joint]), null).join(" ")).toMatch(/not a person/);
    const partnered = answerOne(
      build(() => []),
      "household.relationship",
      value("married"),
    );
    const both = {
      ...joint,
      ownership: { kind: "joint", ownerIds: [partnered.pid, "person_partner"] },
    };
    const r = applyAnswer(
      partnered.profile,
      partnered.marks,
      "household.accounts",
      null,
      value([both]),
      ctx,
    );
    expect(r.ok ? [] : r.errors.join(" ")).toMatch(/cannot be owned jointly/);
  });

  it("an income that never stops (end age 0) is not 'start after end'", () => {
    const r = applyAnswer(
      b.profile,
      b.marks,
      "household.otherIncome",
      null,
      value([
        {
          id: "oi",
          name: "Annuity",
          recipient: { kind: "individual", ownerId: b.pid },
          amount: { amount: known(100), frequency: "monthly" },
          startAge: known(70),
          endAge: known(0),
          taxable: known(true),
          indexed: known(false),
        },
      ]),
      ctx,
    );
    expect(r.ok).toBe(true);
  });

  it("only offered answers are accepted", () => {
    refuse("person.dateOfBirth", NONE);
    refuse("person.name", DONT_KNOW);
    refuse("person.cppStartAge", { kind: "estimate", basis: { level: "max" } });
    refuse("person.cppEntitlement", { kind: "estimate", basis: { level: "imaginary" } });
    refuse("household.province", value("ON"), b.pid);
    refuse("person.dateOfBirth", value("1981-04-15"), "someone_else");
    refuse("not.a.question" as QuestionId, value(1));
  });

  it("a household recorded as single cannot keep a second adult", () => {
    const couple = answerOne(
      build(() => []),
      "household.relationship",
      value("commonlaw"),
    );
    expect(couple.profile.people.map((p) => p.id)).toEqual([couple.pid, "person_partner"]);
    const r = applyAnswer(
      couple.profile,
      couple.marks,
      "household.relationship",
      null,
      value("single"),
      ctx,
    );
    expect(r.ok).toBe(false);
  });

  it("an estimate is stored as estimated; nothing else is prefilled", () => {
    const fresh = build(() => []);
    expect(fresh.profile.relationship).toEqual({ status: "unknown" });
    const statuses = JSON.stringify(fresh.profile).match(/"status":"(known|estimated)"/g);
    expect(statuses).toBeNull();
    const est = answerOne(fresh, "person.oasEntitlement", {
      kind: "estimate",
      basis: { residenceYears: 20 },
    });
    expect(est.profile.people[0]!.oas.entitlementAt65.amount.status).toBe("estimated");
  });
});

/* ------------------------------------------------------------------ */
/* Saving and resuming, without the server                              */
/* ------------------------------------------------------------------ */

describe("saving goes through attachProfile and resumes from the stored draft", () => {
  const opts = { asOf, initialIds: () => "fixed", newPersonId: () => "person_new" };

  it("an untouched new plan starts empty; a legacy plan starts from its own answers, as estimates", () => {
    const fresh = journeyProfileOf(newPlanDraft(2026), ids());
    expect(fresh.ok && fresh.profile.relationship).toEqual({ status: "unknown" });
    const legacy = journeyProfileOf(draftFromInputs(fixtures.coupleGoldenFixturePlan()), ids());
    expect(legacy.ok && legacy.stored).toBe(false);
    expect(legacy.ok && legacy.profile.people).toHaveLength(2);
    expect(legacy.ok && legacy.profile.relationship.status).toBe("estimated");
  });

  it("the stored marks and profile come back on reload; unreadable marks are ignored", () => {
    const first = saveAnswerToDraft(newPlanDraft(2026), "household.debts", null, DONT_KNOW, opts);
    expect(first.status).toBe("saved");
    if (first.status !== "saved") return;
    const reloaded = JSON.parse(JSON.stringify(first.draft)) as PlanDraft;
    expect(readMarks(reloaded)).toEqual({ "household.debts": "dont_know" });
    const again = journeyProfileOf(reloaded, ids());
    expect(again.ok && again.stored).toBe(true);
    expect(readMarks({ ...reloaded, guided: { version: 2, marks: {} } } as PlanDraft)).toEqual({});
    expect(
      readMarks({ ...reloaded, guided: { version: 1, marks: { a: "maybe" } } } as PlanDraft),
    ).toEqual({});
  });

  it("an incomplete profile never overwrites the plan's engine fields", () => {
    const legacy = draftFromInputs(fixtures.regressionFixturePlan());
    const r = saveAnswerToDraft(legacy, "household.debts", null, DONT_KNOW, opts);
    expect(r.status).toBe("saved");
    if (r.status !== "saved") return;
    const { profile: _p, profileFingerprint: _f, guided: _g, ...engine } = r.draft;
    expect(engine).toEqual(legacy);
  });

  it("a stored profile that is refused is not rebuilt over", () => {
    const d = { ...newPlanDraft(2026), profile: { schemaVersion: 99 } } as unknown as PlanDraft;
    expect(saveAnswerToDraft(d, "household.debts", null, NONE, opts)).toEqual({
      status: "refused",
      reason: "UNRECOGNIZED_SCHEMA_VERSION",
    });
  });
});

/* ------------------------------------------------------------------ */
/* Item 9: the documentation states the same table                     */
/* ------------------------------------------------------------------ */

describe("docs/GUIDED-JOURNEY.md states the journey as the data does", () => {
  it("each question's stage, role and offers", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const doc = readFileSync(resolve(__dirname, "../../../docs/GUIDED-JOURNEY.md"), "utf8");
    for (const stage of JOURNEY) {
      for (const id of stage.questions) {
        const q = QUESTIONS[id];
        const row = doc.split("\n").find((l) => l.split("|").some((c) => c.trim() === `\`${id}\``));
        expect(row, id).toBeDefined();
        const cells = row!.split("|").map((c) => c.trim());
        expect(cells[1], id).toBe(stage.title);
        expect(cells[5]!.split(" ")[0], id).toBe(q.role);
        expect(cells[6], id).toBe(q.offers.dontKnow ? "yes" : "no");
        expect(cells[7], id).toBe(q.offers.none ? "yes" : "no");
      }
    }
  });
});
