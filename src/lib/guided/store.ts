/**
 * Guided Mode: saving, resuming and the outlook (issue #141, items 6 and 7).
 *
 * Storage is the existing plan: the profile lives inside the draft JSON as
 * #130 defines it (`draft.profile`, `draft.profileFingerprint`), and every
 * save goes through `attachProfile`, the one writer, so the stored engine
 * fields and the stored profile cannot disagree. The journey adds one key
 * beside them, `draft.guided`, holding the "I don't know" and "none" answers
 * that the profile itself cannot tell from "not answered". The engine never
 * reads it: `normalizeDraft` builds its inputs field by field, and the
 * fingerprint covers the engine fields only. No new table, no migration.
 *
 * The outlook comes from one place, the gated view of #130
 * (`buildProfileView`). This module only reshapes that view; it adds no path
 * to a figure. Ontario alpha rule: a ready view is returned for Ontario only.
 *
 * Server use: it reaches the profile mapping and, through `estimate.ts`, the
 * estimators. `plans.functions.ts` imports it dynamically.
 */

import { newPlanDraft } from "../planning/defaults";
import type { PlanDraft } from "../planning/draft";
import type { Capability } from "../planning/profile/capability";
import { ensureProfile } from "../planning/profile/fromDraft";
import { parseProfile, serializeProfile } from "../planning/profile/persist";
import type { ProfileViewBlock, ProfileViewData } from "../planning/profile/serverView";
import { attachProfile, engineFingerprint } from "../planning/profile/sync";
import type { HouseholdProfile, MappingIssue, PersonId } from "../planning/profile/types";
import type { OutlookView } from "../planning/profile/views";
import { estimateWithExistingEstimators } from "./estimate";
import { applyAnswer, type AnswerInput, type AnswerMarks } from "./journey";
import {
  gapOfIssue,
  guidedEntry,
  journeyState,
  whatIsMissing,
  type Gap,
  type GuidedEntry,
  type JourneyState,
} from "./state";

/* ------------------------------------------------------------------ */
/* The journey's record beside the profile                             */
/* ------------------------------------------------------------------ */

export interface GuidedRecord {
  version: 1;
  marks: AnswerMarks;
}

/** A draft as stored by the journey: the #130 draft plus `guided`. */
export type GuidedDraft = PlanDraft & { guided?: GuidedRecord };

/** The stored marks. Anything unrecognisable is read as no mark. */
export function readMarks(draft: PlanDraft): AnswerMarks {
  const g: unknown = (draft as GuidedDraft).guided;
  if (typeof g !== "object" || g === null || (g as { version?: unknown }).version !== 1) return {};
  const marks: unknown = (g as { marks?: unknown }).marks;
  if (typeof marks !== "object" || marks === null || Array.isArray(marks)) return {};
  const out: AnswerMarks = {};
  for (const [k, v] of Object.entries(marks)) {
    if (v === "dont_know" || v === "none") out[k] = v;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Which profile the journey works on                                  */
/* ------------------------------------------------------------------ */

/**
 * An empty profile: one adult and nothing answered. Built by the #130
 * conversion of a new plan, with one correction: a new plan's plan type
 * "single" is a default, not something the household said, so the
 * relationship starts unknown. Nothing is prefilled.
 */
export function newGuidedProfile(newId: () => string, taxYear?: number): HouseholdProfile {
  const blank = newPlanDraft(taxYear);
  const ensured = ensureProfile(blank, { newId });
  if (!ensured.ok) throw new Error(`A new plan could not be converted: ${ensured.reason}`);
  return { ...ensured.profile, relationship: { status: "unknown" } };
}

/** True when the draft's engine fields are those of a plan nobody has answered yet. */
function isUntouchedNewPlan(draft: PlanDraft): boolean {
  return engineFingerprint(draft) === engineFingerprint(newPlanDraft(draft.taxYear));
}

export type JourneyProfile =
  | { ok: true; profile: HouseholdProfile; marks: AnswerMarks; stored: boolean }
  | { ok: false; reason: string };

/**
 * The profile the journey works on for a saved plan:
 * - the stored profile, when there is one (refused, never rebuilt over, when
 *   it is malformed, of an unknown version or out of step with its draft);
 * - an empty profile for a new plan nobody has answered;
 * - otherwise the #130 conversion of the plan's own saved answers, which are
 *   carried as `estimated`, never `known`.
 */
export function journeyProfileOf(draft: PlanDraft, newId: () => string): JourneyProfile {
  if (draft.profile !== undefined) {
    const ensured = ensureProfile(draft);
    return ensured.ok
      ? { ok: true, profile: ensured.profile, marks: readMarks(draft), stored: true }
      : { ok: false, reason: ensured.reason };
  }
  if (isUntouchedNewPlan(draft)) {
    return { ok: true, profile: newGuidedProfile(newId, draft.taxYear), marks: {}, stored: false };
  }
  const ensured = ensureProfile(draft, { newId });
  return ensured.ok
    ? { ok: true, profile: ensured.profile, marks: {}, stored: false }
    : { ok: false, reason: ensured.reason };
}

/* ------------------------------------------------------------------ */
/* Snapshot and saving one answer                                      */
/* ------------------------------------------------------------------ */

export interface GuidedSnapshot {
  status: "ok";
  profile: HouseholdProfile;
  marks: AnswerMarks;
  /** False until the first answer is saved. */
  stored: boolean;
  state: JourneyState;
  entry: GuidedEntry;
  missing: Gap[];
}

export type GuidedLoad = GuidedSnapshot | { status: "refused"; reason: string };

export interface StoreOptions {
  asOf: Date;
  /**
   * Ids for the people of a profile that is not stored yet. They must be the
   * same on every request until the first answer is saved, or an id a screen
   * received would not be found when it saves; derive them from the plan.
   */
  initialIds: () => string;
  /** A new id for a partner added by an answer; stored at once. */
  newPersonId: () => string;
}

export function snapshotOf(
  profile: HouseholdProfile,
  marks: AnswerMarks,
  stored: boolean,
  asOf: Date,
): GuidedSnapshot {
  return {
    status: "ok",
    profile,
    marks,
    stored,
    state: journeyState(profile, marks),
    entry: guidedEntry(profile, marks, { asOf }),
    missing: whatIsMissing(profile, { asOf }),
  };
}

export function loadJourney(draft: PlanDraft, opts: StoreOptions): GuidedLoad {
  const jp = journeyProfileOf(draft, opts.initialIds);
  if (!jp.ok) return { status: "refused", reason: jp.reason };
  return snapshotOf(jp.profile, jp.marks, jp.stored, opts.asOf);
}

export type SaveAnswerResult =
  | { status: "saved"; draft: GuidedDraft; snapshot: GuidedSnapshot }
  | { status: "invalid"; errors: string[] }
  | { status: "refused"; reason: string };

/**
 * Apply one answer and return the draft to store. The profile is written
 * through `attachProfile` only: while blocking issues remain the plan's
 * engine fields are left exactly as they were; once none remain they become
 * what the profile maps to.
 */
export function saveAnswerToDraft(
  draft: PlanDraft,
  questionId: string,
  personId: PersonId | null,
  input: AnswerInput,
  opts: StoreOptions,
): SaveAnswerResult {
  const jp = journeyProfileOf(draft, opts.initialIds);
  if (!jp.ok) return { status: "refused", reason: jp.reason };
  const applied = applyAnswer(jp.profile, jp.marks, questionId, personId, input, {
    asOf: opts.asOf,
    estimate: estimateWithExistingEstimators,
    newPersonId: opts.newPersonId,
  });
  if (!applied.ok) return { status: "invalid", errors: applied.errors };
  // The stored profile must load again: the profile's own loader decides.
  const parsed = parseProfile(serializeProfile(applied.profile));
  if (!parsed.ok) {
    return {
      status: "invalid",
      errors: [`The answer would leave a profile that cannot be stored (${parsed.reason}).`],
    };
  }
  const attached = attachProfile(draft, parsed.profile);
  const next: GuidedDraft = { ...attached.draft, guided: { version: 1, marks: applied.marks } };
  return {
    status: "saved",
    draft: next,
    snapshot: snapshotOf(parsed.profile, applied.marks, true, opts.asOf),
  };
}

/* ------------------------------------------------------------------ */
/* Outlook, from the gated view only                                   */
/* ------------------------------------------------------------------ */

/** Ontario alpha rule: the provinces for which results are returned. */
export const RESULTS_PROVINCES: readonly string[] = ["ON"];

export type GuidedOutlook =
  | {
      status: "ready";
      capability: Capability;
      outlook: OutlookView;
      /** Non-blocking issues: things in the profile the engine does not use yet. */
      notUsedYet: MappingIssue[];
    }
  | {
      status: "blocked";
      reason: ProfileViewBlock;
      /** The view's blocking issues, as named gaps. */
      gaps: Gap[];
      profileRefused?: string;
      draftRefused?: string;
      engineFailed?: string;
    }
  | {
      status: "not_yet_available";
      reason: "PROVINCE_NOT_YET_AVAILABLE";
      province: string;
    };

/**
 * Reshape the gated view. A blocked view gives its reason and its blocking
 * issues as gaps, and no figure and no capability label. A ready view gives
 * its outlook and capability label, for Ontario; for another province a
 * named "not yet available" state with no figure.
 */
export function guidedOutlookFromView(view: ProfileViewData, draft: PlanDraft): GuidedOutlook {
  if (view.status === "blocked") {
    const parsed = draft.profile !== undefined ? parseProfile(draft.profile) : null;
    const profile = parsed?.ok ? parsed.profile : null;
    const out: GuidedOutlook = {
      status: "blocked",
      reason: view.reason,
      gaps: view.blockingIssues.map((i) => gapOfIssue(i, profile)),
    };
    if (view.profileRefused !== undefined) out.profileRefused = view.profileRefused;
    if (view.draftRefused !== undefined) out.draftRefused = view.draftRefused;
    if (view.engineFailed !== undefined) out.engineFailed = view.engineFailed;
    return out;
  }
  // A ready view means the saved draft gives the engine exactly what the
  // profile maps to, so the draft's province is the profile's.
  const province = draft.tax.provinceKey ?? "";
  if (!RESULTS_PROVINCES.includes(province)) {
    return { status: "not_yet_available", reason: "PROVINCE_NOT_YET_AVAILABLE", province };
  }
  return {
    status: "ready",
    capability: view.capability,
    outlook: view.outlook,
    notUsedYet: view.profileIssues,
  };
}
