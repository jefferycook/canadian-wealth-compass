/**
 * Issue #131 step 1: the first-year surplus.
 *
 * `projection()` adds the year's debt payments (`liabPay`) to the cash the
 * household must fund (`spendTarget`). The surplus shown to the client must
 * therefore deduct them too; otherwise a household with a mortgage is told it
 * has money left over that is already committed to its lender.
 */

import { describe, expect, it } from "vitest";

import { normalizeDraft } from "../draft";
import { runPlan } from "../engine";
import { cashflowView } from "../levers";
import { debt, workingHousehold } from "./optimize.fixtures";

const START = { startYear: 2026 };

describe("first-year surplus (issue #131 step 1)", () => {
  it("deducts the year's debt payments, matching projection()", () => {
    const inputs = normalizeDraft(
      workingHousehold({
        liabilities: [debt("mortgage", 200000, 0.05, 18000), debt("car", 12000, 0.07, 4800)],
      }),
    );
    const P = runPlan(inputs, START);
    const r = P.rows[0]!;
    const view = cashflowView(inputs, P);

    // The projection's own funding identity for the first year (no draws,
    // no one-off flows in this fixture): spendTarget = spend + contributions
    // + debt payments.
    expect(r.liabPay).toBe(22800);
    expect(Math.round(r.spendTarget)).toBe(50000 + Math.round(r.contribTotal) + 22800);

    expect(view.surplus).toBe(Math.round(r.afterTax) - 50000 - Math.round(r.contribTotal) - 22800);
    // ...which is what the projection itself leaves over in year one.
    expect(view.surplus).toBe(Math.round(r.afterTax - r.spendTarget));
    expect(view.debtPayments).toBe(22800);
  });

  it("is unchanged for a plan without debts", () => {
    const inputs = normalizeDraft(workingHousehold());
    const P = runPlan(inputs, START);
    const r = P.rows[0]!;
    const view = cashflowView(inputs, P);
    expect(view.surplus).toBe(Math.round(r.afterTax) - 50000 - Math.round(r.contribTotal));
    expect(view.debtPayments).toBe(0);
  });
});
