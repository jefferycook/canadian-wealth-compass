/**
 * Issue #149: member and employer contributions to workplace pension plans.
 *
 * Every expected value below is derived by hand from the quoted primary
 * sources in docs/PENSION-CONTRIBUTIONS-149-EVIDENCE.md, NOT from the
 * engine's own constants. The 2026 figures used in the arithmetic:
 *   Federal (CRA "Adjustment of personal income tax and benefit amounts",
 *   page details 2026-11-26): 14% to 58,523, then 20.5%; basic personal
 *   amount 16,452 below 181,440; age amount 9,208 reduced by 15% of net
 *   income above 46,432; OAS recovery threshold 95,323.
 *   Ontario (Form ON428 2025 rates 5.05% / 9.15%; 2026 bracket 53,891;
 *   TD1ON 2026: basic personal amount 12,989, age amount 6,342 above net
 *   income 47,210 at 15%); surtax first threshold 5,818; health premium
 *   schedule; tax reduction basic amount 300.
 *   Premiums (issue #129 evidence, unchanged by a pension contribution
 *   because CPP Act s.12(1) adds s.8 deductions back and EI insurable
 *   earnings are the amounts paid by the employer): YMPE 74,600,
 *   YAMPE 85,000, exemption 3,500, base 4.95%, first 1%, second 4%,
 *   EI 1.63% to 68,900.
 */
import { describe, expect, it, vi } from "vitest";

import { adviceGateFromStatuses } from "./advice-gate";
import { buildRecommendations, compareStrategies, goalProgress } from "./analysis";
import { draftFromInputs, normalizeDraft } from "./draft";
import { runPlan } from "./engine";
import {
  accumulationGoldenFixturePlan,
  coupleGoldenFixturePlan,
  lockedInGoldenFixturePlan,
  regressionFixturePlan,
  survivorGoldenFixturePlan,
} from "./fixtures";
import { projection } from "./projection";
import { classifyBasis } from "./optimize";
import { summarize } from "./summary";
import { computeTax, employeePayrollPremiums } from "./tax";
import { getPayrollPremiumYear, getTaxYear } from "./taxYears";
import type { AccountInput, ComponentId, IncomeComponents, PlanInputs, TaxSettings } from "./types";
import { PENSION_CONTRIBUTION_LIMITATIONS } from "./types";

// compareStrategies and the recommendation builder start in today's year.
vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date(2026, 11, 10));

const UNRECORDED = "pension.memberContributionUnrecorded";
const REFUSED = "pension.employerContributionRefused";
const NOT_SUPPORTED = "pension.contributionNotSupportedByPay";
const AFTER_CONVERSION = "pension.contributionAfterConversion";

const ON_OPTS: TaxSettings = {
  provinceKey: "ON",
  fedBPA: 16452,
  provBPA: 12989,
  oasThresh: 95323,
  lifRate: 6,
} as TaxSettings;

function account(over: Partial<AccountInput> & Pick<AccountInput, "id" | "type">): AccountInput {
  return {
    name: over.id,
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
    ...over,
  };
}

/** One Ontario earner, one projection year (2026), no investment returns. */
function workerPlan(opts: {
  employ: number;
  age?: number;
  pen?: number;
  pensionContribution?: number | null | undefined;
  accounts?: AccountInput[];
}): PlanInputs {
  const base = regressionFixturePlan();
  const age = opts.age ?? 45;
  const person = {
    ...base.people[0]!,
    id: "A" as const,
    curAge: age,
    retAge: age + 1,
    employ: opts.employ,
    deathAge: 0,
    cpp: { amt: 0, age: 70 },
    oas: { amt: 0, age: 70 },
    pen: { amt: opts.pen ?? 0, age: 70 },
    bridge: { amt: 0, end: 65 },
    tfsaRoom: null,
    rrspRoom: null,
    ...(opts.pensionContribution !== undefined
      ? { pensionContribution: opts.pensionContribution }
      : {}),
  };
  return {
    ...base,
    planType: "single",
    endAge: age,
    spendNeed: 20000,
    currentSpend: 20000,
    strategy: "nonreg_reg_tfsa",
    eqRet: 0,
    fiRet: 0,
    tax: { ...base.tax, provinceKey: "ON" },
    people: [person],
    accounts: opts.accounts ?? [],
    expenses: [],
    otherIncome: [],
    lumpSums: [],
    hardAssets: [],
    liabilities: [],
  };
}

const engaged = (P: { componentStatuses: { component: string; engaged: boolean }[] }) =>
  P.componentStatuses.filter((c) => c.engaged).map((c) => c.component);

describe("Issue #149: hand-derived fixtures (Ontario, 2026)", () => {
  it("PEN-1: defined-benefit member with a 6,000 contribution: complete first-year reconciliation", () => {
    // Employment 80,000; DB pension (pen.amt > 0); member contribution 6,000.
    // Premiums on gross pay (CPP Act s.12(1) adds the s.8(1)(m) deduction
    // back; EI earnings are amounts paid by the employer):
    //   base 71,100 x 4.95% = 3,519.45; first 71,100 x 1% = 711.00;
    //   second (80,000 - 74,600) x 4% = 216.00; EI 68,900 x 1.63% = 1,123.07.
    //   Total 5,569.52.
    // Deductions: RPP (ITA s.147.2(4), s.8(1)(m)) 6,000; enhanced CPP
    //   (s.60(e.1)) 711 + 216 = 927. Taxable 80,000 - 6,000 - 927 = 73,073.
    // Federal: 58,523 x 14% = 8,193.22; 14,550 x 20.5% = 2,982.75; gross
    //   11,175.97. Credits: BPA 16,452 x 14% = 2,303.28; s.118.7
    //   (3,519.45 + 1,123.07 = 4,642.52) x 14% = 649.9528.
    //   Federal tax 8,222.7372.
    // Ontario: 53,891 x 5.05% = 2,721.4955; 19,182 x 9.15% = 1,755.153;
    //   gross 4,476.6485. Credits: 12,989 x 5.05% = 655.9445; 4,642.52 x
    //   5.05% = 234.44726. Ontario tax 3,586.25674. Surtax: below 5,818, 0.
    //   Tax reduction: 2 x 300 = 600 < 3,586.26, so 0.
    // Health premium on 73,073: min(600 + 1,073 x 25%, 750) = 750.
    // Total tax 8,222.7372 + 3,586.25674 + 750 = 12,558.99394.
    // After-tax cash 80,000 - 5,569.52 - 6,000 - 12,558.99394 = 55,871.48606.
    const P = projection(workerPlan({ employ: 80000, pen: 30000, pensionContribution: 6000 }), {
      startYear: 2026,
    });
    const row = P.rows[0]!;
    expect(row.yr).toBe(2026);
    expect(row.payrollPremiums).toBeCloseTo(5569.52, 9);
    expect(row.pensionContributions).toBeCloseTo(6000, 9);
    expect(row.pensionContributionEntries).toEqual([
      {
        personIndex: 0,
        memberContribution: 6000,
        dcppMemberContribution: 0,
        deduction: 6000,
        employerContribution: 0,
      },
    ]);
    expect(row.taxable).toBeCloseTo(73073, 6);
    expect(row.tax).toBeCloseTo(12558.99394, 6);
    expect(row.afterTax).toBeCloseTo(55871.48606, 6);
    expect(engaged(P)).not.toContain(UNRECORDED);
    for (const l of PENSION_CONTRIBUTION_LIMITATIONS) {
      expect(P.pensionContributionDisclosures).toContain(l);
    }

    // The same figures, line by line, from computeTax directly.
    const payroll = employeePayrollPremiums(80000, 45, getPayrollPremiumYear(2026, 0.021)!);
    const r = computeTax(
      {
        ordinary: 80000,
        eligDiv: 0,
        capGainsTaxable: 0,
        oasReceived: 0,
        age: 45,
        payroll,
        rppDeduction: 6000,
      },
      ON_OPTS,
      getTaxYear(2026),
    );
    expect(r.netIncome).toBeCloseTo(73073, 9);
    expect(r.tax).toBeCloseTo(12558.99394, 6);
    // Relief against issue #129's PAY-12 figure (14,337.99394):
    // 6,000 x (20.5% + 9.15%) = 1,779.
    expect(14337.99394 - r.tax).toBeCloseTo(1779, 6);
  });

  it("PEN-2: the same member with an explicit zero is issue #129's PAY-12 result", () => {
    // No deduction: taxable 79,073, tax 14,337.99394, after-tax cash
    // 60,092.48606 (docs/PAYROLL-PREMIUMS-129-EVIDENCE.md section 8).
    const P = projection(workerPlan({ employ: 80000, pen: 30000, pensionContribution: 0 }), {
      startYear: 2026,
    });
    const row = P.rows[0]!;
    expect(row.taxable).toBeCloseTo(79073, 6);
    expect(row.tax).toBeCloseTo(14337.99394, 6);
    expect(row.afterTax).toBeCloseTo(60092.48606, 6);
    expect("pensionContributions" in row).toBe(false);
    expect("pensionContributionEntries" in row).toBe(false);
    expect("pensionContributionDisclosures" in P).toBe(false);
    expect(engaged(P)).not.toContain(UNRECORDED);
  });

  it("PEN-3: defined-contribution member with their own and an employer contribution", () => {
    // Employment 60,000. DCPP: member contrib 3,000 (household cash),
    // employer 3,000 (not cash, not income: ITA s.6(1)(a)(i)).
    // Premiums: contributory 56,500; base 2,796.75; first 565.00; second 0;
    //   EI 60,000 x 1.63% = 978.00. Total 4,339.75.
    // Deductions: RPP 3,000; enhanced 565. Taxable 56,435.
    // Federal: 56,435 x 14% = 7,900.90. Credits 2,303.28 and
    //   (2,796.75 + 978 = 3,774.75) x 14% = 528.465. Federal 5,069.155.
    // Ontario: 2,721.4955 + 2,544 x 9.15% = 232.776, gross 2,954.2715.
    //   Credits 655.9445 + 3,774.75 x 5.05% = 190.624875. Ontario 2,107.702125.
    //   Surtax 0; tax reduction 600 - 2,107.70 < 0, so 0.
    // Health premium on 56,435: min(450 + 8,435 x 25%, 600) = 600.
    // Total tax 7,776.857125. After-tax cash 60,000 - 4,339.75 - 7,776.857125
    //   = 47,883.392875, of which 3,000 is committed to the DCPP
    //   (contribTotal), leaving 44,883.392875.
    // DCPP balance: 0 + 3,000 + 3,000 = 6,000 (no returns).
    const P = projection(
      workerPlan({
        employ: 60000,
        accounts: [account({ id: "dc", type: "DCPP", contrib: 3000, employerContrib: 3000 })],
      }),
      { startYear: 2026 },
    );
    const row = P.rows[0]!;
    expect(row.payrollPremiums).toBeCloseTo(4339.75, 9);
    expect(row.taxable).toBeCloseTo(56435, 6);
    expect(row.tax).toBeCloseTo(7776.857125, 6);
    expect(row.afterTax).toBeCloseTo(47883.392875, 6);
    expect(row.contribTotal).toBeCloseTo(3000, 9);
    expect(row.afterTax - row.contribTotal).toBeCloseTo(44883.392875, 6);
    expect(row.balances["dc"]).toBeCloseTo(6000, 9);
    expect(row.pensionContributions).toBe(0);
    expect(row.pensionContributionEntries).toEqual([
      {
        personIndex: 0,
        memberContribution: 0,
        dcppMemberContribution: 3000,
        deduction: 3000,
        employerContribution: 3000,
      },
    ]);
    // A DC member with no defined-benefit pension engages nothing new.
    expect(engaged(P)).not.toContain(UNRECORDED);
    expect(engaged(P)).not.toContain(REFUSED);
  });

  it("PEN-4: a member aged 66 whose net income crosses the age-amount thresholds", () => {
    // Employment 50,000 at age 66 (CPP still payable: no pension, no
    // election, CPP Act s.12(1)(c)). Contribution 4,000.
    // Premiums: base 46,500 x 4.95% = 2,301.75; first 465.00; EI 815.00.
    //   Total 3,581.75; credit base 3,116.75.
    // With 4,000: net income 50,000 - 4,000 - 465 = 45,535, below both
    //   46,432 (federal) and 47,210 (Ontario), so full age amounts.
    //   Federal: 6,374.90 - 2,303.28 - 9,208 x 14% (1,289.12) - 436.345
    //     = 2,346.155. Ontario: 2,299.5175 - 655.9445 - 6,342 x 5.05%
    //     (320.271) - 157.395875 = 1,165.906125. Health premium on 45,535:
    //     min(300 + 9,535 x 6%, 450) = 450. Total 3,962.061125.
    //   After-tax cash 50,000 - 3,581.75 - 4,000 - 3,962.061125 = 38,456.188875.
    // With an explicit zero: net income 49,535, above both thresholds.
    //   Federal age amount 9,208 - 15% x 3,103 = 8,742.55; Ontario
    //   6,342 - 15% x 2,325 = 5,993.25.
    //   Federal: 6,934.90 - 2,303.28 - 1,223.957 - 436.345 = 2,971.318.
    //   Ontario: 2,501.5175 - 655.9445 - 302.659125 - 157.395875 = 1,385.518.
    //   Health premium on 49,535: min(450 + 1,535 x 25%, 600) = 600.
    //   Total 4,956.836.
    // Difference 994.774875 = 4,000 x 19.05% (762) + 465.45 x 14% (65.163)
    //   + 348.75 x 5.05% (17.611875) + 150 of health premium.
    const withC = projection(
      workerPlan({ employ: 50000, age: 66, pen: 20000, pensionContribution: 4000 }),
      { startYear: 2026 },
    ).rows[0]!;
    const zero = projection(
      workerPlan({ employ: 50000, age: 66, pen: 20000, pensionContribution: 0 }),
      { startYear: 2026 },
    ).rows[0]!;
    expect(withC.taxable).toBeCloseTo(45535, 6);
    expect(withC.tax).toBeCloseTo(3962.061125, 6);
    expect(withC.afterTax).toBeCloseTo(38456.188875, 6);
    expect(zero.taxable).toBeCloseTo(49535, 6);
    expect(zero.tax).toBeCloseTo(4956.836, 6);
    expect(zero.tax - withC.tax).toBeCloseTo(994.774875, 6);
  });

  it("PEN-5: the OAS recovery tax is measured on income after the deduction", () => {
    // 100,000 of income including 9,000 of OAS. Without a deduction the
    // recovery is 15% x (100,000 - 95,323) = 701.55. A 5,000 pension
    // deduction brings net income to 95,000, below the threshold: 0.
    const inc: IncomeComponents = {
      ordinary: 100000,
      eligDiv: 0,
      capGainsTaxable: 0,
      oasReceived: 9000,
      age: 66,
    };
    const ty = getTaxYear(2026);
    expect(computeTax(inc, ON_OPTS, ty).oasClawback).toBeCloseTo(701.55, 9);
    const r = computeTax({ ...inc, rppDeduction: 5000 }, ON_OPTS, ty);
    expect(r.netIncome).toBe(95000);
    expect(r.oasClawback).toBe(0);
  });
});

describe("Issue #149: inputs, cash and premiums", () => {
  it("PEN-6: premiums are computed on gross pay, unchanged by the contribution", () => {
    const a = projection(workerPlan({ employ: 80000, pen: 1, pensionContribution: 0 }), {
      startYear: 2026,
    }).rows[0]!;
    const b = projection(workerPlan({ employ: 80000, pen: 1, pensionContribution: 9000 }), {
      startYear: 2026,
    }).rows[0]!;
    expect(b.payrollPremiumEntries).toEqual(a.payrollPremiumEntries);
    expect(b.payrollPremiums).toBe(a.payrollPremiums);
  });

  it("PEN-7: the contribution is paid only in working years and indexed as pay is", () => {
    // Age 45, retiring at 47, inflation from the fixture. 2026 and 2027 are
    // working years; 2028 is not.
    const plan = workerPlan({ employ: 50000, pen: 20000, pensionContribution: 2500 });
    plan.people[0]!.retAge = 47;
    plan.endAge = 47;
    const P = projection(plan, { startYear: 2026 });
    const infl = plan.inflation;
    expect(P.rows[0]!.pensionContributions).toBeCloseTo(2500, 9);
    expect(P.rows[1]!.pensionContributions).toBeCloseTo(2500 * (1 + infl), 9);
    expect(P.rows[1]!.employ).toBeCloseTo(50000 * (1 + infl), 9);
    expect("pensionContributions" in P.rows[2]!).toBe(false);
  });

  it("PEN-8: a contribution larger than pay is limited to pay, disclosed, and withholds advice", () => {
    const P = projection(workerPlan({ employ: 3000, pen: 1000, pensionContribution: 5000 }), {
      startYear: 2026,
    });
    expect(P.rows[0]!.pensionContributions).toBe(3000);
    expect(P.pensionContributionDisclosures!.some((d) => d.includes("limited to"))).toBe(true);
    // An amount the recorded pay cannot support is not a basis for advice.
    expect(engaged(P)).toContain(NOT_SUPPORTED);
    expect(adviceGateFromStatuses(P.componentStatuses).adviceBlockers).toContain(NOT_SUPPORTED);
    // A contribution within pay engages nothing.
    const within = projection(workerPlan({ employ: 3000, pen: 1000, pensionContribution: 2000 }), {
      startYear: 2026,
    });
    expect(engaged(within)).not.toContain(NOT_SUPPORTED);
  });

  it("PEN-9: the employer contribution needs employment income and stops after its end age", () => {
    const plan = workerPlan({
      employ: 60000,
      accounts: [
        account({ id: "dc", type: "DCPP", employerContrib: 1000, employerContribEnd: 45 }),
      ],
    });
    plan.people[0]!.retAge = 48;
    plan.endAge = 47;
    const P = projection(plan, { startYear: 2026 });
    // Paid at 45 only (end age 45). No member amount, so the deduction is 0.
    expect(P.rows[0]!.pensionContributionEntries).toEqual([
      expect.objectContaining({ employerContribution: 1000, deduction: 0 }),
    ]);
    expect("pensionContributionEntries" in P.rows[1]!).toBe(false);
    // Employer money never reaches tax or household cash.
    const none = projection(
      { ...plan, accounts: [account({ id: "dc", type: "DCPP" })] },
      { startYear: 2026 },
    );
    expect(P.rows[0]!.tax).toBe(none.rows[0]!.tax);
    expect(P.rows[0]!.afterTax).toBe(none.rows[0]!.afterTax);
    expect(P.rows[0]!.contribTotal).toBe(none.rows[0]!.contribTotal);
    // With no employment income before retirement age nothing is added to the
    // account, and the entry cannot be placed: refused with the named reason.
    const idle = projection(
      {
        ...plan,
        people: [{ ...plan.people[0]!, employ: 0 }],
        accounts: [account({ id: "dc", type: "DCPP", bal: 5000, employerContrib: 1000 })],
      },
      { startYear: 2026 },
    );
    for (const k of [0, 1, 2]) {
      expect("pensionContributionEntries" in idle.rows[k]!).toBe(false);
      expect(idle.rows[k]!.balances["dc"]).toBe(5000);
    }
    expect(engaged(idle)).toContain(NOT_SUPPORTED);
    expect(idle.pensionContributionDisclosures?.join(" ")).toMatch(
      /dc: an employer contribution to this defined-contribution pension is entered for a year before the member's retirement age in which no employment income is recorded/,
    );
  });

  it("PEN-17: after the member dies, neither the employer's money nor the deduction follows the account to the survivor", () => {
    // B is the member and dies in the second year; A is still working. At
    // the death the account's owner becomes A (spousal rollover), but A is
    // not a member of B's plan.
    const one = workerPlan({ employ: 70000 });
    const a = { ...one.people[0]!, retAge: 65 };
    const b = { ...a, id: "B" as const, firstName: "B", deathAge: a.curAge + 1 };
    const plan: PlanInputs = {
      ...one,
      planType: "married",
      endAge: a.curAge + 2,
      inflation: 0,
      people: [a, b],
      accounts: [
        account({
          id: "dc",
          type: "DCPP",
          owner: "B",
          contrib: 3000,
          contribEnd: 65,
          employerContrib: 3000,
          employerContribEnd: 65,
        }),
      ],
    };
    const P = projection(plan, { startYear: 2026 });
    // While B is alive and working: B's own 3,000 deducted, the employer's 3,000 added.
    expect(P.rows[0]!.pensionContributionEntries).toEqual([
      {
        personIndex: 1,
        memberContribution: 0,
        dcppMemberContribution: 3000,
        deduction: 3000,
        employerContribution: 3000,
      },
    ]);
    // From the year of death on: no employer contribution and no deduction
    // for anyone, although the survivor has employment income.
    for (const k of [1, 2]) {
      expect("pensionContributionEntries" in P.rows[k]!).toBe(false);
    }
    // The survivor's tax is exactly what it is with no pension amounts on the account.
    const bare = projection(
      {
        ...plan,
        accounts: [account({ id: "dc", type: "DCPP", owner: "B", contrib: 3000, contribEnd: 65 })],
      },
      { startYear: 2026 },
    );
    expect(P.rows[2]!.tax).toBe(bare.rows[2]!.tax);
    const noDc = projection({ ...plan, accounts: [] }, { startYear: 2026 });
    expect(P.rows[2]!.tax).toBe(noDc.rows[2]!.tax);
    expect(P.pensionContributionDisclosures?.join(" ")).toMatch(/has died/);
    // The member's own contribution stops at the death too: nothing is taken
    // from household cash for the account, and nothing is added to it, even
    // though the entered end age (65) has not been reached and the account
    // now belongs to the survivor.
    expect(P.rows[0]!.contribBy["dc"]).toBe(3000);
    for (const k of [1, 2]) {
      expect(P.rows[k]!.contribBy["dc"]).toBeUndefined();
      expect(P.rows[k]!.contribTotal).toBe(noDc.rows[k]!.contribTotal);
    }
    // With no return on the account, its balance after the death is what it
    // was at the death: the 6,000 of the first year and nothing more.
    const flat = projection(
      { ...plan, accounts: plan.accounts.map((x) => ({ ...x, eq: 0 })), retInt: 0, retEq: 0 } as PlanInputs,
      { startYear: 2026 },
    );
    expect(flat.rows[2]!.balances["dc"]).toBe(flat.rows[1]!.balances["dc"]);
    // A death is an established end of contributions, not an unsupported case.
    expect(P.componentStatuses.find((c) => c.component === NOT_SUPPORTED)?.engaged ?? false).toBe(false);
  });

  it("PEN-18: a member's DCPP contribution stops when the member's employment income stops", () => {
    // The member works in the first year only; the contribution has no end age.
    const plan = workerPlan({
      employ: 70000,
      accounts: [account({ id: "dc", type: "DCPP", contrib: 3000 })],
    });
    plan.endAge = 47;
    plan.inflation = 0;
    plan.people[0]!.pen = { amt: 0, age: 70 };
    const P = projection(plan, { startYear: 2026 });
    expect(P.rows[0]!.pensionContributionEntries).toEqual([
      expect.objectContaining({ dcppMemberContribution: 3000, deduction: 3000 }),
    ]);
    expect(P.rows[0]!.contribBy["dc"]).toBe(3000);
    // The same plan with the contribution entered to end at the last year of
    // pay (age 45).
    const ended = projection(
      { ...plan, accounts: [account({ id: "dc", type: "DCPP", contrib: 3000, contribEnd: 45 })] },
      { startYear: 2026 },
    );
    // Retired: no contribution is made. Nothing leaves household cash for the
    // account, nothing is deducted, and every later year is exactly the year
    // of the plan whose contribution ends with pay.
    for (const k of [1, 2]) {
      expect("pensionContributionEntries" in P.rows[k]!).toBe(false);
      expect(P.rows[k]!.contribBy["dc"]).toBeUndefined();
      expect(P.rows[k]!.contribTotal).toBe(0);
      expect(P.rows[k]!.taxable).toBe(ended.rows[k]!.taxable);
      expect(P.rows[k]!.tax).toBe(ended.rows[k]!.tax);
      expect(P.rows[k]!.balances["dc"]).toBe(ended.rows[k]!.balances["dc"]);
    }
    // A blank end age means "until retirement": nothing to disclose and no
    // component engaged.
    expect(P.pensionContributionDisclosures?.join(" ") ?? "").not.toMatch(/beyond the member's last year/);
    expect(P.componentStatuses.find((c) => c.component === NOT_SUPPORTED)?.engaged ?? false).toBe(false);
  });

  it("PEN-19: an end age entered beyond the member's last year of pay is disclosed and not applied", () => {
    const plan = workerPlan({
      employ: 70000,
      accounts: [account({ id: "dc", type: "DCPP", contrib: 3000, contribEnd: 60 })],
    });
    plan.endAge = 47;
    plan.inflation = 0;
    const P = projection(plan, { startYear: 2026 });
    expect(P.rows[0]!.contribBy["dc"]).toBe(3000);
    expect(P.rows[1]!.contribBy["dc"]).toBeUndefined();
    expect(P.rows[2]!.contribBy["dc"]).toBeUndefined();
    expect(P.pensionContributionDisclosures?.join(" ")).toMatch(
      /entered to age 60, beyond the member's last year of employment income/,
    );
    expect(P.componentStatuses.find((c) => c.component === NOT_SUPPORTED)?.engaged ?? false).toBe(false);
  });

  it("PEN-20: a DCPP contribution with no employment income before retirement is refused with a named reason", () => {
    // Still ten years from retirement, no pay recorded, a contribution entered.
    const plan = workerPlan({
      employ: 0,
      accounts: [account({ id: "dc", type: "DCPP", bal: 10000, contrib: 3000 })],
    });
    plan.people[0]!.retAge = 55;
    plan.endAge = 46;
    plan.inflation = 0;
    const P = projection(plan, { startYear: 2026 });
    // Not applied: no cash taken, nothing deducted.
    expect(P.rows[0]!.contribBy["dc"]).toBeUndefined();
    expect("pensionContributionEntries" in P.rows[0]!).toBe(false);
    const none = projection(
      { ...plan, accounts: [account({ id: "dc", type: "DCPP", bal: 10000 })] },
      { startYear: 2026 },
    );
    expect(P.rows[0]!.contribTotal).toBe(none.rows[0]!.contribTotal);
    expect(P.rows[0]!.balances["dc"]).toBe(none.rows[0]!.balances["dc"]);
    // The engine cannot establish the treatment, so the component is engaged
    // and advice is withheld with the named reason.
    expect(P.componentStatuses.find((c) => c.component === NOT_SUPPORTED)).toMatchObject({
      status: "UNSUPPORTED",
      engaged: true,
    });
    expect(P.rows[0]!.validity).not.toBe("OK");
    expect(P.validityReasons.map((r) => r.code)).toContain(
      "PENSION_CONTRIBUTION_NOT_SUPPORTED_BY_PAY",
    );
    const gate = adviceGateFromStatuses(P.componentStatuses);
    expect(gate.adviceWithheld).toBe(true);
    expect(gate.adviceBlockers).toContain(NOT_SUPPORTED);
    // The same account with pay recorded engages nothing.
    const paid = projection(
      { ...plan, people: [{ ...plan.people[0]!, employ: 70000 }] },
      { startYear: 2026 },
    );
    expect(paid.rows[0]!.contribBy["dc"]).toBe(3000);
    expect(paid.componentStatuses.find((c) => c.component === NOT_SUPPORTED)?.engaged ?? false).toBe(false);
  });

  it("PEN-21: an account past its conversion age takes no contribution, and with pay continuing the conflict withholds advice", () => {
    // Conversion entered at 47, retirement at 50: the projection treats the
    // account as a LIF from 47, while pay continues to 49.
    const plan = workerPlan({
      employ: 70000,
      accounts: [
        account({ id: "dc", type: "DCPP", bal: 50000, conv: 47, contrib: 3000, employerContrib: 2000 }),
      ],
    });
    plan.people[0]!.retAge = 50;
    plan.endAge = 49;
    plan.inflation = 0;
    const P = projection(plan, { startYear: 2026 });
    // Ages 45 and 46: accumulation. Both contributions are made.
    for (const k of [0, 1]) {
      expect(P.rows[k]!.contribBy["dc"]).toBe(3000);
      expect(P.rows[k]!.pensionContributionEntries).toEqual([
        expect.objectContaining({
          dcppMemberContribution: 3000,
          employerContribution: 2000,
          deduction: 3000,
        }),
      ]);
    }
    // The same plan with both contributions entered to end at 46.
    const ended = projection(
      {
        ...plan,
        accounts: [
          account({
            id: "dc",
            type: "DCPP",
            bal: 50000,
            conv: 47,
            contrib: 3000,
            contribEnd: 46,
            employerContrib: 2000,
            employerContribEnd: 46,
          }),
        ],
      },
      { startYear: 2026 },
    );
    // Ages 47 to 49: the account is in its payout stage. Nothing leaves
    // household cash for it, the employer adds nothing, nothing is deducted,
    // and every figure is that of the plan whose contributions end at 46.
    for (const k of [2, 3, 4]) {
      expect(P.rows[k]!.employ).toBeGreaterThan(0);
      expect(P.rows[k]!.contribBy["dc"]).toBeUndefined();
      expect("pensionContributionEntries" in P.rows[k]!).toBe(false);
      expect(P.rows[k]!.contribTotal).toBe(ended.rows[k]!.contribTotal);
      expect(P.rows[k]!.taxable).toBe(ended.rows[k]!.taxable);
      expect(P.rows[k]!.tax).toBe(ended.rows[k]!.tax);
      expect(P.rows[k]!.balances["dc"]).toBe(ended.rows[k]!.balances["dc"]);
    }
    // Disclosed once for each kind of contribution; an established end, so
    // neither refusal component is engaged.
    const text = P.pensionContributionDisclosures?.join(" ") ?? "";
    expect(text).toMatch(
      /dc: this account is no longer a defined-contribution pension in its accumulation stage, so the contribution entered for it is not made/,
    );
    expect(text).toMatch(
      /dc: this account is no longer a defined-contribution pension in its accumulation stage, so the employer contribution entered for it is not added/,
    );
    // Pay continues and the contributions are entered past the conversion
    // age: the two cannot both be right, so the named component is engaged in
    // those years and advice is withheld. Nothing else is refused.
    expect(engaged(P)).toContain(AFTER_CONVERSION);
    expect(engaged(P)).not.toContain(NOT_SUPPORTED);
    expect(engaged(P)).not.toContain(REFUSED);
    for (const k of [0, 1]) expect(P.rows[k]!.validity).toBe(ended.rows[k]!.validity);
    for (const k of [2, 3, 4]) expect(P.rows[k]!.validity).not.toBe("OK");
    const gate = adviceGateFromStatuses(P.componentStatuses);
    expect(gate.adviceWithheld).toBe(true);
    expect(gate.adviceBlockers).toContain(AFTER_CONVERSION);
    expect(P.validityReasons.map((r) => r.code)).toContain(
      "PENSION_CONTRIBUTION_AFTER_ACCOUNT_CONVERSION",
    );
    // Contributions entered to end before the conversion age are consistent
    // with it: nothing is disclosed and nothing is engaged.
    expect(ended.pensionContributionDisclosures?.join(" ") ?? "").not.toMatch(/accumulation stage/);
    expect(engaged(ended)).not.toContain(AFTER_CONVERSION);
  });

  it("PEN-22: a DCPP unlocked into a LIF takes no contribution, under the conversion reason and not the account-type refusal", () => {
    // Conversion at 56 with a 50% unlock (Ontario: from 55); pay continues to 58.
    const plan = workerPlan({
      employ: 70000,
      age: 55,
      accounts: [
        account({
          id: "dc",
          type: "DCPP",
          bal: 100000,
          conv: 56,
          unlock: 50,
          contrib: 3000,
          employerContrib: 2000,
        }),
      ],
    });
    plan.people[0]!.retAge = 59;
    plan.endAge = 57;
    plan.inflation = 0;
    const P = projection(plan, { startYear: 2026 });
    expect(P.rows[0]!.contribBy["dc"]).toBe(3000);
    expect(P.rows[0]!.pensionContributionEntries).toEqual([
      expect.objectContaining({ employerContribution: 2000, deduction: 3000 }),
    ]);
    // From 56 the account has been unlocked and is a LIF.
    for (const k of [1, 2]) {
      expect(P.rows[k]!.employ).toBeGreaterThan(0);
      expect(P.rows[k]!.contribBy["dc"]).toBeUndefined();
      expect("pensionContributionEntries" in P.rows[k]!).toBe(false);
    }
    const text = P.pensionContributionDisclosures?.join(" ") ?? "";
    expect(text).toMatch(/so the contribution entered for it is not made/);
    expect(text).toMatch(/so the employer contribution entered for it is not added/);
    expect(text).not.toMatch(/an employer contribution is entered on a LIF account/);
    // Not refused as an unsupported account type, and not a missing-pay case:
    // it is the conversion conflict, under its own reason.
    expect(engaged(P)).not.toContain(REFUSED);
    expect(engaged(P)).not.toContain(NOT_SUPPORTED);
    expect(engaged(P)).toContain(AFTER_CONVERSION);
  });

  it("PEN-23: a contribution entered on the person with no pay before retirement age is refused; after it, nothing is said", () => {
    const plan = workerPlan({ employ: 0, pen: 20000, pensionContribution: 4000 });
    plan.people[0]!.retAge = 47;
    plan.endAge = 48;
    plan.inflation = 0;
    const P = projection(plan, { startYear: 2026 });
    for (const k of [0, 1, 2, 3]) {
      expect("pensionContributionEntries" in P.rows[k]!).toBe(false);
      expect(P.rows[k]!.pensionContributions ?? 0).toBe(0);
    }
    // Ages 45 and 46 are before retirement with no pay recorded: refused.
    expect(P.rows[0]!.validity).not.toBe("OK");
    expect(P.rows[1]!.validity).not.toBe("OK");
    expect(engaged(P)).toContain(NOT_SUPPORTED);
    expect(P.pensionContributionDisclosures?.join(" ")).toMatch(
      /a pension contribution is entered for a year before this member's retirement age in which no employment income is recorded/,
    );
    // The same person already retired when the plan starts: established, silent.
    const retired = projection(
      { ...plan, people: [{ ...plan.people[0]!, retAge: 45 }] },
      { startYear: 2026 },
    );
    expect(engaged(retired)).not.toContain(NOT_SUPPORTED);
    expect(retired.pensionContributionDisclosures ?? []).toEqual([]);
  });

  it("PEN-24: the member's two contribution inputs together never exceed pay, and are not counted twice", () => {
    // Pay 6,000; 4,000 entered on the person and 5,000 on the DCPP account.
    const plan = workerPlan({
      employ: 6000,
      pen: 1000,
      pensionContribution: 4000,
      accounts: [account({ id: "dc", type: "DCPP", contrib: 5000 })],
    });
    plan.inflation = 0;
    const P = projection(plan, { startYear: 2026 });
    // The contribution on the person comes first; the account takes what pay is left.
    expect(P.rows[0]!.pensionContributionEntries).toEqual([
      expect.objectContaining({
        memberContribution: 4000,
        dcppMemberContribution: 2000,
        deduction: 6000,
      }),
    ]);
    expect(P.rows[0]!.contribBy["dc"]).toBe(2000);
    expect(P.rows[0]!.balances["dc"]).toBe(2000);
    const text = P.pensionContributionDisclosures?.join(" ") ?? "";
    expect(text).toMatch(/dc: the member's pension contributions entered are larger than the employment income/);
    expect(text).toMatch(/treated as two separate contributions and added together/);
    expect(engaged(P)).toContain(NOT_SUPPORTED);
    // A DCPP contribution alone above pay is limited the same way.
    const alone = projection(
      workerPlan({ employ: 3000, accounts: [account({ id: "dc", type: "DCPP", contrib: 5000 })] }),
      { startYear: 2026 },
    );
    expect(alone.rows[0]!.contribBy["dc"]).toBe(3000);
    expect(alone.rows[0]!.pensionContributionEntries).toEqual([
      expect.objectContaining({ dcppMemberContribution: 3000, deduction: 3000 }),
    ]);
    expect(engaged(alone)).toContain(NOT_SUPPORTED);
    // Both inputs within pay: added, disclosed as two inputs, nothing engaged.
    const within = projection(
      workerPlan({
        employ: 60000,
        pen: 1000,
        pensionContribution: 4000,
        accounts: [account({ id: "dc", type: "DCPP", contrib: 5000 })],
      }),
      { startYear: 2026 },
    );
    expect(within.rows[0]!.pensionContributionEntries).toEqual([
      expect.objectContaining({ memberContribution: 4000, dcppMemberContribution: 5000, deduction: 9000 }),
    ]);
    expect(engaged(within)).not.toContain(NOT_SUPPORTED);
    expect(within.pensionContributionDisclosures?.join(" ")).toMatch(/enter it once/);
  });

  it("PEN-25: a retire-later comparison cannot turn on contributions stopped at an entered conversion age", () => {
    // Retirement at 47. In one plan the conversion age is entered as 47; in
    // the other it is left blank, which also means 47.
    const typed = workerPlan({
      employ: 70000,
      accounts: [
        account({ id: "dc", type: "DCPP", bal: 50000, conv: 47, contrib: 3000, employerContrib: 2000 }),
      ],
    });
    typed.people[0]!.retAge = 47;
    typed.endAge = 49;
    typed.inflation = 0;
    const blank = {
      ...typed,
      accounts: [account({ id: "dc", type: "DCPP", bal: 50000, contrib: 3000, employerContrib: 2000 })],
    };
    // As entered, the two plans are the same plan and engage nothing.
    const typedBase = projection(typed, { startYear: 2026 });
    const blankBase = projection(blank, { startYear: 2026 });
    expect(engaged(typedBase)).not.toContain(AFTER_CONVERSION);
    for (const k of [0, 1, 2]) {
      expect(typedBase.rows[k]!.contribBy["dc"]).toBe(blankBase.rows[k]!.contribBy["dc"]);
      expect(typedBase.rows[k]!.balances["dc"]).toBe(blankBase.rows[k]!.balances["dc"]);
    }
    // Retire two years later. With the blank conversion age the account
    // converts at the new retirement age and contributions continue to 48.
    const blankLater = projection(blank, { startYear: 2026, retAdj: 2 });
    expect(blankLater.rows[2]!.contribBy["dc"]).toBe(3000);
    expect(blankLater.rows[3]!.contribBy["dc"]).toBe(3000);
    expect(engaged(blankLater)).not.toContain(AFTER_CONVERSION);
    // With the entered age the account converts at 47 while pay continues:
    // contributions stop, so the two alternatives differ only by how the age
    // was entered. The component is engaged and the comparison is withheld.
    const typedLater = projection(typed, { startYear: 2026, retAdj: 2 });
    expect(typedLater.rows[2]!.contribBy["dc"]).toBeUndefined();
    expect(typedLater.rows[3]!.contribBy["dc"]).toBeUndefined();
    expect(engaged(typedLater)).toContain(AFTER_CONVERSION);
    const basis = classifyBasis({
      baseline: adviceGateFromStatuses(typedBase.componentStatuses).adviceBlockers as ComponentId[],
      alternative: adviceGateFromStatuses(typedLater.componentStatuses).adviceBlockers as ComponentId[],
    });
    expect(basis.basis).toBe("withheld");
    expect(
      basis.blockers.find((b) => b.component === AFTER_CONVERSION)?.canReverseComparison,
    ).toBe(true);
  });

  it("PEN-26: an employer contribution alone stops at the member's death and at retirement, each with its disclosure", () => {
    // Death: a couple, the member dies at 46, employer contribution with no end age.
    const base = regressionFixturePlan();
    const member = workerPlan({
      employ: 70000,
      accounts: [account({ id: "dc", type: "DCPP", bal: 10000, employerContrib: 2000 })],
    });
    member.people[0]!.retAge = 55;
    const spouse = {
      ...base.people[0]!,
      id: "B" as const,
      curAge: 45,
      retAge: 45,
      employ: 0,
      deathAge: 0,
      cpp: { amt: 0, age: 70 },
      oas: { amt: 0, age: 70 },
      pen: { amt: 0, age: 70 },
      bridge: { amt: 0, end: 65 },
      tfsaRoom: null,
      rrspRoom: null,
    };
    const couple: PlanInputs = {
      ...member,
      planType: "married",
      endAge: 48,
      inflation: 0,
      people: [{ ...member.people[0]!, deathAge: 46 }, spouse],
    };
    const P = projection(couple, { startYear: 2026 });
    expect(P.rows[0]!.pensionContributionEntries).toEqual([
      expect.objectContaining({ employerContribution: 2000 }),
    ]);
    const afterDeath = P.rows.filter((r) => !("pensionContributionEntries" in r));
    expect(afterDeath.length).toBeGreaterThan(0);
    expect(P.pensionContributionDisclosures?.join(" ")).toMatch(
      /dc: the member of this defined-contribution pension has died\. The employer contribution entered for it stops at the death/,
    );
    expect(engaged(P)).not.toContain(NOT_SUPPORTED);
    // Retirement: an end age entered beyond the last year of pay is disclosed.
    const late = workerPlan({
      employ: 70000,
      accounts: [account({ id: "dc", type: "DCPP", employerContrib: 2000, employerContribEnd: 60 })],
    });
    late.endAge = 47;
    late.inflation = 0;
    const Q = projection(late, { startYear: 2026 });
    expect(Q.rows[0]!.pensionContributionEntries).toEqual([
      expect.objectContaining({ employerContribution: 2000 }),
    ]);
    expect("pensionContributionEntries" in Q.rows[1]!).toBe(false);
    expect(Q.pensionContributionDisclosures?.join(" ")).toMatch(
      /the employer contribution to this defined-contribution pension is entered to age 60, beyond the member's last year of employment income/,
    );
    expect(engaged(Q)).not.toContain(NOT_SUPPORTED);
  });

  it("PEN-10: an employer contribution on any account but a DCPP is refused with a named reason", () => {
    const P = projection(
      workerPlan({
        employ: 60000,
        accounts: [account({ id: "grp", type: "RRSP", employerContrib: 2000 })],
      }),
      { startYear: 2026 },
    );
    expect(P.rows[0]!.balances["grp"]).toBe(0);
    expect(engaged(P)).toContain(REFUSED);
    const gate = adviceGateFromStatuses(P.componentStatuses);
    expect(gate.adviceWithheld).toBe(true);
    expect(gate.adviceReasons.map((r) => r.code)).toContain(
      "EMPLOYER_CONTRIBUTION_ACCOUNT_NOT_SUPPORTED",
    );
  });

  it("PEN-11: the new person field survives the draft round trip and is absent when not set", () => {
    const withField = workerPlan({ employ: 1, pensionContribution: null });
    expect(normalizeDraft(draftFromInputs(withField)).people[0]!.pensionContribution).toBeNull();
    const withZero = workerPlan({ employ: 1, pensionContribution: 0 });
    expect(normalizeDraft(draftFromInputs(withZero)).people[0]!.pensionContribution).toBe(0);
    const without = workerPlan({ employ: 1 });
    expect("pensionContribution" in normalizeDraft(draftFromInputs(without)).people[0]!).toBe(
      false,
    );
  });

  it("PEN-12: the summary surfaces the row figure and the limitations", () => {
    const plan = workerPlan({ employ: 80000, pen: 30000, pensionContribution: 6000 });
    const s = summarize(runPlan(plan, { startYear: 2026 }));
    expect(s.years[0]!.pensionContributions).toBe(6000);
    expect(s.years[0]!.afterTax).toBe(55871);
    for (const l of PENSION_CONTRIBUTION_LIMITATIONS) expect(s.methodDisclosures).toContain(l);
  });
});

describe("Issue #149: plans that do not say", () => {
  it("PEN-13: a working member with no recorded contribution engages the component and withholds advice", () => {
    for (const pensionContribution of [undefined, null] as const) {
      const plan = workerPlan({ employ: 80000, pen: 30000, pensionContribution });
      const P = runPlan(plan, { startYear: 2026 });
      expect(engaged(P)).toContain(UNRECORDED);
      const gate = adviceGateFromStatuses(P.componentStatuses);
      expect(gate.adviceWithheld).toBe(true);
      expect(gate.adviceBlockers).toContain(UNRECORDED);
      expect(P.validityReasons.map((r) => r.code)).toContain("PENSION_CONTRIBUTION_NOT_RECORDED");
      const ids = buildRecommendations(
        plan,
        P,
        compareStrategies(plan, P.chosenStrategy),
        goalProgress(plan, P),
      ).map((r) => r.id);
      expect(ids).toContain("recommendations-withheld");
      // Nothing is deducted: the result is the no-contribution result.
      expect(P.rows[0]!.tax).toBeCloseTo(14337.99394, 6);
      expect(P.pensionContributionDisclosures!.join(" ")).toContain(
        "does not record what this member pays",
      );
    }
  });

  it("PEN-14: an explicit zero engages nothing and keeps advice", () => {
    const plan = workerPlan({ employ: 80000, pen: 30000, pensionContribution: 0 });
    const P = runPlan(plan, { startYear: 2026 });
    expect(engaged(P)).toEqual(["payroll.employeePremiumsOntario"]);
    expect(adviceGateFromStatuses(P.componentStatuses).adviceWithheld).toBe(false);
    const ids = buildRecommendations(
      plan,
      P,
      compareStrategies(plan, P.chosenStrategy),
      goalProgress(plan, P),
    ).map((r) => r.id);
    expect(ids).not.toContain("recommendations-withheld");
  });

  it("PEN-15: no workplace pension, or no employment income, engages nothing", () => {
    const noPen = projection(workerPlan({ employ: 80000 }), { startYear: 2026 });
    expect(engaged(noPen)).not.toContain(UNRECORDED);
    const retired = projection(workerPlan({ employ: 0, pen: 30000 }), { startYear: 2026 });
    expect(engaged(retired)).not.toContain(UNRECORDED);
  });
});

describe("Issue #149: plans without the new inputs", () => {
  it.each([
    ["regression", regressionFixturePlan],
    ["couple", coupleGoldenFixturePlan],
    ["accumulation", accumulationGoldenFixturePlan],
    ["lockedIn", lockedInGoldenFixturePlan],
    ["survivor", survivorGoldenFixturePlan],
  ] as const)(
    "PEN-16: the %s fixture carries no pension keys and engages nothing new",
    (_n, make) => {
      // Bit-identity of every row against main was checked outside the suite
      // (docs/PENSION-CONTRIBUTIONS-149-EVIDENCE.md, section 8); this guards
      // that the new paths stay dormant for these plans.
      const P = projection(make(), { startYear: 2026 });
      expect(P.rows.some((r) => "pensionContributions" in r)).toBe(false);
      expect(P.rows.some((r) => "pensionContributionEntries" in r)).toBe(false);
      expect("pensionContributionDisclosures" in P).toBe(false);
      expect(engaged(P)).not.toContain(UNRECORDED);
      expect(engaged(P)).not.toContain(REFUSED);
    },
  );
});
