/**
 * Guided Mode: the journey a consumer follows, as data (issue #141).
 *
 * The journey is a list of stages, each a list of question ids. A question is
 * bound to fields of `HouseholdProfile` (issue #130): it says whether those
 * fields hold an answer, how an answer is checked, and how it is written into
 * the profile. Nothing here draws a screen, and nothing here computes a
 * financial figure. Adding, removing or reordering a stage or a question is a
 * change to `JOURNEY` (or to `QUESTIONS`) and to nothing else.
 *
 * Three answers are kept apart for every question that can honestly have
 * them: a value, "I don't know" and "none". "Not answered" is the absence of
 * all three. Where the profile itself can say "none" (a collection's
 * `has_none`, an entitlement of zero) the profile holds it. Where the profile
 * has no way to tell "I don't know" from "not answered" (an unknown fact is
 * the same either way), the journey keeps an `AnswerMarks` entry beside the
 * profile. An unknown value is never stored as zero.
 *
 * Pure: imports profile types and the profile's own pure helpers only. No
 * engine and no tax module.
 */

import { FREQUENCIES } from "../planning/profile/frequency";
import {
  ACCOUNT_TYPE_RULES,
  checkOwnership,
  RECORD_OWNERSHIP_RULES,
} from "../planning/profile/ownership";
import type {
  AnsweredList,
  EnteredAmount,
  Fact,
  HouseholdProfile,
  Ownership,
  PersonId,
  PlanPriority,
  ProfileAccount,
  ProfileAccountType,
  ProfileLiability,
  ProfileOtherIncome,
  ProfilePerson,
  ProfilePlannedExpense,
  ProfileRealProperty,
  ProfileWindfall,
  Relationship,
  EmploymentRecord,
  WorkplacePlan,
} from "../planning/profile/types";
import type { ProvinceKey } from "../planning/types";

/* ------------------------------------------------------------------ */
/* Stages                                                              */
/* ------------------------------------------------------------------ */

export type StageId =
  | "household"
  | "goals"
  | "income"
  | "accounts"
  | "workplace"
  | "debts"
  | "spending"
  | "benefits"
  | "protection";

export interface JourneyStage {
  id: StageId;
  title: string;
  /** The questions of this stage, in the order they are asked. */
  questions: readonly QuestionId[];
  /**
   * Profile paths (issue paths from the mapping, with every `[id]` written
   * `[]`) that belong to this stage when no question of the journey claims
   * them, e.g. a problem with the household's people as a whole.
   */
  covers: readonly string[];
}

/**
 * The journey. Order is the order a consumer is taken through; a revised
 * interface may present the same data differently.
 */
export const JOURNEY: readonly JourneyStage[] = [
  {
    id: "household",
    title: "Your household",
    questions: [
      "household.relationship",
      "person.name",
      "person.dateOfBirth",
      "household.province",
      "household.home",
    ],
    covers: ["people", "primaryPersonId", "employment/pensions"],
  },
  {
    id: "goals",
    title: "Goals and priorities",
    questions: ["household.priorities", "person.retirement"],
    covers: ["planning"],
  },
  {
    id: "income",
    title: "Employment and income",
    questions: ["person.employment", "household.otherIncome", "household.windfalls"],
    covers: [],
  },
  {
    id: "accounts",
    title: "Personal accounts",
    questions: ["household.accounts", "person.rrspRoom", "person.tfsaRoom"],
    covers: ["people[].room"],
  },
  {
    id: "workplace",
    title: "Workplace plans",
    questions: ["person.workplacePlans"],
    covers: [],
  },
  {
    id: "debts",
    title: "Debts",
    questions: ["household.debts"],
    covers: [],
  },
  {
    id: "spending",
    title: "Spending",
    questions: [
      "household.currentSpending",
      "household.retirementSpending",
      "household.plannedExpenses",
    ],
    covers: ["spending"],
  },
  {
    id: "benefits",
    title: "Government benefits",
    questions: [
      "person.cppEntitlement",
      "person.cppStartAge",
      "person.oasEntitlement",
      "person.oasStartAge",
    ],
    covers: ["people[].cpp", "people[].oas"],
  },
  {
    id: "protection",
    title: "Protection",
    questions: ["person.survivorScenario"],
    covers: [],
  },
];

/* ------------------------------------------------------------------ */
/* Answers                                                             */
/* ------------------------------------------------------------------ */

/** What a consumer said in reply to one question. */
export type AnswerInput =
  | { kind: "value"; value: unknown }
  | { kind: "dont_know" }
  | { kind: "none" }
  /** Ask an existing estimator for the value; stored as `estimated`. */
  | { kind: "estimate"; basis: unknown };

/** How a question stands for one person (or for the household). */
export type QuestionResponse = "answered" | "none" | "dont_know" | "not_answered";

/**
 * "I don't know" and "none" where the profile cannot hold them, keyed by
 * `answerKey(questionId, personId)`. Stored beside the profile in the draft.
 */
export type AnswerMarks = Record<string, "dont_know" | "none">;

/** The key of one answer: the question, and the person for a per-person question. */
export function answerKey(questionId: QuestionId, personId: PersonId | null): string {
  return personId == null ? questionId : `${questionId}@${personId}`;
}

/**
 * The engine's need for an answer.
 * - required: an unanswered or unknown value leaves the plan without a
 *   projection (the mapping of #130 reports a blocking issue);
 * - helpful: the engine uses it and the result is better for it, but it runs
 *   without it;
 * - carried: kept in the profile; the engine does not use it.
 */
export type AnswerRole = "required" | "helpful" | "carried";

/** Supplies an estimate for a question that offers one (see estimate.ts). */
export type Estimator = (
  questionId: QuestionId,
  basis: unknown,
  profile: HouseholdProfile,
) => { ok: true; annualAmount: number } | { ok: false; error: string };

export interface AnswerContext {
  /** Today's date, as the engine reads it. Fixed only in tests. */
  asOf: Date;
  estimate?: Estimator;
}

export interface QuestionDef {
  scope: "household" | "person";
  role: AnswerRole;
  /** When the role depends on the household, in words. */
  roleNote?: string;
  /** The profile fields the question reads and writes. */
  binding: string;
  /** Mapping issue paths (with `[id]` written `[]`) that this question answers. */
  issuePaths: readonly string[];
  prompt: string;
  offers: { dontKnow: boolean; none: boolean; estimate?: "cpp" | "oas" };
  /** True when the profile holds a value for this question. */
  hasValue(p: HouseholdProfile, personId: PersonId | null): boolean;
  /** True when the profile itself records "none". Absent: "none" lives in the marks. */
  isNone?(p: HouseholdProfile, personId: PersonId | null): boolean;
  /** Problems with a value, in words. Empty when it can be stored. */
  validate(
    value: unknown,
    p: HouseholdProfile,
    personId: PersonId | null,
    ctx: AnswerContext,
  ): string[];
  /** Write a validated value. Mutates the (cloned) profile. */
  apply(p: HouseholdProfile, personId: PersonId | null, value: unknown): void;
  /** Leave the fields with no value ("I don't know" or cleared). */
  clear(p: HouseholdProfile, personId: PersonId | null): void;
  /** Write "none" into the profile, where the profile can hold it. */
  setNone?(p: HouseholdProfile, personId: PersonId | null): void;
  /** Write an estimated annual amount. Only for questions that offer an estimate. */
  applyEstimate?(p: HouseholdProfile, personId: PersonId | null, annualAmount: number): void;
}

/* ------------------------------------------------------------------ */
/* Checks shared by the questions                                       */
/* ------------------------------------------------------------------ */

type Loose = Record<string, unknown>;
const isObj = (v: unknown): v is Loose => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isWholeAge = (v: unknown): v is number =>
  isNum(v) && Number.isInteger(v) && v >= 0 && v <= 120;

/** A real calendar date written yyyy-mm-dd. */
export function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Whole years from a date of birth to `asOf`. */
function ageOn(dob: string, asOf: Date): number {
  const [y, m, d] = dob.split("-").map(Number) as [number, number, number];
  let age = asOf.getFullYear() - y;
  if (asOf.getMonth() + 1 < m || (asOf.getMonth() + 1 === m && asOf.getDate() < d)) age -= 1;
  return age;
}

const hasFact = (f: Fact<unknown> | null | undefined): boolean =>
  f != null && f.status !== "unknown";
const factIs = <T>(f: Fact<T>, v: T): boolean => f.status !== "unknown" && f.value === v;

/** Problems with a Fact: its status and, when it has one, its value. */
function checkFact(
  f: unknown,
  what: string,
  valueOk: (v: unknown) => boolean,
  rule: string,
): string[] {
  if (!isObj(f)) return [`${what}: no answer was given.`];
  if (f["status"] === "unknown") return [];
  if (f["status"] !== "known" && f["status"] !== "estimated") {
    return [`${what}: the answer's status is not known, estimated or unknown.`];
  }
  return valueOk(f["value"]) ? [] : [`${what}: ${rule}`];
}

const nonNegative = (v: unknown) => isNum(v) && v >= 0;
const NON_NEGATIVE = "must be a number of zero or more.";

function checkAmount(e: unknown, what: string): string[] {
  if (!isObj(e)) return [`${what}: no amount was given.`];
  const problems = checkFact(e["amount"], what, nonNegative, NON_NEGATIVE);
  if (!FREQUENCIES.includes(e["frequency"] as never)) {
    problems.push(`${what}: the frequency is not one the profile knows.`);
  }
  return problems;
}

function checkAge(f: unknown, what: string): string[] {
  return checkFact(f, what, isWholeAge, "must be a whole number of years from 0 to 120.");
}

function checkDate(f: unknown, what: string): string[] {
  return checkFact(f, what, isIsoDate, "must be a calendar date written yyyy-mm-dd.");
}

const factOf = <T>(f: unknown): T | null =>
  isObj(f) && (f["status"] === "known" || f["status"] === "estimated") ? (f["value"] as T) : null;

/** A start that comes after its end. `endIsNeverSentinel`: an end of 0 means "never stops". */
function checkOrder(
  start: unknown,
  end: unknown,
  what: string,
  endIsNeverSentinel = false,
): string[] {
  const s = factOf<number | string>(start);
  const e = factOf<number | string>(end);
  if (s == null || e == null) return [];
  if (endIsNeverSentinel && e === 0) return [];
  return s > e ? [`${what}: the start comes after the end.`] : [];
}

function personIdsOf(p: HouseholdProfile): Set<PersonId> {
  return new Set(p.people.map((x) => x.id));
}

function checkOwner(
  ownership: unknown,
  rule: "single" | "spousal" | "joint_allowed",
  p: HouseholdProfile,
  path: string,
): string[] {
  const r = checkOwnership(ownership, rule, personIdsOf(p), path);
  return r.ok ? [] : [r.issue.detail];
}

function personOf(p: HouseholdProfile, personId: PersonId | null): ProfilePerson | undefined {
  return p.people.find((x) => x.id === personId);
}

function needPerson(p: HouseholdProfile, personId: PersonId | null): ProfilePerson {
  const person = personOf(p, personId);
  if (!person) throw new Error(`No person ${String(personId)} in this profile.`);
  return person;
}

const RELATIONSHIPS: readonly Relationship[] = ["single", "married", "commonlaw", "partners"];

/** Every province and territory; any may be entered and saved. */
export const PROVINCES = [
  "AB",
  "BC",
  "MB",
  "NB",
  "NL",
  "NS",
  "NT",
  "NU",
  "ON",
  "PE",
  "QC",
  "SK",
  "YT",
] as const satisfies readonly Exclude<ProvinceKey, "CUSTOM">[];

const PRIORITIES: readonly PlanPriority[] = [
  "retirement_age",
  "lifestyle",
  "financial_security",
  "liquidity",
  "legacy",
];

const ACCOUNT_TYPES = Object.keys(ACCOUNT_TYPE_RULES) as ProfileAccountType[];

/* ------------------------------------------------------------------ */
/* Collections                                                         */
/* ------------------------------------------------------------------ */

type HouseholdList =
  "accounts" | "debts" | "realProperty" | "plannedExpenses" | "otherIncome" | "windfalls";

/** A household collection question: "has some" with items, "none" or "I don't know". */
function listQuestion<K extends HouseholdList>(
  list: K,
  prompt: string,
  checkItem: (item: Loose, p: HouseholdProfile, path: string) => string[],
): Omit<QuestionDef, "role" | "issuePaths"> {
  const get = (p: HouseholdProfile) => p[list] as AnsweredList<unknown>;
  return {
    scope: "household",
    binding: `${list} (answer and items)`,
    prompt,
    offers: { dontKnow: true, none: true },
    hasValue: (p) => get(p).answer === "has_some",
    isNone: (p) => get(p).answer === "has_none",
    validate(value, p) {
      if (!Array.isArray(value) || value.length === 0) {
        return [`${list}: give at least one item, or answer "none".`];
      }
      const problems: string[] = [];
      for (const item of value) {
        if (!isObj(item) || typeof item["id"] !== "string" || item["id"] === "") {
          problems.push(`${list}: every item needs an id.`);
          continue;
        }
        problems.push(...checkItem(item, p, `${list}[${item["id"]}]`));
      }
      return problems;
    },
    apply(p, _id, value) {
      (p[list] as AnsweredList<unknown>) = { answer: "has_some", items: value as unknown[] };
    },
    clear(p) {
      (p[list] as AnsweredList<unknown>) = { answer: "not_answered", items: [] };
    },
    setNone(p) {
      (p[list] as AnsweredList<unknown>) = { answer: "has_none", items: [] };
    },
  };
}

type PersonList = "employment" | "pensions";

/** A per-person collection question: that person's items, "none" or "I don't know". */
function personListQuestion<K extends PersonList>(
  list: K,
  personField: K extends "employment" ? "earnerId" : "memberId",
  prompt: string,
  checkItem: (item: Loose, p: HouseholdProfile, path: string) => string[],
): Omit<QuestionDef, "role" | "issuePaths"> {
  type Item = K extends "employment" ? EmploymentRecord : WorkplacePlan;
  const others = (p: HouseholdProfile, personId: PersonId | null) =>
    (p[list].items as Item[]).filter((i) => (i as unknown as Loose)[personField] !== personId);
  const set = (
    p: HouseholdProfile,
    personId: PersonId | null,
    answer: "has_some" | "has_none" | "not_answered",
    items: Item[],
  ) => {
    const l = p[list] as { answerByPerson: Record<PersonId, string>; items: Item[] };
    l.answerByPerson = { ...l.answerByPerson, [personId as PersonId]: answer };
    l.items = [...others(p, personId), ...items];
  };
  return {
    scope: "person",
    binding: `${list}.answerByPerson[person] and ${list}.items of that person`,
    prompt,
    offers: { dontKnow: true, none: true },
    hasValue: (p, personId) => p[list].answerByPerson[personId as PersonId] === "has_some",
    isNone: (p, personId) => p[list].answerByPerson[personId as PersonId] === "has_none",
    validate(value, p, personId) {
      if (!Array.isArray(value) || value.length === 0) {
        return [`${list}: give at least one item, or answer "none".`];
      }
      const problems: string[] = [];
      for (const item of value) {
        if (!isObj(item) || typeof item["id"] !== "string" || item["id"] === "") {
          problems.push(`${list}: every item needs an id.`);
          continue;
        }
        if (item[personField] !== personId) {
          problems.push(`${list}[${item["id"]}]: the item belongs to another person.`);
          continue;
        }
        problems.push(...checkItem(item, p, `${list}[${item["id"]}]`));
      }
      return problems;
    },
    apply(p, personId, value) {
      set(p, personId, "has_some", value as Item[]);
    },
    clear(p, personId) {
      set(p, personId, "not_answered", []);
    },
    setNone(p, personId) {
      set(p, personId, "has_none", []);
    },
  };
}

/* ------------------------------------------------------------------ */
/* Item checks: ranges, dates, start before end, ownership              */
/* ------------------------------------------------------------------ */

function checkFlow(flow: unknown, path: string): string[] {
  if (flow == null) return [];
  if (!isObj(flow)) return [`${path}: not a recognisable flow.`];
  const problems = checkAmount(flow["amount"], `${path}.amount`);
  if (flow["fromAge"] != null) problems.push(...checkAge(flow["fromAge"], `${path}.fromAge`));
  if (flow["toAge"] != null) problems.push(...checkAge(flow["toAge"], `${path}.toAge`));
  problems.push(...checkOrder(flow["fromAge"], flow["toAge"], path));
  return problems;
}

function checkAccount(a: Loose, p: HouseholdProfile, path: string): string[] {
  const type = a["type"] as ProfileAccountType;
  if (!ACCOUNT_TYPES.includes(type))
    return [`${path}: the account type is not one the profile knows.`];
  return [
    ...checkOwner(a["ownership"], ACCOUNT_TYPE_RULES[type].ownership, p, path),
    ...checkFact(a["balance"], `${path}.balance`, nonNegative, NON_NEGATIVE),
    ...(a["costBase"] == null
      ? []
      : checkFact(a["costBase"], `${path}.costBase`, nonNegative, NON_NEGATIVE)),
    ...checkFlow(a["contributions"], `${path}.contributions`),
    ...checkFlow(a["scheduledWithdrawals"], `${path}.scheduledWithdrawals`),
  ];
}

function checkKnownOwnership(f: unknown, p: HouseholdProfile, path: string): string[] {
  const o = factOf<Ownership>(f);
  return o == null ? [] : checkOwner(o, "joint_allowed", p, path);
}

function checkDebt(d: Loose, p: HouseholdProfile, path: string): string[] {
  return [
    ...checkKnownOwnership(d["ownership"], p, path),
    ...checkFact(d["balance"], `${path}.balance`, nonNegative, NON_NEGATIVE),
    ...checkFact(
      d["rate"],
      `${path}.rate`,
      (v) => isNum(v) && v >= 0 && v <= 1,
      "must be an annual rate written as a fraction from 0 to 1.",
    ),
    ...checkAmount(d["payment"], `${path}.payment`),
  ];
}

function checkProperty(r: Loose, p: HouseholdProfile, path: string): string[] {
  return [
    ...checkKnownOwnership(r["ownership"], p, path),
    ...checkFact(r["value"], `${path}.value`, nonNegative, NON_NEGATIVE),
    ...checkFact(r["costBase"], `${path}.costBase`, nonNegative, NON_NEGATIVE),
  ];
}

function checkPersonAge(at: unknown, p: HouseholdProfile, path: string): string[] {
  if (!isObj(at)) return [`${path}: no timing was given.`];
  const problems = checkAge(at["age"], `${path}.age`);
  if (!personIdsOf(p).has(at["personId"] as string)) {
    problems.push(`${path}: the person is not in this household.`);
  }
  return problems;
}

function checkExpense(e: Loose, p: HouseholdProfile, path: string): string[] {
  return [
    ...checkAmount(e["amount"], `${path}.amount`),
    ...checkPersonAge(e["at"], p, `${path}.at`),
  ];
}

function checkOtherIncome(i: Loose, p: HouseholdProfile, path: string): string[] {
  return [
    ...checkOwner(i["recipient"], RECORD_OWNERSHIP_RULES.otherIncome, p, path),
    ...checkAmount(i["amount"], `${path}.amount`),
    ...checkAge(i["startAge"], `${path}.startAge`),
    ...checkAge(i["endAge"], `${path}.endAge`),
    // An end age of 0 is an income that never stops (types.ts).
    ...checkOrder(i["startAge"], i["endAge"], path, true),
  ];
}

function checkWindfall(w: Loose, p: HouseholdProfile, path: string): string[] {
  const problems = [
    ...checkAmount(w["amount"], `${path}.amount`),
    ...checkPersonAge(w["at"], p, `${path}.at`),
  ];
  if (!personIdsOf(p).has(w["recipientId"] as string)) {
    problems.push(`${path}: the recipient is not in this household.`);
  }
  if (!ACCOUNT_TYPES.includes(w["destination"] as ProfileAccountType)) {
    problems.push(`${path}: the destination is not an account type the profile knows.`);
  }
  return problems;
}

const EMPLOYMENT_KINDS = ["employee", "self_employed", "incorporated_owner"];

function checkEmployment(e: Loose, _p: HouseholdProfile, path: string): string[] {
  const problems = EMPLOYMENT_KINDS.includes(e["kind"] as string)
    ? []
    : [`${path}: the kind of work is not one the profile knows.`];
  return [
    ...problems,
    ...checkAmount(e["grossPay"], `${path}.grossPay`),
    ...checkDate(e["start"], `${path}.start`),
    ...checkDate(e["expectedEnd"], `${path}.expectedEnd`),
    ...checkOrder(e["start"], e["expectedEnd"], path),
  ];
}

function checkWorkplacePlan(w: Loose, p: HouseholdProfile, path: string): string[] {
  if (w["kind"] === "defined_benefit") {
    const problems = [
      ...checkAmount(w["pension"], `${path}.pension`),
      ...checkAge(w["atAge"], `${path}.atAge`),
    ];
    const bridge = w["bridge"];
    if (bridge != null) {
      if (!isObj(bridge)) problems.push(`${path}.bridge: not a recognisable bridge.`);
      else {
        problems.push(...checkAmount(bridge["amount"], `${path}.bridge.amount`));
        problems.push(...checkAge(bridge["endAge"], `${path}.bridge.endAge`));
        problems.push(...checkOrder(w["atAge"], bridge["endAge"], `${path}.bridge`));
      }
    }
    return problems;
  }
  if (["defined_contribution", "group_rrsp", "dpsp"].includes(w["kind"] as string)) {
    const accountId = w["accountId"];
    if (accountId != null && !p.accounts.items.some((a) => a.id === accountId)) {
      return [`${path}: the linked account is not among the household's accounts.`];
    }
    return [];
  }
  return [`${path}: the kind of plan is not one the profile knows.`];
}

/* ------------------------------------------------------------------ */
/* Government benefits and room                                        */
/* ------------------------------------------------------------------ */

function entitlementQuestion(
  name: "cpp" | "oas",
  prompt: string,
): Omit<QuestionDef, "role" | "issuePaths"> {
  return {
    scope: "person",
    binding: `people[person].${name}.entitlementAt65`,
    prompt,
    offers: { dontKnow: true, none: true, estimate: name },
    hasValue: (p, id) => hasFact(personOf(p, id)?.[name].entitlementAt65.amount),
    isNone: (p, id) => {
      const a = personOf(p, id)?.[name].entitlementAt65.amount;
      return a != null && factIs(a, 0);
    },
    validate: (v) => checkEnteredValue(v, `${name}.entitlementAt65`),
    apply(p, id, v) {
      const x = v as { amount: number; frequency: EnteredAmount["frequency"] };
      needPerson(p, id)[name].entitlementAt65 = {
        amount: { status: "known", value: x.amount },
        frequency: x.frequency,
      };
    },
    clear(p, id) {
      const b = needPerson(p, id)[name];
      b.entitlementAt65 = { amount: { status: "unknown" }, frequency: b.entitlementAt65.frequency };
    },
    setNone(p, id) {
      needPerson(p, id)[name].entitlementAt65 = {
        amount: { status: "known", value: 0 },
        frequency: "annual",
      };
    },
    applyEstimate(p, id, annualAmount) {
      needPerson(p, id)[name].entitlementAt65 = {
        amount: { status: "estimated", value: annualAmount },
        frequency: "annual",
      };
    },
  };
}

function startAgeQuestion(
  name: "cpp" | "oas",
  prompt: string,
): Omit<QuestionDef, "role" | "issuePaths"> {
  return {
    scope: "person",
    binding: `people[person].${name}.startAge`,
    prompt,
    offers: { dontKnow: true, none: false },
    hasValue: (p, id) => hasFact(personOf(p, id)?.[name].startAge),
    validate: (v) =>
      isWholeAge(v) && v >= 1
        ? []
        : [`${name}.startAge: must be a whole number of years from 1 to 120.`],
    apply(p, id, v) {
      needPerson(p, id)[name].startAge = { status: "known", value: v as number };
    },
    clear(p, id) {
      needPerson(p, id)[name].startAge = { status: "unknown" };
    },
  };
}

/** A value `{ amount, frequency }`: a known amount as entered. */
function checkEnteredValue(v: unknown, what: string): string[] {
  if (!isObj(v)) return [`${what}: give an amount and how often it is paid.`];
  return checkAmount(
    { amount: { status: "known", value: v["amount"] }, frequency: v["frequency"] },
    what,
  );
}

function roomQuestion(
  entry: "rrspContributionRoom" | "tfsa",
  prompt: string,
): Omit<QuestionDef, "role" | "issuePaths"> {
  return {
    scope: "person",
    binding: `people[person].room.${entry}`,
    prompt,
    offers: { dontKnow: true, none: true },
    hasValue: (p, id) => hasFact(personOf(p, id)?.room[entry].amount),
    isNone: (p, id) => {
      const a = personOf(p, id)?.room[entry].amount;
      return a != null && factIs(a, 0);
    },
    validate(v) {
      if (!isObj(v) || !isNum(v["amount"])) return [`room.${entry}: give an amount.`];
      // Contribution room may be negative (an over-contribution); only a
      // number is required.
      if (v["asOf"] != null && !isIsoDate(v["asOf"])) {
        return [`room.${entry}.asOf: must be a calendar date written yyyy-mm-dd.`];
      }
      return [];
    },
    apply(p, id, v) {
      const x = v as { amount: number; asOf?: string | null };
      needPerson(p, id).room[entry] = {
        amount: { status: "known", value: x.amount },
        asOf: x.asOf ? { status: "known", value: x.asOf } : { status: "unknown" },
      };
    },
    clear(p, id) {
      needPerson(p, id).room[entry] = {
        amount: { status: "unknown" },
        asOf: { status: "unknown" },
      };
    },
    setNone(p, id) {
      needPerson(p, id).room[entry] = {
        amount: { status: "known", value: 0 },
        asOf: { status: "unknown" },
      };
    },
  };
}

function spendingQuestion(
  which: "current" | "retirementTarget",
  prompt: string,
): Omit<QuestionDef, "role" | "issuePaths"> {
  return {
    scope: "household",
    binding: `spending.${which}`,
    prompt,
    offers: { dontKnow: true, none: false },
    hasValue: (p) => hasFact(p.spending[which].amount),
    validate: (v) => checkEnteredValue(v, `spending.${which}`),
    apply(p, _id, v) {
      const x = v as { amount: number; frequency: EnteredAmount["frequency"] };
      p.spending[which] = { amount: { status: "known", value: x.amount }, frequency: x.frequency };
    },
    clear(p) {
      p.spending[which] = { amount: { status: "unknown" }, frequency: p.spending[which].frequency };
    },
  };
}

/** A blank second adult, with every fact unknown. */
function blankPerson(id: PersonId): ProfilePerson {
  const unknownRoom = {
    amount: { status: "unknown" as const },
    asOf: { status: "unknown" as const },
  };
  const blankBenefit = {
    entitlementAt65: { amount: { status: "unknown" as const }, frequency: "annual" as const },
    startAge: { status: "unknown" as const },
  };
  return {
    id,
    firstName: "",
    lastName: "",
    dateOfBirth: { status: "unknown" },
    ageAtEntry: { status: "unknown" },
    retirement: { status: "unknown" },
    survivorScenario: { modelled: "not_answered" },
    cpp: structuredClone(blankBenefit),
    oas: structuredClone(blankBenefit),
    room: {
      rrspContributionRoom: structuredClone(unknownRoom),
      rrspDeductionLimit: structuredClone(unknownRoom),
      rrspUndeductedContributions: structuredClone(unknownRoom),
      pensionAdjustment: structuredClone(unknownRoom),
      tfsa: structuredClone(unknownRoom),
      fhsa: structuredClone(unknownRoom),
    },
  };
}

/* ------------------------------------------------------------------ */
/* The questions                                                       */
/* ------------------------------------------------------------------ */

const QUESTION_DEFS = {
  "household.relationship": {
    scope: "household",
    role: "required",
    binding: "relationship (and a second adult for a couple)",
    issuePaths: ["relationship"],
    prompt: "Do you plan alone, or with a spouse or partner?",
    offers: { dontKnow: true, none: false },
    hasValue: (p) => hasFact(p.relationship),
    validate(v, p) {
      if (!RELATIONSHIPS.includes(v as Relationship))
        return ["relationship: not one the profile knows."];
      if (v === "single" && p.people.length > 1) {
        return [
          "relationship: a household planning alone has one adult; a second adult is recorded.",
        ];
      }
      return [];
    },
    // A couple also gains a blank second adult; `applyAnswer` adds it,
    // because only it has a source of new person ids.
    apply(p, _id, v) {
      p.relationship = { status: "known", value: v as Relationship };
    },
    clear(p) {
      p.relationship = { status: "unknown" };
    },
  },
  "person.name": {
    scope: "person",
    role: "carried",
    binding: "people[person].firstName, lastName",
    issuePaths: [],
    prompt: "What is your name?",
    offers: { dontKnow: false, none: false },
    hasValue: (p, id) => (personOf(p, id)?.firstName ?? "") !== "",
    validate(v) {
      if (!isObj(v) || typeof v["firstName"] !== "string" || v["firstName"].trim() === "") {
        return ["name: give a first name."];
      }
      if (v["lastName"] != null && typeof v["lastName"] !== "string")
        return ["name: the last name is not text."];
      return [];
    },
    apply(p, id, v) {
      const x = v as { firstName: string; lastName?: string };
      const person = needPerson(p, id);
      person.firstName = x.firstName.trim();
      person.lastName = (x.lastName ?? "").trim();
    },
    clear(p, id) {
      const person = needPerson(p, id);
      person.firstName = "";
      person.lastName = "";
    },
  },
  "person.dateOfBirth": {
    scope: "person",
    role: "required",
    binding: "people[person].dateOfBirth",
    issuePaths: ["people[].dateOfBirth", "people[].ageAtEntry"],
    prompt: "What is your date of birth?",
    offers: { dontKnow: true, none: false },
    hasValue: (p, id) =>
      hasFact(personOf(p, id)?.dateOfBirth) || hasFact(personOf(p, id)?.ageAtEntry),
    validate(v, _p, _id, ctx) {
      if (!isIsoDate(v)) return ["dateOfBirth: must be a calendar date written yyyy-mm-dd."];
      const age = ageOn(v, ctx.asOf);
      return age >= 0 && age <= 120 ? [] : ["dateOfBirth: gives an age outside 0 to 120."];
    },
    apply(p, id, v) {
      needPerson(p, id).dateOfBirth = { status: "known", value: v as string };
    },
    clear(p, id) {
      const person = needPerson(p, id);
      person.dateOfBirth = { status: "unknown" };
      person.ageAtEntry = { status: "unknown" };
    },
  },
  "household.province": {
    scope: "household",
    role: "required",
    binding: "provinceOfResidence",
    issuePaths: ["provinceOfResidence"],
    prompt: "Which province or territory do you live in?",
    offers: { dontKnow: true, none: false },
    hasValue: (p) => hasFact(p.provinceOfResidence),
    validate: (v) =>
      (PROVINCES as readonly string[]).includes(v as string)
        ? []
        : ["provinceOfResidence: not a Canadian province or territory."],
    apply(p, _id, v) {
      p.provinceOfResidence = { status: "known", value: v as ProvinceKey };
    },
    clear(p) {
      p.provinceOfResidence = { status: "unknown" };
    },
  },
  "household.home": {
    role: "required",
    issuePaths: ["realProperty"],
    ...listQuestion("realProperty", "Do you own a home or other real property?", checkProperty),
  },
  "household.priorities": {
    scope: "household",
    role: "carried",
    binding: "priorities",
    issuePaths: ["priorities"],
    prompt: "What matters most to you, in order?",
    offers: { dontKnow: true, none: true },
    hasValue: (p) => p.priorities.length > 0,
    validate(v) {
      if (!Array.isArray(v) || v.length === 0)
        return ['priorities: list at least one, or answer "none".'];
      if (!v.every((x) => PRIORITIES.includes(x as PlanPriority)))
        return ["priorities: not one the profile knows."];
      if (new Set(v).size !== v.length) return ["priorities: each may appear once."];
      return [];
    },
    apply(p, _id, v) {
      p.priorities = [...(v as PlanPriority[])];
    },
    clear(p) {
      p.priorities = [];
    },
  },
  "person.retirement": {
    scope: "person",
    role: "required",
    binding: "people[person].retirement",
    issuePaths: ["people[].retirement"],
    prompt: "When do you plan to stop working, or have you already?",
    offers: { dontKnow: true, none: false },
    hasValue: (p, id) => {
      const r = personOf(p, id)?.retirement;
      return (
        r != null &&
        (r.status === "retired_or_not_working" || (r.status === "planned" && hasFact(r.age)))
      );
    },
    validate(v, p, id, ctx) {
      if (!isObj(v)) return ["retirement: not a recognisable answer."];
      if (v["status"] === "retired_or_not_working") return [];
      if (v["status"] !== "planned" || !isWholeAge(v["age"]) || v["age"] < 1) {
        return ["retirement: give a planned age as a whole number of years from 1 to 120."];
      }
      const dob = factOf<string>(personOf(p, id)?.dateOfBirth);
      if (dob && isIsoDate(dob) && v["age"] <= ageOn(dob, ctx.asOf)) {
        return [
          "retirement: the planned age is not after the person's current age; answer that they have already stopped working.",
        ];
      }
      return [];
    },
    apply(p, id, v) {
      const x = v as { status: "planned"; age: number } | { status: "retired_or_not_working" };
      needPerson(p, id).retirement =
        x.status === "planned"
          ? { status: "planned", age: { status: "known", value: x.age } }
          : { status: "retired_or_not_working" };
    },
    clear(p, id) {
      needPerson(p, id).retirement = { status: "unknown" };
    },
  },
  "person.employment": {
    role: "required",
    issuePaths: ["employment"],
    ...personListQuestion(
      "employment",
      "earnerId",
      "Do you work, as an employee or for yourself?",
      checkEmployment,
    ),
  },
  "household.otherIncome": {
    role: "required",
    issuePaths: ["otherIncome"],
    ...listQuestion(
      "otherIncome",
      "Any other income, such as rent or an annuity?",
      checkOtherIncome,
    ),
  },
  "household.windfalls": {
    role: "required",
    issuePaths: ["windfalls"],
    ...listQuestion(
      "windfalls",
      "Do you expect a lump sum, such as an inheritance?",
      checkWindfall,
    ),
  },
  "household.accounts": {
    role: "required",
    issuePaths: ["accounts"],
    ...listQuestion("accounts", "What savings and investment accounts do you have?", checkAccount),
  },
  "person.rrspRoom": {
    role: "helpful",
    issuePaths: ["people[].room.rrspContributionRoom"],
    ...roomQuestion("rrspContributionRoom", "How much RRSP contribution room do you have?"),
  },
  "person.tfsaRoom": {
    role: "helpful",
    issuePaths: ["people[].room.tfsa"],
    ...roomQuestion("tfsa", "How much TFSA contribution room do you have?"),
  },
  "person.workplacePlans": {
    role: "required",
    issuePaths: ["pensions"],
    ...personListQuestion(
      "pensions",
      "memberId",
      "Do you have a pension or savings plan at work?",
      checkWorkplacePlan,
    ),
  },
  "household.debts": {
    role: "required",
    issuePaths: ["debts"],
    ...listQuestion("debts", "Do you have a mortgage, loans or other debts?", checkDebt),
  },
  "household.currentSpending": {
    role: "required",
    roleNote:
      "Required while anyone in the household is still to retire; the engine never reads it once everyone has.",
    issuePaths: ["spending.current"],
    ...spendingQuestion("current", "How much does your household spend today, after tax?"),
  },
  "household.retirementSpending": {
    role: "required",
    issuePaths: ["spending.retirementTarget"],
    ...spendingQuestion(
      "retirementTarget",
      "How much do you want to spend in retirement, after tax?",
    ),
  },
  "household.plannedExpenses": {
    role: "required",
    issuePaths: ["plannedExpenses"],
    ...listQuestion("plannedExpenses", "Any large one-time expenses ahead?", checkExpense),
  },
  "person.cppEntitlement": {
    role: "required",
    issuePaths: ["people[].cpp.entitlementAt65"],
    ...entitlementQuestion("cpp", "What CPP retirement pension would you receive at 65?"),
  },
  "person.cppStartAge": {
    role: "required",
    issuePaths: ["people[].cpp.startAge"],
    ...startAgeQuestion("cpp", "At what age will you start your CPP pension?"),
  },
  "person.oasEntitlement": {
    role: "required",
    issuePaths: ["people[].oas.entitlementAt65"],
    ...entitlementQuestion("oas", "What Old Age Security pension would you receive at 65?"),
  },
  "person.oasStartAge": {
    role: "required",
    issuePaths: ["people[].oas.startAge"],
    ...startAgeQuestion("oas", "At what age will you start OAS?"),
  },
  "person.survivorScenario": {
    scope: "person",
    role: "helpful",
    binding: "people[person].survivorScenario",
    issuePaths: ["people[].survivorScenario"],
    prompt: "Should the plan show what happens if you die early, and at what age?",
    offers: { dontKnow: true, none: true },
    hasValue: (p, id) => {
      const s = personOf(p, id)?.survivorScenario;
      return s != null && s.modelled === true && hasFact(s.deathAge);
    },
    isNone: (p, id) => personOf(p, id)?.survivorScenario.modelled === false,
    validate(v, p, id, ctx) {
      if (!isObj(v) || !isWholeAge(v["deathAge"]) || v["deathAge"] < 1) {
        return ["survivorScenario: give an age as a whole number of years from 1 to 120."];
      }
      const dob = factOf<string>(personOf(p, id)?.dateOfBirth);
      if (dob && isIsoDate(dob) && v["deathAge"] <= ageOn(dob, ctx.asOf)) {
        return ["survivorScenario: the age is not after the person's current age."];
      }
      return [];
    },
    apply(p, id, v) {
      needPerson(p, id).survivorScenario = {
        modelled: true,
        deathAge: { status: "known", value: (v as { deathAge: number }).deathAge },
      };
    },
    clear(p, id) {
      needPerson(p, id).survivorScenario = { modelled: "not_answered" };
    },
    setNone(p, id) {
      needPerson(p, id).survivorScenario = { modelled: false };
    },
  },
} as const satisfies Record<string, QuestionDef>;

export type QuestionId = keyof typeof QUESTION_DEFS;
export const QUESTIONS: Readonly<Record<QuestionId, QuestionDef>> = QUESTION_DEFS;

/** Every stage's question exists, and no question is asked twice. */
export function journeyProblems(journey: readonly JourneyStage[]): string[] {
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const s of journey) {
    for (const q of s.questions) {
      if (!(q in QUESTIONS)) problems.push(`Stage ${s.id} asks unknown question ${q}.`);
      if (seen.has(q)) problems.push(`Question ${q} is asked more than once.`);
      seen.add(q);
    }
  }
  return problems;
}

/* ------------------------------------------------------------------ */
/* Responses and applying an answer                                    */
/* ------------------------------------------------------------------ */

/** How one question stands. A value always wins over a stored mark. */
export function responseOf(
  questionId: QuestionId,
  p: HouseholdProfile,
  personId: PersonId | null,
  marks: AnswerMarks,
): QuestionResponse {
  const q = QUESTIONS[questionId];
  if (q.isNone?.(p, personId)) return "none";
  if (q.hasValue(p, personId)) return "answered";
  const mark = marks[answerKey(questionId, personId)];
  if (mark === "dont_know" && q.offers.dontKnow) return "dont_know";
  if (mark === "none" && q.offers.none && !q.isNone) return "none";
  return "not_answered";
}

export type ApplyResult =
  { ok: true; profile: HouseholdProfile; marks: AnswerMarks } | { ok: false; errors: string[] };

/**
 * Apply one answer to a copy of the profile and the marks. Nothing else in
 * the profile changes, except that a couple gains a blank second adult
 * (`newPersonId`) when it has only one.
 */
export function applyAnswer(
  profile: HouseholdProfile,
  marks: AnswerMarks,
  questionId: string,
  personId: PersonId | null,
  input: AnswerInput,
  ctx: AnswerContext & { newPersonId?: () => PersonId },
): ApplyResult {
  if (!(questionId in QUESTIONS)) return { ok: false, errors: [`No question ${questionId}.`] };
  const qid = questionId as QuestionId;
  const q = QUESTIONS[qid];
  if (q.scope === "person") {
    if (!profile.people.some((x) => x.id === personId)) {
      return {
        ok: false,
        errors: [`${qid}: ${String(personId)} is not a person in this household.`],
      };
    }
  } else if (personId != null) {
    return { ok: false, errors: [`${qid} is asked of the household, not of one person.`] };
  }
  const p = structuredClone(profile);
  const m: AnswerMarks = { ...marks };
  const key = answerKey(qid, personId);
  delete m[key];

  switch (input.kind) {
    case "dont_know":
      if (!q.offers.dontKnow)
        return { ok: false, errors: [`${qid} does not offer "I don't know".`] };
      q.clear(p, personId);
      m[key] = "dont_know";
      break;
    case "none":
      if (!q.offers.none) return { ok: false, errors: [`${qid} does not offer "none".`] };
      if (q.setNone) q.setNone(p, personId);
      else {
        q.clear(p, personId);
        m[key] = "none";
      }
      break;
    case "estimate": {
      if (!q.offers.estimate || !q.applyEstimate) {
        return { ok: false, errors: [`${qid} does not offer an estimate.`] };
      }
      if (!ctx.estimate) return { ok: false, errors: ["No estimator is available here."] };
      const r = ctx.estimate(qid, input.basis, p);
      if (!r.ok) return { ok: false, errors: [r.error] };
      q.applyEstimate(p, personId, r.annualAmount);
      break;
    }
    case "value": {
      const errors = q.validate(input.value, p, personId, ctx);
      if (errors.length > 0) return { ok: false, errors };
      q.apply(p, personId, input.value);
      if (qid === "household.relationship" && input.value !== "single" && p.people.length === 1) {
        if (!ctx.newPersonId)
          return { ok: false, errors: ["No id is available for a second adult."] };
        const partner = blankPerson(ctx.newPersonId());
        p.people.push(partner);
        p.employment.answerByPerson[partner.id] = "not_answered";
        p.pensions.answerByPerson[partner.id] = "not_answered";
      }
      break;
    }
    default:
      return { ok: false, errors: ["Not a recognisable answer."] };
  }
  return { ok: true, profile: p, marks: m };
}

/** The questions of a stage, one per person for a per-person question. */
export function questionRefs(
  stage: JourneyStage,
  p: HouseholdProfile,
): { questionId: QuestionId; personId: PersonId | null }[] {
  const refs: { questionId: QuestionId; personId: PersonId | null }[] = [];
  for (const questionId of stage.questions) {
    if (QUESTIONS[questionId].scope === "household") refs.push({ questionId, personId: null });
    else for (const person of p.people) refs.push({ questionId, personId: person.id });
  }
  return refs;
}

// Types re-exported for the screens that will use the journey.
export type {
  ProfileAccount,
  ProfileLiability,
  ProfileOtherIncome,
  ProfilePlannedExpense,
  ProfileRealProperty,
  ProfileWindfall,
};
