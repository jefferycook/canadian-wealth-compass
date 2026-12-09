/**
 * HouseholdProfile: the application's own model of a household (issue #130).
 *
 * The profile is designed from what the engine needs and from how Canadian
 * accounts, employment and pensions work. It is NOT a second input model for
 * the engine: the engine still runs only on `PlanInputs`, produced from a
 * `PlanDraft` by `normalizeDraft`. `profileToDraft` is the one bridge.
 *
 * Design rules (see docs/HOUSEHOLD-PROFILE.md):
 * - People are referred to only by an immutable generated `PersonId`.
 * - Every factual value is a `Fact<T>`; an unknown carries no value.
 * - Every collection carries its own answer: has some, has none, not answered.
 * - Amounts are stored as entered with one `Frequency`.
 * - Contribution room belongs to the person, never to an account.
 *
 * This module is types and constants only. It imports no tax rule and no
 * engine module, so it is safe for client code.
 */

import type { BridgeSourceClass, JurisdictionKey, ProvinceKey, WithdrawalStrategy } from "../types";

/* ------------------------------------------------------------------ */
/* Versioning                                                          */
/* ------------------------------------------------------------------ */

/** The only schema version this code understands. */
export const PROFILE_SCHEMA_VERSION = 1 as const;
export type ProfileSchemaVersion = typeof PROFILE_SCHEMA_VERSION;

/* ------------------------------------------------------------------ */
/* Facts, answers and amounts                                          */
/* ------------------------------------------------------------------ */

export type FactStatus = "known" | "estimated" | "unknown";

/**
 * A factual field. "known" is confirmed by the household (e.g. read from a
 * statement); "estimated" is the household's or the application's estimate;
 * "unknown" has NO value. Unknown is never zero, never "none", never a default.
 */
export type Fact<T> =
  { status: "known"; value: T } | { status: "estimated"; value: T } | { status: "unknown" };

/** The answer a collection carries about itself. */
export type CollectionAnswer = "has_some" | "has_none" | "not_answered";

/** A household-level collection with its own answer. */
export interface AnsweredList<T> {
  answer: CollectionAnswer;
  items: T[];
}

/**
 * A collection answered separately for each person (employment, pensions):
 * one person may have none while another has not answered. Items reference
 * their person by id.
 */
export interface PerPersonList<T> {
  answerByPerson: Record<PersonId, CollectionAnswer>;
  items: T[];
}

/**
 * The one frequency model, shared by income, contributions, payments and
 * expenses. `one_time` and `irregular` are never annualized.
 */
export type Frequency =
  | "weekly"
  | "biweekly"
  | "semimonthly"
  | "monthly"
  | "quarterly"
  | "semiannual"
  | "annual"
  | "one_time"
  | "irregular";

/** An amount exactly as entered, with its frequency. */
export interface EnteredAmount {
  amount: Fact<number>;
  frequency: Frequency;
}

/* ------------------------------------------------------------------ */
/* People                                                              */
/* ------------------------------------------------------------------ */

/**
 * An immutable generated identifier. It encodes no position, name or role.
 * It is never "A" or "B": engine slots are assigned by `engineSlots()`.
 */
export type PersonId = string;

/** One room or RRSP ledger figure, with its own status and as-of date. */
export interface RoomEntry {
  amount: Fact<number>;
  /** ISO date (yyyy-mm-dd) the figure was current, e.g. a Notice of Assessment date. */
  asOf: Fact<string>;
}

/** Contribution room and RRSP ledger figures. They belong to the person. */
export interface PersonRoom {
  /** Available RRSP contribution room at the plan start. */
  rrspContributionRoom: RoomEntry;
  /** RRSP deduction limit from the Notice of Assessment. */
  rrspDeductionLimit: RoomEntry;
  /** RRSP contributions made but not yet deducted. */
  rrspUndeductedContributions: RoomEntry;
  /** Pension adjustment for the plan-start year. */
  pensionAdjustment: RoomEntry;
  /** Available TFSA contribution room at the plan start. */
  tfsa: RoomEntry;
  /** Available FHSA participation room. No engine model today: carried. */
  fhsa: RoomEntry;
}

/**
 * Retirement from work: a planned age, already retired, or unknown. "Retired
 * or not working" maps to a retirement age that is not after the person's
 * current age, as existing plans record it. It never maps to the engine's
 * 999, which means that no age was given (see `retiredAge` in toDraft.ts).
 */
export type RetirementPlan =
  | { status: "planned"; age: Fact<number> }
  | { status: "retired_or_not_working" }
  | { status: "unknown" };

/**
 * Whether a survivor scenario (early death at an age) is modelled. This is a
 * planning choice, not a household fact, and the engine does not require it.
 * "not_answered" is a plan that never said: it maps to a missing (null)
 * engine input, never to the explicit "not modelled".
 */
export type SurvivorScenario =
  { modelled: false } | { modelled: true; deathAge: Fact<number> } | { modelled: "not_answered" };

/** A government benefit (CPP, OAS) as the age-65 entitlement and a start age. */
export interface GovernmentBenefit {
  /** The age-65 entitlement, as entered (a statement usually gives it monthly). */
  entitlementAt65: EnteredAmount;
  startAge: Fact<number>;
}

export interface ProfilePerson {
  id: PersonId;
  firstName: string;
  lastName: string;
  /** ISO yyyy-mm-dd. */
  dateOfBirth: Fact<string>;
  /** Whole-year age recorded when no date of birth is available. */
  ageAtEntry: Fact<number>;
  gender?: string;
  retirement: RetirementPlan;
  survivorScenario: SurvivorScenario;
  cpp: GovernmentBenefit;
  oas: GovernmentBenefit;
  room: PersonRoom;
}

/* ------------------------------------------------------------------ */
/* Employment                                                          */
/* ------------------------------------------------------------------ */

export type EmploymentKind = "employee" | "self_employed" | "incorporated_owner";

export interface EmploymentRecord {
  id: string;
  /** The person who earns this income. */
  earnerId: PersonId;
  kind: EmploymentKind;
  employerName?: string;
  grossPay: EnteredAmount;
  /** ISO dates. */
  start: Fact<string>;
  expectedEnd: Fact<string>;
  /** Pensionable earnings for CPP purposes. */
  pensionable: Fact<boolean>;
  /** Insurable earnings for EI purposes. */
  insurable: Fact<boolean>;
}

/* ------------------------------------------------------------------ */
/* Pensions and workplace plans                                        */
/* ------------------------------------------------------------------ */

/** Pension jurisdiction is never defaulted and never inferred from residence. */
export type PensionJurisdiction = JurisdictionKey | "OTHER";

export type PensionIndexation = "none" | "full_cpi" | "partial_cpi" | "ad_hoc";

export type SurvivorForm =
  | { kind: "single_life"; guaranteeYears?: number }
  | { kind: "joint_and_survivor"; survivorPercent: number; guaranteeYears?: number };

export interface DbBridge {
  amount: EnteredAmount;
  endAge: Fact<number>;
  sourceClass: Fact<BridgeSourceClass>;
  /** Explicit affirmation that the stream is an RPP lifetime benefit. Never inferred. */
  eligibleAffirmed: boolean;
}

export interface DefinedBenefitPlan {
  id: string;
  kind: "defined_benefit";
  memberId: PersonId;
  planName: string;
  /**
   * The pension, in the dollars of the year the member is `atAge`. The engine
   * pays it from that age and indexes it from then. For a pension already
   * being paid, that is the amount at the age it is stated for, for example
   * this year's amount with the member's age this year.
   */
  pension: EnteredAmount;
  /** The age at which the pension is payable in the amount stated. */
  atAge: Fact<number>;
  indexation: Fact<PensionIndexation>;
  bridge: DbBridge | null;
  survivorForm: Fact<SurvivorForm>;
  jurisdiction: Fact<PensionJurisdiction>;
  /**
   * What the member pays into the plan out of their own pay. Zero for a plan
   * the member no longer contributes to (a deferred or non-contributory
   * pension). The engine has no input for it: it neither takes it from pay nor
   * deducts it from income, so anything but a recorded zero blocks the plan
   * while the member has employment income (see toDraft.ts).
   */
  memberContribution: Fact<PlanContribution>;
}

/** A contribution as an amount, or as a percentage of pay, with a frequency. */
export type PlanContribution =
  | { basis: "amount"; amount: EnteredAmount }
  | { basis: "percent_of_pay"; percent: Fact<number>; frequency: Frequency };

export interface MatchingFormula {
  /** Employer contribution per dollar of employee contribution, e.g. 0.5. */
  matchRate: Fact<number>;
  /** Cap on matched employee contributions, as a percent of pay. */
  capPercentOfPay: Fact<number>;
  /** Years of service before employer money vests. 0 = immediate. */
  vestingYears: Fact<number>;
}

export interface CapitalAccumulationPlan {
  id: string;
  kind: "defined_contribution" | "group_rrsp" | "dpsp";
  memberId: PersonId;
  planName: string;
  /** The profile account that holds this plan's money, if recorded. */
  accountId: string | null;
  employeeContribution: Fact<PlanContribution>;
  employerContribution: Fact<PlanContribution>;
  matching: Fact<MatchingFormula> | null;
  /** Pension jurisdiction where one applies (DC pensions). Never defaulted. */
  jurisdiction: Fact<PensionJurisdiction> | null;
}

export type WorkplacePlan = DefinedBenefitPlan | CapitalAccumulationPlan;

/* ------------------------------------------------------------------ */
/* Ownership and accounts                                              */
/* ------------------------------------------------------------------ */

/**
 * Who owns a record. There is no "household" owner. Which shapes a record may
 * use depends on its type (`OWNERSHIP_RULES` in ownership.ts).
 */
export type Ownership =
  | { kind: "individual"; ownerId: PersonId }
  | { kind: "joint"; ownerIds: PersonId[] }
  | { kind: "spousal"; annuitantId: PersonId; contributorId: PersonId };

export type ProfileAccountType =
  | "RRSP"
  | "SPOUSAL_RRSP"
  | "RRIF"
  | "PRRIF"
  | "TFSA"
  | "FHSA"
  | "LIRA"
  | "LIF"
  | "DC_PENSION"
  | "GROUP_RRSP"
  | "DPSP"
  | "NON_REGISTERED"
  | "CASH"
  | "RESP"
  | "RDSP"
  | "CORPORATE";

/**
 * A recurring flow into or out of an account between two owner ages. For a
 * jointly owned account the engine reads the ages as the primary person's.
 */
export interface AccountFlow {
  amount: EnteredAmount;
  /** Owner's age at the first flow. Null = from the plan start. */
  fromAge: Fact<number> | null;
  /** Owner's age after which it stops. Null = no end. */
  toAge: Fact<number> | null;
}

/**
 * Modelling assumptions the household or adviser chose for an account. These
 * are planning choices, not facts about the household, and are mapped to the
 * engine as given.
 */
export interface AccountModel {
  equityPercent: number;
  returnMix: { int: number; div: number; cg: number };
  returnOverride?: number | null;
  yields?: {
    interest?: number | null;
    eligDiv?: number | null;
    cgDist?: number | null;
    roc?: number | null;
  } | null;
  /** Explicit conversion age; null = the engine's automatic rule. */
  conversionAge: number | null;
  /** Percent of a locked-in account to unlock; 0 = none. */
  unlockPercent: number;
  /**
   * The engine requires a jurisdiction key on every account. For a type with
   * no pension jurisdiction this value has no legal meaning; it is carried
   * verbatim so legacy plans round-trip. Locked-in and pension types use
   * `ProfileAccount.pensionJurisdiction` instead.
   */
  engineJurisdictionPlaceholder: JurisdictionKey | null;
  /**
   * The engine requires a cost-base number on every account and uses it for
   * tax only on non-registered accounts. For a registered plan the number has
   * no tax meaning and is not a fact about the household; a legacy plan's
   * value is carried here verbatim so it round-trips. Null = the engine's 0.
   * Never set for a type that has a `ProfileAccount.costBase`.
   */
  engineCostBasePlaceholder: number | null;
}

export interface ProfileAccount {
  id: string;
  type: ProfileAccountType;
  name: string;
  ownership: Ownership;
  balance: Fact<number>;
  /**
   * Adjusted cost base of non-registered money. Null for a registered plan,
   * which has no cost base for tax: there is then no fact to be unknown, and
   * nothing is mapped from it (see `AccountModel.engineCostBasePlaceholder`).
   */
  costBase: Fact<number> | null;
  /** Pension jurisdiction for locked-in and pension types. Never defaulted. */
  pensionJurisdiction: Fact<PensionJurisdiction> | null;
  contributions: AccountFlow | null;
  scheduledWithdrawals: AccountFlow | null;
  model: AccountModel;
}

/* ------------------------------------------------------------------ */
/* Other household records                                             */
/* ------------------------------------------------------------------ */

export interface ProfileLiability {
  id: string;
  name: string;
  /** Carried: the engine's liability model has no owner. Unknown on legacy plans. */
  ownership: Fact<Ownership>;
  balance: Fact<number>;
  /** Annual interest rate as a fraction. */
  rate: Fact<number>;
  payment: EnteredAmount;
  amortYears?: number;
}

export interface ProfileRealProperty {
  id: string;
  name: string;
  /** Carried: the engine's hard-asset model has no owner. Unknown on legacy plans. */
  ownership: Fact<Ownership>;
  value: Fact<number>;
  costBase: Fact<number>;
  /** Whether a gain on sale is taxable (a principal residence is not). */
  gainTaxable: Fact<boolean>;
  /** Planning choices, mapped as given. Ages are the primary person's. */
  model: {
    appreciation: number;
    saleAge: number;
    buyAge?: number;
    buyCost?: number;
    downsizeAge: number;
    downsizePercent: number;
    sellCost?: number;
  };
}

/** A point in time on one person's age timeline. */
export interface PersonAge {
  personId: PersonId;
  age: Fact<number>;
}

export interface ProfilePlannedExpense {
  id: string;
  name: string;
  /** One-time expenses only; the engine has no recurring-expense record. */
  amount: EnteredAmount;
  at: PersonAge;
}

export interface ProfileOtherIncome {
  id: string;
  name: string;
  recipient: Ownership;
  amount: EnteredAmount;
  /**
   * Recipient's ages. For a joint recipient the engine reads them as the
   * primary person's. A start age of 0 is an income already being paid, and
   * an end age of 0 is one that never stops; the engine reads both that way
   * and existing plans record them so.
   */
  startAge: Fact<number>;
  endAge: Fact<number>;
  taxable: Fact<boolean>;
  indexed: Fact<boolean>;
}

export interface ProfileWindfall {
  id: string;
  name: string;
  recipientId: PersonId;
  amount: EnteredAmount;
  at: PersonAge;
  destination: ProfileAccountType;
  taxable: Fact<boolean>;
}

/* ------------------------------------------------------------------ */
/* Household                                                           */
/* ------------------------------------------------------------------ */

export type Relationship = "single" | "married" | "commonlaw" | "partners";

export type PlanPriority =
  "retirement_age" | "lifestyle" | "financial_security" | "liquidity" | "legacy";

/** The household's own ordered list. May be empty; no default order exists. */
export type PlanPriorities = PlanPriority[];

/**
 * Program-wide planning assumptions and statutory overrides. These are not
 * household facts; they map to the engine as given. A null override means
 * "use the rules layer".
 */
export interface PlanningAssumptions {
  taxYear: number;
  /** Project to the primary person's age. */
  endAge: number;
  inflation: number;
  eqRet: number;
  fiRet: number;
  /** Household-level share of a DB pension continuing to a survivor. */
  survivorPensionShare: number;
  strategy: WithdrawalStrategy;
  taxOverrides: {
    fedBPA: number | null;
    provBPA: number | null;
    oasThresh: number | null;
    lifRate: number | null;
  };
}

export interface HouseholdProfile {
  schemaVersion: ProfileSchemaVersion;
  /** Adults in the household, in display order only. Order carries no meaning. */
  people: ProfilePerson[];
  /** The person on whose age timeline the plan runs. Engine slot "A". */
  primaryPersonId: PersonId;
  relationship: Fact<Relationship>;
  provinceOfResidence: Fact<ProvinceKey>;
  spending: {
    /** After-tax household spending need in retirement. */
    retirementTarget: EnteredAmount;
    /** After-tax household spending today. */
    current: EnteredAmount;
  };
  priorities: PlanPriorities;
  planning: PlanningAssumptions;
  employment: PerPersonList<EmploymentRecord>;
  pensions: PerPersonList<WorkplacePlan>;
  accounts: AnsweredList<ProfileAccount>;
  debts: AnsweredList<ProfileLiability>;
  realProperty: AnsweredList<ProfileRealProperty>;
  plannedExpenses: AnsweredList<ProfilePlannedExpense>;
  otherIncome: AnsweredList<ProfileOtherIncome>;
  windfalls: AnsweredList<ProfileWindfall>;
}

/* ------------------------------------------------------------------ */
/* Mapping issues                                                      */
/* ------------------------------------------------------------------ */

export type MappingIssueCode =
  | "SLOT_PRIMARY_PERSON_MISSING"
  | "SLOT_MORE_THAN_TWO_ADULTS"
  | "DUPLICATE_PERSON_ID"
  | "DUPLICATE_RECORD_ID"
  | "UNKNOWN_PERSON_REFERENCE"
  | "RELATIONSHIP_UNKNOWN"
  | "RELATIONSHIP_INCONSISTENT_WITH_PEOPLE"
  | "OWNERSHIP_NOT_ALLOWED_FOR_TYPE"
  | "OWNERSHIP_NOT_REPRESENTABLE"
  | "OWNERSHIP_NOT_RECOGNISED"
  | "REQUIRED_VALUE_UNKNOWN"
  | "FREQUENCY_NOT_ANNUALIZABLE"
  | "COLLECTION_ANSWER_INCONSISTENT"
  | "COLLECTION_NOT_ANSWERED"
  | "UNMAPPED_ACCOUNT_TYPE"
  | "UNMAPPED_EMPLOYMENT_KIND"
  | "UNMAPPED_PROVINCE"
  | "UNMAPPED_EMPLOYER_MATCHING"
  | "UNMAPPED_WORKPLACE_PLAN"
  | "MULTIPLE_DB_PENSIONS"
  | "SPOUSAL_ATTRIBUTION_NOT_MODELLED"
  | "SPOUSAL_CONTRIBUTION_NOT_MODELLED"
  | "TIMING_NOT_ON_PRIMARY_TIMELINE"
  | "LEGACY_VALUE_NOT_CARRIED"
  | "ENGINE_ASSUMPTION_NOT_MET"
  | "CONTRADICTORY_INFORMATION"
  | "VALUE_NOT_USABLE"
  | "UNMAPPED_ELEMENT"
  | "LEGACY_REGISTERED_ACCOUNT_JOINT";

export interface MappingIssue {
  code: MappingIssueCode;
  /** Path of the profile (or legacy draft) element, e.g. "accounts[acc_1].balance". */
  path: string;
  /**
   * True when the issue leaves an engine-required input missing or
   * misrepresented, or leaves out of the projection something that could
   * change its result: income, an asset, a contribution, or a fact the engine
   * would otherwise assume. The draft must not be presented as a complete
   * plan, and no outlook may be shown for it (see serverView.ts).
   */
  blocking: boolean;
  detail: string;
}

/** The result of mapping a profile to the engine's draft. */
export interface ProfileMapping<D> {
  draft: D;
  issues: MappingIssue[];
}
