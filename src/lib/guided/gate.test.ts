/**
 * Issue #141, item 8: one gate for every screen.
 *
 * AC8 (structure): every server function exported by `plans.functions.ts` is
 * either behind the guard, the gated view itself, the refused promotion, or
 * on a short written list of functions that return no figure. A function
 * added later that is none of these fails this test.
 * AC9 is in gate.fixtures.test.ts.
 * Synthetic data only.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock(
  "@tanstack/react-start",
  async () => (await import("./testing/server-harness")).reactStartMock,
);
vi.mock(
  "@tanstack/react-start/server-rpc",
  async () => (await import("./testing/server-harness")).serverRpcMock,
);
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import { blockedFromView, projectionBlockOf, ProjectionBlockedError } from "./gate";
import { serverFunctions } from "./testing/server-harness";

const fns = await serverFunctions();

/* ------------------------------------------------------------------ */
/* AC8: structure                                                      */
/* ------------------------------------------------------------------ */

/** The functions item 8 names; each must be behind the guard. */
const BEHIND_THE_GUARD = [
  "runProjection",
  "analyzePlan",
  "simulatePlan",
  "runScenarioFn",
  "compareStrategiesFn",
  "simulateScenario",
  "planOpportunities",
  "compareScenarios",
  "previewScenarioPromotion",
];

/** Functions that return no figure: list, create, load, save, delete, scenario records, the journey. */
const NO_FIGURE = [
  "listPlans",
  "createPlan",
  "getPlan",
  "savePlan",
  "deletePlan",
  "listScenarios",
  "createScenario",
  "updateScenario",
  "deleteScenario",
  "duplicateScenario",
  "loadGuidedJourney",
  "saveGuidedAnswer",
];

/** The gated view of #130 itself, and the outlook that reshapes it. */
const THE_GATED_VIEW = ["profileViewFn", "guidedOutlookFn"];

/** Refuses outright for a plan that carries a profile. */
const REFUSES_FOR_PROFILE = ["promoteScenarioToBaseline"];

function serverFunctionBodies(): Map<string, string> {
  const source = readFileSync(resolve(__dirname, "../plans.functions.ts"), "utf8");
  const starts = [...source.matchAll(/^export const (\w+) = createServerFn\(/gm)];
  const bodies = new Map<string, string>();
  starts.forEach((m, i) => {
    const end = starts[i + 1]?.index ?? source.length;
    bodies.set(m[1]!, source.slice(m.index, end));
  });
  return bodies;
}

describe("AC8: no server function can bypass the gate unnoticed", () => {
  const bodies = serverFunctionBodies();

  it("finds the server functions", () => {
    expect(bodies.size).toBeGreaterThanOrEqual(24);
    expect([...bodies.keys()].sort()).toEqual(Object.keys(fns).sort());
  });

  it("every exported server function is behind the guard, the gated view, refused, or returns no figure", () => {
    const unaccounted: string[] = [];
    for (const [name, body] of bodies) {
      const guarded = body.includes("await requireProjectable(");
      const view = body.includes("buildProfileView(");
      const refused = body.includes("ProfilePlanPromotionRefusedError");
      const listed =
        (guarded && !NO_FIGURE.includes(name)) ||
        (view && THE_GATED_VIEW.includes(name)) ||
        (refused && REFUSES_FOR_PROFILE.includes(name)) ||
        (NO_FIGURE.includes(name) &&
          !/import\("\.\/planning\/(engine|summary|analysis|levers|scenario"|opportunities)/.test(
            body,
          ));
      if (!listed) unaccounted.push(name);
    }
    expect(unaccounted).toEqual([]);
  });

  it("each function item 8 names calls the guard before computing anything", () => {
    for (const name of BEHIND_THE_GUARD) {
      const body = bodies.get(name)!;
      expect(body, name).toContain("await requireProjectable(");
      const guard = body.indexOf("await requireProjectable(");
      for (const compute of [
        "summarize(",
        "runPlan(",
        "simulateLevers(",
        "runScenario(",
        "runStrategyComparison(",
        "runScenarioSet(",
        "buildOpportunities(",
        "promotionPreflight(",
      ]) {
        const at = body.indexOf(compute);
        if (at >= 0) expect(at, `${name}: ${compute}`).toBeGreaterThan(guard);
      }
    }
  });

  it("the guard holds no rule of its own: it is the view's status", () => {
    const source = readFileSync(resolve(__dirname, "../plans.functions.ts"), "utf8");
    const guard = /async function requireProjectable[\s\S]*?\n}\n/.exec(source)![0];
    expect(guard).toContain("draft.profile === undefined) return;");
    expect(guard).toContain("blockedFromView(buildProfileView(draft))");
    expect(guard.match(/if \(/g)).toHaveLength(2);
  });

  it("the blocked state survives as an error and is read back the same", () => {
    const blocked = {
      status: "blocked" as const,
      reason: "MAPPING_BLOCKED" as const,
      blockingIssues: [],
      profileIssues: [],
    };
    expect(projectionBlockOf(new ProjectionBlockedError(blocked))).toEqual(blocked);
    expect(projectionBlockOf(new Error(new ProjectionBlockedError(blocked).message))).toEqual(
      blocked,
    );
    expect(projectionBlockOf(new Error("something else"))).toBeNull();
    expect(projectionBlockOf(new Error("PROJECTION_BLOCKED:{not json"))).toBeNull();
    expect(blockedFromView(blocked)).toBe(blocked);
  });
});
