/**
 * draftToProfile: builds a HouseholdProfile from a plan saved before the
 * profile existed (issue #130).
 *
 * - Person IDs are generated ONCE here. `ensureProfile` reuses a saved
 *   profile instead of generating new ones.
 * - The application cannot vouch for any legacy value: every value present
 *   becomes "estimated" and every null becomes "unknown". Nothing is "known".
 * - A legacy registered account recorded as joint keeps its joint ownership
 *   (never reassigned) and is reported as a `MappingIssue`.
 * - Values with no meaning in the profile (an age attached to a zero pension)
 *   are reported, not silently dropped.
 *
 * Imports types only from the engine; safe for client code.
 */

import type { AccountType, OwnerKey, PersonKey } from "../types";
import type { PersonDraft, PlanDraft } from "../draft";
import { annualAmount, estimated, legacyFact, oneTimeAmount, unknown } from "./frequency";
import { ACCOUNT_TYPE_RULES } from "./ownership";
import { parseProfile } from "./persist";
import { profileInStep } from "./sync";
import {
  PROFILE_SCHEMA_VERSION,
  type CollectionAnswer,
  type DefinedBenefitPlan,
  type EmploymentRecord,
  type HouseholdProfile,
  type MappingIssue,
  type Ownership,
  type PersonId,
  type ProfileAccount,
  type ProfileAccountType,
  type ProfilePerson,
  type RoomEntry,
} from "./types";

export interface DraftToProfileOptions {
  /** Id generator. Defaults to a random UUID. Tests inject a deterministic one. */
  newId?: () => string;
}

const ENGINE_TO_PROFILE_TYPE: Record<AccountType, ProfileAccountType> = {
  RRSP: "RRSP",
  RRIF: "RRIF",
  LIRA: "LIRA",
  LIF: "LIF",
  DCPP: "DC_PENSION",
  PRRIF: "PRRIF",
  TFSA: "TFSA",
  NONREG: "NON_REGISTERED",
};

function defaultId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

const room = (v: number | null | undefined): RoomEntry => ({
  amount: legacyFact(v),
  asOf: unknown(),
});

export function draftToProfile(
  draft: PlanDraft,
  opts: DraftToProfileOptions = {},
): { profile: HouseholdProfile; issues: MappingIssue[] } {
  const gen = opts.newId ?? defaultId;
  const issues: MappingIssue[] = [];
  const note = (code: MappingIssue["code"], path: string, blocking: boolean, detail: string) =>
    issues.push({ code, path, blocking, detail });

  // Person IDs, created once. Slot A becomes the primary person.
  const idOf: Partial<Record<PersonKey, PersonId>> = {};
  for (const p of draft.people) idOf[p.id] = idOf[p.id] ?? `person_${gen()}`;
  const ordered = [...draft.people].sort((a, b) => a.id.localeCompare(b.id));
  const primary = idOf.A ?? (ordered[0] ? idOf[ordered[0].id]! : `person_${gen()}`);

  const ownerToOwnership = (owner: OwnerKey, path: string): Ownership => {
    if (owner === "JOINT") {
      const ids = (["A", "B"] as const).map((k) => idOf[k]).filter((x): x is string => !!x);
      return { kind: "joint", ownerIds: ids };
    }
    const id = idOf[owner];
    if (!id)
      note(
        "UNKNOWN_PERSON_REFERENCE",
        path,
        true,
        `Legacy owner "${owner}" is not a person in this plan.`,
      );
    return { kind: "individual", ownerId: id ?? `missing_${owner}` };
  };

  const employmentAnswers: Record<PersonId, CollectionAnswer> = {};
  const employment: EmploymentRecord[] = [];
  const pensionAnswers: Record<PersonId, CollectionAnswer> = {};
  const pensions: DefinedBenefitPlan[] = [];

  const people: ProfilePerson[] = draft.people.map((p: PersonDraft) => {
    const id = idOf[p.id]!;
    const path = `people[${p.id}]`;

    // Employment: null = not answered, 0 = none, otherwise one employee record.
    if (p.employ == null) employmentAnswers[id] = "not_answered";
    else if (p.employ === 0) employmentAnswers[id] = "has_none";
    else {
      employmentAnswers[id] = "has_some";
      employment.push({
        id: `employment_${gen()}`,
        earnerId: id,
        kind: "employee",
        grossPay: annualAmount(p.employ),
        start: unknown(),
        expectedEnd: unknown(),
        pensionable: unknown(),
        insurable: unknown(),
      });
    }

    // Defined-benefit pension and bridge.
    const penEmpty = p.pen.amt == null || p.pen.amt === 0;
    const bridgeEmpty = (p.bridge.amt == null || p.bridge.amt === 0) && !p.bridge.sourceClass;
    const discardAge = (v: number | null, field: string) => {
      if (v != null && v !== 65)
        note(
          "LEGACY_VALUE_NOT_CARRIED",
          `${path}.${field}`,
          false,
          `An age of ${v} attached to a zero or empty amount has no meaning and is not carried; it normalizes to the engine's default.`,
        );
    };
    if (penEmpty && bridgeEmpty) {
      // "Has none" only when BOTH amounts are an explicit zero. If either was
      // left unanswered the person's pensions are not answered: the profile
      // holds one answer for both streams, and an unanswered amount must not
      // be read as "none". The explicit zero beside it is reported, not kept.
      const penUnanswered = p.pen.amt == null;
      const bridgeUnanswered = p.bridge.amt == null;
      pensionAnswers[id] = penUnanswered || bridgeUnanswered ? "not_answered" : "has_none";
      if (penUnanswered !== bridgeUnanswered) {
        note(
          "LEGACY_VALUE_NOT_CARRIED",
          `${path}.${penUnanswered ? "bridge.amt" : "pen.amt"}`,
          false,
          `An explicit zero ${penUnanswered ? "bridge" : "pension"} was saved beside an unanswered ${penUnanswered ? "pension" : "bridge"} amount. The person's pensions are kept as not answered, so the zero is not carried.`,
        );
      }
      discardAge(p.pen.age, "pen.age");
      discardAge(p.bridge.end, "bridge.end");
    } else {
      pensionAnswers[id] = "has_some";
      // Beside a recorded pension, a bridge amount that was never answered is
      // an UNKNOWN bridge, not "no bridge": only an explicit zero means none.
      const bridgeNone = bridgeEmpty && p.bridge.amt != null;
      if (bridgeNone) discardAge(p.bridge.end, "bridge.end");
      pensions.push({
        id: `pension_${gen()}`,
        kind: "defined_benefit",
        memberId: id,
        planName: "",
        pension: annualAmount(p.pen.amt),
        atAge: legacyFact(p.pen.age),
        indexation: unknown(),
        bridge: bridgeNone
          ? null
          : {
              amount: annualAmount(p.bridge.amt),
              endAge: legacyFact(p.bridge.end),
              sourceClass: legacyFact(p.bridge.sourceClass ?? null),
              eligibleAffirmed: p.bridge.eligibleAffirmed === true,
            },
        survivorForm: unknown(),
        jurisdiction: unknown(),
        // A legacy plan never recorded what the member pays into the plan.
        memberContribution: unknown(),
      });
    }

    return {
      id,
      firstName: p.firstName,
      lastName: p.lastName,
      dateOfBirth: legacyFact(p.dob),
      ageAtEntry: legacyFact(p.curAge),
      ...(p.gender ? { gender: p.gender } : {}),
      // 999 is what normalization fills in when no retirement age was given
      // (draft.ts); no screen writes it. It is not a statement that the
      // person has retired, so it stays unknown and maps back to a missing
      // age, which normalizes to the same 999.
      retirement:
        p.retAge == null || p.retAge === 999
          ? { status: "unknown" }
          : { status: "planned", age: estimated(p.retAge) },
      survivorScenario:
        p.deathAge == null
          ? { modelled: "not_answered" }
          : p.deathAge === 0
            ? { modelled: false }
            : { modelled: true, deathAge: estimated(p.deathAge) },
      cpp: { entitlementAt65: annualAmount(p.cpp.amt), startAge: legacyFact(p.cpp.age) },
      oas: { entitlementAt65: annualAmount(p.oas.amt), startAge: legacyFact(p.oas.age) },
      room: {
        rrspContributionRoom: room(p.rrspRoom),
        rrspDeductionLimit: room(p.rrspDeductionLimitOpen),
        rrspUndeductedContributions: room(p.rrspUndeductedContributions),
        pensionAdjustment: room(p.pensionAdjustment),
        tfsa: room(p.tfsaRoom),
        fhsa: room(null),
      },
    };
  });

  const accounts: ProfileAccount[] = draft.accounts.map((a) => {
    const path = `accounts[${a.id}]`;
    const type = ENGINE_TO_PROFILE_TYPE[a.type];
    const rule = ACCOUNT_TYPE_RULES[type];
    const ownership = ownerToOwnership(a.owner, `${path}.owner`);
    if (a.owner === "JOINT" && rule.ownership !== "joint_allowed") {
      note(
        "LEGACY_REGISTERED_ACCOUNT_JOINT",
        `${path}.owner`,
        true,
        `This ${a.type} was saved as jointly owned. Tax law ties it to one individual; it is kept as recorded and not reassigned. The household must say whose it is.`,
      );
    }
    // A cost base is a household fact only for non-registered money.
    const hasCostBase = rule.engineType === "NONREG";
    const contribNone = a.contrib === 0 && a.contribEnd === 0;
    const wdNone = a.wd === 0 && a.wdStart === 0 && a.wdEnd === 0;
    return {
      id: a.id,
      type,
      name: a.name,
      ownership,
      balance: legacyFact(a.bal),
      costBase: hasCostBase ? legacyFact(a.acb) : null,
      pensionJurisdiction: rule.hasPensionJurisdiction ? legacyFact(a.juris) : null,
      contributions: contribNone
        ? null
        : {
            amount: annualAmount(a.contrib),
            fromAge: null,
            toAge: a.contribEnd === 0 ? null : estimated(a.contribEnd),
          },
      scheduledWithdrawals: wdNone
        ? null
        : {
            amount: annualAmount(a.wd),
            fromAge: a.wdStart === 0 ? null : estimated(a.wdStart),
            toAge: a.wdEnd === 0 ? null : estimated(a.wdEnd),
          },
      model: {
        equityPercent: a.eq,
        returnMix: { ...a.mix },
        ...(a.retOverride !== undefined ? { returnOverride: a.retOverride } : {}),
        ...(a.yields !== undefined ? { yields: a.yields } : {}),
        conversionAge: a.conv === 0 ? null : a.conv,
        unlockPercent: a.unlock,
        engineJurisdictionPlaceholder: rule.hasPensionJurisdiction ? null : a.juris,
        engineCostBasePlaceholder: hasCostBase ? null : a.acb,
      },
    };
  });

  const answer = (n: number): CollectionAnswer => (n > 0 ? "has_some" : "not_answered");
  const rowId = (id: string | undefined, kind: string) => id ?? `${kind}_${gen()}`;

  const profile: HouseholdProfile = {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    people,
    primaryPersonId: primary,
    relationship: legacyFact(draft.planType),
    provinceOfResidence: legacyFact(draft.tax.provinceKey),
    spending: {
      retirementTarget: annualAmount(draft.spendNeed),
      current: annualAmount(draft.currentSpend),
    },
    priorities: [],
    planning: {
      taxYear: draft.taxYear,
      endAge: draft.endAge,
      inflation: draft.inflation,
      eqRet: draft.eqRet,
      fiRet: draft.fiRet,
      survivorPensionShare: draft.survivorPct,
      strategy: draft.strategy,
      taxOverrides: {
        fedBPA: draft.tax.fedBPA,
        provBPA: draft.tax.provBPA,
        oasThresh: draft.tax.oasThresh,
        lifRate: draft.tax.lifRate,
      },
    },
    employment: { answerByPerson: employmentAnswers, items: employment },
    pensions: { answerByPerson: pensionAnswers, items: pensions },
    accounts: { answer: answer(accounts.length), items: accounts },
    debts: {
      answer: answer(draft.liabilities.length),
      items: draft.liabilities.map((l) => ({
        id: rowId(l.id, "debt"),
        name: l.name,
        ownership: unknown<Ownership>(),
        balance: legacyFact(l.bal),
        rate: legacyFact(l.rate),
        payment: annualAmount(l.pay),
        ...(l.amortYears !== undefined ? { amortYears: l.amortYears } : {}),
      })),
    },
    realProperty: {
      answer: answer(draft.hardAssets.length),
      items: draft.hardAssets.map((h) => ({
        id: rowId(h.id, "property"),
        name: h.name,
        ownership: unknown<Ownership>(),
        value: legacyFact(h.val),
        costBase: legacyFact(h.acb),
        gainTaxable: legacyFact(h.taxable),
        model: {
          appreciation: h.apr,
          saleAge: h.sale,
          ...(h.buyAge !== undefined ? { buyAge: h.buyAge } : {}),
          ...(h.buyCost !== undefined ? { buyCost: h.buyCost } : {}),
          downsizeAge: h.dsAge,
          downsizePercent: h.dsPct,
          ...(h.sellCost !== undefined ? { sellCost: h.sellCost } : {}),
        },
      })),
    },
    plannedExpenses: {
      answer: answer(draft.expenses.length),
      items: draft.expenses.map((e) => ({
        id: rowId(e.id, "expense"),
        name: e.name,
        amount: oneTimeAmount(e.amt),
        at: { personId: primary, age: legacyFact(e.age) },
      })),
    },
    otherIncome: {
      answer: answer(draft.otherIncome.length),
      items: draft.otherIncome.map((o, i) => ({
        id: rowId(o.id, "income"),
        name: o.name,
        recipient: ownerToOwnership(o.owner, `otherIncome[${o.id ?? i}].owner`),
        amount: annualAmount(o.amt),
        startAge: legacyFact(o.start),
        endAge: legacyFact(o.end),
        taxable: legacyFact(o.taxable),
        indexed: legacyFact(o.indexed),
      })),
    },
    windfalls: {
      answer: answer(draft.lumpSums.length),
      items: draft.lumpSums.map((l, i) => {
        const recipient = ownerToOwnership(l.owner, `lumpSums[${l.id ?? i}].owner`);
        const recipientId = recipient.kind === "individual" ? recipient.ownerId : primary;
        return {
          id: rowId(l.id, "windfall"),
          name: l.name,
          recipientId,
          amount: oneTimeAmount(l.amt),
          at: { personId: recipientId, age: legacyFact(l.age) },
          destination: ENGINE_TO_PROFILE_TYPE[l.dest],
          taxable: legacyFact(l.taxable),
        };
      }),
    },
  };
  return { profile, issues };
}

/**
 * The profile for a saved plan: the stored one when it parses and still
 * describes the draft, otherwise one built from the legacy draft (person IDs
 * generated once, here). A stored profile is refused, never rebuilt over,
 * when its `schemaVersion` is unrecognized, when it is malformed, or when the
 * draft's engine fields are not the ones it was saved with (`OUT_OF_SYNC`:
 * the profile was not stored by `attachProfile`, or the draft was changed
 * since without going through it).
 */
export function ensureProfile(
  draft: PlanDraft,
  opts: DraftToProfileOptions = {},
):
  | { ok: true; profile: HouseholdProfile; created: boolean; issues: MappingIssue[] }
  | { ok: false; reason: string } {
  if (draft.profile !== undefined) {
    const parsed = parseProfile(draft.profile);
    if (!parsed.ok) return { ok: false, reason: parsed.reason };
    if (!profileInStep(draft)) return { ok: false, reason: "OUT_OF_SYNC" };
    return { ok: true, profile: parsed.profile, created: false, issues: [] };
  }
  const { profile, issues } = draftToProfile(draft, opts);
  return { ok: true, profile, created: true, issues };
}
