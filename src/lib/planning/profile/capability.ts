/**
 * capabilityFor — one result label from the engine's component statuses
 * (issue #130). The wording shown to a person is the interface's concern.
 *
 * Source: `ProjectionResult.componentStatuses` (VALID-2 registry entries,
 * types.ts `COMPONENT_STATUS_REGISTRY`). Only ENGAGED components count, as in
 * `validityFromComponents` and `adviceBlockers`.
 *
 * - `unavailable`: no engine result (no statuses supplied).
 * - `unsupported`: an engaged component is UNSUPPORTED.
 * - `approximate`: an engaged component is APPROXIMATE (none UNSUPPORTED).
 * - `verified`: every engaged component is VERIFIED.
 *
 * A result with any engaged component that is not VERIFIED is never `verified`.
 */

import type { ComponentStatusEntry } from "../types";

export type Capability = "verified" | "approximate" | "unsupported" | "unavailable";

export function capabilityFor(
  componentStatuses: readonly ComponentStatusEntry[] | null | undefined,
): Capability {
  if (!componentStatuses || componentStatuses.length === 0) return "unavailable";
  const engaged = componentStatuses.filter((e) => e.engaged);
  if (engaged.some((e) => e.status === "UNSUPPORTED")) return "unsupported";
  if (engaged.some((e) => e.status !== "VERIFIED")) return "approximate";
  return "verified";
}
