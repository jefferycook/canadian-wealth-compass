/**
 * Values no household can have (issue #130): a negative balance or payment,
 * an age that is not a whole number of years, a percentage outside 0 to 100.
 *
 * The engine does not check its inputs. It would subtract a negative
 * contribution, never reach an expense timed at age 62.5 (it compares ages
 * for equality), and read an age of 0 as one of its own sentinels (no end
 * age, no retirement age, age 65 for a bridge). So each such value is a
 * blocking `VALUE_NOT_USABLE` issue and the plan gets no outlook.
 *
 * The plan's own assumptions are held to the same rule where the engine
 * cannot take them: a tax year that is not a whole year, a rate of minus 100%
 * or worse, and a withdrawal strategy the engine does not have (it would fail
 * part-way through the run).
 *
 * Only what is impossible is refused. A figure that is merely unusual (a very
 * high return, a very large balance) is the household's or the adviser's to
 * state. Contribution room may be negative (an over-contribution), so it is
 * not checked here.
 *
 * Types only from the engine; safe for client code.
 */

import { factValue } from "./frequency";
import type {
  EnteredAmount,
  Fact,
  HouseholdProfile,
  MappingIssue,
  PlanContribution,
} from "./types";

/** The oldest age the engine's own age rule accepts (ages.ts). */
const OLDEST = 120;

/**
 * The withdrawal strategies the engine has (types.ts, strategy.ts). It looks
 * the order up by name and fails on any other. A test holds this list to the
 * engine's own.
 */
export const ENGINE_STRATEGIES: readonly string[] = [
  "auto",
  "nonreg_reg_tfsa",
  "reg_nonreg_tfsa",
  "tfsa_nonreg_reg",
  "prorata",
];

export function checkValues(profile: HouseholdProfile, primaryAge: number | null): MappingIssue[] {
  const issues: MappingIssue[] = [];
  const refuse = (path: string, detail: string) =>
    issues.push({ code: "VALUE_NOT_USABLE", path, blocking: true, detail });

  /** An amount of money: never negative. */
  const amount = (v: number | null | undefined, path: string, what: string) => {
    if (v != null && !(v >= 0)) refuse(path, `${what} is ${v}. It cannot be negative.`);
  };
  const entered = (e: EnteredAmount, path: string, what: string) =>
    amount(factValue(e.amount), path, what);
  /**
   * An age the profile states as a fact: a whole number of years from 1 to
   * 120. The engine reads 0 as "none" wherever it reads an age.
   */
  const age = (f: Fact<number> | null | undefined, path: string, what: string) => {
    const v = factValue(f);
    if (v != null && !(Number.isInteger(v) && v >= 1 && v <= OLDEST)) {
      refuse(path, `${what} is ${v}. An age is a whole number of years from 1 to ${OLDEST}.`);
    }
  };
  /** An age among an account's or a property's modelling choices, where 0 means none. */
  const modelAge = (v: number | null | undefined, path: string, what: string) => {
    if (v != null && !(Number.isInteger(v) && v >= 0 && v <= OLDEST)) {
      refuse(path, `${what} is ${v}. An age is a whole number of years, or 0 for none.`);
    }
  };
  const within = (
    v: number | null | undefined,
    low: number,
    high: number,
    path: string,
    what: string,
  ) => {
    if (v != null && !(v >= low && v <= high)) {
      refuse(path, `${what} is ${v}. It must be from ${low} to ${high}.`);
    }
  };
  /**
   * A yearly rate of growth or return, as a fraction. Minus 100% or worse
   * leaves nothing, or less than nothing, after one year; the engine would
   * compound it into figures that change sign.
   */
  const rate = (v: number | null | undefined, path: string, what: string) => {
    if (v != null && !(v > -1)) {
      refuse(
        path,
        `${what} is ${v}, which is a loss of everything or more in a year. Rates are fractions: 0.02 is 2%.`,
      );
    }
  };
  const contribution = (c: Fact<PlanContribution>, path: string, what: string) => {
    const v = factValue(c);
    if (!v) return;
    if (v.basis === "amount") entered(v.amount, path, what);
    else within(factValue(v.percent), 0, 100, path, `${what}, as a percent of pay,`);
  };

  for (const p of profile.people) {
    const path = `people[${p.id}]`;
    if (p.retirement.status === "planned") {
      age(p.retirement.age, `${path}.retirement.age`, "The retirement age");
    }
    if (p.survivorScenario.modelled === true) {
      age(p.survivorScenario.deathAge, `${path}.survivorScenario.deathAge`, "The death age");
    }
    for (const name of ["cpp", "oas"] as const) {
      entered(
        p[name].entitlementAt65,
        `${path}.${name}.entitlementAt65`,
        `The ${name.toUpperCase()} entitlement`,
      );
      within(
        factValue(p[name].startAge),
        1,
        OLDEST,
        `${path}.${name}.startAge`,
        `The ${name.toUpperCase()} start age`,
      );
    }
    amount(
      factValue(p.room.pensionAdjustment.amount),
      `${path}.room.pensionAdjustment`,
      "The pension adjustment",
    );
  }

  for (const e of profile.employment.items) {
    entered(e.grossPay, `employment[${e.id}].grossPay`, "Gross pay");
  }

  for (const w of profile.pensions.items) {
    const path = `pensions[${w.id}]`;
    if (w.kind === "defined_benefit") {
      entered(w.pension, `${path}.pension`, "The pension");
      age(w.atAge, `${path}.atAge`, "The pension's start age");
      if (w.bridge) {
        entered(w.bridge.amount, `${path}.bridge.amount`, "The bridge");
        age(w.bridge.endAge, `${path}.bridge.endAge`, "The bridge's end age");
      }
      const form = factValue(w.survivorForm);
      if (form) {
        if (form.kind === "joint_and_survivor") {
          within(form.survivorPercent, 0, 100, `${path}.survivorForm`, "The survivor's percentage");
        }
        amount(form.guaranteeYears, `${path}.survivorForm`, "The guarantee period");
      }
      contribution(w.memberContribution, `${path}.memberContribution`, "The member's contribution");
    } else {
      contribution(
        w.employeeContribution,
        `${path}.employeeContribution`,
        "The member's contribution",
      );
      contribution(
        w.employerContribution,
        `${path}.employerContribution`,
        "The employer's contribution",
      );
      const formula = w.matching ? factValue(w.matching) : null;
      if (formula) {
        amount(factValue(formula.matchRate), `${path}.matching`, "The match rate");
        within(
          factValue(formula.capPercentOfPay),
          0,
          100,
          `${path}.matching`,
          "The matching cap, as a percent of pay,",
        );
        amount(factValue(formula.vestingYears), `${path}.matching`, "The vesting period");
      }
    }
  }

  for (const a of profile.accounts.items) {
    const path = `accounts[${a.id}]`;
    amount(factValue(a.balance), `${path}.balance`, "The balance");
    amount(factValue(a.costBase), `${path}.costBase`, "The cost base");
    for (const key of ["contributions", "scheduledWithdrawals"] as const) {
      const flow = a[key];
      if (!flow) continue;
      const what = key === "contributions" ? "contributions" : "withdrawals";
      entered(flow.amount, `${path}.${key}.amount`, `The ${what}`);
      age(flow.fromAge, `${path}.${key}.fromAge`, `The start age of the ${what}`);
      age(flow.toAge, `${path}.${key}.toAge`, `The end age of the ${what}`);
    }
    const m = a.model;
    within(m.equityPercent, 0, 100, `${path}.model.equityPercent`, "The equity percentage");
    within(m.unlockPercent, 0, 100, `${path}.model.unlockPercent`, "The unlocking percentage");
    modelAge(m.conversionAge, `${path}.model.conversionAge`, "The conversion age");
    for (const part of ["int", "div", "cg"] as const) {
      within(m.returnMix[part], 0, 1, `${path}.model.returnMix`, "A share of the return mix");
    }
    rate(m.returnOverride, `${path}.model.returnOverride`, "The account's own return");
    // The engine reads a distribution yield below zero as none at all.
    for (const part of ["interest", "eligDiv", "cgDist", "roc"] as const) {
      amount(m.yields?.[part], `${path}.model.yields`, "A distribution yield");
    }
  }

  for (const d of profile.debts.items) {
    const path = `debts[${d.id}]`;
    amount(factValue(d.balance), `${path}.balance`, "The debt's balance");
    // Stored as a fraction: 0.05 is five percent. A figure above 1 is a
    // percentage entered where a fraction belongs.
    within(factValue(d.rate), 0, 1, `${path}.rate`, "The interest rate, as a fraction,");
    entered(d.payment, `${path}.payment`, "The debt's payment");
  }

  for (const r of profile.realProperty.items) {
    const path = `realProperty[${r.id}]`;
    amount(factValue(r.value), `${path}.value`, "The property's value");
    amount(factValue(r.costBase), `${path}.costBase`, "The property's cost base");
    const m = r.model;
    rate(m.appreciation, `${path}.model.appreciation`, "The property's appreciation");
    modelAge(m.saleAge, `${path}.model.saleAge`, "The sale age");
    modelAge(m.downsizeAge, `${path}.model.downsizeAge`, "The downsizing age");
    modelAge(m.buyAge, `${path}.model.buyAge`, "The purchase age");
    within(m.downsizePercent, 0, 100, `${path}.model.downsizePercent`, "The downsizing percentage");
    amount(m.buyCost, `${path}.model.buyCost`, "The purchase cost");
    amount(m.sellCost, `${path}.model.sellCost`, "The selling cost");
  }

  for (const e of profile.plannedExpenses.items) {
    entered(e.amount, `plannedExpenses[${e.id}].amount`, "The expense");
    age(e.at.age, `plannedExpenses[${e.id}].at.age`, "The age of the expense");
  }

  for (const o of profile.otherIncome.items) {
    const path = `otherIncome[${o.id}]`;
    entered(o.amount, `${path}.amount`, "The income");
    // 0 is a statement here, not a missing age: a start age of 0 is an income
    // already being paid, and an end age of 0 is one that never stops. The
    // engine reads both that way, and existing plans record them so.
    modelAge(factValue(o.startAge), `${path}.startAge`, "The income's start age");
    modelAge(factValue(o.endAge), `${path}.endAge`, "The income's end age");
  }

  for (const w of profile.windfalls.items) {
    entered(w.amount, `windfalls[${w.id}].amount`, "The windfall");
    age(w.at.age, `windfalls[${w.id}].at.age`, "The age of the windfall");
  }

  entered(profile.spending.retirementTarget, "spending.retirementTarget", "Retirement spending");
  entered(profile.spending.current, "spending.current", "Current spending");

  const pl = profile.planning;
  if (!(Number.isInteger(pl.endAge) && pl.endAge >= 1 && pl.endAge <= OLDEST)) {
    refuse(
      "planning.endAge",
      `The plan's end age is ${pl.endAge}. An age is a whole number of years from 1 to ${OLDEST}.`,
    );
  } else if (primaryAge != null && pl.endAge < primaryAge) {
    // Ending at the person's present age is a plan of one year, which the
    // engine projects. Ending before it leaves no year at all.
    refuse(
      "planning.endAge",
      `The plan ends at age ${pl.endAge} and the primary person is already ${primaryAge}, so there would be no year to project.`,
    );
  }
  within(pl.survivorPensionShare, 0, 1, "planning.survivorPensionShare", "The survivor's share");
  if (!Number.isInteger(pl.taxYear)) {
    refuse("planning.taxYear", `The plan's tax year is ${pl.taxYear}. A year is a whole number.`);
  }
  rate(pl.inflation, "planning.inflation", "Inflation");
  rate(pl.eqRet, "planning.eqRet", "The equity return");
  rate(pl.fiRet, "planning.fiRet", "The fixed-income return");
  if (!ENGINE_STRATEGIES.includes(pl.strategy)) {
    refuse(
      "planning.strategy",
      `The withdrawal strategy is recorded as "${String(pl.strategy)}", which is not one the engine has (${ENGINE_STRATEGIES.join(", ")}).`,
    );
  }
  for (const key of ["fedBPA", "provBPA", "oasThresh", "lifRate"] as const) {
    amount(pl.taxOverrides[key], `planning.taxOverrides.${key}`, "A statutory override");
  }

  return issues;
}
