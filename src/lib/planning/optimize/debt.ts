/**
 * Issue #131: debt allocations and the debt-free timeline.
 *
 * For a stated monthly amount, every feasible way of applying it across the
 * household's debts is generated and evaluated as a full projection through
 * the one evaluation core (`evaluateAction`), together with saving the same
 * amount in a non-registered account. No hurdle rate decides the answer; the
 * household's own priorities order the results, or nothing does.
 *
 * Guaranteed and uncertain effects are reported separately: the contractual
 * interest avoided at the stated rate (labelled rate-dependent for a variable
 * or unknown rate, with a second run at a higher rate), and the investment
 * alternative under the plan's return and a lower-return run.
 */

import { normalizeDraft, type PlanDraft } from "../draft";
import { runPlan } from "../engine";
import { cashflowView } from "../levers";
import type { PlanPriorities } from "../profile/types";
import { spousalRights } from "../projection";
import { extraSavingTargets, runScenario, type ExtraDebtPaymentPatch } from "../scenario";
import type { LiabilityInput, PersonKey } from "../types";
import {
  evaluateAction,
  evaluateWithMeasures,
  orderEvaluations,
  type CandidateAction,
  type Evaluation,
  type OrderedEvaluations,
  type ShownEvaluation,
  type WithheldEvaluation,
} from "./evaluate";

/* ------------------------------------------------------------------ */
/* Stated sensitivity shifts: defined once, here                        */
/* ------------------------------------------------------------------ */

/**
 * Rate rise applied to every variable-rate (or unknown-rate) debt for the
 * second run, in percentage points. Two points is the add-on in OSFI
 * Guideline B-20's minimum qualifying rate for uninsured mortgages (the
 * greater of the contract rate plus 2% and a floor rate): a published
 * stress margin for Canadian borrowing costs. It is a sensitivity, not a
 * forecast and not a ceiling.
 */
export const VARIABLE_RATE_SHIFT_PP = 2;

/**
 * Return reduction for the lower-return run, in percentage points, applied
 * to both the equity and fixed-income assumptions. Accepted by the owner on
 * 2026-12-09 as an internal alpha scenario assumption. It is not a forecast,
 * not a statistically derived range and not a worst case.
 */
export const LOWER_RETURN_SHIFT_PP = 2;

/** The sizes of the two sensitivity runs, in percentage points. */
export interface SensitivityShifts {
  variableRateShiftPp: number;
  lowerReturnShiftPp: number;
}

/**
 * The one definition of the default shifts. Nothing else in the code states
 * a size: a caller either takes these or passes its own through
 * `DebtAllocationOptions.sensitivity`, and the report states the sizes used.
 */
export const DEFAULT_SENSITIVITY: Readonly<SensitivityShifts> = {
  variableRateShiftPp: VARIABLE_RATE_SHIFT_PP,
  lowerReturnShiftPp: LOWER_RETURN_SHIFT_PP,
};

/** The shifts a run uses: a stated positive size, otherwise the default. */
export function sensitivityShifts(stated?: Partial<SensitivityShifts> | null): SensitivityShifts {
  const size = (v: number | undefined, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;
  return {
    variableRateShiftPp: size(stated?.variableRateShiftPp, DEFAULT_SENSITIVITY.variableRateShiftPp),
    lowerReturnShiftPp: size(stated?.lowerReturnShiftPp, DEFAULT_SENSITIVITY.lowerReturnShiftPp),
  };
}

/** What the higher-rate run is, in words shown with it. */
export function rateStressNote(shiftPp: number): string {
  return (
    `The second run adds ${shiftPp} percentage points to every variable or unknown rate. ` +
    "It is a scenario assumption for comparison, not a forecast and not a limit on how " +
    "far rates can move."
  );
}

/** What the lower-return run is, in words shown with it. */
export function investmentNote(shiftPp: number): string {
  return (
    "Investment returns are uncertain. The saving alternative is shown under the plan's " +
    `return assumption and again with both return assumptions ${shiftPp} percentage points ` +
    "lower. The lower-return run is a scenario assumption for comparison: it is not a " +
    "forecast, not a statistically derived range and not a worst case. Neither run is a " +
    "certain gain."
  );
}

/* ------------------------------------------------------------------ */
/* The debt schedule the projection runs                               */
/* ------------------------------------------------------------------ */

export interface DebtScheduleOptions {
  /** Projection years (rows). */
  years: number;
  inflation: number;
  /** Extra annual payment, today's dollars. */
  extraAnnual?: number;
  /** Years (from the start) in which the payer works and the extra applies. */
  extraYears?: number;
  /** Nominal annual cap on the extra payment. */
  annualCap?: number | null;
  /** Rate to use instead of the stated one. */
  rate?: number;
}

export interface DebtSchedule {
  /** Total interest accrued over the schedule. */
  interest: number;
  /** Year-end balance per year. */
  balances: number[];
  /** Year offset in which the balance reaches zero, or null. */
  payoffOffset: number | null;
}

/**
 * The projection's own convention (projection.ts step 8): interest accrues
 * annually on the opening balance, then the scheduled payment, then any extra
 * payment, each capped at the balance.
 */
export function debtSchedule(li: LiabilityInput, o: DebtScheduleOptions): DebtSchedule {
  const rate = o.rate ?? li.rate;
  let bal = li.bal;
  let interest = 0;
  let payoffOffset: number | null = null;
  const balances: number[] = [];
  for (let off = 0; off < o.years; off++) {
    if (bal <= 0.01) {
      bal = 0;
      balances.push(0);
      continue;
    }
    interest += bal * rate;
    bal *= 1 + rate;
    bal -= Math.min(li.pay, bal);
    if ((o.extraAnnual ?? 0) > 0 && off < (o.extraYears ?? 0) && bal > 0) {
      let extra = o.extraAnnual! * Math.pow(1 + o.inflation, off);
      if (o.annualCap != null) extra = Math.min(extra, Math.max(0, o.annualCap));
      bal -= Math.min(extra, bal);
    }
    if (bal <= 0.01 && payoffOffset == null) payoffOffset = off;
    balances.push(bal);
  }
  return { interest, balances, payoffOffset };
}

/* ------------------------------------------------------------------ */
/* Debt-free timeline                                                  */
/* ------------------------------------------------------------------ */

/**
 * `already_repaid`: the debt has no balance today, so nothing ends and no
 * payment is freed. `not_within_plan`: the scheduled payment does not repay
 * it by the end of the plan.
 */
export type DebtFreeStatus = "already_repaid" | "ends_within_plan" | "not_within_plan";

export interface DebtFreeEntry {
  liabilityIndex: number;
  name: string;
  status: DebtFreeStatus;
  /** Calendar year the debt is repaid; null unless it ends within the plan. */
  endsYear: number | null;
  /** Person A's age in that year. */
  endsAtAge: number | null;
  /**
   * Scheduled annual payment no longer due from the following year on; 0
   * unless the debt ends within the plan.
   */
  annualPaymentFreed: number;
}

function horizon(draft: PlanDraft) {
  const inputs = normalizeDraft(draft);
  const curAgeA = inputs.people[0]!.curAge;
  return { inputs, curAgeA, years: Math.max(0, inputs.endAge - curAgeA + 1) };
}

/** For each debt, the year it ends and the annual payment freed from then on. */
export function debtFreeTimeline(
  draft: PlanDraft,
  startYear: number = new Date().getFullYear(),
): DebtFreeEntry[] {
  const { inputs, curAgeA, years } = horizon(draft);
  return inputs.liabilities.map((li, liabilityIndex): DebtFreeEntry => {
    const nothing = { endsYear: null, endsAtAge: null, annualPaymentFreed: 0 };
    // The projection makes no payment on a debt with no balance, so an
    // already-repaid debt frees nothing.
    if (li.bal <= 0.01) {
      return { liabilityIndex, name: li.name, status: "already_repaid", ...nothing };
    }
    const off = debtSchedule(li, { years, inflation: inputs.inflation }).payoffOffset;
    if (off == null) {
      return { liabilityIndex, name: li.name, status: "not_within_plan", ...nothing };
    }
    return {
      liabilityIndex,
      name: li.name,
      status: "ends_within_plan",
      endsYear: startYear + off,
      endsAtAge: curAgeA + off,
      annualPaymentFreed: li.pay,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Allocations                                                         */
/* ------------------------------------------------------------------ */

export interface DebtAllocationOptions {
  /** The amount to allocate, per month, today's dollars. */
  monthly: number;
  /** Whose working years bound the commitment, and whose account receives saving. */
  payer?: PersonKey;
  /**
   * Accessible balance (TFSA plus non-registered) the household keeps in
   * reserve. An allocation that takes it below this where the baseline does
   * not is not feasible. Null when not stated.
   */
  reserve?: number | null;
  priorities?: PlanPriorities | null;
  /**
   * Sizes of the two sensitivity runs. Absent, the central defaults
   * (`DEFAULT_SENSITIVITY`). A size that is not a positive number is treated
   * as not stated.
   */
  sensitivity?: Partial<SensitivityShifts> | null;
}

export type ExcludedDebtCode = "PREPAYMENT_TERMS_UNKNOWN" | "NO_PENALTY_FREE_PREPAYMENT";

export interface ExcludedDebt {
  liabilityIndex: number;
  name: string;
  code: ExcludedDebtCode;
  detail: string;
}

export interface AllocationSplit {
  liabilityIndex: number;
  name: string;
  /** Extra per month on this debt, including any top-up to the minimum. */
  monthly: number;
  /** Of which a top-up to the contractual minimum, per year. */
  minimumTopUpAnnual: number;
}

export interface InterestAvoided {
  liabilityIndex: number;
  name: string;
  /** Contractual interest avoided at the stated rate over the plan. */
  atStatedRate: number;
  /** `rate-dependent` for a variable or unknown rate. */
  certainty: "contractual" | "rate-dependent";
  /**
   * Present when rate-dependent and the higher-rate comparison is shown: the
   * same figure at the shifted rate. Absent when that comparison is withheld.
   */
  atShiftedRate?: { rate: number; shiftPp: number; interestAvoided: number };
}

/** What was asked about: the split itself. Inputs, not calculated effects. */
interface AllocationHead {
  id: string;
  label: string;
  debts: AllocationSplit[];
  /** Per month saved in a non-registered account. */
  savingMonthly: number;
}

export interface ShownAllocation extends AllocationHead {
  interestAvoided: InterestAvoided[];
  evaluation: ShownEvaluation;
  /** Present when the allocation pays down a variable- or unknown-rate debt. */
  rateStress?: { shiftPp: number; note: string; evaluation: Evaluation };
  /** Present when part of the amount is invested. Never a certain gain. */
  investment?: {
    certainty: "uncertain";
    note: string;
    lowerReturn: { shiftPp: number; evaluation: Evaluation };
  };
}

/**
 * A withheld allocation carries the split that was asked about and the
 * blocking components with their reasons. It carries no calculated effect of
 * any kind: no interest avoided, no sensitivity run, no measure.
 */
export interface WithheldAllocation extends AllocationHead {
  evaluation: WithheldEvaluation;
}

export type AllocationResult = ShownAllocation | WithheldAllocation;

export interface RejectedAllocation {
  /** `all` when the whole request is refused and nothing is enumerated. */
  id: string;
  label: string;
  code:
    | "REMAINDER_UNPLACED"
    | "RESERVE_DRAWN_DOWN"
    | "MINIMUMS_EXCEED_AMOUNT"
    | "NO_AMOUNT_STATED"
    | "PAYER_NOT_WORKING"
    | "TOO_MANY_PREPAYABLE_DEBTS";
  detail: string;
}

export interface DebtAllocationReport {
  monthly: number;
  annual: number;
  /** The corrected first-year surplus the amount is measured against. */
  surplus: { firstYear: number | null; status: "within" | "exceeds" | "unknown" };
  /** The sizes of the sensitivity runs used in this report, and what they are. */
  sensitivity: SensitivityShifts & { rateNote: string; returnNote: string };
  savingAlternative: "available" | "unavailable";
  /** Debts on which an extra payment is not presented as feasible. */
  excluded: ExcludedDebt[];
  rejected: RejectedAllocation[];
  allocations: AllocationResult[];
  ordering: OrderedEvaluations;
}

const cents = (n: number) => Math.round(n * 100) / 100;

function money(n: number): string {
  return `$${Math.round(n).toLocaleString("en-CA")}`;
}

interface Candidate {
  /** Extra per year (top-up plus prepayment) by liability index. */
  extra: Map<number, number>;
  saving: number;
}

function candidateKey(c: Candidate): string {
  const parts = [...c.extra.entries()]
    .filter(([, v]) => v > 0.005)
    .sort(([a], [b]) => a - b)
    .map(([i, v]) => `${i}:${cents(v)}`);
  return `${parts.join(",")}|s:${cents(c.saving)}`;
}

/** Every ordered selection of distinct items, including the empty one. */
function orderedSelections(items: number[]): number[][] {
  const out: number[][] = [[]];
  const walk = (prefix: number[], rest: number[]) => {
    for (const [k, x] of rest.entries()) {
      const next = [...prefix, x];
      out.push(next);
      walk(next, [...rest.slice(0, k), ...rest.slice(k + 1)]);
    }
  };
  walk([], items);
  return out;
}

/**
 * The contractual interest one extra payment avoids on one debt, on the
 * projection's convention. For a variable or unknown rate the figure is
 * labelled rate-dependent, and the same figure at the shifted rate is added
 * only when the higher-rate comparison is itself shown (`stressShown`): a
 * figure that belongs to a withheld comparison is never computed.
 */
export function interestAvoidedOn(
  li: LiabilityInput,
  liabilityIndex: number,
  o: {
    years: number;
    inflation: number;
    extraAnnual: number;
    extraYears: number;
    annualCap: number | null;
    shiftPp: number;
    stressShown: boolean;
  },
): InterestAvoided {
  const rateDependent = li.rateType !== "fixed";
  const avoided = (rate: number) =>
    debtSchedule(li, { years: o.years, inflation: o.inflation, rate }).interest -
    debtSchedule(li, {
      years: o.years,
      inflation: o.inflation,
      rate,
      extraAnnual: o.extraAnnual,
      extraYears: o.extraYears,
      annualCap: o.annualCap,
    }).interest;
  const out: InterestAvoided = {
    liabilityIndex,
    name: li.name,
    atStatedRate: cents(avoided(li.rate)),
    certainty: rateDependent ? "rate-dependent" : "contractual",
  };
  if (rateDependent && o.stressShown) {
    const rate = li.rate + o.shiftPp / 100;
    out.atShiftedRate = { rate, shiftPp: o.shiftPp, interestAvoided: cents(avoided(rate)) };
  }
  return out;
}

/**
 * The most prepayable debts whose orderings are enumerated. Beyond this the
 * whole request is refused (`TOO_MANY_PREPAYABLE_DEBTS`); a partial list is
 * never shown.
 */
export const MAX_PREPAYABLE_DEBTS = 5;

export function debtAllocations(
  draft: PlanDraft,
  options: DebtAllocationOptions,
): DebtAllocationReport {
  const payer: PersonKey = options.payer ?? "A";
  const monthly = Number.isFinite(options.monthly) ? Math.max(0, options.monthly) : 0;
  const annual = monthly * 12;
  const { inputs, years } = horizon(draft);
  const liabs = inputs.liabilities;

  // The corrected first-year surplus (issue #131 step 1).
  const firstYear = cashflowView(inputs, runPlan(inputs)).surplus;
  const surplus = {
    firstYear,
    status:
      firstYear == null
        ? ("unknown" as const)
        : annual <= firstYear
          ? ("within" as const)
          : ("exceeds" as const),
  };

  const savingAvailable = extraSavingTargets(draft).includes(payer);

  // The payer's working years, by the projection's own rule: it runs a second
  // person, and honours a death age, only for a couple (projection.ts). The
  // interest avoided below must describe the payments the projection makes.
  const { couple } = spousalRights(inputs);
  const modelled = inputs.people.slice(0, couple ? 2 : 1);
  const payerPerson = modelled.find((p) => p.id === payer) ?? modelled[0]!;
  const stop = Math.min(
    payerPerson.retAge > 0 ? payerPerson.retAge : 999,
    couple && payerPerson.deathAge > 0 ? payerPerson.deathAge : 999,
  );
  const extraYears = Math.max(0, stop - payerPerson.curAge);

  // Contractual minimums the scheduled payment does not meet.
  const gap = liabs.map((li) =>
    li.bal > 0.01 && li.minPayment != null ? Math.max(0, li.minPayment - li.pay) : 0,
  );
  const totalGap = gap.reduce((s, g) => s + g, 0);

  const excluded: ExcludedDebt[] = [];
  const eligible: number[] = [];
  const capacity = new Map<number, number>();
  for (const [i, li] of liabs.entries()) {
    if (li.bal <= 0.01) continue;
    if (li.prepaymentAllowance == null) {
      excluded.push({
        liabilityIndex: i,
        name: li.name,
        code: "PREPAYMENT_TERMS_UNKNOWN",
        detail:
          "The penalty-free prepayment allowance is not known, so an extra payment on this " +
          "debt is not confirmed and is not presented as feasible.",
      });
      continue;
    }
    if (!(li.prepaymentAllowance > 0)) {
      excluded.push({
        liabilityIndex: i,
        name: li.name,
        code: "NO_PENALTY_FREE_PREPAYMENT",
        detail: "The contract allows no penalty-free prepayment.",
      });
      continue;
    }
    const afterFirstYear = Math.max(0, li.bal * (1 + li.rate) - li.pay - gap[i]!);
    capacity.set(i, Math.min(li.prepaymentAllowance, afterFirstYear));
    eligible.push(i);
  }

  const rejected: RejectedAllocation[] = [];
  const candidates: Candidate[] = [];
  // A request that cannot be answered is refused whole, with its reason, and
  // nothing is enumerated: no partial list and no allocation without effect.
  const refuseAll = (code: RejectedAllocation["code"], detail: string) =>
    rejected.push({ id: "all", label: "Every allocation", code, detail });
  if (!(annual > 0)) {
    refuseAll(
      "NO_AMOUNT_STATED",
      "No monthly amount above zero was stated, so there is nothing to allocate.",
    );
  } else if (extraYears <= 0) {
    refuseAll(
      "PAYER_NOT_WORKING",
      "Extra payments and extra saving are modelled only while the payer is working. " +
        "The payer has no working years in this plan, so no allocation would change it.",
    );
  } else if (eligible.length > MAX_PREPAYABLE_DEBTS) {
    refuseAll(
      "TOO_MANY_PREPAYABLE_DEBTS",
      `More than ${MAX_PREPAYABLE_DEBTS} debts can take a prepayment. Allocations across ` +
        "that many debts are not enumerated, and a partial list is not shown.",
    );
  } else if (totalGap > annual + 0.005) {
    refuseAll(
      "MINIMUMS_EXCEED_AMOUNT",
      "The contractual minimum payments exceed the scheduled payments by more than the " +
        "amount to allocate, so no allocation meets every minimum.",
    );
  } else {
    const seen = new Set<string>();
    for (const order of orderedSelections(eligible)) {
      let rest = annual - totalGap;
      const extra = new Map<number, number>();
      for (const [i, g] of gap.entries()) if (g > 0) extra.set(i, g);
      let used = true;
      for (const i of order) {
        const put = Math.min(rest, capacity.get(i)!);
        // A debt that would receive nothing makes this ordering a duplicate.
        if (!(put > 0.005)) {
          used = false;
          break;
        }
        extra.set(i, (extra.get(i) ?? 0) + put);
        rest -= put;
      }
      if (!used) continue;
      const c: Candidate = { extra, saving: Math.max(0, rest) };
      const key = candidateKey(c);
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push(c);
    }
  }

  const describe = (c: Candidate) => {
    const parts = [...c.extra.entries()]
      .filter(([, v]) => v > 0.005)
      .map(([i, v]) => `${money(v / 12)}/mo extra on ${liabs[i]!.name}`);
    if (c.saving > 0.005) parts.push(`${money(c.saving / 12)}/mo saved (non-registered)`);
    return parts.join(", ") || "No change";
  };

  const toAction = (c: Candidate, id: string): CandidateAction => {
    const extraDebtPayments: ExtraDebtPaymentPatch[] = [...c.extra.entries()]
      .filter(([, v]) => v > 0.005)
      .map(([i, v]) => ({
        liabilityIndex: i,
        monthly: v / 12,
        owner: payer,
        annualCap: (liabs[i]!.prepaymentAllowance ?? 0) + gap[i]!,
      }));
    return {
      id,
      label: describe(c),
      patch: {
        ...(extraDebtPayments.length ? { extraDebtPayments } : {}),
        ...(c.saving > 0.005 ? { extraMonthlySaving: c.saving / 12, savingOwner: payer } : {}),
      },
    };
  };

  const shifts = sensitivityShifts(options.sensitivity);
  const rateDependent = (li: LiabilityInput) => li.rateType !== "fixed";
  const shiftedRate = (li: LiabilityInput) => li.rate + shifts.variableRateShiftPp / 100;
  const stressedDraft: PlanDraft = {
    ...draft,
    liabilities: draft.liabilities.map((li) =>
      rateDependent(li) ? { ...li, rate: shiftedRate(li) } : li,
    ),
  };
  const lowerReturnDraft: PlanDraft = {
    ...draft,
    eqRet: draft.eqRet - shifts.lowerReturnShiftPp / 100,
    fiRet: draft.fiRet - shifts.lowerReturnShiftPp / 100,
  };

  const baseRun = runScenario(draft, {});
  let stressedBase: ReturnType<typeof runScenario> | undefined;
  let lowerBase: ReturnType<typeof runScenario> | undefined;

  const allocations: AllocationResult[] = [];
  for (const [n, c] of candidates.entries()) {
    const id = `alloc_${n}`;
    const action = toAction(c, id);
    if (c.saving > 0.005 && !savingAvailable) {
      rejected.push({
        id,
        label: action.label,
        code: "REMAINDER_UNPLACED",
        detail:
          "Part of the amount cannot be applied to a debt and the payer has no " +
          "non-registered account to receive it.",
      });
      continue;
    }
    const { evaluation, measures } = evaluateWithMeasures(draft, action, baseRun);

    // Feasibility comes first and does not depend on the basis: withholding a
    // comparison does not waive the stated reserve. The balances are read
    // here only to apply the rule; a withheld result still carries none.
    if (options.reserve != null) {
      const reserve = options.reserve;
      const base = measures.baseline.accessibleByYear;
      const drawn = measures.alternative.accessibleByYear.some(
        (y, k) => y.value < reserve && (base[k]?.value ?? 0) >= reserve,
      );
      if (drawn) {
        rejected.push({
          id,
          label: action.label,
          code: "RESERVE_DRAWN_DOWN",
          detail: "This allocation takes the accessible balance below the stated reserve.",
        });
        continue;
      }
    }

    const debts: AllocationSplit[] = [...c.extra.entries()]
      .filter(([, v]) => v > 0.005)
      .map(([i, v]) => ({
        liabilityIndex: i,
        name: liabs[i]!.name,
        monthly: cents(v / 12),
        minimumTopUpAnnual: cents(gap[i]!),
      }));
    const head = { id, label: action.label, debts, savingMonthly: cents(c.saving / 12) };

    // Withheld: the split and the blocking components, and nothing calculated.
    // The interest avoided is a pre-tax figure, which is exactly what an
    // unmodelled deduction makes misleading, so it is not computed at all.
    if (evaluation.basis === "withheld") {
      allocations.push({ ...head, evaluation });
      continue;
    }

    // The higher-rate comparison is run first: a figure that belongs to it is
    // shown only when that comparison itself is shown.
    let rateStress: ShownAllocation["rateStress"];
    if (debts.some((d) => rateDependent(liabs[d.liabilityIndex]!))) {
      stressedBase ??= runScenario(stressedDraft, {});
      rateStress = {
        shiftPp: shifts.variableRateShiftPp,
        note: rateStressNote(shifts.variableRateShiftPp),
        evaluation: evaluateAction(stressedDraft, action, stressedBase),
      };
    }
    const stressShown = rateStress != null && rateStress.evaluation.basis !== "withheld";

    const interestAvoided: InterestAvoided[] = debts.map((d) =>
      interestAvoidedOn(liabs[d.liabilityIndex]!, d.liabilityIndex, {
        years,
        inflation: inputs.inflation,
        extraAnnual: c.extra.get(d.liabilityIndex)!,
        extraYears,
        annualCap: (liabs[d.liabilityIndex]!.prepaymentAllowance ?? 0) + gap[d.liabilityIndex]!,
        shiftPp: shifts.variableRateShiftPp,
        stressShown,
      }),
    );

    const result: ShownAllocation = { ...head, interestAvoided, evaluation };
    if (rateStress) result.rateStress = rateStress;
    if (c.saving > 0.005) {
      lowerBase ??= runScenario(lowerReturnDraft, {});
      result.investment = {
        certainty: "uncertain",
        note: investmentNote(shifts.lowerReturnShiftPp),
        lowerReturn: {
          shiftPp: shifts.lowerReturnShiftPp,
          evaluation: evaluateAction(lowerReturnDraft, action, lowerBase),
        },
      };
    }
    allocations.push(result);
  }

  return {
    monthly,
    annual,
    surplus,
    sensitivity: {
      ...shifts,
      rateNote: rateStressNote(shifts.variableRateShiftPp),
      returnNote: investmentNote(shifts.lowerReturnShiftPp),
    },
    savingAlternative: savingAvailable ? "available" : "unavailable",
    excluded,
    rejected,
    allocations,
    ordering: orderEvaluations(
      allocations.map((a) => a.evaluation),
      options.priorities,
    ),
  };
}
