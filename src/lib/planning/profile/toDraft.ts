/**
 * profileToDraft — the one mapping from a HouseholdProfile to the engine's
 * existing `PlanDraft` (issue #130).
 *
 * Total: every profile element is mapped to an engine input, carried in the
 * profile only, or reported as unmapped with a reason (`PROFILE_ELEMENTS`).
 * An unknown the engine requires becomes a named, blocking `MappingIssue` and
 * a missing (null) draft input, or the record is left out of the draft with
 * the issue naming it. It is never turned into zero.
 *
 * Imports types only from the engine; safe for client code.
 */

import type {
  AccountInput,
  AccountType,
  ExpenseInput,
  HardAssetInput,
  JurisdictionKey,
  LiabilityInput,
  LumpSumInput,
  OtherIncomeInput,
  OwnerKey,
  PersonKey,
  PlanType,
} from "../types";
import type { BridgeDraft, PersonDraft, PlanDraft } from "../draft";
import { annualizeEntered, factValue } from "./frequency";
import { ACCOUNT_TYPE_RULES, checkOwnership, RECORD_OWNERSHIP_RULES } from "./ownership";
import { engineSlots } from "./slots";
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
  ProfileMapping,
  ProfilePerson,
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

/** Collections whose "not answered" state leaves an engine-required input missing. */
const REQUIRED_COLLECTIONS = new Set(["accounts", "debts", "employment", "pensions"]);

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

function requiredFact<T>(f: Fact<T>, path: string, what: string, issues: Issues): T | null {
  const v = factValue(f);
  if (v == null) issues.required(path, what);
  return v;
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
    issues.add(
      "COLLECTION_NOT_ANSWERED",
      name,
      REQUIRED_COLLECTIONS.has(name.split("[")[0]!),
      `${name} has not been answered.`,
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

function mapEmploy(profile: HouseholdProfile, p: ProfilePerson, issues: Issues): number | null {
  const path = `employment[${p.id}]`;
  const answer = profile.employment.answerByPerson[p.id] ?? "not_answered";
  const items = profile.employment.items.filter((e) => e.earnerId === p.id);
  checkCollection(path, answer, items.length, issues);
  if (answer === "not_answered") return null;
  let total = 0;
  let missing = false;
  for (const e of items) {
    const ep = `employment[${e.id}]`;
    if (e.kind !== "employee") {
      issues.add(
        "UNMAPPED_EMPLOYMENT_KIND",
        ep,
        false,
        `${e.kind === "self_employed" ? "Self-employment" : "Income as an incorporated owner"} has no engine model and is not included in the projection.`,
      );
      continue;
    }
    const a = annualOrNull(e.grossPay, `${ep}.grossPay`, "Employee gross pay", issues);
    if (a == null) missing = true;
    else total += a;
  }
  return missing ? null : total;
}

const EMPTY_BRIDGE: BridgeDraft = { amt: 0, end: null };

function mapPensions(
  profile: HouseholdProfile,
  p: ProfilePerson,
  issues: Issues,
): { pen: PersonDraft["pen"]; bridge: BridgeDraft } {
  const path = `pensions[${p.id}]`;
  const answer = profile.pensions.answerByPerson[p.id] ?? "not_answered";
  const items = profile.pensions.items.filter((w) => w.memberId === p.id);
  checkCollection(path, answer, items.length, issues);
  for (const w of items) if (w.kind !== "defined_benefit") reportCapitalPlan(w, issues);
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
  issues.add(
    "UNMAPPED_ELEMENT",
    dp,
    false,
    "Indexation, survivor form and pension jurisdiction of a defined-benefit pension are carried in the profile; the engine uses the plan-wide inflation and survivor share.",
  );
  const pen = {
    amt: annualOrNull(db.pension, `${dp}.pension`, "Defined-benefit pension amount", issues),
    age: requiredFact(db.atAge, `${dp}.atAge`, "Defined-benefit pension start age", issues),
  };
  if (!db.bridge) return { pen, bridge: EMPTY_BRIDGE };
  const sourceClass = factValue(db.bridge.sourceClass);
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
  return { pen, bridge };
}

function reportCapitalPlan(w: CapitalAccumulationPlan, issues: Issues): void {
  const path = `pensions[${w.id}]`;
  issues.add(
    "UNMAPPED_WORKPLACE_PLAN",
    path,
    false,
    w.kind === "dpsp"
      ? "A DPSP has no engine model; its contribution formula is carried in the profile."
      : "The plan's employee and employer contribution formula is carried in the profile; only the linked account's own contribution flow reaches the engine.",
  );
  if (w.matching && w.matching.status !== "unknown") {
    issues.add(
      "UNMAPPED_EMPLOYER_MATCHING",
      `${path}.matching`,
      false,
      "Employer matching has no engine model and is carried in the profile.",
    );
  }
}

function mapPerson(
  profile: HouseholdProfile,
  p: ProfilePerson,
  slot: PersonKey,
  issues: Issues,
): PersonDraft {
  const path = `people[${p.id}]`;
  const dob = factValue(p.dateOfBirth);
  const curAge = factValue(p.ageAtEntry);
  if (dob == null && curAge == null) issues.required(`${path}.dateOfBirth`, "Date of birth");

  let retAge: number | null;
  if (p.retirement.status === "retired_or_not_working") retAge = 999;
  else if (p.retirement.status === "planned")
    retAge = requiredFact(p.retirement.age, `${path}.retirement.age`, "Retirement age", issues);
  else {
    issues.required(`${path}.retirement`, "Retirement plan");
    retAge = null;
  }

  const deathAge = p.survivorScenario.modelled
    ? requiredFact(
        p.survivorScenario.deathAge,
        `${path}.survivorScenario.deathAge`,
        "Survivor-scenario death age",
        issues,
      )
    : 0;

  const benefit = (b: ProfilePerson["cpp"], name: "cpp" | "oas") => ({
    amt: annualOrNull(
      b.entitlementAt65,
      `${path}.${name}.entitlementAt65`,
      `${name.toUpperCase()} entitlement`,
      issues,
    ),
    age: requiredFact(
      b.startAge,
      `${path}.${name}.startAge`,
      `${name.toUpperCase()} start age`,
      issues,
    ),
  });

  if (p.room.fhsa.amount.status !== "unknown") {
    issues.add(
      "UNMAPPED_ELEMENT",
      `${path}.room.fhsa`,
      false,
      "FHSA room has no engine model and is carried in the profile.",
    );
  }

  const { pen, bridge } = mapPensions(profile, p, issues);
  return {
    id: slot,
    firstName: p.firstName,
    lastName: p.lastName,
    dob,
    curAge,
    retAge,
    employ: mapEmploy(profile, p, issues),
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
): AccountInput[] {
  const list = profile.accounts;
  checkCollection("accounts", list.answer, list.items.length, issues);
  const out: AccountInput[] = [];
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
      issues.add(
        "UNMAPPED_ACCOUNT_TYPE",
        path,
        false,
        `${rule.unmappedReason} The account is carried in the profile.`,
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
    let acb = factValue(a.costBase);
    if (acb == null) {
      if (rule.engineType === "NONREG") {
        issues.required(`${path}.costBase`, "Adjusted cost base");
        ok = false;
      } else {
        // The engine reads `acb` for tax only on non-registered accounts.
        issues.add(
          "UNMAPPED_ELEMENT",
          `${path}.costBase`,
          false,
          "Cost base is unknown and has no tax use for a registered account; the engine field is set to 0 as a placeholder.",
        );
        acb = 0;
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
    if (!ok || bal == null || acb == null) continue;

    const m = a.model;
    out.push({
      id: a.id,
      name: a.name,
      type: rule.engineType,
      owner,
      bal,
      acb,
      eq: m.equityPercent,
      mix: { ...m.returnMix },
      juris,
      conv: m.conversionAge ?? 0,
      unlock: m.unlockPercent,
      contrib,
      contribEnd,
      wd,
      wdStart,
      wdEnd,
      ...(m.returnOverride !== undefined ? { retOverride: m.returnOverride } : {}),
      ...(m.yields !== undefined ? { yields: m.yields } : {}),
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
    if (val == null || acb == null || taxable == null) continue;
    const m = r.model;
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
    out.push({ id: o.id, name: o.name, amt, owner, start, end, taxable, indexed });
  }
  return out;
}

function mapWindfalls(
  profile: HouseholdProfile,
  slotOf: ReadonlyMap<PersonId, PersonKey>,
  issues: Issues,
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
    const destType: AccountType | null = ACCOUNT_TYPE_RULES[w.destination]?.engineType ?? null;
    if (!destType) {
      issues.add(
        "UNMAPPED_ACCOUNT_TYPE",
        `${path}.destination`,
        false,
        "The destination account type has no engine model. Not mapped.",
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
    out.push({ id: w.id, name: w.name, age, amt, dest: destType, owner, taxable });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

export function profileToDraft(profile: HouseholdProfile): ProfileMapping<PlanDraft> {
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

  const people: PersonDraft[] = [];
  for (const slot of ["A", "B"] as const) {
    const id = slots.personIn[slot];
    const p = id ? byId.get(id) : undefined;
    if (p) people.push(mapPerson(profile, p, slot, issues));
  }

  const planType = relationshipToPlanType(profile, slots.personIn.B != null, issues);
  const provinceKey = requiredFact(
    profile.provinceOfResidence,
    "provinceOfResidence",
    "Province of residence",
    issues,
  );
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
    tax: { provinceKey, ...pl.taxOverrides },
    people,
    accounts: mapAccounts(profile, slots.slotOf, personIds, issues),
    expenses: mapExpenses(profile, slots.slotOf, issues),
    otherIncome: mapOtherIncome(profile, slots.slotOf, personIds, issues),
    lumpSums: mapWindfalls(profile, slots.slotOf, issues),
    hardAssets: mapProperty(profile, personIds, issues),
    liabilities: mapDebts(profile, personIds, issues),
  };
  return { draft, issues: issues.list };
}

/** True when the mapping left no blocking issue. */
export function mappingIsComplete(m: { issues: MappingIssue[] }): boolean {
  return !m.issues.some((i) => i.blocking);
}

export type { AnsweredList };
