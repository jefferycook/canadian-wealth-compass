/**
 * Issue #131 test fixtures. Synthetic households only; no real client data.
 *
 * Every fixture is built as a `PlanDraft`, because the evaluation core runs
 * through the scenario layer (`runScenario`), which takes a draft.
 */

import type { PlanDraft } from "../draft";
import type { AccountInput, LiabilityInput } from "../types";

/** A plain non-registered or TFSA account with no scheduled flows. */
export function account(
  id: string,
  type: AccountInput["type"],
  bal: number,
  owner: AccountInput["owner"] = "A",
  contrib = 0,
  contribEnd = 0,
): AccountInput {
  return {
    id,
    name: id,
    type,
    owner,
    bal,
    acb: bal,
    eq: 60,
    mix: { int: 0.3, div: 0.3, cg: 0.4 },
    juris: "ON",
    conv: 0,
    unlock: 0,
    contrib,
    contribEnd,
    wd: 0,
    wdStart: 0,
    wdEnd: 0,
  };
}

/**
 * A single Ontario earner, 45, retiring at 65, with a stated current spend.
 * `liabilities` and every other list can be replaced per test.
 */
export function workingHousehold(over: Partial<PlanDraft> = {}): PlanDraft {
  return {
    taxYear: 2026,
    planType: "single",
    endAge: 90,
    inflation: 0,
    eqRet: 0.05,
    fiRet: 0.03,
    survivorPct: 0.6,
    strategy: "nonreg_reg_tfsa",
    spendNeed: 50000,
    currentSpend: 50000,
    tax: { provinceKey: "ON", fedBPA: null, provBPA: null, oasThresh: null, lifRate: null },
    people: [
      {
        id: "A",
        firstName: "Synthetic",
        lastName: "Household",
        dob: null,
        curAge: 45,
        retAge: 65,
        employ: 110000,
        deathAge: 0,
        cpp: { amt: 12000, age: 65 },
        oas: { amt: 8800, age: 65 },
        pen: { amt: 0, age: 65 },
        bridge: { amt: 0, end: 65 },
        tfsaRoom: 20000,
        rrspRoom: 0,
        rrspDeductionLimitOpen: 0,
        rrspUndeductedContributions: 0,
        pensionAdjustment: 0,
      },
    ],
    accounts: [
      account("acc_tfsa", "TFSA", 40000, "A", 6000, 65),
      account("acc_nonreg", "NONREG", 30000),
    ],
    expenses: [],
    otherIncome: [],
    lumpSums: [],
    hardAssets: [],
    liabilities: [],
    ...over,
  } as PlanDraft;
}

export function debt(
  id: string,
  bal: number,
  rate: number,
  pay: number,
  extra: Partial<LiabilityInput> = {},
): LiabilityInput {
  return { id, name: id, bal, rate, pay, ...extra };
}
