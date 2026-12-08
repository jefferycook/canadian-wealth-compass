/**
 * Issue #130 — HouseholdProfile and its mapping to the canonical engine types.
 * Synthetic data only.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { draftFromInputs, normalizeDraft, type PlanDraft } from "../draft";
import { newPlanDraft } from "../defaults";
import { runPlan } from "../engine";
import * as fixtures from "../fixtures";
import * as frozen from "../phase0-freeze.fixtures";
import { runScenario } from "../scenario";
import type { ComponentStatusEntry, PlanInputs } from "../types";
import { capabilityFor } from "./capability";
import { PROFILE_ELEMENTS } from "./elements";
import { annualize, estimated, FREQUENCIES, known, unknown } from "./frequency";
import { draftToProfile, ensureProfile } from "./fromDraft";
import { ACCOUNT_TYPE_RULES } from "./ownership";
import { parseProfile, serializeProfile } from "./persist";
import { buildProfileView } from "./serverView";
import { engineSlots } from "./slots";
import { mappingIsComplete, profileToDraft } from "./toDraft";
import type {
  Frequency,
  HouseholdProfile,
  MappingIssue,
  ProfileAccount,
  ProfileAccountType,
  ProfilePerson,
} from "./types";
import { OMITTED_PROJECTION_COLUMNS, outlookView, projectionRowsView } from "./views";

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
    costBase: known(80000),
    pensionJurisdiction: rule.hasPensionJurisdiction ? known("ON") : null,
    contributions: null,
    scheduledWithdrawals: null,
    model: {
      equityPercent: 60,
      returnMix: { int: 0.3, div: 0.3, cg: 0.4 },
      conversionAge: null,
      unlockPercent: 0,
      engineJurisdictionPlaceholder: null,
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
      current: { amount: unknown(), frequency: "annual" },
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
          insurable: unknown(),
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
const strip = (x: unknown) => JSON.parse(JSON.stringify(x)) as unknown;

/* ------------------------------------------------------------------ */
/* AC1 — round trip of every fixture plan                              */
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
    });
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
});

/* ------------------------------------------------------------------ */
/* AC2 — person IDs                                                    */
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
    const saved = { ...d, profile };
    const again = ensureProfile(saved, { newId: counter("y") });
    expect(again.ok && again.created).toBe(false);
    expect(again.ok && again.profile.people.map((x) => x.id)).toEqual(
      profile.people.map((x) => x.id),
    );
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
/* AC3 — ownership                                                     */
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

  it("every single-owner rule states a source; unconfirmed ones are still single-owner", () => {
    for (const [t, r] of Object.entries(ACCOUNT_TYPE_RULES)) {
      expect(r.source.length, t).toBeGreaterThan(20);
      if (!r.confirmed && !["RESP", "CORPORATE"].includes(t)) expect(r.ownership, t).toBe("single");
    }
  });
});

/* ------------------------------------------------------------------ */
/* AC4 — room                                                          */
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
    // @ts-expect-error — ProfileAccount has no `room`.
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
/* AC5 — unknowns                                                      */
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
        indexation: known("partial_cpi"),
        bridge: {
          amount: { amount: known(500), frequency: "monthly" },
          endAge: known(65),
          sourceClass: known("RPP_BRIDGE"),
          eligibleAffirmed: false,
        },
        survivorForm: known({ kind: "joint_and_survivor", survivorPercent: 60 }),
        jurisdiction: unknown(),
      },
    ],
  };
  return p;
}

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
/* AC6 — frequency                                                     */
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
/* AC7 — unmapped elements                                             */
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

  it("self-employment and corporate income are reported as unmapped", () => {
    for (const kind of ["self_employed", "incorporated_owner"] as const) {
      const p = coupleProfile();
      p.employment.items[0]!.kind = kind;
      const m = profileToDraft(p);
      expect(codes(m.issues)).toContain("UNMAPPED_EMPLOYMENT_KIND");
      expect(m.draft.people[0]!.employ).toBe(0); // no employee pay; the other income is reported
    }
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
/* AC8 — persistence and byte-identical engine path                    */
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
    const d = draftFromInputs(fixtures.coupleGoldenFixturePlan());
    const before = JSON.stringify(d);
    const v = buildProfileView(d);
    expect(JSON.stringify(d)).toBe(before);
    expect(v.projection.rows.length).toBeGreaterThan(0);
    expect(["verified", "approximate", "unsupported"]).toContain(v.capability);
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
