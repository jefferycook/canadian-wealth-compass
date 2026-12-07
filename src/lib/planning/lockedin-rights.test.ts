/**
 * B0-1 (issue #99) — Manitoba's two statutory unlocking rights, consumed
 * independently, with a prescribed-RRIF destination; and the `UnlockRule.oneTime`
 * guard.
 *
 * Sources (as recorded in the canonical spec §3.2-MB and the rule records):
 *   - Manitoba Pension Commission Policy Bulletin #1 / Bill 8 (in force
 *     1 Oct 2021): age 55+ "once-in-a-lifetime" transfer of up to 50% to a
 *     prescribed RRIF; age 65+ the owner "may apply … to unlock the balance".
 *   - OSFI unlocking guidance (federal RLIF): one-time 50%, no carry-forward;
 *     unlocking less than 50% forfeits the remainder.
 *   - ITA s.146.3(1) "minimum amount"; Income Tax Regulations s.7308(3): before
 *     age 71 the minimum factor is 1 / (90 − age).
 *
 * Expected values are hand-derived. With zero growth, no spending and no other
 * income, the only registered withdrawals are mandatory minimums, so a fund
 * holding B at the start of age 56 and paying only its minimum each year holds
 *     B × Π_{k=56..x} (1 − 1/(90−k)) = B × (89 − x) / 34
 * at the end of age x (the product telescopes). Nothing here reads an engine
 * constant to compute an expectation.
 *
 * Every test here is new. No existing test or golden anchor was modified.
 */

import { describe, expect, it } from "vitest";

import { projection } from "./projection";
import { regressionFixturePlan } from "./fixtures";
import { UNLOCK_RULES, maxUnlockPctAtAge, unlockRightAtAge } from "./registered";
import type {
  AccountInput,
  JurisdictionKey,
  PlanInputs,
  ProjectionOverride,
  ProjectionResult,
  WorkingAccount,
} from "./types";

function acct(a: Partial<AccountInput> & { id: string; type: AccountInput["type"] }): AccountInput {
  return {
    name: a.id,
    owner: "A",
    bal: 0,
    acb: 0,
    eq: 0,
    mix: { int: 1, div: 0, cg: 0 },
    juris: "ON",
    conv: 0,
    unlock: 0,
    contrib: 0,
    contribEnd: 0,
    wd: 0,
    wdStart: 0,
    wdEnd: 0,
    ...a,
  } as AccountInput;
}

/** Quiet single-person plan: no growth, inflation, income or spending. */
function quietPlan(curAge: number, endAge: number, accounts: AccountInput[]): PlanInputs {
  const base = regressionFixturePlan();
  return {
    ...base,
    planType: "single",
    inflation: 0,
    indexationRate: 0,
    eqRet: 0,
    fiRet: 0,
    spendNeed: 0,
    currentSpend: 0,
    strategy: "nonreg_reg_tfsa",
    endAge,
    people: [
      {
        ...base.people[0]!,
        curAge,
        retAge: 55,
        employ: 0,
        cpp: { amt: 0, age: 65 },
        oas: { amt: 0, age: 65 },
        pen: { amt: 0, age: 65 },
        bridge: { amt: 0, end: 65 },
      },
    ],
    accounts,
    expenses: [],
    otherIncome: [],
    lumpSums: [],
    hardAssets: [],
    liabilities: [],
  };
}

function lira(juris: JurisdictionKey, unlock: number): AccountInput {
  return acct({ id: "lira", type: "LIRA", bal: 400000, juris, conv: 55, unlock });
}

const rowAt = (r: ProjectionResult, age: number) => r.rows.find((x) => x.age === age)!;
const bal = (r: ProjectionResult, age: number, id: string) => rowAt(r, age).balances[id] ?? 0;
const DEST = "lira_unlk";

/** Run a projection and hand back the final working state of one account. */
function runCapturing(
  plan: PlanInputs,
  id: string,
  prime?: (a: WorkingAccount) => void,
): { r: ProjectionResult; working: () => WorkingAccount } {
  let captured: WorkingAccount | undefined;
  const override: ProjectionOverride = {
    acctMod: (accts) => {
      captured = accts.find((a) => a.id === id);
      if (captured && prime) prime(captured);
    },
  };
  const r = projection(plan, override);
  return { r, working: () => captured! };
}

describe("B0-1 — the rights a rule grants, by age", () => {
  it("Manitoba: partial (50%, PRRIF) from 55, full (100%) from 65", () => {
    const mb = UNLOCK_RULES.MB;
    expect(unlockRightAtAge(mb, 54)).toBeUndefined();
    expect(unlockRightAtAge(mb, 55)).toEqual({
      kind: "partial",
      cumulativePct: 50,
      destinationType: "PRRIF",
      singleExercise: true,
    });
    expect(unlockRightAtAge(mb, 64)?.kind).toBe("partial");
    expect(unlockRightAtAge(mb, 65)).toEqual({
      kind: "full",
      cumulativePct: 100,
      destinationType: "PRRIF",
      singleExercise: false,
    });
  });

  it("federal: a single one-time partial right, never a full right", () => {
    expect(unlockRightAtAge(UNLOCK_RULES.FED, 55)).toEqual({
      kind: "partial",
      cumulativePct: 50,
      destinationType: "RRSP",
      singleExercise: true,
    });
    expect(unlockRightAtAge(UNLOCK_RULES.FED, 80)?.kind).toBe("partial");
  });

  it("no right where none exists (BC, Quebec)", () => {
    expect(unlockRightAtAge(UNLOCK_RULES.BC, 70)).toBeUndefined();
    expect(unlockRightAtAge(UNLOCK_RULES.QC, 70)).toBeUndefined();
  });

  it("maxUnlockPctAtAge is unchanged by the refactor", () => {
    expect(maxUnlockPctAtAge(UNLOCK_RULES.MB, 54)).toBe(0);
    expect(maxUnlockPctAtAge(UNLOCK_RULES.MB, 55)).toBe(50);
    expect(maxUnlockPctAtAge(UNLOCK_RULES.MB, 65)).toBe(100);
    expect(maxUnlockPctAtAge(UNLOCK_RULES.ON, 55)).toBe(50);
    expect(maxUnlockPctAtAge(UNLOCK_RULES.BC, 70)).toBe(0);
  });
});

describe("B0-1 — Manitoba rights are consumed independently", () => {
  it("exercises 50% at 55 into a PRRIF, then the balance at 65 (hand-derived)", () => {
    const { r, working } = runCapturing(quietPlan(54, 67, [lira("MB", 100)]), "lira");

    // 54: before either right.
    expect(bal(r, 54, "lira")).toBeCloseTo(400000, 6);
    expect(bal(r, 54, DEST)).toBe(0);

    // 55: partial right. 200,000 moves; both funds are in their year of
    // establishment, so both minimums are nil.
    expect(bal(r, 55, "lira")).toBeCloseTo(200000, 6);
    expect(bal(r, 55, DEST)).toBeCloseTo(200000, 6);
    expect(rowAt(r, 55).regWithdraw).toBeCloseTo(0, 6);

    // 56–64: no second exercise of the partial right. Each fund pays only its
    // own minimum, so the two balances stay equal at 200,000 × (89 − x) / 34.
    for (let x = 56; x <= 64; x++) {
      const expected = (200000 * (89 - x)) / 34;
      expect(bal(r, x, "lira")).toBeCloseTo(expected, 4);
      expect(bal(r, x, DEST)).toBeCloseTo(expected, 4);
    }

    // 65: full right. The LIF opens at 200,000 × 25/34 = 147,058.82; as a
    // transferring RRIF it retains its 1/25 minimum (5,882.35) and transfers
    // 141,176.47. The PRRIF pays its own 1/25 minimum on the same opening
    // balance. End state: LIF 0, PRRIF 147,058.82 × 24/25 × 2 = 282,352.94.
    const open65 = (200000 * 25) / 34;
    expect(bal(r, 65, "lira")).toBeCloseTo(0, 4);
    expect(bal(r, 65, DEST)).toBeCloseTo(2 * open65 * (24 / 25), 4);
    expect(rowAt(r, 65).regWithdraw).toBeCloseTo((2 * open65) / 25, 4);

    expect(working().unlockRightsUsed).toEqual({ partial: true, full: true });
  });

  it("exercising the partial right leaves the full right unconsumed when not used", () => {
    // The client asks for 50% only: the 65 right is never exercised.
    const { r, working } = runCapturing(quietPlan(54, 67, [lira("MB", 50)]), "lira");
    for (let x = 56; x <= 67; x++) {
      const expected = (200000 * (89 - x)) / 34;
      expect(bal(r, x, "lira")).toBeCloseTo(expected, 4);
      expect(bal(r, x, DEST)).toBeCloseTo(expected, 4);
    }
    expect(working().unlockRightsUsed).toEqual({ partial: true });
  });

  it("a prior partial exercise of less than 50% is not topped up, but the 65 right survives", () => {
    // State: 20% already moved under the once-in-a-lifetime age-55 right.
    // Before B0-1 the cumulative fraction alone would top this up to 50% at 55.
    const { r, working } = runCapturing(quietPlan(54, 66, [lira("MB", 100)]), "lira", (a) => {
      a.unlockedFraction = 0.2;
      a.unlockRightsUsed = { partial: true };
    });
    for (let x = 54; x <= 64; x++) expect(bal(r, x, DEST)).toBe(0);
    // The LIRA converts at 55 (nil minimum) and then pays its minimum on the
    // whole 400,000: 400,000 × 25/34 = 294,117.65 at the end of 64.
    expect(bal(r, 64, "lira")).toBeCloseTo((400000 * 25) / 34, 4);

    // 65: the full right moves everything above the retained 1/25 minimum.
    // The PRRIF is created this year, so its own minimum is nil.
    const open65 = (400000 * 25) / 34;
    expect(bal(r, 65, "lira")).toBeCloseTo(0, 4);
    expect(bal(r, 65, DEST)).toBeCloseTo(open65 * (24 / 25), 4);
    expect(r.acctMeta.find((a) => a.id === DEST)?.type).toBe("PRRIF");
    expect(working().unlockRightsUsed).toEqual({ partial: true, full: true });
  });

  it("a legacy _split flag consumes only the partial right, not the 65 right", () => {
    // Saved-plan compatibility. Before B0-1 a Manitoba `_split` with
    // `unlock: 100` became an unlocked fraction of 1.0, so the remaining locked
    // balance could never use the age-65 right.
    const account = lira("MB", 100) as AccountInput & { _split?: boolean };
    account._split = true;
    const r = projection(quietPlan(54, 66, [account]));
    for (let x = 54; x <= 64; x++) expect(bal(r, x, DEST)).toBe(0);
    const open65 = (400000 * 25) / 34;
    expect(bal(r, 65, "lira")).toBeCloseTo(0, 4);
    expect(bal(r, 65, DEST)).toBeCloseTo(open65 * (24 / 25), 4);
  });
});

describe("B0-1 — UnlockRule.oneTime is enforced as a guard", () => {
  it("control: an unexercised federal right moves 50% at 55", () => {
    const r = projection(quietPlan(54, 60, [lira("FED", 50)]));
    expect(bal(r, 55, DEST)).toBeCloseTo(200000, 6);
    expect(r.acctMeta.find((a) => a.id === DEST)?.type).toBe("RRSP");
  });

  it("federal: unlocking less than 50% forfeits the remainder — no later top-up", () => {
    const { r } = runCapturing(quietPlan(54, 70, [lira("FED", 50)]), "lira", (a) => {
      a.unlockedFraction = 0.2;
      a.unlockRightsUsed = { partial: true };
    });
    expect(r.acctMeta.some((a) => a.id === DEST)).toBe(false);
    for (let x = 54; x <= 70; x++) expect(bal(r, x, DEST)).toBe(0);
  });

  it("every jurisdiction with a partial right is single-exercise for that right", () => {
    for (const j of ["ON", "FED", "AB", "NS", "MB"] as JurisdictionKey[]) {
      const rule = UNLOCK_RULES[j];
      expect(unlockRightAtAge(rule, rule.partialMinAge)?.singleExercise).toBe(true);
    }
  });
});

describe("B0-1 — the destination vehicle's minimum treatment", () => {
  it("a Manitoba PRRIF pays the RRIF minimum from its first full year; an RRSP does not", () => {
    const mb = projection(quietPlan(54, 58, [lira("MB", 50)]));
    const on = projection(quietPlan(54, 58, [lira("ON", 50)]));
    // 56: PRRIF 200,000 pays 1/34 → 194,117.65. The Ontario RRSP destination
    // has no minimum before conversion and stays at 200,000.
    expect(mb.acctMeta.find((a) => a.id === DEST)?.type).toBe("PRRIF");
    expect(on.acctMeta.find((a) => a.id === DEST)?.type).toBe("RRSP");
    expect(bal(mb, 56, DEST)).toBeCloseTo(200000 * (33 / 34), 4);
    expect(bal(on, 56, DEST)).toBeCloseTo(200000, 6);
    // Forced taxable income: two minimums in Manitoba, one in Ontario.
    expect(rowAt(mb, 56).regWithdraw).toBeCloseTo((2 * 200000) / 34, 4);
    expect(rowAt(on, 56).regWithdraw).toBeCloseTo(200000 / 34, 4);
  });

  it("a PRRIF has no maximum: a scheduled withdrawal above any LIF maximum is honoured", () => {
    const sched = {
      bal: 100000,
      juris: "MB" as JurisdictionKey,
      wd: 60000,
      wdStart: 60,
      wdEnd: 60,
    };
    const prrif = projection(quietPlan(60, 61, [acct({ id: "p", type: "PRRIF", ...sched })]));
    const lif = projection(quietPlan(60, 61, [acct({ id: "p", type: "LIF", ...sched })]));
    // 60,000 is 60% of the fund — far above any LIF maximum at 60.
    expect(rowAt(prrif, 60).regWithdraw).toBeGreaterThanOrEqual(60000 - 0.01);
    expect(rowAt(lif, 60).regWithdraw).toBeLessThan(60000);
  });
});
