/**
 * Draft plans — what a client is part-way through entering.
 *
 * The engine (`PlanInputs`) is strict: every number is a number. A person
 * filling in a wizard has not answered most of it yet, and "not answered" is
 * not the same as zero. So intake works on a `PlanDraft`, where every
 * person-specific field starts as `null`, and only a complete draft is
 * normalized into `PlanInputs` for the engine to run.
 *
 * This keeps unanswered state out of the calculation layer entirely.
 */

import type {
  AccountInput,
  AccountType,
  BridgeInput,
  BridgeSourceClass,
  CppComponentInput,
  ExpenseInput,
  HardAssetInput,
  LiabilityInput,
  LumpSumInput,
  OtherIncomeInput,
  PersonInput,
  PersonKey,
  PlanInputs,
  PlanType,
  ProvinceKey,
  WithdrawalStrategy,
} from "./types";
import type { HouseholdProfile } from "./profile/types";
import { effectiveCurrentAge } from "./ages";
import { getProvince, getTaxYear, LATEST_TAX_YEAR } from "./taxYears";

/** Every property becomes answerable-or-not. */
type Unanswered<T> = { [K in keyof T]: T[K] | null };

export type BenefitDraft = { amt: number | null; age: number | null };
export type BridgeDraft = {
  amt: number | null;
  end: number | null;
  /**
   * Source classification answered in intake. Absent/null means unanswered,
   * which the engine treats as a temporary RPP bridge (not credit-eligible).
   */
  sourceClass?: BridgeSourceClass | null;
  /**
   * Explicit affirmation that the stream is an RPP lifetime retirement
   * benefit. Never inferred; only meaningful when sourceClass is RPP_LIFETIME.
   */
  eligibleAffirmed?: boolean;
};

/** Source classes offered in intake, in display order. */
export const BRIDGE_SOURCE_CLASSES: { value: BridgeSourceClass; label: string }[] = [
  { value: "RPP_BRIDGE", label: "Registered pension plan bridge (temporary, to 65)" },
  { value: "RPP_LIFETIME", label: "Registered pension plan lifetime retirement benefit" },
  { value: "RCA", label: "Retirement compensation arrangement (RCA)" },
  { value: "SERP", label: "Supplementary executive retirement plan (SERP)" },
  { value: "NONREG", label: "Non-registered employer supplement" },
  { value: "OTHER", label: "Other / not sure" },
];

/**
 * Change the source class of a bridge draft. Affirmation is only permitted
 * for an RPP lifetime retirement benefit, so moving to any other class
 * clears it; moving TO RPP_LIFETIME never sets it — the client must tick it.
 */
export function withBridgeSourceClass(b: BridgeDraft, sourceClass: BridgeSourceClass): BridgeDraft {
  return {
    ...b,
    sourceClass,
    eligibleAffirmed: sourceClass === "RPP_LIFETIME" ? b.eligibleAffirmed === true : false,
  };
}

/**
 * Set the affirmation. Ignored (forced false) unless the stream is classified
 * as an RPP lifetime retirement benefit.
 */
export function withBridgeAffirmation(b: BridgeDraft, affirmed: boolean): BridgeDraft {
  return { ...b, eligibleAffirmed: b.sourceClass === "RPP_LIFETIME" && affirmed === true };
}

/**
 * Engine bridge input from a draft. Plans that never answered the source
 * question normalize exactly as before (no sourceClass / eligibleAffirmed
 * keys), which the engine reads as a temporary, non-eligible bridge.
 */
export function normalizeBridge(b: BridgeDraft): BridgeInput {
  const base: BridgeInput = { amt: num(b.amt, 0), end: num(b.end, 65) };
  if (!b.sourceClass) return base;
  return {
    ...base,
    sourceClass: b.sourceClass,
    eligibleAffirmed: b.sourceClass === "RPP_LIFETIME" && b.eligibleAffirmed === true,
  };
}

export interface PersonDraft {
  id: PersonKey;
  firstName: string;
  lastName: string;
  dob: string | null;
  curAge: number | null;
  retAge: number | null;
  employ: number | null;
  deathAge: number | null;
  cpp: BenefitDraft;
  /**
   * Issue #124: optional CPP component record (annual, age-65 basis) read by
   * the s.58(2) survivor's-pension component path. Absent on every plan saved
   * before this field existed, and absent whenever the three portions were
   * left blank. Intake stores only a complete record that passed
   * `validateCppComponentInput()`; it is never derived from `cpp.amt`.
   */
  cppComponents?: CppComponentInput | null;
  oas: BenefitDraft;
  pen: BenefitDraft;
  bridge: BridgeDraft;
  gender?: string;
  tfsaRoom: number | null;
  rrspRoom: number | null;
  /** RRSP deduction limit from the Notice of Assessment. */
  rrspDeductionLimitOpen: number | null;
  /** Contributions already made but not yet deducted. */
  rrspUndeductedContributions: number | null;
  /** Pension adjustment. Null means unknown, which is disclosed, not assumed. */
  pensionAdjustment: number | null;
}

export interface TaxSettingsDraft {
  /** Chosen by the client in intake; null until they pick. */
  provinceKey: ProvinceKey | null;
  /** Overrides of the statutory figures. Null means "use the rules layer". */
  fedBPA: number | null;
  provBPA: number | null;
  oasThresh: number | null;
  lifRate: number | null;
}

export interface PlanDraft {
  taxYear: number;
  planType: PlanType;
  endAge: number;
  inflation: number;
  eqRet: number;
  fiRet: number;
  survivorPct: number;
  strategy: WithdrawalStrategy;
  /** Household after-tax spending need in retirement. Null until they say. */
  spendNeed: number | null;
  /** Household after-tax spending today, while working. Null until they say. */
  currentSpend: number | null;
  tax: TaxSettingsDraft;
  people: PersonDraft[];
  accounts: AccountInput[];
  expenses: ExpenseInput[];
  otherIncome: OtherIncomeInput[];
  lumpSums: LumpSumInput[];
  hardAssets: HardAssetInput[];
  liabilities: LiabilityInput[];
  /**
   * Issue #130: optional, versioned household profile, stored as-is inside
   * the saved draft JSON. Stored JSON is untrusted: read it only through
   * `parseProfile`, which refuses an unrecognized `schemaVersion`.
   * `normalizeDraft` never reads it, so engine inputs are identical with and
   * without it.
   */
  profile?: HouseholdProfile;
  /**
   * Issue #130: the fingerprint of this draft's engine fields at the moment
   * `profile` was stored (written only by `attachProfile`, profile/sync.ts).
   * A stored profile is used only while this still matches, so a change to
   * the draft that bypasses the profile cannot go unnoticed. `normalizeDraft`
   * never reads it.
   */
  profileFingerprint?: string;
}

/** Display names for the account types, used when a client leaves it blank. */
export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  RRSP: "RRSP",
  RRIF: "RRIF",
  TFSA: "TFSA",
  NONREG: "Non-registered account",
  LIRA: "LIRA",
  LIF: "LIF",
  PRRIF: "Prescribed RRIF (PRRIF)",

  DCPP: "Defined-contribution pension",
};

export function accountTypeLabel(t: AccountType): string {
  return ACCOUNT_TYPE_LABELS[t] ?? t;
}

const num = (v: number | null | undefined, fallback: number) =>
  v == null || Number.isNaN(v) ? fallback : v;

/** The three portions only, copied as entered: never rounded, derived or defaulted. */
function copyCppComponents(c: CppComponentInput): CppComponentInput {
  return {
    base: c.base,
    firstAdditional: c.firstAdditional,
    secondAdditional: c.secondAdditional,
  };
}

function normalizePerson(p: PersonDraft): PersonInput {
  const curAge = effectiveCurrentAge(p.dob, p.curAge);
  if (curAge == null) {
    throw new Error(
      `Cannot normalize person ${p.id}: a valid date of birth or persisted current age is required.`,
    );
  }

  return {
    id: p.id,
    firstName: p.firstName,
    lastName: p.lastName,
    ...(p.dob ? { dob: p.dob } : {}),
    curAge,
    // 999 is the engine's "never works" sentinel; a client who hasn't given a
    // retirement age is not asserting that they retire today.
    retAge: num(p.retAge, 999),
    employ: num(p.employ, 0),
    deathAge: num(p.deathAge, 0),
    cpp: { amt: num(p.cpp.amt, 0), age: num(p.cpp.age, 65) },
    // Pass-through only (#124): no key at all when there is no record, so a
    // plan without it normalizes exactly as before. The engine validates it.
    ...(p.cppComponents != null ? { cppComponents: copyCppComponents(p.cppComponents) } : {}),
    oas: { amt: num(p.oas.amt, 0), age: num(p.oas.age, 65) },
    pen: { amt: num(p.pen.amt, 0), age: num(p.pen.age, 65) },
    bridge: normalizeBridge(p.bridge),
    ...(p.gender ? { gender: p.gender } : {}),
    tfsaRoom: p.tfsaRoom,
    rrspRoom: p.rrspRoom,
    rrspDeductionLimitOpen: p.rrspDeductionLimitOpen,
    rrspUndeductedContributions: p.rrspUndeductedContributions,
    pensionAdjustment: p.pensionAdjustment,
  };
}

/**
 * Turn a draft into engine inputs. Unanswered statutory overrides fall back to
 * the rules layer for the chosen tax year and province — never to a number
 * hard-coded here.
 */
export function normalizeDraft(d: PlanDraft): PlanInputs {
  const year = getTaxYear(d.taxYear);
  const provinceKey: ProvinceKey = d.tax.provinceKey ?? "ON";
  const prov = getProvince(year, provinceKey);
  return {
    taxYear: d.taxYear,
    planType: d.planType,
    endAge: d.endAge,
    inflation: d.inflation,
    spendNeed: num(d.spendNeed, 0),
    currentSpend: d.currentSpend,
    eqRet: d.eqRet,
    fiRet: d.fiRet,
    survivorPct: d.survivorPct,
    strategy: d.strategy,
    tax: {
      provinceKey,
      fedBPA: num(d.tax.fedBPA, year.fedBpaMax),
      provBPA: num(d.tax.provBPA, prov.bpa),
      oasThresh: num(d.tax.oasThresh, year.oasThreshold),
      lifRate: num(d.tax.lifRate, 6.0),
    },
    people: d.people.map(normalizePerson),
    accounts: d.accounts.map((a) => ({
      ...a,
      name: a.name?.trim() || accountTypeLabel(a.type),
    })),
    expenses: d.expenses,
    otherIncome: d.otherIncome,
    lumpSums: d.lumpSums,
    hardAssets: d.hardAssets,
    liabilities: d.liabilities,
  };
}

/** Convenience for tests and for reopening a completed plan as a draft. */
export function draftFromInputs(p: PlanInputs): PlanDraft {
  return {
    taxYear: p.taxYear,
    planType: p.planType,
    endAge: p.endAge,
    inflation: p.inflation,
    eqRet: p.eqRet,
    fiRet: p.fiRet,
    survivorPct: p.survivorPct,
    strategy: p.strategy,
    spendNeed: p.spendNeed,
    currentSpend: p.currentSpend ?? null,
    tax: { ...p.tax },
    people: p.people.map((x) => ({
      id: x.id,
      firstName: x.firstName,
      lastName: x.lastName,
      dob: x.dob ?? null,
      curAge: x.curAge,
      retAge: x.retAge,
      employ: x.employ,
      deathAge: x.deathAge,
      cpp: { ...x.cpp },
      ...(x.cppComponents != null ? { cppComponents: copyCppComponents(x.cppComponents) } : {}),
      oas: { ...x.oas },
      pen: { ...x.pen },
      bridge: { ...x.bridge },
      ...(x.gender ? { gender: x.gender } : {}),
      tfsaRoom: x.tfsaRoom ?? null,
      rrspRoom: x.rrspRoom ?? null,
      rrspDeductionLimitOpen: x.rrspDeductionLimitOpen ?? null,
      rrspUndeductedContributions: x.rrspUndeductedContributions ?? null,
      pensionAdjustment: x.pensionAdjustment ?? null,
    })),
    accounts: p.accounts,
    expenses: p.expenses,
    otherIncome: p.otherIncome,
    lumpSums: p.lumpSums,
    hardAssets: p.hardAssets,
    liabilities: p.liabilities,
  };
}

export const LATEST_YEAR = LATEST_TAX_YEAR;
export type { Unanswered };
