/**
 * SERVER ONLY. The existing CPP and OAS estimators (`planning/estimates.ts`)
 * offered to the journey (issue #141, item 5). An estimate is stored with
 * status `estimated`, never `known`. No other value is proposed.
 *
 * It reads the rules layer through the estimators' public functions, so it
 * must not be imported by client code; `store.ts` uses it on the server.
 */

import {
  CPP_LEVEL_LABELS,
  estimateCppAt65,
  estimateOasAt65,
  type CppEarningsLevel,
} from "../planning/estimates";
import type { Estimator } from "./journey";

/** `{ level }` for CPP: one of the estimator's earnings levels. */
export interface CppEstimateBasis {
  level: CppEarningsLevel;
}
/** `{ residenceYears }` for OAS: whole years lived in Canada after 18. */
export interface OasEstimateBasis {
  residenceYears: number;
}

export const estimateWithExistingEstimators: Estimator = (questionId, basis, profile) => {
  const year = profile.planning.taxYear;
  const b = (typeof basis === "object" && basis !== null ? basis : {}) as Record<string, unknown>;
  if (questionId === "person.cppEntitlement") {
    const level = b["level"];
    if (typeof level !== "string" || !(level in CPP_LEVEL_LABELS)) {
      return { ok: false, error: "CPP estimate: choose one of the estimator's earnings levels." };
    }
    return { ok: true, annualAmount: estimateCppAt65(level as CppEarningsLevel, year) };
  }
  if (questionId === "person.oasEntitlement") {
    const years = b["residenceYears"];
    if (typeof years !== "number" || !Number.isInteger(years) || years < 0 || years > 120) {
      return { ok: false, error: "OAS estimate: give whole years lived in Canada after 18." };
    }
    return { ok: true, annualAmount: estimateOasAt65(years, year) };
  }
  return { ok: false, error: `${questionId} has no estimator.` };
};
