/**
 * Issue #130: HouseholdProfile and its mapping to the canonical engine types.
 * Synthetic data only.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { draftFromInputs, normalizeDraft, type PlanDraft } from "../draft";
import { newPlanDraft } from "../defaults";
import { runPlan } from "../engine";
import { spousalRights } from "../projection";
import * as fixtures from "../fixtures";
import * as frozen from "../phase0-freeze.fixtures";
import { runScenario } from "../scenario";
import { STRATEGY_LABELS } from "../strategy";
import { getTaxYear, LATEST_TAX_YEAR, provinceKeys } from "../taxYears";
import type { ComponentStatusEntry, PlanInputs, ProvinceKey } from "../types";
import { capabilityFor } from "./capability";
import { PROFILE_ELEMENTS } from "./elements";
import { annualize, estimated, FREQUENCIES, known, unknown } from "./frequency";
import { draftToProfile, ensureProfile } from "./fromDraft";
import { ACCOUNT_TYPE_RULES } from "./ownership";
import { parseProfile, serializeProfile } from "./persist";
import { buildProfileView } from "./serverView";
import { engineSlots } from "./slots";
import { attachProfile, canonicalJson, engineFingerprint, profileInStep } from "./sync";
import {
  ENGINE_LATEST_TAX_YEAR,
  ENGINE_TAX_PROVINCES,
  mappingIsComplete,
  profileToDraft,
} from "./toDraft";
import type {
  CapitalAccumulationPlan,
  DefinedBenefitPlan,
  Fact,
  Frequency,
  HouseholdProfile,
  MappingIssue,
  Ownership,
  PlanContribution,
  ProfileAccount,
  ProfileAccountType,
  ProfilePerson,
  ProfileRealProperty,
} from "./types";
import { ENGINE_STRATEGIES } from "./values";
import { OMITTED_PROJECTION_COLUMNS, outlookView, projectionRowsView } from "./views";

/*
 * The engine reads today's date twice: normalization takes a person's age
 * from their date of birth on today's date, and the projection starts in
 * today's calendar year. These tests state ages and years in their comments
 * and assert figures for 2026, so the date is fixed for the whole file.
 * Without this, they would start to fail on 1 January 2027.
 */
const TODAY = new Date(2026, 11, 8);
vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(TODAY);

/* ------------------------------------------------------------------ */
/* Builders                                                            */
/* ------------------------------------------------------------------ */

function counter(prefix = "id") {
  let n = 0;
  return () => `${prefix}${++n}`;
}

const room = (v?: number) => ({
  amount: v == null ? unknown<number>() : known(v),
  asOf: v == null ? unknown<string>() : known("2026-01-01"),
});

function person(id: string, first: string, over: Partial<ProfilePerson> = {}): ProfilePerson {
  return {
    id,
    firstName: first,
    lastName: "Synthetic",
    dateOfBirth: known("1966-06-15"),
    ageAtEntry: unknown(),
    retirement: { status: "planned", age: known(65) },
    survivorScenario: { modelled: false },
    cpp: { entitlementAt65: { amount: known(1000), frequency: "monthly" }, startAge: known(65) },
    oas: { entitlementAt65: { amount: known(700), frequency: "monthly" }, startAge: known(65) },
    room: {
      rrspContributionRoom: room(20000),
      rrspDeductionLimit: room(20000),
      rrspUndeductedContributions: room(0),
      pensionAdjustment: room(0),
      tfsa: room(15000),
      fhsa: room(),
    },
    ...over,
  };
}

function account(
  id: string,
  type: ProfileAccountType,
  ownerId: string,
  over: Partial<ProfileAccount> = {},
): ProfileAccount {
  const rule = ACCOUNT_TYPE_RULES[type];
  return {
    id,
    type,
    name: type,
    ownership: { kind: "individual", ownerId },
    balance: known(100000),
    // A registered plan has no cost base; unmapped types simply carry one.
    costBase: rule.engineType === null || rule.engineType === "NONREG" ? known(80000) : null,
    pensionJurisdiction: rule.hasPensionJurisdiction ? known("ON") : null,
    contributions: null,
    scheduledWithdrawals: null,
    model: {
      equityPercent: 60,
      returnMix: { int: 0.3, div: 0.3, cg: 0.4 },
      conversionAge: null,
      unlockPercent: 0,
      engineJurisdictionPlaceholder: null,
      engineCostBasePlaceholder: null,
    },
    ...over,
  };
}

const P1 = "person_7f3a";
const P2 = "person_c21e";

function coupleProfile(): HouseholdProfile {
  return {
    schemaVersion: 1,
    people: [person(P1, "Ada"), person(P2, "Bo")],
    primaryPersonId: P1,
    relationship: known("married"),
    provinceOfResidence: known("ON"),
    spending: {
      retirementTarget: { amount: known(5000), frequency: "monthly" },
      // Ada is still working, so what the household spends today is needed.
      current: { amount: known(5500), frequency: "monthly" },
    },
    priorities: [],
    planning: {
      taxYear: 2026,
      endAge: 95,
      inflation: 0.021,
      eqRet: 0.065,
      fiRet: 0.035,
      survivorPensionShare: 0.6,
      strategy: "auto",
      taxOverrides: { fedBPA: null, provBPA: null, oasThresh: null, lifRate: null },
    },
    employment: {
      answerByPerson: { [P1]: "has_some", [P2]: "has_none" },
      items: [
        {
          id: "emp1",
          earnerId: P1,
          kind: "employee",
          grossPay: { amount: known(3000), frequency: "biweekly" },
          start: known("2010-01-01"),
          expectedEnd: unknown(),
          pensionable: known(true),
          insurable: known(true),
        },
      ],
    },
    pensions: { answerByPerson: { [P1]: "has_none", [P2]: "has_none" }, items: [] },
    accounts: {
      answer: "has_some",
      items: [
        account("rrsp1", "RRSP", P1),
        account("tfsa2", "TFSA", P2),
        account("nr", "NON_REGISTERED", P1, { ownership: { kind: "joint", ownerIds: [P1, P2] } }),
      ],
    },
    debts: { answer: "has_none", items: [] },
    realProperty: { answer: "has_none", items: [] },
    plannedExpenses: { answer: "has_none", items: [] },
    otherIncome: { answer: "has_none", items: [] },
    windfalls: { answer: "has_none", items: [] },
  };
}

const codes = (issues: MappingIssue[]) => issues.map((i) => i.code);

/** A plan contribution recorded as nothing, and one recorded as a share of pay. */
const NO_CONTRIBUTION = known<PlanContribution>({
  basis: "amount",
  amount: { amount: known(0), frequency: "annual" },
});
const percentOfPay = (percent: number) =>
  known<PlanContribution>({
    basis: "percent_of_pay",
    percent: known(percent),
    frequency: "biweekly",
  });
const strip = (x: unknown) => JSON.parse(JSON.stringify(x)) as unknown;

/* ------------------------------------------------------------------ */
/* AC1: round trip of every fixture plan                               */
/* ------------------------------------------------------------------ */

const FIXTURES: [string, () => PlanInputs][] = [
  ["regressionFixturePlan", fixtures.regressionFixturePlan],
  ["coupleGoldenFixturePlan", fixtures.coupleGoldenFixturePlan],
  ["accumulationGoldenFixturePlan", fixtures.accumulationGoldenFixturePlan],
  ["lockedInGoldenFixturePlan", fixtures.lockedInGoldenFixturePlan],
  ["survivorGoldenFixturePlan", fixtures.survivorGoldenFixturePlan],
  ["frozenRegressionPlan", frozen.frozenRegressionPlan],
  ["frozenCouplePlan", frozen.frozenCouplePlan],
  ["frozenAccumulationPlan", frozen.frozenAccumulationPlan],
  ["frozenLockedInPlan", frozen.frozenLockedInPlan],
  ["frozenSurvivorPlan", frozen.frozenSurvivorPlan],
  ["frozenRetentionLossPlan", frozen.frozenRetentionLossPlan],
  ["frozenGoalDivergencePlan", frozen.frozenGoalDivergencePlan],
];

describe("AC1: profileToDraft(draftToProfile(d)) normalizes to the same PlanInputs", () => {
  it.each(FIXTURES)("%s", (_name, make) => {
    const d = draftFromInputs(make());
    const { profile } = draftToProfile(d, { newId: counter() });
    const back = profileToDraft(profile).draft;
    expect(strip(normalizeDraft(back))).toEqual(strip(normalizeDraft(d)));
  });

  it("a blank new plan keeps every unanswered value missing (null) through the round trip", () => {
    const d = newPlanDraft(2026);
    const { profile } = draftToProfile(d, { newId: counter() });
    const m = profileToDraft(profile);
    expect(m.draft.people[0]).toMatchObject({
      retAge: null,
      employ: null,
      curAge: null,
      dob: null,
      deathAge: null,
    });
    expect(d.people[0]!.deathAge).toBeNull();
    expect(profile.people[0]!.survivorScenario).toEqual({ modelled: "not_answered" });
    expect(m.draft.people[0]!.cpp).toEqual({ amt: null, age: null });
    expect(m.draft.spendNeed).toBeNull();
    expect(m.draft.tax.provinceKey).toBeNull();
    expect(mappingIsComplete(m)).toBe(false);
  });

  it("legacy values are estimated or unknown, never known", () => {
    const d = draftFromInputs(fixtures.coupleGoldenFixturePlan());
    const { profile } = draftToProfile(d, { newId: counter() });
    expect(JSON.stringify(profile)).not.toContain('"status":"known"');
  });

  it("a legacy registered account's cost-base number round-trips as a placeholder, not a fact", () => {
    const inputs = fixtures.coupleGoldenFixturePlan();
    const reg = inputs.accounts.find((a) => a.type !== "NONREG")!;
    reg.acb = 12345;
    const d = draftFromInputs(inputs);
    const { profile } = draftToProfile(d, { newId: counter() });
    const acc = profile.accounts.items.find((a) => a.id === reg.id)!;
    expect(acc.costBase).toBeNull();
    expect(acc.model.engineCostBasePlaceholder).toBe(12345);
    const m = profileToDraft(profile);
    expect(m.draft.accounts.find((a) => a.id === reg.id)!.acb).toBe(12345);
    expect(m.issues.filter((i) => i.path === `accounts[${reg.id}].costBase`)).toEqual([]);
    expect(strip(normalizeDraft(m.draft))).toEqual(strip(normalizeDraft(d)));
    // Non-registered money keeps its cost base as a (legacy, estimated) fact.
    const nonreg = inputs.accounts.find((a) => a.type === "NONREG")!;
    const nr = profile.accounts.items.find((a) => a.id === nonreg.id)!;
    expect(nr.costBase).toEqual(estimated(nonreg.acb));
    expect(nr.model.engineCostBasePlaceholder).toBeNull();
  });

  it.each([
    [
      "pension unanswered, bridge zero",
      { amt: null, age: null },
      { amt: 0, end: null },
      "bridge.amt",
    ],
    ["pension zero, bridge unanswered", { amt: 0, age: null }, { amt: null, end: null }, "pen.amt"],
  ] as const)(
    "a partly unanswered legacy pension stays not answered: %s",
    (_n, pen, bridge, reported) => {
      const d = draftFromInputs(fixtures.regressionFixturePlan());
      d.people[0] = { ...d.people[0]!, pen: { ...pen }, bridge: { ...bridge } };
      const { profile, issues } = draftToProfile(d, { newId: counter() });
      const id = profile.primaryPersonId;
      expect(profile.pensions.answerByPerson[id]).toBe("not_answered");
      expect(profile.pensions.items.filter((w) => w.memberId === id)).toEqual([]);
      expect(issues.find((i) => i.path === `people[A].${reported}`)?.code).toBe(
        "LEGACY_VALUE_NOT_CARRIED",
      );
      const m = profileToDraft(profile);
      // Neither amount comes back as a zero, and the gap is a blocking issue.
      expect(m.draft.people[0]!.pen.amt).toBeNull();
      expect(m.draft.people[0]!.bridge.amt).toBeNull();
      expect(
        m.issues.some(
          (i) => i.blocking && i.code === "COLLECTION_NOT_ANSWERED" && i.path === `pensions[${id}]`,
        ),
      ).toBe(true);
      expect(strip(normalizeDraft(m.draft))).toEqual(strip(normalizeDraft(d)));
    },
  );

  it("an unanswered legacy bridge beside a recorded pension stays unknown", () => {
    const d = draftFromInputs(fixtures.regressionFixturePlan());
    d.people[0] = {
      ...d.people[0]!,
      pen: { amt: 10000, age: 65 },
      bridge: { amt: null, end: null },
    };
    const { profile } = draftToProfile(d, { newId: counter() });
    const id = profile.primaryPersonId;
    const db = profile.pensions.items.find((w) => w.memberId === id)!;
    expect(db.kind === "defined_benefit" && db.bridge?.amount.amount).toEqual({
      status: "unknown",
    });
    const m = profileToDraft(profile);
    expect(m.draft.people[0]!.pen).toEqual({ amt: 10000, age: 65 });
    expect(m.draft.people[0]!.bridge.amt).toBeNull();
    expect(
      m.issues.some(
        (i) =>
          i.blocking &&
          i.code === "REQUIRED_VALUE_UNKNOWN" &&
          i.path === `pensions[${db.id}].bridge.amount`,
      ),
    ).toBe(true);
    expect(strip(normalizeDraft(m.draft))).toEqual(strip(normalizeDraft(d)));

    // An explicit zero bridge beside the same pension is "no bridge".
    d.people[0] = { ...d.people[0]!, bridge: { amt: 0, end: null } };
    const none = draftToProfile(d, { newId: counter() }).profile;
    const db0 = none.pensions.items.find((w) => w.memberId === none.primaryPersonId)!;
    expect(db0.kind === "defined_benefit" && db0.bridge).toBeNull();
    expect(profileToDraft(none).draft.people[0]!.bridge.amt).toBe(0);
  });

  it("a legacy survivor scenario keeps not answered, not modelled and modelled apart", () => {
    const cases: [number | null, unknown, number | null][] = [
      [null, { modelled: "not_answered" }, null],
      [0, { modelled: false }, 0],
      [82, { modelled: true, deathAge: estimated(82) }, 82],
    ];
    for (const [saved, scenario, back] of cases) {
      // A couple: the engine models a death only where there is a survivor.
      const d = draftFromInputs(fixtures.coupleGoldenFixturePlan());
      d.people[0] = { ...d.people[0]!, deathAge: saved };
      const { profile } = draftToProfile(d, { newId: counter() });
      expect(profile.people[0]!.survivorScenario).toEqual(scenario);
      // The state survives a save and a reload, and maps back to what was saved.
      const parsed = parseProfile(JSON.parse(JSON.stringify(profile)));
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      const m = profileToDraft(parsed.profile);
      expect(m.draft.people[0]!.deathAge).toBe(back);
      expect(m.issues.filter((i) => i.path.includes("survivorScenario"))).toEqual([]);
      expect(strip(normalizeDraft(m.draft))).toEqual(strip(normalizeDraft(d)));
    }
  });

  it("both legacy pension amounts explicitly zero is 'has none'", () => {
    const d = draftFromInputs(fixtures.regressionFixturePlan());
    d.people[0] = { ...d.people[0]!, pen: { amt: 0, age: null }, bridge: { amt: 0, end: null } };
    const { profile } = draftToProfile(d, { newId: counter() });
    expect(profile.pensions.answerByPerson[profile.primaryPersonId]).toBe("has_none");
    expect(profileToDraft(profile).draft.people[0]!.pen.amt).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* AC2: person IDs                                                     */
/* ------------------------------------------------------------------ */

describe("AC2: stable person IDs and one deterministic slot mapping", () => {
  const ownersOf = (m: { draft: PlanDraft }) =>
    Object.fromEntries(m.draft.accounts.map((a) => [a.id, a.owner]));

  it("reordering people leaves every reference and slot intact", () => {
    const p = coupleProfile();
    const reordered = { ...p, people: [...p.people].reverse() };
    const a = profileToDraft(p);
    const b = profileToDraft(reordered);
    expect(b.draft).toEqual(a.draft);
    expect(ownersOf(b)).toEqual({ rrsp1: "A", tfsa2: "B", nr: "JOINT" });
  });

  it("renaming a person changes no reference", () => {
    const p = coupleProfile();
    const renamed = {
      ...p,
      people: p.people.map((x) =>
        x.id === P2 ? { ...x, firstName: "Renamed", lastName: "Other" } : x,
      ),
    };
    const a = profileToDraft(p);
    const b = profileToDraft(renamed);
    expect(ownersOf(b)).toEqual(ownersOf(a));
    expect(b.draft.people[1]!.firstName).toBe("Renamed");
    expect(engineSlots(renamed).slotOf).toEqual(engineSlots(p).slotOf);
  });

  it("adding a spouse keeps the primary person in slot A with the same references", () => {
    const p = coupleProfile();
    const single: HouseholdProfile = {
      ...p,
      people: [p.people[0]!],
      relationship: known("single"),
      employment: { answerByPerson: { [P1]: "has_some" }, items: p.employment.items },
      pensions: { answerByPerson: { [P1]: "has_none" }, items: [] },
      accounts: { answer: "has_some", items: [p.accounts.items[0]!] },
    };
    const before = profileToDraft(single);
    const after = profileToDraft({
      ...single,
      people: [person(P2, "Bo"), ...single.people],
      relationship: known("married"),
    });
    expect(before.draft.people.map((x) => x.id)).toEqual(["A"]);
    expect(after.draft.people.map((x) => [x.id, x.firstName])).toEqual([
      ["A", "Ada"],
      ["B", "Bo"],
    ]);
    expect(ownersOf(after)).toEqual(ownersOf(before));
  });

  it("slot mapping is deterministic and does not use position or names", () => {
    const p = coupleProfile();
    const s1 = engineSlots(p);
    const s2 = engineSlots({ ...p, people: [...p.people].reverse() });
    expect([...s1.slotOf]).toEqual([
      [P1, "A"],
      [P2, "B"],
    ]);
    expect([...s2.slotOf]).toEqual([...s1.slotOf]);
  });

  it("person IDs are generated once and contain no slot, name or position", () => {
    const d = draftFromInputs(fixtures.coupleGoldenFixturePlan());
    const gen = counter("x");
    const { profile } = draftToProfile(d, { newId: gen });
    for (const pp of profile.people) {
      expect(pp.id).not.toMatch(/^[AB]$/);
      expect(pp.id).not.toContain(pp.firstName || "~");
    }
    const saved = attachProfile(d, profile).draft;
    const again = ensureProfile(saved, { newId: counter("y") });
    expect(again.ok && again.created).toBe(false);
    expect(again.ok && again.profile.people.map((x) => x.id)).toEqual(
      profile.people.map((x) => x.id),
    );
  });

  it("two people sharing one id is a MappingIssue and nobody is merged", () => {
    const p = coupleProfile();
    p.people[1]!.id = P1;
    const slots = engineSlots(p);
    expect(codes(slots.issues)).toEqual(["DUPLICATE_PERSON_ID"]);
    expect(slots.personIn).toEqual({});
    const m = profileToDraft(p);
    expect(m.draft.people).toEqual([]);
    expect(m.draft.accounts).toEqual([]);
    expect(m.issues.find((i) => i.code === "DUPLICATE_PERSON_ID")?.blocking).toBe(true);
    expect(mappingIsComplete(m)).toBe(false);
  });

  it("more than two adults is a MappingIssue and nobody is merged", () => {
    const p = coupleProfile();
    const three = { ...p, people: [...p.people, person("person_3", "Cy")] };
    const m = profileToDraft(three);
    expect(codes(m.issues)).toContain("SLOT_MORE_THAN_TWO_ADULTS");
    expect(m.draft.people.map((x) => x.id)).toEqual(["A"]);
    expect(codes(m.issues)).toContain("OWNERSHIP_NOT_REPRESENTABLE"); // tfsa2 owned by an unslotted adult
    expect(m.draft.accounts.map((a) => a.id)).not.toContain("tfsa2");
  });
});

/* ------------------------------------------------------------------ */
/* AC3: ownership                                                      */
/* ------------------------------------------------------------------ */

describe("AC3: ownership rules by account type", () => {
  const SINGLE: ProfileAccountType[] = [
    "RRSP",
    "RRIF",
    "TFSA",
    "FHSA",
    "LIRA",
    "LIF",
    "DC_PENSION",
    "GROUP_RRSP",
    "DPSP",
  ];

  it.each(SINGLE)("%s with two owners is a MappingIssue and is not reassigned", (type) => {
    const p = coupleProfile();
    const acc = account("bad", type, P1, { ownership: { kind: "joint", ownerIds: [P1, P2] } });
    const m = profileToDraft({ ...p, accounts: { answer: "has_some", items: [acc] } });
    const issue = m.issues.find((i) => i.path === "accounts[bad].ownership");
    expect(issue?.code).toBe("OWNERSHIP_NOT_ALLOWED_FOR_TYPE");
    expect(issue?.blocking).toBe(true);
    expect(m.draft.accounts).toEqual([]);
  });

  it("a household owner is a MappingIssue and is not reassigned", () => {
    const p = coupleProfile();
    const acc = account("hh", "RRSP", P1, { ownership: { kind: "household" } as never });
    const m = profileToDraft({ ...p, accounts: { answer: "has_some", items: [acc] } });
    expect(m.issues.find((i) => i.path === "accounts[hh].ownership")?.code).toBe(
      "OWNERSHIP_NOT_RECOGNISED",
    );
    expect(m.draft.accounts).toEqual([]);
  });

  it("joint ownership is accepted for non-registered accounts and cash", () => {
    const p = coupleProfile();
    const cash = account("cash", "CASH", P1, { ownership: { kind: "joint", ownerIds: [P2, P1] } });
    const m = profileToDraft({
      ...p,
      accounts: { answer: "has_some", items: [p.accounts.items[2]!, cash] },
    });
    expect(m.draft.accounts.map((a) => [a.id, a.type, a.owner])).toEqual([
      ["nr", "NONREG", "JOINT"],
      ["cash", "NONREG", "JOINT"],
    ]);
  });

  it("a spousal RRSP keeps its annuitant and contributor distinct", () => {
    const p = coupleProfile();
    const sp = account("sp", "SPOUSAL_RRSP", P1, {
      ownership: { kind: "spousal", annuitantId: P2, contributorId: P1 },
    });
    const m = profileToDraft({ ...p, accounts: { answer: "has_some", items: [sp] } });
    expect(m.draft.accounts[0]).toMatchObject({ id: "sp", type: "RRSP", owner: "B" });
    expect(codes(m.issues)).toContain("SPOUSAL_ATTRIBUTION_NOT_MODELLED");
    expect(sp.ownership).toEqual({ kind: "spousal", annuitantId: P2, contributorId: P1 });

    // ITA s.146(5.1): contributions are the contributor's deduction and room.
    // The engine would apply them to the annuitant, so the account is left out.
    const funded = account("sp_c", "SPOUSAL_RRSP", P1, {
      ownership: { kind: "spousal", annuitantId: P2, contributorId: P1 },
      contributions: {
        amount: { amount: known(10000), frequency: "annual" },
        fromAge: null,
        toAge: null,
      },
    });
    const mc = profileToDraft({ ...p, accounts: { answer: "has_some", items: [funded] } });
    expect(mc.draft.accounts).toEqual([]);
    const blocked = mc.issues.find((i) => i.code === "SPOUSAL_CONTRIBUTION_NOT_MODELLED");
    expect(blocked?.blocking).toBe(true);
    expect(blocked?.path).toBe("accounts[sp_c].contributions");
    expect(mappingIsComplete(mc)).toBe(false);

    // A windfall paid into a spousal RRSP is left out for the same reason.
    const mw = profileToDraft({
      ...p,
      windfalls: {
        answer: "has_some",
        items: [
          {
            id: "bonus",
            name: "Bonus",
            recipientId: P1,
            amount: { amount: known(20000), frequency: "one_time" },
            at: { personId: P1, age: known(61) },
            destination: "SPOUSAL_RRSP",
            taxable: known(false),
          },
        ],
      },
    });
    expect(mw.draft.lumpSums).toEqual([]);
    expect(mw.issues.find((i) => i.path === "windfalls[bonus].destination")?.code).toBe(
      "SPOUSAL_CONTRIBUTION_NOT_MODELLED",
    );

    const same = account("sp2", "SPOUSAL_RRSP", P1, {
      ownership: { kind: "spousal", annuitantId: P1, contributorId: P1 },
    });
    const m2 = profileToDraft({ ...p, accounts: { answer: "has_some", items: [same] } });
    expect(m2.draft.accounts).toEqual([]);
    expect(codes(m2.issues)).toContain("OWNERSHIP_NOT_ALLOWED_FOR_TYPE");

    const plain = account("sp3", "SPOUSAL_RRSP", P1);
    expect(
      codes(profileToDraft({ ...p, accounts: { answer: "has_some", items: [plain] } }).issues),
    ).toContain("OWNERSHIP_NOT_ALLOWED_FOR_TYPE");
  });

  it("a legacy registered account recorded as joint becomes a MappingIssue and stays joint", () => {
    const inputs = fixtures.coupleGoldenFixturePlan();
    inputs.accounts[0] = { ...inputs.accounts[0]!, owner: "JOINT" }; // RRIF
    const { profile, issues } = draftToProfile(draftFromInputs(inputs), { newId: counter() });
    expect(codes(issues)).toContain("LEGACY_REGISTERED_ACCOUNT_JOINT");
    const acc = profile.accounts.items.find((a) => a.id === inputs.accounts[0]!.id)!;
    expect(acc.ownership.kind).toBe("joint");
    const m = profileToDraft(profile);
    expect(m.draft.accounts.map((a) => a.id)).not.toContain(acc.id);
    expect(m.issues.find((i) => i.path === `accounts[${acc.id}].ownership`)?.code).toBe(
      "OWNERSHIP_NOT_ALLOWED_FOR_TYPE",
    );
  });

  it("every ownership rule states a source that was read", () => {
    for (const [t, r] of Object.entries(ACCOUNT_TYPE_RULES)) {
      expect(r.source.length, t).toBeGreaterThan(20);
      expect(r.confirmed, t).toBe(true);
      expect(r.source, t).not.toMatch(/not re-read in this change|not fully confirmed/);
    }
    // Only money held outside a registered plan, and an RESP between spouses,
    // may be owned jointly.
    const joint = Object.entries(ACCOUNT_TYPE_RULES)
      .filter(([, r]) => r.ownership === "joint_allowed")
      .map(([t]) => t)
      .sort();
    expect(joint).toEqual(["CASH", "CORPORATE", "NON_REGISTERED", "RESP"]);
  });
});

/* ------------------------------------------------------------------ */
/* AC4: room                                                           */
/* ------------------------------------------------------------------ */

describe("AC4: contribution room belongs to the person", () => {
  it("room is read from the person", () => {
    const p = coupleProfile();
    p.people[1] = person(P2, "Bo", {
      room: { ...p.people[1]!.room, tfsa: room(7000), rrspContributionRoom: room(3000) },
    });
    const m = profileToDraft(p);
    expect(m.draft.people[0]).toMatchObject({
      tfsaRoom: 15000,
      rrspRoom: 20000,
      rrspDeductionLimitOpen: 20000,
    });
    expect(m.draft.people[1]).toMatchObject({ tfsaRoom: 7000, rrspRoom: 3000 });
  });

  it("the account type has no room field", () => {
    const acc = account("a", "TFSA", P1);
    const keys = new Set(Object.keys(acc));
    for (const k of keys) expect(k.toLowerCase()).not.toContain("room");
    // Compile-time: room is not a property of ProfileAccount.
    // @ts-expect-error: ProfileAccount has no `room`.
    expect(acc.room).toBeUndefined();
    expect(Object.keys(person(P1, "x").room)).toEqual([
      "rrspContributionRoom",
      "rrspDeductionLimit",
      "rrspUndeductedContributions",
      "pensionAdjustment",
      "tfsa",
      "fhsa",
    ]);
  });

  it("every room entry has a status and an as-of date", () => {
    for (const e of Object.values(person(P1, "x").room)) {
      expect(e.amount.status).toBeDefined();
      expect(e.asOf.status).toBeDefined();
    }
  });
});

/* ------------------------------------------------------------------ */
/* AC5: unknowns                                                       */
/* ------------------------------------------------------------------ */

type Mut = (p: HouseholdProfile) => void;
const NUMERIC_UNKNOWNS: [string, Mut, (d: PlanDraft) => unknown, string][] = [
  [
    "date of birth / age",
    (p) => {
      p.people[0]!.dateOfBirth = unknown();
    },
    (d) => d.people[0]!.curAge,
    "people",
  ],
  [
    "retirement age",
    (p) => {
      p.people[0]!.retirement = { status: "planned", age: unknown() };
    },
    (d) => d.people[0]!.retAge,
    "retirement",
  ],
  [
    "retirement unknown",
    (p) => {
      p.people[0]!.retirement = { status: "unknown" };
    },
    (d) => d.people[0]!.retAge,
    "retirement",
  ],
  [
    "survivor death age",
    (p) => {
      p.people[0]!.survivorScenario = { modelled: true, deathAge: unknown() };
    },
    (d) => d.people[0]!.deathAge,
    "deathAge",
  ],
  [
    "CPP amount",
    (p) => {
      p.people[0]!.cpp.entitlementAt65.amount = unknown();
    },
    (d) => d.people[0]!.cpp.amt,
    "cpp",
  ],
  [
    "CPP age",
    (p) => {
      p.people[0]!.cpp.startAge = unknown();
    },
    (d) => d.people[0]!.cpp.age,
    "cpp",
  ],
  [
    "OAS amount",
    (p) => {
      p.people[0]!.oas.entitlementAt65.amount = unknown();
    },
    (d) => d.people[0]!.oas.amt,
    "oas",
  ],
  [
    "OAS age",
    (p) => {
      p.people[0]!.oas.startAge = unknown();
    },
    (d) => d.people[0]!.oas.age,
    "oas",
  ],
  [
    "employee gross pay",
    (p) => {
      p.employment.items[0]!.grossPay.amount = unknown();
    },
    (d) => d.people[0]!.employ,
    "grossPay",
  ],
  [
    "employment not answered",
    (p) => {
      p.employment.answerByPerson[P1] = "not_answered";
      p.employment.items = [];
    },
    (d) => d.people[0]!.employ,
    "employment",
  ],
  [
    "TFSA room",
    (p) => {
      p.people[0]!.room.tfsa = room();
    },
    (d) => d.people[0]!.tfsaRoom,
    "",
  ],
  [
    "RRSP room",
    (p) => {
      p.people[0]!.room.rrspContributionRoom = room();
    },
    (d) => d.people[0]!.rrspRoom,
    "",
  ],
  [
    "RRSP deduction limit",
    (p) => {
      p.people[0]!.room.rrspDeductionLimit = room();
    },
    (d) => d.people[0]!.rrspDeductionLimitOpen,
    "",
  ],
  [
    "undeducted contributions",
    (p) => {
      p.people[0]!.room.rrspUndeductedContributions = room();
    },
    (d) => d.people[0]!.rrspUndeductedContributions,
    "",
  ],
  [
    "pension adjustment",
    (p) => {
      p.people[0]!.room.pensionAdjustment = room();
    },
    (d) => d.people[0]!.pensionAdjustment,
    "",
  ],
  [
    "retirement spending",
    (p) => {
      p.spending.retirementTarget.amount = unknown();
    },
    (d) => d.spendNeed,
    "spending",
  ],
  [
    "current spending",
    (p) => {
      p.spending.current.amount = unknown();
    },
    (d) => d.currentSpend,
    "",
  ],
  [
    "province",
    (p) => {
      p.provinceOfResidence = unknown();
    },
    (d) => d.tax.provinceKey,
    "province",
  ],
];

function withDb(p: HouseholdProfile): HouseholdProfile {
  p.pensions = {
    answerByPerson: { [P1]: "has_some", [P2]: "has_none" },
    items: [
      {
        id: "db1",
        kind: "defined_benefit",
        memberId: P1,
        planName: "Synthetic DB",
        pension: { amount: known(2000), frequency: "monthly" },
        atAge: known(65),
        indexation: known("full_cpi"),
        bridge: {
          amount: { amount: known(500), frequency: "monthly" },
          endAge: known(65),
          sourceClass: known("RPP_BRIDGE"),
          eligibleAffirmed: false,
        },
        survivorForm: known({ kind: "joint_and_survivor", survivorPercent: 60 }),
        jurisdiction: unknown(),
        memberContribution: NO_CONTRIBUTION,
      },
    ],
  };
  return p;
}

/** A profile that uses every kind of record and every optional structure. */
function richProfile(): HouseholdProfile {
  const p = withDb(coupleProfile());
  p.priorities = ["financial_security", "legacy"];
  p.people[1]!.survivorScenario = { modelled: true, deathAge: known(80) };
  p.people[1]!.gender = "F";
  p.employment.items[0]!.employerName = "Synthetic Co";
  p.pensions.answerByPerson[P2] = "has_some";
  p.pensions.items.push({
    id: "dc1",
    kind: "defined_contribution",
    memberId: P2,
    planName: "DC",
    accountId: "dc_acct",
    employeeContribution: known({
      basis: "percent_of_pay",
      percent: known(5),
      frequency: "biweekly",
    }),
    employerContribution: known({
      basis: "amount",
      amount: { amount: known(2000), frequency: "annual" },
    }),
    matching: known({ matchRate: known(1), capPercentOfPay: known(5), vestingYears: known(2) }),
    jurisdiction: known("FED"),
  });
  p.accounts.items[0]!.contributions = {
    amount: { amount: known(500), frequency: "monthly" },
    fromAge: null,
    toAge: known(65),
  };
  p.accounts.items[0]!.scheduledWithdrawals = {
    amount: { amount: known(10000), frequency: "annual" },
    fromAge: known(66),
    toAge: known(70),
  };
  p.accounts.items[0]!.model.returnOverride = 0.05;
  p.accounts.items[0]!.model.yields = { interest: 0.01, eligDiv: 0.02, cgDist: null, roc: null };
  p.accounts.items.push(
    account("dc_acct", "DC_PENSION", P2, { pensionJurisdiction: known("FED") }),
    account("sp", "SPOUSAL_RRSP", P2, {
      ownership: { kind: "spousal", annuitantId: P2, contributorId: P1 },
    }),
    account("fhsa", "FHSA", P1),
  );
  p.debts = {
    answer: "has_some",
    items: [
      {
        id: "mtg",
        name: "Mortgage",
        ownership: known({ kind: "joint", ownerIds: [P1, P2] }),
        balance: known(200000),
        rate: known(0.05),
        payment: { amount: known(1500), frequency: "monthly" },
        amortYears: 20,
      },
    ],
  };
  p.realProperty = {
    answer: "has_some",
    items: [
      {
        id: "home",
        name: "Home",
        ownership: unknown(),
        value: known(700000),
        costBase: known(300000),
        gainTaxable: known(false),
        model: {
          appreciation: 0.03,
          saleAge: 0,
          downsizeAge: 75,
          downsizePercent: 40,
          buyAge: 0,
          buyCost: 0,
          sellCost: 0.05,
        },
      },
    ],
  };
  p.plannedExpenses = {
    answer: "has_some",
    items: [
      {
        id: "roof",
        name: "Roof",
        amount: { amount: known(20000), frequency: "one_time" },
        at: { personId: P1, age: known(68) },
      },
    ],
  };
  p.otherIncome = {
    answer: "has_some",
    items: [
      {
        id: "rent",
        name: "Rent",
        recipient: { kind: "joint", ownerIds: [P1, P2] },
        amount: { amount: known(800), frequency: "monthly" },
        startAge: known(60),
        endAge: known(80),
        taxable: known(true),
        indexed: known(true),
      },
    ],
  };
  p.windfalls = {
    answer: "has_some",
    items: [
      {
        id: "gift",
        name: "Gift",
        recipientId: P1,
        amount: { amount: known(50000), frequency: "one_time" },
        at: { personId: P1, age: known(70) },
        destination: "NON_REGISTERED",
        taxable: known(false),
      },
    ],
  };
  return p;
}

/** A draft saved from a profile through the one writer, as it would be stored. */
function saved(profile: HouseholdProfile, base: PlanDraft = newPlanDraft(2026)): PlanDraft {
  return JSON.parse(JSON.stringify(attachProfile(base, profile).draft)) as PlanDraft;
}

/** A plan whose profile is complete: every engine input comes from it. */
const readyDraft = (): PlanDraft => saved(coupleProfile());

const DB_UNKNOWNS: [string, Mut, (d: PlanDraft) => unknown][] = [
  [
    "DB pension amount",
    (p) => {
      (p.pensions.items[0] as { pension: { amount: unknown } }).pension.amount = unknown();
    },
    (d) => d.people[0]!.pen.amt,
  ],
  [
    "DB pension age",
    (p) => {
      (p.pensions.items[0] as { atAge: unknown }).atAge = unknown();
    },
    (d) => d.people[0]!.pen.age,
  ],
  [
    "bridge amount",
    (p) => {
      (p.pensions.items[0] as { bridge: { amount: { amount: unknown } } }).bridge.amount.amount =
        unknown();
    },
    (d) => d.people[0]!.bridge.amt,
  ],
  [
    "bridge end age",
    (p) => {
      (p.pensions.items[0] as { bridge: { endAge: unknown } }).bridge.endAge = unknown();
    },
    (d) => d.people[0]!.bridge.end,
  ],
  [
    "pensions not answered",
    (p) => {
      p.pensions.answerByPerson[P1] = "not_answered";
      p.pensions.items = [];
    },
    (d) => d.people[0]!.pen.amt,
  ],
];

describe("AC5: unknown stays unknown and never becomes zero", () => {
  it.each(NUMERIC_UNKNOWNS)("%s", (_n, mutate, read, pathPart) => {
    const p = coupleProfile();
    mutate(p);
    const m = profileToDraft(p);
    expect(read(m.draft)).toBeNull();
    if (pathPart) {
      const blocking = m.issues.filter((i) => i.blocking);
      expect(blocking.some((i) => i.path.toLowerCase().includes(pathPart.toLowerCase()))).toBe(
        true,
      );
    }
  });

  it.each(DB_UNKNOWNS)("%s", (_n, mutate, read) => {
    const p = withDb(coupleProfile());
    expect(profileToDraft(p).draft.people[0]!.pen).toEqual({ amt: 24000, age: 65 });
    mutate(p);
    const m = profileToDraft(p);
    expect(read(m.draft)).toBeNull();
    expect(m.issues.some((i) => i.blocking)).toBe(true);
  });

  const RECORD_UNKNOWNS: [string, Mut, string][] = [
    [
      "account balance",
      (p) => {
        p.accounts.items[0]!.balance = unknown();
      },
      "rrsp1",
    ],
    [
      "non-registered cost base",
      (p) => {
        p.accounts.items[2]!.costBase = unknown();
      },
      "nr",
    ],
    [
      "contribution amount",
      (p) => {
        p.accounts.items[0]!.contributions = {
          amount: { amount: unknown(), frequency: "monthly" },
          fromAge: null,
          toAge: null,
        };
      },
      "rrsp1",
    ],
    [
      "contribution end age",
      (p) => {
        p.accounts.items[0]!.contributions = {
          amount: { amount: known(500), frequency: "monthly" },
          fromAge: null,
          toAge: unknown(),
        };
      },
      "rrsp1",
    ],
    [
      "withdrawal amount",
      (p) => {
        p.accounts.items[0]!.scheduledWithdrawals = {
          amount: { amount: unknown(), frequency: "annual" },
          fromAge: null,
          toAge: null,
        };
      },
      "rrsp1",
    ],
    [
      "withdrawal start age",
      (p) => {
        p.accounts.items[0]!.scheduledWithdrawals = {
          amount: { amount: known(1), frequency: "annual" },
          fromAge: unknown(),
          toAge: null,
        };
      },
      "rrsp1",
    ],
    [
      "withdrawal end age",
      (p) => {
        p.accounts.items[0]!.scheduledWithdrawals = {
          amount: { amount: known(1), frequency: "annual" },
          fromAge: null,
          toAge: unknown(),
        };
      },
      "rrsp1",
    ],
  ];
  it.each(RECORD_UNKNOWNS)("%s: the account is left out, never zero-filled", (_n, mutate, id) => {
    const p = coupleProfile();
    mutate(p);
    const m = profileToDraft(p);
    expect(m.draft.accounts.map((a) => a.id)).not.toContain(id);
    expect(m.issues.some((i) => i.blocking && i.path.startsWith(`accounts[${id}]`))).toBe(true);
  });

  const p0 = coupleProfile();
  const OTHER_RECORDS: [string, HouseholdProfile, (d: PlanDraft) => unknown[]][] = [
    [
      "debt balance, rate and payment",
      {
        ...p0,
        debts: {
          answer: "has_some",
          items: (["balance", "rate", "payment"] as const).map((f) => ({
            id: `d_${f}`,
            name: f,
            ownership: unknown(),
            balance: f === "balance" ? unknown<number>() : known(1000),
            rate: f === "rate" ? unknown<number>() : known(0.05),
            payment: {
              amount: f === "payment" ? unknown<number>() : known(100),
              frequency: "monthly" as Frequency,
            },
          })),
        },
      },
      (d) => d.liabilities,
    ],
    [
      "property value, cost base and gain taxability",
      {
        ...p0,
        realProperty: {
          answer: "has_some",
          items: (["value", "costBase", "gainTaxable"] as const).map((f) => ({
            id: `r_${f}`,
            name: f,
            ownership: known({ kind: "joint" as const, ownerIds: [P1, P2] }),
            value: f === "value" ? unknown<number>() : known(500000),
            costBase: f === "costBase" ? unknown<number>() : known(300000),
            gainTaxable: f === "gainTaxable" ? unknown<boolean>() : known(false),
            model: { appreciation: 0.03, saleAge: 0, downsizeAge: 0, downsizePercent: 0 },
          })),
        },
      },
      (d) => d.hardAssets,
    ],
    [
      "expense amount and age",
      {
        ...p0,
        plannedExpenses: {
          answer: "has_some",
          items: [
            {
              id: "e1",
              name: "car",
              amount: { amount: unknown(), frequency: "one_time" },
              at: { personId: P1, age: known(70) },
            },
            {
              id: "e2",
              name: "roof",
              amount: { amount: known(20000), frequency: "one_time" },
              at: { personId: P1, age: unknown() },
            },
          ],
        },
      },
      (d) => d.expenses,
    ],
    [
      "other income amount, ages and flags",
      {
        ...p0,
        otherIncome: {
          answer: "has_some",
          items: (["amount", "startAge", "endAge", "taxable", "indexed"] as const).map((f) => ({
            id: `o_${f}`,
            name: f,
            recipient: { kind: "individual" as const, ownerId: P2 },
            amount: {
              amount: f === "amount" ? unknown<number>() : known(100),
              frequency: "monthly" as Frequency,
            },
            startAge: f === "startAge" ? unknown<number>() : known(60),
            endAge: f === "endAge" ? unknown<number>() : known(90),
            taxable: f === "taxable" ? unknown<boolean>() : known(true),
            indexed: f === "indexed" ? unknown<boolean>() : known(false),
          })),
        },
      },
      (d) => d.otherIncome,
    ],
    [
      "windfall amount, age and taxability",
      {
        ...p0,
        windfalls: {
          answer: "has_some",
          items: (["amount", "age", "taxable"] as const).map((f) => ({
            id: `w_${f}`,
            name: f,
            recipientId: P1,
            amount: {
              amount: f === "amount" ? unknown<number>() : known(50000),
              frequency: "one_time" as Frequency,
            },
            at: { personId: P1, age: f === "age" ? unknown<number>() : known(70) },
            destination: "NON_REGISTERED" as const,
            taxable: f === "taxable" ? unknown<boolean>() : known(false),
          })),
        },
      },
      (d) => d.lumpSums,
    ],
  ];
  it.each(OTHER_RECORDS)(
    "%s: each record with an unknown is left out with a blocking issue",
    (_n, p, read) => {
      const m = profileToDraft(p);
      expect(read(m.draft)).toEqual([]);
      expect(
        m.issues.filter((i) => i.code === "REQUIRED_VALUE_UNKNOWN").length,
      ).toBeGreaterThanOrEqual(2);
    },
  );

  it("a registered account has no cost-base fact, so no unknown becomes a number", () => {
    // Without a fact: the engine's required field holds the placeholder (0) and
    // nothing is reported, because nothing about the household was unknown.
    const p = coupleProfile();
    expect(p.accounts.items[0]!.type).toBe("RRSP");
    expect(p.accounts.items[0]!.costBase).toBeNull();
    const m = profileToDraft(p);
    expect(m.draft.accounts.find((a) => a.id === "rrsp1")!.acb).toBe(0);
    expect(m.issues.filter((i) => i.path === "accounts[rrsp1].costBase")).toEqual([]);

    // A cost base recorded on a registered account, unknown or not, is carried
    // and reported; it never reaches the engine and never becomes a number.
    for (const fact of [unknown<number>(), known(55555)]) {
      const q = coupleProfile();
      q.accounts.items[0]!.costBase = fact;
      const mq = profileToDraft(q);
      expect(mq.draft.accounts.find((a) => a.id === "rrsp1")!.acb).toBe(0);
      const issue = mq.issues.find((i) => i.path === "accounts[rrsp1].costBase");
      expect(issue?.code).toBe("UNMAPPED_ELEMENT");
      expect(issue?.blocking).toBe(false);
      expect(q.accounts.items[0]!.costBase).toEqual(fact);
    }

    // Converting the mapped draft back records no estimated zero for it.
    const { profile: back } = draftToProfile(m.draft, { newId: counter() });
    expect(back.accounts.items.find((a) => a.id === "rrsp1")!.costBase).toBeNull();
  });

  it("'has none' and 'not answered' stay distinct through a save and a reload", () => {
    const p = coupleProfile();
    p.debts = { answer: "has_none", items: [] };
    p.realProperty = { answer: "not_answered", items: [] };
    p.employment.answerByPerson = { [P1]: "has_none", [P2]: "not_answered" };
    p.employment.items = [];
    const saved: PlanDraft = { ...profileToDraft(p).draft, profile: serializeProfile(p) };
    const reloaded = JSON.parse(JSON.stringify(saved)) as PlanDraft;
    const parsed = parseProfile(reloaded.profile);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.profile.debts.answer).toBe("has_none");
    expect(parsed.profile.realProperty.answer).toBe("not_answered");
    expect(parsed.profile.employment.answerByPerson).toEqual({
      [P1]: "has_none",
      [P2]: "not_answered",
    });
    const m = profileToDraft(parsed.profile);
    expect(m.draft.people[0]!.employ).toBe(0);
    expect(m.draft.people[1]!.employ).toBeNull();
    expect(parsed.profile.people[0]!.room.fhsa.amount).toEqual({ status: "unknown" });
    expect("value" in parsed.profile.people[0]!.room.fhsa.amount).toBe(false);
  });

  it("a pension jurisdiction is never defaulted or inferred from the province", () => {
    const p = coupleProfile();
    const lira = account("lira", "LIRA", P1, { pensionJurisdiction: unknown() });
    p.accounts.items.push(lira);
    p.provinceOfResidence = known("ON");
    const m = profileToDraft(p);
    expect(m.draft.accounts.map((a) => a.id)).not.toContain("lira");
    expect(m.issues.find((i) => i.path === "accounts[lira].pensionJurisdiction")?.code).toBe(
      "REQUIRED_VALUE_UNKNOWN",
    );

    // Legacy: the jurisdiction is only ever the saved value, marked estimated.
    const inputs = fixtures.lockedInGoldenFixturePlan();
    const { profile } = draftToProfile(draftFromInputs(inputs), { newId: counter() });
    const leg = profile.accounts.items.find((a) => a.type === "LIRA")!;
    expect(leg.pensionJurisdiction).toEqual(estimated("MB"));
    expect(leg.model.engineJurisdictionPlaceholder).toBeNull();
    // A legacy DB pension's jurisdiction is unknown, not the province.
    const { profile: cp } = draftToProfile(draftFromInputs(fixtures.coupleGoldenFixturePlan()), {
      newId: counter(),
    });
    const db = cp.pensions.items.find((w) => w.kind === "defined_benefit");
    expect(db && db.kind === "defined_benefit" && db.jurisdiction).toEqual({ status: "unknown" });

    // An "OTHER" jurisdiction is not replaced by another one.
    const other = account("lif", "LIF", P1, { pensionJurisdiction: known("OTHER") });
    const m2 = profileToDraft({ ...p, accounts: { answer: "has_some", items: [other] } });
    expect(m2.draft.accounts).toEqual([]);
  });

  it("collection answers that contradict their items are reported", () => {
    const p = coupleProfile();
    p.debts = {
      answer: "has_none",
      items: [
        {
          id: "x",
          name: "x",
          ownership: unknown(),
          balance: known(1),
          rate: known(0),
          payment: { amount: known(0), frequency: "monthly" },
        },
      ],
    };
    p.windfalls = { answer: "has_some", items: [] };
    const c = codes(profileToDraft(p).issues);
    expect(c.filter((x) => x === "COLLECTION_ANSWER_INCONSISTENT")).toHaveLength(2);
  });
});

/* ------------------------------------------------------------------ */
/* AC6: frequency                                                      */
/* ------------------------------------------------------------------ */

describe("AC6: one Frequency model and one annualize()", () => {
  const EXACT: [Frequency, number][] = [
    ["weekly", 52],
    ["biweekly", 26],
    ["semimonthly", 24],
    ["monthly", 12],
    ["quarterly", 4],
    ["semiannual", 2],
    ["annual", 1],
  ];
  it.each(EXACT)("%s × %i", (f, n) => {
    expect(annualize(100, f)).toEqual({ ok: true, annual: 100 * n });
    expect(annualize(0, f)).toEqual({ ok: true, annual: 0 });
  });
  it("refuses one-time and irregular amounts and invalid numbers", () => {
    expect(annualize(100, "one_time")).toEqual({ ok: false, reason: "ONE_TIME" });
    expect(annualize(100, "irregular")).toEqual({ ok: false, reason: "IRREGULAR" });
    expect(annualize(Number.NaN, "monthly")).toEqual({ ok: false, reason: "INVALID_AMOUNT" });
  });
  it("covers every frequency", () => {
    expect([...FREQUENCIES].sort()).toEqual(
      [...EXACT.map((e) => e[0]), "one_time", "irregular"].sort(),
    );
  });
  it("recurring amounts are annualized through annualize() in the mapping", () => {
    const p = withDb(coupleProfile());
    p.accounts.items[0]!.contributions = {
      amount: { amount: known(250), frequency: "semimonthly" },
      fromAge: null,
      toAge: known(65),
    };
    p.debts = {
      answer: "has_some",
      items: [
        {
          id: "mtg",
          name: "Mortgage",
          ownership: unknown(),
          balance: known(200000),
          rate: known(0.05),
          payment: { amount: known(600), frequency: "biweekly" },
        },
      ],
    };
    const d = profileToDraft(p).draft;
    expect(d.people[0]!.employ).toBe(3000 * 26);
    expect(d.people[0]!.cpp.amt).toBe(12000);
    expect(d.people[0]!.bridge.amt).toBe(6000);
    expect(d.spendNeed).toBe(60000);
    expect(d.accounts[0]).toMatchObject({ contrib: 6000, contribEnd: 65 });
    expect(d.liabilities[0]!.pay).toBe(600 * 26);
  });
  it("an irregular recurring amount leaves the engine input missing with an issue", () => {
    const p = coupleProfile();
    p.employment.items[0]!.grossPay.frequency = "irregular";
    const m = profileToDraft(p);
    expect(m.draft.people[0]!.employ).toBeNull();
    expect(codes(m.issues)).toContain("FREQUENCY_NOT_ANNUALIZABLE");
  });
});

/* ------------------------------------------------------------------ */
/* AC7: unmapped elements                                              */
/* ------------------------------------------------------------------ */

describe("AC7: every element is mapped, carried or unmapped; unmapped ones are reported", () => {
  const doc = readFileSync(resolve(__dirname, "../../../../docs/HOUSEHOLD-PROFILE.md"), "utf8");

  it("the document lists every element with its disposition", () => {
    for (const [key, e] of Object.entries(PROFILE_ELEMENTS)) {
      expect(doc, key).toContain(`| \`${key}\` | ${e.disposition} |`);
    }
  });

  const UNMAPPED_TYPES = (Object.keys(ACCOUNT_TYPE_RULES) as ProfileAccountType[]).filter(
    (t) => ACCOUNT_TYPE_RULES[t].engineType == null,
  );
  it("the unmapped account types are FHSA, RESP, RDSP, corporate and DPSP", () => {
    expect([...UNMAPPED_TYPES].sort()).toEqual(["CORPORATE", "DPSP", "FHSA", "RDSP", "RESP"]);
  });
  it.each(UNMAPPED_TYPES)(
    "%s is reported as unmapped, not dropped or turned into a number",
    (t) => {
      const p = coupleProfile();
      const acc = account(`u_${t}`, t, P1);
      const m = profileToDraft({ ...p, accounts: { answer: "has_some", items: [acc] } });
      expect(m.draft.accounts).toEqual([]);
      const issue = m.issues.find((i) => i.path === `accounts[u_${t}]`);
      expect(issue?.code).toBe("UNMAPPED_ACCOUNT_TYPE");
    },
  );

  it("income the engine cannot model blocks the plan and is never mapped as zero", () => {
    for (const kind of ["self_employed", "incorporated_owner"] as const) {
      const p = coupleProfile();
      p.employment.items[0]!.kind = kind;
      const m = profileToDraft(p);
      const issue = m.issues.find((i) => i.code === "UNMAPPED_EMPLOYMENT_KIND");
      expect(issue?.blocking).toBe(true);
      expect(issue?.path).toBe("employment[emp1]");
      // Missing, not zero: the household is not presented as having no income.
      expect(m.draft.people[0]!.employ).toBeNull();
      expect(mappingIsComplete(m)).toBe(false);
    }
    // A salary beside a side business is not a partial total either.
    const both = coupleProfile();
    both.employment.items.push({
      ...both.employment.items[0]!,
      id: "side",
      kind: "self_employed",
    });
    expect(profileToDraft(both).draft.people[0]!.employ).toBeNull();
  });

  it("employer matching, DPSP plans and FHSA room are reported as unmapped", () => {
    const p = coupleProfile();
    p.pensions = {
      answerByPerson: { [P1]: "has_some", [P2]: "has_some" },
      items: [
        {
          id: "dc1",
          kind: "defined_contribution",
          memberId: P1,
          planName: "DC",
          accountId: null,
          employeeContribution: known({
            basis: "percent_of_pay",
            percent: known(5),
            frequency: "biweekly",
          }),
          employerContribution: known({
            basis: "percent_of_pay",
            percent: known(5),
            frequency: "biweekly",
          }),
          matching: known({
            matchRate: known(1),
            capPercentOfPay: known(5),
            vestingYears: known(2),
          }),
          jurisdiction: known("FED"),
        },
        {
          id: "dpsp1",
          kind: "dpsp",
          memberId: P2,
          planName: "DPSP",
          accountId: null,
          employeeContribution: unknown(),
          employerContribution: known({
            basis: "amount",
            amount: { amount: known(2000), frequency: "annual" },
          }),
          matching: null,
          jurisdiction: null,
        },
      ],
    };
    p.people[0]!.room.fhsa = room(8000);
    const m = profileToDraft(p);
    expect(codes(m.issues)).toEqual(
      expect.arrayContaining(["UNMAPPED_EMPLOYER_MATCHING", "UNMAPPED_WORKPLACE_PLAN"]),
    );
    expect(m.issues.some((i) => i.path === `people[${P1}].room.fhsa`)).toBe(true);
    expect(m.draft.people.map((x) => x.pen.amt)).toEqual([0, 0]);
  });

  it("recurring planned expenses and expenses timed on another person are reported", () => {
    const p = coupleProfile();
    p.plannedExpenses = {
      answer: "has_some",
      items: [
        {
          id: "rec",
          name: "travel",
          amount: { amount: known(500), frequency: "monthly" },
          at: { personId: P1, age: known(66) },
        },
        {
          id: "b",
          name: "car",
          amount: { amount: known(30000), frequency: "one_time" },
          at: { personId: P2, age: known(70) },
        },
        {
          id: "ok",
          name: "roof",
          amount: { amount: known(20000), frequency: "one_time" },
          at: { personId: P1, age: known(72) },
        },
      ],
    };
    const m = profileToDraft(p);
    expect(m.draft.expenses).toEqual([{ id: "ok", name: "roof", age: 72, amt: 20000 }]);
    expect(codes(m.issues)).toEqual(
      expect.arrayContaining(["UNMAPPED_ELEMENT", "TIMING_NOT_ON_PRIMARY_TIMELINE"]),
    );
  });

  it("two DB pensions for one member are not merged", () => {
    const p = withDb(coupleProfile());
    p.pensions.items.push({ ...(p.pensions.items[0] as object), id: "db2" } as never);
    const m = profileToDraft(p);
    expect(codes(m.issues)).toContain("MULTIPLE_DB_PENSIONS");
    expect(m.draft.people[0]!.pen).toEqual({ amt: null, age: null });
  });

  it("an unknown relationship is a blocking issue", () => {
    const p = coupleProfile();
    p.relationship = unknown();
    const m = profileToDraft(p);
    expect(m.issues.find((i) => i.code === "RELATIONSHIP_UNKNOWN")?.blocking).toBe(true);
    expect(mappingIsComplete(m)).toBe(false);
  });

  it("a complete synthetic profile maps with no blocking issue and runs", () => {
    const m = profileToDraft(coupleProfile());
    expect(m.issues.filter((i) => i.blocking)).toEqual([]);
    const P = runPlan(normalizeDraft(m.draft));
    expect(P.rows.length).toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------------------ */
/* AC8: persistence and byte-identical engine path                     */
/* ------------------------------------------------------------------ */

describe("AC8: persistence inside the draft, without changing the engine path", () => {
  it.each(FIXTURES)(
    "%s: normalizeDraft and the projection are byte-identical with and without a profile",
    (_n, make) => {
      const d = draftFromInputs(make());
      const { profile } = draftToProfile(d, { newId: counter() });
      const withProfile: PlanDraft = JSON.parse(JSON.stringify({ ...d, profile })) as PlanDraft;
      const without: PlanDraft = JSON.parse(JSON.stringify(d)) as PlanDraft;
      expect(JSON.stringify(normalizeDraft(withProfile))).toBe(
        JSON.stringify(normalizeDraft(without)),
      );
      expect(JSON.stringify(runPlan(normalizeDraft(withProfile)))).toBe(
        JSON.stringify(runPlan(normalizeDraft(without))),
      );
    },
  );

  it("a saved plan without a profile still loads and projects", () => {
    const d = JSON.parse(
      JSON.stringify(draftFromInputs(fixtures.regressionFixturePlan())),
    ) as PlanDraft;
    expect(d.profile).toBeUndefined();
    expect(JSON.stringify(runScenario(d))).toBe(
      JSON.stringify(runScenario(draftFromInputs(fixtures.regressionFixturePlan()))),
    );
  });

  it("an unrecognized schemaVersion is refused, never reinterpreted", () => {
    const p = serializeProfile(coupleProfile());
    for (const v of [0, 2, 99, "1", null, undefined, 1.5]) {
      expect(parseProfile({ ...p, schemaVersion: v })).toEqual({
        ok: false,
        reason: "UNRECOGNIZED_SCHEMA_VERSION",
      });
    }
    expect(parseProfile(p).ok).toBe(true);
    expect(parseProfile("x")).toEqual({ ok: false, reason: "NOT_AN_OBJECT" });
    expect(parseProfile({ ...p, accounts: { answer: "maybe", items: [] } })).toEqual({
      ok: false,
      reason: "MALFORMED",
    });
    const refused = ensureProfile({
      ...draftFromInputs(fixtures.regressionFixturePlan()),
      profile: { ...p, schemaVersion: 2 as 1 },
    });
    expect(refused).toEqual({ ok: false, reason: "UNRECOGNIZED_SCHEMA_VERSION" });
  });

  it("a stored profile with a missing nested structure is refused, not mapped", () => {
    const p = serializeProfile(coupleProfile());
    const broken = { ...p, spending: {} } as unknown as HouseholdProfile;
    expect(parseProfile(broken)).toEqual({ ok: false, reason: "MALFORMED" });
    // The read-only view reports the refusal instead of throwing, and gives
    // no figures: the plan's own profile could not be read.
    const d: PlanDraft = { ...draftFromInputs(fixtures.regressionFixturePlan()), profile: broken };
    const v = buildProfileView(d);
    expect(v).toEqual({
      status: "blocked",
      reason: "PROFILE_REFUSED",
      profileRefused: "MALFORMED",
      blockingIssues: [],
      profileIssues: [],
    });
  });

  it.each(FIXTURES)("%s: the profile derived from a saved plan parses after a save", (_n, make) => {
    const { profile } = draftToProfile(draftFromInputs(make()), { newId: counter() });
    expect(parseProfile(JSON.parse(JSON.stringify(profile))).ok).toBe(true);
  });

  it("the profile derived from a blank new plan parses after a save", () => {
    const { profile } = draftToProfile(newPlanDraft(2026), { newId: counter() });
    expect(parseProfile(JSON.parse(JSON.stringify(profile))).ok).toBe(true);
  });

  it("every profile that parses can be mapped without throwing", () => {
    // Damage a profile that uses every kind of record at every path in turn.
    // Each damaged copy must either be refused or map without throwing.
    const valid = JSON.parse(JSON.stringify(richProfile())) as unknown;
    expect(parseProfile(valid).ok).toBe(true);
    const REPLACEMENTS: unknown[] = [null, "x", 7, true, {}, []];
    const paths: (string | number)[][] = [];
    const walk = (node: unknown, path: (string | number)[]) => {
      if (Array.isArray(node)) {
        node.forEach((child, i) => {
          paths.push([...path, i]);
          walk(child, [...path, i]);
        });
      } else if (typeof node === "object" && node !== null) {
        for (const [k, child] of Object.entries(node)) {
          paths.push([...path, k]);
          walk(child, [...path, k]);
        }
      }
    };
    walk(valid, []);
    expect(paths.length).toBeGreaterThan(300);

    let refused = 0;
    let mapped = 0;
    const tryOne = (
      mutate: (parent: Record<string | number, unknown>, key: string | number) => void,
      path: (string | number)[],
    ) => {
      const copy = JSON.parse(JSON.stringify(valid)) as Record<string | number, unknown>;
      let parent = copy;
      for (const k of path.slice(0, -1)) parent = parent[k] as Record<string | number, unknown>;
      mutate(parent, path[path.length - 1]!);
      const r = parseProfile(copy);
      if (!r.ok) {
        refused++;
        return;
      }
      mapped++;
      expect(() => profileToDraft(r.profile), path.join(".")).not.toThrow();
    };
    for (const path of paths) {
      tryOne((parent, key) => {
        if (Array.isArray(parent)) parent.splice(key as number, 1);
        else delete parent[key];
      }, path);
      for (const value of REPLACEMENTS) tryOne((parent, key) => (parent[key] = value), path);
    }
    // Both outcomes occur: most damage is refused, some is harmless or is
    // left for the mapping to report (an ownership, an unknown type).
    expect(refused).toBeGreaterThan(1000);
    expect(mapped).toBeGreaterThan(100);
  });
});

/* ------------------------------------------------------------------ */
/* capabilityFor and the views                                         */
/* ------------------------------------------------------------------ */

describe("capabilityFor", () => {
  const e = (status: ComponentStatusEntry["status"], engaged: boolean): ComponentStatusEntry => ({
    component: "taxYear.derived",
    status,
    engaged,
    substitutive: false,
  });
  it("labels results from engaged component statuses", () => {
    expect(capabilityFor(undefined)).toBe("unavailable");
    expect(capabilityFor([])).toBe("unavailable");
    expect(
      capabilityFor([e("VERIFIED", true), e("APPROXIMATE", false), e("UNSUPPORTED", false)]),
    ).toBe("verified");
    expect(capabilityFor([e("VERIFIED", true), e("APPROXIMATE", true)])).toBe("approximate");
    expect(capabilityFor([e("APPROXIMATE", true), e("UNSUPPORTED", true)])).toBe("unsupported");
  });
  it("is never verified when an engaged component is not VERIFIED (fixture runs)", () => {
    for (const [, make] of FIXTURES) {
      const P = runPlan(make());
      const c = capabilityFor(P.componentStatuses);
      const nonVerified = P.componentStatuses.some((s) => s.engaged && s.status !== "VERIFIED");
      expect(c === "verified").toBe(!nonVerified);
    }
  });
});

describe("views over existing engine output", () => {
  it("projectionRowsView reports one row per year from the engine rows, omitting estate with a reason", () => {
    const P = runPlan(fixtures.coupleGoldenFixturePlan());
    const v = projectionRowsView(P);
    expect(v.rows).toHaveLength(P.rows.length);
    const r = P.rows[3]!;
    const row = v.rows[3]!;
    expect(row.year).toBe(r.yr);
    expect(row.ages).toEqual([
      { slot: "A", age: r.ages[0] },
      { slot: "B", age: r.ages[1] },
    ]);
    expect(row.income).toEqual({
      cpp: r.cpp,
      oas: r.oas,
      pension: r.pen,
      employment: r.employ,
      other: r.other,
    });
    expect(row.netWorth).toBe(r.netWorth);
    expect(row.surplus).toBe(r.surplusSwept);
    const sumBal = Object.values(r.balances).reduce((s, b) => s + b, 0);
    expect(row.balances.registered + row.balances.tfsa + row.balances.nonRegistered).toBeCloseTo(
      sumBal,
      6,
    );
    expect(v.omitted).toEqual(OMITTED_PROJECTION_COLUMNS);
    expect(Object.keys(row)).not.toContain("estate");
  });

  it("outlookView reads the scenario run", () => {
    const run = runScenario(draftFromInputs(fixtures.regressionFixturePlan()));
    const o = outlookView(run);
    expect(o.funded).toBe(run.output.summary.shortfallYears === 0);
    expect(o.sustainableSpend).toBe(run.metrics.sustainableSpend);
    expect(o.spendTarget).toBe(run.metrics.spendTarget);
    expect(o.validity).toBe(run.output.validity);
    expect(o.adviceGate).toEqual(run.output.adviceGate);
  });

  it("buildProfileView is read-only and leaves the draft unchanged", () => {
    for (const d of [draftFromInputs(fixtures.coupleGoldenFixturePlan()), readyDraft()]) {
      const before = JSON.stringify(d);
      buildProfileView(d);
      expect(JSON.stringify(d)).toBe(before);
    }
  });

  it("projectionRowsView reports payroll premiums beside the taxes", () => {
    const d = readyDraft();
    const P = runPlan(normalizeDraft(d));
    const rows = projectionRowsView(P).rows;
    // 78,000 of Ontario employment in 2026, by hand from the published rates:
    // CPP (74,600 - 3,500) x 5.95% = 4,230.45; CPP2 (78,000 - 74,600) x 4% =
    // 136.00; EI 68,900 x 1.63% = 1,123.07. Total 5,489.52.
    expect(P.rows[0]!.yr).toBe(2026);
    expect(rows[0]!.income.employment).toBe(78000);
    expect(rows[0]!.taxes.payrollPremiums).toBeCloseTo(5489.52, 2);
    rows.forEach((row, i) => {
      expect(row.taxes.payrollPremiums).toBe(P.rows[i]!.payrollPremiums ?? 0);
    });
    // No employment, no premiums: zero, not a missing column.
    const last = rows[rows.length - 1]!;
    expect(last.income.employment).toBe(0);
    expect(last.taxes.payrollPremiums).toBe(0);
  });

  it("buildProfileView gives a saved couple two distinct people", () => {
    const d = draftFromInputs(fixtures.coupleGoldenFixturePlan());
    expect(d.people.length).toBe(2);
    expect(d.profile).toBeUndefined();
    const v = buildProfileView(d);
    // The same issues as mapping the couple directly with distinct ids:
    // nothing about slots, people, relationship or ownership.
    const direct = draftToProfile(d, { newId: counter() });
    const expected = [...direct.issues, ...profileToDraft(direct.profile).issues];
    expect(codes(v.profileIssues)).toEqual(codes(expected));
    const structural = new Set<MappingIssue["code"]>([
      "SLOT_PRIMARY_PERSON_MISSING",
      "SLOT_MORE_THAN_TWO_ADULTS",
      "UNKNOWN_PERSON_REFERENCE",
      "RELATIONSHIP_INCONSISTENT_WITH_PEOPLE",
      "OWNERSHIP_NOT_ALLOWED_FOR_TYPE",
      "OWNERSHIP_NOT_REPRESENTABLE",
      "OWNERSHIP_NOT_RECOGNISED",
    ]);
    expect(v.profileIssues.filter((i) => structural.has(i.code))).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Server boundary                                                     */
/* ------------------------------------------------------------------ */

describe("server boundary", () => {
  const dir = __dirname;
  const ENGINE =
    /from\s+"\.\.\/(engine|projection|tax|benefits|taxYears|registered|room|scenario|summary|levers|analysis|draft)"/;
  it("client-safe profile modules import no engine or tax-rule module at runtime", () => {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".ts") || f.endsWith(".test.ts") || f === "serverView.ts") continue;
      const src = readFileSync(join(dir, f), "utf8");
      for (const line of src
        .split("\n")
        .filter((l) => /^import\s/.test(l) || /^\s*}\s*from\s/.test(l))) {
        if (ENGINE.test(line)) expect(line, f).toMatch(/^import type|^}\s*from/);
      }
      // multi-line imports: any value import block from engine paths must be `import type`.
      const blocks = src.match(/import\s+(type\s+)?\{[^}]*\}\s*from\s*"[^"]+"/g) ?? [];
      for (const b of blocks)
        if (ENGINE.test(b)) expect(b.startsWith("import type"), `${f}: ${b}`).toBe(true);
    }
  });
  it("the one engine value import, the age helpers, imports nothing itself", () => {
    const values = readFileSync(join(dir, "toDraft.ts"), "utf8").match(
      /^import \{[^}]*\} from "\.\.\/[^"]+";$/gm,
    );
    expect(values).toEqual(['import { ageFromDob, effectiveCurrentAge } from "../ages";']);
    expect(readFileSync(resolve(dir, "../ages.ts"), "utf8")).not.toMatch(/^import\s/m);
  });
  it("no client component or route imports the profile's server view", () => {
    const root = resolve(dir, "../../..");
    const walk = (d: string): string[] =>
      readdirSync(d, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? walk(join(d, e.name))
          : /\.(ts|tsx)$/.test(e.name)
            ? [join(d, e.name)]
            : [],
      );
    for (const f of [...walk(join(root, "components")), ...walk(join(root, "routes"))]) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/profile\/serverView/);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Owner decisions of 2026-12-08                                       */
/* ------------------------------------------------------------------ */

describe("what cannot be modelled blocks the plan (owner decisions of 2026-12-08)", () => {
  const blocking = (m: { issues: MappingIssue[] }, code: MappingIssue["code"], path?: string) =>
    m.issues.some((i) => i.blocking && i.code === code && (path == null || i.path === path));

  it("the engine's premium assumptions must be stated facts, and true", () => {
    for (const key of ["pensionable", "insurable"] as const) {
      const unknownFact = coupleProfile();
      unknownFact.employment.items[0]![key] = unknown();
      expect(
        blocking(profileToDraft(unknownFact), "REQUIRED_VALUE_UNKNOWN", `employment[emp1].${key}`),
      ).toBe(true);

      const notMet = coupleProfile();
      notMet.employment.items[0]![key] = known(false);
      const m = profileToDraft(notMet);
      expect(blocking(m, "ENGINE_ASSUMPTION_NOT_MET", `employment[emp1].${key}`)).toBe(true);
      // The pay itself is still the person's income; only the plan is blocked.
      expect(m.draft.people[0]!.employ).toBe(78000);
    }
  });

  it("a job that has not started, or ends before retirement, blocks the plan", () => {
    const later = coupleProfile();
    later.employment.items[0]!.start = known("2027-03-01");
    expect(
      blocking(profileToDraft(later), "ENGINE_ASSUMPTION_NOT_MET", "employment[emp1].start"),
    ).toBe(true);

    // Born 15 June 1966 and aged 60 on 8 December 2026, retiring at 65: the
    // engine pays employment through 2030 (2026 + 65 - 60 - 1). A job ending
    // in 2028 ends before that.
    const ends = coupleProfile();
    ends.employment.items[0]!.expectedEnd = known("2028-06-30");
    expect(
      blocking(profileToDraft(ends), "ENGINE_ASSUMPTION_NOT_MET", "employment[emp1].expectedEnd"),
    ).toBe(true);

    // Ending in the retirement year itself is what the engine already assumes.
    const same = coupleProfile();
    same.employment.items[0]!.expectedEnd = known("2031-06-30");
    expect(mappingIsComplete(profileToDraft(same))).toBe(true);
  });

  it("a job's end is compared with the years the engine really pays, from the person's age today", () => {
    // Both people retire at 65 and their job ends on 31 December 2030. One
    // has had this year's birthday (aged 60 today) and one has not (aged 59),
    // so the engine pays the second a year longer: through 2031, after the
    // job has ended.
    const withBirthday = (dob: string) => {
      const p = coupleProfile();
      p.people[0]!.dateOfBirth = known(dob);
      p.employment.items[0]!.expectedEnd = known("2030-12-31");
      return p;
    };
    const lastYearPaid = (p: HouseholdProfile) => {
      const rows = runPlan(normalizeDraft(profileToDraft(p).draft)).rows;
      return 2026 + rows.map((r) => r.employ > 0).lastIndexOf(true);
    };
    const had = withBirthday("1966-06-15");
    expect(mappingIsComplete(profileToDraft(had))).toBe(true);
    expect(lastYearPaid(had)).toBe(2030);

    const notYet = withBirthday("1966-12-15");
    expect(lastYearPaid(notYet)).toBe(2031);
    const m = profileToDraft(notYet);
    expect(blocking(m, "ENGINE_ASSUMPTION_NOT_MET", "employment[emp1].expectedEnd")).toBe(true);
    expect(buildProfileView(saved(notYet)).status).toBe("blocked");
    // A week later the birthday has passed and the same profile is complete.
    expect(mappingIsComplete(profileToDraft(notYet, { asOf: new Date(2026, 11, 15) }))).toBe(true);

    // The first year is today's year, whatever tax year the plan names.
    const nextYear = coupleProfile();
    nextYear.employment.items[0]!.start = known("2027-01-04");
    const jan = { asOf: new Date(2027, 0, 5) };
    expect(blocking(profileToDraft(nextYear), "ENGINE_ASSUMPTION_NOT_MET")).toBe(true);
    expect(blocking(profileToDraft(nextYear, jan), "ENGINE_ASSUMPTION_NOT_MET")).toBe(false);
  });

  it("employment beside a retirement that rules it out is contradictory", () => {
    const retired = coupleProfile();
    retired.people[0]!.retirement = { status: "retired_or_not_working" };
    expect(
      blocking(profileToDraft(retired), "CONTRADICTORY_INFORMATION", `people[${P1}].retirement`),
    ).toBe(true);

    // Aged 60 today with a "planned" retirement at 58, or at 60 itself: the
    // engine pays employment only while the person is younger than that age.
    for (const age of [58, 60]) {
      const past = coupleProfile();
      past.people[0]!.retirement = { status: "planned", age: known(age) };
      expect(
        blocking(profileToDraft(past), "CONTRADICTORY_INFORMATION", `people[${P1}].retirement.age`),
      ).toBe(true);
    }
    // Not yet 60 until the birthday: retiring at 60 still leaves a year of pay.
    const before = coupleProfile();
    before.people[0]!.dateOfBirth = known("1966-12-15");
    before.people[0]!.retirement = { status: "planned", age: known(60) };
    expect(mappingIsComplete(profileToDraft(before))).toBe(true);

    // Without employment recorded, being retired contradicts nothing.
    const fine = coupleProfile();
    fine.people[1]!.retirement = { status: "retired_or_not_working" };
    expect(mappingIsComplete(profileToDraft(fine))).toBe(true);
  });

  it("a pension the engine would index differently blocks the plan", () => {
    expect(mappingIsComplete(profileToDraft(withDb(coupleProfile())))).toBe(true);
    for (const kind of ["none", "partial_cpi", "ad_hoc"] as const) {
      const p = withDb(coupleProfile());
      (p.pensions.items[0] as { indexation: unknown }).indexation = known(kind);
      const m = profileToDraft(p);
      expect(blocking(m, "ENGINE_ASSUMPTION_NOT_MET", "pensions[db1].indexation")).toBe(true);
    }
    const p = withDb(coupleProfile());
    (p.pensions.items[0] as { indexation: unknown }).indexation = unknown();
    expect(blocking(profileToDraft(p), "REQUIRED_VALUE_UNKNOWN", "pensions[db1].indexation")).toBe(
      true,
    );
  });

  it("a survivor form that differs from the plan's share blocks only when the death is modelled", () => {
    const form = (percent: number | null) => {
      const p = withDb(coupleProfile());
      (p.pensions.items[0] as { survivorForm: unknown }).survivorForm =
        percent == null
          ? known({ kind: "single_life" })
          : known({ kind: "joint_and_survivor", survivorPercent: percent });
      return p;
    };
    // Not modelled: the survivor share is never used, so nothing blocks.
    expect(mappingIsComplete(profileToDraft(form(50)))).toBe(true);
    for (const [percent, blocks] of [
      [60, false],
      [50, true],
      [null, true],
    ] as const) {
      const p = form(percent);
      p.people[0]!.survivorScenario = { modelled: true, deathAge: known(80) };
      expect(
        blocking(profileToDraft(p), "ENGINE_ASSUMPTION_NOT_MET", "pensions[db1].survivorForm"),
      ).toBe(blocks);
    }
    const unknownForm = withDb(coupleProfile());
    unknownForm.people[0]!.survivorScenario = { modelled: true, deathAge: known(80) };
    (unknownForm.pensions.items[0] as { survivorForm: unknown }).survivorForm = unknown();
    expect(
      blocking(profileToDraft(unknownForm), "REQUIRED_VALUE_UNKNOWN", "pensions[db1].survivorForm"),
    ).toBe(true);
  });

  it("a modelled death the engine's survivor pension cannot represent blocks the plan", () => {
    // The pension starts at 65 and pays a survivor 60%, the plan's share.
    const dying = (deathAge: number, guaranteeYears?: number) => {
      const p = withDb(coupleProfile());
      (p.pensions.items[0] as DefinedBenefitPlan).survivorForm = known({
        kind: "joint_and_survivor",
        survivorPercent: 60,
        ...(guaranteeYears == null ? {} : { guaranteeYears }),
      });
      p.people[0]!.survivorScenario = { modelled: true, deathAge: known(deathAge) };
      return profileToDraft(p);
    };
    const path = "pensions[db1].survivorForm";
    // A ten-year guarantee, and a death two years in: the full pension would
    // go on to 75, and the engine cuts it to 60% at once.
    expect(blocking(dying(67, 10), "ENGINE_ASSUMPTION_NOT_MET", path)).toBe(true);
    expect(blocking(dying(74, 10), "ENGINE_ASSUMPTION_NOT_MET", path)).toBe(true);
    // After the guarantee has run out, or with none, the survivor's share is all there is.
    expect(mappingIsComplete(dying(75, 10))).toBe(true);
    expect(mappingIsComplete(dying(67))).toBe(true);
    expect(mappingIsComplete(dying(67, 0))).toBe(true);
    // A death before the pension starts: what the plan then pays is not modelled.
    expect(blocking(dying(63), "ENGINE_ASSUMPTION_NOT_MET", path)).toBe(true);
    // What the engine does in the guaranteed years: 60% from the year of death.
    const rows = runPlan(normalizeDraft(dying(67, 10).draft)).rows;
    const pension = (year: number) => rows.find((r) => r.yr === year)!.pen;
    expect(pension(2033)).toBeCloseTo(0.6 * 24000 * 1.021 ** 2, 6);
  });

  it("a guarantee period that is not a number is refused when the profile is read", () => {
    const p = withDb(coupleProfile());
    (p.pensions.items[0] as { survivorForm: unknown }).survivorForm = known({
      kind: "single_life",
      guaranteeYears: "10",
    });
    expect(parseProfile(JSON.parse(JSON.stringify(p)))).toEqual({ ok: false, reason: "MALFORMED" });
  });

  /**
   * A couple whose first adult has one workplace savings plan and its account.
   * Ada is 60 and retires at 65, so her last year of pay is at 64 and a flow
   * of plan contributions ends then unless a test says otherwise.
   */
  const withPlan = (
    kind: "group_rrsp" | "defined_contribution",
    over: Partial<CapitalAccumulationPlan> = {},
    flow: number | null = null,
    flowEnds: number | null = 64,
  ) => {
    const p = coupleProfile();
    const type = kind === "group_rrsp" ? "GROUP_RRSP" : "DC_PENSION";
    p.pensions = {
      answerByPerson: { [P1]: "has_some", [P2]: "has_none" },
      items: [
        {
          id: "wp1",
          kind,
          memberId: P1,
          planName: "Synthetic plan",
          accountId: "wp_acct",
          employeeContribution: NO_CONTRIBUTION,
          employerContribution: NO_CONTRIBUTION,
          matching: null,
          jurisdiction: kind === "group_rrsp" ? null : known("ON"),
          ...over,
        },
      ],
    };
    p.accounts.items.push(
      account("wp_acct", type, P1, {
        contributions:
          flow == null
            ? null
            : {
                amount: { amount: known(flow), frequency: "annual" },
                fromAge: null,
                toAge: flowEnds == null ? null : known(flowEnds),
              },
      }),
    );
    return p;
  };

  it("a workplace plan's money must be in the projection: a linked account, and a flow for the member's contributions", () => {
    // 5% of the member's pay of 78,000 a year is 3,900.
    const member = { employeeContribution: percentOfPay(5) };
    // No linked account, an account that does not exist, and a linked account with no flow.
    for (const accountId of [null, "missing"]) {
      const m = profileToDraft(withPlan("group_rrsp", { ...member, accountId }, 3900));
      expect(blocking(m, "UNMAPPED_WORKPLACE_PLAN", "pensions[wp1]")).toBe(true);
    }
    expect(
      blocking(profileToDraft(withPlan("group_rrsp", member)), "UNMAPPED_WORKPLACE_PLAN"),
    ).toBe(true);
    // With the member's own flow on the linked account, the formula is only carried.
    const m = profileToDraft(withPlan("group_rrsp", member, 3900));
    expect(mappingIsComplete(m)).toBe(true);
    expect(m.issues.find((i) => i.code === "UNMAPPED_WORKPLACE_PLAN")?.blocking).toBe(false);
    expect(m.draft.accounts.find((a) => a.id === "wp_acct")).toMatchObject({
      type: "RRSP",
      contrib: 3900,
    });
    // A plan nobody pays into needs no flow: its balance is all there is.
    expect(mappingIsComplete(profileToDraft(withPlan("group_rrsp")))).toBe(true);
    expect(mappingIsComplete(profileToDraft(withPlan("defined_contribution")))).toBe(true);
  });

  it("the member's contribution and the linked account's flow must be the same figure", () => {
    const tenThousand = known<PlanContribution>({
      basis: "amount",
      amount: { amount: known(10000), frequency: "annual" },
    });
    // A flow that is there but says zero leaves the saving out just as no flow does.
    const zeroFlow = profileToDraft(
      withPlan("group_rrsp", { employeeContribution: tenThousand }, 0),
    );
    expect(blocking(zeroFlow, "UNMAPPED_WORKPLACE_PLAN", "pensions[wp1]")).toBe(true);
    expect(zeroFlow.draft.accounts.find((a) => a.id === "wp_acct")!.contrib).toBe(0);
    // A different figure: the profile says two things and the engine would follow one.
    const differs = profileToDraft(
      withPlan("group_rrsp", { employeeContribution: tenThousand }, 6000),
    );
    expect(
      blocking(differs, "CONTRADICTORY_INFORMATION", "pensions[wp1].employeeContribution"),
    ).toBe(true);
    // A flow where the plan records no contribution contradicts it too.
    const unexplained = profileToDraft(withPlan("group_rrsp", {}, 6000));
    expect(
      blocking(unexplained, "CONTRADICTORY_INFORMATION", "pensions[wp1].employeeContribution"),
    ).toBe(true);
    // The same figure, as an amount or as a share of pay (5% of 78,000 is 3,900).
    expect(
      mappingIsComplete(
        profileToDraft(withPlan("group_rrsp", { employeeContribution: tenThousand }, 10000)),
      ),
    ).toBe(true);
    expect(
      mappingIsComplete(
        profileToDraft(withPlan("group_rrsp", { employeeContribution: percentOfPay(5) }, 3900)),
      ),
    ).toBe(true);
  });

  it("a plan's contributions are made in the years the member is paid, and a flow that has ended is no flow", () => {
    const own = known<PlanContribution>({
      basis: "amount",
      amount: { amount: known(10000), frequency: "annual" },
    });
    const plan = (flowEnds: number | null) =>
      profileToDraft(withPlan("group_rrsp", { employeeContribution: own }, 10000, flowEnds));
    const path = "pensions[wp1].employeeContribution";
    // Ada's last year of pay is at 64. The flow must end there.
    expect(mappingIsComplete(plan(64))).toBe(true);
    // No end: the engine would go on contributing for years after the pay stops.
    expect(blocking(plan(null), "ENGINE_ASSUMPTION_NOT_MET", path)).toBe(true);
    expect(blocking(plan(65), "ENGINE_ASSUMPTION_NOT_MET", path)).toBe(true);
    expect(blocking(plan(62), "ENGINE_ASSUMPTION_NOT_MET", path)).toBe(true);
    // Ended already, at 59: the amounts agree and the engine applies none of it.
    const ended = plan(59);
    expect(
      blocking(ended, "CONTRADICTORY_INFORMATION", "accounts[wp_acct].contributions.toAge"),
    ).toBe(true);
    const row = runPlan(normalizeDraft(ended.draft)).rows[0]!;
    expect(row.contribBy["wp_acct"] ?? 0).toBe(0);
    expect(runPlan(normalizeDraft(plan(64).draft)).rows[0]!.contribBy["wp_acct"]).toBe(10000);

    // A contribution out of pay, with no pay recorded.
    const unpaid = withPlan("group_rrsp", { employeeContribution: own }, 10000);
    unpaid.employment = { answerByPerson: { [P1]: "has_none", [P2]: "has_none" }, items: [] };
    unpaid.people[0]!.retirement = { status: "retired_or_not_working" };
    expect(blocking(profileToDraft(unpaid), "CONTRADICTORY_INFORMATION", path)).toBe(true);

    // The same holds for any account: a flow recorded as already ended never runs.
    const flowTo = (key: "contributions" | "scheduledWithdrawals", toAge: number) => {
      const p = coupleProfile();
      p.accounts.items[0]![key] = {
        amount: { amount: known(5000), frequency: "annual" },
        fromAge: null,
        toAge: known(toAge),
      };
      return profileToDraft(p);
    };
    for (const key of ["contributions", "scheduledWithdrawals"] as const) {
      expect(
        blocking(flowTo(key, 59), "CONTRADICTORY_INFORMATION", `accounts[rrsp1].${key}.toAge`),
      ).toBe(true);
      expect(mappingIsComplete(flowTo(key, 60))).toBe(true);
    }
  });

  it("an unknown plan contribution is never read as none", () => {
    for (const key of ["employeeContribution", "employerContribution"] as const) {
      const whole = profileToDraft(withPlan("group_rrsp", { [key]: unknown() }, 6000));
      expect(blocking(whole, "REQUIRED_VALUE_UNKNOWN", `pensions[wp1].${key}`)).toBe(true);
      // Known to exist, of unknown size: still unknown.
      const inner = known<PlanContribution>({
        basis: "percent_of_pay",
        percent: unknown(),
        frequency: "biweekly",
      });
      const part = profileToDraft(withPlan("group_rrsp", { [key]: inner }, 6000));
      expect(blocking(part, "REQUIRED_VALUE_UNKNOWN", `pensions[wp1].${key}`)).toBe(true);
    }
  });

  it("employer money blocks the plan: the engine can only take it from the household or leave it out", () => {
    // The member puts in 5% of 78,000 (3,900 a year) and the employer 3%.
    const employer = {
      employeeContribution: percentOfPay(5),
      employerContribution: percentOfPay(3),
    };
    // Whether or not anything is recorded on the account.
    for (const flow of [3900, null]) {
      const m = profileToDraft(withPlan("group_rrsp", employer, flow));
      expect(blocking(m, "ENGINE_ASSUMPTION_NOT_MET", "pensions[wp1].employerContribution")).toBe(
        true,
      );
    }
    // The engine really does charge the whole flow to the household: with the
    // same pay, each dollar of flow is a dollar of household contributions in
    // the first year. There is nowhere for an employer's dollar to come from.
    const firstYearContributions = (flow: number) => {
      const own = known<PlanContribution>({
        basis: "amount",
        amount: { amount: known(flow), frequency: "annual" },
      });
      const m = profileToDraft(withPlan("group_rrsp", { employeeContribution: own }, flow));
      expect(mappingIsComplete(m)).toBe(true);
      return runPlan(normalizeDraft(m.draft)).rows[0]!.contribTotal;
    };
    expect(firstYearContributions(6000) - firstYearContributions(3000)).toBe(3000);

    // A matching formula is employer money too, unless its rate is zero.
    const formula = (rate: number) =>
      known({ matchRate: known(rate), capPercentOfPay: known(5), vestingYears: known(0) });
    const matched = profileToDraft(
      withPlan(
        "group_rrsp",
        { employeeContribution: percentOfPay(5), matching: formula(0.5) },
        3900,
      ),
    );
    expect(blocking(matched, "UNMAPPED_EMPLOYER_MATCHING", "pensions[wp1].matching")).toBe(true);
    const noMatch = profileToDraft(
      withPlan("group_rrsp", { employeeContribution: percentOfPay(5), matching: formula(0) }, 3900),
    );
    expect(mappingIsComplete(noMatch)).toBe(true);
    expect(codes(noMatch.issues)).not.toContain("UNMAPPED_EMPLOYER_MATCHING");
  });

  it("a contribution flow blocks for every account type but an RRSP, a TFSA and non-registered money", () => {
    const flow = {
      amount: { amount: known(4000), frequency: "annual" as const },
      fromAge: null,
      toAge: null,
    };
    const zero = {
      amount: { amount: known(0), frequency: "annual" as const },
      fromAge: null,
      toAge: null,
    };
    const mapped = (Object.keys(ACCOUNT_TYPE_RULES) as ProfileAccountType[]).filter(
      (t) => ACCOUNT_TYPE_RULES[t].engineType != null && t !== "SPOUSAL_RRSP",
    );
    const blocked: ProfileAccountType[] = [];
    for (const t of mapped) {
      const p = coupleProfile();
      p.accounts.items.push(account("x", t, P1, { contributions: flow }));
      const m = profileToDraft(p);
      if (blocking(m, "ENGINE_ASSUMPTION_NOT_MET", "accounts[x].contributions")) blocked.push(t);
      else expect(mappingIsComplete(m), t).toBe(true);
      // A recorded zero flow is no flow at all.
      const none = coupleProfile();
      none.accounts.items.push(account("x", t, P1, { contributions: zero }));
      expect(mappingIsComplete(profileToDraft(none)), t).toBe(true);
    }
    expect(blocked.sort()).toEqual(["DC_PENSION", "LIF", "LIRA", "PRRIF", "RRIF"]);

    // Why a pension account blocked: until issue #149 the engine gave the
    // member no deduction. It now deducts the member's own contribution to a
    // DC pension (ITA s.147.2(4)), so the same pay with the flow is taxed less
    // than without it. The mapping above keeps blocking the flow until issue
    // #150 maps these households onto the new engine inputs.
    const firstYearTax = (flowInto: ProfileAccountType | null) => {
      const p = coupleProfile();
      if (flowInto) p.accounts.items.push(account("x", flowInto, P1, { contributions: flow }));
      return runPlan(normalizeDraft(profileToDraft(p).draft)).rows[0]!.tax;
    };
    expect(firstYearTax("DC_PENSION")).toBeLessThan(firstYearTax(null) - 500);
  });

  it("a member's contributions to a defined-benefit plan block while the member is paid", () => {
    const db = (memberContribution: Fact<PlanContribution>, employed = true) => {
      const p = withDb(coupleProfile());
      (p.pensions.items[0] as DefinedBenefitPlan).memberContribution = memberContribution;
      if (!employed) {
        // Already retired, so the pension is in pay with no bridge left to run.
        (p.pensions.items[0] as DefinedBenefitPlan).atAge = known(60);
        (p.pensions.items[0] as DefinedBenefitPlan).bridge = null;
        p.employment = { answerByPerson: { [P1]: "has_none", [P2]: "has_none" }, items: [] };
        p.people[0]!.retirement = { status: "retired_or_not_working" };
      }
      return profileToDraft(p);
    };
    const path = "pensions[db1].memberContribution";
    expect(blocking(db(percentOfPay(9)), "ENGINE_ASSUMPTION_NOT_MET", path)).toBe(true);
    expect(blocking(db(unknown()), "REQUIRED_VALUE_UNKNOWN", path)).toBe(true);
    // A recorded zero (a deferred or non-contributory pension) is complete.
    expect(mappingIsComplete(db(NO_CONTRIBUTION))).toBe(true);
    // Contributions come out of pay: with no employment there are none to model.
    expect(mappingIsComplete(db(unknown(), false))).toBe(true);
    expect(mappingIsComplete(db(percentOfPay(9), false))).toBe(true);
    // The pension itself still maps; only the plan is blocked.
    expect(db(percentOfPay(9)).draft.people[0]!.pen).toEqual({ amt: 24000, age: 65 });
  });

  it("a sale blocks unless the engine would tax the gain and bank the proceeds as the property is owned", () => {
    const jointly: Ownership = { kind: "joint", ownerIds: [P1, P2] };
    const alone: Ownership = { kind: "individual", ownerId: P1 };
    const joint = known(jointly);
    const other = known<Ownership>({ kind: "individual", ownerId: P2 });
    const primary = known(alone);
    /** A couple with one property and one non-registered account, each held as stated. */
    const property = (
      ownership: Fact<Ownership>,
      over: {
        taxable?: boolean;
        saleAge?: number;
        downsizeAge?: number;
        single?: boolean;
        /** Who holds the household's non-registered account; null for none. */
        bank?: Ownership | null;
      } = {},
    ) => {
      const p = coupleProfile();
      const held =
        over.bank === undefined
          ? ownership.status === "unknown"
            ? null
            : ownership.value
          : over.bank;
      p.accounts.items = [
        account("rrsp1", "RRSP", P1),
        ...(over.single ? [] : [account("tfsa2", "TFSA", P2)]),
        ...(held ? [account("nr", "NON_REGISTERED", P1, { ownership: held })] : []),
      ];
      if (over.single) {
        p.people = [p.people[0]!];
        p.relationship = known("single");
        p.employment.answerByPerson = { [P1]: "has_some" };
        p.pensions.answerByPerson = { [P1]: "has_none" };
      }
      p.realProperty = {
        answer: "has_some",
        items: [
          {
            id: "cottage",
            name: "Cottage",
            ownership,
            value: known(600000),
            costBase: known(200000),
            gainTaxable: known(over.taxable ?? true),
            model: {
              appreciation: 0.03,
              saleAge: over.saleAge ?? 70,
              downsizeAge: over.downsizeAge ?? 0,
              downsizePercent: 0,
            },
          },
        ],
      };
      return profileToDraft(p);
    };
    const gain = "realProperty[cottage].ownership";
    const proceeds = "realProperty[cottage].proceeds";

    // The gain: taxed to the primary person, whoever owns the property.
    expect(blocking(property(joint), "ENGINE_ASSUMPTION_NOT_MET", gain)).toBe(true);
    expect(blocking(property(other), "ENGINE_ASSUMPTION_NOT_MET", gain)).toBe(true);
    expect(
      blocking(property(joint, { saleAge: 0, downsizeAge: 72 }), "ENGINE_ASSUMPTION_NOT_MET", gain),
    ).toBe(true);
    expect(blocking(property(unknown(), { bank: alone }), "REQUIRED_VALUE_UNKNOWN", gain)).toBe(
      true,
    );
    expect(mappingIsComplete(property(primary))).toBe(true);
    // A gain that is not taxable is nobody's to be taxed on.
    expect(mappingIsComplete(property(joint, { taxable: false }))).toBe(true);
    // Never sold: nothing to tax and nothing to bank.
    expect(mappingIsComplete(property(joint, { saleAge: 0, bank: null }))).toBe(true);
    // One adult: the engine's only taxpayer and only account holder is the owner.
    expect(mappingIsComplete(property(unknown(), { single: true, bank: alone }))).toBe(true);

    // The proceeds: the engine uses the first non-registered account that is
    // the primary person's or joint, failing that anyone's.
    // The primary person's own property, and only the other adult has an account.
    const toOther = property(primary, { bank: { kind: "individual", ownerId: P2 } });
    expect(blocking(toOther, "ENGINE_ASSUMPTION_NOT_MET", proceeds)).toBe(true);
    // The primary person's own property into a joint account, and the reverse.
    expect(
      blocking(property(primary, { bank: jointly }), "ENGINE_ASSUMPTION_NOT_MET", proceeds),
    ).toBe(true);
    expect(
      blocking(
        property(joint, { taxable: false, bank: alone }),
        "ENGINE_ASSUMPTION_NOT_MET",
        proceeds,
      ),
    ).toBe(true);
    // Nowhere to put them: cash in hand for one year, then gone.
    expect(blocking(property(primary, { bank: null }), "ENGINE_ASSUMPTION_NOT_MET", proceeds)).toBe(
      true,
    );
    expect(
      blocking(
        property(unknown(), { single: true, bank: null }),
        "ENGINE_ASSUMPTION_NOT_MET",
        proceeds,
      ),
    ).toBe(true);

    // What the blocks prevent. The engine taxes the whole gain to the primary
    // person, and banks the proceeds in the other adult's account if that is
    // the only one there is.
    const d = property(primary).draft;
    const saleYear = (draft: PlanDraft) =>
      runPlan(normalizeDraft(draft)).rows.find((r) => r.age === 70)!;
    const [sellerA, sellerB] = saleYear(d).perPerson;
    const [plainA, plainB] = saleYear({ ...d, hardAssets: [] }).perPerson;
    // Half of a gain of about 600,000 lands on the primary person, and none of
    // it on the other adult (whose income only falls, as less is withdrawn).
    expect(sellerA!.taxable - plainA!.taxable).toBeGreaterThan(200000);
    expect(sellerB!.taxable).toBeLessThanOrEqual(plainB!.taxable);
    const misplaced = toOther.draft;
    expect(misplaced.accounts.find((acc) => acc.id === "nr")!.owner).toBe("B");
    const withSale = saleYear(misplaced).balances["nr"]!;
    const without = saleYear({ ...misplaced, hardAssets: [] }).balances["nr"]!;
    expect(withSale - without).toBeGreaterThan(500000);
  });

  it("an already retired person keeps their bridge, and the household's retirement spending applies", () => {
    // Bo, 60, has retired with a fully indexed pension of 24,000 in pay since
    // 60 and a bridge of 10,000 a year to 65. Ada works to 65.
    const p = coupleProfile();
    p.people[1]!.retirement = { status: "retired_or_not_working" };
    p.spending.current = { amount: known(90000), frequency: "annual" };
    p.pensions = {
      answerByPerson: { [P1]: "has_none", [P2]: "has_some" },
      items: [
        {
          id: "db2",
          kind: "defined_benefit",
          memberId: P2,
          planName: "Synthetic DB",
          pension: { amount: known(24000), frequency: "annual" },
          atAge: known(60),
          indexation: known("full_cpi"),
          bridge: {
            amount: { amount: known(10000), frequency: "annual" },
            endAge: known(65),
            sourceClass: known("RPP_BRIDGE"),
            eligibleAffirmed: false,
          },
          survivorForm: known({ kind: "joint_and_survivor", survivorPercent: 60 }),
          jurisdiction: known("ON"),
          memberContribution: NO_CONTRIBUTION,
        },
      ],
    };
    const m = profileToDraft(p);
    expect(mappingIsComplete(m)).toBe(true);
    // Never the engine's 999, which means "no age given" and behaves as never
    // retiring. A retirement age not after the current age, from stored facts:
    // 2026 - 1966 - 1, whatever today's date is.
    expect(m.draft.people[1]!.retAge).toBe(59);
    expect(profileToDraft(p, { asOf: new Date(2029, 6, 1) }).draft.people[1]!.retAge).toBe(59);

    const rows = runPlan(normalizeDraft(m.draft)).rows;
    const pensionAndBridge = (year: number) => rows.find((r) => r.yr === year)!.pen;
    // 2026 to 2030, ages 60 to 64: the pension and the bridge. From 65, the pension alone.
    expect(pensionAndBridge(2026)).toBeCloseTo(34000, 6);
    expect(pensionAndBridge(2030)).toBeCloseTo((24000 + 10000) * 1.021 ** 4, 6);
    expect(pensionAndBridge(2031)).toBeCloseTo(24000 * 1.021 ** 5, 6);
    // Ada stops in 2031, the year she is 65. From then everyone has retired
    // and the retirement target (60,000 a year) replaces current spending.
    const spend = (year: number) => rows.find((r) => r.yr === year)!.spendTarget;
    expect(spend(2030)).toBeCloseTo(90000 * 1.021 ** 4, 6);
    expect(spend(2031)).toBeCloseTo(60000 * 1.021 ** 5, 6);

    // What the engine's own sentinel would have done with the same household.
    const sentinel = {
      ...m.draft,
      people: [m.draft.people[0]!, { ...m.draft.people[1]!, retAge: 999 }],
    };
    const wrong = runPlan(normalizeDraft(sentinel)).rows;
    expect(wrong.find((r) => r.yr === 2026)!.pen).toBeCloseTo(24000, 6);
    expect(wrong.find((r) => r.yr === 2031)!.spendTarget).toBeCloseTo(90000 * 1.021 ** 5, 6);
  });

  it("a bridge the engine would start in a different year from its pension blocks the plan", () => {
    const withBridge = (change: (p: HouseholdProfile, db: DefinedBenefitPlan) => void) => {
      const p = withDb(coupleProfile());
      change(p, p.pensions.items[0] as DefinedBenefitPlan);
      return profileToDraft(p);
    };
    const path = "pensions[db1].bridge";
    // Ada is 60. As built: retiring at 65 with the pension from 65 and a bridge
    // that ends at 65, so there is no year in which either would pay it.
    expect(mappingIsComplete(withBridge(() => {}))).toBe(true);
    // Retiring at 62 with the pension from 62 and a bridge to 65: the same year.
    const together = withBridge((p, db) => {
      p.people[0]!.retirement = { status: "planned", age: known(62) };
      db.atAge = known(62);
    });
    expect(mappingIsComplete(together)).toBe(true);
    // Retiring at 62 with the pension deferred to 64: the engine would pay the
    // bridge for two years before the pension it belongs to.
    const early = withBridge((p, db) => {
      p.people[0]!.retirement = { status: "planned", age: known(62) };
      db.atAge = known(64);
    });
    expect(blocking(early, "ENGINE_ASSUMPTION_NOT_MET", path)).toBe(true);
    // The pension from 61 while working to 64: the engine would miss three years.
    const late = withBridge((p, db) => {
      p.people[0]!.retirement = { status: "planned", age: known(64) };
      db.atAge = known(61);
    });
    expect(blocking(late, "ENGINE_ASSUMPTION_NOT_MET", path)).toBe(true);
    // Already retired, pension not started: the engine would pay the bridge now.
    const retired = withBridge((p, db) => {
      p.employment = { answerByPerson: { [P1]: "has_none", [P2]: "has_none" }, items: [] };
      p.people[0]!.retirement = { status: "retired_or_not_working" };
      db.atAge = known(63);
    });
    expect(blocking(retired, "ENGINE_ASSUMPTION_NOT_MET", path)).toBe(true);
  });

  it("a workplace plan's linked account must be the member's own, and of the plan's kind", () => {
    const own = known<PlanContribution>({
      basis: "amount",
      amount: { amount: known(10000), frequency: "annual" },
    });
    // The figures agree, but the account is the other adult's: the engine
    // would use that person's room and give them the deduction.
    const others = withPlan("group_rrsp", { employeeContribution: own }, 10000);
    others.accounts.items.find((a) => a.id === "wp_acct")!.ownership = {
      kind: "individual",
      ownerId: P2,
    };
    const m = profileToDraft(others);
    expect(blocking(m, "CONTRADICTORY_INFORMATION", "pensions[wp1].accountId")).toBe(true);
    expect(m.draft.accounts.find((a) => a.id === "wp_acct")).toMatchObject({ owner: "B" });

    // A DC pension plan linked to an RRSP account, and the reverse.
    for (const [kind, type] of [
      ["defined_contribution", "GROUP_RRSP"],
      ["group_rrsp", "DC_PENSION"],
      ["group_rrsp", "TFSA"],
    ] as const) {
      const p = withPlan(kind);
      const acct = p.accounts.items.find((a) => a.id === "wp_acct")!;
      Object.assign(acct, account("wp_acct", type, P1));
      expect(
        blocking(profileToDraft(p), "CONTRADICTORY_INFORMATION", "pensions[wp1].accountId"),
        `${kind} with ${type}`,
      ).toBe(true);
    }
    // A group RRSP may sit in an account recorded simply as an RRSP.
    const plain = withPlan("group_rrsp");
    Object.assign(
      plain.accounts.items.find((a) => a.id === "wp_acct")!,
      account("wp_acct", "RRSP", P1),
    );
    expect(mappingIsComplete(profileToDraft(plain))).toBe(true);
    // A DC plan and its account must name the same pension jurisdiction: the
    // engine takes its locked-in rules from the account's.
    const federal = withPlan("defined_contribution", { jurisdiction: known("FED") });
    const fm = profileToDraft(federal);
    expect(blocking(fm, "CONTRADICTORY_INFORMATION", "pensions[wp1].jurisdiction")).toBe(true);
    expect(fm.draft.accounts.find((a) => a.id === "wp_acct")).toMatchObject({ juris: "ON" });
    expect(mappingIsComplete(profileToDraft(withPlan("defined_contribution")))).toBe(true);
    // A plan that does not say leaves the account's jurisdiction to stand.
    expect(
      mappingIsComplete(
        profileToDraft(withPlan("defined_contribution", { jurisdiction: unknown() })),
      ),
    ).toBe(true);
    // A kind the code does not know is left out, and says so.
    const strange = withPlan("group_rrsp");
    (strange.pensions.items[0] as { kind: string }).kind = "pooled_plan";
    expect(blocking(profileToDraft(strange), "UNMAPPED_WORKPLACE_PLAN", "pensions[wp1]")).toBe(
      true,
    );
  });

  it("CPP cannot start before 60, nor OAS before 65", () => {
    const starting = (name: "cpp" | "oas", age: number) => {
      const p = coupleProfile();
      p.people[0]![name].startAge = known(age);
      return profileToDraft(p);
    };
    expect(blocking(starting("cpp", 59), "VALUE_NOT_USABLE", `people[${P1}].cpp.startAge`)).toBe(
      true,
    );
    expect(blocking(starting("oas", 64), "VALUE_NOT_USABLE", `people[${P1}].oas.startAge`)).toBe(
      true,
    );
    expect(mappingIsComplete(starting("cpp", 60))).toBe(true);
    expect(mappingIsComplete(starting("oas", 65))).toBe(true);
    expect(mappingIsComplete(starting("cpp", 70))).toBe(true);
    // Why it blocks: the engine pays from whatever age it is given. Ada is 64 in 2030.
    const paid = runPlan(normalizeDraft(starting("oas", 64).draft)).rows.find(
      (r) => r.yr === 2030,
    )!;
    expect(paid.oas).toBeGreaterThan(0);
  });

  it("a survivor scenario needs a survivor, and a death that has not already happened", () => {
    const alone = coupleProfile();
    alone.people = [alone.people[0]!];
    alone.relationship = known("single");
    alone.employment.answerByPerson = { [P1]: "has_some" };
    alone.pensions.answerByPerson = { [P1]: "has_none" };
    alone.accounts.items = [account("rrsp1", "RRSP", P1)];
    expect(mappingIsComplete(profileToDraft(alone))).toBe(true);
    alone.people[0]!.survivorScenario = { modelled: true, deathAge: known(80) };
    const m = profileToDraft(alone);
    expect(blocking(m, "ENGINE_ASSUMPTION_NOT_MET", `people[${P1}].survivorScenario`)).toBe(true);
    // The engine ignores it: the plan runs to its end age all the same.
    const rows = runPlan(normalizeDraft(m.draft)).rows;
    expect(rows[rows.length - 1]!.age).toBe(95);
    expect(rows.every((r) => !r.anyDeceased)).toBe(true);

    const past = coupleProfile();
    past.people[1]!.survivorScenario = { modelled: true, deathAge: known(60) };
    expect(
      blocking(
        profileToDraft(past),
        "CONTRADICTORY_INFORMATION",
        `people[${P2}].survivorScenario.deathAge`,
      ),
    ).toBe(true);
    const later = coupleProfile();
    later.people[1]!.survivorScenario = { modelled: true, deathAge: known(80) };
    expect(mappingIsComplete(profileToDraft(later))).toBe(true);
  });

  it("a legacy plan's 999 is no retirement age given, not a statement that the person has retired", () => {
    const d = draftFromInputs(fixtures.survivorGoldenFixturePlan());
    expect(d.people.map((x) => x.retAge)).toEqual([999, 999]);
    const { profile } = draftToProfile(d, { newId: counter() });
    expect(profile.people.map((x) => x.retirement)).toEqual([
      { status: "unknown" },
      { status: "unknown" },
    ]);
    const m = profileToDraft(profile);
    expect(
      blocking(m, "REQUIRED_VALUE_UNKNOWN", `people[${profile.people[0]!.id}].retirement`),
    ).toBe(true);
    // The engine inputs are the plan's own: a missing age normalizes to the same 999.
    expect(m.draft.people.map((x) => x.retAge)).toEqual([null, null]);
    expect(strip(normalizeDraft(m.draft))).toEqual(strip(normalizeDraft(d)));
  });

  it("unknown current spending blocks while anyone is still to retire, and only then", () => {
    const p = coupleProfile();
    p.spending.current = { amount: unknown(), frequency: "annual" };
    const m = profileToDraft(p);
    expect(blocking(m, "REQUIRED_VALUE_UNKNOWN", "spending.current")).toBe(true);
    expect(m.draft.currentSpend).toBeNull();
    // What the block prevents: with none given the engine spends the
    // retirement target today, so a household spending more looks richer.
    const firstYearTarget = (current: number | null) =>
      runPlan(normalizeDraft({ ...m.draft, currentSpend: current })).rows[0]!.spendTarget;
    expect(firstYearTarget(null)).toBeCloseTo(60000, 6);
    expect(firstYearTarget(90000)).toBeCloseTo(90000, 6);

    // Everyone retired: the engine never reads current spending.
    const retired = coupleProfile();
    retired.spending.current = { amount: unknown(), frequency: "annual" };
    retired.employment = { answerByPerson: { [P1]: "has_none", [P2]: "has_none" }, items: [] };
    for (const person of retired.people) person.retirement = { status: "retired_or_not_working" };
    const r = profileToDraft(retired);
    expect(mappingIsComplete(r)).toBe(true);
    const rows = (current: number | null) =>
      JSON.stringify(runPlan(normalizeDraft({ ...r.draft, currentSpend: current })).rows);
    expect(rows(null)).toBe(rows(123456));
  });

  it("an expense, a sale or a windfall at an age already passed blocks: the engine would never reach it", () => {
    // Ada, the primary person, is 60.
    const expense = (age: number) => {
      const p = coupleProfile();
      p.plannedExpenses = {
        answer: "has_some",
        items: [
          {
            id: "roof",
            name: "Roof",
            amount: { amount: known(20000), frequency: "one_time" },
            at: { personId: P1, age: known(age) },
          },
        ],
      };
      return profileToDraft(p);
    };
    const past = expense(58);
    expect(blocking(past, "CONTRADICTORY_INFORMATION", "plannedExpenses[roof].at.age")).toBe(true);
    expect(past.draft.expenses).toEqual([]);
    expect(mappingIsComplete(expense(60))).toBe(true);

    const sale = (model: { saleAge: number; downsizeAge: number }) => {
      const p = coupleProfile();
      p.realProperty = {
        answer: "has_some",
        items: [
          {
            id: "home",
            name: "Home",
            ownership: known({ kind: "joint", ownerIds: [P1, P2] }),
            value: known(700000),
            costBase: known(300000),
            gainTaxable: known(false),
            model: { appreciation: 0.03, downsizePercent: 40, ...model },
          },
        ],
      };
      return profileToDraft(p);
    };
    expect(
      blocking(
        sale({ saleAge: 59, downsizeAge: 0 }),
        "CONTRADICTORY_INFORMATION",
        "realProperty[home].model.saleAge",
      ),
    ).toBe(true);
    expect(
      blocking(
        sale({ saleAge: 0, downsizeAge: 55 }),
        "CONTRADICTORY_INFORMATION",
        "realProperty[home].model.downsizeAge",
      ),
    ).toBe(true);
    expect(mappingIsComplete(sale({ saleAge: 60, downsizeAge: 0 }))).toBe(true);
    expect(mappingIsComplete(sale({ saleAge: 0, downsizeAge: 0 }))).toBe(true);
    // Why: the engine sells only in the year the primary person is exactly that age.
    const never = runPlan(normalizeDraft(sale({ saleAge: 59, downsizeAge: 0 }).draft)).rows;
    expect(never[never.length - 1]!.assetTotal).toBeGreaterThan(700000);
  });

  it("a windfall must be one the engine can place where the profile says it goes", () => {
    const windfall = (
      over: Partial<HouseholdProfile["windfalls"]["items"][number]>,
      change: (p: HouseholdProfile) => void = () => {},
    ) => {
      const p = coupleProfile();
      p.windfalls = {
        answer: "has_some",
        items: [
          {
            id: "gift",
            name: "Gift",
            recipientId: P1,
            amount: { amount: known(50000), frequency: "one_time" },
            at: { personId: P1, age: known(62) },
            destination: "NON_REGISTERED",
            taxable: known(false),
            ...over,
          },
        ],
      };
      change(p);
      return profileToDraft(p);
    };
    const dest = "windfalls[gift].destination";
    // As built: Ada holds a joint non-registered account, so it has somewhere to go.
    const fine = windfall({});
    expect(mappingIsComplete(fine)).toBe(true);
    expect(fine.draft.lumpSums).toHaveLength(1);
    // Already passed.
    const past = windfall({ at: { personId: P1, age: known(58) } });
    expect(blocking(past, "CONTRADICTORY_INFORMATION", "windfalls[gift].at.age")).toBe(true);
    expect(past.draft.lumpSums).toEqual([]);
    // Into a kind of account that cannot simply be paid into.
    for (const destination of ["RRIF", "LIRA", "LIF", "DC_PENSION"] as const) {
      const m = windfall({ destination }, (p) =>
        p.accounts.items.push(account("x", destination, P1)),
      );
      expect(blocking(m, "ENGINE_ASSUMPTION_NOT_MET", dest), destination).toBe(true);
    }
    // Into a TFSA the recipient does not have (Bo has the household's only one).
    expect(blocking(windfall({ destination: "TFSA" }), "ENGINE_ASSUMPTION_NOT_MET", dest)).toBe(
      true,
    );
    expect(
      mappingIsComplete(
        windfall({ destination: "TFSA" }, (p) => p.accounts.items.push(account("t1", "TFSA", P1))),
      ),
    ).toBe(true);
    // Non-registered money with nowhere of the recipient's to go: the only
    // such account is Bo's alone, or there is none at all.
    const bosAlone = windfall({}, (p) => {
      p.accounts.items.find((a) => a.id === "nr")!.ownership = { kind: "individual", ownerId: P2 };
    });
    expect(blocking(bosAlone, "ENGINE_ASSUMPTION_NOT_MET", dest)).toBe(true);
    const none = windfall({}, (p) => {
      p.accounts.items = p.accounts.items.filter((a) => a.id !== "nr");
    });
    expect(blocking(none, "ENGINE_ASSUMPTION_NOT_MET", dest)).toBe(true);
  });

  it("two records with one id block the plan: the engine keeps its figures by id", () => {
    const twoRrifs = (secondId: string) => {
      const p = coupleProfile();
      p.people[0]!.retirement = { status: "retired_or_not_working" };
      p.employment = { answerByPerson: { [P1]: "has_none", [P2]: "has_none" }, items: [] };
      p.accounts.items = [
        account("rrif1", "RRIF", P1, { balance: known(500000) }),
        account(secondId, "RRIF", P1, { balance: known(100000) }),
        account("nr", "NON_REGISTERED", P1, { ownership: { kind: "joint", ownerIds: [P1, P2] } }),
      ];
      return profileToDraft(p);
    };
    const apart = twoRrifs("rrif2");
    expect(mappingIsComplete(apart)).toBe(true);
    const shared = twoRrifs("rrif1");
    expect(blocking(shared, "DUPLICATE_RECORD_ID", "accounts[rrif1]")).toBe(true);
    // What the block prevents: the engine holds one balance under the shared id.
    const opening = (d: PlanDraft) =>
      Object.keys(runPlan(normalizeDraft(d)).rows[0]!.balances).filter((k) => k.startsWith("rrif"));
    expect(opening(apart.draft)).toEqual(["rrif1", "rrif2"]);
    expect(opening(shared.draft)).toEqual(["rrif1"]);

    const debts = coupleProfile();
    const debt = {
      id: "loan",
      name: "Loan",
      ownership: known<Ownership>({ kind: "individual", ownerId: P1 }),
      balance: known(10000),
      rate: known(0.07),
      payment: { amount: known(300), frequency: "monthly" as const },
    };
    debts.debts = { answer: "has_some", items: [debt, { ...debt, name: "Second loan" }] };
    expect(blocking(profileToDraft(debts), "DUPLICATE_RECORD_ID", "debts[loan]")).toBe(true);
  });

  it("two plans cannot share one account: each would count its flow as their own", () => {
    const own = known<PlanContribution>({
      basis: "amount",
      amount: { amount: known(10000), frequency: "annual" },
    });
    const p = withPlan("group_rrsp", { employeeContribution: own }, 10000);
    p.pensions.items.push({ ...(p.pensions.items[0] as CapitalAccumulationPlan), id: "wp2" });
    const m = profileToDraft(p);
    expect(blocking(m, "CONTRADICTORY_INFORMATION", "pensions[wp1].accountId")).toBe(true);
    expect(blocking(m, "CONTRADICTORY_INFORMATION", "pensions[wp2].accountId")).toBe(true);
    // 20,000 a year recorded between the two plans, and 10,000 in the draft.
    expect(m.draft.accounts.find((a) => a.id === "wp_acct")!.contrib).toBe(10000);
  });

  describe("a value the engine would replace with one of its own blocks the plan", () => {
    /** The couple with a home held as their non-registered account is, its gain not taxable. */
    const withHome = (model: Partial<ProfileRealProperty["model"]>): HouseholdProfile => {
      const p = coupleProfile();
      p.realProperty = {
        answer: "has_some",
        items: [
          {
            id: "home",
            name: "Home",
            ownership: known<Ownership>({ kind: "joint", ownerIds: [P1, P2] }),
            value: known(800000),
            costBase: known(300000),
            gainTaxable: known(false),
            model: { appreciation: 0.03, saleAge: 0, downsizeAge: 0, downsizePercent: 0, ...model },
          },
        ],
      };
      return p;
    };
    const rowsOf = (p: HouseholdProfile) => runPlan(normalizeDraft(profileToDraft(p).draft)).rows;

    it("a downsizing of 0%: the engine reads 0 as its own 30%", () => {
      const path = "realProperty[home].model.downsizePercent";
      const zero = withHome({ downsizeAge: 70, downsizePercent: 0 });
      expect(blocking(profileToDraft(zero), "ENGINE_ASSUMPTION_NOT_MET", path)).toBe(true);
      expect(buildProfileView(saved(zero)).status).toBe("blocked");
      // What the block prevents: the projection for 0% is the one for 30%.
      const balances = (pct: number) =>
        rowsOf(withHome({ downsizeAge: 70, downsizePercent: pct })).map((r) => r.balances);
      expect(balances(0)).toEqual(balances(30));
      expect(balances(0)).not.toEqual(balances(40));

      expect(
        mappingIsComplete(profileToDraft(withHome({ downsizeAge: 70, downsizePercent: 40 }))),
      ).toBe(true);
      // No downsizing: the percentage is never read.
      expect(mappingIsComplete(profileToDraft(withHome({})))).toBe(true);
    });

    it("a sale or downsizing no later than a purchase still to come: the engine never carries it out", () => {
      const later = withHome({ buyAge: 65, buyCost: 500000, saleAge: 80 });
      expect(mappingIsComplete(profileToDraft(later))).toBe(true);
      for (const saleAge of [62, 65]) {
        const p = withHome({ buyAge: 65, buyCost: 500000, saleAge });
        const m = profileToDraft(p);
        expect(
          blocking(m, "CONTRADICTORY_INFORMATION", "realProperty[home].model.saleAge"),
          `sale at ${saleAge}`,
        ).toBe(true);
        expect(buildProfileView(saved(p)).status).toBe("blocked");
      }
      expect(
        blocking(
          profileToDraft(withHome({ buyAge: 65, downsizeAge: 64, downsizePercent: 40 })),
          "CONTRADICTORY_INFORMATION",
          "realProperty[home].model.downsizeAge",
        ),
      ).toBe(true);
      // What the block prevents: bought at 65, "sold" at 65, and still held at the end.
      const held = (saleAge: number) =>
        rowsOf(withHome({ buyAge: 65, buyCost: 500000, saleAge })).at(-1)!.assetTotal;
      expect(held(80)).toBe(0);
      expect(held(65)).toBeGreaterThan(500000);
      // A purchase already made is a property the household owns: nothing to report.
      expect(
        mappingIsComplete(profileToDraft(withHome({ buyAge: 55, buyCost: 0, saleAge: 62 }))),
      ).toBe(true);
    });

    it("a purchase still to come at a cost of 0: the engine carries the property at nothing", () => {
      const free = withHome({ buyAge: 65, buyCost: 0 });
      expect(
        blocking(
          profileToDraft(free),
          "ENGINE_ASSUMPTION_NOT_MET",
          "realProperty[home].model.buyCost",
        ),
      ).toBe(true);
      expect(buildProfileView(saved(free)).status).toBe("blocked");
      const at66 = (p: HouseholdProfile) => rowsOf(p).find((r) => r.age === 66)!.assetTotal;
      expect(at66(free)).toBe(0);
      // With no cost given the engine buys at the property's value.
      const atValue = withHome({ buyAge: 65 });
      expect(mappingIsComplete(profileToDraft(atValue))).toBe(true);
      expect(at66(atValue)).toBeGreaterThan(800000);
      // So with no cost given and a value of 0, the price is 0 again.
      const noPrice = withHome({ buyAge: 65 });
      noPrice.realProperty.items[0]!.value = known(0);
      expect(
        blocking(
          profileToDraft(noPrice),
          "ENGINE_ASSUMPTION_NOT_MET",
          "realProperty[home].model.buyCost",
        ),
      ).toBe(true);
      expect(at66(noPrice)).toBe(0);
      // A property the household owns may be recorded at a value of 0.
      const owned = withHome({});
      owned.realProperty.items[0]!.value = known(0);
      expect(mappingIsComplete(profileToDraft(owned))).toBe(true);
    });

    it("return mix shares that add up to more than the whole return", () => {
      const path = "accounts[nr].model.returnMix";
      const withMix = (mix: ProfileAccount["model"]["returnMix"], id = "nr") => {
        const p = coupleProfile();
        p.accounts.items.find((a) => a.id === id)!.model.returnMix = mix;
        return p;
      };
      const over = withMix({ int: 0.9, div: 0.9, cg: 0.4 });
      expect(blocking(profileToDraft(over), "VALUE_NOT_USABLE", path)).toBe(true);
      expect(buildProfileView(saved(over)).status).toBe("blocked");
      // What the block prevents: more income taxed than the account earns.
      const first = rowsOf(over)[0]!;
      const whole = rowsOf(withMix({ int: 1, div: 0, cg: 0 }))[0]!;
      expect(first.distributionsTaxable).toBeGreaterThan(whole.distributionsTaxable * 1.5);

      expect(mappingIsComplete(profileToDraft(withMix({ int: 0.3, div: 0.3, cg: 0.4 })))).toBe(
        true,
      );
      // Shares that come to less leave the rest as growth in price, as the engine reads it.
      expect(mappingIsComplete(profileToDraft(withMix({ int: 0.2, div: 0.2, cg: 0.2 })))).toBe(
        true,
      );
      // The engine reads the mix only for non-registered money.
      expect(mappingIsComplete(profileToDraft(withMix({ int: 1, div: 1, cg: 1 }, "rrsp1")))).toBe(
        true,
      );
    });

    it("a locked-in plan left to convert at a retirement after 71: the same late conversion", () => {
      const path = "accounts[lira1].model.conversionAge";
      const lockedIn = (retireAt: number, conversionAge: number | null, type: "LIRA" | "RRSP") => {
        const p = coupleProfile();
        p.spending.retirementTarget = { amount: known(100), frequency: "monthly" };
        p.spending.current = { amount: known(100), frequency: "monthly" };
        p.people[0]!.retirement = { status: "planned", age: known(retireAt) };
        const plan = account("lira1", type, P1);
        plan.model.conversionAge = conversionAge;
        p.accounts.items.push(plan);
        return p;
      };
      // Retiring at 65, the engine converts the plan at 65.
      expect(mappingIsComplete(profileToDraft(lockedIn(65, null, "LIRA")))).toBe(true);
      expect(mappingIsComplete(profileToDraft(lockedIn(71, null, "LIRA")))).toBe(true);
      // Retiring at 75 with no conversion age, it would convert at 75.
      const late = lockedIn(75, null, "LIRA");
      expect(blocking(profileToDraft(late), "ENGINE_ASSUMPTION_NOT_MET", path)).toBe(true);
      expect(
        blocking(profileToDraft(lockedIn(72, null, "LIRA")), "ENGINE_ASSUMPTION_NOT_MET", path),
      ).toBe(true);
      expect(buildProfileView(saved(late)).status).toBe("blocked");
      // A conversion age within the law settles it, whatever the retirement age.
      const stated = lockedIn(75, 71, "LIRA");
      expect(mappingIsComplete(profileToDraft(stated))).toBe(true);
      // An RRSP converts at 71 on its own, so its owner's retirement age does not matter.
      expect(mappingIsComplete(profileToDraft(lockedIn(75, null, "RRSP")))).toBe(true);
      // What the block prevents: at 74 the plan has paid out nothing.
      const at74 = (p: HouseholdProfile) => rowsOf(p).find((r) => r.age === 74)!.balances["lira1"]!;
      expect(at74(late)).toBeGreaterThan(at74(stated) * 1.05);
    });

    it("distribution yields of zero: the engine sets them aside and uses the return mix", () => {
      const path = "accounts[nr].model.yields";
      type Yields = NonNullable<ProfileAccount["model"]["yields"]>;
      const withYields = (
        yields: Yields | null | undefined,
        mix = { int: 0.3, div: 0.3, cg: 0.4 },
        id = "nr",
      ) => {
        const p = coupleProfile();
        const a = p.accounts.items.find((x) => x.id === id)!;
        a.model.returnMix = mix;
        if (yields !== undefined) a.model.yields = yields;
        return p;
      };
      const none: Yields = { interest: 0, eligDiv: 0, cgDist: 0, roc: 0 };
      const blocked = (p: HouseholdProfile) =>
        blocking(profileToDraft(p), "ENGINE_ASSUMPTION_NOT_MET", path);
      expect(blocked(withYields(none))).toBe(true);
      expect(blocked(withYields({ interest: 0 }))).toBe(true);
      // Either share of the mix is enough for the engine to tax a distribution.
      expect(blocked(withYields(none, { int: 1, div: 0, cg: 0 }))).toBe(true);
      expect(blocked(withYields(none, { int: 0, div: 1, cg: 0 }))).toBe(true);
      expect(buildProfileView(saved(withYields(none))).status).toBe("blocked");
      // What the block prevents: the account taxed exactly as if nothing had been recorded.
      const taxed = (p: HouseholdProfile) => rowsOf(p)[0]!.distributionsTaxable;
      expect(taxed(withYields(none))).toBeGreaterThan(0);
      expect(taxed(withYields(none))).toBe(taxed(withYields(undefined)));

      // A record with a yield above zero is used as it stands.
      const some = withYields({ interest: 0.01, eligDiv: 0 });
      expect(mappingIsComplete(profileToDraft(some))).toBe(true);
      expect(taxed(some)).not.toBe(taxed(withYields(undefined)));
      // Nothing recorded is not a record of nothing.
      expect(mappingIsComplete(profileToDraft(withYields({})))).toBe(true);
      expect(mappingIsComplete(profileToDraft(withYields({ interest: null, roc: null })))).toBe(
        true,
      );
      expect(mappingIsComplete(profileToDraft(withYields(null)))).toBe(true);
      // A mix that is all price growth gives no distributions either way.
      const growthOnly = withYields(none, { int: 0, div: 0, cg: 1 });
      expect(mappingIsComplete(profileToDraft(growthOnly))).toBe(true);
      expect(taxed(growthOnly)).toBe(0);
      // The engine reads yields only for non-registered money.
      expect(mappingIsComplete(profileToDraft(withYields(none, undefined, "rrsp1")))).toBe(true);
    });

    it("a conversion age after 71: the engine would hold the plan with no minimum withdrawals", () => {
      const path = "accounts[rrsp1].model.conversionAge";
      const convertAt = (age: number | null, id = "rrsp1") => {
        const p = coupleProfile();
        // Spending the benefits cover, so nothing is drawn by choice.
        p.spending.retirementTarget = { amount: known(100), frequency: "monthly" };
        p.spending.current = { amount: known(100), frequency: "monthly" };
        p.accounts.items.find((a) => a.id === id)!.model.conversionAge = age;
        return p;
      };
      const late = convertAt(80);
      expect(blocking(profileToDraft(late), "VALUE_NOT_USABLE", path)).toBe(true);
      expect(blocking(profileToDraft(convertAt(72)), "VALUE_NOT_USABLE", path)).toBe(true);
      expect(buildProfileView(saved(late)).status).toBe("blocked");
      expect(mappingIsComplete(profileToDraft(convertAt(71)))).toBe(true);
      expect(mappingIsComplete(profileToDraft(convertAt(null)))).toBe(true);
      // The engine reads a conversion age only for a plan still to be converted.
      expect(mappingIsComplete(profileToDraft(convertAt(80, "tfsa2")))).toBe(true);
      // What the block prevents: at 75 the plan has paid out nothing.
      const at75 = (p: HouseholdProfile) => rowsOf(p).find((r) => r.age === 75)!.balances["rrsp1"]!;
      expect(at75(late)).toBeGreaterThan(at75(convertAt(71)) * 1.1);
    });
  });

  describe("a value the profile's own types do not have never reaches the engine", () => {
    /** A complete plan that uses every kind of record with a named value in it. */
    const everyKind = (): HouseholdProfile => {
      const p = withDb(coupleProfile());
      // Ada's pension starts when she retires, so its bridge is paid from then.
      (p.pensions.items[0] as DefinedBenefitPlan).bridge!.endAge = known(67);
      p.accounts.items.push(account("lira1", "LIRA", P1));
      p.debts = {
        answer: "has_some",
        items: [
          {
            id: "loan",
            name: "Loan",
            ownership: known<Ownership>({ kind: "individual", ownerId: P1 }),
            balance: known(10000),
            rate: known(0.07),
            payment: { amount: known(300), frequency: "monthly" },
          },
        ],
      };
      p.otherIncome = {
        answer: "has_some",
        items: [
          {
            id: "rent",
            name: "Rent",
            recipient: { kind: "individual", ownerId: P1 },
            amount: { amount: known(800), frequency: "monthly" },
            startAge: known(0),
            endAge: known(0),
            taxable: known(true),
            indexed: known(true),
          },
        ],
      };
      p.plannedExpenses = {
        answer: "has_some",
        items: [
          {
            id: "roof",
            name: "Roof",
            amount: { amount: known(20000), frequency: "one_time" },
            at: { personId: P1, age: known(68) },
          },
        ],
      };
      p.windfalls = {
        answer: "has_some",
        items: [
          {
            id: "gift",
            name: "Gift",
            recipientId: P1,
            amount: { amount: known(50000), frequency: "one_time" },
            at: { personId: P1, age: known(70) },
            destination: "NON_REGISTERED",
            taxable: known(false),
          },
        ],
      };
      return p;
    };
    type Loose = Record<string, never> & HouseholdProfile;
    const db = (p: HouseholdProfile) => p.pensions.items[0] as DefinedBenefitPlan;
    const UNKNOWN_VALUES: [string, (p: Loose) => void][] = [
      ["relationship", (p) => (p.relationship = known("roommates" as never))],
      ["province of residence", (p) => (p.provinceOfResidence = known("ZZ" as never))],
      ["withdrawal strategy", (p) => (p.planning.strategy = "tfsa_first" as never)],
      ["fact status", (p) => (p.people[0]!.dateOfBirth = { status: "certain" } as never)],
      ["retirement status", (p) => (p.people[0]!.retirement = { status: "semi" } as never)],
      [
        "survivor scenario answer",
        (p) => (p.people[0]!.survivorScenario = { modelled: "maybe" } as never),
      ],
      ["collection answer", (p) => (p.debts.answer = "some" as never)],
      ["per-person collection answer", (p) => (p.employment.answerByPerson[P2] = "no" as never)],
      ["frequency", (p) => (p.spending.current.frequency = "fortnightly" as never)],
      ["employment kind", (p) => (p.employment.items[0]!.kind = "contractor" as never)],
      ["pension plan kind", (p) => (p.pensions.items[0]!.kind = "target_benefit" as never)],
      ["pension indexation", (p) => (db(p).indexation = known("cpi_minus_one" as never))],
      [
        "pension survivor form",
        (p) => (db(p).survivorForm = known({ kind: "ten_year_certain" } as never)),
      ],
      ["bridge source class", (p) => (db(p).bridge!.sourceClass = known("UNION" as never))],
      [
        "plan contribution basis",
        (p) => (db(p).memberContribution = known({ basis: "units" } as never)),
      ],
      ["account type", (p) => (p.accounts.items[0]!.type = "LRIF" as never)],
      [
        "account ownership kind",
        (p) => (p.accounts.items[0]!.ownership = { kind: "trust" } as never),
      ],
      [
        "pension jurisdiction",
        (p) => (p.accounts.items.at(-1)!.pensionJurisdiction = known("YT" as never)),
      ],
      [
        "debt ownership kind",
        (p) => (p.debts.items[0]!.ownership = known({ kind: "trust" } as never)),
      ],
      [
        "income recipient kind",
        (p) => (p.otherIncome.items[0]!.recipient = { kind: "trust" } as never),
      ],
      ["windfall destination", (p) => (p.windfalls.items[0]!.destination = "CRYPTO" as never)],
    ];

    // Names every object has. A lookup that reads them from a table of the
    // known values would find something there and take it for a known value.
    const INHERITED_NAMES = ["constructor", "toString", "__proto__", "hasOwnProperty"] as const;
    const NAMED_VALUE_FIELDS: [string, (p: Loose, v: never) => void][] = [
      ["relationship", (p, v) => (p.relationship = known(v))],
      ["province of residence", (p, v) => (p.provinceOfResidence = known(v))],
      ["withdrawal strategy", (p, v) => (p.planning.strategy = v)],
      ["employment kind", (p, v) => (p.employment.items[0]!.kind = v)],
      ["pension plan kind", (p, v) => (p.pensions.items[0]!.kind = v)],
      ["pension indexation", (p, v) => (db(p).indexation = known(v))],
      ["bridge source class", (p, v) => (db(p).bridge!.sourceClass = known(v))],
      ["account type", (p, v) => (p.accounts.items[0]!.type = v)],
      ["account ownership kind", (p, v) => (p.accounts.items[0]!.ownership = { kind: v } as never)],
      ["pension jurisdiction", (p, v) => (p.accounts.items.at(-1)!.pensionJurisdiction = known(v))],
      ["windfall destination", (p, v) => (p.windfalls.items[0]!.destination = v)],
      ["frequency", (p, v) => (p.spending.current.frequency = v)],
    ];
    it.each(
      NAMED_VALUE_FIELDS.flatMap(([field, set]) =>
        INHERITED_NAMES.map((name) => [field, name, set] as const),
      ),
    )("%s recorded as %s is not taken for a known value", (_field, name, set) => {
      const p = everyKind() as Loose;
      set(p, name as never);
      const stored: unknown = JSON.parse(JSON.stringify(p));
      const parsed = parseProfile(stored);
      if (parsed.ok) expect(mappingIsComplete(profileToDraft(parsed.profile))).toBe(false);
      const draft = saved(everyKind());
      draft.profile = stored as HouseholdProfile;
      expect(buildProfileView(draft).status).toBe("blocked");
    });

    it("the plan they are tried on is complete", () => {
      const m = profileToDraft(everyKind());
      expect(m.issues.filter((i) => i.blocking)).toEqual([]);
      expect(buildProfileView(saved(everyKind())).status).toBe("ready");
    });

    it.each(UNKNOWN_VALUES)("an unrecognised %s", (_name, change) => {
      const p = everyKind() as Loose;
      change(p);
      const stored: unknown = JSON.parse(JSON.stringify(p));
      // Refused when it is loaded, or accepted and then blocked by the mapping.
      const parsed = parseProfile(stored);
      if (parsed.ok) expect(mappingIsComplete(profileToDraft(parsed.profile))).toBe(false);
      // The view of the plan as saved, with only its stored profile changed.
      const draft = saved(everyKind());
      expect(buildProfileView(draft).status).toBe("ready");
      draft.profile = stored as HouseholdProfile;
      expect(buildProfileView(draft)).toMatchObject(
        parsed.ok
          ? { status: "blocked", reason: "MAPPING_BLOCKED" }
          : { status: "blocked", reason: "PROFILE_REFUSED", profileRefused: "MALFORMED" },
      );
    });

    it.each([
      ["start", "2027/01/15"],
      ["start", "next spring"],
      ["start", "2027-02-30"],
      ["expectedEnd", "2028"],
      ["expectedEnd", "2028-13-01"],
    ] as const)("a job's %s recorded as %s is not an unknown date", (key, text) => {
      const p = everyKind();
      p.employment.items[0]![key] = known(text);
      const m = profileToDraft(p);
      expect(blocking(m, "VALUE_NOT_USABLE", `employment[emp1].${key}`)).toBe(true);
      expect(buildProfileView(saved(p)).status).toBe("blocked");
      // A date that can be read, or one nobody recorded, is not refused.
      p.employment.items[0]![key] = key === "start" ? known("2019-02-28") : unknown();
      expect(mappingIsComplete(profileToDraft(p))).toBe(true);
    });

    it("nothing a stored object holds beyond its named fields reaches the draft", () => {
      const clean = everyKind();
      clean.accounts.items[2]!.model.yields = { interest: 0.01, eligDiv: null };
      const p = JSON.parse(JSON.stringify(clean)) as HouseholdProfile;
      // Each of these is accepted when the profile is loaded.
      Object.assign(p.planning.taxOverrides, { provinceKey: "AB", fedBPA2: 1 });
      Object.assign(p.accounts.items[2]!.model.returnMix, { roc: 0.5 });
      Object.assign(p.accounts.items[2]!.model.yields!, { nonEligDiv: 0.03 });
      expect(parseProfile(JSON.parse(JSON.stringify(p))).ok).toBe(true);

      const m = profileToDraft(p);
      expect(m.draft.tax).toEqual({
        provinceKey: "ON",
        fedBPA: null,
        provBPA: null,
        oasThresh: null,
        lifRate: null,
      });
      expect(m.draft).toEqual(profileToDraft(clean).draft);
      expect(m.issues).toEqual(profileToDraft(clean).issues);
      // A named field the object does not have is not added, so it reads back the same.
      expect(Object.keys(m.draft.accounts[2]!.yields!)).toEqual(["interest", "eligDiv"]);
      // The plan is taxed where the household lives.
      const view = buildProfileView(saved(p));
      expect(view.status).toBe("ready");
      expect(view).toEqual(buildProfileView(saved(clean)));
      expect(saved(p).tax.provinceKey).toBe("ON");
    });

    it("an unrecognised relationship gets no spousal treatment in the draft", () => {
      const p = everyKind();
      p.relationship = known("roommates" as never);
      const m = profileToDraft(p);
      expect(blocking(m, "VALUE_NOT_USABLE", "relationship")).toBe(true);
      expect(m.draft.planType).toBe("partners");
      // What the block prevents: the engine treats any type it does not know as spouses.
      const asRecorded = { ...normalizeDraft(profileToDraft(everyKind()).draft) };
      expect(spousalRights({ ...asRecorded, planType: "roommates" as never }).canSplit).toBe(true);
      expect(spousalRights({ ...asRecorded, planType: "partners" }).canSplit).toBe(false);
    });

    it("an unrecognised bridge source class is left out of the draft", () => {
      const p = everyKind();
      db(p).bridge!.sourceClass = known("UNION" as never);
      const m = profileToDraft(p);
      expect(blocking(m, "VALUE_NOT_USABLE", "pensions[db1].bridge.sourceClass")).toBe(true);
      expect(m.draft.people[0]!.bridge).not.toHaveProperty("sourceClass");
    });
  });

  describe("what the engine has no tables or rule for blocks the plan", () => {
    it("the mapping's own lists are the engine's", () => {
      const year = getTaxYear(LATEST_TAX_YEAR);
      expect([...ENGINE_TAX_PROVINCES].sort()).toEqual(
        provinceKeys(year)
          .filter((k) => k !== "CUSTOM")
          .sort(),
      );
      expect(ENGINE_LATEST_TAX_YEAR).toBe(LATEST_TAX_YEAR);
      expect([...ENGINE_STRATEGIES].sort()).toEqual(Object.keys(STRATEGY_LABELS).sort());
    });

    it.each(["SK", "QC", "NU", "CUSTOM", "ZZ"])(
      "a province of residence of %s: no tax tables, so no plan",
      (province) => {
        const p = coupleProfile();
        p.provinceOfResidence = known(province as ProvinceKey);
        const m = profileToDraft(p);
        expect(blocking(m, "UNMAPPED_PROVINCE", "provinceOfResidence")).toBe(true);
        // Left missing, never another province's tables in its place.
        expect(m.draft.tax.provinceKey).toBeNull();
        expect(buildProfileView(saved(p))).toMatchObject({
          status: "blocked",
          reason: "MAPPING_BLOCKED",
        });
      },
    );

    it("what the block prevents: the engine refuses the key, or taxes at a made-up schedule", () => {
      const m = profileToDraft(coupleProfile());
      expect(mappingIsComplete(m)).toBe(true);
      const withKey = (k: string): PlanDraft => ({
        ...m.draft,
        tax: { ...m.draft.tax, provinceKey: k as ProvinceKey },
      });
      expect(() => normalizeDraft(withKey("SK"))).toThrow(/Unknown province/);
      // "CUSTOM" runs, on brackets of 10% and 15% that are no province's.
      const tax = (d: PlanDraft) => runPlan(normalizeDraft(d)).rows.reduce((s, r) => s + r.tax, 0);
      expect(tax(withKey("CUSTOM"))).not.toBe(tax(m.draft));
    });

    it.each(ENGINE_TAX_PROVINCES)("a province the engine has tables for maps: %s", (province) => {
      const p = coupleProfile();
      p.provinceOfResidence = known(province);
      const m = profileToDraft(p);
      expect(m.issues.filter((i) => i.path === "provinceOfResidence")).toEqual([]);
      expect(m.draft.tax.provinceKey).toBe(province);
    });

    it("a tax year after the engine's last published tables blocks: it would index twice", () => {
      const p = coupleProfile();
      expect(p.planning.taxYear).toBe(LATEST_TAX_YEAR);
      expect(mappingIsComplete(profileToDraft(p))).toBe(true);
      p.planning.taxYear = LATEST_TAX_YEAR + 4;
      const m = profileToDraft(p);
      expect(blocking(m, "ENGINE_ASSUMPTION_NOT_MET", "planning.taxYear")).toBe(true);
      expect(buildProfileView(saved(p)).status).toBe("blocked");
      // What the block prevents. The engine takes the personal amount for the
      // later year from a table it indexed forward, and the projection then
      // indexes it again from the last published year.
      const now = normalizeDraft(profileToDraft(coupleProfile()).draft);
      const later = normalizeDraft(m.draft);
      expect(now.tax.fedBPA).toBe(getTaxYear(LATEST_TAX_YEAR).fedBpaMax);
      expect(later.tax.fedBPA).toBeGreaterThan(now.tax.fedBPA * 1.05);
      // An earlier tax year uses the published table as it stands.
      p.planning.taxYear = LATEST_TAX_YEAR - 3;
      const earlier = profileToDraft(p);
      expect(earlier.issues.filter((i) => i.path === "planning.taxYear")).toEqual([]);
      expect(normalizeDraft(earlier.draft).tax.fedBPA).toBe(now.tax.fedBPA);
    });

    it("what the strategy block prevents: the engine stops part-way through the run", () => {
      const p = coupleProfile();
      expect(mappingIsComplete(profileToDraft(p))).toBe(true);
      p.planning.strategy = "tfsa_first" as never;
      const m = profileToDraft(p);
      expect(blocking(m, "VALUE_NOT_USABLE", "planning.strategy")).toBe(true);
      expect(() => runPlan(normalizeDraft(m.draft))).toThrow(TypeError);
      expect(buildProfileView(saved(p))).toMatchObject({
        status: "blocked",
        reason: "MAPPING_BLOCKED",
      });
    });
  });

  describe("values no household can have block the plan", () => {
    const flow = (amount: number, toAge: number | null = null) => ({
      amount: { amount: known(amount), frequency: "annual" as const },
      fromAge: null,
      toAge: toAge == null ? null : known(toAge),
    });
    const CASES: [string, (p: HouseholdProfile) => void, string][] = [
      [
        "a negative balance",
        (p) => (p.accounts.items[0]!.balance = known(-1)),
        "accounts[rrsp1].balance",
      ],
      [
        "a negative cost base",
        (p) => (p.accounts.items[2]!.costBase = known(-5)),
        "accounts[nr].costBase",
      ],
      [
        "a negative contribution",
        (p) => (p.accounts.items[0]!.contributions = flow(-5000)),
        "accounts[rrsp1].contributions.amount",
      ],
      [
        "a flow end age of 0, which the engine reads as no end",
        (p) => (p.accounts.items[0]!.contributions = flow(5000, 0)),
        "accounts[rrsp1].contributions.toAge",
      ],
      [
        "a withdrawal end age that is not a whole number",
        (p) => (p.accounts.items[0]!.scheduledWithdrawals = flow(5000, 70.5)),
        "accounts[rrsp1].scheduledWithdrawals.toAge",
      ],
      [
        "an equity percentage above 100",
        (p) => (p.accounts.items[0]!.model.equityPercent = 160),
        "accounts[rrsp1].model.equityPercent",
      ],
      [
        "a negative unlocking percentage",
        (p) => (p.accounts.items[0]!.model.unlockPercent = -10),
        "accounts[rrsp1].model.unlockPercent",
      ],
      [
        "a conversion age that is not a whole number",
        (p) => (p.accounts.items[0]!.model.conversionAge = 68.5),
        "accounts[rrsp1].model.conversionAge",
      ],
      [
        "an account return of minus 100%",
        (p) => (p.accounts.items[0]!.model.returnOverride = -1),
        "accounts[rrsp1].model.returnOverride",
      ],
      [
        "a negative distribution yield, which the engine reads as none",
        (p) => (p.accounts.items[2]!.model.yields = { interest: -0.02 }),
        "accounts[nr].model.yields",
      ],
      [
        "negative pay",
        (p) => (p.employment.items[0]!.grossPay.amount = known(-3000)),
        "employment[emp1].grossPay",
      ],
      [
        "a retirement age of 0, which the engine reads as never retiring",
        (p) => (p.people[1]!.retirement = { status: "planned", age: known(0) }),
        `people[${P2}].retirement.age`,
      ],
      [
        "a retirement age that is not a whole number",
        (p) => (p.people[0]!.retirement = { status: "planned", age: known(64.5) }),
        `people[${P1}].retirement.age`,
      ],
      [
        "a negative CPP entitlement",
        (p) => (p.people[0]!.cpp.entitlementAt65.amount = known(-100)),
        `people[${P1}].cpp.entitlementAt65`,
      ],
      [
        "a negative pension adjustment",
        (p) => (p.people[0]!.room.pensionAdjustment.amount = known(-1)),
        `people[${P1}].room.pensionAdjustment`,
      ],
      [
        "negative retirement spending",
        (p) => (p.spending.retirementTarget.amount = known(-5000)),
        "spending.retirementTarget",
      ],
      ["an end age already passed", (p) => (p.planning.endAge = 59), "planning.endAge"],
      [
        "an end age that is not a whole number",
        (p) => (p.planning.endAge = 90.5),
        "planning.endAge",
      ],
      [
        "a survivor's share above the whole pension",
        (p) => (p.planning.survivorPensionShare = 1.5),
        "planning.survivorPensionShare",
      ],
      [
        "a negative statutory override",
        (p) => (p.planning.taxOverrides.fedBPA = -1),
        "planning.taxOverrides.fedBPA",
      ],
      [
        "a tax year that is not a whole year",
        (p) => (p.planning.taxYear = 2025.5),
        "planning.taxYear",
      ],
      ["inflation of minus 100%", (p) => (p.planning.inflation = -1), "planning.inflation"],
      ["an equity return below minus 100%", (p) => (p.planning.eqRet = -1.5), "planning.eqRet"],
      ["a fixed-income return below minus 100%", (p) => (p.planning.fiRet = -2), "planning.fiRet"],
      [
        "a withdrawal strategy the engine does not have",
        (p) => (p.planning.strategy = "tfsa_first" as never),
        "planning.strategy",
      ],
    ];
    it.each(CASES)("%s", (_name, change, path) => {
      const p = coupleProfile();
      change(p);
      const m = profileToDraft(p);
      expect(blocking(m, "VALUE_NOT_USABLE", path)).toBe(true);
      expect(buildProfileView(saved(p)).status).toBe("blocked");
    });

    const RICH: [string, (p: HouseholdProfile) => void, string][] = [
      [
        "a negative pension",
        (p) => ((p.pensions.items[0] as DefinedBenefitPlan).pension.amount = known(-1)),
        "pensions[db1].pension",
      ],
      [
        "a pension start age of 0",
        (p) => ((p.pensions.items[0] as DefinedBenefitPlan).atAge = known(0)),
        "pensions[db1].atAge",
      ],
      [
        "a bridge end age of 0, which the engine reads as 65",
        (p) => ((p.pensions.items[0] as DefinedBenefitPlan).bridge!.endAge = known(0)),
        "pensions[db1].bridge.endAge",
      ],
      [
        "a survivor percentage above 100",
        (p) =>
          ((p.pensions.items[0] as DefinedBenefitPlan).survivorForm = known({
            kind: "joint_and_survivor",
            survivorPercent: 120,
          })),
        "pensions[db1].survivorForm",
      ],
      [
        "a contribution of more than all of pay",
        (p) =>
          ((p.pensions.items[1] as CapitalAccumulationPlan).employeeContribution =
            percentOfPay(140)),
        "pensions[dc1].employeeContribution",
      ],
      [
        "a negative match rate",
        (p) =>
          ((p.pensions.items[1] as CapitalAccumulationPlan).matching = known({
            matchRate: known(-0.5),
            capPercentOfPay: known(5),
            vestingYears: known(0),
          })),
        "pensions[dc1].matching",
      ],
      ["a negative debt", (p) => (p.debts.items[0]!.balance = known(-1)), "debts[mtg].balance"],
      [
        "an interest rate entered as a percentage where a fraction belongs",
        (p) => (p.debts.items[0]!.rate = known(5)),
        "debts[mtg].rate",
      ],
      [
        "a negative payment",
        (p) => (p.debts.items[0]!.payment.amount = known(-1)),
        "debts[mtg].payment",
      ],
      [
        "a negative property value",
        (p) => (p.realProperty.items[0]!.value = known(-1)),
        "realProperty[home].value",
      ],
      [
        "a property losing more than all its value in a year",
        (p) => (p.realProperty.items[0]!.model.appreciation = -1.2),
        "realProperty[home].model.appreciation",
      ],
      [
        "a sale age that is not a whole number",
        (p) => (p.realProperty.items[0]!.model.saleAge = 72.5),
        "realProperty[home].model.saleAge",
      ],
      [
        "a downsizing percentage above 100",
        (p) => (p.realProperty.items[0]!.model.downsizePercent = 150),
        "realProperty[home].model.downsizePercent",
      ],
      [
        "an expense at an age that is not a whole number",
        (p) => (p.plannedExpenses.items[0]!.at.age = known(68.5)),
        "plannedExpenses[roof].at.age",
      ],
      [
        "a negative expense",
        (p) => (p.plannedExpenses.items[0]!.amount.amount = known(-1)),
        "plannedExpenses[roof].amount",
      ],
      [
        "negative other income",
        (p) => (p.otherIncome.items[0]!.amount.amount = known(-1)),
        "otherIncome[rent].amount",
      ],
      [
        "an income end age that is not a whole number",
        (p) => (p.otherIncome.items[0]!.endAge = known(70.5)),
        "otherIncome[rent].endAge",
      ],
      [
        "a negative income start age",
        (p) => (p.otherIncome.items[0]!.startAge = known(-1)),
        "otherIncome[rent].startAge",
      ],
      [
        "a negative windfall",
        (p) => (p.windfalls.items[0]!.amount.amount = known(-1)),
        "windfalls[gift].amount",
      ],
      [
        "a windfall at an age that is not a whole number",
        (p) => (p.windfalls.items[0]!.at.age = known(70.5)),
        "windfalls[gift].at.age",
      ],
    ];
    it.each(RICH)("%s", (_name, change, path) => {
      const p = richProfile();
      change(p);
      expect(blocking(profileToDraft(p), "VALUE_NOT_USABLE", path)).toBe(true);
    });

    it("a profile with none of them raises none, and unusual figures are left alone", () => {
      const p = richProfile();
      p.accounts.items[0]!.balance = known(25_000_000);
      p.accounts.items[0]!.model.returnOverride = 0.2;
      p.people[0]!.room.rrspContributionRoom = room(-1500);
      expect(codes(profileToDraft(p).issues)).not.toContain("VALUE_NOT_USABLE");
    });

    it("a plan that ends at the primary person's present age is a plan of one year", () => {
      const p = coupleProfile();
      // Both are 60 today. Nobody is still to retire, so nothing else is asked.
      p.planning.endAge = 60;
      for (const person of p.people) person.retirement = { status: "retired_or_not_working" };
      p.employment = { answerByPerson: { [P1]: "has_none", [P2]: "has_none" }, items: [] };
      const m = profileToDraft(p);
      expect(m.issues.filter((i) => i.path === "planning.endAge")).toEqual([]);
      expect(mappingIsComplete(m)).toBe(true);
      expect(runPlan(normalizeDraft(m.draft)).rows.map((r) => r.age)).toEqual([60]);
      expect(buildProfileView(saved(p)).status).toBe("ready");
      // One of the frozen plans is exactly this: it must not be refused.
      const frozenPlan = draftToProfile(draftFromInputs(frozen.frozenGoalDivergencePlan()), {
        newId: counter("p"),
      }).profile;
      expect(codes(profileToDraft(frozenPlan).issues)).not.toContain("VALUE_NOT_USABLE");
    });

    it("an income with no start or end age is a statement, not an unusable value", () => {
      // As the existing intake records it: both ages left blank are stored as 0.
      const legacy = newPlanDraft(2026);
      legacy.otherIncome = [
        {
          id: "rent",
          name: "Rent",
          amt: 9600,
          owner: "A",
          start: 0,
          end: 0,
          taxable: true,
          indexed: true,
        },
      ];
      const { profile } = draftToProfile(legacy, { newId: counter("p") });
      const stream = profile.otherIncome.items[0]!;
      expect([stream.startAge, stream.endAge]).toEqual([estimated(0), estimated(0)]);
      const fromLegacy = profileToDraft(profile);
      expect(fromLegacy.issues.filter((i) => i.path.startsWith("otherIncome"))).toEqual([]);
      expect(fromLegacy.draft.otherIncome).toEqual(legacy.otherIncome);

      // In a complete profile it is paid from the first year to the last.
      const p = coupleProfile();
      p.otherIncome = {
        answer: "has_some",
        items: [
          {
            id: "rent",
            name: "Rent",
            recipient: { kind: "individual", ownerId: P1 },
            amount: { amount: known(800), frequency: "monthly" },
            startAge: known(0),
            endAge: known(0),
            taxable: known(false),
            indexed: known(false),
          },
        ],
      };
      const m = profileToDraft(p);
      expect(mappingIsComplete(m)).toBe(true);
      const paid = runPlan(normalizeDraft(m.draft)).rows.map((r) => r.other);
      expect(paid.every((v) => v === 9600)).toBe(true);
    });

    it("what the engine does with two of them", () => {
      const withExpense = (age: number | null) => {
        const p = coupleProfile();
        p.accounts.items[0]!.contributions = flow(5000, 0);
        if (age != null) {
          p.plannedExpenses = {
            answer: "has_some",
            items: [
              {
                id: "roof",
                name: "Roof",
                amount: { amount: known(20000), frequency: "one_time" },
                at: { personId: P1, age: known(age) },
              },
            ],
          };
        }
        return runPlan(normalizeDraft(profileToDraft(p).draft)).rows;
      };
      const targets = (rows: ReturnType<typeof withExpense>) => rows.map((r) => r.spendTarget);
      // An expense at 62.5 is never charged: the engine waits for an age that
      // equals it. At 62 it is charged, in 2028.
      expect(targets(withExpense(62.5))).toEqual(targets(withExpense(null)));
      expect(targets(withExpense(62))).not.toEqual(targets(withExpense(null)));
      // An end age of 0 is no end at all: contributions run on past retirement.
      expect(withExpense(null).find((r) => r.yr === 2035)!.contribBy["rrsp1"]).toBeGreaterThan(0);
    });
  });

  it("a date of birth or an age the engine cannot use blocks the plan", () => {
    const person0 = (over: Partial<ProfilePerson>) => {
      const p = coupleProfile();
      p.people[0] = { ...p.people[0]!, ...over };
      return p;
    };
    const dobPath = `people[${P1}].dateOfBirth`;
    // Not a calendar date, with and without an age to fall back on.
    for (const ageAtEntry of [unknown<number>(), known(60)]) {
      const p = person0({ dateOfBirth: known("1966-02-30"), ageAtEntry });
      expect(parseProfile(serializeProfile(p)).ok).toBe(true);
      const m = profileToDraft(p);
      expect(blocking(m, "VALUE_NOT_USABLE", dobPath)).toBe(true);
      // Saved, it is work in progress: no engine field is written and no outlook is given.
      const { draft, engineFieldsWritten } = attachProfile(newPlanDraft(2026), p);
      expect(engineFieldsWritten).toBe(false);
      const v = buildProfileView(JSON.parse(JSON.stringify(draft)) as PlanDraft);
      expect(v.status).toBe("blocked");
    }
    for (const dob of ["not a date", "1700-01-01", "2199-01-01", "66-06-15"]) {
      expect(
        blocking(profileToDraft(person0({ dateOfBirth: known(dob) })), "VALUE_NOT_USABLE", dobPath),
      ).toBe(true);
    }
    for (const age of [60.5, -1, 121]) {
      const m = profileToDraft(person0({ dateOfBirth: unknown(), ageAtEntry: known(age) }));
      expect(blocking(m, "VALUE_NOT_USABLE", `people[${P1}].ageAtEntry`)).toBe(true);
    }
    // A usable age with no date of birth is complete, as before.
    const byAge = profileToDraft(person0({ dateOfBirth: unknown(), ageAtEntry: known(60) }));
    expect(mappingIsComplete(byAge)).toBe(true);
    // Every profile the mapping calls complete is one normalization accepts.
    expect(() => normalizeDraft(byAge.draft)).not.toThrow();
  });

  it("an account with no engine model blocks when leaving it out changes the result", () => {
    const withAccount = (a: ProfileAccount) => {
      const p = coupleProfile();
      p.accounts.items.push(a);
      return profileToDraft(p);
    };
    const flow = {
      amount: { amount: known(2500), frequency: "annual" as const },
      fromAge: null,
      toAge: null,
    };
    // The person's own money: a balance that is not a recorded zero matters.
    for (const type of ["FHSA", "RDSP", "DPSP", "CORPORATE"] as const) {
      expect(
        blocking(withAccount(account("x", type, P1)), "UNMAPPED_ACCOUNT_TYPE", "accounts[x]"),
      ).toBe(true);
      expect(
        blocking(
          withAccount(account("x", type, P1, { balance: unknown() })),
          "UNMAPPED_ACCOUNT_TYPE",
          "accounts[x]",
        ),
      ).toBe(true);
      const empty = withAccount(account("x", type, P1, { balance: known(0) }));
      expect(mappingIsComplete(empty)).toBe(true);
      expect(empty.issues.find((i) => i.path === "accounts[x]")?.blocking).toBe(false);
    }
    // An RESP is set aside for a child: its balance does not change the
    // retirement projection, but contributions to it move the household's cash.
    const resp = withAccount(account("r", "RESP", P1));
    expect(mappingIsComplete(resp)).toBe(true);
    expect(resp.issues.find((i) => i.path === "accounts[r]")?.blocking).toBe(false);
    expect(
      blocking(
        withAccount(account("r", "RESP", P1, { contributions: flow })),
        "UNMAPPED_ACCOUNT_TYPE",
        "accounts[r]",
      ),
    ).toBe(true);
    // Never mapped, whatever the outcome.
    expect(resp.draft.accounts.some((a) => a.id === "r")).toBe(false);
    for (const [type, rule] of Object.entries(ACCOUNT_TYPE_RULES)) {
      if (rule.engineType === null) expect(typeof rule.omittedBalanceMatters, type).toBe("boolean");
    }
  });

  it("a windfall into an account type with no engine model blocks the plan", () => {
    const p = coupleProfile();
    p.windfalls = {
      answer: "has_some",
      items: [
        {
          id: "inh",
          name: "Inheritance",
          recipientId: P1,
          amount: { amount: known(200000), frequency: "one_time" },
          at: { personId: P1, age: known(62) },
          destination: "FHSA",
          taxable: known(false),
        },
      ],
    };
    const m = profileToDraft(p);
    expect(blocking(m, "UNMAPPED_ACCOUNT_TYPE", "windfalls[inh].destination")).toBe(true);
    expect(m.draft.lumpSums).toEqual([]);
  });

  it("every collection must be answered: none is said, never assumed", () => {
    for (const list of [
      "accounts",
      "debts",
      "realProperty",
      "plannedExpenses",
      "otherIncome",
      "windfalls",
    ] as const) {
      const p = coupleProfile();
      p[list] = { answer: "not_answered", items: [] };
      expect(blocking(profileToDraft(p), "COLLECTION_NOT_ANSWERED", list), list).toBe(true);
    }
    for (const list of ["employment", "pensions"] as const) {
      const p = coupleProfile();
      p[list].answerByPerson[P2] = "not_answered";
      expect(blocking(profileToDraft(p), "COLLECTION_NOT_ANSWERED", `${list}[${P2}]`), list).toBe(
        true,
      );
    }
  });

  it("ages that run backwards are contradictory", () => {
    const income = coupleProfile();
    income.otherIncome = {
      answer: "has_some",
      items: [
        {
          id: "rent",
          name: "Rent",
          recipient: { kind: "individual", ownerId: P1 },
          amount: { amount: known(800), frequency: "monthly" },
          startAge: known(70),
          endAge: known(65),
          taxable: known(true),
          indexed: known(true),
        },
      ],
    };
    const mi = profileToDraft(income);
    expect(blocking(mi, "CONTRADICTORY_INFORMATION", "otherIncome[rent]")).toBe(true);
    expect(mi.draft.otherIncome).toEqual([]);

    const wd = coupleProfile();
    wd.accounts.items[0]!.scheduledWithdrawals = {
      amount: { amount: known(10000), frequency: "annual" },
      fromAge: known(75),
      toAge: known(70),
    };
    const mw = profileToDraft(wd);
    expect(blocking(mw, "CONTRADICTORY_INFORMATION", "accounts[rrsp1].scheduledWithdrawals")).toBe(
      true,
    );
    expect(mw.draft.accounts.some((a) => a.id === "rrsp1")).toBe(false);
  });

  it("only issues that cannot change the result are left non-blocking", () => {
    // Everything the mapping can report without blocking, on one profile.
    const p = richProfile();
    p.people[0]!.room.fhsa = room(8000);
    // A plan nobody pays into any more: its balance is all that is projected.
    const dc = p.pensions.items.find((w) => w.id === "dc1") as CapitalAccumulationPlan;
    dc.employeeContribution = NO_CONTRIBUTION;
    dc.employerContribution = NO_CONTRIBUTION;
    dc.matching = null;
    p.accounts.items = p.accounts.items.filter((a) => a.id !== "fhsa");
    // The home is jointly owned, as the non-registered account is.
    p.realProperty.items[0]!.ownership = known({ kind: "joint", ownerIds: [P1, P2] });
    (p.pensions.items[0] as { indexation: unknown }).indexation = known("full_cpi");
    p.accounts.items[0]!.costBase = known(1);
    const m = profileToDraft(p);
    const nonBlocking = m.issues.filter((i) => !i.blocking).map((i) => `${i.code} ${i.path}`);
    expect(nonBlocking.sort()).toEqual(
      [
        "SPOUSAL_ATTRIBUTION_NOT_MODELLED accounts[sp]",
        "UNMAPPED_ELEMENT accounts[rrsp1].costBase",
        "UNMAPPED_ELEMENT pensions[db1]",
        `UNMAPPED_ELEMENT people[${P1}].room.fhsa`,
        "UNMAPPED_ELEMENT priorities",
        "UNMAPPED_WORKPLACE_PLAN pensions[dc1]",
      ].sort(),
    );
    expect(mappingIsComplete(m)).toBe(true);
  });
});

describe("every element the engine does not take as entered has a recorded effect", () => {
  it("each carried or unmapped element says whether it can change the result", () => {
    for (const [key, e] of Object.entries(PROFILE_ELEMENTS)) {
      if (e.disposition === "mapped") continue;
      expect(e.impact, key).toBeDefined();
      const text =
        e.impact!.kind === "none"
          ? e.impact!.because
          : e.impact!.kind === "blocks"
            ? e.impact!.when
            : e.impact!.detail;
      expect(text.length, key).toBeGreaterThan(5);
    }
  });

  it("there is exactly one known limitation, and it is reported with the result", () => {
    const limitations = Object.entries(PROFILE_ELEMENTS)
      .filter(([, e]) => e.impact?.kind === "limitation")
      .map(([k]) => k);
    expect(limitations).toEqual(["accounts[].ownership.spousal.contributorId"]);
    const p = coupleProfile();
    p.accounts.items.push(
      account("sp", "SPOUSAL_RRSP", P2, {
        ownership: { kind: "spousal", annuitantId: P2, contributorId: P1 },
      }),
    );
    const v = buildProfileView(saved(p));
    expect(v.status).toBe("ready");
    expect(v.profileIssues.map((i) => i.code)).toContain("SPOUSAL_ATTRIBUTION_NOT_MODELLED");
  });
});

describe("a stored profile and its draft cannot disagree unnoticed", () => {
  it("attachProfile writes the profile's mapping and its fingerprint when the mapping is complete", () => {
    const profile = coupleProfile();
    const base = { ...newPlanDraft(2026), someOtherField: "kept" } as PlanDraft;
    const { draft, issues, engineFieldsWritten } = attachProfile(base, profile);
    expect(engineFieldsWritten).toBe(true);
    expect(issues.some((i) => i.blocking)).toBe(false);
    const mapped = profileToDraft(profile).draft;
    for (const [field, value] of Object.entries(mapped)) {
      expect(canonicalJson((draft as unknown as Record<string, unknown>)[field]), field).toBe(
        canonicalJson(value),
      );
    }
    expect(draft.profile).toBe(profile);
    expect((draft as unknown as { someOtherField: string }).someOtherField).toBe("kept");
    expect(draft.profileFingerprint).toBe(engineFingerprint(draft));
    expect(profileInStep(draft)).toBe(true);
    // A save and a reload, with keys in any order, keeps it in step.
    const reloaded = JSON.parse(JSON.stringify(draft)) as PlanDraft;
    const shuffled = Object.fromEntries(Object.entries(reloaded).reverse()) as unknown as PlanDraft;
    expect(profileInStep(shuffled)).toBe(true);
    expect(ensureProfile(shuffled).ok).toBe(true);
  });

  it("an incomplete profile never overwrites a plan's engine inputs", () => {
    const legacy = draftFromInputs(fixtures.coupleGoldenFixturePlan());
    const before = JSON.stringify(normalizeDraft(legacy));
    const profile = coupleProfile();
    profile.employment.items[0]!.kind = "self_employed";
    const { draft, issues, engineFieldsWritten } = attachProfile(legacy, profile);
    expect(engineFieldsWritten).toBe(false);
    expect(issues.some((i) => i.blocking)).toBe(true);
    expect(JSON.stringify(normalizeDraft(draft))).toBe(before);
    // The profile is stored and trusted as the household's description, but
    // no outlook is given for it.
    expect(ensureProfile(draft).ok).toBe(true);
    expect(buildProfileView(draft).status).toBe("blocked");
  });

  it("a change to the draft that bypasses the profile is detected and the profile refused", () => {
    const changes: [string, (d: PlanDraft) => void][] = [
      ["an account balance", (d) => (d.accounts[0]!.bal += 1)],
      ["employment income", (d) => (d.people[0]!.employ = 90000)],
      ["the spending target", (d) => (d.spendNeed = 70000)],
      ["a removed account", (d) => d.accounts.pop()],
      ["the province", (d) => (d.tax.provinceKey = "BC")],
      ["an assumption", (d) => (d.inflation = 0.03)],
    ];
    for (const [name, change] of changes) {
      const d = readyDraft();
      expect(ensureProfile(d).ok, name).toBe(true);
      change(d);
      expect(profileInStep(d), name).toBe(false);
      expect(ensureProfile(d), name).toEqual({ ok: false, reason: "OUT_OF_SYNC" });
      expect(buildProfileView(d), name).toEqual({
        status: "blocked",
        reason: "PROFILE_REFUSED",
        profileRefused: "OUT_OF_SYNC",
        blockingIssues: [],
        profileIssues: [],
      });
    }
  });

  it("a profile stored without the writer is not trusted", () => {
    const d = readyDraft();
    delete d.profileFingerprint;
    expect(ensureProfile(d)).toEqual({ ok: false, reason: "OUT_OF_SYNC" });
    const pasted: PlanDraft = {
      ...draftFromInputs(fixtures.regressionFixturePlan()),
      profile: coupleProfile(),
    };
    expect(ensureProfile(pasted)).toEqual({ ok: false, reason: "OUT_OF_SYNC" });
  });

  it("the fingerprint covers every field the engine reads and nothing else", () => {
    const d = readyDraft();
    const print = engineFingerprint(d);
    const other = {
      ...d,
      profile: undefined,
      profileFingerprint: "x",
      note: "y",
    } as unknown as PlanDraft;
    expect(engineFingerprint(other)).toBe(print);
    // Every engine field of the draft type changes it (compile-time list).
    for (const field of Object.keys(profileToDraft(coupleProfile()).draft)) {
      const changed = { ...d, [field]: "changed" } as unknown as PlanDraft;
      expect(engineFingerprint(changed), field).not.toBe(print);
    }
  });
});

describe("the interface cannot receive an outlook while material issues remain", () => {
  const FIGURES = ["capability", "outlook", "projection"];

  it("a complete profile gives the figures of exactly its own mapping", () => {
    const d = readyDraft();
    const v = buildProfileView(d);
    expect(v.status).toBe("ready");
    if (v.status !== "ready") return;
    const P = runPlan(normalizeDraft(profileToDraft(coupleProfile()).draft));
    expect(v.capability).toBe(capabilityFor(P.componentStatuses));
    expect(v.projection).toEqual(projectionRowsView(P));
    expect(v.outlook).toEqual(outlookView(runScenario(d, {})));
    expect(v.profileIssues.some((i) => i.blocking)).toBe(false);
  });

  const CASES: [string, (p: HouseholdProfile) => void, MappingIssue["code"]][] = [
    [
      "unsupported income: self-employment",
      (p) => (p.employment.items[0]!.kind = "self_employed"),
      "UNMAPPED_EMPLOYMENT_KIND",
    ],
    [
      "unsupported income: an incorporated owner",
      (p) => (p.employment.items[0]!.kind = "incorporated_owner"),
      "UNMAPPED_EMPLOYMENT_KIND",
    ],
    [
      "incomplete record: an unknown account balance",
      (p) => (p.accounts.items[0]!.balance = unknown()),
      "REQUIRED_VALUE_UNKNOWN",
    ],
    [
      "incomplete record: an unknown spending target",
      (p) => (p.spending.retirementTarget.amount = unknown()),
      "REQUIRED_VALUE_UNKNOWN",
    ],
    [
      "incomplete record: unknown pay",
      (p) => (p.employment.items[0]!.grossPay.amount = unknown()),
      "REQUIRED_VALUE_UNKNOWN",
    ],
    [
      "incomplete record: pensions not answered",
      (p) => (p.pensions.answerByPerson[P1] = "not_answered"),
      "COLLECTION_NOT_ANSWERED",
    ],
    [
      "incomplete record: other income not answered",
      (p) => (p.otherIncome = { answer: "not_answered", items: [] }),
      "COLLECTION_NOT_ANSWERED",
    ],
    [
      "incomplete record: an asset with no engine model",
      (p) => p.accounts.items.push(account("fhsa", "FHSA", P1)),
      "UNMAPPED_ACCOUNT_TYPE",
    ],
    [
      "contradiction: retired, with employment",
      (p) => (p.people[0]!.retirement = { status: "retired_or_not_working" }),
      "CONTRADICTORY_INFORMATION",
    ],
    [
      "contradiction: single, with two adults",
      (p) => (p.relationship = known("single")),
      "RELATIONSHIP_INCONSISTENT_WITH_PEOPLE",
    ],
    [
      "contradiction: 'has none' with a record listed",
      (p) => (p.employment.answerByPerson[P1] = "has_none"),
      "COLLECTION_ANSWER_INCONSISTENT",
    ],
    [
      "contradiction: an owner who is not in the household",
      (p) => (p.accounts.items[0]!.ownership = { kind: "individual", ownerId: "nobody" }),
      "UNKNOWN_PERSON_REFERENCE",
    ],
    [
      "engine assumption: earnings that are not pensionable",
      (p) => (p.employment.items[0]!.pensionable = known(false)),
      "ENGINE_ASSUMPTION_NOT_MET",
    ],
    [
      "engine assumption: a member paying into a defined-benefit plan",
      (p) => {
        withDb(p);
        (p.pensions.items[0] as DefinedBenefitPlan).memberContribution = percentOfPay(9);
      },
      "ENGINE_ASSUMPTION_NOT_MET",
    ],
    [
      "engine assumption: contributions to a DC pension account",
      (p) =>
        p.accounts.items.push(
          account("dc", "DC_PENSION", P1, {
            contributions: {
              amount: { amount: known(4000), frequency: "annual" },
              fromAge: null,
              toAge: null,
            },
          }),
        ),
      "ENGINE_ASSUMPTION_NOT_MET",
    ],
    [
      "malformed value: a date of birth that is not a date",
      (p) => (p.people[0]!.dateOfBirth = known("1966-02-30")),
      "VALUE_NOT_USABLE",
    ],
  ];

  it.each(CASES)("%s: blocked, with the reason and no figures", (_name, change, code) => {
    const p = coupleProfile();
    change(p);
    const v = buildProfileView(saved(p));
    expect(v.status).toBe("blocked");
    if (v.status !== "blocked") return;
    expect(v.reason).toBe("MAPPING_BLOCKED");
    expect(v.blockingIssues.map((i) => i.code)).toContain(code);
    expect(v.blockingIssues.every((i) => i.blocking)).toBe(true);
    for (const key of FIGURES) expect(Object.keys(v)).not.toContain(key);
  });

  it.each([
    ["a missing nested structure", (p: HouseholdProfile) => ({ ...p, spending: {} }), "MALFORMED"],
    ["a wrong value type", (p: HouseholdProfile) => ({ ...p, people: "two" }), "MALFORMED"],
    [
      "an unrecognized schema version",
      (p: HouseholdProfile) => ({ ...p, schemaVersion: 2 }),
      "UNRECOGNIZED_SCHEMA_VERSION",
    ],
  ] as const)("a malformed profile (%s): blocked, with no figures", (_name, damage, reason) => {
    const d = readyDraft();
    d.profile = damage(d.profile!) as unknown as HouseholdProfile;
    const v = buildProfileView(d);
    expect(v).toEqual({
      status: "blocked",
      reason: "PROFILE_REFUSED",
      profileRefused: reason,
      blockingIssues: [],
      profileIssues: [],
    });
  });

  it.each([
    ["a contribution that is a bare number", { employeeContribution: known(5) }],
    ["a contribution with no basis", { employerContribution: known({ percent: known(5) }) }],
    [
      "a contribution with an unknown frequency",
      {
        employeeContribution: known({
          basis: "percent_of_pay",
          percent: known(5),
          frequency: "daily",
        }),
      },
    ],
    ["a matching formula that is a bare number", { matching: known(0.5) }],
    [
      "a matching formula with a rate that is not a fact",
      {
        matching: known({ matchRate: 0.5, capPercentOfPay: known(5), vestingYears: known(0) }),
      },
    ],
  ])("a malformed workplace plan (%s) is refused, not mapped", (_name, damage) => {
    const p = richProfile();
    const dc = p.pensions.items.find((w) => w.id === "dc1")!;
    Object.assign(dc, damage);
    expect(parseProfile(JSON.parse(JSON.stringify(p)))).toEqual({ ok: false, reason: "MALFORMED" });
    const d = readyDraft();
    d.profile = JSON.parse(JSON.stringify(p)) as HouseholdProfile;
    const v = buildProfileView(d);
    expect(v.status).toBe("blocked");
    if (v.status === "blocked") expect(v.profileRefused).toBe("MALFORMED");
  });

  it("a defined-benefit plan stored without the member's contribution is refused", () => {
    const p = withDb(coupleProfile());
    delete (p.pensions.items[0] as Partial<DefinedBenefitPlan>).memberContribution;
    expect(parseProfile(JSON.parse(JSON.stringify(p)))).toEqual({ ok: false, reason: "MALFORMED" });
  });

  it("a draft that would not give the engine what its profile maps to is blocked", () => {
    // In step by fingerprint, yet different from the mapping: what a stored
    // plan looks like after the mapping rules themselves have changed.
    const d = readyDraft();
    d.accounts[0]!.bal += 1000;
    d.profileFingerprint = engineFingerprint(d);
    expect(ensureProfile(d).ok).toBe(true);
    const v = buildProfileView(d);
    expect(v.status).toBe("blocked");
    if (v.status !== "blocked") return;
    expect(v.reason).toBe("DRAFT_DIFFERS_FROM_PROFILE");
    for (const key of FIGURES) expect(Object.keys(v)).not.toContain(key);
  });

  it.each(FIXTURES)("%s: a legacy plan is either blocked or shows its own figures", (_n, make) => {
    const d = draftFromInputs(make());
    const v = buildProfileView(d);
    if (v.status === "blocked") {
      expect(v.reason).toBe("MAPPING_BLOCKED");
      expect(v.blockingIssues.length).toBeGreaterThan(0);
      for (const key of FIGURES) expect(Object.keys(v)).not.toContain(key);
    } else {
      expect(v.projection).toEqual(projectionRowsView(runPlan(normalizeDraft(d))));
    }
  });
});

describe("engine placeholders are irrelevant to the calculation (owner decision of 2026-12-08)", () => {
  /** Everything the engine and the scenario run report, apart from the echoed account inputs. */
  const figures = (d: PlanDraft) => {
    const { acctMeta: _echoed, ...result } = runPlan(normalizeDraft(d));
    const run = runScenario(d, {});
    return JSON.stringify({
      result,
      summary: run.output.summary,
      metrics: run.metrics,
      validity: run.output.validity,
    });
  };

  it("a registered account's cost-base placeholder changes no projected figure", () => {
    const base = profileToDraft(coupleProfile()).draft;
    const registered = base.accounts.filter((a) => a.type !== "NONREG");
    expect(registered.length).toBeGreaterThan(0);
    const expected = figures(base);
    for (const value of [1, 50000, 250000]) {
      const d = JSON.parse(JSON.stringify(base)) as PlanDraft;
      for (const a of d.accounts) if (a.type !== "NONREG") a.acb = value;
      expect(figures(d), String(value)).toBe(expected);
    }
  });

  it("the jurisdiction placeholder on a type with no pension jurisdiction changes no projected figure", () => {
    const base = profileToDraft(coupleProfile()).draft;
    const expected = figures(base);
    for (const juris of ["BC", "QC", "FED", "MB"] as const) {
      const d = JSON.parse(JSON.stringify(base)) as PlanDraft;
      for (const a of d.accounts) {
        expect(["RRSP", "TFSA", "NONREG"]).toContain(a.type);
        a.juris = juris;
      }
      expect(figures(d), juris).toBe(expected);
    }
  });

  it("a placeholder is never a household fact in the profile or in the view", () => {
    const p = coupleProfile();
    const text = JSON.stringify(p);
    expect(text).not.toContain('"costBase":{"status":"known","value":0}');
    for (const a of p.accounts.items) {
      if (ACCOUNT_TYPE_RULES[a.type].engineType !== "NONREG") expect(a.costBase).toBeNull();
      if (!ACCOUNT_TYPE_RULES[a.type].hasPensionJurisdiction) {
        expect(a.pensionJurisdiction).toBeNull();
      }
    }
    const v = buildProfileView(saved(p));
    expect(v.status).toBe("ready");
    expect(JSON.stringify(v)).not.toMatch(
      /engineCostBasePlaceholder|engineJurisdictionPlaceholder/,
    );
  });
});

/* ------------------------------------------------------------------ */
/* Issue #158: inherited object names as ids, own answer-table entries, */
/* and figures that are not finite numbers                             */
/* ------------------------------------------------------------------ */

describe("ids that are names every object has (issue #158)", () => {
  const INHERITED = ["constructor", "toString", "__proto__", "hasOwnProperty"] as const;

  /** The couple profile with every occurrence of one id replaced, as stored. */
  const renamed = (from: string, to: string): HouseholdProfile =>
    JSON.parse(
      JSON.stringify(coupleProfile()).split(JSON.stringify(from)).join(JSON.stringify(to)),
    ) as HouseholdProfile;

  it("the couple profile maps as complete and its view is ready under ordinary ids", () => {
    expect(mappingIsComplete(profileToDraft(coupleProfile()))).toBe(true);
    expect(buildProfileView(saved(coupleProfile())).status).toBe("ready");
  });

  for (const id of INHERITED) {
    it(`an account id of "${id}" blocks the mapping and the view`, () => {
      const p = renamed("rrsp1", id);
      expect(p.accounts.items[0]!.id).toBe(id);
      const m = profileToDraft(p);
      expect(m.issues).toContainEqual(
        expect.objectContaining({
          code: "VALUE_NOT_USABLE",
          path: `accounts[${id}]`,
          blocking: true,
        }),
      );
      expect(mappingIsComplete(m)).toBe(false);
      const v = buildProfileView(saved(p));
      expect(v).toMatchObject({ status: "blocked", reason: "MAPPING_BLOCKED" });
    });

    it(`a person id of "${id}" blocks the mapping and the view`, () => {
      const p = renamed(P2, id);
      expect(p.people[1]!.id).toBe(id);
      const m = profileToDraft(p);
      expect(m.issues).toContainEqual(
        expect.objectContaining({
          code: "VALUE_NOT_USABLE",
          path: `people[${id}]`,
          blocking: true,
        }),
      );
      const v = buildProfileView(saved(p));
      expect(v).toMatchObject({ status: "blocked", reason: "MAPPING_BLOCKED" });
    });

    it(`a person id of "${id}" with no answer of their own is not answered`, () => {
      const p = renamed(P2, id);
      for (const table of [p.employment.answerByPerson, p.pensions.answerByPerson]) {
        delete (table as Record<string, unknown>)[id];
        expect(Object.prototype.hasOwnProperty.call(table, id)).toBe(false);
      }
      const m = profileToDraft(p);
      for (const path of [`employment[${id}]`, `pensions[${id}]`]) {
        expect(m.issues).toContainEqual(
          expect.objectContaining({ code: "COLLECTION_NOT_ANSWERED", path, blocking: true }),
        );
      }
      const bo = m.draft.people.find((d) => d.id === "B");
      expect(bo).toBeDefined();
      expect(bo!.employ).toBeNull();
      expect(bo!.pen.amt).toBeNull();
    });
  }

  it("every other collection the duplicate-id check covers refuses an inherited name", () => {
    const p = richProfile();
    const lists = [
      "employment",
      "pensions",
      "accounts",
      "debts",
      "realProperty",
      "plannedExpenses",
      "otherIncome",
      "windfalls",
    ] as const;
    for (const name of lists) {
      const items = p[name].items as { id: string }[];
      expect(items.length, name).toBeGreaterThan(0);
      items[0]!.id = "valueOf";
    }
    const m = profileToDraft(p);
    for (const name of lists) {
      expect(m.issues, name).toContainEqual(
        expect.objectContaining({
          code: "VALUE_NOT_USABLE",
          path: `${name}[valueOf]`,
          blocking: true,
        }),
      );
    }
  });
});

describe("a view figure that is not a finite number (issue #158)", () => {
  it("a complete plan with a balance of 1e308 maps as complete and its view is ENGINE_FAILED", () => {
    const p = coupleProfile();
    p.accounts.items[0]!.balance = known(1e308);
    const m = profileToDraft(p);
    expect(mappingIsComplete(m)).toBe(true);
    const v = buildProfileView(saved(p));
    expect(v).toMatchObject({ status: "blocked", reason: "ENGINE_FAILED", blockingIssues: [] });
    if (v.status === "blocked") expect(v.engineFailed).toMatch(/not a finite number/);
    for (const key of ["capability", "outlook", "projection"]) {
      expect(Object.keys(v)).not.toContain(key);
    }
  });
});
