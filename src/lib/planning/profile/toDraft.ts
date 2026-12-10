/**
 * profileToDraft: the one mapping from a HouseholdProfile to the engine's
 * existing `PlanDraft` (issue #130).
 *
 * Total: every profile element is mapped to an engine input, carried in the
 * profile only, or reported as unmapped with a reason (`PROFILE_ELEMENTS`).
 * An unknown the engine requires becomes a named, blocking `MappingIssue` and
 * a missing (null) draft input, or the record is left out of the draft with
 * the issue naming it. It is never turned into zero.
 *
 * Imports only types and the pure age helpers from the engine; safe for
 * client code.
 */

import type {
  AccountInput,
  AccountType,
  BridgeSourceClass,
  ExpenseInput,
  HardAssetInput,
  JurisdictionKey,
  LiabilityInput,
  LumpSumInput,
  OtherIncomeInput,
  OwnerKey,
  PersonKey,
  PlanType,
  ProvinceKey,
} from "../types";
import { ageFromDob, effectiveCurrentAge } from "../ages";
import type { BridgeDraft, PersonDraft, PlanDraft } from "../draft";
import { annualizeEntered, factValue } from "./frequency";
import { ACCOUNT_TYPE_RULES, checkOwnership, RECORD_OWNERSHIP_RULES } from "./ownership";
import { engineSlots } from "./slots";
import { checkValues } from "./values";
import type {
  AnsweredList,
  CapitalAccumulationPlan,
  CollectionAnswer,
  DefinedBenefitPlan,
  EnteredAmount,
  Fact,
  HouseholdProfile,
  MappingIssue,
  Ownership,
  PersonId,
  PlanContribution,
  ProfileAccountType,
  ProfileMapping,
  ProfilePerson,
  Relationship,
} from "./types";

/**
 * Engine value for the jurisdiction key of an account type that has no
 * pension jurisdiction (TFSA, RRSP, RRIF, non-registered, cash). The engine
 * reads `juris` only for locked-in rules, so this has no legal meaning and is
 * never used for a type that carries a pension jurisdiction.
 */
export const ENGINE_JURISDICTION_PLACEHOLDER: JurisdictionKey = "ON";

/** The jurisdiction keys the engine knows. "OTHER" is not one of them. */
const ENGINE_JURISDICTIONS: readonly JurisdictionKey[] = [
  "ON",
  "FED",
  "AB",
  "MB",
  "NS",
  "NB",
  "BC",
  "QC",
  "SK",
];

class Issues {
  readonly list: MappingIssue[] = [];
  add(code: MappingIssue["code"], path: string, blocking: boolean, detail: string): void {
    this.list.push({ code, path, blocking, detail });
  }
  required(path: string, what: string): void {
    this.add(
      "REQUIRED_VALUE_UNKNOWN",
      path,
      true,
      `${what} is unknown; the engine input is left missing.`,
    );
  }
}

/** Annual figure from an entered amount, or null with a blocking issue. */
function annualOrNull(e: EnteredAmount, path: string, what: string, issues: Issues): number | null {
  const r = annualizeEntered(e);
  if (r.ok) return r.annual;
  if (r.reason === "UNKNOWN") issues.required(path, what);
  else
    issues.add(
      "FREQUENCY_NOT_ANNUALIZABLE",
      path,
      true,
      `${what} has a ${e.frequency} frequency, which is not annualized; the engine input is left missing.`,
    );
  return null;
}

/**
 * The named fields of a stored object, and nothing else it may hold. A field
 * the object does not have is left out, so what is copied reads back the same.
 */
function only<T extends object, K extends keyof T>(o: T, keys: readonly K[]): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const k of keys) if (Object.hasOwn(o, k)) out[k] = o[k];
  return out;
}

function requiredFact<T>(f: Fact<T>, path: string, what: string, issues: Issues): T | null {
  const v = factValue(f);
  if (v == null) issues.required(path, what);
  return v;
}

/**
 * The provinces the engine has tax tables for (taxYears.ts). The engine
 * refuses any other key outright. Its "CUSTOM" table is a made-up schedule for
 * its own use: no household lives there, so it is not a province of residence
 * either. Kept here because this module takes only types from the engine; a
 * test holds this list to the engine's own.
 */
export const ENGINE_TAX_PROVINCES: readonly ProvinceKey[] = ["ON", "BC", "AB"];

/**
 * The last year the engine has published tax tables for (taxYears.ts). A test
 * holds it to the engine's own constant.
 */
export const ENGINE_LATEST_TAX_YEAR = 2026;

/** The age by the end of whose year a registered plan has to be converted. */
const LATEST_CONVERSION_AGE = 71;

/**
 * The province of residence as the engine's tax key. A province the engine
 * has no tables for blocks the plan and its input is left missing: the engine
 * would refuse the key, and no other province's tax may stand in for it.
 */
function mapProvince(profile: HouseholdProfile, issues: Issues): ProvinceKey | null {
  const key = requiredFact(
    profile.provinceOfResidence,
    "provinceOfResidence",
    "Province of residence",
    issues,
  );
  if (key == null || ENGINE_TAX_PROVINCES.includes(key)) return key;
  issues.add(
    "UNMAPPED_PROVINCE",
    "provinceOfResidence",
    true,
    `The engine has no tax tables for "${key}". It has them for ${ENGINE_TAX_PROVINCES.join(", ")} only. The province is left missing; no other province's tax is used in its place.`,
  );
  return null;
}

/** The year of a yyyy-mm-dd calendar date, or null when the text is not one. */
function isoYear(text: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  const real =
    date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
  return real ? y : null;
}

/** The year of an ISO yyyy-mm-dd date fact, or null when it is unknown or unreadable. */
function yearOf(f: Fact<string>): number | null {
  const v = factValue(f);
  return typeof v === "string" ? isoYear(v) : null;
}

/**
 * Where the engine starts this person's timeline: their age in the first
 * projection year, and that calendar year. Both come from today's date, as
 * the engine takes them: normalization (draft.ts) reads the age from the date
 * of birth on today's date, or else the recorded age, and the projection
 * starts in today's calendar year. Any check about which years the engine
 * will pay an income in must use exactly these, not a range of possible
 * ages. Null when no age can be established (reported separately).
 */
function engineStart(p: ProfilePerson, asOf: Date): { age: number; year: number } | null {
  const age = effectiveCurrentAge(factValue(p.dateOfBirth), factValue(p.ageAtEntry), asOf);
  return age == null ? null : { age, year: asOf.getFullYear() };
}

/**
 * The engine's retirement age for a person who has already stopped working.
 *
 * The engine has no such state. Its sentinel 999 means that no retirement age
 * was given, and it behaves as never retiring: a bridge is never paid, the
 * household is treated as still working (so current spending is used for
 * life and the retirement target never takes over), and a locked-in account
 * never converts. Existing plans record a retired person the other way, with
 * a retirement age that is not after their current age, and that is what
 * this returns: the youngest the person can be in the plan's tax year. It
 * comes from stored facts only, so it does not change as birthdays pass. It
 * is capped at the person's age today for a plan whose tax year is still
 * ahead, and is never 0, which the engine reads as 999. Null when no age can
 * be established (reported separately).
 */
function retiredAge(profile: HouseholdProfile, p: ProfilePerson, asOf: Date): number | null {
  const start = engineStart(p, asOf);
  if (!start) return null;
  const dob = factValue(p.dateOfBirth);
  const birthYear = ageFromDob(dob, asOf) == null ? null : yearOf(p.dateOfBirth);
  const stored =
    birthYear != null ? profile.planning.taxYear - birthYear - 1 : factValue(p.ageAtEntry);
  return Math.max(1, Math.min(stored ?? start.age, start.age));
}

/** A plan contribution as a figure for one year, or null when it is not known. */
function annualContribution(c: Fact<PlanContribution>, annualPay: number | null): number | null {
  const v = factValue(c);
  if (v == null) return null;
  if (v.basis === "amount") {
    const r = annualizeEntered(v.amount);
    return r.ok ? r.annual : null;
  }
  const percent = factValue(v.percent);
  if (percent == null) return null;
  if (percent === 0) return 0;
  return annualPay == null ? null : (percent / 100) * annualPay;
}

/** Whether a plan contribution is a recorded zero, something else, or unknown. */
function contributionState(c: Fact<PlanContribution>): "zero" | "nonzero" | "unknown" {
  const v = factValue(c);
  if (v == null) return "unknown";
  const n = v.basis === "amount" ? factValue(v.amount.amount) : factValue(v.percent);
  if (n == null) return "unknown";
  return n === 0 ? "zero" : "nonzero";
}

function checkCollection(
  name: string,
  answer: CollectionAnswer,
  count: number,
  issues: Issues,
): void {
  if (answer === "has_none" && count > 0) {
    issues.add(
      "COLLECTION_ANSWER_INCONSISTENT",
      name,
      true,
      `${name} is answered "has none" but lists ${count} item(s).`,
    );
  } else if (answer === "has_some" && count === 0) {
    issues.add(
      "COLLECTION_ANSWER_INCONSISTENT",
      name,
      true,
      `${name} is answered "has some" but lists nothing.`,
    );
  } else if (answer === "not_answered") {
    // Every collection feeds the projection: income, assets, debts, spending.
    // "Not answered" is not "none", so the plan is not complete without it.
    issues.add(
      "COLLECTION_NOT_ANSWERED",
      name,
      true,
      `${name} has not been answered; "none" must be said, not assumed.`,
    );
  }
}

/** Engine owner for an ownership, or null when the engine cannot represent it. */
function engineOwner(
  o: Ownership,
  slotOf: ReadonlyMap<PersonId, PersonKey>,
  allowJoint: boolean,
): OwnerKey | null {
  if (o.kind === "individual") return slotOf.get(o.ownerId) ?? null;
  if (o.kind === "spousal") return slotOf.get(o.annuitantId) ?? null;
  if (!allowJoint || o.ownerIds.length !== 2) return null;
  const slots = new Set(o.ownerIds.map((id) => slotOf.get(id)));
  return slots.has("A") && slots.has("B") ? "JOINT" : null;
}

/** Every relationship, which is every plan type the engine has. */
const RELATIONSHIPS: Record<Relationship, true> = {
  single: true,
  married: true,
  commonlaw: true,
  partners: true,
};

/** Every source class the engine knows for a bridge benefit. */
const BRIDGE_SOURCE_CLASSES: Record<BridgeSourceClass, true> = {
  RPP_BRIDGE: true,
  RPP_LIFETIME: true,
  RCA: true,
  SERP: true,
  NONREG: true,
  OTHER: true,
};

function relationshipToPlanType(
  profile: HouseholdProfile,
  twoSlots: boolean,
  issues: Issues,
): PlanType {
  const r = factValue(profile.relationship);
  if (r == null) {
    issues.add(
      "RELATIONSHIP_UNKNOWN",
      "relationship",
      true,
      twoSlots
        ? 'The relationship is unknown. The draft carries "partners" (no spousal treatment) only as a placeholder; it must not be run as a complete plan.'
        : 'The relationship is unknown. With one adult the draft is a one-person ("single") plan.',
    );
    return twoSlots ? "partners" : "single";
  }
  // A stored value is only known to be a string. The engine gives spousal
  // treatment (pension splitting, the CPP survivor's pension) to any plan
  // type that is neither "single" nor "partners", so a value it does not know
  // must not reach it.
  if (!Object.hasOwn(RELATIONSHIPS, r)) {
    issues.add(
      "VALUE_NOT_USABLE",
      "relationship",
      true,
      `The relationship is recorded as "${String(r)}", which is not one the engine has (${Object.keys(RELATIONSHIPS).join(", ")}). The draft carries ${twoSlots ? '"partners" (no spousal treatment)' : '"single"'} only as a placeholder.`,
    );
    return twoSlots ? "partners" : "single";
  }
  if ((r === "single") === twoSlots) {
    issues.add(
      "RELATIONSHIP_INCONSISTENT_WITH_PEOPLE",
      "relationship",
      true,
      `The relationship "${r}" does not match the ${twoSlots ? "two" : "one"} adult(s) mapped to the engine.`,
    );
  }
  return r;
}

/* ------------------------------------------------------------------ */
/* People                                                              */
/* ------------------------------------------------------------------ */

/**
 * A person's answer from an answer table, read from the table's own entries
 * only. A plain object also answers names every object has ("constructor",
 * "toString", "__proto__"...), and such a value is not an answer: a person
 * with no entry of their own has not answered, whatever their id (issue #158).
 */
function ownAnswer(
  table: Readonly<Record<string, CollectionAnswer>>,
  id: string,
): CollectionAnswer {
  return Object.prototype.hasOwnProperty.call(table, id)
    ? (table[id] ?? "not_answered")
    : "not_answered";
}

/**
 * True for an id that is the name of something every object has. The engine
 * keeps balances and results in plain tables keyed by id, where such a name
 * reads as an existing entry before anything is stored under it (issue #158).
 */
function isInheritedName(id: string): boolean {
  return id in Object.prototype;
}

function mapEmploy(
  profile: HouseholdProfile,
  p: ProfilePerson,
  issues: Issues,
  asOf: Date,
): number | null {
  const path = `employment[${p.id}]`;
  const answer = ownAnswer(profile.employment.answerByPerson, p.id);
  const items = profile.employment.items.filter((e) => e.earnerId === p.id);
  checkCollection(path, answer, items.length, issues);
  if (answer === "not_answered") return null;
  let total = 0;
  let missing = false;
  for (const e of items) {
    const ep = `employment[${e.id}]`;
    if (e.kind !== "employee") {
      // Owner decision of 2026-12-08: income the engine cannot model blocks
      // the plan. The person's employment input is left missing, so it can
      // never read as zero income or as a complete figure.
      issues.add(
        "UNMAPPED_EMPLOYMENT_KIND",
        ep,
        true,
        `${e.kind === "self_employed" ? "Self-employment" : "Income as an incorporated owner"} has no engine model. The person's employment income is left missing; it is never mapped as zero or as a partial total.`,
      );
      missing = true;
      continue;
    }
    const a = annualOrNull(e.grossPay, `${ep}.grossPay`, "Employee gross pay", issues);
    if (a == null) missing = true;
    else total += a;
    checkEmployeeRecord(p, e, ep, issues, asOf);
  }
  return missing ? null : total;
}

/**
 * Facts about a job that the engine does not take as inputs but assumes:
 * that the earnings are pensionable and insurable (issue #129), that the job
 * has already started, and that it lasts until retirement. A stated fact that
 * differs, or a premium fact nobody stated, blocks the plan.
 */
function checkEmployeeRecord(
  p: ProfilePerson,
  e: HouseholdProfile["employment"]["items"][number],
  ep: string,
  issues: Issues,
  asOf: Date,
): void {
  for (const [key, what] of [
    ["pensionable", "pensionable for CPP"],
    ["insurable", "insurable for EI"],
  ] as const) {
    const v = factValue(e[key]);
    if (v == null) issues.required(`${ep}.${key}`, `Whether these earnings are ${what}`);
    else if (!v) {
      issues.add(
        "ENGINE_ASSUMPTION_NOT_MET",
        `${ep}.${key}`,
        true,
        `These earnings are recorded as not ${what}. The engine charges CPP contributions and EI premiums on all employment income, so it would deduct premiums that are not owed.`,
      );
    }
  }
  // A date that is recorded but cannot be read is not an unknown date: the
  // years of pay could not be checked against it, so it blocks.
  for (const [key, what] of [
    ["start", "start"],
    ["expectedEnd", "expected end"],
  ] as const) {
    const v = factValue(e[key]);
    if (v != null && yearOf(e[key]) == null) {
      issues.add(
        "VALUE_NOT_USABLE",
        `${ep}.${key}`,
        true,
        `This job's ${what} is recorded as "${String(v)}", which is not a calendar date (yyyy-mm-dd), so the years the engine pays this income in cannot be checked against it.`,
      );
    }
  }
  const start = engineStart(p, asOf);
  if (!start) return;
  const startYear = yearOf(e.start);
  if (startYear != null && startYear > start.year) {
    issues.add(
      "ENGINE_ASSUMPTION_NOT_MET",
      `${ep}.start`,
      true,
      `This job starts in ${startYear}. The engine pays employment income from the first year of the projection (${start.year}), so it would count income not yet earned.`,
    );
  }
  const endYear = yearOf(e.expectedEnd);
  if (endYear != null && p.retirement.status === "planned") {
    const retAge = factValue(p.retirement.age);
    // The engine pays employment income in every year the person is younger
    // than the retirement age, counting from their age in the first year.
    const lastPaidYear = retAge == null ? null : start.year + retAge - start.age - 1;
    if (lastPaidYear != null && endYear < lastPaidYear) {
      issues.add(
        "ENGINE_ASSUMPTION_NOT_MET",
        `${ep}.expectedEnd`,
        true,
        `This job is expected to end in ${endYear}, before the planned retirement at age ${retAge}. The engine pays employment income through ${lastPaidYear}, so it would count income after the job ends.`,
      );
    }
  }
}

const EMPTY_BRIDGE: BridgeDraft = { amt: 0, end: null };

function mapPensions(
  profile: HouseholdProfile,
  p: ProfilePerson,
  issues: Issues,
  retAge: number | null,
  asOf: Date,
): { pen: PersonDraft["pen"]; bridge: BridgeDraft } {
  const path = `pensions[${p.id}]`;
  const answer = ownAnswer(profile.pensions.answerByPerson, p.id);
  const items = profile.pensions.items.filter((w) => w.memberId === p.id);
  checkCollection(path, answer, items.length, issues);
  for (const w of items) {
    if (w.kind !== "defined_benefit") reportCapitalPlan(profile, w, issues, retAge);
  }
  if (answer === "not_answered") {
    return { pen: { amt: null, age: null }, bridge: { amt: null, end: null } };
  }
  const dbs = items.filter((w): w is DefinedBenefitPlan => w.kind === "defined_benefit");
  if (dbs.length === 0) return { pen: { amt: 0, age: null }, bridge: EMPTY_BRIDGE };
  if (dbs.length > 1) {
    issues.add(
      "MULTIPLE_DB_PENSIONS",
      path,
      true,
      `${dbs.length} defined-benefit pensions are recorded; the engine models one per person. None is merged; the pension input is left missing.`,
    );
    return { pen: { amt: null, age: null }, bridge: { amt: null, end: null } };
  }
  const db = dbs[0]!;
  const dp = `pensions[${db.id}]`;
  // The engine increases a pension with the plan's inflation in every year
  // after it starts. Any other indexation would be overstated, and an unknown
  // one must not be read as full indexation.
  const indexation = factValue(db.indexation);
  if (indexation == null) issues.required(`${dp}.indexation`, "Pension indexation");
  else if (indexation !== "full_cpi") {
    issues.add(
      "ENGINE_ASSUMPTION_NOT_MET",
      `${dp}.indexation`,
      true,
      `This pension's indexation is recorded as "${indexation}". The engine increases every pension fully with inflation after it starts, so it would overstate this one in later years.`,
    );
  }
  // The engine pays a survivor the plan-wide share of the member's pension.
  // That matters only when the member's early death is modelled.
  if (p.survivorScenario.modelled === true) {
    const form = factValue(db.survivorForm);
    if (form == null) issues.required(`${dp}.survivorForm`, "Survivor form of the pension");
    else {
      const share = form.kind === "single_life" ? 0 : form.survivorPercent / 100;
      const planShare = profile.planning.survivorPensionShare;
      if (Math.abs(share - planShare) > 1e-9) {
        issues.add(
          "ENGINE_ASSUMPTION_NOT_MET",
          `${dp}.survivorForm`,
          true,
          `This pension pays a survivor ${Math.round(share * 100)}% and the plan assumes ${Math.round(planShare * 100)}% for every pension. With the member's death modelled, the survivor's income would be misstated.`,
        );
      }
      // From the modelled death on, the engine pays the survivor the plan's
      // share of the pension, from the age the member would have started it.
      // It knows nothing of a guarantee period, during which the full pension
      // continues, or of what a plan pays when a member dies before the
      // pension has started.
      const death = factValue(p.survivorScenario.deathAge);
      const startsAt = factValue(db.atAge);
      const guarantee = form.guaranteeYears ?? 0;
      if (death != null && startsAt != null) {
        if (death < startsAt) {
          issues.add(
            "ENGINE_ASSUMPTION_NOT_MET",
            `${dp}.survivorForm`,
            true,
            `The death modelled at age ${death} comes before this pension starts at age ${startsAt}. What a plan pays on a death before retirement is not modelled: the engine would pay the survivor a share of the pension from the age the member would have started it.`,
          );
        } else if (guarantee > 0 && death < startsAt + guarantee) {
          issues.add(
            "ENGINE_ASSUMPTION_NOT_MET",
            `${dp}.survivorForm`,
            true,
            `This pension is guaranteed for ${guarantee} years from age ${startsAt}, and the death modelled at age ${death} falls inside that period. The engine has no guarantee period: it would reduce the pension to the survivor's share at once.`,
          );
        }
      }
    }
  }
  // A member's own contributions come out of pay and are deductible (ITA
  // s.147.2(4)). The engine has no input for them. They exist only while the
  // member is paid, so the fact matters only beside employment income.
  if (profile.employment.items.some((e) => e.earnerId === p.id)) {
    const member = contributionState(db.memberContribution);
    if (member === "unknown") {
      issues.required(`${dp}.memberContribution`, "The member's contribution to the pension plan");
    } else if (member === "nonzero") {
      issues.add(
        "ENGINE_ASSUMPTION_NOT_MET",
        `${dp}.memberContribution`,
        true,
        "The member contributes to this pension plan. The engine does not take those contributions out of pay or deduct them from income (ITA s.147.2(4)), so it would overstate both this person's spending money and their tax.",
      );
    }
  }
  issues.add(
    "UNMAPPED_ELEMENT",
    dp,
    false,
    "The pension's jurisdiction is carried in the profile; it does not affect the pension income the engine projects.",
  );
  const pen = {
    amt: annualOrNull(db.pension, `${dp}.pension`, "Defined-benefit pension amount", issues),
    age: requiredFact(db.atAge, `${dp}.atAge`, "Defined-benefit pension start age", issues),
  };
  if (!db.bridge) return { pen, bridge: EMPTY_BRIDGE };
  let sourceClass = factValue(db.bridge.sourceClass);
  if (sourceClass != null && !Object.hasOwn(BRIDGE_SOURCE_CLASSES, sourceClass)) {
    issues.add(
      "VALUE_NOT_USABLE",
      `${dp}.bridge.sourceClass`,
      true,
      `The bridge's source is recorded as "${String(sourceClass)}", which is not one the engine has (${Object.keys(BRIDGE_SOURCE_CLASSES).join(", ")}). It is left out of the draft.`,
    );
    sourceClass = null;
  }
  const bridge: BridgeDraft = {
    amt: annualOrNull(db.bridge.amount, `${dp}.bridge.amount`, "Bridge amount", issues),
    end: requiredFact(db.bridge.endAge, `${dp}.bridge.endAge`, "Bridge end age", issues),
    ...(sourceClass
      ? {
          sourceClass,
          eligibleAffirmed: sourceClass === "RPP_LIFETIME" && db.bridge.eligibleAffirmed,
        }
      : {}),
  };
  // A bridge is paid with the pension, from the pension's start until the
  // bridge ends. The engine pays it from the retirement age instead. The two
  // have to give the same first year.
  const start = engineStart(p, asOf);
  if (start && retAge != null && pen.age != null && bridge.amt != null && bridge.amt > 0) {
    const enginePaysFrom = Math.max(retAge, start.age);
    const payableFrom = Math.max(pen.age, start.age);
    const ends = bridge.end ?? 65;
    if (enginePaysFrom !== payableFrom && Math.min(enginePaysFrom, payableFrom) < ends) {
      issues.add(
        "ENGINE_ASSUMPTION_NOT_MET",
        `${dp}.bridge`,
        true,
        `The pension starts at age ${pen.age} and the person's retirement age in the engine is ${retAge}. The engine pays a bridge from the retirement age, so it would pay this one from age ${enginePaysFrom} when it is payable from age ${payableFrom}.`,
      );
    }
  }
  return { pen, bridge };
}

/**
 * A workplace savings plan reaches the engine only as its linked account's
 * balance and contribution flow, and the engine pays every contribution to an
 * account out of the household's own cash. So:
 * - without a linked account the plan's money would be left out;
 * - a member's contribution needs the linked account to carry it as a flow;
 * - an employer's contribution cannot be represented at all. Inside the flow
 *   it would be taken from the household's spending money, and outside it the
 *   money would be missing from the household's savings.
 * A contribution that is unknown is never read as none. (That the engine
 * gives no deduction for a contribution to a pension plan is reported on the
 * account that carries the flow.)
 */
const PLAN_ACCOUNT_TYPES: Record<CapitalAccumulationPlan["kind"], readonly ProfileAccountType[]> = {
  defined_contribution: ["DC_PENSION"],
  group_rrsp: ["GROUP_RRSP", "RRSP"],
  dpsp: ["DPSP"],
};

function reportCapitalPlan(
  profile: HouseholdProfile,
  w: CapitalAccumulationPlan,
  issues: Issues,
  retAge: number | null,
): void {
  const path = `pensions[${w.id}]`;
  if (!Object.hasOwn(PLAN_ACCOUNT_TYPES, w.kind)) {
    issues.add(
      "UNMAPPED_WORKPLACE_PLAN",
      path,
      true,
      `Plan kind "${String(w.kind)}" is not recognised, so the plan is left out of the projection.`,
    );
    return;
  }
  const linked = w.accountId ? profile.accounts.items.find((a) => a.id === w.accountId) : undefined;
  // One account holds one plan's money. Two plans naming the same account
  // would each count its whole contribution flow as their own.
  if (
    linked &&
    profile.pensions.items.some(
      (x) => x !== w && x.kind !== "defined_benefit" && x.accountId === w.accountId,
    )
  ) {
    issues.add(
      "CONTRADICTORY_INFORMATION",
      `${path}.accountId`,
      true,
      "More than one workplace plan is linked to this account. Each would count the account's contribution flow as its own, so the plans' contributions would be counted once between them.",
    );
  }
  // The engine applies an account's contributions, room and deduction to the
  // account's owner. A plan linked to someone else's account, or to an
  // account of another kind, would have them applied to the wrong person or
  // under the wrong rules.
  if (linked) {
    // Stored ownership is checked for shape by `mapAccounts`, not by the
    // parser, so it is read defensively here.
    const o = linked.ownership as Ownership | null | undefined;
    const owner =
      o == null || typeof o !== "object"
        ? null
        : o.kind === "individual"
          ? o.ownerId
          : o.kind === "spousal"
            ? o.annuitantId
            : null;
    const kinds = PLAN_ACCOUNT_TYPES[w.kind];
    if (owner !== w.memberId) {
      issues.add(
        "CONTRADICTORY_INFORMATION",
        `${path}.accountId`,
        true,
        "The plan's linked account does not belong to the plan's member. The engine would apply the contributions, the room and the deduction to the account's owner.",
      );
    } else if (!kinds.includes(linked.type)) {
      issues.add(
        "CONTRADICTORY_INFORMATION",
        `${path}.accountId`,
        true,
        `The plan is recorded as ${w.kind} and its linked account is a ${linked.type} account. The engine would treat the plan's money by the account's rules.`,
      );
    }
    // The engine takes its locked-in and unlocking rules from the account's
    // pension jurisdiction. A plan that records a different one says two
    // things about the same money.
    const planJurisdiction = w.jurisdiction ? factValue(w.jurisdiction) : null;
    const accountJurisdiction = linked.pensionJurisdiction
      ? factValue(linked.pensionJurisdiction)
      : null;
    if (
      planJurisdiction != null &&
      accountJurisdiction != null &&
      planJurisdiction !== accountJurisdiction
    ) {
      issues.add(
        "CONTRADICTORY_INFORMATION",
        `${path}.jurisdiction`,
        true,
        `The plan records pension jurisdiction ${planJurisdiction} and its linked account records ${accountJurisdiction}. The engine would apply the account's rules.`,
      );
    }
  }
  const member = contributionState(w.employeeContribution);
  const employer = contributionState(w.employerContribution);
  if (member === "unknown") {
    issues.required(`${path}.employeeContribution`, "The member's contribution to the plan");
  }
  if (employer === "unknown") {
    issues.required(`${path}.employerContribution`, "The employer's contribution to the plan");
  }
  // The engine uses the linked account's contribution flow, so that flow has
  // to be the member's contribution the plan records: none where the plan
  // records one would leave the saving out, and a different figure means the
  // profile says two things and the projection would follow only one.
  const pay = profile.employment.items
    .filter((e) => e.earnerId === w.memberId && e.kind === "employee")
    .map((e) => annualizeEntered(e.grossPay));
  const annualPay = pay.every((r) => r.ok)
    ? pay.reduce((t, r) => t + (r.ok ? r.annual : 0), 0)
    : null;
  const stated = annualContribution(w.employeeContribution, annualPay);
  const flowAmount = linked?.contributions ? annualizeEntered(linked.contributions.amount) : null;
  const flow = flowAmount == null ? 0 : flowAmount.ok ? flowAmount.annual : null;
  const flowMissing = linked != null && stated != null && stated !== 0 && flow === 0;
  const leftOut = linked == null || flowMissing;
  issues.add(
    "UNMAPPED_WORKPLACE_PLAN",
    path,
    leftOut,
    linked == null
      ? "The plan has no linked account in the profile, so its money and contributions would be left out of the projection."
      : flowMissing
        ? "The plan records a contribution by the member and its linked account has no contribution flow, so the member's contributions would be left out of the projection."
        : "The plan's contribution formula is carried in the profile; the engine uses the linked account's balance and contribution flow.",
  );
  // A member's contribution to a workplace plan comes out of pay, so it is
  // made in exactly the years the member is paid: the engine pays employment
  // income while the member is younger than the retirement age, and applies
  // the account's flow while the owner is no older than its end age.
  if (linked?.contributions && stated != null && stated > 0 && !flowMissing) {
    const employed = profile.employment.items.some(
      (e) => e.earnerId === w.memberId && e.kind === "employee",
    );
    const endFact = linked.contributions.toAge;
    const end = endFact ? factValue(endFact) : 0;
    if (!employed) {
      issues.add(
        "CONTRADICTORY_INFORMATION",
        `${path}.employeeContribution`,
        true,
        "The plan records a contribution by the member, which comes out of pay, and no employment is recorded for them.",
      );
    } else if (retAge != null && end != null && end !== retAge - 1) {
      issues.add(
        "ENGINE_ASSUMPTION_NOT_MET",
        `${path}.employeeContribution`,
        true,
        `The member's last year of pay in the engine is at age ${retAge - 1}, and the linked account's contributions ${end === 0 ? "have no end age" : `end at age ${end}`}. The engine follows the account, so it would apply the plan's contributions in years without pay, or miss years with it.`,
      );
    }
  }
  if (
    linked != null &&
    stated != null &&
    flow != null &&
    !flowMissing &&
    Math.abs(stated - flow) > 0.5
  ) {
    issues.add(
      "CONTRADICTORY_INFORMATION",
      `${path}.employeeContribution`,
      true,
      `The plan records the member contributing ${Math.round(stated)} a year, and its linked account records ${Math.round(flow)} a year going in. The engine would use the account's figure.`,
    );
  }
  if (employer === "nonzero") {
    issues.add(
      "ENGINE_ASSUMPTION_NOT_MET",
      `${path}.employerContribution`,
      true,
      "The employer contributes to this plan. The engine pays every contribution to an account out of the household's own cash and has no employer contribution: counted in the account's contributions this money would be taken from the household's spending money, and left out it would be missing from their savings.",
    );
  }
  const matching = w.matching ? factValue(w.matching) : null;
  if (matching && factValue(matching.matchRate) !== 0) {
    issues.add(
      "UNMAPPED_EMPLOYER_MATCHING",
      `${path}.matching`,
      true,
      "Employer matching has no engine model. Matched money is an employer contribution, which the engine can only take from the household's own cash or leave out.",
    );
  }
}

function mapPerson(
  profile: HouseholdProfile,
  p: ProfilePerson,
  slot: PersonKey,
  issues: Issues,
  asOf: Date,
): PersonDraft {
  const path = `people[${p.id}]`;
  const dob = factValue(p.dateOfBirth);
  const curAge = factValue(p.ageAtEntry);
  // Normalization (draft.ts) takes the age from a usable date of birth and
  // otherwise needs a usable whole-year age; with neither it refuses the
  // plan. A recorded date of birth that is not usable is never set aside in
  // favour of the age: it is a wrong fact about the person, and it blocks.
  if (dob == null && curAge == null) issues.required(`${path}.dateOfBirth`, "Date of birth");
  else if (dob != null && ageFromDob(dob, asOf) == null) {
    issues.add(
      "VALUE_NOT_USABLE",
      `${path}.dateOfBirth`,
      true,
      `The date of birth "${dob}" is not a calendar date that gives an age from 0 to 120, so the person's age cannot be established.`,
    );
  } else if (dob == null && effectiveCurrentAge(null, curAge, asOf) == null) {
    issues.add(
      "VALUE_NOT_USABLE",
      `${path}.ageAtEntry`,
      true,
      `The recorded age (${String(curAge)}) is not a whole number of years from 0 to 120, so the person's age cannot be established.`,
    );
  }

  let retAge: number | null;
  if (p.retirement.status === "retired_or_not_working") retAge = retiredAge(profile, p, asOf);
  else if (p.retirement.status === "planned")
    retAge = requiredFact(p.retirement.age, `${path}.retirement.age`, "Retirement age", issues);
  else {
    issues.required(`${path}.retirement`, "Retirement plan");
    retAge = null;
  }
  // Employment the engine would drop because the person's retirement says
  // otherwise.
  if (profile.employment.items.some((e) => e.earnerId === p.id)) {
    const start = engineStart(p, asOf);
    if (p.retirement.status === "retired_or_not_working") {
      issues.add(
        "CONTRADICTORY_INFORMATION",
        `${path}.retirement`,
        true,
        "The person is recorded as retired or not working and also has employment recorded. The engine pays employment income only before retirement, so it would leave that income out.",
      );
    } else if (retAge != null && start && retAge <= start.age) {
      issues.add(
        "CONTRADICTORY_INFORMATION",
        `${path}.retirement.age`,
        true,
        `The planned retirement age (${retAge}) is not after the person's current age (${start.age}) and employment is recorded. The engine would leave that income out.`,
      );
    }
  }

  // Not modelled is the engine's explicit 0. Not answered stays missing (null):
  // the engine does not require a survivor scenario, so there is no issue.
  const sv = p.survivorScenario;
  const deathAge =
    sv.modelled === true
      ? requiredFact(
          sv.deathAge,
          `${path}.survivorScenario.deathAge`,
          "Survivor-scenario death age",
          issues,
        )
      : sv.modelled === false
        ? 0
        : null;
  if (sv.modelled === true) {
    const start = engineStart(p, asOf);
    if (profile.people.length < 2) {
      issues.add(
        "ENGINE_ASSUMPTION_NOT_MET",
        `${path}.survivorScenario`,
        true,
        "A survivor scenario needs two adults. For one adult the engine ignores the death age, so the plan would run to its end as if no death were modelled.",
      );
    } else if (deathAge != null && start && deathAge <= start.age) {
      issues.add(
        "CONTRADICTORY_INFORMATION",
        `${path}.survivorScenario.deathAge`,
        true,
        `The death age modelled (${deathAge}) is not after the person's current age (${start.age}). The engine would treat the person as having died before the plan starts.`,
      );
    }
  }

  // The engine pays a benefit from the stated start age, whatever it is, and
  // only limits the adjustment factor to the legal range. A CPP retirement
  // pension cannot start before 60, nor OAS before 65.
  const EARLIEST_START = { cpp: 60, oas: 65 } as const;
  const benefit = (b: ProfilePerson["cpp"], name: "cpp" | "oas") => {
    const age = requiredFact(
      b.startAge,
      `${path}.${name}.startAge`,
      `${name.toUpperCase()} start age`,
      issues,
    );
    if (age != null && !(age >= EARLIEST_START[name])) {
      issues.add(
        "VALUE_NOT_USABLE",
        `${path}.${name}.startAge`,
        true,
        `${name.toUpperCase()} cannot start before age ${EARLIEST_START[name]}. The engine would pay it from age ${age}.`,
      );
    }
    return {
      amt: annualOrNull(
        b.entitlementAt65,
        `${path}.${name}.entitlementAt65`,
        `${name.toUpperCase()} entitlement`,
        issues,
      ),
      age,
    };
  };

  if (p.room.fhsa.amount.status !== "unknown") {
    issues.add(
      "UNMAPPED_ELEMENT",
      `${path}.room.fhsa`,
      false,
      "FHSA room has no engine model and is carried in the profile.",
    );
  }

  const { pen, bridge } = mapPensions(profile, p, issues, retAge, asOf);
  return {
    id: slot,
    firstName: p.firstName,
    lastName: p.lastName,
    dob,
    curAge,
    retAge,
    employ: mapEmploy(profile, p, issues, asOf),
    deathAge,
    cpp: benefit(p.cpp, "cpp"),
    oas: benefit(p.oas, "oas"),
    pen,
    bridge,
    ...(p.gender ? { gender: p.gender } : {}),
    tfsaRoom: factValue(p.room.tfsa.amount),
    rrspRoom: factValue(p.room.rrspContributionRoom.amount),
    rrspDeductionLimitOpen: factValue(p.room.rrspDeductionLimit.amount),
    rrspUndeductedContributions: factValue(p.room.rrspUndeductedContributions.amount),
    pensionAdjustment: factValue(p.room.pensionAdjustment.amount),
  };
}

/* ------------------------------------------------------------------ */
/* Accounts and records                                                */
/* ------------------------------------------------------------------ */

function mapAccounts(
  profile: HouseholdProfile,
  slotOf: ReadonlyMap<PersonId, PersonKey>,
  personIds: ReadonlySet<PersonId>,
  issues: Issues,
  asOf: Date,
  people: readonly PersonDraft[],
): AccountInput[] {
  const list = profile.accounts;
  checkCollection("accounts", list.answer, list.items.length, issues);
  const out: AccountInput[] = [];
  /** The age today of the person whose timeline the engine reads an account's flows on. */
  const timelineAge = (owner: OwnerKey): number | null => {
    const slot = owner === "JOINT" ? "A" : owner;
    const person = profile.people.find((x) => slotOf.get(x.id) === slot);
    return person ? (engineStart(person, asOf)?.age ?? null) : null;
  };
  for (const a of list.items) {
    const path = `accounts[${a.id}]`;
    const rule = ACCOUNT_TYPE_RULES[a.type];
    if (!rule) {
      issues.add(
        "UNMAPPED_ACCOUNT_TYPE",
        path,
        true,
        `Account type "${String(a.type)}" is not recognised.`,
      );
      continue;
    }
    const own = checkOwnership(a.ownership, rule.ownership, personIds, path);
    if (!own.ok) {
      issues.list.push(own.issue);
      continue;
    }
    if (!rule.engineType) {
      // Left out of the projection. That blocks the plan when it changes the
      // result: any contribution or withdrawal flow, or a balance that is the
      // person's own to retire on and is not a recorded zero.
      const hasFlow = a.contributions != null || a.scheduledWithdrawals != null;
      const balanceMatters = rule.omittedBalanceMatters !== false && factValue(a.balance) !== 0;
      const material = hasFlow || balanceMatters;
      issues.add(
        "UNMAPPED_ACCOUNT_TYPE",
        path,
        material,
        material
          ? `${rule.unmappedReason} The account is left out of the projection${hasFlow ? ", with its contributions or withdrawals" : ""}, which would misstate the household's ${balanceMatters ? "assets" : "cash flow"}.`
          : `${rule.unmappedReason} The account is carried in the profile and does not affect the retirement projection.`,
      );
      continue;
    }
    const owner = engineOwner(own.ownership, slotOf, rule.ownership === "joint_allowed");
    if (!owner) {
      issues.add(
        "OWNERSHIP_NOT_REPRESENTABLE",
        `${path}.ownership`,
        true,
        "The engine cannot represent this ownership (an owner outside the two mapped adults, or a joint owner set other than both of them). The account is not mapped.",
      );
      continue;
    }
    if (own.ownership.kind === "spousal") {
      if (a.contributions) {
        // ITA s.146(5.1): the contributor deducts spousal premiums, within the
        // contributor's own RRSP deduction limit. The engine places an
        // account's contributions on its owner's room and deduction, which
        // here would be the annuitant's: the wrong person's tax and room.
        issues.add(
          "SPOUSAL_CONTRIBUTION_NOT_MODELLED",
          `${path}.contributions`,
          true,
          "Contributions to a spousal RRSP are deducted by the contributor, within the contributor's own RRSP deduction limit (ITA s.146(5.1)). The engine can only apply them to the annuitant's room and deduction, so the account is not mapped.",
        );
        continue;
      }
      issues.add(
        "SPOUSAL_ATTRIBUTION_NOT_MODELLED",
        path,
        false,
        "Mapped as the annuitant's RRSP. Attribution of withdrawals to the contributor (ITA s.146(8.3)) is not modelled; the contributor is carried in the profile.",
      );
    }

    let ok = true;
    const bal = requiredFact(a.balance, `${path}.balance`, "Account balance", issues);
    if (bal == null) ok = false;
    let acb: number | null;
    if (rule.engineType === "NONREG") {
      acb = factValue(a.costBase);
      if (acb == null) {
        issues.required(`${path}.costBase`, "Adjusted cost base");
        ok = false;
      }
    } else {
      // A registered plan has no cost base for tax, and the engine reads `acb`
      // for tax only on non-registered accounts. The engine's required field
      // is filled from the placeholder alone, never from a household fact, so
      // no unknown is turned into a number here.
      acb = a.model.engineCostBasePlaceholder ?? 0;
      if (a.costBase != null) {
        issues.add(
          "UNMAPPED_ELEMENT",
          `${path}.costBase`,
          false,
          "A cost base has no tax use for a registered account. It is carried in the profile and is not passed to the engine.",
        );
      }
    }

    let juris: JurisdictionKey;
    if (rule.hasPensionJurisdiction) {
      const j = a.pensionJurisdiction ? factValue(a.pensionJurisdiction) : null;
      if (j == null) {
        issues.required(`${path}.pensionJurisdiction`, "Pension jurisdiction");
        ok = false;
        juris = ENGINE_JURISDICTION_PLACEHOLDER; // never emitted: the account is skipped
      } else if (!ENGINE_JURISDICTIONS.includes(j as JurisdictionKey)) {
        issues.add(
          "UNMAPPED_ELEMENT",
          `${path}.pensionJurisdiction`,
          true,
          `Pension jurisdiction "${j}" has no engine rules; the account is not mapped and no other jurisdiction is substituted.`,
        );
        ok = false;
        juris = ENGINE_JURISDICTION_PLACEHOLDER;
      } else juris = j as JurisdictionKey;
    } else {
      juris = a.model.engineJurisdictionPlaceholder ?? ENGINE_JURISDICTION_PLACEHOLDER;
    }

    let contrib = 0;
    let contribEnd = 0;
    if (a.contributions) {
      const c = annualOrNull(
        a.contributions.amount,
        `${path}.contributions.amount`,
        "Contribution amount",
        issues,
      );
      if (c == null) ok = false;
      else contrib = c;
      // The engine takes every contribution from the household's own cash and
      // gives a deduction only for a contribution to an RRSP. That is right
      // for an RRSP, a TFSA and non-registered money, and for nothing else.
      const ownMoneyTypes: readonly AccountType[] = ["RRSP", "TFSA", "NONREG"];
      if (c != null && c !== 0 && !ownMoneyTypes.includes(rule.engineType)) {
        issues.add(
          "ENGINE_ASSUMPTION_NOT_MET",
          `${path}.contributions`,
          true,
          a.type === "DC_PENSION"
            ? "A member's contribution to a pension plan is deductible (ITA s.147.2(4)), and an employer's does not come from the household. The engine takes this account's whole contribution flow from the household's own cash and gives no deduction for it, so it would overstate the member's tax and charge any employer money to the household."
            : `The engine takes a contribution flow from the household's own cash and gives a deduction only for an RRSP. It has no model of money going into a ${a.type} account, so this flow would misstate the household's cash and tax.`,
        );
      }
      if (a.contributions.fromAge) {
        issues.add(
          "UNMAPPED_ELEMENT",
          `${path}.contributions.fromAge`,
          true,
          "The engine has no contribution start age; contributions would start at the plan start. The account is not mapped.",
        );
        ok = false;
      }
      if (a.contributions.toAge) {
        const e = requiredFact(
          a.contributions.toAge,
          `${path}.contributions.toAge`,
          "Contribution end age",
          issues,
        );
        if (e == null) ok = false;
        else contribEnd = e;
      }
      // The engine applies a flow while the owner is no older than its end
      // age. An end age already passed means it is never applied at all.
      const now = timelineAge(owner);
      if (contrib > 0 && contribEnd > 0 && now != null && contribEnd < now) {
        issues.add(
          "CONTRADICTORY_INFORMATION",
          `${path}.contributions.toAge`,
          true,
          `These contributions are recorded as ending at age ${contribEnd} and the owner is already ${now}. The engine would never apply them.`,
        );
      }
    }

    let wd = 0;
    let wdStart = 0;
    let wdEnd = 0;
    if (a.scheduledWithdrawals) {
      const s = a.scheduledWithdrawals;
      const w = annualOrNull(
        s.amount,
        `${path}.scheduledWithdrawals.amount`,
        "Scheduled withdrawal",
        issues,
      );
      if (w == null) ok = false;
      else wd = w;
      if (s.fromAge) {
        const v = requiredFact(
          s.fromAge,
          `${path}.scheduledWithdrawals.fromAge`,
          "Withdrawal start age",
          issues,
        );
        if (v == null) ok = false;
        else wdStart = v;
      }
      if (s.toAge) {
        const v = requiredFact(
          s.toAge,
          `${path}.scheduledWithdrawals.toAge`,
          "Withdrawal end age",
          issues,
        );
        if (v == null) ok = false;
        else wdEnd = v;
      }
    }
    const ageNow = timelineAge(owner);
    if (wd > 0 && wdEnd > 0 && ageNow != null && wdEnd < ageNow) {
      issues.add(
        "CONTRADICTORY_INFORMATION",
        `${path}.scheduledWithdrawals.toAge`,
        true,
        `These withdrawals are recorded as ending at age ${wdEnd} and the owner is already ${ageNow}. The engine would never make them.`,
      );
    }
    if (wdStart > 0 && wdEnd > 0 && wdStart > wdEnd) {
      issues.add(
        "CONTRADICTORY_INFORMATION",
        `${path}.scheduledWithdrawals`,
        true,
        `Scheduled withdrawals start at age ${wdStart} and end at age ${wdEnd}.`,
      );
      ok = false;
    }
    const m = a.model;
    // A registered plan has to be converted by the end of the year its owner
    // turns 71 (ITA s.146(2)(b.4) for an RRSP, which a LIRA is; Reg.
    // 8502(e)(i) for a pension plan). The engine converts at the age it is
    // given. With none given it converts an RRSP at 71, and a locked-in plan
    // or a DC pension at its owner's retirement age, whatever that is. Until
    // it converts a plan it takes no minimum withdrawal from it.
    if (rule.engineType === "RRSP" || rule.engineType === "LIRA" || rule.engineType === "DCPP") {
      const given = m.conversionAge != null && m.conversionAge > 0;
      const atRetirement =
        !given && rule.engineType !== "RRSP"
          ? (people.find((x) => x.id === (owner === "JOINT" ? "A" : owner))?.retAge ?? null)
          : null;
      if (given && m.conversionAge! > LATEST_CONVERSION_AGE) {
        issues.add(
          "VALUE_NOT_USABLE",
          `${path}.model.conversionAge`,
          true,
          `The conversion age is ${m.conversionAge}. A registered plan has to be converted by the end of the year its owner turns ${LATEST_CONVERSION_AGE}; the engine would hold it, with no minimum withdrawals, until age ${m.conversionAge}.`,
        );
      } else if (atRetirement != null && atRetirement > LATEST_CONVERSION_AGE) {
        issues.add(
          "ENGINE_ASSUMPTION_NOT_MET",
          `${path}.model.conversionAge`,
          true,
          `No conversion age is given, so the engine would convert this plan at its owner's retirement age, ${atRetirement}. A registered plan has to be converted by the end of the year its owner turns ${LATEST_CONVERSION_AGE}; the engine would hold it, with no minimum withdrawals, until age ${atRetirement}. A conversion age of ${LATEST_CONVERSION_AGE} or earlier is needed.`,
        );
      }
    }
    // The return mix is shares of one return. The engine reads it only for
    // non-registered money, and pays the interest and dividend shares out as
    // taxable distributions; shares that add up to more than the whole would
    // have it tax more income than the account earns.
    if (rule.engineType === "NONREG") {
      const shares = m.returnMix.int + m.returnMix.div + m.returnMix.cg;
      if (shares > 1 + 1e-9) {
        issues.add(
          "VALUE_NOT_USABLE",
          `${path}.model.returnMix`,
          true,
          `The shares of this account's return recorded as interest, dividends and capital gains add up to ${Math.round(shares * 1000) / 10}%. They are shares of one return and cannot come to more than all of it.`,
        );
      }
    }
    // The engine uses an explicit yield vector only when some yield in it is
    // above zero. One that records no distributions is set aside, and the
    // distributions are worked out from the return mix instead (defect D0D-1
    // in docs/ENGINE-CORRECTNESS-BACKLOG.md). It reads yields only for
    // non-registered money, and the mix gives distributions only through its
    // interest and dividend shares.
    if (rule.engineType === "NONREG" && m.yields) {
      const stated = [m.yields.interest, m.yields.eligDiv, m.yields.cgDist, m.yields.roc].filter(
        (v) => v != null,
      );
      const noneAboveZero = !stated.some((v) => typeof v === "number" && v > 0);
      if (stated.length > 0 && noneAboveZero && (m.returnMix.int > 0 || m.returnMix.div > 0)) {
        issues.add(
          "ENGINE_ASSUMPTION_NOT_MET",
          `${path}.model.yields`,
          true,
          "This account is recorded as paying no distributions. The engine sets aside a yield record with no figure above zero and works the distributions out from the return mix, so it would tax interest and dividends the account is recorded as not paying.",
        );
      }
    }
    if (!ok || bal == null || acb == null) continue;

    out.push({
      id: a.id,
      name: a.name,
      type: rule.engineType,
      owner,
      bal,
      acb,
      eq: m.equityPercent,
      mix: { int: m.returnMix.int, div: m.returnMix.div, cg: m.returnMix.cg },
      juris,
      conv: m.conversionAge ?? 0,
      unlock: m.unlockPercent,
      contrib,
      contribEnd,
      wd,
      wdStart,
      wdEnd,
      ...(m.returnOverride !== undefined ? { retOverride: m.returnOverride } : {}),
      ...(m.yields !== undefined
        ? { yields: m.yields && only(m.yields, ["interest", "eligDiv", "cgDist", "roc"]) }
        : {}),
    });
  }
  return out;
}

function checkRecordOwnership(
  o: Fact<Ownership>,
  personIds: ReadonlySet<PersonId>,
  path: string,
  issues: Issues,
): void {
  if (o.status === "unknown") return;
  const r = checkOwnership(o.value, "joint_allowed", personIds, path);
  if (!r.ok) issues.list.push(r.issue);
}

function mapDebts(
  profile: HouseholdProfile,
  personIds: ReadonlySet<PersonId>,
  issues: Issues,
): LiabilityInput[] {
  const list = profile.debts;
  checkCollection("debts", list.answer, list.items.length, issues);
  const out: LiabilityInput[] = [];
  for (const d of list.items) {
    const path = `debts[${d.id}]`;
    checkRecordOwnership(d.ownership, personIds, path, issues);
    const bal = requiredFact(d.balance, `${path}.balance`, "Debt balance", issues);
    const rate = requiredFact(d.rate, `${path}.rate`, "Interest rate", issues);
    const pay = annualOrNull(d.payment, `${path}.payment`, "Debt payment", issues);
    if (bal == null || rate == null || pay == null) continue;
    out.push({
      id: d.id,
      name: d.name,
      bal,
      rate,
      pay,
      ...(d.amortYears !== undefined ? { amortYears: d.amortYears } : {}),
    });
  }
  return out;
}

function mapProperty(
  profile: HouseholdProfile,
  personIds: ReadonlySet<PersonId>,
  issues: Issues,
  primaryAge: number | null,
  accounts: readonly AccountInput[],
): HardAssetInput[] {
  const list = profile.realProperty;
  checkCollection("realProperty", list.answer, list.items.length, issues);
  const out: HardAssetInput[] = [];
  for (const r of list.items) {
    const path = `realProperty[${r.id}]`;
    checkRecordOwnership(r.ownership, personIds, path, issues);
    const val = requiredFact(r.value, `${path}.value`, "Property value", issues);
    const acb = requiredFact(r.costBase, `${path}.costBase`, "Property cost base", issues);
    const taxable = requiredFact(
      r.gainTaxable,
      `${path}.gainTaxable`,
      "Whether a gain is taxable",
      issues,
    );
    const m = r.model;
    // The engine sells or downsizes in the year the primary person is exactly
    // the stated age. An age already passed never comes, so the sale would be
    // left out without a word.
    for (const [key, age] of [
      ["saleAge", m.saleAge],
      ["downsizeAge", m.downsizeAge],
    ] as const) {
      if (primaryAge != null && age > 0 && age < primaryAge) {
        issues.add(
          "CONTRADICTORY_INFORMATION",
          `${path}.model.${key}`,
          true,
          `The ${key === "saleAge" ? "sale" : "downsizing"} is planned for age ${age} and the primary person is already ${primaryAge}. The engine would never carry it out.`,
        );
      }
    }
    // The engine reads a downsizing percentage of 0 as its own default and
    // sells 30% of the property.
    if (m.downsizeAge > 0 && !(m.downsizePercent > 0)) {
      issues.add(
        "ENGINE_ASSUMPTION_NOT_MET",
        `${path}.model.downsizePercent`,
        true,
        `A downsizing is planned for age ${m.downsizeAge} with ${m.downsizePercent}% of the property sold. The engine reads that as its own default and would sell 30%.`,
      );
    }
    // A purchase still to come. Until the primary person reaches the purchase
    // age the engine holds no property at all, and in that year it only buys.
    // A sale or downsizing no later than the purchase is never carried out.
    // The price is the stated purchase cost, or the property's value when no
    // cost is given; a price of 0 buys it for nothing and carries it at nothing.
    const buyAge = m.buyAge ?? 0;
    if (buyAge > 0 && (primaryAge == null || buyAge >= primaryAge)) {
      for (const [key, age] of [
        ["saleAge", m.saleAge],
        ["downsizeAge", m.downsizeAge],
      ] as const) {
        if (age > 0 && age <= buyAge) {
          issues.add(
            "CONTRADICTORY_INFORMATION",
            `${path}.model.${key}`,
            true,
            `The ${key === "saleAge" ? "sale" : "downsizing"} is planned for age ${age} and the purchase for age ${buyAge}. The engine holds no property until after the year of the purchase, so it would never carry it out.`,
          );
        }
      }
      // The price the engine pays: the purchase cost, or the property's
      // value when no cost is given.
      if ((m.buyCost ?? val) === 0) {
        issues.add(
          "ENGINE_ASSUMPTION_NOT_MET",
          `${path}.model.buyCost`,
          true,
          `A purchase is planned for age ${buyAge} at a price of 0${m.buyCost == null ? " (no purchase cost is given, and the property's value is 0)" : ""}. The engine would take nothing from the household's cash and carry the property at a value of nothing from then on.`,
        );
      }
    }
    // The engine has no owner for property. On a sale or downsizing it taxes
    // the whole gain to the primary person, and adds the proceeds to the
    // first non-registered account that is the primary person's or joint,
    // failing that to the first of anyone's, failing that to cash in hand for
    // that year. Both have to agree with who owns the property.
    const sold = m.saleAge > 0 || m.downsizeAge > 0;
    if (sold) {
      const twoAdults = profile.people.length > 1;
      const owner = factValue(r.ownership);
      const ownerKey: OwnerKey | null = !twoAdults
        ? "A"
        : owner == null
          ? null
          : owner.kind === "joint"
            ? "JOINT"
            : owner.kind === "individual"
              ? owner.ownerId === profile.primaryPersonId
                ? "A"
                : "B"
              : null;
      if (ownerKey == null) {
        issues.required(`${path}.ownership`, "Who owns the property");
      } else {
        if (taxable === true && ownerKey !== "A") {
          issues.add(
            "ENGINE_ASSUMPTION_NOT_MET",
            `${path}.ownership`,
            true,
            "A gain on this property is taxable and its sale or downsizing is modelled. The engine taxes the whole gain to the plan's primary person, so a property owned jointly or by the other person would have its gain taxed to the wrong person.",
          );
        }
        const target =
          accounts.find((a) => a.type === "NONREG" && (a.owner === "A" || a.owner === "JOINT")) ??
          accounts.find((a) => a.type === "NONREG");
        if (!target || target.owner !== ownerKey) {
          issues.add(
            "ENGINE_ASSUMPTION_NOT_MET",
            `${path}.proceeds`,
            true,
            target
              ? "The engine would add the proceeds of the sale or downsizing to a non-registered account that is not held as the property is, so the income later earned on that money would be taxed to the wrong person."
              : "There is no non-registered account for the engine to put the proceeds of the sale or downsizing in. It would treat them as cash in hand for that year and they would be missing from the years after.",
          );
        }
      }
    }
    if (val == null || acb == null || taxable == null) continue;
    out.push({
      id: r.id,
      name: r.name,
      val,
      apr: m.appreciation,
      sale: m.saleAge,
      ...(m.buyAge !== undefined ? { buyAge: m.buyAge } : {}),
      ...(m.buyCost !== undefined ? { buyCost: m.buyCost } : {}),
      dsAge: m.downsizeAge,
      dsPct: m.downsizePercent,
      taxable,
      acb,
      ...(m.sellCost !== undefined ? { sellCost: m.sellCost } : {}),
    });
  }
  return out;
}

function mapExpenses(
  profile: HouseholdProfile,
  slotOf: ReadonlyMap<PersonId, PersonKey>,
  issues: Issues,
  primaryAge: number | null,
): ExpenseInput[] {
  const list = profile.plannedExpenses;
  checkCollection("plannedExpenses", list.answer, list.items.length, issues);
  const out: ExpenseInput[] = [];
  for (const e of list.items) {
    const path = `plannedExpenses[${e.id}]`;
    if (e.amount.frequency !== "one_time") {
      issues.add(
        "UNMAPPED_ELEMENT",
        `${path}.amount`,
        true,
        "The engine models planned expenses only as one-time amounts; a recurring expense belongs in the spending target. Not mapped.",
      );
      continue;
    }
    if (slotOf.get(e.at.personId) !== "A") {
      issues.add(
        "TIMING_NOT_ON_PRIMARY_TIMELINE",
        `${path}.at`,
        true,
        "The engine times planned expenses on the primary person's age; this one is timed on another person's age and is not mapped.",
      );
      continue;
    }
    const amt = requiredFact(e.amount.amount, `${path}.amount`, "Expense amount", issues);
    const age = requiredFact(e.at.age, `${path}.at.age`, "Expense age", issues);
    if (amt == null || age == null) continue;
    // The engine charges an expense in the year the primary person is exactly
    // that age. An age already passed never comes, so the expense would be
    // left out without a word.
    if (primaryAge != null && age < primaryAge) {
      issues.add(
        "CONTRADICTORY_INFORMATION",
        `${path}.at.age`,
        true,
        `This expense is planned for age ${age} and the person is already ${primaryAge}. The engine would leave it out.`,
      );
      continue;
    }
    out.push({ id: e.id, name: e.name, age, amt });
  }
  return out;
}

function mapOtherIncome(
  profile: HouseholdProfile,
  slotOf: ReadonlyMap<PersonId, PersonKey>,
  personIds: ReadonlySet<PersonId>,
  issues: Issues,
): OtherIncomeInput[] {
  const list = profile.otherIncome;
  checkCollection("otherIncome", list.answer, list.items.length, issues);
  const out: OtherIncomeInput[] = [];
  for (const o of list.items) {
    const path = `otherIncome[${o.id}]`;
    const own = checkOwnership(o.recipient, RECORD_OWNERSHIP_RULES.otherIncome, personIds, path);
    if (!own.ok) {
      issues.list.push(own.issue);
      continue;
    }
    const owner = engineOwner(own.ownership, slotOf, true);
    if (!owner) {
      issues.add(
        "OWNERSHIP_NOT_REPRESENTABLE",
        `${path}.recipient`,
        true,
        "The engine cannot represent this recipient. Not mapped.",
      );
      continue;
    }
    const amt = annualOrNull(o.amount, `${path}.amount`, "Income amount", issues);
    const start = requiredFact(o.startAge, `${path}.startAge`, "Income start age", issues);
    const end = requiredFact(o.endAge, `${path}.endAge`, "Income end age", issues);
    const taxable = requiredFact(o.taxable, `${path}.taxable`, "Whether income is taxable", issues);
    const indexed = requiredFact(o.indexed, `${path}.indexed`, "Whether income is indexed", issues);
    if (amt == null || start == null || end == null || taxable == null || indexed == null) continue;
    if (end > 0 && start > end) {
      issues.add(
        "CONTRADICTORY_INFORMATION",
        path,
        true,
        `This income starts at age ${start} and ends at age ${end}. It is not mapped.`,
      );
      continue;
    }
    out.push({ id: o.id, name: o.name, amt, owner, start, end, taxable, indexed });
  }
  return out;
}

function mapWindfalls(
  profile: HouseholdProfile,
  slotOf: ReadonlyMap<PersonId, PersonKey>,
  issues: Issues,
  accounts: readonly AccountInput[],
  asOf: Date,
): LumpSumInput[] {
  const list = profile.windfalls;
  checkCollection("windfalls", list.answer, list.items.length, issues);
  const out: LumpSumInput[] = [];
  for (const w of list.items) {
    const path = `windfalls[${w.id}]`;
    const owner = slotOf.get(w.recipientId);
    if (!owner) {
      issues.add(
        "OWNERSHIP_NOT_REPRESENTABLE",
        `${path}.recipientId`,
        true,
        "The recipient is not a mapped person. Not mapped.",
      );
      continue;
    }
    if (w.at.personId !== w.recipientId) {
      issues.add(
        "TIMING_NOT_ON_PRIMARY_TIMELINE",
        `${path}.at`,
        true,
        "The engine times a windfall on its recipient's age. Not mapped.",
      );
      continue;
    }
    if (w.amount.frequency !== "one_time") {
      issues.add(
        "FREQUENCY_NOT_ANNUALIZABLE",
        `${path}.amount`,
        true,
        "A windfall is a one-time amount. Not mapped.",
      );
      continue;
    }
    if (w.destination === "SPOUSAL_RRSP") {
      // The engine would place it in the recipient's own RRSP, not in the
      // spouse's plan, so the money would end up in the wrong person's name.
      issues.add(
        "SPOUSAL_CONTRIBUTION_NOT_MODELLED",
        `${path}.destination`,
        true,
        "A windfall paid into a spousal RRSP belongs to the spouse's plan (ITA s.146(5.1)); the engine can only place it in the recipient's own RRSP. Not mapped.",
      );
      continue;
    }
    const destType: AccountType | null = ACCOUNT_TYPE_RULES[w.destination]?.engineType ?? null;
    if (!destType) {
      issues.add(
        "UNMAPPED_ACCOUNT_TYPE",
        `${path}.destination`,
        true,
        "The destination account type has no engine model, so the windfall would be left out of the projection.",
      );
      continue;
    }
    const amt = requiredFact(w.amount.amount, `${path}.amount`, "Windfall amount", issues);
    const age = requiredFact(w.at.age, `${path}.at.age`, "Windfall age", issues);
    const taxable = requiredFact(
      w.taxable,
      `${path}.taxable`,
      "Whether the windfall is taxable",
      issues,
    );
    if (amt == null || age == null || taxable == null) continue;
    // The engine pays a windfall in the year its recipient is exactly that
    // age. An age already passed never comes.
    const recipient = profile.people.find((x) => x.id === w.recipientId);
    const start = recipient ? engineStart(recipient, asOf) : null;
    if (start && age < start.age) {
      issues.add(
        "CONTRADICTORY_INFORMATION",
        `${path}.at.age`,
        true,
        `This windfall is expected at age ${age} and the recipient is already ${start.age}. The engine would leave it out.`,
      );
      continue;
    }
    // Where the engine puts it. A TFSA or RRSP windfall goes to the
    // recipient's own plan of that type within known room, and on to the next
    // type when there is none. Non-registered money goes to the recipient's
    // own account, or failing that to the first non-registered account of
    // anyone's. Any other type is credited with no tax or room effect at all.
    if (destType !== "TFSA" && destType !== "RRSP" && destType !== "NONREG") {
      issues.add(
        "ENGINE_ASSUMPTION_NOT_MET",
        `${path}.destination`,
        true,
        `The engine can place a windfall in a TFSA, an RRSP or non-registered money. Paid into a ${w.destination} account it would be added to the balance with no tax or room effect. Not mapped.`,
      );
      continue;
    }
    const target =
      accounts.find((a) => a.type === destType && a.owner === owner) ??
      (destType === "NONREG" ? accounts.find((a) => a.type === "NONREG") : undefined);
    if (!target || (target.owner !== owner && target.owner !== "JOINT")) {
      issues.add(
        "ENGINE_ASSUMPTION_NOT_MET",
        `${path}.destination`,
        true,
        target
          ? "The recipient has no non-registered account of their own or held jointly. The engine would put the windfall in another person's account. Not mapped."
          : `The recipient has no ${w.destination} account in the profile for the engine to put the windfall in, so it would go somewhere else or be treated as cash in hand. Not mapped.`,
      );
      continue;
    }
    out.push({ id: w.id, name: w.name, age, amt, dest: destType, owner, taxable });
  }
  return out;
}

function reportInheritedName(collection: string, id: string, issues: Issues): void {
  issues.add(
    "VALUE_NOT_USABLE",
    `${collection}[${id}]`,
    true,
    `The id "${id}" is the name of something every object has. The engine keeps its figures in tables keyed by id, where this name would read as an entry that was never stored, so it cannot be used as an id.`,
  );
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

/**
 * `asOf` is today's date. The engine takes a person's age and the first
 * projection year from it, so the mapping's checks about which years an
 * income is paid in take them from it too. Pass it only to fix the date in a
 * test.
 */
export function profileToDraft(
  profile: HouseholdProfile,
  opts: { asOf?: Date } = {},
): ProfileMapping<PlanDraft> {
  const asOf = opts.asOf ?? new Date();
  const issues = new Issues();
  const slots = engineSlots(profile);
  issues.list.push(...slots.issues);
  const personIds = new Set(profile.people.map((p) => p.id));
  const byId = new Map(profile.people.map((p) => [p.id, p]));

  for (const id of [
    ...Object.keys(profile.employment.answerByPerson),
    ...Object.keys(profile.pensions.answerByPerson),
    ...profile.employment.items.map((e) => e.earnerId),
    ...profile.pensions.items.map((w) => w.memberId),
  ]) {
    if (!personIds.has(id)) {
      issues.add(
        "UNKNOWN_PERSON_REFERENCE",
        "employment/pensions",
        true,
        `Reference ${id} is not a person in this profile.`,
      );
    }
  }

  // The engine keeps balances, limits and results by record id, and a plan
  // names its account by id. Two records with one id cannot be told apart.
  const collections: [string, readonly { id: string }[]][] = [
    ["employment", profile.employment.items],
    ["pensions", profile.pensions.items],
    ["accounts", profile.accounts.items],
    ["debts", profile.debts.items],
    ["realProperty", profile.realProperty.items],
    ["plannedExpenses", profile.plannedExpenses.items],
    ["otherIncome", profile.otherIncome.items],
    ["windfalls", profile.windfalls.items],
  ];
  for (const p of profile.people) {
    if (isInheritedName(p.id)) reportInheritedName("people", p.id, issues);
  }
  for (const [name, items] of collections) {
    const seen = new Set<string>();
    const repeated = new Set<string>();
    for (const item of items) (seen.has(item.id) ? repeated : seen).add(item.id);
    for (const id of repeated) {
      issues.add(
        "DUPLICATE_RECORD_ID",
        `${name}[${id}]`,
        true,
        `More than one ${name} record has the id "${id}". The engine keeps its figures by id, so they would be confused with one another.`,
      );
    }
    for (const id of seen) if (isInheritedName(id)) reportInheritedName(name, id, issues);
  }

  const people: PersonDraft[] = [];
  for (const slot of ["A", "B"] as const) {
    const id = slots.personIn[slot];
    const p = id ? byId.get(id) : undefined;
    if (p) people.push(mapPerson(profile, p, slot, issues, asOf));
  }

  const planType = relationshipToPlanType(profile, slots.personIn.B != null, issues);
  const provinceKey = mapProvince(profile, issues);
  if (profile.planning.taxYear > ENGINE_LATEST_TAX_YEAR) {
    issues.add(
      "ENGINE_ASSUMPTION_NOT_MET",
      "planning.taxYear",
      true,
      `The plan's tax year is ${profile.planning.taxYear} and the engine's last published tax tables are for ${ENGINE_LATEST_TAX_YEAR}. Where the plan sets no override, the engine would take the personal amounts and the OAS threshold from a table it had already indexed forward to ${profile.planning.taxYear}, and then index them again from ${ENGINE_LATEST_TAX_YEAR}, so they would be too high and tax too low in every year.`,
    );
  }
  const spendNeed = annualOrNull(
    profile.spending.retirementTarget,
    "spending.retirementTarget",
    "Retirement spending target",
    issues,
  );
  const currentSpendR = annualizeEntered(profile.spending.current);
  let currentSpend: number | null = null;
  if (currentSpendR.ok) currentSpend = currentSpendR.annual;
  else if (currentSpendR.reason !== "UNKNOWN")
    annualOrNull(profile.spending.current, "spending.current", "Current spending", issues);
  else {
    // While anyone is still to retire, the engine spends the household's
    // current spending, and with none given it uses the retirement target in
    // its place. An unknown must not become that figure. Once everyone has
    // retired the engine never reads current spending, so it may stay unknown.
    const stillToRetire = people.some((d, i) => {
      const id = slots.personIn[i === 0 ? "A" : "B"];
      const person = id ? byId.get(id) : undefined;
      const start = person ? engineStart(person, asOf) : null;
      return d.retAge != null && start != null && d.retAge > start.age;
    });
    if (stillToRetire) issues.required("spending.current", "Current spending");
  }
  const primary = slots.personIn.A ? byId.get(slots.personIn.A) : undefined;
  const primaryAge = primary ? (engineStart(primary, asOf)?.age ?? null) : null;
  // Values no household can have: negative money, an age that is not a whole
  // number of years, a percentage outside its range (values.ts).
  issues.list.push(...checkValues(profile, primaryAge));
  const accounts = mapAccounts(profile, slots.slotOf, personIds, issues, asOf, people);
  if (profile.priorities.length > 0) {
    issues.add(
      "UNMAPPED_ELEMENT",
      "priorities",
      false,
      "Plan priorities are carried in the profile; the engine does not use them.",
    );
  }

  const pl = profile.planning;
  const draft: PlanDraft = {
    taxYear: pl.taxYear,
    planType,
    endAge: pl.endAge,
    inflation: pl.inflation,
    eqRet: pl.eqRet,
    fiRet: pl.fiRet,
    survivorPct: pl.survivorPensionShare,
    strategy: pl.strategy,
    spendNeed,
    currentSpend,
    // Field by field: a stored object may hold more than its type names, and
    // nothing else in it may reach the engine (a "provinceKey" among the
    // overrides would otherwise replace the province of residence).
    tax: {
      provinceKey,
      fedBPA: pl.taxOverrides.fedBPA,
      provBPA: pl.taxOverrides.provBPA,
      oasThresh: pl.taxOverrides.oasThresh,
      lifRate: pl.taxOverrides.lifRate,
    },
    people,
    accounts,
    expenses: mapExpenses(profile, slots.slotOf, issues, primaryAge),
    otherIncome: mapOtherIncome(profile, slots.slotOf, personIds, issues),
    lumpSums: mapWindfalls(profile, slots.slotOf, issues, accounts, asOf),
    hardAssets: mapProperty(profile, personIds, issues, primaryAge, accounts),
    liabilities: mapDebts(profile, personIds, issues),
  };
  return { draft, issues: issues.list };
}

/** True when the mapping left no blocking issue. */
export function mappingIsComplete(m: { issues: MappingIssue[] }): boolean {
  return !m.issues.some((i) => i.blocking);
}

export type { AnsweredList };
