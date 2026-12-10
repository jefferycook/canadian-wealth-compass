/**
 * Guided Mode: where a household stands in the journey, what is still
 * missing, and where a consumer lands (issue #141).
 *
 * - `journeyState`: per stage, not started, in progress or complete, with its
 *   unanswered questions; the first incomplete stage; overall completeness.
 * - `whatIsMissing`: the required answers still missing, as named gaps. They
 *   come from two existing checks and nowhere else: every blocking issue of
 *   `profileToDraft` (#130), and the engine's required-input check
 *   (`missingRequiredInputs`) on the draft the profile maps to. No issue is
 *   downgraded, hidden or described as optional. There is no other validator.
 * - `guidedEntry`: the first incomplete stage; when every stage has been gone
 *   through, the stage of the first remaining gap; the results summary only
 *   when nothing required is missing. Never a dashboard.
 *
 * Pure and deterministic for a given profile, marks and date.
 */

import { missingRequiredInputs } from "../planning/defaults";
import { profileToDraft } from "../planning/profile/toDraft";
import type { HouseholdProfile, MappingIssue, PersonId } from "../planning/profile/types";
import {
  JOURNEY,
  QUESTIONS,
  answerKey,
  questionRefs,
  responseOf,
  type AnswerMarks,
  type JourneyStage,
  type QuestionId,
  type QuestionResponse,
  type StageId,
} from "./journey";

/* ------------------------------------------------------------------ */
/* Journey state                                                       */
/* ------------------------------------------------------------------ */

export type StageStatus = "not_started" | "in_progress" | "complete";

export interface QuestionState {
  questionId: QuestionId;
  personId: PersonId | null;
  key: string;
  response: QuestionResponse;
}

export interface StageState {
  stageId: StageId;
  status: StageStatus;
  questions: QuestionState[];
  /** The questions of this stage with no answer of any kind yet. */
  unanswered: QuestionState[];
}

export interface JourneyState {
  stages: StageState[];
  /** The first stage, in journey order, that is not complete; null when all are. */
  firstIncompleteStage: StageId | null;
  /** Questions given any answer (a value, "none" or "I don't know"), of all questions. */
  completeness: { responded: number; total: number; fraction: number };
}

/**
 * A stage is complete when every question in it has an answer of some kind.
 * "I don't know" is an answer: it completes the question, and a required
 * value left unknown is still a gap (`whatIsMissing`).
 */
export function journeyState(
  profile: HouseholdProfile,
  marks: AnswerMarks = {},
  journey: readonly JourneyStage[] = JOURNEY,
): JourneyState {
  let responded = 0;
  let total = 0;
  const stages = journey.map((stage): StageState => {
    const questions = questionRefs(stage, profile).map(
      ({ questionId, personId }): QuestionState => ({
        questionId,
        personId,
        key: answerKey(questionId, personId),
        response: responseOf(questionId, profile, personId, marks),
      }),
    );
    const unanswered = questions.filter((q) => q.response === "not_answered");
    total += questions.length;
    responded += questions.length - unanswered.length;
    const status: StageStatus =
      unanswered.length === 0
        ? "complete"
        : unanswered.length === questions.length
          ? "not_started"
          : "in_progress";
    return { stageId: stage.id, status, questions, unanswered };
  });
  return {
    stages,
    firstIncompleteStage: stages.find((s) => s.status !== "complete")?.stageId ?? null,
    completeness: { responded, total, fraction: total === 0 ? 1 : responded / total },
  };
}

/* ------------------------------------------------------------------ */
/* Gaps                                                                */
/* ------------------------------------------------------------------ */

export interface Gap {
  /** Which existing check reported it. */
  source: "profile_mapping" | "engine_required_input";
  /** The mapping issue code, or REQUIRED_INPUT_MISSING for the engine's check. */
  code: MappingIssue["code"] | "REQUIRED_INPUT_MISSING";
  /** The profile path the mapping reported; null for the engine's check. */
  path: string | null;
  /** What is missing or wrong, in the words of the check that found it. */
  detail: string;
  /** The stage that answers it. */
  stageId: StageId;
  /** The question that answers it, when one question does. */
  questionId: QuestionId | null;
  /** The person it is about, when the path names one. */
  personId: PersonId | null;
}

/** A path with every `[id]` written `[]`, e.g. `people[].cpp.startAge`. */
function shapeOf(path: string): string {
  return path.replace(/\[[^\]]*\]/g, "[]");
}

/** True when `path` is `prefix` or lies inside it. */
function within(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}.`) || path.startsWith(`${prefix}[`);
}

/** Wording of the engine's required-input check (defaults.ts) and the question that answers each. */
const REQUIRED_INPUT_QUESTIONS: readonly [RegExp, QuestionId][] = [
  [/^province of residence$/, "household.province"],
  [/^date of birth for /, "person.dateOfBirth"],
  [/^retirement age for /, "person.retirement"],
  [/^annual spending target$/, "household.retirementSpending"],
  [/^at least one account or savings balance$/, "household.accounts"],
];

function stageOfQuestion(questionId: QuestionId, journey: readonly JourneyStage[]): StageId | null {
  return journey.find((s) => s.questions.includes(questionId))?.id ?? null;
}

/**
 * The question and stage a mapping path belongs to: the question whose issue
 * path is the longest match, otherwise the stage whose `covers` is, otherwise
 * the first stage. A gap is never dropped for want of a place.
 */
export function placeOfPath(
  path: string,
  journey: readonly JourneyStage[] = JOURNEY,
): { stageId: StageId; questionId: QuestionId | null } {
  const shape = shapeOf(path);
  let best: { len: number; questionId: QuestionId; stageId: StageId } | null = null;
  for (const stage of journey) {
    for (const questionId of stage.questions) {
      for (const prefix of QUESTIONS[questionId].issuePaths) {
        if (within(shape, prefix) && (!best || prefix.length > best.len)) {
          best = { len: prefix.length, questionId, stageId: stage.id };
        }
      }
    }
  }
  if (best) return { stageId: best.stageId, questionId: best.questionId };
  let cover: { len: number; stageId: StageId } | null = null;
  for (const stage of journey) {
    for (const prefix of stage.covers) {
      if (within(shape, prefix) && (!cover || prefix.length > cover.len)) {
        cover = { len: prefix.length, stageId: stage.id };
      }
    }
  }
  return { stageId: cover?.stageId ?? journey[0]!.id, questionId: null };
}

function personOfPath(path: string, profile: HouseholdProfile): PersonId | null {
  for (const m of path.matchAll(/\[([^\]]*)\]/g)) {
    if (profile.people.some((p) => p.id === m[1])) return m[1] ?? null;
  }
  return null;
}

/** One mapping issue as a named gap. Every blocking issue becomes one. */
export function gapOfIssue(
  issue: MappingIssue,
  profile: HouseholdProfile | null,
  journey: readonly JourneyStage[] = JOURNEY,
): Gap {
  const place = placeOfPath(issue.path, journey);
  return {
    source: "profile_mapping",
    code: issue.code,
    path: issue.path,
    detail: issue.detail,
    stageId: place.stageId,
    questionId: place.questionId,
    personId: profile ? personOfPath(issue.path, profile) : null,
  };
}

const stageIndex = (journey: readonly JourneyStage[], id: StageId) =>
  journey.findIndex((s) => s.id === id);

/**
 * The required answers still missing, in journey order. Every blocking
 * mapping issue of #130 is a gap, and so is every gap the engine's own
 * required-input check reports for the draft the profile maps to.
 */
export function whatIsMissing(
  profile: HouseholdProfile,
  opts: { asOf?: Date; journey?: readonly JourneyStage[] } = {},
): Gap[] {
  const journey = opts.journey ?? JOURNEY;
  const mapping = profileToDraft(profile, opts.asOf ? { asOf: opts.asOf } : {});
  const gaps = mapping.issues.filter((i) => i.blocking).map((i) => gapOfIssue(i, profile, journey));
  for (const text of missingRequiredInputs(mapping.draft)) {
    const questionId = REQUIRED_INPUT_QUESTIONS.find(([re]) => re.test(text))?.[1] ?? null;
    gaps.push({
      source: "engine_required_input",
      code: "REQUIRED_INPUT_MISSING",
      path: null,
      detail: text,
      stageId: (questionId && stageOfQuestion(questionId, journey)) ?? journey[0]!.id,
      questionId,
      personId: null,
    });
  }
  // Stable: gaps keep their order within a stage.
  return gaps
    .map((g, i) => ({ g, i }))
    .sort(
      (a, b) => stageIndex(journey, a.g.stageId) - stageIndex(journey, b.g.stageId) || a.i - b.i,
    )
    .map(({ g }) => g);
}

/* ------------------------------------------------------------------ */
/* Entry rule                                                          */
/* ------------------------------------------------------------------ */

export type GuidedEntry =
  | {
      kind: "stage";
      stageId: StageId;
      /** Why this stage: it is the first not yet gone through, or it holds the first gap. */
      reason: "first_incomplete_stage" | "required_answer_missing";
      gaps: Gap[];
    }
  | { kind: "results_summary" };

/**
 * Where a consumer lands. A new or partly answered profile lands on its
 * first incomplete stage. The results summary only when every required
 * answer is present. Never a dashboard.
 */
export function guidedEntry(
  profile: HouseholdProfile,
  marks: AnswerMarks = {},
  opts: { asOf?: Date; journey?: readonly JourneyStage[] } = {},
): GuidedEntry {
  const journey = opts.journey ?? JOURNEY;
  const state = journeyState(profile, marks, journey);
  const gaps = whatIsMissing(profile, opts);
  if (state.firstIncompleteStage) {
    return {
      kind: "stage",
      stageId: state.firstIncompleteStage,
      reason: "first_incomplete_stage",
      gaps: gaps.filter((g) => g.stageId === state.firstIncompleteStage),
    };
  }
  const first = gaps[0];
  if (first) {
    return {
      kind: "stage",
      stageId: first.stageId,
      reason: "required_answer_missing",
      gaps: gaps.filter((g) => g.stageId === first.stageId),
    };
  }
  return { kind: "results_summary" };
}
