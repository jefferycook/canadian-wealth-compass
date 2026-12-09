/**
 * Guided Mode: the one gate in front of every figure (issue #141, item 8).
 *
 * Owner decision of 2026-12-09: no consumer-facing screen may receive a
 * figure for a plan whose household profile is blocked. Every figure comes
 * from a server function in `plans.functions.ts`, so the gate sits there,
 * once, as `requireProjectable`. Its decision is the status of the gated view
 * of #130 (`buildProfileView`) and nothing else:
 *
 * - a draft that carries no stored profile passes, exactly as before;
 * - a draft that carries a profile passes only when `buildProfileView` of that
 *   same draft is `ready`.
 *
 * A refused draft gets the view's own blocked state (its reason and blocking
 * issues) and no figure. The existing figure functions keep their return
 * types, so the blocked state travels as a `ProjectionBlockedError` whose
 * message carries it; `projectionBlockOf` reads it back on either side.
 *
 * Types and plain classes only: safe for client code.
 */

import type { ProfileViewBlocked, ProfileViewData } from "../planning/profile/serverView";

/** The view's blocked state, as the gate returns it. It holds no figure. */
export type ProjectionBlocked = ProfileViewBlocked;

export const PROJECTION_BLOCKED_PREFIX = "PROJECTION_BLOCKED:";
export const PROFILE_PLAN_PROMOTION_REFUSED = "PROFILE_PLAN_PROMOTION_REFUSED";

/** The view's blocked state, or null when the view is ready. */
export function blockedFromView(view: ProfileViewData): ProjectionBlocked | null {
  return view.status === "ready" ? null : view;
}

/** Thrown by a figure function for a draft the gate refuses. */
export class ProjectionBlockedError extends Error {
  readonly blocked: ProjectionBlocked;
  constructor(blocked: ProjectionBlocked) {
    super(PROJECTION_BLOCKED_PREFIX + JSON.stringify(blocked));
    this.name = "ProjectionBlockedError";
    this.blocked = blocked;
  }
}

/**
 * `promoteScenarioToBaseline` would rewrite a plan's engine fields, and the
 * stored profile would no longer describe the plan. For a plan that carries
 * a profile it is refused.
 */
export class ProfilePlanPromotionRefusedError extends Error {
  constructor() {
    super(
      `${PROFILE_PLAN_PROMOTION_REFUSED}: this plan is described by its household profile. ` +
        "Promoting a scenario would change the plan without changing the profile, so it is refused.",
    );
    this.name = "ProfilePlanPromotionRefusedError";
  }
}

/** The blocked state carried by an error from a figure function, or null. */
export function projectionBlockOf(error: unknown): ProjectionBlocked | null {
  if (error instanceof ProjectionBlockedError) return error.blocked;
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : null;
  if (message == null || !message.startsWith(PROJECTION_BLOCKED_PREFIX)) return null;
  try {
    const parsed: unknown = JSON.parse(message.slice(PROJECTION_BLOCKED_PREFIX.length));
    return typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { status?: unknown }).status === "blocked"
      ? (parsed as ProjectionBlocked)
      : null;
  } catch {
    return null;
  }
}
