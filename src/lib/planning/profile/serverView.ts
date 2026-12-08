/**
 * SERVER ONLY. Builds the read-only profile view for a saved plan by running
 * the existing engine path (`runScenario`, `normalizeDraft`, `runPlan`) and
 * feeding its output to the pure view functions. Imported dynamically by
 * `plans.functions.ts`; never import it from client code.
 *
 * Read-only: it writes nothing and changes no engine behaviour.
 */

import { normalizeDraft, type PlanDraft } from "../draft";
import { runPlan } from "../engine";
import { runScenario } from "../scenario";
import { capabilityFor, type Capability } from "./capability";
import { ensureProfile } from "./fromDraft";
import { profileToDraft } from "./toDraft";
import type { MappingIssue } from "./types";
import {
  outlookView,
  projectionRowsView,
  type OutlookView,
  type ProjectionRowsView,
} from "./views";

export interface ProfileViewData {
  capability: Capability;
  outlook: OutlookView;
  projection: ProjectionRowsView;
  /**
   * Issues from mapping the plan's profile (stored, or derived from the
   * legacy draft) to engine inputs. Informational: the projection itself is
   * always of the saved draft, exactly as before.
   */
  profileIssues: MappingIssue[];
  /** Set when a stored profile was refused (e.g. unrecognized schemaVersion). */
  profileRefused?: string;
}

export function buildProfileView(draft: PlanDraft): ProfileViewData {
  const P = runPlan(normalizeDraft(draft));
  const run = runScenario(draft, {});
  const ensured = ensureProfile(draft, { newId: () => "view" });
  return {
    capability: capabilityFor(P.componentStatuses),
    outlook: outlookView(run),
    projection: projectionRowsView(P),
    profileIssues: ensured.ok ? [...ensured.issues, ...profileToDraft(ensured.profile).issues] : [],
    ...(ensured.ok ? {} : { profileRefused: ensured.reason }),
  };
}
