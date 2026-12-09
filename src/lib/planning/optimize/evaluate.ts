/**
 * Issue #131: the optimization evaluation core.
 *
 * One evaluation path. A `CandidateAction` is a named, serializable change
 * expressed as a `ScenarioPatch`; `evaluateAction` runs the baseline and the
 * alternative through `runScenario` (the only place a scenario is run) and
 * reports both side by side. Later tasks add actions; they do not copy this.
 *
 * Nothing here defines a statutory number or a hurdle rate. The basis of a
 * result comes from the component status registry, through the advice gate
 * each run already carries (`adviceBlockers` of the run's engaged components);
 * there is no second gate, and nothing is engaged here.
 */

import type { PlanPriorities, PlanPriority } from "../profile/types";
import type { PlanDraft } from "../draft";
import { runScenario, type ScenarioPatch, type ScenarioRun } from "../scenario";
import {
  COMPONENT_STATUS_REGISTRY,
  type ComponentId,
  type ValidityReason,
  type WithdrawalStrategy,
} from "../types";

/* ------------------------------------------------------------------ */
/* Actions and measures                                                */
/* ------------------------------------------------------------------ */

/** A named, serializable change, expressed through the scenario layer. */
export interface CandidateAction {
  /** Stable identifier, unique within one evaluation set. */
  id: string;
  label: string;
  patch: ScenarioPatch;
}

export interface YearValue {
  age: number;
  year: number;
  value: number;
}

/** Every measure reported for one projection. Dollar figures are rounded. */
export interface EvaluationMeasures {
  /** First retirement in the household on person A's timeline; null when none is stated. */
  retirementAge: number | null;
  /**
   * True when every year from that retirement age onward is funded; null
   * when no retirement age is stated.
   */
  retirementAgeMet: boolean | null;
  /** True when no year of the plan has a funding shortfall. */
  spendingFunded: boolean;
  shortfallYears: number;
  /** Person A's age in each shortfall year. */
  shortfallAges: number[];
  /** TFSA plus non-registered balances at each year end. */
  accessibleByYear: YearValue[];
  /** Total debt outstanding at each year end. */
  debtByYear: YearValue[];
  lifetimeTax: number;
  /** APPROXIMATE: flat after-tax haircuts on registered balances (engine.afterTaxEstate). */
  afterTaxEstate: number;
  /**
   * The withdrawal order this projection ran. Each run selects its own under
   * the plan's setting, so with Auto the two runs can differ.
   */
  withdrawalOrder: WithdrawalStrategy;
}

/** Alternative minus baseline. */
export interface MeasureDifference {
  retirementAgeMetChanged: boolean;
  /**
   * True when the two projections ran different withdrawal orders. The other
   * differences then include the effect of that switch, not the action alone.
   */
  withdrawalOrderChanged: boolean;
  shortfallYears: number;
  accessibleByYear: YearValue[];
  debtByYear: YearValue[];
  lifetimeTax: number;
  afterTaxEstate: number;
}

export type EvaluationBasis = "verified" | "illustrative" | "withheld";

/** A component that kept an evaluation from being `verified`. */
export interface BasisBlocker {
  component: ComponentId;
  /** Which projection engaged it. */
  engagedBy: ("baseline" | "alternative")[];
  canReverseComparison: boolean;
  reason: ValidityReason;
}

interface EvaluationHead {
  actionId: string;
  label: string;
  action: CandidateAction;
}

export interface ShownEvaluation extends EvaluationHead {
  basis: "verified" | "illustrative";
  /** Empty when `verified`. */
  blockers: BasisBlocker[];
  baseline: EvaluationMeasures;
  alternative: EvaluationMeasures;
  difference: MeasureDifference;
}

/**
 * Withheld is a result with nothing in it to show: the blocking components
 * and their reasons, and no measure, difference or ordering position.
 */
export interface WithheldEvaluation extends EvaluationHead {
  basis: "withheld";
  blockers: BasisBlocker[];
}

export type Evaluation = ShownEvaluation | WithheldEvaluation;

/* ------------------------------------------------------------------ */
/* Basis                                                               */
/* ------------------------------------------------------------------ */

interface RegistryView {
  canReverseComparison?: boolean;
  reason?: ValidityReason;
}

function registryView(component: ComponentId): RegistryView {
  return (COMPONENT_STATUS_REGISTRY as Record<string, RegistryView>)[component] ?? {};
}

/**
 * The basis rule. Inputs are the advice blockers (engaged, non-VERIFIED
 * components) of the two projections. A component engages where its
 * calculation happens, in `projection()`; an extra payment on a debt that may
 * be deductible, for example, engages `debt.interestDeductibility` in the
 * alternative run.
 *
 *   any blocker marked `canReverseComparison` -> withheld
 *   otherwise any blocker                      -> illustrative
 *   otherwise                                  -> verified
 */
export function classifyBasis(sources: {
  baseline: readonly ComponentId[];
  alternative: readonly ComponentId[];
}): { basis: EvaluationBasis; blockers: BasisBlocker[] } {
  const byComponent = new Map<ComponentId, BasisBlocker>();
  for (const key of ["baseline", "alternative"] as const) {
    for (const component of sources[key]) {
      const existing = byComponent.get(component);
      if (existing) {
        if (!existing.engagedBy.includes(key)) existing.engagedBy.push(key);
        continue;
      }
      const view = registryView(component);
      if (!view.reason) {
        // The tracker refuses a non-VERIFIED status without a reason, so this
        // cannot happen for a registered component. Fail closed regardless.
        throw new Error(`Blocking component has no registered reason: ${component}`);
      }
      byComponent.set(component, {
        component,
        engagedBy: [key],
        canReverseComparison: view.canReverseComparison === true,
        reason: view.reason,
      });
    }
  }
  const blockers = [...byComponent.values()];
  const basis: EvaluationBasis = blockers.some((b) => b.canReverseComparison)
    ? "withheld"
    : blockers.length > 0
      ? "illustrative"
      : "verified";
  return { basis, blockers };
}

/* ------------------------------------------------------------------ */
/* Evaluating                                                          */
/* ------------------------------------------------------------------ */

export function measuresOf(run: ScenarioRun): EvaluationMeasures {
  const years = run.output.years;
  const retirementAge = run.metrics.retirementAge;
  const shortfallAges = years.filter((y) => y.fundingShortfall).map((y) => y.age);
  return {
    retirementAge,
    retirementAgeMet:
      retirementAge == null ? null : !shortfallAges.some((age) => age >= retirementAge),
    spendingFunded: shortfallAges.length === 0,
    shortfallYears: run.metrics.shortfallYears,
    shortfallAges,
    accessibleByYear: run.output.chart.map((c) => ({
      age: c.age,
      year: c.year,
      value: c.tfsa + c.nonreg,
    })),
    debtByYear: years.map((y) => ({ age: y.age, year: y.year, value: y.liabTotal })),
    lifetimeTax: run.metrics.lifetimeTax,
    afterTaxEstate: run.metrics.afterTaxEstate,
    withdrawalOrder: run.metrics.strategy,
  };
}

function diffSeries(alt: YearValue[], base: YearValue[]): YearValue[] {
  return alt.map((a, i) => ({ age: a.age, year: a.year, value: a.value - (base[i]?.value ?? 0) }));
}

export function differenceOf(
  baseline: EvaluationMeasures,
  alternative: EvaluationMeasures,
): MeasureDifference {
  return {
    retirementAgeMetChanged: baseline.retirementAgeMet !== alternative.retirementAgeMet,
    withdrawalOrderChanged: baseline.withdrawalOrder !== alternative.withdrawalOrder,
    shortfallYears: alternative.shortfallYears - baseline.shortfallYears,
    accessibleByYear: diffSeries(alternative.accessibleByYear, baseline.accessibleByYear),
    debtByYear: diffSeries(alternative.debtByYear, baseline.debtByYear),
    lifetimeTax: alternative.lifetimeTax - baseline.lifetimeTax,
    afterTaxEstate: alternative.afterTaxEstate - baseline.afterTaxEstate,
  };
}

/**
 * INTERNAL to `optimize/`; not exported from the directory's index. The
 * evaluation together with the measures of both runs, which exist even when
 * the evaluation is withheld. A feasibility rule (the stated reserve) has to
 * read the balances whatever the basis; nothing else may, and these measures
 * must never be returned to a caller for a withheld evaluation.
 */
export function evaluateWithMeasures(
  draft: PlanDraft,
  action: CandidateAction,
  baselineRun?: ScenarioRun,
): {
  evaluation: Evaluation;
  measures: { baseline: EvaluationMeasures; alternative: EvaluationMeasures };
} {
  const base = baselineRun ?? runScenario(draft, {});
  const alt = runScenario(draft, action.patch);
  const { basis, blockers } = classifyBasis({
    baseline: base.adviceGate.adviceBlockers,
    alternative: alt.adviceGate.adviceBlockers,
  });
  const head = { actionId: action.id, label: action.label, action };
  const measures = { baseline: measuresOf(base), alternative: measuresOf(alt) };
  if (basis === "withheld") return { evaluation: { ...head, basis, blockers }, measures };
  return {
    evaluation: {
      ...head,
      basis,
      blockers,
      baseline: measures.baseline,
      alternative: measures.alternative,
      difference: differenceOf(measures.baseline, measures.alternative),
    },
    measures,
  };
}

/**
 * One baseline projection and one alternative projection, side by side.
 * `baselineRun` lets a caller that evaluates several actions against the same
 * draft reuse one baseline run; it must be `runScenario(draft, {})`.
 */
export function evaluateAction(
  draft: PlanDraft,
  action: CandidateAction,
  baselineRun?: ScenarioRun,
): Evaluation {
  return evaluateWithMeasures(draft, action, baselineRun).evaluation;
}

/* ------------------------------------------------------------------ */
/* Ordering by the household's own priorities                          */
/* ------------------------------------------------------------------ */

export const ORDERING_BY_APPROXIMATE_ESTATE: ValidityReason = {
  code: "ORDERING_BY_APPROXIMATE_ESTATE",
  detail:
    "This ordering uses the after-tax estate, which applies approximate flat tax " +
    "haircuts to registered balances, so the ordering is illustrative.",
};

/** The measure one stated priority reads. Larger `key` is better. */
export interface PriorityMeasure {
  /** What is compared, in words a screen can show beside an ordering. */
  measure: string;
  /** True when the measure is an APPROXIMATE figure, so an ordering that uses it is illustrative. */
  approximate: boolean;
  key: (m: EvaluationMeasures) => number;
}

const upToRetirement = (m: EvaluationMeasures, series: YearValue[]) =>
  m.retirementAge == null ? series : series.filter((y) => y.age <= m.retirementAge!);

/**
 * The whole priority-to-measure mapping, in one table. Ordering reads nothing
 * else. It is a methodology choice (specification section 9.8.6) and changes
 * only by changing this table and that section together.
 *
 * Ties fall through to the next stated priority. Results equal on every
 * stated priority share a position (`ranks`); the order in which they are
 * listed is the order supplied and carries no preference.
 */
export const PRIORITY_MEASURES: Readonly<Record<PlanPriority, PriorityMeasure>> = {
  retirement_age: {
    measure:
      "The stated retirement age is met: every year from the first retirement in the " +
      "household is funded.",
    approximate: false,
    key: (m) => (m.retirementAgeMet ? 1 : 0),
  },
  lifestyle: {
    measure: "Fewer years in which the spending target is not funded.",
    approximate: false,
    key: (m) => -m.shortfallYears,
  },
  financial_security: {
    // The sum of year-end debt, so repaying sooner counts even when every
    // debt is gone by retirement.
    measure:
      "Less debt carried: a lower sum of year-end debt up to the first retirement " +
      "(over the whole plan when no retirement age is stated).",
    approximate: false,
    key: (m) => -upToRetirement(m, m.debtByYear).reduce((s, y) => s + y.value, 0),
  },
  liquidity: {
    measure:
      "A higher lowest accessible balance (TFSA plus non-registered) up to the first " +
      "retirement.",
    approximate: false,
    key: (m) => {
      const series = upToRetirement(m, m.accessibleByYear);
      return series.length ? Math.min(...series.map((y) => y.value)) : 0;
    },
  },
  legacy: {
    measure: "A higher after-tax estate at the end of the plan.",
    approximate: true,
    key: (m) => m.afterTaxEstate,
  },
};

function priorityKey(priority: PlanPriority, m: EvaluationMeasures): number {
  return PRIORITY_MEASURES[priority].key(m);
}

export type OrderedEvaluations =
  | {
      ordered: false;
      reason: "NO_STATED_PRIORITIES";
      /** In the order supplied. Carries no ranking. */
      results: Evaluation[];
    }
  | {
      ordered: true;
      priorities: PlanPriorities;
      /** What each stated priority compared, in the order applied. */
      comparedBy: { priority: PlanPriority; measure: string }[];
      /** `illustrative` when any ordered result is, or when a stated priority reads an approximate measure. */
      basis: "verified" | "illustrative";
      reasons: ValidityReason[];
      /** Shown results, best first under the stated priorities. */
      order: ShownEvaluation[];
      /**
       * The position of each entry of `order`, from 1. Results that are equal
       * on every stated priority share a position (1, 2, 2, 4): the stated
       * priorities do not separate them, and nothing else is used to.
       */
      ranks: number[];
      /** Withheld results: no position in the ordering. */
      withheld: WithheldEvaluation[];
    };

export function orderEvaluations(
  results: readonly Evaluation[],
  priorities: PlanPriorities | null | undefined,
): OrderedEvaluations {
  if (!priorities || priorities.length === 0) {
    return { ordered: false, reason: "NO_STATED_PRIORITIES", results: [...results] };
  }
  const shown = results.filter((r): r is ShownEvaluation => r.basis !== "withheld");
  const withheld = results.filter((r): r is WithheldEvaluation => r.basis === "withheld");
  const byPriorities = (a: ShownEvaluation, b: ShownEvaluation) => {
    for (const p of priorities) {
      const d = priorityKey(p, b.alternative) - priorityKey(p, a.alternative);
      if (d !== 0) return d;
    }
    return 0;
  };
  const order = shown
    .map((r, i) => ({ r, i }))
    .sort((a, b) => byPriorities(a.r, b.r) || a.i - b.i)
    .map(({ r }) => r);
  const ranks: number[] = [];
  for (const [k, r] of order.entries()) {
    ranks.push(k > 0 && byPriorities(order[k - 1]!, r) === 0 ? ranks[k - 1]! : k + 1);
  }

  const reasons: ValidityReason[] = [];
  const seen = new Set<string>();
  const add = (reason: ValidityReason) => {
    if (seen.has(reason.code)) return;
    seen.add(reason.code);
    reasons.push(reason);
  };
  for (const r of order) for (const b of r.blockers) add(b.reason);
  if (priorities.some((p) => PRIORITY_MEASURES[p].approximate)) add(ORDERING_BY_APPROXIMATE_ESTATE);

  return {
    ordered: true,
    priorities: [...priorities],
    comparedBy: priorities.map((priority) => ({
      priority,
      measure: PRIORITY_MEASURES[priority].measure,
    })),
    basis: reasons.length > 0 ? "illustrative" : "verified",
    reasons,
    order,
    ranks,
    withheld,
  };
}
