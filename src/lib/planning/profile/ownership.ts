/**
 * Ownership rules by account type, and the account-type table (issue #130).
 *
 * Each rule states its source. A type whose single-owner rule could not be
 * confirmed from a CRA or statute source in this change is marked
 * `confirmed: false` and is still treated as single-owner. A record that
 * breaks its type's rule is reported as a `MappingIssue`; it is never
 * reassigned to a person.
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
    source:
      "A prescribed RRIF is a RRIF (ITA s.146.3(1)) and inherits the single-annuitant rule; the Manitoba prescription itself was not re-read in this change.",
    confirmed: false,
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
    hasPensionJurisdiction: false,
    source: `${ITA} s.146.6(1) "holder" and "qualifying arrangement" (entered into with a qualifying individual).`,
    confirmed: true,
  },
  LIRA: {
    ownership: "single",
    engineType: "LIRA",
    hasPensionJurisdiction: true,
    source:
      "Locked-in money belongs to the former plan member under the governing pension standards legislation; the provincial and federal texts were not re-read in this change.",
    confirmed: false,
  },
  LIF: {
    ownership: "single",
    engineType: "LIF",
    hasPensionJurisdiction: true,
    source:
      "A LIF is a RRIF (ITA s.146.3(1), one annuitant) with locked-in terms under pension standards legislation; the locked-in texts were not re-read in this change.",
    confirmed: false,
  },
  DC_PENSION: {
    ownership: "single",
    engineType: "DCPP",
    hasPensionJurisdiction: true,
    source:
      "A defined-contribution account is the individual member's account under the governing pension standards legislation; not re-read in this change.",
    confirmed: false,
  },
  GROUP_RRSP: {
    ownership: "single",
    engineType: "RRSP",
    hasPensionJurisdiction: false,
    source:
      "A group RRSP is administered as individual RRSPs (ITA s.146(1), one annuitant each); no separate statutory text for group plans was consulted.",
    confirmed: false,
  },
  DPSP: {
    ownership: "single",
    engineType: null,
    unmappedReason: "The engine has no DPSP model.",
    hasPensionJurisdiction: false,
    source: `${ITA} s.147(1) "deferred profit sharing plan" (a plan for employees who are beneficiaries); s.147(1) has no "beneficiary" definition, so the individual-owner rule is not fully confirmed.`,
    confirmed: false,
  },
  RESP: {
    ownership: "joint_allowed",
    engineType: null,
    unmappedReason: "The engine has no RESP model.",
    hasPensionJurisdiction: false,
    source:
      'An RESP may have joint subscribers who are spouses (ITA s.146.1(1) "subscriber"); not re-read in this change.',
    confirmed: false,
  },
  RDSP: {
    ownership: "single",
    engineType: null,
    unmappedReason: "The engine has no RDSP model.",
    hasPensionJurisdiction: false,
    source: "An RDSP has one beneficiary (ITA s.146.4(1)); not re-read in this change.",
    confirmed: false,
  },
  CORPORATE: {
    ownership: "joint_allowed",
    engineType: null,
    unmappedReason:
      "Corporate investments belong to a corporation, not a person; the engine has no corporate model.",
    hasPensionJurisdiction: false,
    source: "Owned through shares of a corporation; outside personal-account tax law.",
    confirmed: false,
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
