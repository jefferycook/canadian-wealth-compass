/**
 * Persistence of the profile inside a saved plan's `draft` JSON (issue #130).
 *
 * The profile is an optional, versioned `profile` object in the existing
 * `draft` column. No database migration. `normalizeDraft` never reads it, so
 * engine inputs are byte-identical with and without it.
 *
 * An unrecognized `schemaVersion` is REFUSED, never reinterpreted. A later
 * version adds one entry to `PROFILE_MIGRATIONS` that migrates its
 * predecessor forward; versions are applied in order up to the current one.
 */

import { FREQUENCIES } from "./frequency";
import {
  PROFILE_SCHEMA_VERSION,
  type AccountFlow,
  type AccountModel,
  type AnsweredList,
  type CapitalAccumulationPlan,
  type DbBridge,
  type DefinedBenefitPlan,
  type EmploymentRecord,
  type EnteredAmount,
  type Fact,
  type GovernmentBenefit,
  type HouseholdProfile,
  type PerPersonList,
  type MatchingFormula,
  type PersonAge,
  type PersonRoom,
  type PlanContribution,
  type PlanningAssumptions,
  type ProfileAccount,
  type ProfileLiability,
  type ProfileOtherIncome,
  type ProfilePerson,
  type ProfilePlannedExpense,
  type ProfileRealProperty,
  type ProfileWindfall,
  type RetirementPlan,
  type RoomEntry,
  type SurvivorForm,
  type SurvivorScenario,
} from "./types";

/**
 * Forward migrations keyed by the version they migrate FROM. Version 1 is the
 * first version, so there are none yet. Example for a future version 2:
 * `{ 1: (v1) => ({ ...v1, schemaVersion: 2, newField: ... }) }`.
 */
export const PROFILE_MIGRATIONS: Readonly<
  Record<number, (raw: Record<string, unknown>) => Record<string, unknown>>
> = {};

export type ParseProfileResult =
  | { ok: true; profile: HouseholdProfile }
  | { ok: false; reason: "NOT_AN_OBJECT" | "UNRECOGNIZED_SCHEMA_VERSION" | "MALFORMED" };

/**
 * Every property the checks below read by name from untrusted JSON: the keys
 * of the profile's own types, so a renamed field fails to compile here.
 */
type KeysOf<T> = T extends unknown ? keyof T : never;
type LooseKey = KeysOf<
  | HouseholdProfile
  | HouseholdProfile["spending"]
  | PlanningAssumptions
  | PlanningAssumptions["taxOverrides"]
  | ProfilePerson
  | PersonRoom
  | RoomEntry
  | GovernmentBenefit
  | Extract<RetirementPlan, { status: "planned" }>
  | Extract<SurvivorScenario, { modelled: true }>
  | Extract<Fact<unknown>, { status: "known" }>
  | EnteredAmount
  | AnsweredList<unknown>
  | PerPersonList<unknown>
  | EmploymentRecord
  | DefinedBenefitPlan
  | Extract<SurvivorForm, { kind: "joint_and_survivor" }>
  | DbBridge
  | CapitalAccumulationPlan
  | Extract<PlanContribution, { basis: "amount" }>
  | Extract<PlanContribution, { basis: "percent_of_pay" }>
  | MatchingFormula
  | ProfileAccount
  | AccountFlow
  | AccountModel
  | AccountModel["returnMix"]
  | ProfileLiability
  | ProfileRealProperty
  | ProfileRealProperty["model"]
  | PersonAge
  | ProfilePlannedExpense
  | ProfileOtherIncome
  | ProfileWindfall
>;

type Loose = { [key: string]: unknown } & { [K in LooseKey]?: unknown };

const isObj = (v: unknown): v is Loose => typeof v === "object" && v !== null && !Array.isArray(v);

const ANSWERED_LISTS = [
  "accounts",
  "debts",
  "realProperty",
  "plannedExpenses",
  "otherIncome",
  "windfalls",
] as const;
const ANSWERS = new Set(["has_some", "has_none", "not_answered"]);

/* ------------------------------------------------------------------ */
/* Structural validation                                               */
/* ------------------------------------------------------------------ */
/*
 * Stored JSON is untrusted. These checks cover every structure the mapping
 * and the views read, so a profile that parses can always be mapped without
 * throwing. They check shape and primitive types only. Meaning (an unknown
 * account type, an owner who is not a person, an ownership a type does not
 * allow) is left to `profileToDraft`, which reports it as a `MappingIssue`.
 */

type Kind = "number" | "string" | "boolean" | "any";

const FACT_STATUSES = new Set(["known", "estimated", "unknown"]);
const FREQUENCY_SET = new Set<string>(FREQUENCIES);

const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const optional = (v: unknown, check: (x: unknown) => boolean): boolean =>
  v === undefined || check(v);
const nullable = (v: unknown, check: (x: unknown) => boolean): boolean => v === null || check(v);
const numOrNull = (v: unknown): boolean => v === null || isNum(v);

/** A `Fact`: a status, and a value of the right primitive type unless unknown. */
function isFact(v: unknown, kind: Kind): boolean {
  if (!isObj(v) || !FACT_STATUSES.has(v.status as string)) return false;
  if (v.status === "unknown") return true;
  const value: unknown = v.value;
  if (kind === "number") return isNum(value);
  if (kind === "any") return value !== undefined && value !== null;
  return typeof value === kind;
}
const fact =
  (kind: Kind) =>
  (v: unknown): boolean =>
    isFact(v, kind);

const isEntered = (v: unknown): boolean =>
  isObj(v) && isFact(v.amount, "number") && FREQUENCY_SET.has(v.frequency as string);

const isRoomEntry = (v: unknown): boolean =>
  isObj(v) && isFact(v.amount, "number") && isFact(v.asOf, "string");

const isBenefit = (v: unknown): boolean =>
  isObj(v) && isEntered(v.entitlementAt65) && isFact(v.startAge, "number");

const isPersonAge = (v: unknown): boolean =>
  isObj(v) && isStr(v.personId) && isFact(v.age, "number");

const isFlow = (v: unknown): boolean =>
  isObj(v) &&
  isEntered(v.amount) &&
  nullable(v.fromAge, fact("number")) &&
  nullable(v.toAge, fact("number"));

const ROOM_KEYS = [
  "rrspContributionRoom",
  "rrspDeductionLimit",
  "rrspUndeductedContributions",
  "pensionAdjustment",
  "tfsa",
  "fhsa",
] as const;

function isPerson(v: unknown): boolean {
  if (!isObj(v) || !isStr(v.id) || !isStr(v.firstName) || !isStr(v.lastName)) return false;
  if (!isFact(v.dateOfBirth, "string") || !isFact(v.ageAtEntry, "number")) return false;
  if (!optional(v.gender, isStr)) return false;
  const r: unknown = v.retirement;
  if (!isObj(r)) return false;
  if (r.status === "planned") {
    if (!isFact(r.age, "number")) return false;
  } else if (r.status !== "retired_or_not_working" && r.status !== "unknown") return false;
  const sv: unknown = v.survivorScenario;
  if (!isObj(sv) || (!isBool(sv.modelled) && sv.modelled !== "not_answered")) return false;
  if (sv.modelled === true && !isFact(sv.deathAge, "number")) return false;
  if (!isBenefit(v.cpp) || !isBenefit(v.oas)) return false;
  const room: unknown = v.room;
  return isObj(room) && ROOM_KEYS.every((k) => isRoomEntry(room[k]));
}

function isEmployment(v: unknown): boolean {
  return (
    isObj(v) &&
    isStr(v.id) &&
    isStr(v.earnerId) &&
    isStr(v.kind) &&
    optional(v.employerName, isStr) &&
    isEntered(v.grossPay) &&
    isFact(v.start, "string") &&
    isFact(v.expectedEnd, "string") &&
    isFact(v.pensionable, "boolean") &&
    isFact(v.insurable, "boolean")
  );
}

/** A survivor-form fact: single life, or joint and survivor with a percentage. */
function isSurvivorFormFact(v: unknown): boolean {
  if (!isFact(v, "any")) return false;
  if (!isObj(v) || v.status === "unknown") return true;
  const form: unknown = v.value;
  if (!isObj(form)) return false;
  if (!optional(form.guaranteeYears, isNum)) return false;
  if (form.kind === "single_life") return true;
  return form.kind === "joint_and_survivor" && isNum(form.survivorPercent);
}

/** A plan-contribution fact: unknown, an entered amount, or a percent of pay. */
function isPlanContributionFact(v: unknown): boolean {
  if (!isFact(v, "any")) return false;
  if (!isObj(v) || v.status === "unknown") return true;
  const c: unknown = v.value;
  if (!isObj(c)) return false;
  if (c.basis === "amount") return isEntered(c.amount);
  return (
    c.basis === "percent_of_pay" &&
    isFact(c.percent, "number") &&
    FREQUENCY_SET.has(c.frequency as string)
  );
}

/** An employer-matching fact: unknown, or a formula of three numeric facts. */
function isMatchingFact(v: unknown): boolean {
  if (!isFact(v, "any")) return false;
  if (!isObj(v) || v.status === "unknown") return true;
  const m: unknown = v.value;
  return (
    isObj(m) &&
    isFact(m.matchRate, "number") &&
    isFact(m.capPercentOfPay, "number") &&
    isFact(m.vestingYears, "number")
  );
}

function isWorkplacePlan(v: unknown): boolean {
  if (!isObj(v) || !isStr(v.id) || !isStr(v.memberId) || !isStr(v.kind)) return false;
  if (!isStr(v.planName)) return false;
  if (v.kind === "defined_benefit") {
    const b: unknown = v.bridge;
    const bridgeOk =
      b === null ||
      (isObj(b) &&
        isEntered(b.amount) &&
        isFact(b.endAge, "number") &&
        isFact(b.sourceClass, "string") &&
        isBool(b.eligibleAffirmed));
    return (
      bridgeOk &&
      isEntered(v.pension) &&
      isFact(v.atAge, "number") &&
      isFact(v.indexation, "string") &&
      isSurvivorFormFact(v.survivorForm) &&
      isFact(v.jurisdiction, "string") &&
      isPlanContributionFact(v.memberContribution)
    );
  }
  return (
    nullable(v.accountId, isStr) &&
    isPlanContributionFact(v.employeeContribution) &&
    isPlanContributionFact(v.employerContribution) &&
    nullable(v.matching, isMatchingFact) &&
    nullable(v.jurisdiction, fact("string"))
  );
}

function isAccount(v: unknown): boolean {
  if (!isObj(v) || !isStr(v.id) || !isStr(v.type) || !isStr(v.name)) return false;
  // `ownership` is checked by the mapping, which reports what is wrong with it.
  if (!isFact(v.balance, "number") || !nullable(v.costBase, fact("number"))) return false;
  if (!nullable(v.pensionJurisdiction, fact("string"))) return false;
  if (!nullable(v.contributions, isFlow) || !nullable(v.scheduledWithdrawals, isFlow)) return false;
  const m: unknown = v.model;
  if (!isObj(m) || !isNum(m.equityPercent) || !isNum(m.unlockPercent)) return false;
  const mix: unknown = m.returnMix;
  if (!isObj(mix) || !isNum(mix.int) || !isNum(mix.div) || !isNum(mix.cg)) return false;
  return (
    numOrNull(m.conversionAge) &&
    nullable(m.engineJurisdictionPlaceholder, isStr) &&
    numOrNull(m.engineCostBasePlaceholder) &&
    optional(m.returnOverride, numOrNull) &&
    optional(m.yields, (y) => y === null || isObj(y))
  );
}

function isDebt(v: unknown): boolean {
  return (
    isObj(v) &&
    isStr(v.id) &&
    isStr(v.name) &&
    isFact(v.ownership, "any") &&
    isFact(v.balance, "number") &&
    isFact(v.rate, "number") &&
    isEntered(v.payment) &&
    optional(v.amortYears, isNum)
  );
}

function isProperty(v: unknown): boolean {
  if (!isObj(v) || !isStr(v.id) || !isStr(v.name) || !isFact(v.ownership, "any")) return false;
  if (!isFact(v.value, "number") || !isFact(v.costBase, "number")) return false;
  if (!isFact(v.gainTaxable, "boolean")) return false;
  const m: unknown = v.model;
  return (
    isObj(m) &&
    isNum(m.appreciation) &&
    isNum(m.saleAge) &&
    isNum(m.downsizeAge) &&
    isNum(m.downsizePercent) &&
    optional(m.buyAge, isNum) &&
    optional(m.buyCost, isNum) &&
    optional(m.sellCost, isNum)
  );
}

const isExpense = (v: unknown): boolean =>
  isObj(v) && isStr(v.id) && isStr(v.name) && isEntered(v.amount) && isPersonAge(v.at);

function isOtherIncome(v: unknown): boolean {
  // `recipient` is an ownership, checked by the mapping.
  return (
    isObj(v) &&
    isStr(v.id) &&
    isStr(v.name) &&
    isEntered(v.amount) &&
    isFact(v.startAge, "number") &&
    isFact(v.endAge, "number") &&
    isFact(v.taxable, "boolean") &&
    isFact(v.indexed, "boolean")
  );
}

function isWindfall(v: unknown): boolean {
  return (
    isObj(v) &&
    isStr(v.id) &&
    isStr(v.name) &&
    isStr(v.recipientId) &&
    isEntered(v.amount) &&
    isPersonAge(v.at) &&
    isStr(v.destination) &&
    isFact(v.taxable, "boolean")
  );
}

const ITEM_CHECKS: Record<(typeof ANSWERED_LISTS)[number], (v: unknown) => boolean> = {
  accounts: isAccount,
  debts: isDebt,
  realProperty: isProperty,
  plannedExpenses: isExpense,
  otherIncome: isOtherIncome,
  windfalls: isWindfall,
};

const PLANNING_NUMBERS = [
  "taxYear",
  "endAge",
  "inflation",
  "eqRet",
  "fiRet",
  "survivorPensionShare",
] as const;
const TAX_OVERRIDES = ["fedBPA", "provBPA", "oasThresh", "lifRate"] as const;

function isPlanning(v: unknown): boolean {
  if (!isObj(v) || !PLANNING_NUMBERS.every((k) => isNum(v[k])) || !isStr(v.strategy)) return false;
  const t: unknown = v.taxOverrides;
  return isObj(t) && TAX_OVERRIDES.every((k) => numOrNull(t[k]));
}

/**
 * Parse a stored profile. Structural checks only (see above); the mapping
 * reports the rest. A profile that parses never makes `profileToDraft` throw.
 */
export function parseProfile(raw: unknown): ParseProfileResult {
  if (!isObj(raw)) return { ok: false, reason: "NOT_AN_OBJECT" };
  let cur: Loose = raw;
  const v0 = cur.schemaVersion;
  if (typeof v0 !== "number" || !Number.isInteger(v0) || v0 < 1 || v0 > PROFILE_SCHEMA_VERSION) {
    return { ok: false, reason: "UNRECOGNIZED_SCHEMA_VERSION" };
  }
  let version: number = v0;
  while (version < PROFILE_SCHEMA_VERSION) {
    const step = PROFILE_MIGRATIONS[version];
    if (!step) return { ok: false, reason: "UNRECOGNIZED_SCHEMA_VERSION" };
    cur = step(cur) as Loose;
    if (typeof cur.schemaVersion !== "number" || cur.schemaVersion <= version) {
      return { ok: false, reason: "UNRECOGNIZED_SCHEMA_VERSION" };
    }
    version = cur.schemaVersion;
  }
  const malformed: ParseProfileResult = { ok: false, reason: "MALFORMED" };
  if (!Array.isArray(cur.people) || typeof cur.primaryPersonId !== "string") return malformed;
  if (!cur.people.every(isPerson)) return malformed;
  if (!isFact(cur.relationship, "string") || !isFact(cur.provinceOfResidence, "string")) {
    return malformed;
  }
  for (const k of ANSWERED_LISTS) {
    const l: unknown = cur[k];
    if (!isObj(l) || !ANSWERS.has(l.answer as string) || !Array.isArray(l.items)) return malformed;
    if (!l.items.every(ITEM_CHECKS[k])) return malformed;
  }
  for (const [k, check] of [
    ["employment", isEmployment],
    ["pensions", isWorkplacePlan],
  ] as const) {
    const l: unknown = cur[k];
    if (!isObj(l) || !isObj(l.answerByPerson) || !Array.isArray(l.items)) return malformed;
    for (const a of Object.values(l.answerByPerson)) {
      if (!ANSWERS.has(a as string)) return malformed;
    }
    if (!l.items.every(check)) return malformed;
  }
  const spending: unknown = cur.spending;
  if (!isObj(spending) || !isEntered(spending.retirementTarget) || !isEntered(spending.current)) {
    return malformed;
  }
  if (!isPlanning(cur.planning)) return malformed;
  if (!Array.isArray(cur.priorities) || !cur.priorities.every(isStr)) return malformed;
  return { ok: true, profile: cur as unknown as HouseholdProfile };
}

/** Serialize a profile for storage inside `draft.profile`. */
export function serializeProfile(profile: HouseholdProfile): HouseholdProfile {
  return JSON.parse(JSON.stringify(profile)) as HouseholdProfile;
}
