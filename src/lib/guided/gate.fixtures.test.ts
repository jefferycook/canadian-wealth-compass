/**
 * Issue #141, AC9: for each of the twelve fixture plans, which carry no
 * profile, every function behind the guard returns exactly what it returned
 * before: the result of the same planning calls it made before the guard
 * existed, compared as the JSON the server sends. Synthetic data only.
 *
 * Kept apart from gate.test.ts because it runs every strategy comparison
 * twice per plan; as its own file it runs beside the rest of the suite.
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

import * as analysis from "../planning/analysis";
import { draftFromInputs, normalizeDraft, type PlanDraft } from "../planning/draft";
import { runPlan } from "../planning/engine";
import * as fixtures from "../planning/fixtures";
import * as levers from "../planning/levers";
import { buildOpportunities } from "../planning/opportunities";
import * as frozen from "../planning/phase0-freeze.fixtures";
import {
  adviceGateForComparison,
  promotionPreflight,
  runScenario,
  runScenarioSet,
  runStrategyComparison,
  type ScenarioPatch,
} from "../planning/scenario";
import { summarize } from "../planning/summary";
import type { PlanInputs } from "../planning/types";
import { FakeDb, serverFunctions, useDb } from "./testing/server-harness";

const fns = await serverFunctions();

vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date(2026, 11, 9));

let db: FakeDb;
beforeEach(() => {
  db = new FakeDb();
  useDb(db);
});

/* ------------------------------------------------------------------ */
/* AC9: twelve fixture plans, unchanged                                */
/* ------------------------------------------------------------------ */

const FIXTURES: [string, () => PlanInputs][] = [
  ["regressionFixturePlan", fixtures.regressionFixturePlan],
  ["coupleGoldenFixturePlan", fixtures.coupleGoldenFixturePlan],
  ["accumulationGoldenFixturePlan", fixtures.accumulationGoldenFixturePlan],
  ["lockedInGoldenFixturePlan", fixtures.lockedInGoldenFixturePlan],
  ["survivorGoldenFixturePlan", fixtures.survivorGoldenFixturePlan],
  ["frozenRegressionPlan", frozen.frozenRegressionPlan],
  ["frozenCouplePlan", frozen.frozenCouplePlan],
  ["frozenAccumulationPlan", frozen.frozenAccumulationPlan],
  ["frozenLockedInPlan", frozen.frozenLockedInPlan],
  ["frozenSurvivorPlan", frozen.frozenSurvivorPlan],
  ["frozenRetentionLossPlan", frozen.frozenRetentionLossPlan],
  ["frozenGoalDivergencePlan", frozen.frozenGoalDivergencePlan],
];

/** What `analyzePlan` computed before the guard, call for call. */
function analysisBefore(draft: PlanDraft) {
  const inputs = normalizeDraft(draft);
  const result = runPlan(inputs);
  const strategies = analysis.compareStrategies(inputs, result.chosenStrategy);
  const goal = analysis.goalProgress(inputs, result);
  return {
    output: summarize(result),
    netWorth: analysis.netWorthView(result),
    strategies,
    goal,
    recommendations: analysis.buildRecommendations(inputs, result, strategies, goal),
    score: levers.scorePlan(inputs),
    cashflow: levers.cashflowView(inputs, result),
    advice: levers.recommendSavingsAccount(inputs, result),
  };
}

/** What `compareScenarios` computed before the guard, for one readable scenario. */
function comparisonBefore(draft: PlanDraft, id: string, name: string, patch: ScenarioPatch) {
  const run = runScenario(draft, patch);
  const baseline = runScenario(draft, {});
  const scenarios = [{ id, name, metrics: run.metrics, adviceGate: run.adviceGate }];
  return {
    baseline: baseline.metrics,
    baselineAdviceGate: baseline.adviceGate,
    scenarios,
    comparisonAdviceGate: adviceGateForComparison(baseline.adviceGate, [run.adviceGate]),
    skipped: [],
  };
}

/** JSON as the server would send it. */
const wire = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown;

describe("AC9: plans with no profile get exactly what they got before", () => {
  const patch: ScenarioPatch = { retireDeferYears: 1 };
  const leverSettings = { ...levers.NO_LEVERS, retireDeferYears: 1 };

  it.each(FIXTURES)(
    "%s",
    async (_name, make) => {
      const draft = draftFromInputs(make());
      expect(draft.profile).toBeUndefined();

      expect(wire(await fns.runProjection({ data: { draft } }))).toEqual(
        wire(summarize(runPlan(normalizeDraft(draft)))),
      );
      expect(wire(await fns.analyzePlan({ data: { draft } }))).toEqual(wire(analysisBefore(draft)));
      expect(wire(await fns.simulatePlan({ data: { draft, levers: leverSettings } }))).toEqual(
        wire(levers.simulateLevers(normalizeDraft(draft), leverSettings)),
      );
      expect(wire(await fns.runScenarioFn({ data: { draft, patch } }))).toEqual(
        wire(runScenario(draft, patch)),
      );
      expect(wire(await fns.compareStrategiesFn({ data: { draft } }))).toEqual(
        wire(runStrategyComparison(draft)),
      );
      expect(wire(await fns.simulateScenario({ data: { draft, patch } }))).toEqual(
        wire(runScenarioSet(draft, patch)),
      );
      expect(wire(await fns.planOpportunities({ data: { draft } }))).toEqual(
        wire(buildOpportunities(draft)),
      );

      // The two that load the plan from storage.
      const plan = db.put("plans", { user_id: "user_synthetic", name: "Fixture", draft });
      const planId = plan["id"] as string;
      const scenario = (await fns.createScenario({
        data: { planId, name: "Later", patch },
      })) as { id: string; name: string; patch: ScenarioPatch };
      const stored = (await fns.getPlan({ data: { id: planId } })) as { draft: PlanDraft };
      expect(
        wire(await fns.compareScenarios({ data: { planId, scenarioIds: [scenario.id] } })),
      ).toEqual(wire(comparisonBefore(stored.draft, scenario.id, scenario.name, scenario.patch)));
      expect(
        wire(await fns.previewScenarioPromotion({ data: { planId, scenarioId: scenario.id } })),
      ).toEqual(wire(promotionPreflight(stored.draft, scenario.patch)));

      // Promotion still works for a plan with no profile.
      const promoted = (await fns.promoteScenarioToBaseline({
        data: { planId, scenarioId: scenario.id, confirm: true },
      })) as { ok: true };
      expect(promoted.ok).toBe(true);
    },
    120_000,
  );
});
