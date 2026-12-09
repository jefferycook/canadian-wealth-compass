/**
 * Test support for issue #141: the scripted answers of one synthetic Ontario
 * employee, in journey order. Synthetic data only; no real person.
 */
import type { ProfileAccount } from "../../planning/profile/types";
import type { AnswerInput, QuestionId } from "../journey";

export const known = <T>(value: T) => ({ status: "known" as const, value });
export const unknownFact = { status: "unknown" as const };
export const value = (v: unknown): AnswerInput => ({ kind: "value", value: v });
export const NONE: AnswerInput = { kind: "none" };
export const DONT_KNOW: AnswerInput = { kind: "dont_know" };

export function account(
  id: string,
  type: "RRSP" | "TFSA",
  ownerId: string,
  balance: number,
): ProfileAccount {
  return {
    id,
    type,
    name: type,
    ownership: { kind: "individual", ownerId },
    balance: known(balance),
    costBase: null,
    pensionJurisdiction: null,
    contributions: null,
    scheduledWithdrawals: null,
    model: {
      equityPercent: 60,
      returnMix: { int: 1, div: 0, cg: 0 },
      conversionAge: null,
      unlockPercent: 0,
      engineJurisdictionPlaceholder: null,
      engineCostBasePlaceholder: null,
    },
  };
}

export function employeeJob(pid: string, kind = "employee") {
  return {
    id: "job_1",
    earnerId: pid,
    kind,
    employerName: "Example Employer",
    grossPay: { amount: known(90000), frequency: "annual" },
    start: known("2012-09-01"),
    expectedEnd: unknownFact,
    pensionable: known(true),
    insurable: known(true),
  };
}

/** The answers, in journey order, for the person with id `pid`. */
export function ontarioEmployee(pid: string): [QuestionId, string | null, AnswerInput][] {
  return [
    ["household.relationship", null, value("single")],
    ["person.name", pid, value({ firstName: "Avery", lastName: "Synthetic" })],
    ["person.dateOfBirth", pid, value("1981-04-15")],
    ["household.province", null, value("ON")],
    ["household.home", null, NONE],
    ["household.priorities", null, value(["retirement_age", "financial_security"])],
    ["person.retirement", pid, value({ status: "planned", age: 65 })],
    ["person.employment", pid, value([employeeJob(pid)])],
    ["household.otherIncome", null, NONE],
    ["household.windfalls", null, NONE],
    [
      "household.accounts",
      null,
      value([account("acc_rrsp", "RRSP", pid, 120000), account("acc_tfsa", "TFSA", pid, 40000)]),
    ],
    ["person.rrspRoom", pid, value({ amount: 20000, asOf: "2026-05-01" })],
    ["person.tfsaRoom", pid, DONT_KNOW],
    ["person.workplacePlans", pid, NONE],
    ["household.debts", null, NONE],
    ["household.currentSpending", null, value({ amount: 4500, frequency: "monthly" })],
    ["household.retirementSpending", null, value({ amount: 4000, frequency: "monthly" })],
    ["household.plannedExpenses", null, NONE],
    ["person.cppEntitlement", pid, { kind: "estimate", basis: { level: "average" } }],
    ["person.cppStartAge", pid, value(65)],
    ["person.oasEntitlement", pid, { kind: "estimate", basis: { residenceYears: 40 } }],
    ["person.oasStartAge", pid, value(65)],
    ["person.survivorScenario", pid, NONE],
  ];
}
