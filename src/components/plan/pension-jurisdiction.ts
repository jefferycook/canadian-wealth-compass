/**
 * Wizard validation for the pension jurisdiction of locked-in money
 * (issue #107, CWC-T-18).
 *
 * UI-only. This module reads the engine's rule records through the existing
 * read-only helpers in `@/lib/planning/registered` and never changes engine
 * behaviour. Its job is to stop the wizard from proceeding with a LIRA, a LIF
 * or a defined-contribution pension whose pension jurisdiction is missing,
 * unknown or not yet supported, and to say why. It never substitutes a default
 * jurisdiction.
 */
import type { PlanDraft } from "@/lib/planning/draft";
import { accountTypeLabel } from "@/lib/planning/draft";
import { UNLOCK_RULES, recordStatus, tryUnlockRule } from "@/lib/planning/registered";
import type { AccountInput, AccountType, JurisdictionKey } from "@/lib/planning/types";

/**
 * Account types whose money is locked in and governed by a pension
 * jurisdiction. A defined-contribution pension is one of them: the engine
 * holds its money as locked before conversion and applies the jurisdiction's
 * unlocking and LIF rules to it afterwards. The list mirrors the engine's
 * `UNLOCK_SOURCE_TYPES`; a test keeps the two equal, so the engine module is
 * not imported into client code.
 */
export function isLockedInType(t: AccountType): boolean {
  return t === "LIRA" || t === "LIF" || t === "DCPP";
}

export interface PensionJurisdictionOption {
  value: JurisdictionKey;
  label: string;
  supported: boolean;
  /** Unsupported jurisdictions are listed but cannot be chosen. */
  disabled: boolean;
}

/**
 * Every pension jurisdiction the engine has a rule record for, with its
 * supported/unsupported state. A jurisdiction is unsupported when the worst
 * status across its rule components is UNSUPPORTED, the same display rule the
 * selector already used. Unsupported entries stay visible (so a saved plan that
 * holds one still renders) but are disabled for new selection.
 */
export const PENSION_JURISDICTION_OPTIONS: PensionJurisdictionOption[] = (
  Object.keys(UNLOCK_RULES) as JurisdictionKey[]
).map((key) => {
  const supported = recordStatus(key) !== "UNSUPPORTED";
  const name = UNLOCK_RULES[key].name;
  return {
    value: key,
    label: supported ? name : `${name} — not yet supported`,
    supported,
    disabled: !supported,
  };
});

/**
 * Jurisdiction coverage, stated explicitly (issue #107 asks for it).
 *
 * - `supported`: has a rule record whose worst component status is not
 *   UNSUPPORTED. It can be chosen.
 * - `unsupported`: has a rule record that is UNSUPPORTED. It stays listed so a
 *   saved plan that holds it still renders, it cannot be chosen, and it blocks.
 * - Anything else is not represented at all. The engine has no rule record for
 *   it, so the selector cannot offer it, and an account that holds such a value
 *   is reported as unknown and blocks.
 *
 * Both lists are derived from the engine's records. A test pins them, so a
 * change in coverage is a visible change and never a silent one.
 */
export const PENSION_JURISDICTION_COVERAGE: {
  supported: JurisdictionKey[];
  unsupported: JurisdictionKey[];
} = {
  supported: PENSION_JURISDICTION_OPTIONS.filter((o) => o.supported).map((o) => o.value),
  unsupported: PENSION_JURISDICTION_OPTIONS.filter((o) => !o.supported).map((o) => o.value),
};

/**
 * Shown under the selector for every locked-in account. A person whose pension
 * jurisdiction is not offered must not be nudged into choosing another one:
 * that would apply the wrong jurisdiction's rules to their money.
 */
export const PENSION_JURISDICTION_NOT_LISTED_NOTE =
  "Not in this list? Leave this unanswered. Results stay withheld until that jurisdiction " +
  "is supported. Do not choose a different jurisdiction: its rules would not apply to " +
  "this money.";

export type PensionJurisdictionProblem = "missing" | "unknown" | "unsupported";

export interface PensionJurisdictionIssue {
  accountId: string;
  problem: PensionJurisdictionProblem;
  /** Short phrase suitable for a "still needed" list. */
  gap: string;
  /** Full explanatory message shown beside the selector. */
  message: string;
}

function accountLabel(a: AccountInput): string {
  return a.name?.trim() || accountTypeLabel(a.type);
}

/**
 * The blocking problem with one account's pension jurisdiction, or null when
 * there is none. Non-locked-in accounts never have a problem: the field does
 * not apply to them.
 */
export function pensionJurisdictionIssue(a: AccountInput): PensionJurisdictionIssue | null {
  if (!isLockedInType(a.type)) return null;
  const label = accountLabel(a);
  const juris = a.juris as JurisdictionKey | undefined | null;

  if (!juris) {
    return {
      accountId: a.id,
      problem: "missing",
      gap: `pension jurisdiction for ${label}`,
      message:
        "Choose the pension jurisdiction for this locked-in account. It is where the pension " +
        "was earned, not where you live, and it sets the unlocking and LIF rules. No " +
        "jurisdiction is assumed for you.",
    };
  }

  const rule = tryUnlockRule(juris);
  if (!rule) {
    return {
      accountId: a.id,
      problem: "unknown",
      gap: `a recognised pension jurisdiction for ${label}`,
      message:
        `"${String(juris)}" is not a pension jurisdiction this planner recognises. Choose ` +
        "the jurisdiction where the pension was earned. No other jurisdiction's rules are " +
        "substituted.",
    };
  }

  if (recordStatus(juris) === "UNSUPPORTED") {
    return {
      accountId: a.id,
      problem: "unsupported",
      gap: `a supported pension jurisdiction for ${label} (${rule.name} is not yet supported)`,
      message:
        `${rule.name} locked-in rules are not yet supported, so this account cannot be ` +
        "projected and results are withheld. No other province's rules are substituted. " +
        "If the pension was earned under a different jurisdiction, choose that one instead.",
    };
  }

  return null;
}

/** Every blocking pension-jurisdiction problem in the draft, in account order. */
export function pensionJurisdictionIssues(d: PlanDraft): PensionJurisdictionIssue[] {
  const out: PensionJurisdictionIssue[] = [];
  for (const a of d.accounts) {
    const issue = pensionJurisdictionIssue(a);
    if (issue) out.push(issue);
  }
  return out;
}

/**
 * Change an account's type. Moving a non-locked-in account into a locked-in
 * type (LIRA, LIF or defined-contribution pension) clears its pension
 * jurisdiction so the client must choose one explicitly: a value carried over
 * from an RRSP or a new-account default is never a silent choice of governing
 * law.
 */
export function withAccountType(a: AccountInput, type: AccountType): AccountInput {
  if (isLockedInType(type) && !isLockedInType(a.type)) {
    const { juris: _discarded, ...rest } = a;
    // The engine already treats an absent jurisdiction as a refusal (see
    // `tryUnlockRule`); the wizard blocks until one is chosen.
    return { ...rest, type } as AccountInput;
  }
  return { ...a, type };
}
