/**
 * Issue #131: the optimization evaluation core. One evaluation path.
 *
 * The exports of `evaluate.ts` are listed by name so that its internal
 * helper (`evaluateWithMeasures`, which holds the measures of a withheld
 * evaluation for the feasibility rules) is not part of the public surface.
 */
export {
  classifyBasis,
  differenceOf,
  evaluateAction,
  measuresOf,
  orderEvaluations,
  ORDERING_BY_APPROXIMATE_ESTATE,
  PRIORITY_MEASURES,
  type BasisBlocker,
  type CandidateAction,
  type Evaluation,
  type EvaluationBasis,
  type EvaluationMeasures,
  type MeasureDifference,
  type OrderedEvaluations,
  type PriorityMeasure,
  type ShownEvaluation,
  type WithheldEvaluation,
  type YearValue,
} from "./evaluate";
export * from "./debt";
