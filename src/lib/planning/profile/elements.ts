/**
 * Element-by-element disposition of the HouseholdProfile (issue #130).
 *
 * mapped  — reaches an engine input through `profileToDraft`.
 * carried — stored in the profile only; the engine has no use for it today.
 * unmapped — the engine has no model of it; `profileToDraft` reports a
 *            `MappingIssue` naming it whenever it is present.
 *
 * docs/HOUSEHOLD-PROFILE.md lists every key of this table; a test enforces it.
 */

import { ACCOUNT_TYPE_RULES } from "./ownership";
import type { ProfileAccountType } from "./types";

export type Disposition = "mapped" | "carried" | "unmapped";

export interface ElementDisposition {
  disposition: Disposition;
  /** Engine input (PlanDraft path) for mapped elements; the reason otherwise. */
  note: string;
}

const accountTypeElements = Object.fromEntries(
  (Object.keys(ACCOUNT_TYPE_RULES) as ProfileAccountType[]).map((t) => {
    const r = ACCOUNT_TYPE_RULES[t];
    return [
      `accounts.type.${t}`,
      r.engineType
        ? { disposition: "mapped", note: `accounts[].type = ${r.engineType}` }
        : { disposition: "unmapped", note: r.unmappedReason ?? "No engine model." },
    ];
  }),
) as Record<string, ElementDisposition>;

export const PROFILE_ELEMENTS: Record<string, ElementDisposition> = {
  schemaVersion: {
    disposition: "carried",
    note: "Persistence version; parseProfile refuses unknown versions.",
  },
  primaryPersonId: { disposition: "mapped", note: "Selects engine slot A (people[0])." },
  "people[].id": {
    disposition: "mapped",
    note: "Engine slot via engineSlots(); never positional.",
  },
  "people[].firstName": { disposition: "mapped", note: "people[].firstName" },
  "people[].lastName": { disposition: "mapped", note: "people[].lastName" },
  "people[].dateOfBirth": { disposition: "mapped", note: "people[].dob" },
  "people[].ageAtEntry": { disposition: "mapped", note: "people[].curAge (legacy fallback)" },
  "people[].gender": { disposition: "mapped", note: "people[].gender" },
  "people[].retirement": {
    disposition: "mapped",
    note: "people[].retAge (retired or not working = 999)",
  },
  "people[].survivorScenario": {
    disposition: "mapped",
    note: "people[].deathAge (not modelled = 0)",
  },
  "people[].cpp": { disposition: "mapped", note: "people[].cpp {amt (annualized), age}" },
  "people[].oas": { disposition: "mapped", note: "people[].oas {amt (annualized), age}" },
  "people[].room.rrspContributionRoom": { disposition: "mapped", note: "people[].rrspRoom" },
  "people[].room.rrspDeductionLimit": {
    disposition: "mapped",
    note: "people[].rrspDeductionLimitOpen",
  },
  "people[].room.rrspUndeductedContributions": {
    disposition: "mapped",
    note: "people[].rrspUndeductedContributions",
  },
  "people[].room.pensionAdjustment": { disposition: "mapped", note: "people[].pensionAdjustment" },
  "people[].room.tfsa": { disposition: "mapped", note: "people[].tfsaRoom" },
  "people[].room.*.asOf": {
    disposition: "carried",
    note: "The engine treats room as current at the plan start.",
  },
  "people[].room.fhsa": { disposition: "unmapped", note: "The engine has no FHSA model." },
  relationship: { disposition: "mapped", note: "planType" },
  provinceOfResidence: { disposition: "mapped", note: "tax.provinceKey" },
  "spending.retirementTarget": { disposition: "mapped", note: "spendNeed (annualized)" },
  "spending.current": { disposition: "mapped", note: "currentSpend (annualized)" },
  priorities: { disposition: "carried", note: "The engine does not use plan priorities." },
  planning: {
    disposition: "mapped",
    note: "taxYear, endAge, inflation, eqRet, fiRet, survivorPct, strategy, tax overrides",
  },
  "employment.answerByPerson": {
    disposition: "mapped",
    note: "has none = employ 0; not answered = employ missing",
  },
  "employment[].kind.employee": {
    disposition: "mapped",
    note: "people[].employ (sum of annualized gross pay)",
  },
  "employment[].kind.self_employed": {
    disposition: "unmapped",
    note: "Self-employment income has no engine model.",
  },
  "employment[].kind.incorporated_owner": {
    disposition: "unmapped",
    note: "Corporate income has no engine model.",
  },
  "employment[].start": {
    disposition: "carried",
    note: "The engine pays employment until the retirement age.",
  },
  "employment[].expectedEnd": {
    disposition: "carried",
    note: "The engine pays employment until the retirement age.",
  },
  "employment[].pensionable": {
    disposition: "carried",
    note: "Payroll premiums are not modelled by the engine today.",
  },
  "employment[].insurable": {
    disposition: "carried",
    note: "Payroll premiums are not modelled by the engine today.",
  },
  "employment[].employerName": { disposition: "carried", note: "Descriptive." },
  "pensions.answerByPerson": {
    disposition: "mapped",
    note: "has none = pen 0; not answered = pen missing",
  },
  "pensions[].defined_benefit.pension": {
    disposition: "mapped",
    note: "people[].pen.amt (annualized)",
  },
  "pensions[].defined_benefit.atAge": { disposition: "mapped", note: "people[].pen.age" },
  "pensions[].defined_benefit.bridge": {
    disposition: "mapped",
    note: "people[].bridge {amt, end, sourceClass, eligibleAffirmed}",
  },
  "pensions[].defined_benefit.indexation": {
    disposition: "carried",
    note: "The engine applies plan-wide assumptions.",
  },
  "pensions[].defined_benefit.survivorForm": {
    disposition: "carried",
    note: "The engine uses the plan-wide survivor share (planning.survivorPensionShare).",
  },
  "pensions[].defined_benefit.jurisdiction": {
    disposition: "carried",
    note: "No engine rule reads a DB plan's jurisdiction.",
  },
  "pensions[].defined_contribution": {
    disposition: "carried",
    note: "Plan formula carried; the linked account (DC_PENSION) is mapped.",
  },
  "pensions[].group_rrsp": {
    disposition: "carried",
    note: "Plan formula carried; the linked account (GROUP_RRSP) is mapped.",
  },
  "pensions[].dpsp": { disposition: "unmapped", note: "The engine has no DPSP model." },
  "pensions[].matching": {
    disposition: "unmapped",
    note: "Employer matching has no engine model.",
  },
  "accounts.answer": {
    disposition: "mapped",
    note: "Collection answer; not answered is a blocking issue.",
  },
  ...accountTypeElements,
  "accounts[].ownership": { disposition: "mapped", note: "accounts[].owner (A, B or JOINT)" },
  "accounts[].ownership.spousal.contributorId": {
    disposition: "carried",
    note: "Attribution (ITA s.146(8.3)) is not modelled.",
  },
  "accounts[].balance": { disposition: "mapped", note: "accounts[].bal" },
  "accounts[].costBase": { disposition: "mapped", note: "accounts[].acb" },
  "accounts[].pensionJurisdiction": {
    disposition: "mapped",
    note: "accounts[].juris for locked-in and pension types",
  },
  "accounts[].contributions": {
    disposition: "mapped",
    note: "accounts[].contrib (annualized), contribEnd",
  },
  "accounts[].contributions.fromAge": {
    disposition: "unmapped",
    note: "The engine has no contribution start age.",
  },
  "accounts[].scheduledWithdrawals": {
    disposition: "mapped",
    note: "accounts[].wd (annualized), wdStart, wdEnd",
  },
  "accounts[].model": {
    disposition: "mapped",
    note: "accounts[].eq, mix, retOverride, yields, conv, unlock, juris placeholder",
  },
  "debts.answer": {
    disposition: "mapped",
    note: "Collection answer; not answered is a blocking issue.",
  },
  "debts[].balance": { disposition: "mapped", note: "liabilities[].bal" },
  "debts[].rate": { disposition: "mapped", note: "liabilities[].rate" },
  "debts[].payment": { disposition: "mapped", note: "liabilities[].pay (annualized)" },
  "debts[].amortYears": { disposition: "mapped", note: "liabilities[].amortYears" },
  "debts[].ownership": {
    disposition: "carried",
    note: "The engine's liability model has no owner.",
  },
  "realProperty[].value": { disposition: "mapped", note: "hardAssets[].val" },
  "realProperty[].costBase": { disposition: "mapped", note: "hardAssets[].acb" },
  "realProperty[].gainTaxable": { disposition: "mapped", note: "hardAssets[].taxable" },
  "realProperty[].model": {
    disposition: "mapped",
    note: "hardAssets[].apr, sale, buyAge, buyCost, dsAge, dsPct, sellCost",
  },
  "realProperty[].ownership": {
    disposition: "carried",
    note: "The engine's hard-asset model has no owner.",
  },
  "plannedExpenses[].one_time": {
    disposition: "mapped",
    note: "expenses[] {age on the primary timeline, amt}",
  },
  "plannedExpenses[].recurring": {
    disposition: "unmapped",
    note: "The engine models planned expenses only as one-time amounts.",
  },
  "otherIncome[]": {
    disposition: "mapped",
    note: "otherIncome[] {amt (annualized), owner, start, end, taxable, indexed}",
  },
  "windfalls[]": { disposition: "mapped", note: "lumpSums[] {age, amt, dest, owner, taxable}" },
};
