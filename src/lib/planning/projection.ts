/**
 * The year-by-year retirement projection engine.
 *
 * This is the heart of the tool, ported from the original with one structural
 * change: it takes a typed `PlanInputs` object instead of reading the DOM.
 * That inversion is what makes the engine testable, storable and reusable for
 * scenarios. The financial logic itself is unchanged.
 *
 * Each simulated year, in order:
 *   1. Roll a deceased spouse's accounts to the survivor
 *   2. Unlock eligible locked-in money into an RRSP
 *   3. Compute guaranteed income (CPP, OAS, pensions, bridge, survivor benefits)
 *   4. Grow accounts and accrue non-registered yield
 *   5. Apply contributions and lump-sum inflows
 *   6. Take mandatory RRIF/LIF minimums, then scheduled withdrawals
 *   7. Appreciate hard assets; handle downsizes and sales
 *   8. Accrue liability interest and apply payments
 *   9. Solve for the discretionary draw that meets the after-tax spending target
 */

import { cppFactor, cppS58SurvivorForYear, cppSurvivorBenefit, oasFactor } from "./benefits";
import {
  lifMaximumFor,
  maxUnlockPctAtAge,
  rrifMinFactor,
  tryUnlockRule,
} from "./registered";
import {
  applyDistributionsToAcb,
  decomposeReturn,
  resolveYields,
} from "./nonreg";
import {
  approxMarginal,
  employeePayrollPremiums,
  enhancedCppDeduction,
  householdTax,
  payrollCreditBase,
  payrollPremiumTotal,
} from "./tax";
import {
  getPayrollPremiumYear,
  getTaxYear,
  indexationFactor,
  LATEST_TAX_YEAR,
  type TaxYear,
} from "./taxYears";
import { strategyOrder } from "./strategy";
import {
  bridgeIsPensionEligible,
  PAYROLL_PREMIUM_LIMITATIONS,
  PENSION_CONTRIBUTION_LIMITATIONS,
  type PensionContributionRowEntry,
  type EmployeePayrollPremiums,
  type PayrollPremiumRowEntry,
  type PayrollUnsupportedCode,
} from "./types";
import {
  PersonRoomLedger,
  spousalRrspDisclosure,
  type PersonRoomYear,
} from "./room";

import {
  ComponentDisclosureCollector,
  ComponentStatusTracker,
  componentStatusSource,
  lockedInStatusSource,
  recordComponentStatusUse,
  worstValidity,
  validityFromComponents,
} from "./types";

/**
 * The account types step 2 accepts as an unlock source. Exported so a test can
 * pin the list: widening it later must fail loudly rather than silently
 * bypassing the `wasLifBeforeTransfer` provenance check below.
 */
export const UNLOCK_SOURCE_TYPES = ["LIRA", "DCPP", "LIF"] as const;

/** E2-1 invariant: true only when an actual post-transfer balance is too small. */
export function transferUnderRetained(
  retainedBalance: number,
  requiredRetention: number,
): boolean {
  return retainedBalance + 1e-6 < requiredRetention;
}

/**
 * Proven RRIF/LIF provenance at the transfer point. Derived age status is not
 * enough: an intake LIRA/DCPP already past conversion remains ambiguous.
 */
export function isProvenTransferringRrif(
  preTransferType: AccountType,
  establishedOff: number | undefined,
  currentOff: number,
): boolean {
  return (
    preTransferType === "LIF" ||
    ((preTransferType === "LIRA" || preTransferType === "DCPP") &&
      establishedOff != null &&
      establishedOff < currentOff)
  );
}


import type {

  AccountInput,
  AccountType,
  CppSurvivorS58RowEntry,
  IncomeComponents,

  PersonInput,
  PlanInputs,
  ProjectionOverride,
  ProjectionResult,
  ProjectionRow,
  ResultValidity,
  TaxSettings,
  ValidityReason,
  WorkingAccount,
  WorkingAsset,
} from "./types";

/** Deduplicate validity reasons by `code`, preserving first-seen order. */
function dedupeReasons(reasons: ValidityReason[]): ValidityReason[] {
  const seen = new Set<string>();
  const out: ValidityReason[] = [];
  for (const r of reasons) {
    if (seen.has(r.code)) continue;
    seen.add(r.code);
    out.push(r);
  }
  return out;
}


/** Resolve an account's blended expected return from its equity allocation. */
function accountReturn(a: AccountInput, eqRet: number, fiRet: number): number {
  if (a.retOverride != null && Number.isFinite(a.retOverride)) return a.retOverride;
  const eq = Math.max(0, Math.min(100, a.eq)) / 100;
  return eq * eqRet + (1 - eq) * fiRet;
}

/** Whether the plan is a two-person household. */
export function isCouple(inputs: PlanInputs): boolean {
  return inputs.planType !== "single" && inputs.people.length > 1;
}

/**
 * Married and common-law partners are spouses for pension income splitting and
 * for the CPP survivor's pension. "Partners" get neither.
 */
export function spousalRights(inputs: PlanInputs): {
  couple: boolean;
  canSplit: boolean;
  cppSurvEligible: boolean;
} {
  const couple = isCouple(inputs);
  const spousal = couple && inputs.planType !== "partners";
  return { couple, canSplit: spousal, cppSurvEligible: spousal };
}

export function projection(
  inputs: PlanInputs,
  override: ProjectionOverride = {},
): ProjectionResult {
  // Batch 0D: the indexation rate defaults to the plan's inflation assumption
  // and is overridable per plan. Published tax years are never indexed.
  const idxRate =
    inputs.indexationRate != null && Number.isFinite(inputs.indexationRate)
      ? inputs.indexationRate
      : inputs.inflation;
  const ty: TaxYear = getTaxYear(inputs.taxYear, idxRate);
  const goalSaves =
    override.goalSaves ?? (override.goalSave ? [override.goalSave] : []);
  const extraDebtPayments = override.extraDebtPayments ?? [];

  const infl = inputs.inflation;
  const provinceKey = inputs.tax.provinceKey;
  const spend0 =
    override.spendSet != null
      ? override.spendSet
      : inputs.spendNeed + (override.spendAdj ?? 0);
  const fiRetGlobal = inputs.fiRet;
  // Spending while still working. Null means the client never told us, so the
  // retirement figure is used for every year, as it always was.
  const curSpend0 =
    inputs.currentSpend != null
      ? Math.max(0, inputs.currentSpend + (override.currentSpendAdj ?? 0))
      : null;
  const shocks = override.shocks ?? [];
  const strategy = override.strategy ?? inputs.strategy;
  const opts = inputs.tax;

  const { couple, canSplit, cppSurvEligible } = spousalRights(inputs);

  // Deep-copy people so scenario hooks and the run itself cannot mutate inputs.
  const people: PersonInput[] = inputs.people
    .slice(0, couple ? 2 : 1)
    .map((p) => ({
      ...p,
      cpp: { ...p.cpp },
      oas: { ...p.oas },
      pen: { ...p.pen },
      bridge: { ...p.bridge },
      deathAge: couple ? p.deathAge : 0,
    }));

  if (override.retAdj) {
    for (const p of people) {
      if (p.retAge < 900) p.retAge = Math.max(p.curAge, p.retAge + override.retAdj);
    }
  }
  override.mods?.(people);

  const pIndex: Record<string, number> = {};
  people.forEach((p, i) => {
    pIndex[p.id] = i;
  });

  const accts: WorkingAccount[] = inputs.accounts.map((a) => {
    // Saved-plan compatibility (Batch 0C): the retired one-shot `_split`
    // boolean becomes a cumulative unlocked fraction. `true` means the
    // account's previous unlock percentage was already taken (1.0 when the
    // percentage is not recoverable); absent/false means nothing is unlocked.
    const legacySplit = (a as AccountInput & { _split?: boolean })._split === true;
    const unlockedFraction = legacySplit
      ? a.unlock > 0
        ? Math.min(1, a.unlock / 100)
        : 1
      : 0;
    return {
      ...a,
      mix: { ...a.mix },
      ret: accountReturn(a, inputs.eqRet, inputs.fiRet),
      owner: couple && (a.owner === "B" || a.owner === "JOINT") ? a.owner : "A",
      unlockedFraction,
    };
  });
  override.acctMod?.(accts);

  /**
   * R-3 / ITA s.146.3(1): the minimum amount for "the year in which the fund
   * was entered into" is a nil amount. Establishment is a question of
   * provenance, not of year offset.
   *
   * An account in this set was present when the projection began, so it was
   * entered into in some earlier calendar year: it never receives the
   * establishment-year exemption at off 0. Only a genuine transition into RRIF
   * status DURING the projection can establish it. An account NOT in this set
   * was created during the run (an unlock destination) and establishes in its
   * creation year, including off 0.
   */
  const initialAccountIds = new Set(inputs.accounts.map((a) => a.id));
  /**
   * R-3: the account TYPE as entered at intake. Step 2 mutates a converting
   * LIRA to `LIF` before step 6a runs, so the working type cannot be used to
   * decide whether an account's start is ambiguous.
   */
  const initialAccountType: Record<string, AccountType> = Object.fromEntries(
    inputs.accounts.map((a) => [a.id, a.type]),
  );

  /** R-3: account id -> the `off` in which it was entered into, if during this run. */
  const establishedAtOff: Record<string, number> = {};
  /**
   * R-3: accounts that were already in RRIF status at off 0. They pre-date the
   * projection, so the transition test must never fire for them later.
   */
  const preExistingRrif = new Set<string>();



  /** Owner index into the people/P arrays. */
  const oi = (a: WorkingAccount) => pIndex[a.owner] ?? 0;
  /**
   * Issue #149: the member of each defined-contribution pension account, fixed
   * when the projection begins. At a death the account's owner becomes the
   * survivor (step 1), but the survivor is not a member of the deceased's
   * plan: neither an employer contribution nor a pension deduction may follow
   * the account to them.
   */
  const dcppMemberOf: Record<string, number> = Object.fromEntries(
    accts.filter((a) => a.type === "DCPP").map((a) => [a.id, oi(a)]),
  );

  /**
   * Joint non-registered accounts split taxable income 50/50 between spouses;
   * everything else belongs to a single owner.
   */
  const splitOf = (a: WorkingAccount): [number, number][] =>
    a.type === "NONREG" && a.owner === "JOINT" && couple && people.length === 2
      ? [
          [0, 0.5],
          [1, 0.5],
        ]
      : [[pIndex[a.owner] ?? 0, 1]];

  /** RRSP converts to a RRIF by 71; LIRA/DC convert to a LIF at retirement. */
  const convAgeOf = (a: WorkingAccount) =>
    a.conv > 0
      ? a.conv
      : a.type === "RRSP"
        ? 71
        : people[pIndex[a.owner] ?? 0]!.retAge || 71;

  const isPreConversionLocked = (a: WorkingAccount, age: number) =>
    (a.type === "LIRA" || a.type === "DCPP") && age < convAgeOf(a);

  const expenses = inputs.expenses;
  const otherInc = inputs.otherIncome;
  const lumps = inputs.lumpSums;
  const assets: WorkingAsset[] = inputs.hardAssets.map((a) => ({
    ...a,
    sold: false,
  }));
  override.assetMod?.(assets);
  const liabs = inputs.liabilities.map((l) => ({ ...l }));
  // Issue #131: the tax calculation does not model deductible interest. A run
  // that is asked to make an extra payment on a debt not stated as
  // non-deductible engages the registered component in every year, whether or
  // not a payment ends up being made in a given year, so the basis of a
  // comparison never turns on a rate or a timing detail. It travels with the
  // run to every consumer (the evaluation core and any scenario surface)
  // through the ordinary advice gate. `interestDeductible` is read nowhere
  // else. With no extra payments this is false and the run is unchanged.
  const deductibleDebtTargeted = extraDebtPayments.some((xp) => {
    const target = liabs[xp.liabilityIndex];
    return xp.amt > 0 && target != null && target.interestDeductible !== false;
  });

  const curAgeA = people[0]!.curAge;
  const endAge = inputs.endAge;
  // PR-1: explicit start year when supplied; otherwise the calendar year, as
  // before. Only the override path is reproducible under a mocked clock.
  const startYear = override.startYear ?? new Date().getFullYear();

  /* --- Batch 0B: per-person TFSA / RRSP room ledgers --- */
  const ledgers = people.map(
    (p) =>
      new PersonRoomLedger(p, {
        planStartYear: startYear,
        inflation: infl,
        // Membership in a workplace plan means a pension adjustment consumes
        // RRSP room; PA is never silently assumed to be zero. A LIRA is NOT
        // evidence of membership — it is locked-in money from a FORMER
        // employer, and by itself implies no current-year PA.
        // LIMITATION: the input model records a DB pension amount and an
        // employer DC account, but has no explicit "currently a member of a
        // registered pension plan" flag, so a DB pension entitlement that has
        // already stopped accruing is still treated as membership here.
        pensionMember:
          p.pen.amt > 0 || accts.some((a) => a.owner === p.id && a.type === "DCPP"),

      }),
  );
  const roomDisclosures = new Set<string>();
  /** Batch 0C locked-in disclosures (withheld / approximate), point-of-use. */
  const lockedInDisclosures = new ComponentDisclosureCollector();
  const taxYearDisclosures = new ComponentDisclosureCollector();
  const nonregDisclosures = new Set<string>();
  /** Issue #129: payroll-premium limitations and unsupported-case reasons. */
  const payrollDisclosures = new Set<string>();
  /** Issue #149: pension-contribution limitations and named reasons. */
  const pensionDisclosures = new Set<string>();
  /** The most recent closed year of each person's ledger. */
  let lastClosedRoom: PersonRoomYear[] = [];
  const roomValidationErrors = ledgers.flatMap((l) => l.validationErrors);

  const rows: ProjectionRow[] = [];
  /** VALID-1: validity carried forward from the previous year's closing state. */
  let carriedValidity: ResultValidity = "OK";
  const carriedReasons: ValidityReason[] = [];
  /** VALID-2: registry-backed union of every component engaged in the run. */
  const runComponentTracker = new ComponentStatusTracker();

  // Whether the household has ever held investable assets. A plan that starts
  // with nothing invested cannot "run out" of investments — that is an intake
  // state, not a failure.
  let everHadPortfolio = accts.reduce((s, a) => s + Math.max(0, a.bal), 0) > 1;


  for (let off = 0; off <= endAge - curAgeA; off++) {
    const rowComponentTracker = new ComponentStatusTracker();
    const yr = startYear + off;
    const infFac = Math.pow(1 + infl, off);
    // Batch 0D: statutory amounts are indexed past the last published table
    // rather than frozen, so a flat-real income does not drift into higher
    // brackets over a 30-year projection.
    const tyY = getTaxYear(yr, idxRate);
    const idxFac = indexationFactor(LATEST_TAX_YEAR, yr, idxRate);
    // The client's own statutory overrides (BPA, OAS threshold) are amounts
    // that index in law, so they index with the table they were taken from.
    const optsY: TaxSettings =
      idxFac === 1
        ? opts
        : {
            ...opts,
            fedBPA: opts.fedBPA * idxFac,
            provBPA: opts.provBPA * idxFac,
            oasThresh: opts.oasThresh * idxFac,
          };
    if (tyY.derivedFrom != null) {
      taxYearDisclosures.addForStatus(
        rowComponentTracker,
        runComponentTracker,
        componentStatusSource("taxYear.derived"),
        true,
        `Tax years after ${tyY.derivedFrom} are indexed from the published ${tyY.derivedFrom} table at ${(idxRate * 100).toFixed(1)}% per year (APPROXIMATE): brackets, personal amounts, the age and pension amounts and the OAS recovery threshold. Published years are exact.`,
      );
    }
    const ages = people.map((p) => p.curAge + off);
    const alive = people.map((p) => !(p.deathAge > 0 && p.curAge + off >= p.deathAge));

    /**
     * R-2 / ITA s.146.3(1) "minimum amount": the minimum is the prescribed
     * factor times the fair market value of the property held by the fund **at
     * the beginning of the year**, not the value after that year's growth,
     * contributions or transfers. FSRA's LIF maximum takes the same
     * beginning-of-year balance for its balance-based limb.
     *
     * Snapshotted here, before the spousal rollover and before any unlock, so
     * it is genuinely the opening value. An account created later in the year
     * has no entry, which is correct: it has no beginning-of-year FMV and, by
     * R-3, no minimum amount for that year either.
     */
    const beginBal: Record<string, number> = {};
    for (const a of accts) beginBal[a.id] = a.bal;
    /** E2-1: a transfer was under-retained at the transfer point this year. */
    let transferRetentionThisRow = false;


    /* --- 1. Spousal rollover at the year of passing (tax-free) --- */
    let deathBenefit = 0;
    if (couple) {
      people.forEach((p, i) => {
        if (p.deathAge > 0 && p.curAge + off === p.deathAge) {
          if (cppSurvEligible && p.cpp.amt > 0) deathBenefit += tyY.cppDeathBenefit;
          const survId = people[(i + 1) % 2]!.id;
          // The deceased's accounts roll to the survivor; joint accounts pass
          // wholly by right of survivorship.
          for (const a of accts) {
            if (a.owner === p.id || a.owner === "JOINT") a.owner = survId;
          }
        }
      });
    }

    /* --- 2. LIRA/LIF unlock, governed by the money's pension jurisdiction --- */
    // Batch 0C: entitlements are SEQUENTIAL. Each year every locked-in account
    // is re-evaluated against the age-appropriate maximum and only the
    // incremental fraction is moved, so Manitoba's 50%-at-55 and its
    // balance-at-65 are both available to the same client.
    for (const a of [...accts]) {
      if (!(UNLOCK_SOURCE_TYPES as readonly string[]).includes(a.type)) continue;
      // s.146.3(2)(e.1) binds a transferring RRIF. Proven provenance is either
      // an explicit pre-transfer LIF or a LIRA/DCPP genuinely established in a
      // PRIOR projection year. Do NOT use isRRIFnow(): derived age status would
      // misclassify an already-converted intake account whose establishment
      // date and actual arrangement type are ambiguous (R2-12).
      const wasTransferringRrif = isProvenTransferringRrif(
        a.type,
        establishedAtOff[a.id],
        off,
      );
      const requestedUnlock = override.unlockAll ?? a.unlock ?? 0;
      const jr = tryUnlockRule(a.juris);
      if (jr) {
        recordComponentStatusUse(
          rowComponentTracker,
          runComponentTracker,
          lockedInStatusSource("unlockEntitlement", jr.unlockEntitlement.status),
          false,
        );
        recordComponentStatusUse(
          rowComponentTracker,
          runComponentTracker,
          lockedInStatusSource("destinationVehicle", jr.destinationVehicle.status),
          false,
        );
      }

      // No silent Ontario default. An unknown jurisdiction, or one whose
      // unlocking entitlement is UNSUPPORTED, has its unlock WITHHELD — the
      // rest of the client's projection and tax are unaffected (§13.2a).
      if (!jr || jr.unlockEntitlement.status === "UNSUPPORTED") {
        if (requestedUnlock > 0) {
          lockedInDisclosures.addForStatus(
            rowComponentTracker,
            runComponentTracker,
            lockedInStatusSource("unlockEntitlement", "UNSUPPORTED"),
            true,
            `Pension jurisdiction ${a.juris ?? "(not specified)"} is not yet supported: unlocking for "${
              a.name || a.type
            }" is withheld. No other jurisdiction's rule is substituted.`,
          );
        }
        continue;
      }
      const idx = pIndex[a.owner] ?? 0;
      const ageNow = people[idx]!.curAge + off;
      const maxPct = maxUnlockPctAtAge(jr, ageNow);
      if (maxPct <= 0) continue;
      const desired = requestedUnlock;
      if (desired <= 0) continue;
      // Cumulative target fraction of the ORIGINAL locked-in money.
      const target = Math.min(desired, maxPct) / 100;
      const already = a.unlockedFraction ?? 0;
      if (target <= already + 1e-9) continue;
      const uAge =
        a.type === "LIF"
          ? Math.max(jr.partialMinAge, people[idx]!.curAge)
          : Math.max(jr.partialMinAge, convAgeOf(a));
      if (ageNow < uAge) continue;

      // The incremental share is taken from what remains locked. Moving from
      // `already` to `target` of the original balance means taking
      // (target - already) / (1 - already) of the CURRENT locked balance.
      const remainingFrac = Math.max(0, 1 - already);
      const takeFrac =
        remainingFrac <= 1e-9 ? 0 : Math.min(1, (target - already) / remainingFrac);
      const requestedMove = a.bal * takeFrac;
      // E2-1 / ITA s.146.3(2)(e.1): a proven transferring RRIF must retain the
      // minimum struck on its opening FMV. Provenance comes from an explicit
      // LIF or prior in-projection establishment; a current-year transition has
      // a nil minimum, and ambiguous intake status is not inferred from age.
      const minimumToRetain = wasTransferringRrif
        ? (beginBal[a.id] ?? 0) * (rrifMinFactor(ageNow) / 100)
        : 0;
      const transferable = Math.max(0, a.bal - minimumToRetain);
      const moved = Math.min(requestedMove, transferable);
      const retentionCapped = moved + 1e-9 < requestedMove;
      if (moved <= 0.01) {
        // A retention cap may prevent even a dust transfer. Do not consume the
        // entitlement unless the requested incremental transfer was completed.
        if (!retentionCapped) a.unlockedFraction = target;
        continue;
      }
      const balanceBeforeMove = a.bal;
      a.bal -= moved;
      // ITA s.146.3(2)(e.1)/(e.2): sufficiency is tested immediately after the
      // transfer, on the assumption that retained property does not later
      // decline. A step-4 market loss must not retroactively fail this test.
      if (wasTransferringRrif && transferUnderRetained(a.bal, minimumToRetain)) {
        transferRetentionThisRow = true;
      }
      // Record only the share actually moved. If minimum retention caps a full
      // unlock, later years must be able to transfer residual property left by
      // post-transfer growth after the retained minimum is paid.
      a.unlockedFraction = Math.min(
        target,
        already + (moved / balanceBeforeMove) * remainingFrac,
      );
      // §13.2 — an APPROXIMATE component must be flagged wherever the number
      // it produces is displayed. The entitlement drives HOW MUCH moves, so it
      // needs its own disclosure, not just the destination vehicle.
      if (jr.unlockEntitlement.status === "APPROXIMATE") {
        lockedInDisclosures.addForStatus(
          rowComponentTracker,
          runComponentTracker,
          lockedInStatusSource("unlockEntitlement", jr.unlockEntitlement.status),
          true,
          `${jr.name}: the unlocking percentage (${jr.partialPct}%) and minimum age (${jr.partialMinAge}) are carried from the original engine and have not been confirmed with the regulator. Confirm the amount shown with your plan administrator before relying on it.`,
        );
      }
      if (jr.destinationVehicle.status !== "VERIFIED") {
        lockedInDisclosures.addForStatus(
          rowComponentTracker,
          runComponentTracker,
          lockedInStatusSource("destinationVehicle", jr.destinationVehicle.status),
          true,
          `${jr.name}: the destination vehicle for unlocked locked-in money is modelled as an ${jr.destinationType} but has not been verified against the regulator.`,
        );
      }
      const dest = accts.find((d) => d.id === a._unlockDestId);
      if (dest) {
        dest.bal += moved;
        dest.acb += moved;
      } else {
        const destId = a.id + "_unlk";
        a._unlockDestId = destId;
        accts.push({
          id: destId,
          name:
            (a.name || "LIRA") +
            (jr.destinationType === "PRRIF"
              ? " (unlocked\u2192PRRIF)"
              : " (unlocked\u2192RRSP)"),
          type: jr.destinationType,
          owner: a.owner,
          bal: moved,
          acb: moved,
          ret: a.ret,
          eq: a.eq,
          mix: a.mix ?? { int: 0.25, div: 0.25, cg: 0.5 },
          juris: a.juris,
          conv: 0,
          unlock: 0,
          contrib: 0,
          contribEnd: 0,
          wd: 0,
          wdStart: 0,
          wdEnd: 0,
          unlockedFraction: 0,
        });
      }
      if (a.type !== "LIF") a.type = "LIF"; // the still-locked remainder
    }

    /**
     * CPP-1: set when the s.58 survivor calculation participates in this row,
     * including when the result is exactly zero. A zero is a result.
     */
    let survivorRuleEngagedThisRow = false;
    /**
     * CPP-5 (issue #98): per-survivor s.58(2) outcome. Populated only when a
     * spouse supplied a CPP component record; a plan without one leaves it
     * empty and the row carries no `cppSurvivorS58` key at all.
     */
    const s58Entries: CppSurvivorS58RowEntry[] = [];
    let s58ComponentPathThisRow = false;
    let s58FallbackThisRow = false;

    /* --- 3. Raw per-person guaranteed income, as if alive --- */
    const raw = people.map((p, i) => {
      const age = ages[i]!;
      // Amounts are entered as the age-65 entitlement and adjusted for start age.
      const rawCpp =
        age >= p.cpp.age
          ? p.cpp.amt * cppFactor(p.cpp.age) * Math.pow(1 + infl, age - p.cpp.age)
          : 0;
      // CPP Act s.58(2)(c)(i)(B)(II): the survivor's corresponding retirement-pension
      // portion enters WITHOUT regard to s.46(3)-(6) — that is, without the early/late
      // commencement adjustment — and is then indexed under s.45(2). `rawCpp` carries
      // cppFactor() and a commencement-relative index basis, so it must not be used
      // here. Do not "simplify" this back to rawCpp.
      const survOwnCppForS58 =
        age >= p.cpp.age && p.cpp.amt > 0 ? p.cpp.amt * infFac : 0;
      let rawOas = 0;
      if (age >= p.oas.age) {
        let base = p.oas.amt * oasFactor(p.oas.age); // deferral bonus
        if (age >= 75) base *= 1.1; // 10% boost at 75+
        rawOas = base * Math.pow(1 + infl, age - p.oas.age);
      }
      const rawPen =
        age >= p.pen.age ? p.pen.amt * Math.pow(1 + infl, age - p.pen.age) : 0;
      const base65 = p.cpp.amt * infFac; // survivor-benefit basis
      const employInc = age < (p.retAge || 999) ? p.employ * infFac : 0;
      // Bridge benefit runs from retirement until it ends, usually at 65.
      const bridgeInc =
        p.bridge && p.bridge.amt > 0 && age >= (p.retAge || 999) && age < (p.bridge.end || 65)
          ? p.bridge.amt * infFac
          : 0;
      return {
        rawCpp,
        survOwnCppForS58,
        rawOas,
        rawPen,
        base65,
        employInc,
        bridgeInc,
      };
    });

    interface Accum {
      age: number;
      cppInc: number;
      oasFull: number;
      penInc: number;
      employInc: number;
      bridgeInc: number;
      nonregInterest: number;
      nonregDiv: number;
      /** Batch 0D: capital-gains distributions (T3/T5008), before inclusion. */
      nonregCgDist: number;
      /** Batch 0D: gain realized because ROC drove the ACB through zero. */
      nonregRocGain: number;
      /** Mandatory RRIF/LIF minimums. Always RRIF-status cash by construction. */
      mandatoryTaxable: number;
      /** Scheduled withdrawals from accounts in RRIF/LIF status this year. */
      schedRrifCash: number;
      /** Scheduled registered withdrawals that are NOT RRIF-status (plain RRSP, etc.). */
      schedRrspCash: number;

      schedTfsaCash: number;
      schedNonregCash: number;
      schedNonregGain: number;
    }

    // A deceased person has no personal income. The survivor keeps a share of
    // the deceased's DB pension and the CPP survivor's pension; OAS ends.
    const P: Accum[] = people.map((_p, i) => {
      const base: Accum = {
        age: ages[i]!,
        cppInc: 0,
        oasFull: 0,
        penInc: 0,
        employInc: 0,
        bridgeInc: 0,
        nonregInterest: 0,
        nonregDiv: 0,
        nonregCgDist: 0,
        nonregRocGain: 0,
        mandatoryTaxable: 0,
        schedRrifCash: 0,
        schedRrspCash: 0,

        schedTfsaCash: 0,
        schedNonregCash: 0,
        schedNonregGain: 0,
      };
      if (!alive[i]) return base;
      let cppInc = raw[i]!.rawCpp;
      let penInc = raw[i]!.rawPen;
      if (couple) {
        const j = (i + 1) % 2;
        if (!alive[j]) {
          if (cppSurvEligible) {
            // CPP-5 (issue #98): the component-level s.58(2) path is tried
            // ONLY when a spouse supplied an explicit component record. In
            // every other case, and whenever it declines a case, the legacy
            // calculation below runs exactly as before.
            const s58 =
              people[i]!.cppComponents != null || people[j]!.cppComponents != null
                ? cppS58SurvivorForYear({
                    survivor: people[i]!,
                    deceased: people[j]!,
                    survivorAge: ages[i]!,
                    payableYear: yr,
                    qualificationYear: yr - off + (people[j]!.deathAge - people[j]!.curAge),
                    infFac,
                    inflation: infl,
                    provinceKey,
                    ty: tyY,
                  })
                : null;
            const surv = cppSurvivorBenefit(
              raw[j]!.base65,
              ages[i]!,
              raw[i]!.survOwnCppForS58,
              infFac,
              tyY,
              yr,
            );
            if (s58?.status === "computed") {
              s58ComponentPathThisRow = true;
              s58Entries.push({
                personIndex: i,
                path: "s58(2)-components",
                branch: s58.branch,
                annualSurvivorPension: s58.annualSurvivorPension,
                legacyAnnualSurvivorPension: surv,
                annualBaseCeiling: s58.annualBaseCeiling,
                baseCeilingYear: s58.baseCeilingYear,
                ledger: s58.ledger,
                limitations: s58.limitations,
              });
              if (s58.annualSurvivorPension > 0) cppInc += s58.annualSurvivorPension;
            } else {
              if (s58) {
                s58FallbackThisRow = true;
                s58Entries.push({
                  personIndex: i,
                  path: "legacy-fallback",
                  reasonCode: s58.code,
                  reason: s58.reason,
                  legacyAnnualSurvivorPension: surv,
                });
              }
              // The s.58 calculation participated whenever the deceased has a
              // retirement pension entitlement: `cppSurvivorBenefit` returns
              // early only when `base65 <= 0`. A zero RESULT is still a result
              // produced by the approximate reduction, so it must engage
              // VALID-1. Do not gate engagement on `surv > 0`.
              if (raw[j]!.base65 > 0) survivorRuleEngagedThisRow = true;
              if (surv > 0) cppInc += surv;
            }
          }
          penInc += inputs.survivorPct * raw[j]!.rawPen;
        }
      }
      return {
        ...base,
        cppInc,
        oasFull: raw[i]!.rawOas,
        penInc,
        employInc: raw[i]!.employInc,
        bridgeInc: raw[i]!.bridgeInc,
      };
    });

    /* --- 4. Grow accounts and accrue non-registered yield --- */
    // During a market shock the equity share earns the shock return instead of
    // the expected return.
    const activeShock = shocks.find(
      (s) => ages[0]! >= s.age && ages[0]! < s.age + (s.years || 1),
    );
    const retDelta = override.retDelta ?? 0;
    for (const a of accts) {
      let rate = a.ret + retDelta;
      if (activeShock) {
        const eq = (a.eq || 0) / 100;
        rate = eq * (activeShock.pct / 100) + (1 - eq) * fiRetGlobal + retDelta;
      }
      if (a.type === "NONREG") {
        // Batch 0D / spec §6.1: distributions are yields on the balance and
        // accrue regardless of the sign of the price return. The old
        // `growth > 0` gate handed the client a tax holiday in every down
        // year and in every market-shock scenario.
        const dec = decomposeReturn(
          a.bal,
          rate,
          resolveYields(a.mix, a.ret + retDelta, a.yields),
        );
        for (const [idx, fr] of splitOf(a)) {
          P[idx]!.nonregInterest += dec.interest * fr;
          P[idx]!.nonregDiv += dec.eligDiv * fr;
          P[idx]!.nonregCgDist += dec.cgDist * fr;
        }
        const mv = applyDistributionsToAcb(a.acb, dec);
        a.acb = mv.acb;
        if (mv.realizedGain > 0) {
          for (const [idx, fr] of splitOf(a)) {
            P[idx]!.nonregRocGain += mv.realizedGain * fr;
          }
          nonregDisclosures.add(
            `Return of capital reduced the adjusted cost base of "${
              a.name || a.type
            }" below zero; the excess is realized as a capital gain in that year, as required (§6.3).`,
          );
        }
        a.bal += dec.growth;
      } else {
        a.bal += a.bal * rate;
      }
    }

    /* --- 5. Room ledgers, contributions and lump sums --- */
    // The ledger opens before any contribution is applied. Earned income for
    // the year creates room on January 1 of the FOLLOWING year, never this one.
    ledgers.forEach((l, i) => l.openYear(yr, ages[i]!, alive[i] ? raw[i]!.employInc : 0));

    /** Place money in an account through the owner's room ledger. */
    const placeInAccount = (
      a: WorkingAccount,
      amount: number,
      source: "asserted" | "generated",
      countAsContribution: boolean,
    ): number => {
      const idx = oi(a);
      const led = ledgers[idx];
      let applied = amount;
      if (led) {
        if (a.type === "TFSA") applied = led.contributeTfsa(amount, source);
        else if (a.type === "RRSP") applied = led.contributeRrsp(amount, source);
      }
      if (applied <= 0) return 0;
      a.bal += applied;
      if (a.type === "NONREG") a.acb += applied;
      if (countAsContribution) {
        contribTotal += applied;
        contribBy[a.id] = (contribBy[a.id] ?? 0) + applied;
      }
      return applied;
    };

    /** Apply a contribution through the owner's ledger, and return what stuck. */
    const applyContribution = (
      a: WorkingAccount,
      amount: number,
      source: "asserted" | "generated",
    ): number => placeInAccount(a, amount, source, true);

    let contribTotal = 0;
    const contribBy: Record<string, number> = {};
    // Issue #149: `contrib` on an account that began the projection as a DCPP
    // is the member's own contribution to a registered pension plan. The
    // projection treats such a contribution as made from pay. That is an
    // inference from ITA s.147.1(8)(a): a plan becomes revocable when a
    // member's pension adjustment exceeds the lesser of the money purchase
    // limit and 18% of the compensation the participating employer pays in
    // the year. So it is made only in a year in which the plan's member is
    // alive, has employment income, and the account is a DCPP in its
    // accumulation stage, and never for more than the pay that is left after
    // the contribution entered on the person. In any other year nothing is
    // taken from household cash and nothing is added to the account:
    //  - after the member's death (the survivor is not a member of the plan);
    //  - from the member's retirement age on (pay has stopped);
    //  - from the account's conversion age on, or after an unlock (it has
    //    left the accumulation stage).
    // Two cases cannot be established, and each engages a named component:
    //  - a contribution entered for a year before the member's retirement age
    //    that the recorded employment income does not support (none recorded,
    //    or contributions larger than it). Pay may be missing from the plan,
    //    or the contribution may continue on prescribed compensation (a
    //    leave, a disability), which the projection does not model. The
    //    unsupported amount is not applied:
    //    `pension.contributionNotSupportedByPay`;
    //  - a contribution entered past the account's conversion age while the
    //    member still has pay. The conversion age and the contribution cannot
    //    both be right, and which is wrong can reverse a comparison of
    //    retirement dates: `pension.contributionAfterConversion`.
    let contributionNotSupportedByPayThisRow = false;
    let contributionAfterConversionThisRow = false;
    // Pay left this year for each member's own pension contributions. The
    // contribution entered on the person is withheld at source and comes
    // first; DCPP contributions then share what remains, so the two inputs
    // together never exceed the year's employment income.
    const memberPayLeft = people.map((person, i) => {
      if (!alive[i]) return 0;
      const pay = raw[i]!.employInc;
      const pc = person.pensionContribution;
      const onPerson = pc != null && Number.isFinite(pc) && pc > 0 ? Math.min(pc * infFac, pay) : 0;
      return Math.max(0, pay - onPerson);
    });
    for (const a of accts) {
      if (!(a.contrib > 0)) continue;
      const m = dcppMemberOf[a.id];
      if (m === undefined) {
        if (a.contribEnd === 0 || ages[oi(a)]! <= a.contribEnd) {
          // Client-asserted: a statement of fact about the client's own life.
          // Honoured even when room is unknown; flagged, never silently re-routed.
          applyContribution(a, a.contrib * infFac, "asserted");
        }
        continue;
      }
      // The end age is the member's, not that of whoever owns the account
      // after a rollover.
      if (!(a.contribEnd === 0 || ages[m]! <= a.contribEnd)) continue;
      const label = a.name || a.id;
      if (!alive[m]) {
        pensionDisclosures.add(
          `${label}: the member of this defined-contribution pension has died. Contributions to it stop at the death; none is taken from household cash and none is added to the account afterwards.`,
        );
        continue;
      }
      const retired = ages[m]! >= (people[m]!.retAge || 999);
      const paid = raw[m]!.employInc > 0;
      // The accumulation stage ends at the account's conversion age: from
      // that age the projection pays income from it as a LIF (`isRRIFnow`,
      // `isLockedIn`), although its stored type changes only on an unlock.
      // With no conversion age entered that is the member's retirement age,
      // which the retirement rule below already covers without a disclosure.
      if (a.type !== "DCPP" || (ages[m]! >= convAgeOf(a) && !retired)) {
        pensionDisclosures.add(
          `${label}: this account is no longer a defined-contribution pension in its accumulation stage, so the contribution entered for it is not made.`,
        );
        if (paid) {
          contributionAfterConversionThisRow = true;
          pensionDisclosures.add(
            `${label}: a contribution is entered for years in which the member still has employment income but this account has already left its accumulation stage. The two cannot both be right. Enter the age the contributions end, at or before the conversion age, or correct the conversion age.`,
          );
        }
        continue;
      }
      if (paid) {
        const wanted = a.contrib * infFac;
        const applied = Math.min(wanted, memberPayLeft[m]!);
        if (applied < wanted - 0.005) {
          contributionNotSupportedByPayThisRow = true;
          pensionDisclosures.add(
            `${label}: the member's pension contributions entered are larger than the employment income in at least one year. They are limited to that year's employment income, after the contribution entered on the person.`,
          );
        }
        if (applied > 0) {
          applyContribution(a, applied, "asserted");
          memberPayLeft[m] = memberPayLeft[m]! - applied;
        }
        continue;
      }
      if (retired) {
        // Retired: the contribution stops with pay. A blank end age already
        // means this; an end age entered beyond it is disclosed.
        if (a.contribEnd !== 0) {
          pensionDisclosures.add(
            `${label}: contributions to this defined-contribution pension are entered to age ${a.contribEnd}, beyond the member's last year of employment income. A pension contribution is made from pay, so none is made after it stops.`,
          );
        }
        continue;
      }
      contributionNotSupportedByPayThisRow = true;
      pensionDisclosures.add(
        `${label}: a contribution to this defined-contribution pension is entered for a year before the member's retirement age in which no employment income is recorded. A pension contribution is made from pay. Whether pay is missing from the plan, or the contribution continues during a leave or a disability, cannot be established, so it is not applied.`,
      );
    }
    // Issue #149: an employer's contribution is added to the account without
    // touching household cash (it is not in `contribTotal`) and is not income
    // to the member (ITA s.6(1)(a)(i)). It is paid in each year the member is
    // alive and has employment income, indexed as employment income is, up to
    // `employerContribEnd`, while the account is in its accumulation stage.
    // Only a DCPP accepts it; on an account of any other type it is refused
    // with a named reason and not applied. The same two cases as for the
    // member's contribution cannot be established and engage the same
    // components. An account without the field is untouched.
    const employerBy = people.map(() => 0);
    let employerRefusedThisRow = false;
    for (const a of accts) {
      const ec = a.employerContrib;
      if (ec == null || !Number.isFinite(ec) || !(ec > 0)) continue;
      // The plan member, not whoever owns the account after a rollover.
      const idx = dcppMemberOf[a.id] ?? oi(a);
      const end = a.employerContribEnd ?? 0;
      const label = a.name || a.id;
      if (end > 0 && ages[idx]! > end) continue;
      if (!alive[idx]) {
        if (dcppMemberOf[a.id] !== undefined) {
          pensionDisclosures.add(
            `${label}: the member of this defined-contribution pension has died. The employer contribution entered for it stops at the death and nothing is added to the account afterwards.`,
          );
        }
        continue;
      }
      const retired = ages[idx]! >= (people[idx]!.retAge || 999);
      const paid = raw[idx]!.employInc > 0;
      if (dcppMemberOf[a.id] === undefined) {
        // Never a DCPP. Refused in every year it would otherwise be paid,
        // whether or not pay is recorded.
        if (retired) continue;
        employerRefusedThisRow = true;
        pensionDisclosures.add(
          `${label}: an employer contribution is entered on a ${a.type} account. Only a defined-contribution pension (DCPP) accepts an employer contribution in this projection; an employer contribution to a group RRSP or any other account is taxable employment income to the member and is not modelled, so it is not applied.`,
        );
        continue;
      }
      if (retired) {
        // Retired: the employer's contribution stops with pay. An end age
        // entered beyond it is disclosed.
        if (end > 0) {
          pensionDisclosures.add(
            `${label}: the employer contribution to this defined-contribution pension is entered to age ${end}, beyond the member's last year of employment income. An employer contributes in respect of pay, so nothing is added after it stops.`,
          );
        }
        continue;
      }
      // An account that began as a DCPP and has left its accumulation stage
      // (its conversion age is reached, or it has been unlocked into a LIF)
      // takes no further employer money.
      if (a.type !== "DCPP" || ages[idx]! >= convAgeOf(a)) {
        pensionDisclosures.add(
          `${label}: this account is no longer a defined-contribution pension in its accumulation stage, so the employer contribution entered for it is not added.`,
        );
        if (paid) {
          contributionAfterConversionThisRow = true;
          pensionDisclosures.add(
            `${label}: a contribution is entered for years in which the member still has employment income but this account has already left its accumulation stage. The two cannot both be right. Enter the age the contributions end, at or before the conversion age, or correct the conversion age.`,
          );
        }
        continue;
      }
      if (!paid) {
        contributionNotSupportedByPayThisRow = true;
        pensionDisclosures.add(
          `${label}: an employer contribution to this defined-contribution pension is entered for a year before the member's retirement age in which no employment income is recorded. An employer contributes in respect of pay. Whether pay is missing from the plan, or the contribution continues during a leave or a disability, cannot be established, so it is not applied.`,
        );
        continue;
      }
      const amt = ec * infFac;
      a.bal += amt;
      employerBy[idx]! += amt;
    }
    // Issue #149, methodology change: `contrib` on a DCPP account has always
    // been paid from the household's own cash, so it is the member's own
    // contribution to a registered pension plan and is deductible in the year
    // it is made (ITA s.147.2(4)(a); s.8(1)(m)). The loop above makes it only
    // in a year the plan's member is alive and has employment income and the
    // account is in its accumulation stage, so whatever was applied here is
    // that member's pension contribution.
    const dcppMemberBy = people.map(() => 0);
    for (const a of accts) {
      const m = dcppMemberOf[a.id];
      if (m === undefined) continue;
      const applied = contribBy[a.id] ?? 0;
      if (applied > 0) dcppMemberBy[m]! += applied;
    }
    // Engine-generated saving (goal solver, levers, recommendations). These are
    // advice, so they may only use KNOWN legal room, and overflow cascades
    // TFSA -> RRSP -> non-registered.
    const CASCADE: readonly AccountType[] = ["TFSA", "RRSP", "NONREG"];
    /** Walk the approved cascade from `startType`, returning what is left. */
    const cascadePlace = (
      ownerIdx: number,
      startType: AccountType,
      amount: number,
      source: "asserted" | "generated",
      countAsContribution: boolean,
    ): number => {
      const start = CASCADE.indexOf(startType);
      const order: AccountType[] =
        start >= 0 ? [...CASCADE.slice(start)] : [startType, "NONREG"];
      let remaining = amount;
      for (const type of order) {
        if (remaining <= 0.005) break;
        const tgt =
          accts.find((a) => a.type === type && oi(a) === ownerIdx) ??
          (type === "NONREG"
            ? accts.find((a) => a.type === "NONREG" && a.owner === "JOINT")
            : undefined);
        if (!tgt) continue;
        remaining -= placeInAccount(tgt, remaining, source, countAsContribution);
      }
      return Math.max(0, remaining);
    };

    for (const gs of goalSaves) {
      if (!(gs.amt > 0)) continue;
      const ownerIdx = pIndex[gs.owner] ?? 0;
      if (ages[ownerIdx]! >= (people[ownerIdx]!.retAge || 999)) continue;
      const remaining = cascadePlace(
        ownerIdx,
        gs.type,
        gs.amt * infFac,
        "generated",
        true,
      );
      if (remaining > 1) {
        roomDisclosures.add(
          "Part of the extra saving could not be placed: the registered room available is smaller than the amount, and there is no non-registered account to receive the remainder.",
        );
      }
    }


    let lumpCash = 0;
    const lumpTaxInc = people.map(() => 0);
    for (const ls of lumps) {
      const idx = pIndex[ls.owner] ?? 0;
      if (ls.age > 0 && ages[idx] === ls.age && ls.amt > 0) {
        const amt = ls.amt * infFac;
        if (ls.taxable) lumpTaxInc[idx]! += amt; // e.g. severance
        if (ls.dest === "TFSA" || ls.dest === "RRSP") {
          // A lump sum directed at a registered plan is a PLANNED allocation,
          // not a completed contribution, so it may only use known legal room.
          // Whatever will not fit cascades on to the next destination; any
          // final remainder is spendable cash rather than money that vanishes.
          const left = cascadePlace(idx, ls.dest, amt, "generated", false);
          if (left > 0.005) lumpCash += left;
          continue;
        }
        const tgt =
          accts.find((a) => a.type === ls.dest && a.owner === ls.owner) ??
          accts.find((a) => a.type === ls.dest);
        if (tgt) {
          tgt.bal += amt;
          if (tgt.type === "NONREG") tgt.acb += amt;
        } else {
          lumpCash += amt; // no matching account: spendable cash this year
        }
      }
    }


    /* --- 6a. Mandatory RRIF/LIF minimums --- */
    // A LIRA/LIF unlock moves that share to RRIF treatment, so no maximum
    // applies to the unlocked portion.
    const lifCapRemaining: Record<string, number> = {};
    /** Accounts whose legal maximum is unavailable, used only to explain a refused schedule. */
    const unsupportedLifMaximum = new Set<string>();
    // A PRRIF is in RRIF status from the moment it is created, so no maximum
    // applies to it. Its MINIMUM, however, does not start immediately: a fund
    // created this year was entered into this year, and ITA s.146.3(1) makes
    // the minimum amount nil for that year (R-3 below). Do not restore the
    // earlier assumption that minimums start immediately.
    const isRRIFnow = (a: WorkingAccount, age: number) =>
      a.type === "RRIF" ||
      a.type === "LIF" ||
      a.type === "PRRIF" ||
      ((a.type === "RRSP" || a.type === "LIRA" || a.type === "DCPP") &&
        age >= convAgeOf(a));
    const isLockedIn = (a: WorkingAccount, age: number) =>
      a.type === "LIF" ||
      ((a.type === "LIRA" || a.type === "DCPP") && age >= convAgeOf(a));

    /** R-3: an ambiguous-start account was met in this row. */
    let rrifAmbiguousThisRow = false;
    for (const a of accts) {
      const age = ages[oi(a)]!;
      if (isRRIFnow(a, age)) {
        /* --- R-3: was this fund entered into during this projection year? --- */
        if (establishedAtOff[a.id] == null && !preExistingRrif.has(a.id)) {
          if (!initialAccountIds.has(a.id)) {
            // Created during the run (an unlock destination): it establishes in
            // its creation year, including off 0. Recorded once, so a later
            // transfer into the same account cannot earn a second exemption.
            establishedAtOff[a.id] = off;
          } else if (off === 0) {
            // Present when the projection began and already in RRIF status:
            // entered into before the plan started. Never establishable later.
            preExistingRrif.add(a.id);
            const it = initialAccountType[a.id];
            if (it === "RRSP" || it === "LIRA" || it === "DCPP") {
              // Ambiguous start: the conversion condition is already met in the
              // first year and the input carries no conversion date. Not
              // exempted — exempting wrongly overstates client wealth.
              rrifAmbiguousThisRow = true;
            }
          } else {
            // A genuine transition into RRIF status during the projection.
            establishedAtOff[a.id] = off;
          }
        }
        const establishedThisYear = establishedAtOff[a.id] === off;

        recordComponentStatusUse(
          rowComponentTracker,
          runComponentTracker,
          componentStatusSource("rrif.ageBasisWholeYear"),
          true,
        );
        const minF = rrifMinFactor(age) / 100;
        /**
         * R-2: the base is the fair market value at the BEGINNING of the year.
         * An account with no opening entry was created during this year, so it
         * has no beginning-of-year FMV; it is also establishment-year exempt,
         * and the fallback exists only so the expression is total.
         */
        const base = beginBal[a.id] ?? a.bal;
        let minW = establishedThisYear ? 0 : base * minF;
        if (isLockedIn(a, age)) {
          // Point-of-use gating (§13.2a): Quebec applies NO maximum from 55
          // (verified) but still applies one below 55; Ontario reads the FSRA
          // table; everywhere else the annuity approximation is flagged.
          //
          // The maximum is a pension-law withdrawal restriction, not a RRIF
          // minimum: nothing in s.146.3(1) touches it, so it is computed in an
          // establishment year exactly as in any other year.
          const lm = lifMaximumFor(a.juris, age, opts.lifRate);
          const lifMaximumSource = lockedInStatusSource("lifMaximum", lm.status);
          recordComponentStatusUse(
            rowComponentTracker,
            runComponentTracker,
            lifMaximumSource,
            false,
          );
          if (lm.status === "UNSUPPORTED") {
            lockedInDisclosures.addForStatus(
              rowComponentTracker,
              runComponentTracker,
              lifMaximumSource,
              true,
              `Pension jurisdiction ${a.juris ?? "(not specified)"} is not yet supported: the LIF maximum for "${
                a.name || a.type
              }" is unavailable, so additional LIF withdrawals are not modelled and no other jurisdiction's table or formula is substituted.`,
            );
            // Operational refusal capacity only; this is not a statutory maximum of zero.
            lifCapRemaining[a.id] = 0;
            unsupportedLifMaximum.add(a.id);
          } else if (lm.applies) {
            if (lm.status === "APPROXIMATE") {
              lockedInDisclosures.addForStatus(
                rowComponentTracker,
                runComponentTracker,
                lifMaximumSource,
                true,
                `LIF maximum for ${a.juris} is an approximation (annuity formula at the reference rate), not the published table.`,
              );
            }
            const maxF = lm.pct / 100;
            // R-2, second limb: the LIF maximum's balance-based limb reads the
            // same beginning-of-year balance as the minimum.
            lifCapRemaining[a.id] = Math.max(0, base * maxF - minW);
          }
        }
        minW = Math.min(minW, a.bal);
        a.bal -= minW;
        P[oi(a)]!.mandatoryTaxable += minW;
      }


    }

    /* --- 6b. Scheduled withdrawals, by owner age --- */
    for (const a of accts) {
      const age = ages[oi(a)]!;
      if (a.wd > 0 && age >= a.wdStart && age <= (a.wdEnd || 999) && a.bal > 0) {
        if (isPreConversionLocked(a, age)) {
          lockedInDisclosures.addRefusal(
            `The requested scheduled withdrawal for "${
              a.name || a.type
            }" is not modelled before the account's LIF conversion age. Jurisdiction-specific unlocking must use the locked-in unlocking mechanism.`,
          );
          continue;
        }
        const requested = a.wd * infFac;
        const available = Math.min(requested, a.bal);
        const remainingLifCap = isLockedIn(a, age) ? lifCapRemaining[a.id] : undefined;
        const w =
          remainingLifCap == null ? available : Math.min(available, remainingLifCap);
        if (remainingLifCap != null) {
          lifCapRemaining[a.id] = Math.max(0, remainingLifCap - w);
          if (w + 0.01 < available) {
            lockedInDisclosures.addRefusal(
              unsupportedLifMaximum.has(a.id)
                ? `The requested scheduled LIF withdrawal for "${
                    a.name || a.type
                  }" is not modelled because its legal annual maximum is unavailable. No other jurisdiction's rule is substituted.`
                : `The requested scheduled LIF withdrawal for "${
                    a.name || a.type
                  }" was limited to the remaining annual LIF maximum.`,
            );
          }
        }
        const p = P[oi(a)]!;
        if (a.type === "TFSA") {
          p.schedTfsaCash += w;
        } else if (a.type === "NONREG") {
          const gf = a.bal > 0 ? Math.max(0, (a.bal - a.acb) / a.bal) : 0;
          const gain = w * gf;
          a.acb -= w - gain;
          for (const [idx, fr] of splitOf(a)) P[idx]!.schedNonregGain += gain * fr;
          p.schedNonregCash += w;
        } else {
          // Source-aware: only cash out of an account that is actually in
          // RRIF/LIF status this year can ever be pension-income eligible.
          if (isRRIFnow(a, age)) p.schedRrifCash += w;
          else p.schedRrspCash += w;

        }
        a.bal -= w;
      }
    }

    /* --- 7. Hard assets: appreciate, downsize, sell --- */
    let saleGainTaxA = 0;
    let saleCashInflow = 0;
    let purchaseCash = 0;
    for (const as of assets) {
      if (as.sold) continue;
      const buyAge = as.buyAge ?? 0;
      // A future purchase does not exist on the balance sheet until it is
      // bought, and the purchase itself is a cash outflow in that year.
      if (buyAge > 0 && ages[0]! < buyAge) continue;
      if (buyAge > 0 && ages[0]! === buyAge) {
        const cost = (as.buyCost ?? as.val) * infFac;
        as.val = cost;
        as.acb = cost;
        purchaseCash += cost;
        continue;
      }
      as.val *= 1 + as.apr;
      if (as.dsAge && !as.dsDone && ages[0] === as.dsAge) {
        const dpct = Math.min(100, Math.max(0, as.dsPct || 30)) / 100;
        const freed = as.val * dpct;
        // 50% inclusion on the gain attributable to the sold share
        if (as.taxable) saleGainTaxA += Math.max(0, as.val - as.acb) * dpct * 0.5;
        as.val -= freed;
        as.acb *= 1 - dpct;
        as.dsDone = true;
        const dtgt =
          accts.find((a) => a.type === "NONREG" && oi(a) === 0) ??
          accts.find((a) => a.type === "NONREG");
        if (dtgt) {
          dtgt.bal += freed;
          dtgt.acb += freed;
        } else {
          saleCashInflow += freed;
        }
      }
      if (as.sale && ages[0] === as.sale) {
        // Selling costs come off the cheque and off the taxable gain.
        const cost = Math.min(as.val, (as.sellCost ?? 0) * infFac);
        const proceeds = as.val - cost;
        if (as.taxable) saleGainTaxA += Math.max(0, as.val - as.acb - cost) * 0.5;
        const target =
          accts.find((a) => a.type === "NONREG" && oi(a) === 0) ??
          accts.find((a) => a.type === "NONREG");
        if (target) {
          target.bal += proceeds;
          target.acb += proceeds;
        } else {
          saleCashInflow += proceeds;
        }
        as.val = 0;
        as.sold = true;
      }
    }

    /* --- 8. Liabilities: accrue interest, apply the annual payment --- */
    let liabPay = 0;
    for (const [liIdx, li] of liabs.entries()) {
      if (li.bal <= 0.01) {
        li.bal = 0;
        continue;
      }
      li.bal *= 1 + li.rate;
      const pay = Math.min(li.pay, li.bal);
      li.bal -= pay;
      liabPay += pay;
      // Issue #131: an extra payment, after the scheduled one. Today's
      // dollars indexed like a goal save, only while its payer works, capped
      // at the stated annual allowance and at the balance. With no extra
      // payments this block does nothing, so the default path is unchanged.
      for (const xp of extraDebtPayments) {
        if (xp.liabilityIndex !== liIdx || !(xp.amt > 0) || li.bal <= 0) continue;
        const payerIdx = pIndex[xp.owner] ?? 0;
        if (!alive[payerIdx] || ages[payerIdx]! >= (people[payerIdx]!.retAge || 999)) continue;
        let extra = xp.amt * infFac;
        if (xp.annualCap != null) extra = Math.min(extra, Math.max(0, xp.annualCap));
        extra = Math.min(extra, li.bal);
        li.bal -= extra;
        liabPay += extra;
      }
    }

    // One-off expenses are keyed to Person A's age.
    let expense = 0;
    for (const e of expenses) if (e.age === ages[0]) expense += e.amt * infFac;
    // Someone still working spends what they spend today; the retirement
    // figure only takes over once everyone who is alive has retired.
    const stillWorking = people.some(
      (p, i) => alive[i] && ages[i]! < (p.retAge || 999),
    );
    const baseSpend = curSpend0 != null && stillWorking ? curSpend0 : spend0;
    // `contribTotal` belongs here and MUST NOT be removed. A contribution is a
    // committed *use* of after-tax cash, not free money: the employment income
    // that funds it is already sitting in `fixedCash`, and `applyContribution`
    // has already added the same dollars to the account balance. Without this
    // term both halves count, and the Batch 0D surplus sweep then deposits
    // `contribTotal + surplus` in a year the household only had `surplus` to
    // spare — inventing money every contribution year and compounding it.
    // (Before 0D the surplus vanished at year end, which silently paid for the
    // contributions and hid the double count.) Including it also makes the draw
    // solver and `fundingShortfall` aware of contributions, so a retiree who is
    // still contributing draws enough to fund it or is flagged.
    //
    // Only `countAsContribution: true` placements are in `contribTotal`:
    // asserted account contributions and goal saves, both genuine outflows.
    // Registered-destination lump sums and the sweep itself pass `false` — a
    // lump sum is an inflow being allocated, and excluding the sweep is what
    // keeps this from being circular.
    const spendTarget = Math.max(
      0,
      baseSpend * infFac +
        contribTotal +
        expense +
        purchaseCash +
        liabPay -
        saleCashInflow -
        lumpCash -
        deathBenefit,
    );


    /* --- Other income streams, per person --- */
    const otherTax = people.map(() => 0);
    const otherNon = people.map(() => 0);
    for (const s of otherInc) {
      // Joint income (e.g. a rental in both names) is keyed to Person A's age
      // and taxed 50/50, or wholly to the survivor once one partner has passed.
      if (s.owner === "JOINT" && couple && people.length === 2) {
        const liv = [0, 1].filter((i) => alive[i]);
        if (liv.length && ages[0]! >= s.start && ages[0]! <= (s.end || 999)) {
          const amt = (s.indexed ? s.amt * infFac : s.amt) / liv.length;
          for (const idx of liv) {
            if (s.taxable) otherTax[idx]! += amt;
            else otherNon[idx]! += amt;
          }
        }
        continue;
      }
      const idx = pIndex[s.owner] ?? 0;
      if (!alive[idx]) continue;
      const age = ages[idx]!;
      if (age >= s.start && age <= (s.end || 999)) {
        const amt = s.indexed ? s.amt * infFac : s.amt;
        if (s.taxable) otherTax[idx]! += amt;
        else otherNon[idx]! += amt;
      }
    }

    /* --- Issue #129: employee CPP, CPP2 and EI premiums, per person --- */
    // Supported: Ontario, employment income from `PersonInput.employ`, default
    // contributions. Any other case deducts nothing and engages the
    // UNSUPPORTED `payroll.employeePremiums` component exactly as before,
    // with its specific reason on the row.
    const payrollEntries: PayrollPremiumRowEntry[] = [];
    const payrollBy: (EmployeePayrollPremiums | undefined)[] = people.map(() => undefined);
    let payrollSupportedThisRow = false;
    let payrollUnsupportedThisRow = false;
    let payrollPartYearThisRow = false;
    const payrollYear = getPayrollPremiumYear(yr, idxRate);
    P.forEach((pp, i) => {
      if (!alive[i] || !(pp.employInc > 0)) return;
      let code: PayrollUnsupportedCode | null = null;
      let reason = "";
      if (provinceKey === "QC") {
        code = "QUEBEC_QPP_QPIP_NOT_MODELLED";
        reason =
          "Quebec employment is covered by the Quebec Pension Plan and the Quebec Parental Insurance Plan, which this projection does not model; no payroll premiums are deducted.";
      } else if (provinceKey !== "ON") {
        code = "PROVINCE_CREDIT_NOT_VERIFIED";
        reason = `The provincial tax credit for CPP contributions and EI premiums has not been verified for ${provinceKey}; no payroll premiums are deducted for this province.`;
      } else if (!payrollYear) {
        code = "YEAR_NOT_IN_RULES_DATA";
        reason = `CPP and EI premium parameters for ${yr} are not in the rules data; no payroll premiums are deducted for that year.`;
      }
      if (code || !payrollYear) {
        payrollUnsupportedThisRow = true;
        payrollDisclosures.add(reason);
        payrollEntries.push({
          personIndex: i,
          status: "unsupported",
          employmentIncome: pp.employInc,
          reasonCode: code ?? "YEAR_NOT_IN_RULES_DATA",
          reason,
        });
        return;
      }
      const prem = employeePayrollPremiums(pp.employInc, pp.age, payrollYear);
      const cppStartsThisYear = people[i]!.cpp.amt > 0 && pp.age === people[i]!.cpp.age;
      const partYear =
        pp.age === 18 || pp.age === 70 || (cppStartsThisYear && pp.age >= 18 && pp.age <= 70);
      payrollSupportedThisRow = true;
      if (partYear) payrollPartYearThisRow = true;
      payrollBy[i] = prem;
      for (const l of PAYROLL_PREMIUM_LIMITATIONS) payrollDisclosures.add(l);
      payrollEntries.push({
        personIndex: i,
        status: "computed",
        employmentIncome: pp.employInc,
        premiums: prem,
        total: payrollPremiumTotal(prem),
        enhancedDeduction: enhancedCppDeduction(prem),
        creditBase: payrollCreditBase(prem),
        partYear,
      });
    });

    /* --- Issue #149: member contributions to a registered pension plan --- */
    // `PersonInput.pensionContribution` is withheld from pay in each year the
    // person has employment income, indexed as employment income is. It
    // cannot exceed that year's pay: a larger entry is limited to it and
    // engages `pension.contributionNotSupportedByPay`, as does one entered
    // for a year before retirement age with no employment income. Null or
    // absent with a workplace pension engages the UNSUPPORTED
    // `pension.memberContributionUnrecorded` and deducts nothing; an explicit
    // zero deducts nothing and engages nothing.
    const memberBy = people.map(() => 0);
    let pensionUnrecordedThisRow = false;
    P.forEach((pp, i) => {
      if (!alive[i]) return;
      const person = people[i]!;
      const pc = person.pensionContribution;
      if (!(pp.employInc > 0)) {
        // No pay. After the retirement age that is established and nothing
        // is said. Before it, an entered contribution cannot be placed.
        if (
          pc != null &&
          Number.isFinite(pc) &&
          pc > 0 &&
          ages[i]! < (person.retAge || 999)
        ) {
          contributionNotSupportedByPayThisRow = true;
          pensionDisclosures.add(
            `${person.firstName || person.id}: a pension contribution is entered for a year before this member's retirement age in which no employment income is recorded. A pension contribution is made from pay. Whether pay is missing from the plan, or the contribution continues during a leave or a disability, cannot be established, so it is not applied.`,
          );
        }
        return;
      }
      if (pc == null || !Number.isFinite(pc)) {
        if (person.pen.amt > 0) {
          pensionUnrecordedThisRow = true;
          pensionDisclosures.add(
            `${person.firstName || person.id}: the plan does not record what this member pays into the workplace pension plan, so spendable cash and tax may be overstated in the working years. Enter the member's annual contribution, or zero if none.`,
          );
        }
        return;
      }
      if (!(pc > 0)) return;
      const wanted = pc * infFac;
      if (wanted > pp.employInc) {
        contributionNotSupportedByPayThisRow = true;
        pensionDisclosures.add(
          `${person.firstName || person.id}: the pension contribution entered is larger than the employment income in at least one year; the contribution is limited to that year's employment income.`,
        );
      }
      memberBy[i] = Math.min(wanted, pp.employInc);
      if (memberBy[i]! > 0 && dcppMemberBy[i]! > 0) {
        pensionDisclosures.add(
          `${person.firstName || person.id}: a pension contribution is entered on the person and on a defined-contribution pension account. They are treated as two separate contributions and added together, up to the year's employment income. If they describe the same contribution, enter it once.`,
        );
      }
    });
    /** ITA s.147.2(4) deduction per person: member amounts only, never the employer's. */
    const rppBy = people.map((_, i) => (alive[i] ? memberBy[i]! + dcppMemberBy[i]! : 0));
    const pensionEntries: PensionContributionRowEntry[] = [];
    people.forEach((_, i) => {
      if (!(memberBy[i]! > 0) && !(dcppMemberBy[i]! > 0) && !(employerBy[i]! > 0)) return;
      pensionEntries.push({
        personIndex: i,
        memberContribution: memberBy[i]!,
        dcppMemberContribution: dcppMemberBy[i]!,
        deduction: rppBy[i]!,
        employerContribution: employerBy[i]!,
      });
    });
    if (rppBy.some((v) => v > 0)) {
      for (const l of PENSION_CONTRIBUTION_LIMITATIONS) pensionDisclosures.add(l);
    }

    // Per-person fixed (non-discretionary) pieces. Non-registered interest and
    // dividends are taxable but reinvested, so they are income without cash.
    //
    // Pension-income eligibility (canonical spec v1.2 FINAL + Erratum 1):
    //   pensionEligibleAnyAge  = rppLifetimePension
    //                          + (bridgeEligibleAffirmed ? bridgeInc : 0)
    //   pensionEligible65Plus  = (age >= 65 ? rrifEligibleCash : 0)
    // Erratum 5 splits the former single scalar in two so that a T1032
    // transferee applies their OWN age test to the RRIF-sourced portion.
    // Plain RRSP cash is never eligible; RRIF/LIF cash (including mandatory
    // minimums) is eligible only from 65. This single value feeds both the
    // pension income credit and the household splitting optimizer.
    const fixed = P.map((p, i) => {
      const rrifEligibleCash = p.mandatoryTaxable + p.schedRrifCash;
      const rrspNonEligibleCash = p.schedRrspCash;
      const bridgeElig = bridgeIsPensionEligible(people[i]?.bridge);
      return {
        ordinary:
          p.employInc +
          p.cppInc +
          p.oasFull +
          p.penInc +
          p.bridgeInc +
          otherTax[i]! +
          lumpTaxInc[i]! +
          rrifEligibleCash +
          rrspNonEligibleCash +
          p.nonregInterest,
        div: p.nonregDiv,
        // Batch 0D: capital-gains distributions and any ROC-driven realized
        // gain are taxable in the year they occur, at the 50% inclusion rate.
        gainTax: (p.schedNonregGain + p.nonregCgDist + p.nonregRocGain) * 0.5,
        // Erratum 5: two typed streams instead of one scalar.
        pensionEligAnyAge: p.penInc + (bridgeElig ? p.bridgeInc : 0),
        pensionElig65Plus: p.age >= 65 ? rrifEligibleCash : 0,
        oas: p.oasFull,
        age: p.age,
        cash:
          p.employInc +
          p.cppInc +
          p.oasFull +
          p.penInc +
          p.bridgeInc +
          otherTax[i]! +
          otherNon[i]! +
          rrifEligibleCash +
          rrspNonEligibleCash +
          p.schedTfsaCash +
          p.schedNonregCash -
          // Issue #129: premiums are withheld from pay, so they never reach
          // spendable cash. Subtracting zero changes nothing for anyone else.
          (payrollBy[i] ? payrollPremiumTotal(payrollBy[i]!) : 0) -
          // Issue #149: the member's contribution is withheld from pay, as
          // premiums are. Zero for anyone without one.
          memberBy[i]!,
      };
    });

    const fixedCash = fixed.reduce((s, f) => s + f.cash, 0);
    if (saleGainTaxA) fixed[0]!.gainTax += saleGainTaxA;

    // RRSP deduction for the year. Claimed against income that exists
    // independently of the discretionary draw, so the deduction does not move
    // while the draw solver iterates. Unclaimed contributions stay in the
    // undeducted carry-forward and remain deductible in a later year.
    //
    // Issue #129: the enhanced CPP deduction (ITA s.60(e.1)) is taken first,
    // so the RRSP claim is measured against the income that remains. Claiming
    // an RRSP deduction against dollars the CPP deduction already removes
    // would use up carry-forward for no tax saving. Subtracting zero changes
    // nothing for a person with no premiums.
    const rrspDeductions = fixed.map((f, i) =>
      alive[i]
        ? (ledgers[i]?.claimRrspDeduction(
            // Issue #149: the pension deduction (s.8(1)(m), subdivision a) is
            // taken before the subdivision e claims, so it is removed too.
            Math.max(
              0,
              f.ordinary - (payrollBy[i] ? enhancedCppDeduction(payrollBy[i]!) : 0) - rppBy[i]!,
            ),
          ) ?? 0)
        : 0,
    );


    /* --- 9. Solve the discretionary draw --- */
    // Locked-in DC/LIRA money before conversion is not drawable; converted LIF
    // accounts are capped at the LIF maximum.
    const order = strategyOrder(accts, strategy);

    const drawable = order
      .filter((a) => a.bal > 0.01 && !isPreConversionLocked(a, ages[oi(a)]!))
      .map((a) => {
        let cap = a.bal;
        if (lifCapRemaining[a.id] != null) cap = Math.min(cap, lifCapRemaining[a.id]!);
        const gf =
          a.type === "NONREG" && a.bal > 0 ? Math.max(0, (a.bal - a.acb) / a.bal) : 0;
        return {
          a,
          cap: Math.max(0, cap),
          gf,
          type: a.type,
          owner: oi(a),
          split: splitOf(a),
          // Classified once, from the account's actual status this year.
          rrifStatus: isRRIFnow(a, ages[oi(a)]!),
        };
      })
      .filter((d) => d.cap > 0.01);
    const totalDrawable = drawable.reduce((s, d) => s + d.cap, 0);

    /** Per-person incomes produced by drawing a gross budget G, in order. */
    function incomesForG(G: number): { incs: IncomeComponents[]; drawCash: number } {
      const add = P.map(() => ({
        ord: 0,
        gainTax: 0,
        tfsa: 0,
        nonreg: 0,
        reg: 0,
        /** Registered draw from an account in RRIF/LIF status this year. */
        regRrif: 0,
      }));
      let rem = G;
      for (const d of drawable) {
        const take = Math.min(d.cap, rem);
        if (take <= 0) break;
        rem -= take;
        const x = add[d.owner]!;
        if (d.type === "TFSA") {
          x.tfsa += take;
        } else if (d.type === "NONREG") {
          for (const [idx, fr] of d.split) add[idx]!.gainTax += take * d.gf * 0.5 * fr;
          x.nonreg += take;
        } else {
          x.ord += take;
          x.reg += take;
          if (d.rrifStatus) x.regRrif += take;
        }
      }
      const incs: IncomeComponents[] = fixed.map((f, i) => ({
        ordinary: f.ordinary + add[i]!.ord,
        eligDiv: f.div,
        capGainsTaxable: f.gainTax + add[i]!.gainTax,
        pensionEligibleAnyAge: f.pensionEligAnyAge,
        pensionEligible65Plus:
          f.pensionElig65Plus + (P[i]!.age >= 65 ? add[i]!.regRrif : 0),
        oasReceived: f.oas,
        age: f.age,
        // Deducted this year. It reduces the net-income base that the
        // BPA/age-credit phase-outs and the OAS recovery tax are measured on.
        rrspDeduction: rrspDeductions[i] ?? 0,
        // Issue #129: explicit premium inputs, supported cases only.
        ...(payrollBy[i] ? { payroll: payrollBy[i] } : {}),
        // Issue #149: explicit pension deduction, only when there is one.
        ...(rppBy[i]! > 0 ? { rppDeduction: rppBy[i]! } : {}),
      }));


      const drawCash = add.reduce((s, x) => s + x.reg + x.nonreg + x.tfsa, 0);
      return { incs, drawCash };
    }

    // Household after-tax cash is monotonic in G, so a binary search converges.
    const livingIdx = people.map((_, i) => i).filter((i) => alive[i]);
    const evalG = (G: number) => {
      const { incs, drawCash } = incomesForG(G);
      const ht = householdTax(
        livingIdx.map((i) => incs[i]!),
        optsY,
        canSplit,
        tyY,
      );
      return { cash: fixedCash + drawCash - ht.tax, ht };
    };

    let G: number;
    if (evalG(totalDrawable).cash <= spendTarget) G = totalDrawable;
    else if (evalG(0).cash >= spendTarget) G = 0;
    else {
      let lo = 0;
      let hi = totalDrawable;
      for (let i = 0; i < 50; i++) {
        const mid = (lo + hi) / 2;
        if (evalG(mid).cash < spendTarget) lo = mid;
        else hi = mid;
      }
      G = hi;
    }

    // Apply the chosen draw to the real balances.
    let rem = G;
    const drawn = { reg: 0, tfsa: 0, nonreg: 0 };
    /** Discretionary TFSA cash taken, per owner — it restores room next Jan 1. */
    const tfsaTakenBy = people.map(() => 0);
    for (const d of drawable) {
      const take = Math.min(d.cap, rem);
      if (take <= 0) break;
      rem -= take;
      const a = d.a;
      if (d.type === "TFSA") {
        drawn.tfsa += take;
        tfsaTakenBy[d.owner] = (tfsaTakenBy[d.owner] ?? 0) + take;
      } else if (d.type === "NONREG") {
        const gain = take * d.gf;
        a.acb -= take - gain;
        drawn.nonreg += take;
      } else {
        drawn.reg += take;
      }
      a.bal -= take;
      if (lifCapRemaining[a.id] != null) {
        lifCapRemaining[a.id] = Math.max(0, lifCapRemaining[a.id]! - take);
      }
    }


    const ht = evalG(G).ht;
    const tax = ht.tax;
    const taxable = ht.perPerson.reduce((s, r) => s + r.taxable, 0);
    const oasClaw = ht.perPerson.reduce((s, r) => s + r.oasClawback, 0);
    const grossCash = fixedCash + drawn.reg + drawn.nonreg + drawn.tfsa;
    const afterTax = grossCash - tax;
    const shortfall = Math.max(0, spendTarget - afterTax);

    /* --- 9b. Surplus sweep (Batch 0D) --- */
    // After-tax cash above the spending target is real money — typically a
    // forced RRIF minimum the household did not need. It is contributed back
    // to the portfolio (TFSA first, to legally available room per Batch 0B,
    // then non-registered) instead of vanishing from the balance sheet.
    let surplusSwept = 0;
    const surplus = afterTax - spendTarget;
    if (surplus > 1) {
      let rest = surplus;
      const tfsaOwners = people
        .map((_p, i) => i)
        .filter((i) => alive[i])
        .sort((x, y) => x - y);
      for (const i of tfsaOwners) {
        if (rest <= 0.005) break;
        const tgt = accts.find((a) => a.type === "TFSA" && oi(a) === i);
        if (!tgt) continue;
        // Engine-generated: capped at KNOWN room, never at unknown room.
        rest -= placeInAccount(tgt, rest, "generated", false);
      }
      if (rest > 0.005) {
        const nr =
          accts.find((a) => a.type === "NONREG" && alive[oi(a)]) ??
          accts.find((a) => a.type === "NONREG");
        if (nr) {
          // Money contributed out of after-tax cash is fully in the ACB.
          nr.bal += rest;
          nr.acb += rest;
          rest = 0;
        }
      }
      surplusSwept = surplus - rest;
    }

    const distributionsTaxable = P.reduce(
      (t, p) =>
        t +
        p.nonregInterest +
        p.nonregDiv +
        (p.nonregCgDist + p.nonregRocGain) * 0.5,
      0,
    );

    const totalPortfolio = accts.reduce((s, a) => s + Math.max(0, a.bal), 0);
    const assetTotal = assets.reduce((s, a) => s + Math.max(0, a.val), 0);
    const liabTotal = liabs.reduce((s, l) => s + Math.max(0, l.bal), 0);
    const netWorth = totalPortfolio + assetTotal - liabTotal;
    const lifRemaining = accts
      .filter((a) => a.type === "LIF")
      .reduce((s, a) => s + Math.max(0, a.bal), 0);
    const lifBound =
      shortfall > 1 && totalPortfolio > 1 && lifRemaining > 0.5 * totalPortfolio;

    // Effective household marginal rate is approximately the lower living
    // spouse's marginal rate, since a tax-aware plan taps them next.
    const finalIncs = incomesForG(G).incs;
    const margRate = livingIdx.length
      ? Math.min(...livingIdx.map((i) => approxMarginal(finalIncs[i]!, optsY, tyY)))
      : 0;

    // TFSA withdrawals restore room on January 1 of the FOLLOWING year, so they
    // are recorded now and only released by next year's openYear().
    ledgers.forEach((l, i) => {
      const out = P[i]!.schedTfsaCash + (tfsaTakenBy[i] ?? 0);
      if (out > 0) l.recordTfsaWithdrawal(out);
    });

    const closedRoom = ledgers.map((l) => l.closeYear());
    lastClosedRoom = closedRoom;
    for (const ry of closedRoom) for (const d of ry.disclosures) roomDisclosures.add(d);

    /* --- VALID-1: this row's own validity, then forward propagation --- */
    if (survivorRuleEngagedThisRow) rowComponentTracker.engageGroup("cppSurvivor");
    if (s58ComponentPathThisRow) rowComponentTracker.engage("cpp.survivorS58Components");
    if (s58FallbackThisRow) rowComponentTracker.engage("cpp.survivorS58Fallback");
    if (rrifAmbiguousThisRow) {
      rowComponentTracker.engage("rrif.establishmentYearAmbiguousStart");
    }
    if (transferRetentionThisRow) rowComponentTracker.engage("rrif.transferRetention");
    if (payrollUnsupportedThisRow) rowComponentTracker.engage("payroll.employeePremiums");
    if (payrollSupportedThisRow) rowComponentTracker.engage("payroll.employeePremiumsOntario");
    if (payrollPartYearThisRow) rowComponentTracker.engage("payroll.employeePremiumsPartYear");
    if (deductibleDebtTargeted) rowComponentTracker.engage("debt.interestDeductibility");
    if (pensionUnrecordedThisRow) {
      rowComponentTracker.engage("pension.memberContributionUnrecorded");
    }
    if (employerRefusedThisRow) rowComponentTracker.engage("pension.employerContributionRefused");
    if (contributionNotSupportedByPayThisRow) {
      rowComponentTracker.engage("pension.contributionNotSupportedByPay");
    }
    if (contributionAfterConversionThisRow) {
      rowComponentTracker.engage("pension.contributionAfterConversion");
    }
    const rowComponents = rowComponentTracker.entries();
    runComponentTracker.merge(rowComponents);
    const ownValidity = validityFromComponents(rowComponents);
    carriedReasons.push(...rowComponentTracker.reasons());
    carriedValidity = worstValidity(ownValidity, carriedValidity);
    const rowReasons = dedupeReasons(carriedReasons);


    rows.push({
      validity: carriedValidity,
      validityReasons: rowReasons,
      roomLedger: closedRoom,
      rrspDeduction: rrspDeductions.reduce((s, v) => s + v, 0),
      surplusSwept,
      distributionsTaxable,
      taxYearDerived: tyY.derivedFrom != null,


      off,
      yr,
      infFac,
      ages,
      lifRemaining,
      lifBound,
      age: ages[0]!,
      balances: Object.fromEntries(accts.map((a) => [a.id, Math.max(0, a.bal)])),
      contribTotal,
      contribBy,
      totalPortfolio,
      assetTotal,
      liabTotal,
      netWorth,
      liabPay,
      cpp: P.reduce((s, p) => s + p.cppInc, 0),
      oas: P.reduce((s, p) => s + p.oasFull, 0),
      pen: P.reduce((s, p) => s + p.penInc + p.bridgeInc, 0),
      employ: P.reduce((s, p) => s + p.employInc, 0),
      other:
        otherTax.reduce((s, v) => s + v, 0) + otherNon.reduce((s, v) => s + v, 0),
      regWithdraw:
        P.reduce((s, p) => s + p.mandatoryTaxable + p.schedRrifCash + p.schedRrspCash, 0) +
        drawn.reg,

      tfsaWithdraw: P.reduce((s, p) => s + p.schedTfsaCash, 0) + drawn.tfsa,
      nonregWithdraw: P.reduce((s, p) => s + p.schedNonregCash, 0) + drawn.nonreg,
      taxable,
      tax,
      oasClaw,
      splitAmt: ht.splitAmt || 0,
      anyDeceased: alive.some((a) => !a),
      perPerson: people.map((pp, i) => {
        const li = livingIdx.indexOf(i);
        const rr = li >= 0 ? ht.perPerson[li] : null;
        return {
          name: pp.firstName || pp.id,
          age: P[i]!.age,
          alive: alive[i]!,
          taxable: rr ? rr.taxable : 0,
          tax: rr ? rr.tax : 0,
        };
      }),
      avgRate: taxable > 0 ? tax / taxable : 0,
      margRate,
      afterTax,
      spendTarget,
      shortfall,
      fundingShortfall: shortfall > 1,
      portfolioEmpty: totalPortfolio <= 1,
      portfolioExhausted: totalPortfolio <= 1 && everHadPortfolio,
      ...(s58Entries.length > 0 ? { cppSurvivorS58: s58Entries } : {}),
      ...(payrollEntries.length > 0
        ? {
            payrollPremiums: payrollEntries.reduce(
              (t, e) => t + (e.status === "computed" ? e.total : 0),
              0,
            ),
            payrollPremiumEntries: payrollEntries,
          }
        : {}),
      ...(pensionEntries.length > 0
        ? {
            pensionContributions: pensionEntries.reduce((t, e) => t + e.memberContribution, 0),
            pensionContributionEntries: pensionEntries,
          }
        : {}),
    });
    if (totalPortfolio > 1) everHadPortfolio = true;
  }

  const spousalNote =
    couple && lastClosedRoom.length === 2 ? spousalRrspDisclosure(lastClosedRoom) : null;

  const componentStatuses = runComponentTracker.entries();


  return {
    rows,
    componentStatuses,
    // Display-only aggregation: the worst row, reasons deduplicated by code.
    validity: rows.reduce<ResultValidity>((w, r) => worstValidity(w, r.validity), "OK"),
    validityReasons: dedupeReasons(rows.flatMap((r) => r.validityReasons)),
    roomDisclosures: [...roomDisclosures, ...(spousalNote ? [spousalNote] : [])],
    lockedInDisclosures: lockedInDisclosures.values(),
    taxYearDisclosures: taxYearDisclosures.values(),
    nonregDisclosures: [...nonregDisclosures],
    ...(payrollDisclosures.size > 0 ? { payrollDisclosures: [...payrollDisclosures] } : {}),
    ...(pensionDisclosures.size > 0
      ? { pensionContributionDisclosures: [...pensionDisclosures] }
      : {}),
    roomValidationErrors,


    hadInvestableAssets: everHadPortfolio,
    acctMeta: accts.map((a) => ({ id: a.id, name: a.name, type: a.type })),
    opts,
    taxYear: ty.year,
    curAge: curAgeA,
    endAge,
    couple,
    people,
  };
}
