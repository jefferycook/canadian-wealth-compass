/**
 * Server functions for saved plans.
 *
 * The projection engine runs here, on the server: the client sends the answers
 * it has collected and receives numbers back. The tax rules and the engine
 * never ship to the browser.
 */

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database, Json, TablesUpdate } from "@/integrations/supabase/types";
import type { SupabaseClient } from "@supabase/supabase-js";

import { newPlanDraft } from "./planning/defaults";
import type { PlanDraft } from "./planning/draft";
import type { GoalProgress, NetWorthView, Recommendation, StrategyRow } from "./planning/analysis";
import type { PlanOutput } from "./planning/summary";
import type { AdviceGatePayload } from "./planning/advice-gate";
import type {
  ScenarioMetrics,
  ScenarioPatch,
  ScenarioRun,
  ScenarioSet,
  StrategyComparison,
  PromotionPreflight,
} from "./planning/scenario";
import type { Opportunity } from "./planning/opportunities";
import type { ProfileViewData } from "./planning/profile/serverView";
import type { AnswerInput } from "./guided/journey";
import type { GuidedLoad, GuidedOutlook, GuidedSnapshot } from "./guided/store";

import type {
  CashflowView,
  LeverSettings,
  LeverSimulation,
  PlanScore,
  SavingAdvice,
} from "./planning/levers";

export interface PlanAnalysis {
  output: PlanOutput;
  netWorth: NetWorthView;
  strategies: StrategyRow[];
  goal: GoalProgress;
  recommendations: Recommendation[];
  score: PlanScore;
  cashflow: CashflowView;
  advice: SavingAdvice;
}

export interface PlanRow {
  id: string;
  name: string;
  draft: PlanDraft;
  is_complete: boolean;
  updated_at: string;
}

export const listPlans = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("plans")
      .select("id, name, is_complete, updated_at")
      .order("updated_at", { ascending: false });
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const createPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { name?: string }) => input ?? {})
  .handler(async ({ data, context }) => {
    const { data: row, error } = await context.supabase
      .from("plans")
      .insert({
        user_id: context.userId,
        name: data.name?.trim() || "My plan",
        draft: newPlanDraft() as unknown as Json,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return row;
  });

export const getPlan = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string }) => input)
  .handler(async ({ data, context }) => {
    const { data: row, error } = await context.supabase
      .from("plans")
      .select("id, name, draft, is_complete, updated_at")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Plan not found");
    return row as unknown as PlanRow;
  });

export const savePlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: { id: string; name?: string; draft: PlanDraft; isComplete?: boolean }) => input,
  )
  .handler(async ({ data, context }) => {
    const patch: TablesUpdate<"plans"> = { draft: data.draft as unknown as Json };
    if (data.name !== undefined) patch.name = data.name;
    if (data.isComplete !== undefined) patch.is_complete = data.isComplete;
    const { error } = await context.supabase.from("plans").update(patch).eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export const deletePlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string }) => input)
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("plans").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/* ------------------------------------------------------------------ */
/* The one gate in front of every figure (issue #141, item 8)          */
/* ------------------------------------------------------------------ */

/**
 * Every server function below that computes a figure from a draft calls this
 * first, whether the draft came from the browser or from storage. A draft
 * with no stored profile passes, exactly as before. A draft that carries a
 * profile passes only when the gated view of #130 (`buildProfileView`) of
 * that same draft is `ready`. The guard holds no rule of its own: a refused
 * draft gets the view's blocked state (reason and blocking issues) and no
 * figure, as a `ProjectionBlockedError` (guided/gate.ts).
 */
async function requireProjectable(draft: PlanDraft): Promise<void> {
  if (draft == null || draft.profile === undefined) return;
  const [{ buildProfileView }, { blockedFromView, ProjectionBlockedError }] = await Promise.all([
    import("./planning/profile/serverView"),
    import("./guided/gate"),
  ]);
  const blocked = blockedFromView(buildProfileView(draft));
  if (blocked) throw new ProjectionBlockedError(blocked);
}

/** Run the projection for a draft and return only the numbers the UI shows. */
export const runProjection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { draft: PlanDraft }) => input)
  .handler(async ({ data }): Promise<PlanOutput> => {
    await requireProjectable(data.draft);
    const [{ normalizeDraft }, { runPlan }, { summarize }] = await Promise.all([
      import("./planning/draft"),
      import("./planning/engine"),
      import("./planning/summary"),
    ]);
    return summarize(runPlan(normalizeDraft(data.draft)));
  });

/**
 * Everything the analysis tabs show: net worth, strategy comparison,
 * recommendations and goal progress. Computed server-side in one pass so the
 * engine and the tax rules never reach the browser.
 */
export const analyzePlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { draft: PlanDraft }) => input)
  .handler(async ({ data }): Promise<PlanAnalysis> => {
    await requireProjectable(data.draft);
    const [{ normalizeDraft }, { runPlan }, { summarize }, analysis, levers] = await Promise.all([
      import("./planning/draft"),
      import("./planning/engine"),
      import("./planning/summary"),
      import("./planning/analysis"),
      import("./planning/levers"),
    ]);
    const inputs = normalizeDraft(data.draft);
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
  });

/**
 * Re-run the plan with the client's "what if" sliders applied, and report the
 * change each lever makes on its own as well as all of them together.
 */
export const simulatePlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { draft: PlanDraft; levers: LeverSettings }) => input)
  .handler(async ({ data }): Promise<LeverSimulation> => {
    await requireProjectable(data.draft);
    const [{ normalizeDraft }, levers] = await Promise.all([
      import("./planning/draft"),
      import("./planning/levers"),
    ]);
    return levers.simulateLevers(normalizeDraft(data.draft), data.levers);
  });

/**
 * Issue #130. Read-only: the capability label, outlook and per-year rows for a
 * draft, plus the issues from mapping its household profile. Runs the engine
 * here on the server; writes nothing.
 */
export const profileViewFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { draft: PlanDraft }) => input)
  .handler(async ({ data }): Promise<ProfileViewData> => {
    const { buildProfileView } = await import("./planning/profile/serverView");
    return buildProfileView(data.draft);
  });

/* ------------------------------------------------------------------ */
/* Scenario execution — one path for Strategies, Recommendations, What If */
/* ------------------------------------------------------------------ */

/** Run one scenario patch against a baseline draft and return the real output. */
export const runScenarioFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { draft: PlanDraft; patch: ScenarioPatch }) => input)
  .handler(async ({ data }): Promise<ScenarioRun> => {
    await requireProjectable(data.draft);
    const { runScenario } = await import("./planning/scenario");
    return runScenario(data.draft, data.patch ?? {});
  });

/** Every supported withdrawal order, each re-simulated. */
export const compareStrategiesFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { draft: PlanDraft }) => input)
  .handler(async ({ data }): Promise<StrategyComparison> => {
    await requireProjectable(data.draft);
    const { runStrategyComparison } = await import("./planning/scenario");
    return runStrategyComparison(data.draft);
  });

/** Baseline, each change isolated, and one combined run of all of them. */
export const simulateScenario = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { draft: PlanDraft; patch: ScenarioPatch }) => input)
  .handler(async ({ data }): Promise<ScenarioSet> => {
    await requireProjectable(data.draft);
    const { runScenarioSet } = await import("./planning/scenario");
    return runScenarioSet(data.draft, data.patch ?? {});
  });

/** The changes a client can test. Proposals only — impacts come from re-runs. */
export const planOpportunities = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { draft: PlanDraft }) => input)
  .handler(async ({ data }): Promise<Opportunity[]> => {
    await requireProjectable(data.draft);
    const { buildOpportunities } = await import("./planning/opportunities");
    return buildOpportunities(data.draft);
  });

/* ------------------------------------------------------------------ */
/* Saved scenarios (UX Batch 2)                                        */
/* ------------------------------------------------------------------ */

export interface SavedScenario {
  id: string;
  name: string;
  schemaVersion: number;
  /** Null when the stored patch could not be read safely. */
  patch: ScenarioPatch | null;
  /** Why the scenario could not be read, when patch is null. */
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScenarioComparison {
  baseline: ScenarioMetrics;
  baselineAdviceGate: AdviceGatePayload;
  scenarios: {
    id: string;
    name: string;
    metrics: ScenarioMetrics;
    adviceGate: AdviceGatePayload;
  }[];
  comparisonAdviceGate: AdviceGatePayload;
  /** Scenarios that could not be read back safely. */
  skipped: { id: string; name: string; error: string }[];
}

type ScenarioRowShape = {
  id: string;
  name: string;
  overrides: unknown;
  schema_version: number;
  created_at: string;
  updated_at: string;
};

async function toSaved(row: ScenarioRowShape): Promise<SavedScenario> {
  const { parseStoredScenario } = await import("./planning/scenario-persist");
  const parsed = parseStoredScenario(row.overrides, row.schema_version);
  return {
    id: row.id,
    name: row.name,
    schemaVersion: row.schema_version,
    patch: parsed.ok ? parsed.patch : null,
    error: parsed.ok ? null : parsed.reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SCENARIO_COLUMNS = "id, name, overrides, schema_version, created_at, updated_at";

/**
 * Every scenario operation is scoped to a plan the caller owns. RLS already
 * limits rows to the caller; this additionally proves the parent-plan
 * relationship instead of trusting the client's plan id.
 */
async function requireOwnedPlan(
  supabase: SupabaseClient<Database>,
  planId: string,
): Promise<{ draft: PlanDraft }> {
  const { data, error } = await supabase
    .from("plans")
    .select("id, draft")
    .eq("id", planId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Plan not found");
  return { draft: data.draft as unknown as PlanDraft };
}

/** Load one scenario, refusing anything that does not belong to this plan. */
async function requireScenarioOfPlan(
  supabase: SupabaseClient<Database>,
  planId: string,
  scenarioId: string,
): Promise<ScenarioRowShape & { plan_id: string }> {
  const { data, error } = await supabase
    .from("plan_scenarios")
    .select(`${SCENARIO_COLUMNS}, plan_id`)
    .eq("id", scenarioId)
    .eq("plan_id", planId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Scenario not found for this plan");
  return data as unknown as ScenarioRowShape & { plan_id: string };
}

export const listScenarios = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { planId: string }) => input)
  .handler(async ({ data, context }): Promise<SavedScenario[]> => {
    await requireOwnedPlan(context.supabase, data.planId);
    const { data: rows, error } = await context.supabase
      .from("plan_scenarios")
      .select(SCENARIO_COLUMNS)
      .eq("plan_id", data.planId)
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return Promise.all(((rows ?? []) as ScenarioRowShape[]).map(toSaved));
  });

export const createScenario = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { planId: string; name: string; patch: ScenarioPatch }) => input)
  .handler(async ({ data, context }): Promise<SavedScenario> => {
    const { serializeScenarioPatch, SCENARIO_SCHEMA_VERSION } =
      await import("./planning/scenario-persist");
    await requireOwnedPlan(context.supabase, data.planId);
    const { data: row, error } = await context.supabase
      .from("plan_scenarios")
      .insert({
        plan_id: data.planId,
        user_id: context.userId,
        name: data.name.trim() || "Untitled scenario",
        overrides: serializeScenarioPatch(data.patch ?? {}) as unknown as Json,
        schema_version: SCENARIO_SCHEMA_VERSION,
      })
      .select(SCENARIO_COLUMNS)
      .single();
    if (error) throw new Error(error.message);
    return toSaved(row as ScenarioRowShape);
  });

/** Rename and/or overwrite a scenario's patch. The plan itself is untouched. */
export const updateScenario = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: { planId: string; id: string; name?: string; patch?: ScenarioPatch }) => input,
  )
  .handler(async ({ data, context }): Promise<SavedScenario> => {
    const { serializeScenarioPatch, SCENARIO_SCHEMA_VERSION } =
      await import("./planning/scenario-persist");
    await requireOwnedPlan(context.supabase, data.planId);
    await requireScenarioOfPlan(context.supabase, data.planId, data.id);
    const patch: Record<string, unknown> = {};
    if (data.name !== undefined) patch["name"] = data.name.trim() || "Untitled scenario";
    if (data.patch !== undefined) {
      patch["overrides"] = serializeScenarioPatch(data.patch);
      patch["schema_version"] = SCENARIO_SCHEMA_VERSION;
    }
    const { data: row, error } = await context.supabase
      .from("plan_scenarios")
      .update(patch as TablesUpdate<"plan_scenarios">)
      .eq("id", data.id)
      .eq("plan_id", data.planId)
      .select(SCENARIO_COLUMNS)
      .single();
    if (error) throw new Error(error.message);
    return toSaved(row as ScenarioRowShape);
  });

export const deleteScenario = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { planId: string; id: string }) => input)
  .handler(async ({ data, context }) => {
    await requireOwnedPlan(context.supabase, data.planId);
    const { error } = await context.supabase
      .from("plan_scenarios")
      .delete()
      .eq("id", data.id)
      .eq("plan_id", data.planId);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export const duplicateScenario = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { planId: string; id: string; name?: string }) => input)
  .handler(async ({ data, context }): Promise<SavedScenario> => {
    await requireOwnedPlan(context.supabase, data.planId);
    const src = await requireScenarioOfPlan(context.supabase, data.planId, data.id);
    const { data: row, error: insErr } = await context.supabase
      .from("plan_scenarios")
      .insert({
        plan_id: data.planId,
        user_id: context.userId,
        name: data.name?.trim() || `${src.name} (copy)`,
        overrides: src.overrides as unknown as Json,
        schema_version: src.schema_version,
      })
      .select(SCENARIO_COLUMNS)
      .single();
    if (insErr) throw new Error(insErr.message);
    return toSaved(row as ScenarioRowShape);
  });

/**
 * Compare saved scenarios against the baseline. Every number here comes from a
 * fresh engine run of `baseline draft + stored patch`; no result is stored.
 * Scenarios belonging to another plan are never included.
 */
export const compareScenarios = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { planId: string; scenarioIds: string[] }) => input)
  .handler(async ({ data, context }): Promise<ScenarioComparison> => {
    const { draft } = await requireOwnedPlan(context.supabase, data.planId);
    await requireProjectable(draft);

    const { data: rows, error } = await context.supabase
      .from("plan_scenarios")
      .select(SCENARIO_COLUMNS)
      .eq("plan_id", data.planId)
      .in(
        "id",
        data.scenarioIds.length ? data.scenarioIds : ["00000000-0000-0000-0000-000000000000"],
      );
    if (error) throw new Error(error.message);

    const { adviceGateForComparison, runScenario } = await import("./planning/scenario");
    const saved = await Promise.all(((rows ?? []) as ScenarioRowShape[]).map(toSaved));

    const scenarios: ScenarioComparison["scenarios"] = [];
    const skipped: ScenarioComparison["skipped"] = [];
    for (const s of saved) {
      if (!s.patch) {
        skipped.push({ id: s.id, name: s.name, error: s.error ?? "Unreadable scenario" });
        continue;
      }
      const run = runScenario(draft, s.patch);
      scenarios.push({
        id: s.id,
        name: s.name,
        metrics: run.metrics,
        adviceGate: run.adviceGate,
      });
    }
    const baseline = runScenario(draft, {});
    return {
      baseline: baseline.metrics,
      baselineAdviceGate: baseline.adviceGate,
      scenarios,
      comparisonAdviceGate: adviceGateForComparison(
        baseline.adviceGate,
        scenarios.map((scenario) => scenario.adviceGate),
      ),
      skipped,
    };
  });

/**
 * What promoting a scenario would do to the baseline, computed without
 * writing anything. The client shows this before the confirmation action.
 */
export const previewScenarioPromotion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { planId: string; scenarioId: string }) => input)
  .handler(async ({ data, context }): Promise<PromotionPreflight> => {
    const [{ promotionPreflight }, { parseStoredScenario }] = await Promise.all([
      import("./planning/scenario"),
      import("./planning/scenario-persist"),
    ]);
    const { draft } = await requireOwnedPlan(context.supabase, data.planId);
    await requireProjectable(draft);
    const row = await requireScenarioOfPlan(context.supabase, data.planId, data.scenarioId);
    const parsed = parseStoredScenario(row.overrides, row.schema_version);
    if (!parsed.ok) throw new Error(parsed.reason);
    return promotionPreflight(draft, parsed.patch);
  });

/**
 * The one and only way a saved scenario changes the baseline plan. The client
 * asks for it explicitly and confirms it; nothing else writes the draft. The
 * scenario must belong to the plan being changed.
 */
export const promoteScenarioToBaseline = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { planId: string; scenarioId: string; confirm: true }) => input)
  .handler(async ({ data, context }) => {
    if (data.confirm !== true) throw new Error("This change must be confirmed.");
    const [{ patchToDraft }, { parseStoredScenario }] = await Promise.all([
      import("./planning/scenario"),
      import("./planning/scenario-persist"),
    ]);

    const { draft } = await requireOwnedPlan(context.supabase, data.planId);
    // Issue #141: promotion rewrites the plan's engine fields, and a stored
    // profile would no longer describe the plan. Refused for such a plan.
    if (draft != null && draft.profile !== undefined) {
      const { ProfilePlanPromotionRefusedError } = await import("./guided/gate");
      throw new ProfilePlanPromotionRefusedError();
    }
    const row = await requireScenarioOfPlan(context.supabase, data.planId, data.scenarioId);

    const parsed = parseStoredScenario(row.overrides, row.schema_version);
    if (!parsed.ok) throw new Error(parsed.reason);

    const promoted = patchToDraft(draft, parsed.patch);
    const { error: upErr } = await context.supabase
      .from("plans")
      .update({ draft: promoted.draft as unknown as Json })
      .eq("id", data.planId);
    if (upErr) throw new Error(upErr.message);
    return { ok: true as const, unsupported: promoted.unsupported };
  });

/* ------------------------------------------------------------------ */
/* Guided Mode: load, save one answer, outlook (issue #141)            */
/* ------------------------------------------------------------------ */

/**
 * Ids for the people of a plan's profile before it is first stored: the same
 * on every request for that plan (the profile conversion adds "person_").
 * A partner added later gets a random id and is stored with the answer.
 */
function idOptions(planId: string) {
  let n = 0;
  return {
    initialIds: () => `${planId}_${++n}`,
    newPersonId: () => `person_${crypto.randomUUID()}`,
  };
}

/**
 * The journey for a saved plan: its profile, the answers kept beside it,
 * where each stage stands, where the consumer lands and the named gaps.
 * Writes nothing and returns no figure.
 */
export const loadGuidedJourney = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { planId: string }) => input)
  .handler(async ({ data, context }): Promise<GuidedLoad> => {
    const { loadJourney } = await import("./guided/store");
    const { draft } = await requireOwnedPlan(context.supabase, data.planId);
    return loadJourney(draft, { asOf: new Date(), ...idOptions(data.planId) });
  });

export type SaveGuidedAnswerResult =
  | { status: "saved"; snapshot: GuidedSnapshot }
  | { status: "invalid"; errors: string[] }
  | { status: "refused"; reason: string };

/**
 * Save one answer. The profile is stored inside the plan's draft through
 * `attachProfile`, the one writer of #130; nothing else writes it. Returns
 * no figure.
 */
export const saveGuidedAnswer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: { planId: string; questionId: string; personId: string | null; answer: AnswerInput }) =>
      input,
  )
  .handler(async ({ data, context }): Promise<SaveGuidedAnswerResult> => {
    const { saveAnswerToDraft } = await import("./guided/store");
    const { draft } = await requireOwnedPlan(context.supabase, data.planId);
    const r = saveAnswerToDraft(draft, data.questionId, data.personId ?? null, data.answer, {
      asOf: new Date(),
      ...idOptions(data.planId),
    });
    if (r.status !== "saved") return r;
    const { error } = await context.supabase
      .from("plans")
      .update({ draft: r.draft as unknown as Json })
      .eq("id", data.planId);
    if (error) throw new Error(error.message);
    return { status: "saved", snapshot: r.snapshot };
  });

/**
 * The outlook for a saved plan, from the gated view of #130 and nowhere
 * else. Blocked: the reason and the blocking issues as named gaps, no figure
 * and no capability label. Ready: the outlook and its capability label, for
 * Ontario; another province gets a named "not yet available" state.
 */
export const guidedOutlookFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { planId: string }) => input)
  .handler(async ({ data, context }): Promise<GuidedOutlook> => {
    const [{ buildProfileView }, { guidedOutlookFromView }] = await Promise.all([
      import("./planning/profile/serverView"),
      import("./guided/store"),
    ]);
    const { draft } = await requireOwnedPlan(context.supabase, data.planId);
    return guidedOutlookFromView(buildProfileView(draft), draft);
  });
