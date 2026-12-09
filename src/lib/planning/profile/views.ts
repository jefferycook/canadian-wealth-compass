/**
 * Pure view functions over EXISTING engine output (issue #130). They compute
 * no tax, benefit or projection figure; every field names its source. A
 * column the engine cannot supply is omitted with a reason, never zero-filled.
 *
 * Imports engine TYPES only, so they are safe anywhere; they are fed by the
 * server (see serverView.ts).
 */

import type { PersonKey, PlanResult, ResultValidity, ValidityReason } from "../types";
import type { ScenarioRun } from "../scenario";
import type { AdviceGatePayload } from "../advice-gate";

/* ------------------------------------------------------------------ */
/* Outlook                                                             */
/* ------------------------------------------------------------------ */

export interface OutlookView {
  /** True when no projected year has a funding shortfall. Source: output.summary.shortfallYears. */
  funded: boolean;
  /** Source: output.summary.firstShortfallAge. */
  firstShortfallAge: number | null;
  /** Source: output.summary.noInvestableAssets. */
  noInvestableAssets: boolean;
  /** Annual sustainable after-tax spending. Source: metrics.sustainableSpend. */
  sustainableSpend: number;
  /** Annual retirement spending target. Source: metrics.spendTarget. */
  spendTarget: number;
  /** sustainableSpend − spendTarget (difference of the two engine figures above). */
  sustainableVersusTarget: number;
  /** Source: output.validity / output.validityReasons. */
  validity: ResultValidity;
  validityReasons: ValidityReason[];
  /** Source: output.methodDisclosures, output.roomDisclosures (deduplicated). */
  disclosures: string[];
  /** Source: output.roomValidationErrors. */
  inputErrors: string[];
  /** Source: output.adviceGate. */
  adviceGate: AdviceGatePayload;
}

export function outlookView(run: ScenarioRun): OutlookView {
  const o = run.output;
  return {
    funded: o.summary.shortfallYears === 0,
    firstShortfallAge: o.summary.firstShortfallAge,
    noInvestableAssets: o.summary.noInvestableAssets,
    sustainableSpend: run.metrics.sustainableSpend,
    spendTarget: run.metrics.spendTarget,
    sustainableVersusTarget: run.metrics.sustainableSpend - run.metrics.spendTarget,
    validity: o.validity,
    validityReasons: o.validityReasons,
    disclosures: [...new Set([...o.methodDisclosures, ...o.roomDisclosures])],
    inputErrors: o.roomValidationErrors,
    adviceGate: o.adviceGate,
  };
}

/* ------------------------------------------------------------------ */
/* Projection rows                                                     */
/* ------------------------------------------------------------------ */

export type AccountClass = "registered" | "tfsa" | "nonRegistered";

export interface ProjectionRowView {
  /** Source: row.yr. */
  year: number;
  /** Source: row.ages, by engine slot in people order. */
  ages: { slot: PersonKey; age: number }[];
  /** Source: row.cpp, row.oas, row.pen, row.employ, row.other. */
  income: { cpp: number; oas: number; pension: number; employment: number; other: number };
  /** Source: row.regWithdraw, row.tfsaWithdraw, row.nonregWithdraw. */
  withdrawals: Record<AccountClass, number>;
  /**
   * Source: row.tax, row.oasClaw and row.payrollPremiums, reported as the
   * engine reports them. `payrollPremiums` is the household's employee CPP,
   * CPP2 and EI premiums (issue #129). The engine row carries that field only
   * in a year with employment income; with none, the premiums are zero.
   */
  taxes: { incomeTax: number; oasRecovery: number; payrollPremiums: number };
  /** Source: row.afterTax, which is already net of the payroll premiums. */
  afterTaxIncome: number;
  /** Source: row.spendTarget. */
  spending: number;
  /** After-tax cash above the target swept back into savings. Source: row.surplusSwept. */
  surplus: number;
  /** Source: row.shortfall. */
  shortfall: number;
  /** Closing balances summed by class using acctMeta types. Source: row.balances. */
  balances: Record<AccountClass, number>;
  /** Source: row.netWorth. */
  netWorth: number;
}

export interface OmittedColumn {
  column: string;
  reason: string;
}

export interface ProjectionRowsView {
  rows: ProjectionRowView[];
  omitted: OmittedColumn[];
}

/** Columns the engine does not supply per year. */
export const OMITTED_PROJECTION_COLUMNS: readonly OmittedColumn[] = [
  {
    column: "estate",
    reason:
      "The engine computes an after-tax estate only for the final projection year (engine.afterTaxEstate, an approximation); it supplies no per-year estate. See PlanOutput.summary.afterTaxEstate.",
  },
];

/** Account class of an engine account type, as `summarize` classifies it. */
export function accountClassOf(type: string): AccountClass {
  if (type === "TFSA") return "tfsa";
  if (type === "NONREG") return "nonRegistered";
  return "registered";
}

export function projectionRowsView(P: PlanResult): ProjectionRowsView {
  const classById = new Map(P.acctMeta.map((a) => [a.id, accountClassOf(a.type)]));
  const slots = P.people.map((p) => p.id);
  const rows = P.rows.map((r): ProjectionRowView => {
    const balances: Record<AccountClass, number> = { registered: 0, tfsa: 0, nonRegistered: 0 };
    for (const [id, bal] of Object.entries(r.balances)) {
      // Same classification as summarize(): an id absent from acctMeta counts as registered.
      balances[classById.get(id) ?? "registered"] += bal;
    }
    return {
      year: r.yr,
      ages: r.ages.map((age, i) => ({ slot: slots[i] ?? (i === 0 ? "A" : "B"), age })),
      income: { cpp: r.cpp, oas: r.oas, pension: r.pen, employment: r.employ, other: r.other },
      withdrawals: {
        registered: r.regWithdraw,
        tfsa: r.tfsaWithdraw,
        nonRegistered: r.nonregWithdraw,
      },
      taxes: {
        incomeTax: r.tax,
        oasRecovery: r.oasClaw,
        payrollPremiums: r.payrollPremiums ?? 0,
      },
      afterTaxIncome: r.afterTax,
      spending: r.spendTarget,
      surplus: r.surplusSwept,
      shortfall: r.shortfall,
      balances,
      netWorth: r.netWorth,
    };
  });
  return { rows, omitted: [...OMITTED_PROJECTION_COLUMNS] };
}
