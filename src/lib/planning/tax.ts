/**
 * The Canadian income tax engine.
 *
 * Ported verbatim from the verified original. Pure functions: everything the
 * calculation needs arrives as arguments.
 */

import type {
  Bracket,
  LowIncomeTaxReduction,
  PayrollPremiumYear,
  ProvinceTax,
  TaxYear,
} from "./taxYears";
import { EI_PREMIUM_REFUND_THRESHOLD, getProvince } from "./taxYears";
import type {
  EmployeePayrollPremiums,
  HouseholdTaxResult,
  IncomeComponents,
  TaxResult,
  TaxSettings,
} from "./types";

/* ------------------------------------------------------------------ */
/* Erratum 5 — two typed pension-eligibility streams                    */
/* ------------------------------------------------------------------ */

/**
 * Any-age eligible pension income. The legacy scalar `pensionEligible` is
 * folded in here, because before Erratum 5 every consumer treated it as
 * credit-eligible without an age test of its own.
 */
export function pensionAnyAge(inc: IncomeComponents): number {
  return (inc.pensionEligibleAnyAge ?? 0) + (inc.pensionEligible ?? 0);
}

/** Eligible pension income that requires the CLAIMANT to be 65+. */
export function pension65Plus(inc: IncomeComponents): number {
  return inc.pensionEligible65Plus ?? 0;
}

/**
 * The pension income amount's credit base for THIS taxpayer (Erratum 5). The
 * age test is the claimant's own, whether they are the pensioner or a
 * transferee: CRA confirms income qualifying for the transferor does not
 * necessarily qualify for the transferee, because eligibility can depend on
 * age (Form T1032, Step 4 / Note 1).
 */
export function pensionCreditBase(inc: IncomeComponents): number {
  return pensionAnyAge(inc) + (inc.age >= 65 ? pension65Plus(inc) : 0);
}

/** Total eligible pension income the T1032 50% allocation is measured on. */
export function pensionSplittable(inc: IncomeComponents): number {
  return pensionAnyAge(inc) + pension65Plus(inc);
}

/* ------------------------------------------------------------------ */
/* Issue #129: employee CPP, CPP2 and EI premiums                       */
/* ------------------------------------------------------------------ */

/** Dollars and cents, as the premiums are reported (T4 boxes 16, 16A, 18). */
const cents = (v: number): number => Math.round(v * 100) / 100;

/**
 * CPP Act s.12(1)(a) and (d): contributory salary and wages exclude income
 * received before age 18 and after age 70. The projection's ages are whole
 * years, so the years in which a person turns 18 or 70 cannot be placed
 * exactly; the engine treats them as full contributory years and discloses
 * them as APPROXIMATE (`payroll.employeePremiumsPartYear`).
 */
export const CPP_CONTRIBUTORY_MIN_AGE = 18;
export const CPP_CONTRIBUTORY_MAX_AGE = 70;

/**
 * Employee CPP, CPP2 and EI premiums on one year's employment income from one
 * employer, outside Quebec, with no election to stop contributing.
 *
 * - Base:  CPP Act s.8(1): base rate x min(earnings - basic exemption, YMPE - basic exemption).
 * - First additional: s.8(1.1): the same base at the first additional rate.
 * - Second additional: s.8(1.2): rate x (min(earnings, YAMPE) - YMPE), floored at zero.
 * - EI: EI Act s.67 and s.82(2): rate x min(earnings, maximum insurable
 *   earnings); refunded in full, so zero here, when insurable earnings are
 *   not more than $2,000 (s.96(4)).
 *
 * `age` is the projection's whole-year age. Outside 18-70 no CPP is payable
 * (s.12(1)); EI has no age limit in s.67. Each amount is rounded to cents.
 */
export function employeePayrollPremiums(
  employmentIncome: number,
  age: number,
  py: PayrollPremiumYear,
): EmployeePayrollPremiums {
  const earnings = Number.isFinite(employmentIncome) ? Math.max(0, employmentIncome) : 0;
  const cppContributory = age >= CPP_CONTRIBUTORY_MIN_AGE && age <= CPP_CONTRIBUTORY_MAX_AGE;
  const contributory = cppContributory
    ? Math.max(0, Math.min(earnings - py.basicExemption, py.ympe - py.basicExemption))
    : 0;
  const additional = cppContributory
    ? Math.max(0, Math.min(earnings, py.yampe) - py.ympe)
    : 0;
  const insurable = Math.min(earnings, py.eiMaxInsurableEarnings);
  return {
    cppBase: cents(py.baseRate * contributory),
    cppFirstAdditional: cents(py.firstAdditionalRate * contributory),
    cppSecondAdditional: cents(py.secondAdditionalRate * additional),
    ei: earnings > EI_PREMIUM_REFUND_THRESHOLD ? cents(py.eiRate * insurable) : 0,
  };
}

/** Total employee premiums: the cash withheld from pay. */
export function payrollPremiumTotal(p: EmployeePayrollPremiums): number {
  return p.cppBase + p.cppFirstAdditional + p.cppSecondAdditional + p.ei;
}

/** ITA s.60(e.1): enhanced (first and second additional) contributions, deducted from income. */
export function enhancedCppDeduction(p: EmployeePayrollPremiums): number {
  return Math.max(0, p.cppFirstAdditional) + Math.max(0, p.cppSecondAdditional);
}

/** ITA s.118.7 B(a) and (b): EI premiums plus base CPP contributions. */
export function payrollCreditBase(p: EmployeePayrollPremiums): number {
  return Math.max(0, p.cppBase) + Math.max(0, p.ei);
}

/** Progressive tax on an income across a bracket table. */
export function bracketTax(income: number, brackets: Bracket[]): number {
  let tax = 0;
  let lo = 0;
  for (const b of brackets) {
    if (income > lo) {
      tax += (Math.min(income, b.up) - lo) * b.rate;
      lo = b.up;
    } else break;
  }
  return tax;
}

/**
 * Issue #101: a provincial low-income tax reduction, as a credit before the
 * non-refundable limit.
 *
 * @param r           The province's reduction record.
 * @param netIncome   Net income for the year (B.C. s.4.301 "income for the year").
 * @param taxOtherwisePayable Provincial tax after the surtax and the dividend
 *                    tax credit (Ontario s.20(10) "tax otherwise payable";
 *                    Form ON428 line 73). Not used by the income-tested kind.
 * @param dependants  Qualifying dependants (Ontario s.20(3) "B" and "C"). The
 *                    engine has no dependant input, so computeTax passes 0.
 */
export function lowIncomeReductionCredit(
  r: LowIncomeTaxReduction,
  netIncome: number,
  taxOtherwisePayable: number,
  dependants = 0,
): number {
  if (r.kind === "incomeTested") {
    return Math.max(0, r.max - r.rate * Math.max(0, netIncome - r.threshold));
  }
  const personalAmount = r.basic + Math.max(0, Math.floor(dependants)) * r.perDependant;
  return Math.max(0, 2 * personalAmount - Math.max(0, taxOtherwisePayable));
}

/**
 * Provincial tax after the low-income reduction. The reduction is
 * non-refundable: it never takes the tax below zero (B.C. s.4.2(3); Ontario
 * Form ON428 line 81, "if negative, enter 0").
 */
export function applyLowIncomeReduction(
  r: LowIncomeTaxReduction | undefined,
  provTax: number,
  netIncome: number,
  dependants = 0,
): number {
  if (!r) return provTax;
  return Math.max(0, provTax - lowIncomeReductionCredit(r, netIncome, provTax, dependants));
}

/** Ontario Health Premium, levied on taxable income. */
export function ontarioHealthPremium(inc: number): number {
  if (inc <= 20000) return 0;
  if (inc <= 36000) return Math.min((inc - 20000) * 0.06, 300);
  if (inc <= 48000) return Math.min(300 + (inc - 36000) * 0.06, 450);
  if (inc <= 72000) return Math.min(450 + (inc - 48000) * 0.25, 600);
  if (inc <= 200000) return Math.min(600 + (inc - 72000) * 0.25, 750);
  return Math.min(750 + (inc - 200000) * 0.25, 900);
}

/**
 * Combined federal and provincial tax for one person, including the OAS
 * recovery tax.
 *
 * Batch 0B: an RRSP deduction claimed for the year reduces income before tax
 * is computed, and every credit phase-out and the OAS recovery tax are
 * measured against **net income** (income after the deduction) rather than
 * against gross taxable income. With no deduction the two coincide, which is
 * why the Batch 0A goldens are unaffected.
 */
export function computeTax(
  inc: IncomeComponents,
  opts: TaxSettings,
  ty: TaxYear,
): TaxResult {
  const prov: ProvinceTax = getProvince(ty, opts.provinceKey);
  // Erratum 5: the claimant's own age test decides which streams count.
  const creditBase = pensionCreditBase(inc);
  const grossedDiv = inc.eligDiv * ty.divGrossUp;
  const deduction = Math.max(0, inc.rrspDeduction ?? 0);
  const gross = inc.ordinary + grossedDiv + inc.capGainsTaxable;
  // Issue #129: premiums arrive only as explicit inputs. With none, every
  // line below is evaluated exactly as before.
  const payroll = inc.payroll;
  // Issue #149: registered pension plan contributions (ITA s.147.2(4)) are
  // deducted in computing income from employment (s.8(1)(m), subdivision a),
  // ahead of the subdivision e deductions (RRSP, s.60(i); enhanced CPP,
  // s.60(e.1)). Every deduction reduces net income (line 23600), so the
  // phase-outs, the OAS recovery tax and the Ontario Health Premium follow.
  // Ontario taxable income is federal taxable income (Form ON428 line 1:
  // "Enter your taxable income from line 26000 of your return"). With no
  // deduction the original expressions run unchanged.
  const rpp = Math.max(0, inc.rppDeduction ?? 0);
  const taxable =
    rpp > 0
      ? Math.max(0, gross - rpp - deduction - (payroll ? enhancedCppDeduction(payroll) : 0))
      : payroll
        ? Math.max(0, gross - deduction - enhancedCppDeduction(payroll))
        : Math.max(0, gross - deduction);
  const netIncome = taxable;


  /* ---- Federal ---- */
  let fed = bracketTax(taxable, ty.federal);
  const fedLow = ty.federal[0]!.rate;

  // The basic personal amount phases down from its maximum to the floor across
  // the top two federal brackets.
  const bpaMax = opts.fedBPA;
  let fedBPAeff = bpaMax;
  if (netIncome > ty.fedBpaPhaseLo) {
    fedBPAeff = Math.max(
      ty.fedBpaMin,
      bpaMax -
        ((bpaMax - ty.fedBpaMin) *
          (Math.min(netIncome, ty.fedBpaPhaseHi) - ty.fedBpaPhaseLo)) /
          (ty.fedBpaPhaseHi - ty.fedBpaPhaseLo),
    );
  }

  let fedCred = fedBPAeff * fedLow;
  if (inc.age >= 65) {
    // Age amount, phased out above the threshold
    fedCred +=
      Math.max(
        0,
        ty.fedAgeAmt - ty.agePhaseRate * Math.max(0, netIncome - ty.fedAgeThresh),
      ) * fedLow;
  }
  fedCred += Math.min(ty.fedPenAmt, creditBase) * fedLow;
  // ITA s.118.7: appropriate percentage x (EI premiums + base CPP contributions).
  if (payroll) fedCred += payrollCreditBase(payroll) * fedLow;
  fed = Math.max(0, fed - fedCred);
  fed = Math.max(0, fed - grossedDiv * ty.fedDivCredit);

  /* ---- Provincial ---- */
  let provTax = bracketTax(taxable, prov.brackets);
  const provLow = prov.brackets[0]!.rate;
  let provCred = opts.provBPA * provLow;
  if (inc.age >= 65 && prov.ageAmt) {
    provCred +=
      Math.max(
        0,
        prov.ageAmt - ty.agePhaseRate * Math.max(0, netIncome - prov.ageThresh),
      ) * provLow;
  }
  provCred += Math.min(prov.penAmt || 0, creditBase) * provLow;
  // Form ON428 lines 58240 (from federal line 30800) and 58300 (from line
  // 31200), credited at the Ontario rate of line 45. Only Ontario reaches
  // this point with premiums: the projection passes none for any other
  // province (issue #129, fail-closed).
  if (payroll) provCred += payrollCreditBase(payroll) * provLow;
  provTax = Math.max(0, provTax - provCred);

  // Surtax applies to provincial tax, not to income. Issue #79, methodology
  // approved by the owner on 2026-11-25: the surtax base excludes
  // the dividend tax credit. Ontario Taxation Act, 2007, s. 16(2) measures the
  // "gross tax amount" after the subdivision b and d credits only. The Ontario
  // dividend tax credit is in subdivision g (s. 19.1), and s. 5(1) para. 6
  // deducts it from the total that already includes the surtax (para. 5).
  // CRA Form ON428 (2025) follows the same order: the surtax is computed on
  // line 65 and the dividend credit is subtracted at line 70. Provinces whose
  // `surtax` table is empty get the same result as before.
  let surtax = 0;
  for (const s of prov.surtax) surtax += Math.max(0, provTax - s.over) * s.rate;
  provTax += surtax;
  provTax = Math.max(0, provTax - grossedDiv * prov.divCredit);
  // Issue #101: the low-income reduction comes after the surtax and the
  // dividend tax credit and before the health premium. A province without a
  // `lowIncomeReduction` record is returned unchanged. Applied for every
  // person by the owner's decision of 2026-12-09. No dependant is counted,
  // because the engine has no dependant input: the Ontario amounts for
  // dependants (s.20(3)) and the rule that gives them to the higher-income
  // spouse (s.20(2)) are not modelled, so Ontario tax is overstated for a
  // household that has them. Its gate is the dependants input of issue #151,
  // which issue #160 has every consumer plan answer.
  provTax = applyLowIncomeReduction(prov.lowIncomeReduction, provTax, netIncome);

  const ohp = prov.healthPremium ? ontarioHealthPremium(taxable) : 0;

  /* ---- OAS recovery tax ---- */
  const oasClaw = Math.min(
    inc.oasReceived,
    Math.max(0, netIncome - opts.oasThresh) * 0.15,
  );

  return {
    tax: fed + provTax + ohp + oasClaw,
    taxable,
    netIncome,
    oasClawback: oasClaw,
    marginalBase: fed + provTax + ohp,
  };
}

/**
 * Household tax with pension-income-splitting optimization.
 *
 * CRA (Form T1032) permits allocating up to 50% of eligible pension income to
 * the other spouse. Rather than assuming 50/50, this searches the full 0-50%
 * range in both directions in 1% steps and keeps whichever transfer produces
 * the lowest combined tax. The step is fine enough that credit phase-outs and
 * bracket edges are not stepped over.
 *
 * @param canSplit False for partners who are neither married nor common-law.
 */

export function householdTax(
  incs: IncomeComponents[],
  opts: TaxSettings,
  canSplit: boolean,
  ty: TaxYear,
): HouseholdTaxResult {
  if (incs.length === 0) return { tax: 0, perPerson: [], splitAmt: 0, dir: -1 };
  if (incs.length === 1) {
    const r = computeTax(incs[0]!, opts, ty);
    return { tax: r.tax, perPerson: [r], splitAmt: 0, dir: -1 };
  }

  const a = incs[0]!;
  const b = incs[1]!;
  const ra = computeTax(a, opts, ty);
  const rb = computeTax(b, opts, ty);
  let best: HouseholdTaxResult = {
    tax: ra.tax + rb.tax,
    perPerson: [ra, rb],
    splitAmt: 0,
    dir: -1,
  };
  if (canSplit === false) return best;

  /**
   * Search transfers from one spouse to the other.
   *
   * @param eligible The transferor's eligible pension income. The statutory
   *                 50% ceiling is applied here, once, and the search fraction
   *                 sweeps the whole 0-50% range beneath it.
   */
  const tryDir = (from: number, to: number, eligible: number) => {
    if (!(eligible > 0)) return;
    // Integer steps: accumulating 0.01 in floating point stops just short of
    // 0.5, which would leave the statutory maximum transfer untested.
    const STEPS = 50;
    for (let s = 1; s <= STEPS; s++) {
      const f = s / (STEPS * 2);

      // Never transfer more than the transferor's ordinary income, so the
      // transferor's income cannot go negative.
      const T = Math.min(eligible * f, Math.max(0, incs[from]!.ordinary));
      if (T <= 0) continue;
      const fromInc = incs[from]!;
      const toInc = incs[to]!;
      const fAny = pensionAnyAge(fromInc);
      const fP65 = pension65Plus(fromInc);
      const pool = fAny + fP65;
      // Erratum 5: T1032 elects ONE amount out of one pool, so the transfer is
      // drawn proportionally from the two streams. Cherry-picking the any-age
      // portion would let a couple inflate a young transferee's credit.
      const tAny = pool > 0 ? (T * fAny) / pool : 0;
      const t65 = T - tAny;
      const fi: IncomeComponents = {
        ...fromInc,
        ordinary: fromInc.ordinary - T,
        pensionEligible: 0,
        pensionEligibleAnyAge: Math.max(0, fAny - tAny),
        pensionEligible65Plus: Math.max(0, fP65 - t65),
      };
      const ti: IncomeComponents = {
        ...toInc,
        ordinary: toInc.ordinary + T,
        pensionEligible: 0,
        pensionEligibleAnyAge: pensionAnyAge(toInc) + tAny,
        pensionEligible65Plus: pension65Plus(toInc) + t65,
      };
      const rf = computeTax(fi, opts, ty);
      const rt = computeTax(ti, opts, ty);
      const tot = rf.tax + rt.tax;
      if (tot < best.tax - 1e-9) {
        best = {
          tax: tot,
          perPerson: from === 0 ? [rf, rt] : [rt, rf],
          splitAmt: T,
          dir: from,
        };
      }
    }
  };

  tryDir(0, 1, pensionSplittable(a));
  tryDir(1, 0, pensionSplittable(b));

  return best;
}

/** Approximate marginal rate: bump ordinary income by $1,000 and measure the delta. */
export function approxMarginal(
  inc: IncomeComponents,
  opts: TaxSettings,
  ty: TaxYear,
): number {
  const t0 = computeTax(inc, opts, ty).tax;
  const t1 = computeTax({ ...inc, ordinary: inc.ordinary + 1000 }, opts, ty).tax;
  return (t1 - t0) / 1000;
}
