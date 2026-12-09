/**
 * Issue #101 (CR-1): provincial low-income tax reductions, British Columbia and
 * Ontario, 2026 tax year. Hand-derived boundary benchmarks.
 *
 * Every expected value is a literal worked out by hand from the sources below
 * (arithmetic beside each case, re-computed independently in Python Decimal).
 * No expected value reads an engine constant or is copied from engine output.
 * The federal layer is zeroed so only the provincial result is measured.
 *
 * Sources (all read 2026-12-08; none is a payroll source):
 *  [BC-L] B.C. Income Tax Act, RSBC 1996 c.215 (BC Laws consolidation,
 *         "current to November 24, 2026"): s.4.301 "A − B where A is $690,
 *         and B is 3.56% of the amount, if any, by which the individual's
 *         income for the year exceeds $19 400"; s.4.52(4.24) the $690 is not
 *         indexed for 2026; s.4.52(4.25) no indexation 2027-2030; s.4.2(3)
 *         the s.4.301 amount is deducted only from tax remaining after the
 *         s.4.2(1)-(2) credits (which include the s.4.69 dividend tax
 *         credit), so it cannot make tax negative.
 *  [BC-G] Province of B.C., "B.C. basic personal income tax credits" (last
 *         updated 2026-04-20): 2026 base amount $690, net income threshold
 *         $25,570, reduction factor 3.56%, maximum net income $44,952.
 *         2026 BPA $13,216. "Personal income tax rates" (last updated
 *         2026-04-17): 5.60% to $50,363, then 7.70%.
 *  [ON-L] Ontario Taxation Act, 2007, S.O. 2007 c.11 Sch. A (e-Laws), s.20(1)
 *         credit = twice the personal amount less "tax otherwise payable";
 *         s.20(3) personal amount = basic reduction + dependant amounts;
 *         s.20(10) "tax otherwise payable" is Division B tax without
 *         ss.20, 21, 21.1 (LIFT) and 22.
 *  [ON-F] CRA Form ON428 (2025), lines 63-81: surtax (line 68), dividend tax
 *         credit (line 70), line 73 = tax before the reduction; line 80
 *         reduction = line 78 (2 x amounts) minus line 73, "if negative,
 *         enter 0"; line 81 = line 73 minus line 80, "if negative, enter 0";
 *         health premium added later at line 89.
 *  [ON-M] Ontario Ministry of Finance, "Personal income tax rates and
 *         credits" open dataset, 2026 resource (modified 2025-12-12): basic
 *         reduction $300; each child or impaired dependant $554; BPA $12,989;
 *         lowest rate 5.05%.
 *  [OHP]  ON428 health premium chart: 6% of taxable income over $20,000
 *         (max $300), then $300 + 6% over $36,000 (max $450).
 */

import { describe, expect, it } from "vitest";

import { applyLowIncomeReduction, computeTax, lowIncomeReductionCredit } from "./tax";
import { TAX_2026, getTaxYear } from "./taxYears";
import type { LowIncomeTaxReduction, TaxYear } from "./taxYears";
import type { IncomeComponents, ProvinceKey } from "./types";

const provOnly = (ty: TaxYear): TaxYear => ({
  ...ty,
  federal: [{ up: Infinity, rate: 0 }],
  fedPenAmt: 0,
  fedAgeAmt: 0,
  fedDivCredit: 0,
});
const PROV_2026 = provOnly(TAX_2026);

// Hand-keyed from the sources, deliberately not read from the engine table.
const BC_BPA = 13216; // [BC-G]
const ON_BPA = 12989; // [ON-M]
const BC_REC: LowIncomeTaxReduction = {
  kind: "incomeTested",
  max: 690,
  threshold: 25570,
  rate: 0.0356,
};
const ON_REC: LowIncomeTaxReduction = { kind: "taxTested", basic: 300, perDependant: 554 };

interface Opts {
  eligDiv?: number;
  rrspDeduction?: number;
  /** The tax year to compute in. Default: 2026 with the federal layer zeroed. */
  ty?: TaxYear;
}

const tax = (
  provinceKey: ProvinceKey,
  provBPA: number,
  ordinary: number,
  { eligDiv = 0, rrspDeduction = 0, ty = PROV_2026 }: Opts = {},
) => {
  const inc: IncomeComponents = {
    ordinary,
    eligDiv,
    capGainsTaxable: 0,
    oasReceived: 0,
    age: 45,
    rrspDeduction,
  };
  return computeTax(inc, { provinceKey, fedBPA: 0, provBPA, oasThresh: 95323, lifRate: 0 }, ty).tax;
};

/** The same tax year with every province's reduction record removed. */
const withoutRecords = (ty: TaxYear): TaxYear => ({
  ...ty,
  provinces: Object.fromEntries(
    Object.entries(ty.provinces).map(([key, p]) => {
      const { lowIncomeReduction: _removed, ...rest } = p;
      return [key, rest];
    }),
  ),
});
const NO_RECORDS_2026 = withoutRecords(PROV_2026);
const bc = (x: number, o?: Opts) => tax("BC", BC_BPA, x, o);
const on = (x: number, o?: Opts) => tax("ON", ON_BPA, x, o);

describe("2026 records match the final-tax sources", () => {
  it("B.C.: $690 / $25,570 / 3.56% [BC-L][BC-G], never the $575 or $805 payroll figures", () => {
    expect(TAX_2026.provinces["BC"]!.lowIncomeReduction).toEqual(BC_REC);
  });
  it("Ontario: basic $300, dependant $554 [ON-M]", () => {
    expect(TAX_2026.provinces["ON"]!.lowIncomeReduction).toEqual(ON_REC);
  });
  it("Alberta and Custom carry no reduction record", () => {
    expect(TAX_2026.provinces["AB"]!.lowIncomeReduction).toBeUndefined();
    expect(TAX_2026.provinces["CUSTOM"]!.lowIncomeReduction).toBeUndefined();
  });
});

/* B.C. hand derivation [BC-G]: tax before the reduction, for x <= 50,363,
 * is 0.056x − 740.096 (BPA credit 13,216 × 0.056). Reduction
 * R = max(0, 690 − 0.0356 × max(0, x − 25,570)). */
describe("B.C. tax reduction credit (s.4.301), hand-derived boundaries", () => {
  it("credit: below the threshold, 20,000 → 690", () => {
    expect(lowIncomeReductionCredit(BC_REC, 20000, 0)).toBeCloseTo(690, 9);
  });
  it("credit: at the threshold, 25,570 → 690", () => {
    expect(lowIncomeReductionCredit(BC_REC, 25570, 0)).toBeCloseTo(690, 9);
  });
  it("credit: inside the phase-out, 30,000 → 532.292 (690 − 4,430 × 0.0356)", () => {
    expect(lowIncomeReductionCredit(BC_REC, 30000, 0)).toBeCloseTo(532.292, 9);
  });
  it("credit: at the zero point, 44,952 → 0.0008 (rounds to $0.00; 690 − 19,382 × 0.0356)", () => {
    expect(lowIncomeReductionCredit(BC_REC, 44952, 0)).toBeCloseTo(0.0008, 9);
    expect(lowIncomeReductionCredit(BC_REC, 44952, 0)).toBeCloseTo(0, 2);
  });
  it("credit: above the zero point, 44,953 and 60,000 → 0", () => {
    expect(lowIncomeReductionCredit(BC_REC, 44953, 0)).toBe(0);
    expect(lowIncomeReductionCredit(BC_REC, 60000, 0)).toBe(0);
  });

  it("tax: below the threshold, 20,000 → 0 (379.904 of tax, 690 of credit: non-refundable limit)", () => {
    expect(bc(20000)).toBe(0);
  });
  it("tax: 25,000 → 0 (659.904 of tax < 690: the credit is cut to the tax, never refunded)", () => {
    expect(bc(25000)).toBe(0);
  });
  it("tax: at the threshold, 25,570 → 1.824 (1,431.92 − 740.096 = 691.824; − 690)", () => {
    expect(bc(25570)).toBeCloseTo(1.824, 6);
  });
  it("tax: inside the phase-out, 30,000 → 407.612 (939.904 − 532.292)", () => {
    expect(bc(30000)).toBeCloseTo(407.612, 6);
  });
  it("tax: at the zero point, 44,952 → 1,777.2152 (1,777.216 − 0.0008)", () => {
    expect(bc(44952)).toBeCloseTo(1777.2152, 6);
  });
  it("tax: above the zero point, 44,953 → 1,777.272 (no reduction)", () => {
    expect(bc(44953)).toBeCloseTo(1777.272, 6);
  });
  it("tax: well above, 60,000 → 2,822.281 (2,820.328 + 9,637 × 0.077 − 740.096)", () => {
    expect(bc(60000)).toBeCloseTo(2822.281, 6);
  });
  it("measures NET income: 35,000 less a 5,000 RRSP deduction = the 30,000 case, 407.612", () => {
    expect(bc(35000, { rrspDeduction: 5000 })).toBeCloseTo(407.612, 6);
  });
});

/* Ontario hand derivation [ON-L][ON-F][ON-M]: line 73 for x <= 53,891 and no
 * surtax is 0.0505x − 655.9445 (BPA credit 12,989 × 0.0505). With no
 * dependants twice the personal amount is 600, so the reduction is
 * max(0, 600 − line 73), and line 81 = max(0, line 73 − reduction). The
 * health premium [OHP] is added afterwards and is never reduced. */
describe("Ontario tax reduction (Taxation Act, 2007 s.20), hand-derived boundaries", () => {
  it("credit: tax otherwise payable 250 → 350 (600 − 250); the caller caps it at 250", () => {
    expect(lowIncomeReductionCredit(ON_REC, 0, 250)).toBeCloseTo(350, 9);
    expect(applyLowIncomeReduction(ON_REC, 250, 0)).toBe(0);
  });
  it("credit: at the zero point, tax otherwise payable 600 → 0; above it, 1,000 → 0", () => {
    expect(lowIncomeReductionCredit(ON_REC, 0, 600)).toBe(0);
    expect(lowIncomeReductionCredit(ON_REC, 0, 1000)).toBe(0);
  });
  it("credit: dependants per s.20(3): 1 → 2 × 854 − 1,000 = 708; 2 → 2 × 1,408 − 1,000 = 1,816", () => {
    expect(lowIncomeReductionCredit(ON_REC, 0, 1000, 1)).toBeCloseTo(708, 9);
    expect(lowIncomeReductionCredit(ON_REC, 0, 1000, 2)).toBeCloseTo(1816, 9);
  });
  it("credit: income is irrelevant to the tax-tested kind", () => {
    expect(lowIncomeReductionCredit(ON_REC, 10, 400)).toBe(
      lowIncomeReductionCredit(ON_REC, 1e6, 400),
    );
  });

  it("tax: below the threshold, 18,000 → 0 (line 73 253.0555, reduction 346.9445)", () => {
    expect(on(18000)).toBe(0);
  });
  it("tax: at the threshold (line 73 ≈ 300), 18,929 → 0 (line 73 299.97, reduction 300.03)", () => {
    expect(on(18929)).toBe(0);
  });
  it("tax: inside the phase-out, 20,000 → 108.111 (2 × 354.0555 − 600; OHP 0)", () => {
    expect(on(20000)).toBeCloseTo(108.111, 6);
  });
  it("tax: inside the phase-out, 22,000 → 430.111 (310.111 + OHP 120, which is not reduced)", () => {
    expect(on(22000)).toBeCloseTo(430.111, 6);
  });
  it("tax: just below the zero point, 24,870 → 892.181 (599.9905 − 0.0095 + OHP 292.20)", () => {
    expect(on(24870)).toBeCloseTo(892.181, 6);
  });
  it("tax: past the zero point, 24,871 → 892.301 (600.041, no reduction, + OHP 292.26)", () => {
    expect(on(24871)).toBeCloseTo(892.301, 6);
  });
  it("tax: well above, 40,000 → 1,814.0555 (1,364.0555 + OHP 450)", () => {
    expect(on(40000)).toBeCloseTo(1814.0555, 6);
  });
  it("orders after the dividend tax credit (ON428 line 70 before line 73)", () => {
    // ordinary 20,000 + eligible dividend 5,000 (grossed 6,900): taxable 26,900.
    // 26,900 × 0.0505 − 655.9445 = 702.5055; − DTC 690 = line 73 12.5055;
    // reduction 587.4945 → 0. OHP on 26,900 = 300. Total 300.
    expect(on(20000, { eligDiv: 5000 })).toBeCloseTo(300, 6);
  });
});

describe("the record is the whole change: without it every province is computed as before", () => {
  it("B.C. and Ontario with the record removed give the tax before the reduction", () => {
    // 30,000 B.C.: 939.904 with no reduction. 20,000 Ontario: 354.0555.
    expect(bc(30000, { ty: NO_RECORDS_2026 })).toBeCloseTo(939.904, 6);
    expect(on(20000, { ty: NO_RECORDS_2026 })).toBeCloseTo(354.0555, 6);
  });
  it("Alberta, which has no record, is identical with and without the records", () => {
    for (const x of [15000, 25000, 40000]) {
      expect(tax("AB", 22769, x)).toBe(tax("AB", 22769, x, { ty: NO_RECORDS_2026 }));
    }
  });
  it("applyLowIncomeReduction with no record returns the tax untouched", () => {
    expect(applyLowIncomeReduction(undefined, 123.45, 10000)).toBe(123.45);
  });
});

describe("derived years (planning approximation, rounded to whole dollars)", () => {
  it("B.C. stays at $690 / $25,570 through the 2027-2030 pause [BC-L s.4.52(4.25)]", () => {
    for (const y of [2027, 2030]) {
      expect(getTaxYear(y, 0.02).provinces["BC"]!.lowIncomeReduction).toEqual(BC_REC);
    }
  });
  it("B.C. 2031 takes one year's factor: 690 × 1.02 = 703.8 → 704; 25,570 × 1.02 = 26,081.4 → 26,081", () => {
    expect(getTaxYear(2031, 0.02).provinces["BC"]!.lowIncomeReduction).toEqual({
      kind: "incomeTested",
      max: 704,
      threshold: 26081,
      rate: 0.0356,
    });
  });
  it("Ontario 2027 at 2%: 300 × 1.02 = 306; 554 × 1.02 = 565.08 → 565", () => {
    expect(getTaxYear(2027, 0.02).provinces["ON"]!.lowIncomeReduction).toEqual({
      kind: "taxTested",
      basic: 306,
      perDependant: 565,
    });
  });
});
