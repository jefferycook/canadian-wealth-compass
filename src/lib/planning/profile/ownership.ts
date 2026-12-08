/**
 * Ownership rules by account type, and the account-type table (issue #130).
 *
 * Each rule states its source. Every rule was read in a statute, regulation
 * or regulator source (`confirmed: true`); the two that are not statutory
 * rules at all (corporate investments, and plain non-registered money) say
 * so. A record that breaks its type's rule is reported as a `MappingIssue`;
 * it is never reassigned to a person.
 *
 * Sources read 2026-12-08: the federal Income Tax Act on
 * laws-lois.justice.gc.ca (Act current to 2026-11-12), Ontario Regulation 909
 * on ontario.ca/laws, the Manitoba pension regulator's Policy Bulletin 3, and
 * Retraite Quebec's description of group RRSPs.
 */

import type { AccountType } from "../types";
import type { MappingIssue, Ownership, PersonId, ProfileAccountType } from "./types";

export type OwnershipRule = "single" | "spousal" | "joint_allowed";

export interface AccountTypeRule {
  ownership: OwnershipRule;
  /** The engine account type, or null when the engine has no model of it. */
  engineType: AccountType | null;
  /** Why the type has no engine model, when it has none. */
  unmappedReason?: string;
  /**
   * For a type with no engine model: whether leaving its BALANCE out of the
   * projection changes the household's retirement outlook. True for money
   * that is the person's own to retire on. False only where the balance is
   * set aside for someone else's purpose (an RESP, for a child's education).
   * Contribution and withdrawal flows on an unmapped account always matter,
   * because they move the household's cash.
   */
  omittedBalanceMatters?: boolean;
  /** Whether the record carries a pension jurisdiction. */
  hasPensionJurisdiction: boolean;
  source: string;
  confirmed: boolean;
}

const ITA = "Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.))";

export const ACCOUNT_TYPE_RULES: Record<ProfileAccountType, AccountTypeRule> = {
  RRSP: {
    ownership: "single",
    engineType: "RRSP",
    hasPensionJurisdiction: false,
    source: `${ITA} s.146(1) "annuitant" and "retirement savings plan": the plan is for one individual annuitant.`,
    confirmed: true,
  },
  SPOUSAL_RRSP: {
    ownership: "spousal",
    engineType: "RRSP",
    hasPensionJurisdiction: false,
    source: `${ITA} s.146(1) "spousal or common-law partner plan" and s.146(8.3): the annuitant and the contributing spouse are distinct; withdrawals may be attributed to the contributor.`,
    confirmed: true,
  },
  RRIF: {
    ownership: "single",
    engineType: "RRIF",
    hasPensionJurisdiction: false,
    source: `${ITA} s.146.3(1) "annuitant" and "retirement income fund": an arrangement between a carrier and one annuitant.`,
    confirmed: true,
  },
  PRRIF: {
    ownership: "single",
    engineType: "PRRIF",
    hasPensionJurisdiction: true,
    source: `Manitoba's regulator describes a prescribed RRIF as a registered retirement income fund as defined in the Income Tax Act (Canada) whose contract meets the Pension Benefits Regulation (Office of the Superintendent, Pension Commission, Policy Bulletin 3; The Pension Benefits Act s.21.4). It is therefore a RRIF with one annuitant (${ITA} s.146.3(1)).`,
    confirmed: true,
  },
  TFSA: {
    ownership: "single",
    engineType: "TFSA",
    hasPensionJurisdiction: false,
    source: `${ITA} s.146.2(1) "holder" and "qualifying arrangement" (entered into with one individual) and s.146.2(2)(a)-(c) (exclusive benefit of the holder; only the holder contributes).`,
    confirmed: true,
  },
  FHSA: {
    ownership: "single",
    engineType: null,
    unmappedReason: "The engine has no FHSA model.",
    omittedBalanceMatters: true,
    hasPensionJurisdiction: false,
    source: `${ITA} s.146.6(1) "holder" and "qualifying arrangement" (entered into with a qualifying individual).`,
    confirmed: true,
  },
  LIRA: {
    ownership: "single",
    engineType: "LIRA",
    hasPensionJurisdiction: true,
    source: `Ontario Reg. 909 s.1(1): a "locked-in retirement account" means an RRSP that meets the requirements of Schedule 3. An RRSP has one annuitant (${ITA} s.146(1)). Read for Ontario (consolidation of 2025-01-01); the locked-in texts of other jurisdictions were not re-read, and the one-annuitant rule itself is federal.`,
    confirmed: true,
  },
  LIF: {
    ownership: "single",
    engineType: "LIF",
    hasPensionJurisdiction: true,
    source: `Ontario Reg. 909 s.1(1): a "life income fund" means an RRIF that meets the requirements of either Schedule 1 or Schedule 1.1. A RRIF has one annuitant (${ITA} s.146.3(1)). Read for Ontario (consolidation of 2025-01-01); the locked-in texts of other jurisdictions were not re-read, and the one-annuitant rule itself is federal.`,
    confirmed: true,
  },
  DC_PENSION: {
    ownership: "single",
    engineType: "DCPP",
    hasPensionJurisdiction: true,
    source: `${ITA} s.147.1(1) "money purchase provision": terms that require a separate account for each member, whose benefits are determined solely by that account; and "member": an individual with a right to benefits under the plan.`,
    confirmed: true,
  },
  GROUP_RRSP: {
    ownership: "single",
    engineType: "RRSP",
    hasPensionJurisdiction: false,
    source: `The Income Tax Act has no separate group plan: each participant's contract is an RRSP with one annuitant (${ITA} s.146(1)). Retraite Quebec describes a group RRSP as a collection of individual RRSPs, with an individual contract registered for each participating employee.`,
    confirmed: true,
  },
  DPSP: {
    ownership: "single",
    engineType: null,
    unmappedReason: "The engine has no DPSP model.",
    omittedBalanceMatters: true,
    hasPensionJurisdiction: false,
    source: `${ITA} s.147(2)(a): each payment to the trustee is allocated to the individual beneficiary for whom it was made; s.147(2)(i): each amount allocated vests irrevocably in that beneficiary.`,
    confirmed: true,
  },
  RESP: {
    ownership: "joint_allowed",
    engineType: null,
    unmappedReason: "The engine has no RESP model.",
    // Set aside for a child's education: not money the household retires on.
    omittedBalanceMatters: false,
    hasPensionJurisdiction: false,
    source: `${ITA} s.146.1(1) "education savings plan": entered into by an individual, or by an individual and that individual's spouse or common-law partner together. Joint subscribers are therefore possible only between spouses or partners.`,
    confirmed: true,
  },
  RDSP: {
    ownership: "single",
    engineType: null,
    unmappedReason: "The engine has no RDSP model.",
    omittedBalanceMatters: true,
    hasPensionJurisdiction: false,
    source: `${ITA} s.146.4(1) "disability savings plan": a plan has one beneficiary; s.146.4(4)(a)(i): it is operated exclusively for the benefit of that beneficiary. A plan may have more than one holder; the owner recorded here is the beneficiary.`,
    confirmed: true,
  },
  CORPORATE: {
    ownership: "joint_allowed",
    engineType: null,
    unmappedReason:
      "Corporate investments belong to a corporation, not a person; the engine has no corporate model.",
    omittedBalanceMatters: true,
    hasPensionJurisdiction: false,
    source:
      "Not a statutory account type. The investments belong to the corporation and its shares to their holders, so no registered-plan ownership rule applies.",
    confirmed: true,
  },
  NON_REGISTERED: {
    ownership: "joint_allowed",
    engineType: "NONREG",
    hasPensionJurisdiction: false,
    source:
      "No registered-plan rule applies; joint ownership is a matter of property law (owner direction, issue #130). Income attribution between spouses is not modelled.",
    confirmed: true,
  },
  CASH: {
    ownership: "joint_allowed",
    engineType: "NONREG",
    hasPensionJurisdiction: false,
    source:
      "No registered-plan rule applies; joint ownership is a matter of property law (owner direction, issue #130).",
    confirmed: true,
  },
};

/** Joint ownership rules for non-account records (owner direction, issue #130). */
export const RECORD_OWNERSHIP_RULES = {
  realProperty: "joint_allowed",
  liability: "joint_allowed",
  otherIncome: "joint_allowed",
} as const satisfies Record<string, OwnershipRule>;

export type OwnershipCheck =
  { ok: true; ownership: Ownership } | { ok: false; issue: MappingIssue };

/**
 * Check a record's ownership against its rule. Returns an issue, never a
 * reassigned owner.
 */
export function checkOwnership(
  ownership: unknown,
  rule: OwnershipRule,
  personIds: ReadonlySet<PersonId>,
  path: string,
): OwnershipCheck {
  const fail = (code: MappingIssue["code"], detail: string): OwnershipCheck => ({
    ok: false,
    issue: { code, path: `${path}.ownership`, blocking: true, detail },
  });
  const o = ownership as {
    kind?: unknown;
    ownerId?: unknown;
    ownerIds?: unknown;
    annuitantId?: unknown;
    contributorId?: unknown;
  } | null;
  if (!o || typeof o !== "object" || typeof o.kind !== "string") {
    return fail("OWNERSHIP_NOT_RECOGNISED", "The record has no recognisable owner.");
  }
  const refs: unknown[] =
    o.kind === "individual"
      ? [o.ownerId]
      : o.kind === "joint"
        ? Array.isArray(o.ownerIds)
          ? o.ownerIds
          : [undefined]
        : o.kind === "spousal"
          ? [o.annuitantId, o.contributorId]
          : [];
  if (o.kind !== "individual" && o.kind !== "joint" && o.kind !== "spousal") {
    return fail(
      "OWNERSHIP_NOT_RECOGNISED",
      `Owner kind "${String(o.kind)}" is not an ownership; there is no household owner.`,
    );
  }
  for (const r of refs) {
    if (typeof r !== "string" || !personIds.has(r)) {
      return fail(
        "UNKNOWN_PERSON_REFERENCE",
        `Owner reference ${String(r)} is not a person in this profile.`,
      );
    }
  }
  if (o.kind === "joint") {
    const ids = o.ownerIds as string[];
    if (rule !== "joint_allowed") {
      return fail(
        "OWNERSHIP_NOT_ALLOWED_FOR_TYPE",
        "This type is held by one individual under tax law and cannot be owned jointly.",
      );
    }
    if (ids.length < 2 || new Set(ids).size !== ids.length) {
      return fail(
        "OWNERSHIP_NOT_REPRESENTABLE",
        "Joint ownership needs two or more distinct owners.",
      );
    }
  }
  if (o.kind === "spousal") {
    if (rule !== "spousal") {
      return fail(
        "OWNERSHIP_NOT_ALLOWED_FOR_TYPE",
        "Only a spousal RRSP records an annuitant and a contributor.",
      );
    }
    if (o.annuitantId === o.contributorId) {
      return fail(
        "OWNERSHIP_NOT_ALLOWED_FOR_TYPE",
        "A spousal RRSP's annuitant and contributor must be different people.",
      );
    }
  }
  if (o.kind === "individual" && rule === "spousal") {
    return fail(
      "OWNERSHIP_NOT_ALLOWED_FOR_TYPE",
      "A spousal RRSP must record its annuitant and its contributor separately.",
    );
  }
  return { ok: true, ownership: o as Ownership };
}
