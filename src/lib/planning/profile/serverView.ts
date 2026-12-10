/**
 * SERVER ONLY. Builds the read-only profile view for a saved plan by running
 * the existing engine path (`runScenario`, `normalizeDraft`, `runPlan`) and
 * feeding its output to the pure view functions. Imported dynamically by
 * `plans.functions.ts`; never import it from client code.
 *
 * Read-only: it writes nothing and changes no engine behaviour.
 *
 * Owner decision of 2026-12-08: the interface must not be able to receive an
 * outlook that looks supported while the household's profile has unresolved
 * issues that could change it. The result is therefore one of two shapes.
 * `ready` carries the figures. `blocked` carries no figure and no capability
 * label at all, only the reasons, so there is nothing to show by mistake.
 */

import { normalizeDraft, type PlanDraft } from "../draft";
import { runPlan } from "../engine";
import { runScenario } from "../scenario";
import { capabilityFor, type Capability } from "./capability";
import { ensureProfile } from "./fromDraft";
import { canonicalJson } from "./sync";
import { profileToDraft } from "./toDraft";
import type { MappingIssue } from "./types";
import {
  outlookView,
  projectionRowsView,
  type OutlookView,
  type ProjectionRowsView,
} from "./views";

/** Why no outlook is given for a plan. */
export type ProfileViewBlock =
  /** The stored profile was refused; `profileRefused` says why. */
  | "PROFILE_REFUSED"
  /** Mapping the profile left blocking issues; `blockingIssues` lists them. */
  | "MAPPING_BLOCKED"
  /** The saved draft would not give the engine what the profile maps to. */
  | "DRAFT_DIFFERS_FROM_PROFILE"
  /** The engine's own input checks refused the draft; `draftRefused` says why. */
  | "DRAFT_REFUSED"
  /** The engine could not finish the run; `engineFailed` says why. */
  | "ENGINE_FAILED";

export interface ProfileViewReady {
  status: "ready";
  capability: Capability;
  outlook: OutlookView;
  projection: ProjectionRowsView;
  /**
   * Issues from mapping the plan's profile (stored, or derived from the legacy
   * draft). None is blocking here: they are things carried in the profile
   * that the engine does not use and that do not change its result.
   */
  profileIssues: MappingIssue[];
}

export interface ProfileViewBlocked {
  status: "blocked";
  reason: ProfileViewBlock;
  /** With `PROFILE_REFUSED`: the reason the stored profile was refused. */
  profileRefused?: string;
  /** With `DRAFT_REFUSED`: the message of the engine's input check. */
  draftRefused?: string;
  /** With `ENGINE_FAILED`: the message the engine stopped with. */
  engineFailed?: string;
  /** The blocking issues that must be resolved first. */
  blockingIssues: MappingIssue[];
  /** Every mapping issue, blocking or not. */
  profileIssues: MappingIssue[];
}

export type ProfileViewData = ProfileViewReady | ProfileViewBlocked;

export function buildProfileView(draft: PlanDraft): ProfileViewData {
  // Ids for a profile derived here exist only for this read-only request, but
  // they must still be distinct: one shared id would collapse both adults of
  // a couple into a single person.
  let n = 0;
  const ensured = ensureProfile(draft, { newId: () => `view_${++n}` });
  if (!ensured.ok) {
    return {
      status: "blocked",
      reason: "PROFILE_REFUSED",
      profileRefused: ensured.reason,
      blockingIssues: [],
      profileIssues: [],
    };
  }
  const mapping = profileToDraft(ensured.profile);
  const profileIssues = [...ensured.issues, ...mapping.issues];
  const blockingIssues = profileIssues.filter((i) => i.blocking);
  if (blockingIssues.length > 0) {
    return { status: "blocked", reason: "MAPPING_BLOCKED", blockingIssues, profileIssues };
  }
  // The figures shown must be the figures of this profile. The engine runs on
  // the saved draft, so the saved draft has to give the engine exactly what
  // the profile maps to.
  // `normalizeDraft` refuses a draft it cannot turn into engine inputs. The
  // mapping reports every such case it knows as a blocking issue above; one it
  // missed must still end as a blocked plan, never as a failed request.
  let inputs: ReturnType<typeof normalizeDraft>;
  let fromProfile: ReturnType<typeof normalizeDraft>;
  try {
    inputs = normalizeDraft(draft);
    fromProfile = normalizeDraft(mapping.draft);
  } catch (e) {
    return {
      status: "blocked",
      reason: "DRAFT_REFUSED",
      draftRefused: e instanceof Error ? e.message : String(e),
      blockingIssues: [],
      profileIssues,
    };
  }
  if (canonicalJson(fromProfile) !== canonicalJson(inputs)) {
    return {
      status: "blocked",
      reason: "DRAFT_DIFFERS_FROM_PROFILE",
      blockingIssues: [],
      profileIssues,
    };
  }
  // The engine does not check its inputs and can stop part-way on one it
  // cannot use. The mapping reports every such input it knows as a blocking
  // issue above. One it missed must end the same way: a blocked plan with no
  // figure, never a failed request and never part of a result.
  try {
    const P = runPlan(inputs);
    const run = runScenario(draft, {});
    const outlook = outlookView(run);
    const projection = projectionRowsView(P);
    // An amount is the household's to state: the mapping refuses no balance
    // for being large. A result that is not a number is refused here instead
    // (issue #158), the same way as a run that stopped: no figure at all.
    const notFinite = firstNonFinite({ outlook, projection });
    if (notFinite !== null) {
      return {
        status: "blocked",
        reason: "ENGINE_FAILED",
        engineFailed: `The engine's result has a figure that is not a finite number at ${notFinite}.`,
        blockingIssues: [],
        profileIssues,
      };
    }
    return {
      status: "ready",
      capability: capabilityFor(P.componentStatuses),
      outlook,
      projection,
      profileIssues,
    };
  } catch (e) {
    return {
      status: "blocked",
      reason: "ENGINE_FAILED",
      engineFailed: e instanceof Error ? e.message : String(e),
      blockingIssues: [],
      profileIssues,
    };
  }
}

/** Path of the first number in `value` that is not finite, or null when every number is. */
function firstNonFinite(value: unknown, path = ""): string | null {
  if (typeof value === "number") return Number.isFinite(value) ? null : path || "(root)";
  if (value === null || typeof value !== "object") return null;
  for (const [key, child] of Object.entries(value)) {
    const found = firstNonFinite(
      child,
      Array.isArray(value) ? `${path}[${key}]` : path ? `${path}.${key}` : key,
    );
    if (found !== null) return found;
  }
  return null;
}
