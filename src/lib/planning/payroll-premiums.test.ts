/**
 * Issue #129: employee CPP, CPP2 and EI premiums and their tax relief.
 *
 * Every expected value below is derived by hand from the quoted primary
 * sources in docs/PAYROLL-PREMIUMS-129-EVIDENCE.md, NOT from the engine's own
 * constants. The 2026 parameters used in the arithmetic:
 *   YMPE 74,600 and YAMPE 85,000 (CRA rate pages, read 2026-12-07);
 *   Year's Basic Exemption 3,500 (CPP Act s.20(2));
 *   base 4.95%, first additional 1.0%, second additional 4.0% (CPP Act
 *   Schedules 1 and 2); EI 1.63% on at most 68,900 (CRA EI page).
 */
import { describe, expect, it, vi } from "vitest";

import { adviceGateFromStatuses } from "./advice-gate";
import { buildRecommendations, compareStrategies, goalProgress } from "./analysis";
import { runPlan } from "./engine";
import { regressionFixturePlan } from "./fixtures";
import { projection } from "./projection";
import { summarize } from "./summary";
import { computeTax, employeePayrollPremiums, payrollPremiumTotal } from "./tax";
import { getPayrollPremiumYear, getTaxYear } from "./taxYears";
import type { IncomeComponents, PlanInputs, TaxSettings } from "./types";
import { PAYROLL_PREMIUM_LIMITATIONS } from "./types";

/*
 * Some tests here reach the engine through helpers (compareStrategies and the
 * recommendation builder) that start the projection in today's calendar year.
 * The figures asserted are for 2026, so the date is fixed for the whole file.
 * Without this, they would start to fail on 1 January 2027 (issue #156).
 */
vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(new Date(2026, 11, 8));

const PY2026 = getPayrollPremiumYear(2026, 0.021)!;
const PY2027 = getPayrollPremiumYear(2027, 0.021)!;

const ON_OPTS: TaxSettings = {
  provinceKey: "ON",
  fedBPA: 16452,
  provBPA: 12989,
  oasThresh: 95323,
  lifRate: 6,
} as TaxSettings;

function employedPlan(
  employ: number | number[],
  provinceKey: PlanInputs["tax"]["provinceKey"] = "ON",
): PlanInputs {
  const base = regressionFixturePlan();
  const incomes = Array.isArray(employ) ? employ : [employ];
  const person = (id: "A" | "B", income: number) => ({
    ...base.people[0]!,
    id,
    curAge: 60,
    retAge: 61,
    employ: income,
    deathAge: 0,
    cpp: { amt: 0, age: 65 },
    oas: { amt: 0, age: 65 },
    pen: { amt: 0, age: 65 },
    bridge: { amt: 0, end: 65 },
    tfsaRoom: null,
    rrspRoom: null,
  });
  return {
    ...base,
    planType: incomes.length === 2 ? "married" : "single",
    // One projection year (2026): a published tax table, so no derived-year
    // component engages and the only engaged components are the premiums.
    endAge: 60,
    spendNeed: 20000,
    currentSpend: 20000,
    strategy: "nonreg_reg_tfsa",
    tax: { ...base.tax, provinceKey },
    people: incomes.map((inc, i) => person(i === 0 ? "A" : "B", inc)),
    accounts: [],
    expenses: [],
    otherIncome: [],
    lumpSums: [],
    hardAssets: [],
    liabilities: [],
  };
}

describe("Issue #129: rules data", () => {
  it("PAY-1: 2026 and 2027 parameters are the published ones", () => {
    expect(PY2026).toEqual({
      year: 2026,
      ympe: 74600,
      yampe: 85000,
      basicExemption: 3500,
      baseRate: 0.0495,
      firstAdditionalRate: 0.01,
      secondAdditionalRate: 0.04,
      eiMaxInsurableEarnings: 68900,
      eiRate: 0.0163,
    });
    expect(PY2027).toEqual({
      year: 2027,
      ympe: 76700,
      yampe: 87400,
      basicExemption: 3500,
      baseRate: 0.0475,
      firstAdditionalRate: 0.01,
      secondAdditionalRate: 0.04,
      eiMaxInsurableEarnings: 70800,
      eiRate: 0.0164,
    });
  });

  it("PAY-2: a year beyond the published data is derived and marked", () => {
    // Rate 0: YMPE stays 76,700; YAMPE = floor100(1.14 x 76,700 = 87,438) = 87,400.
    expect(getPayrollPremiumYear(2028, 0)).toEqual({
      ...PY2027,
      year: 2028,
      derivedFrom: 2027,
    });
    // Rate 10%: YMPE = floor100(76,700 x 1.1 = 84,370) = 84,300;
    // YAMPE = floor100(1.14 x 84,300 = 96,102) = 96,100;
    // EI maximum = floor100(70,800 x 1.1 = 77,880) = 77,800.
    const y = getPayrollPremiumYear(2028, 0.1)!;
    expect([y.ympe, y.yampe, y.eiMaxInsurableEarnings, y.derivedFrom]).toEqual([
      84300, 96100, 77800, 2027,
    ]);
    // The projection already discloses every year past the published table.
    expect(getTaxYear(2028, 0).derivedFrom).toBe(2026);
    // Never back-cast before the rules data.
    expect(getPayrollPremiumYear(2024, 0)).toBeNull();
  });
});

describe("Issue #129: hand-derived premium fixtures (2026, age 40)", () => {
  const prem = (earnings: number, age = 40, py = PY2026) =>
    employeePayrollPremiums(earnings, age, py);

  it("PAY-3: earnings below the basic exemption", () => {
    // CPP: 3,000 - 3,500 < 0 -> 0. EI: 3,000 x 1.63% = 48.90.
    expect(prem(3000)).toEqual({
      cppBase: 0,
      cppFirstAdditional: 0,
      cppSecondAdditional: 0,
      ei: 48.9,
    });
  });

  it("PAY-4: earnings between the exemption and the YMPE", () => {
    // 40,000 - 3,500 = 36,500. Base 36,500 x 4.95% = 1,806.75; first 365.00.
    // EI 40,000 x 1.63% = 652.00.
    expect(prem(40000)).toEqual({
      cppBase: 1806.75,
      cppFirstAdditional: 365,
      cppSecondAdditional: 0,
      ei: 652,
    });
  });

  it("PAY-5: earnings at the YMPE reach the published maximums", () => {
    // 74,600 - 3,500 = 71,100. Base 3,519.45 + first 711.00 = 4,230.45, the
    // CRA "maximum annual employee contribution" for 2026. EI capped at
    // 68,900 x 1.63% = 1,123.07, the CRA maximum employee premium.
    expect(prem(74600)).toEqual({
      cppBase: 3519.45,
      cppFirstAdditional: 711,
      cppSecondAdditional: 0,
      ei: 1123.07,
    });
  });

  it("PAY-6: earnings between the YMPE and the YAMPE", () => {
    // Second additional: (80,000 - 74,600) x 4% = 216.00.
    expect(prem(80000)).toEqual({
      cppBase: 3519.45,
      cppFirstAdditional: 711,
      cppSecondAdditional: 216,
      ei: 1123.07,
    });
  });

  it("PAY-7: earnings above the YAMPE reach the CPP2 maximum", () => {
    // (85,000 - 74,600) x 4% = 416.00, the CRA 2026 CPP2 maximum.
    const p = prem(120000);
    expect(p).toEqual({
      cppBase: 3519.45,
      cppFirstAdditional: 711,
      cppSecondAdditional: 416,
      ei: 1123.07,
    });
    // 3,519.45 + 711 + 416 + 1,123.07 = 5,769.52.
    expect(payrollPremiumTotal(p)).toBeCloseTo(5769.52, 9);
  });

  it("PAY-8: the EI maximum and the $2,000 refund threshold", () => {
    expect(prem(68900).ei).toBe(1123.07);
    // 68,899 x 1.63% = 1,123.0537 -> 1,123.05.
    expect(prem(68899).ei).toBe(1123.05);
    // EI Act s.96(4): insurable earnings of not more than $2,000 are refunded.
    expect(prem(2000).ei).toBe(0);
    // 2,001 x 1.63% = 32.6163 -> 32.62.
    expect(prem(2001).ei).toBe(32.62);
  });

  it("PAY-9: 2027 uses the 4.75% base rate and the 2027 maximums", () => {
    // 76,700 - 3,500 = 73,200. Base 73,200 x 4.75% = 3,477.00 (the T4127
    // 2027 K2 base maximum); first 732.00; CPP2 (87,400 - 76,700) x 4% =
    // 428.00; EI 70,800 x 1.64% = 1,161.12.
    expect(prem(120000, 40, PY2027)).toEqual({
      cppBase: 3477,
      cppFirstAdditional: 732,
      cppSecondAdditional: 428,
      ei: 1161.12,
    });
  });

  it("PAY-10: contribution age boundaries (CPP Act s.12(1)(a) and (d))", () => {
    const none = { cppBase: 0, cppFirstAdditional: 0, cppSecondAdditional: 0 };
    // Under 18: no CPP; EI has no age limit in EI Act s.67.
    expect(prem(40000, 17)).toEqual({ ...none, ei: 652 });
    expect(prem(40000, 18).cppBase).toBe(1806.75);
    // 65 to 69: no election to stop is collected, so contributions continue.
    expect(prem(40000, 67).cppBase).toBe(1806.75);
    // 70 is a transition year, charged as a full contributory year (APPROXIMATE).
    expect(prem(40000, 70).cppBase).toBe(1806.75);
    expect(prem(40000, 71)).toEqual({ ...none, ei: 652 });
  });
});

describe("Issue #129: tax treatment", () => {
  const ty = getTaxYear(2026);
  const base = (ordinary: number): IncomeComponents => ({
    ordinary,
    eligDiv: 0,
    capGainsTaxable: 0,
    oasReceived: 0,
    age: 40,
  });

  it("PAY-11: computeTax without premiums is unchanged", () => {
    // Hand-derived without any premium (engine methodology unchanged):
    // federal 58,523 x 14% = 8,193.22 plus 21,477 x 20.5% = 4,402.785, so
    //   12,596.005, less 2,303.28 = 10,292.725; Ontario 2,721.4955 plus
    //   26,109 x 9.15% = 2,388.9735, so 5,110.469, less 655.9445 = 4,454.5245;
    //   OHP 750. Total 15,497.2495.
    const without = computeTax(base(80000), ON_OPTS, ty);
    expect(without.tax).toBeCloseTo(15497.2495, 6);
    expect(without.taxable).toBe(80000);
  });

  it("PAY-12: complete first-year reconciliation for one Ontario employee", () => {
    // Premiums on 80,000 (PAY-6): base 3,519.45, first 711.00, second 216.00,
    // EI 1,123.07; total 5,569.52.
    // ITA s.60(e.1) deduction: 711.00 + 216.00 = 927.00.
    // Taxable income: 80,000 - 927 = 79,073.00.
    //
    // Federal: 58,523 x 14% = 8,193.22; (79,073 - 58,523) x 20.5% = 4,212.75;
    //   gross 12,405.97. Credits: BPA 16,452 x 14% = 2,303.28; s.118.7
    //   (3,519.45 + 1,123.07 = 4,642.52) x 14% = 649.9528.
    //   Federal tax 12,405.97 - 2,303.28 - 649.9528 = 9,452.7372.
    // Ontario: 53,891 x 5.05% = 2,721.4955; (79,073 - 53,891) x 9.15% =
    //   2,304.153; gross 5,025.6485. Credits: BPA 12,989 x 5.05% = 655.9445;
    //   ON428 lines 58240 + 58300: 4,642.52 x 5.05% = 234.44726.
    //   Ontario tax 4,135.25674. Surtax: 4,135.26 < 5,818, so 0.
    // Ontario Health Premium on 79,073 (72,000 to 200,000 band): 750.
    // Total tax: 9,452.7372 + 4,135.25674 + 750 = 14,337.99394.
    // After-tax cash: 80,000 - 5,569.52 - 14,337.99394 = 60,092.48606.
    const payroll = employeePayrollPremiums(80000, 40, PY2026);
    const r = computeTax({ ...base(80000), payroll }, ON_OPTS, ty);
    expect(r.taxable).toBeCloseTo(79073, 9);
    expect(r.netIncome).toBeCloseTo(79073, 9);
    expect(r.tax).toBeCloseTo(14337.99394, 6);

    const P = projection(employedPlan(80000), { startYear: 2026 });
    const row = P.rows[0]!;
    expect(row.yr).toBe(2026);
    expect(row.payrollPremiums).toBeCloseTo(5569.52, 9);
    expect(row.taxable).toBeCloseTo(79073, 6);
    expect(row.tax).toBeCloseTo(14337.99394, 6);
    expect(row.afterTax).toBeCloseTo(60092.48606, 6);
    expect(row.payrollPremiumEntries).toEqual([
      {
        personIndex: 0,
        status: "computed",
        employmentIncome: 80000,
        premiums: payroll,
        total: payrollPremiumTotal(payroll),
        enhancedDeduction: expect.closeTo(927, 9),
        creditBase: expect.closeTo(4642.52, 9),
        partYear: false,
      },
    ]);
  });
});

describe("Issue #129: projection, cash and advice", () => {
  it("PAY-13: two earners in one household are charged separately", () => {
    // A 120,000: 5,769.52 (PAY-7). B 40,000: 1,806.75 + 365 + 652 = 2,823.75.
    const P = projection(employedPlan([120000, 40000]), { startYear: 2026 });
    const row = P.rows[0]!;
    const entries = row.payrollPremiumEntries!;
    expect(entries.map((e) => (e.status === "computed" ? e.total : null))).toEqual([
      expect.closeTo(5769.52, 9),
      expect.closeTo(2823.75, 9),
    ]);
    expect(row.payrollPremiums).toBeCloseTo(8593.27, 9);
  });

  it("PAY-14: premiums reduce afterTax, the surplus sweep and the cash-flow view", () => {
    const plan = { ...employedPlan(80000), accounts: [] as PlanInputs["accounts"] };
    const withTfsa: PlanInputs = {
      ...plan,
      people: [{ ...plan.people[0]!, tfsaRoom: 1_000_000 }],
      accounts: [
        {
          id: "tfsa",
          name: "TFSA",
          type: "TFSA",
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
        },
      ],
      eqRet: 0,
      fiRet: 0,
    };
    const row = projection(withTfsa, { startYear: 2026 }).rows[0]!;
    // afterTax 60,092.48606 (PAY-12) less the 20,000 spending target.
    expect(row.afterTax).toBeCloseTo(60092.48606, 6);
    expect(row.surplusSwept).toBeCloseTo(40092.48606, 6);
    const summary = summarize(runPlan(withTfsa, { startYear: 2026 }));
    expect(summary.years[0]!.payrollPremiums).toBe(5570);
    expect(summary.years[0]!.afterTax).toBe(60092);
    for (const l of PAYROLL_PREMIUM_LIMITATIONS) expect(summary.methodDisclosures).toContain(l);
    // Independent verification, 2026-12-07: a complete return for an employee
    // also claims the Canada employment amount (ITA s.118(10): 1,501 for 2026,
    // worth 14% x 1,501 = 210.14). The engine does not model it, so every
    // supported result must say so.
    expect(summary.methodDisclosures.some((d) => d.includes("Canada employment amount"))).toBe(
      true,
    );
  });

  it("PAY-20: the enhanced CPP deduction is taken before the RRSP claim", () => {
    // Raised by the independent Codex review of 2026-12-07. Employment 40,000
    // in 2026: first additional contribution 1.0% x (40,000 - 3,500) = 365.00,
    // deducted under ITA s.60(e.1). Undeducted RRSP contributions of 40,000
    // could cover the whole income, but only 40,000 - 365 = 39,635 is needed
    // to bring taxable income to zero. The other 365 stays deductible later.
    const base = employedPlan(40000);
    const covered: PlanInputs = {
      ...base,
      people: [{ ...base.people[0]!, rrspRoom: 0, rrspUndeductedContributions: 40000 }],
    };
    const row = projection(covered, { startYear: 2026 }).rows[0]!;
    expect(row.roomLedger[0]!.rrsp.deductionClaimed).toBe(39635);
    expect(row.roomLedger[0]!.rrsp.undeductedCarry).toBe(365);
    expect(row.tax).toBe(0);

    // When the undeducted balance is the binding limit, nothing changes: the
    // whole 5,000 is claimed and taxable income is 40,000 - 5,000 - 365.
    const partly: PlanInputs = {
      ...base,
      people: [{ ...base.people[0]!, rrspRoom: 0, rrspUndeductedContributions: 5000 }],
    };
    const partRow = projection(partly, { startYear: 2026 }).rows[0]!;
    expect(partRow.roomLedger[0]!.rrsp.deductionClaimed).toBe(5000);
    expect(partRow.roomLedger[0]!.rrsp.undeductedCarry).toBe(0);
  });

  it("PAY-15: a plan with no employment income carries no payroll keys", () => {
    const P = projection(employedPlan(0), { startYear: 2026 });
    expect(P.rows.every((r) => !("payrollPremiums" in r))).toBe(true);
    expect(P.rows.every((r) => !("payrollPremiumEntries" in r))).toBe(true);
    expect("payrollDisclosures" in P).toBe(false);
    for (const id of [
      "payroll.employeePremiums",
      "payroll.employeePremiumsOntario",
      "payroll.employeePremiumsPartYear",
    ]) {
      expect(P.componentStatuses.find((c) => c.component === id)?.engaged).toBe(false);
    }
  });

  it("PAY-16: an employed Ontario household with otherwise VERIFIED components keeps advice", () => {
    const plan = employedPlan([80000, 40000]);
    const P = runPlan(plan, { startYear: 2026 });
    const engaged = P.componentStatuses.filter((c) => c.engaged);
    expect(engaged.map((c) => c.component)).toEqual(["payroll.employeePremiumsOntario"]);
    expect(engaged.every((c) => c.status === "VERIFIED")).toBe(true);
    expect(adviceGateFromStatuses(P.componentStatuses).adviceWithheld).toBe(false);
    const ids = buildRecommendations(
      plan,
      P,
      compareStrategies(plan, P.chosenStrategy),
      goalProgress(plan, P),
    ).map((r) => r.id);
    expect(ids).not.toContain("recommendations-withheld");
    for (const l of PAYROLL_PREMIUM_LIMITATIONS) expect(P.payrollDisclosures).toContain(l);
  });

  it("PAY-17: an unsupported province deducts nothing and still withholds advice", () => {
    const on = projection(employedPlan(80000, "ON"), { startYear: 2026 });
    const bc = projection(employedPlan(80000, "BC"), { startYear: 2026 });
    const row = bc.rows[0]!;
    expect(row.payrollPremiums).toBe(0);
    expect(row.payrollPremiumEntries).toEqual([
      expect.objectContaining({
        status: "unsupported",
        reasonCode: "PROVINCE_CREDIT_NOT_VERIFIED",
      }),
    ]);
    const gate = adviceGateFromStatuses(bc.componentStatuses);
    expect(gate.adviceWithheld).toBe(true);
    expect(gate.adviceBlockers).toContain("payroll.employeePremiums");
    expect(bc.validityReasons.map((r) => r.code)).toContain("PAYROLL_PREMIUMS_NOT_MODELLED");
    // Fail-closed: BC cash is exactly employment income less tax.
    expect(row.afterTax).toBeCloseTo(80000 - row.tax, 9);
    expect(on.rows[0]!.payrollPremiums).toBeGreaterThan(0);
  });

  it("PAY-18: Quebec cannot reach the premium calculation", () => {
    // The engine has no Quebec tax table, so a Quebec plan is refused before
    // any premium is computed; the QUEBEC_QPP_QPIP_NOT_MODELLED reason guards
    // the premium path should a Quebec table ever be added.
    expect(getTaxYear(2026).provinces["QC"]).toBeUndefined();
  });

  it("PAY-19: a part-year case is APPROXIMATE and withholds advice", () => {
    // CPP pension becomes payable at 60 while still employed (CPP Act s.19(d)).
    const base = employedPlan(80000);
    const plan: PlanInputs = {
      ...base,
      people: [{ ...base.people[0]!, cpp: { amt: 9000, age: 60 } }],
    };
    const P = runPlan(plan, { startYear: 2026 });
    expect(
      P.componentStatuses.find((c) => c.component === "payroll.employeePremiumsPartYear"),
    ).toMatchObject({ status: "APPROXIMATE", engaged: true });
    expect(adviceGateFromStatuses(P.componentStatuses).adviceWithheld).toBe(true);
    expect(P.rows[0]!.payrollPremiumEntries![0]).toMatchObject({ partYear: true });
  });
});
