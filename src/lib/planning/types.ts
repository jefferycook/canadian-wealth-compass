/**
 * Typed plan inputs for the Canadian retirement & tax projection engine.
 *
 * These types are the contract that replaced the original tool's DOM scraping.
 * The engine is pure: it reads a `PlanInputs` object and returns a
 * `ProjectionResult`. Nothing here touches the browser, storage, or network.
 */

import type { PersonRoomYear } from "./room";

/* ------------------------------------------------------------------ */
/* VALID-1 — rule status, component status and result validity         */
/* ------------------------------------------------------------------ */

/**
 * The verification status of a rule or rule component. This is the single
 * definition in the codebase; `registered.ts` imports it from here.
 */
export type RuleStatus = "VERIFIED" | "APPROXIMATE" | "UNSUPPORTED";

export type ResultValidity = "OK" | "APPROXIMATE" | "WITHHELD";

export interface ValidityReason {
  /** Stable machine-readable identifier. Tests assert this, never the prose. */
  code: string;
  /** Client-facing sentence. */
  detail: string;
}

interface ComponentStatusDefinition {
  /** Status used unless the point of use supplies a rule-record status. */
  status: RuleStatus;
  substitutive: boolean;
  group?: "cppSurvivor";
  /** Existing hard gate that may replace an automatic ordering with a fallback. */
  blocksAutomaticSelection?: boolean;
  /** Every non-VERIFIED use must have one centrally registered reason. */
  reason?: ValidityReason;
  /**
   * Issue #131: true for a component whose omission can change which of two
   * compared alternatives comes out ahead. An evaluation in `optimize/` whose
   * baseline or alternative projection engages such a component is WITHHELD:
   * it carries the component and its reason and no measure, difference or
   * ordering position. The flag itself is read only by the evaluation core;
   * row validity and the advice gate treat the component by its status, like
   * any other.
   */
  canReverseComparison?: boolean;
}

const CPP_SURVIVOR_REASON: ValidityReason = {
  code: "CPP_SURVIVOR_REDUCTION_APPROXIMATE",
  detail:
    "The CPP survivor's pension uses a simplified combined-maximum reduction " +
    "rather than the statutory component-level calculation, and the statutory " +
    "base-portion cap is not applied. Because the split of the CPP entitlement " +
    "into its base and enhanced portions is not available to this plan, the " +
    "statutory amount may be higher or lower than the figure shown, potentially " +
    "materially. This figure is shown for planning context and is not used to " +
    "generate recommendations.",
};

/**
 * Authoritative locked-in status-source schema. The component registry and the
 * `UnlockRule` status-bearing fields are both derived from these keys, so a new
 * production rule-status source cannot be added to one without appearing in
 * the other.
 */
export const LOCKED_IN_STATUS_SOURCES = {
  unlockEntitlement: {
    component: "lockedIn.unlockEntitlement",
    definition: {
      status: "VERIFIED",
      substitutive: false,
      reason: {
        code: "LOCKED_IN_UNLOCK_ENTITLEMENT_NOT_VERIFIED",
        detail:
          "An unlocking entitlement that participates in this projection is not " +
          "regulator-verified. An approximate entitlement is modelled as disclosed; " +
          "an unavailable entitlement is refused without substituting another " +
          "jurisdiction's rule. Projection-derived recommendations are suppressed.",
      },
    },
  },
  destinationVehicle: {
    component: "lockedIn.destinationVehicle",
    definition: {
      status: "VERIFIED",
      substitutive: false,
      reason: {
        code: "LOCKED_IN_DESTINATION_VEHICLE_NOT_VERIFIED",
        detail:
          "A destination vehicle used for unlocked pension money is not " +
          "regulator-verified. It participates only when a transfer is modelled; " +
          "projection-derived recommendations are suppressed while it is used.",
      },
    },
  },
  lifMaximum: {
    component: "lockedIn.lifMaximum",
    definition: {
      status: "VERIFIED",
      substitutive: false,
      reason: {
        code: "LIF_MAXIMUM_NOT_VERIFIED",
        detail:
          "A LIF maximum that participates in this projection is not regulator-verified. " +
          "An available approximate maximum is enforced as disclosed; when the maximum " +
          "is unavailable, additional LIF withdrawals are refused without substituting " +
          "another jurisdiction's rule. Projection-derived recommendations are suppressed.",
      },
    },
  },
} as const satisfies Record<
  string,
  { component: string; definition: ComponentStatusDefinition }
>;

export type LockedInStatusSourceKey = keyof typeof LOCKED_IN_STATUS_SOURCES;

type LockedInComponentStatusRegistry = {
  [K in LockedInStatusSourceKey as (typeof LOCKED_IN_STATUS_SOURCES)[K]["component"]]:
    (typeof LOCKED_IN_STATUS_SOURCES)[K]["definition"];
};

const LOCKED_IN_COMPONENT_STATUS_REGISTRY = Object.fromEntries(
  Object.values(LOCKED_IN_STATUS_SOURCES).map((source) => [
    source.component,
    source.definition,
  ]),
) as LockedInComponentStatusRegistry;

/**
 * VALID-2's single typed registry for every engine component that can affect
 * validity or advice. Projection results are generated from this object, so a
 * component cannot be added to one manually maintained list while being
 * omitted from another.
 */
export const COMPONENT_STATUS_REGISTRY = {
  "cpp.survivorOwnPensionUnadjusted": {
    status: "VERIFIED",
    substitutive: false,
    group: "cppSurvivor",
  },
  "cpp.survivorIndexationBasis": {
    status: "VERIFIED",
    substitutive: false,
    group: "cppSurvivor",
  },
  "cpp.survivorPayabilityPredicate": {
    status: "VERIFIED",
    substitutive: false,
    group: "cppSurvivor",
  },
  "cpp.survivorBranchRates": {
    status: "VERIFIED",
    substitutive: false,
    group: "cppSurvivor",
  },
  "cpp.survivorReduction": {
    status: "APPROXIMATE",
    substitutive: false,
    group: "cppSurvivor",
    blocksAutomaticSelection: true,
    reason: CPP_SURVIVOR_REASON,
  },
  "cpp.survivorBaseCap": {
    status: "UNSUPPORTED",
    substitutive: false,
    group: "cppSurvivor",
    blocksAutomaticSelection: true,
    reason: CPP_SURVIVOR_REASON,
  },
  /**
   * CPP-5 (issue #98): the component-level s.58(2) calculation. Used only when
   * both spouses supply an explicit CPP component record and the case is
   * supported. Ratified by the owner on 2026-12-02 as APPROXIMATE: it still
   * blocks advice and automatic selection until a Service Canada-confirmed
   * case or independent statutory verification supports VERIFIED.
   * Deliberately outside the `cppSurvivor` group so the legacy path never
   * engages it.
   */
  "cpp.survivorS58Components": {
    status: "APPROXIMATE",
    substitutive: false,
    blocksAutomaticSelection: true,
    reason: {
      code: "CPP_SURVIVOR_S58_COMPONENT_APPROXIMATE",
      detail:
        "The CPP survivor's pension is calculated component by component under " +
        "CPP Act s.58(2) from the CPP component amounts entered for both spouses. " +
        "It is an approximation. Earnings ceilings and indexation that have not " +
        "been published are projected at the plan inflation rate, and the figure " +
        "applies only where no international social security agreement, " +
        "post-retirement disability benefit or other unsupported circumstance " +
        "affects the pension. Those limitations are listed with each projection " +
        "year and have not been confirmed for this client. The figure is shown " +
        "for planning context and is not used to generate recommendations.",
    },
  },
  /**
   * CPP-5 (issue #98): component inputs were supplied but the case is not
   * supported by the component calculation, so the existing legacy
   * (approximate, advice-gated) survivor calculation ran instead. The
   * specific reason is reported on the row (`cppSurvivorS58`).
   */
  "cpp.survivorS58Fallback": {
    status: "UNSUPPORTED",
    substitutive: false,
    blocksAutomaticSelection: true,
    reason: {
      code: "CPP_SURVIVOR_S58_COMPONENT_FALLBACK",
      detail:
        "CPP component amounts were entered, but this survivor case is not supported " +
        "by the component-level s.58(2) calculation. The simplified survivor's " +
        "pension figure is shown instead; the specific reason is listed with the " +
        "projection year. Projection-derived recommendations are suppressed.",
    },
  },
  "rrif.establishmentYearAmbiguousStart": {
    status: "APPROXIMATE",
    substitutive: false,
    blocksAutomaticSelection: true,
    reason: {
      code: "RRIF_ESTABLISHMENT_DATE_UNKNOWN",
      detail:
        "A registered account already met its conversion condition in the first " +
        "year of this plan, and the plan does not record the date the fund was " +
        "entered into. The projection assumes the fund was entered into before the " +
        "projection began and charges a minimum withdrawal for that first year. " +
        "That is the conservative assumption: a fund actually entered into during " +
        "the first year would have no minimum amount for that year, so the " +
        "mandatory withdrawal and the tax on it may be overstated in year one.",
    },
  },
  "rrif.transferRetention": {
    status: "UNSUPPORTED",
    substitutive: true,
    blocksAutomaticSelection: true,
    reason: {
      code: "RRIF_TRANSFER_RETENTION_NOT_ENFORCED",
      detail:
        "The plan models a transfer out of a fund that left it short of the " +
        "minimum amount it was required to pay for that year. Federal law requires " +
        "the transferring fund to retain enough to make that payment, so a carrier " +
        "would have restricted the transfer instead. The projection from that year " +
        "forward describes a transaction that is not permitted, and its figures are " +
        "not fit to advise on.",
    },
  },
  ...LOCKED_IN_COMPONENT_STATUS_REGISTRY,
  "taxYear.derived": {
    status: "APPROXIMATE",
    substitutive: false,
    reason: {
      code: "TAX_YEAR_DERIVED",
      detail:
        "At least one projected year uses an indexed tax-year record rather than a " +
        "published table. Projection-derived recommendations are suppressed for " +
        "figures that depend on those derived values.",
    },
  },
  "estate.afterTaxHaircut": {
    status: "APPROXIMATE",
    substitutive: false,
    reason: {
      code: "ESTATE_AFTER_TAX_HAIRCUT_APPROXIMATE",
      detail:
        "Automatic withdrawal ordering used an approximate after-tax estate haircut " +
        "to compare strategies. Projection-derived recommendations are suppressed " +
        "while that comparison rule is engaged.",
    },
  },
  "rrif.ageBasisWholeYear": {
    status: "APPROXIMATE",
    substitutive: false,
    reason: {
      code: "RRIF_AGE_BASIS_WHOLE_YEAR",
      detail:
        "An RRIF minimum or LIF maximum factor uses the projection's whole-year age " +
        "proxy rather than a date-of-birth-derived statutory age. Projection-derived " +
        "recommendations are suppressed while that lookup participates.",
    },
  },
  /**
   * Issue #129: engaged only for an UNSUPPORTED case (a province other than
   * Ontario, Quebec, or a year outside the rules data). Nothing is deducted
   * and the specific reason is reported on the row (`payrollPremiums`).
   */
  "payroll.employeePremiums": {
    status: "UNSUPPORTED",
    substitutive: false,
    reason: {
      code: "PAYROLL_PREMIUMS_NOT_MODELLED",
      detail:
        "Employee CPP, CPP2 and EI premiums are not deducted; spendable cash is " +
        "therefore overstated, and projection-derived recommendations are suppressed " +
        "while employment income is present.",
    },
  },
  /**
   * Issue #129: the supported case is Ontario, employment income entered as
   * `PersonInput.employ`, default contributions. Premiums are deducted from
   * cash and their federal and Ontario tax relief applied.
   *
   * STATUS: proposed by the implementing session and independently
   * re-derived from the primary sources by a separate verifier on 2026-12-07
   * (issue #129, "Independent verification"; record on pull request #145).
   * VERIFIED takes effect only through the owner's exact-SHA authorization of
   * the head that carries it. The limitations carried with every supported
   * result are `PAYROLL_PREMIUM_LIMITATIONS`.
   */
  "payroll.employeePremiumsOntario": {
    status: "VERIFIED",
    substitutive: false,
  },
  /**
   * Issue #129: a supported case in a year the whole-year age proxy cannot
   * place exactly: the year a person turns 18 or 70 (CPP Act s.19(a)) or
   * the year their CPP retirement pension becomes payable while employed
   * (s.19(d)). The premium is calculated as for a full contributory year.
   */
  "payroll.employeePremiumsPartYear": {
    status: "APPROXIMATE",
    substitutive: false,
    reason: {
      code: "PAYROLL_PREMIUMS_PART_YEAR",
      detail:
        "In at least one projected year an employed person turns 18 or 70, or starts " +
        "their CPP retirement pension. The law prorates the CPP basic exemption and " +
        "contributions by month in that year; the projection works in whole years " +
        "and charges a full year's contributions, so the premiums for that year may " +
        "be overstated. Projection-derived recommendations are suppressed.",
    },
  },
  /**
   * Issue #149: engaged for a year in which a person has employment income
   * and a workplace pension (`pen.amt` above zero) but the plan does not
   * record what the member pays in (`pensionContribution` null or absent).
   * Nothing is deducted: the omission is declared, not substituted. An
   * explicit zero engages nothing.
   */
  "pension.memberContributionUnrecorded": {
    status: "UNSUPPORTED",
    substitutive: false,
    reason: {
      code: "PENSION_CONTRIBUTION_NOT_RECORDED",
      detail:
        "A working member of a workplace pension plan has no recorded contribution to " +
        "the plan. The plan does not record what the member pays in, so spendable cash " +
        "and tax may be overstated. Projection-derived recommendations are suppressed.",
    },
  },
  /**
   * Issue #149: engaged when an employer contribution is entered on an
   * account that is not a DCPP. The contribution is not applied. An employer
   * contribution to a group RRSP is employment income to the member and a
   * deductible RRSP contribution, which this engine does not model.
   */
  "pension.employerContributionRefused": {
    status: "UNSUPPORTED",
    substitutive: false,
    reason: {
      code: "EMPLOYER_CONTRIBUTION_ACCOUNT_NOT_SUPPORTED",
      detail:
        "An employer contribution is entered on an account that is not a " +
        "defined-contribution pension (DCPP). Only a DCPP accepts an employer " +
        "contribution in this projection; an employer contribution to a group RRSP or " +
        "another account is taxable employment income to the member and is not " +
        "modelled, so it is not applied. Projection-derived recommendations are suppressed.",
    },
  },
  /**
   * Issue #149: the projection treats a pension contribution as made from
   * pay, an inference from ITA s.147.1(8)(a). A contribution (the member's
   * own on the person or on a DCPP account, or an employer's) entered for a
   * year before the member's retirement age that the recorded employment
   * income does not support cannot be placed: no employment income is
   * recorded, or the member's contributions are larger than it. Pay may be
   * missing from the plan, or the contribution may continue on prescribed
   * compensation during a leave or a disability, which the projection does
   * not model. The unsupported amount is not applied.
   */
  "pension.contributionNotSupportedByPay": {
    status: "UNSUPPORTED",
    substitutive: false,
    reason: {
      code: "PENSION_CONTRIBUTION_NOT_SUPPORTED_BY_PAY",
      detail:
        "A pension contribution, the member's own or an employer's, is entered for a " +
        "year before the member's retirement age that the employment income recorded " +
        "does not support: none is recorded, or the member's contributions are larger " +
        "than it. A pension contribution is made from pay, and a contribution that " +
        "continues during a leave or a disability is not modelled, so the unsupported " +
        "amount is not applied. Projection-derived recommendations are suppressed.",
    },
  },
  /**
   * Issue #149: a member's or an employer's contribution to an account that
   * began as a DCPP is entered for years in which the member still has
   * employment income but the account has already left its accumulation
   * stage (its conversion age has passed, or it has been unlocked). Nothing
   * can be contributed to an account that is paying retirement income, so it
   * is not applied. Whether the conversion age is wrong, the membership has
   * ended, or the contributions continue in another account cannot be
   * established. A change of retirement date can create or remove the
   * conflict, so it can change which of two compared alternatives comes out
   * ahead, and the evaluation core withholds such a comparison.
   */
  "pension.contributionAfterConversion": {
    status: "UNSUPPORTED",
    substitutive: false,
    canReverseComparison: true,
    reason: {
      code: "PENSION_CONTRIBUTION_AFTER_ACCOUNT_CONVERSION",
      detail:
        "A contribution to a defined-contribution pension (DCPP) is entered for years " +
        "in which the member still has employment income but the account has already " +
        "left its accumulation stage. Nothing can be contributed to an account that is " +
        "paying retirement income, so it is not applied. Whether the conversion age is " +
        "wrong or the contributions continue elsewhere cannot be established, and the " +
        "answer can change a comparison of retirement dates. Enter the age the " +
        "contributions end, at or before the conversion age. Projection-derived " +
        "recommendations are suppressed.",
    },
  },
  /**
   * Issue #131: engaged by `projection()`, in every year of the run, when the
   * run is asked to make an extra debt payment
   * (`ProjectionOverride.extraDebtPayments`, amount above zero) on a debt
   * whose interest is marked tax deductible or whose deductibility is not
   * stated (anything other than `interestDeductible: false`). It is engaged
   * by the direction, not by whether a payment ends up being made, so the
   * basis of a comparison never turns on a rate or a timing detail. The tax
   * calculation does not model deductible interest, and deductibility changes
   * the after-tax cost of the debt. Because the engagement travels with the
   * run, the evaluation core withholds the comparison and every other
   * consumer of the run receives the blocker through the ordinary advice
   * gate. Without an extra payment it is never engaged, so the default path
   * is unchanged.
   */
  "debt.interestDeductibility": {
    status: "UNSUPPORTED",
    substitutive: false,
    canReverseComparison: true,
    reason: {
      code: "DEBT_INTEREST_DEDUCTIBILITY_NOT_MODELLED",
      detail:
        "An extra payment is directed at a debt whose interest is, or may be, tax " +
        "deductible. The tax calculation does not model deductible interest, which " +
        "lowers the after-tax cost of the debt and can reverse the choice between " +
        "repaying it and investing. Comparisons that depend on this payment are " +
        "withheld, and projection-derived recommendations are suppressed.",
    },
  },
} as const satisfies Record<string, ComponentStatusDefinition>;

export type ComponentId = keyof typeof COMPONENT_STATUS_REGISTRY;

export interface ComponentStatusSource {
  component: ComponentId;
  status: RuleStatus;
}

/** Build a fixed or runtime-status source only from the authoritative registry. */
export function componentStatusSource(
  component: ComponentId,
  status?: RuleStatus,
): ComponentStatusSource {
  const definition = (COMPONENT_STATUS_REGISTRY as Record<string, ComponentStatusDefinition>)[
    component
  ];
  if (!definition) throw new Error(`Unregistered component status: ${String(component)}`);
  return { component, status: status ?? definition.status };
}

/** Resolve a locked-in rule field through the authoritative source schema. */
export function lockedInStatusSource(
  source: LockedInStatusSourceKey,
  status: RuleStatus,
): ComponentStatusSource {
  return componentStatusSource(LOCKED_IN_STATUS_SOURCES[source].component, status);
}

/**
 * The status of one rule component that participated in producing a figure.
 *
 * This is deliberately NOT `recordStatus()` from `registered.ts`, which is the
 * locked-in unlocking reducer and is keyed by pension jurisdiction. This
 * structure is per-figure and jurisdiction-independent.
 */
export interface ComponentStatusEntry {
  /** Stable identifier, e.g. "cpp.survivorReduction". Tests assert this. */
  component: ComponentId;
  status: RuleStatus;
  /**
   * True when the component participated in producing a figure in this run.
   * A component that never engaged neither affects validity nor blocks advice.
   */
  engaged: boolean;
  /**
   * True when an UNSUPPORTED component was handled by SUBSTITUTING another
   * jurisdiction's rule or a stand-in value. False when it is simply an omitted
   * limb whose absence is declared.
   *
   * §13.2's requirement to refuse and withhold is about substitution. A declared
   * omission is disclosed, not substituted, so it does not force WITHHELD.
   */
  substitutive: boolean;
}

const RULE_STATUS_RANK: Record<RuleStatus, number> = {
  VERIFIED: 0,
  APPROXIMATE: 1,
  UNSUPPORTED: 2,
};

/**
 * Registry-backed accumulator for one row or one full run. An engaged
 * non-VERIFIED status without a registered reason throws immediately, which is
 * the runtime half of VALID-2's coverage guard.
 */
export class ComponentStatusTracker {
  private readonly observed = new Map<ComponentId, RuleStatus>();
  private readonly engaged = new Map<ComponentId, RuleStatus>();

  observe(component: ComponentId, status: RuleStatus): void {
    const definition = (COMPONENT_STATUS_REGISTRY as Record<string, ComponentStatusDefinition>)[
      component
    ];
    if (!definition) throw new Error(`Unregistered component status: ${String(component)}`);
    if (status !== "VERIFIED" && !definition.reason) {
      throw new Error(`Non-VERIFIED component has no registered reason: ${component}`);
    }
    const previous = this.observed.get(component);
    if (!previous || RULE_STATUS_RANK[status] > RULE_STATUS_RANK[previous]) {
      this.observed.set(component, status);
    }
  }

  engage(component: ComponentId, status?: RuleStatus): void {
    const definition = (COMPONENT_STATUS_REGISTRY as Record<string, ComponentStatusDefinition>)[
      component
    ];
    if (!definition) throw new Error(`Unregistered component status: ${String(component)}`);
    const next = status ?? definition.status;
    this.observe(component, next);
    const previous = this.engaged.get(component);
    if (!previous || RULE_STATUS_RANK[next] > RULE_STATUS_RANK[previous]) {
      this.engaged.set(component, next);
    }
  }

  /** Engage a point-of-use rule only when its actual status is non-VERIFIED. */
  engageIfNonVerified(component: ComponentId, status: RuleStatus): void {
    this.observe(component, status);
    if (status !== "VERIFIED") this.engage(component, status);
  }

  engageGroup(group: NonNullable<ComponentStatusDefinition["group"]>): void {
    for (const component of Object.keys(COMPONENT_STATUS_REGISTRY) as ComponentId[]) {
      const definition = COMPONENT_STATUS_REGISTRY[component] as ComponentStatusDefinition;
      if (definition.group === group) this.engage(component);
    }
  }

  merge(entries: ComponentStatusEntry[]): void {
    for (const entry of entries) {
      this.observe(entry.component, entry.status);
      if (entry.engaged) this.engage(entry.component, entry.status);
    }
  }

  entries(): ComponentStatusEntry[] {
    return (Object.keys(COMPONENT_STATUS_REGISTRY) as ComponentId[]).map((component) => {
      const definition = COMPONENT_STATUS_REGISTRY[component];
      return {
        component,
        status: this.engaged.get(component) ?? this.observed.get(component) ?? definition.status,
        engaged: this.engaged.has(component),
        substitutive: definition.substitutive,
      };
    });
  }

  reasons(): ValidityReason[] {
    const seen = new Set<string>();
    const reasons: ValidityReason[] = [];
    for (const entry of this.entries()) {
      if (!entry.engaged || entry.status === "VERIFIED") continue;
      const reason = (COMPONENT_STATUS_REGISTRY[entry.component] as ComponentStatusDefinition).reason;
      if (!reason || seen.has(reason.code)) continue;
      seen.add(reason.code);
      reasons.push(reason);
    }
    return reasons;
  }
}

/**
 * Record one typed production status source at its point of use. Observation is
 * run-level; an actually used non-VERIFIED source is engaged in both the row
 * and the full run, so row validity and advice gating cannot diverge.
 */
export function recordComponentStatusUse(
  rowTracker: ComponentStatusTracker,
  runTracker: ComponentStatusTracker,
  source: ComponentStatusSource,
  used: boolean,
): void {
  runTracker.observe(source.component, source.status);
  if (!used || source.status === "VERIFIED") return;
  rowTracker.engage(source.component, source.status);
  runTracker.engage(source.component, source.status);
}

/**
 * Status-backed disclosures can be added only through `addForStatus`, which
 * records the same authoritative source before retaining the display string.
 * Plain notices are reserved for refusals where no figure was produced.
 */
export class ComponentDisclosureCollector {
  private readonly disclosures = new Set<string>();

  addForStatus(
    rowTracker: ComponentStatusTracker,
    runTracker: ComponentStatusTracker,
    source: ComponentStatusSource,
    used: boolean,
    detail: string,
  ): void {
    recordComponentStatusUse(rowTracker, runTracker, source, used);
    if (used && source.status !== "VERIFIED") this.disclosures.add(detail);
  }

  addRefusal(detail: string): void {
    this.disclosures.add(detail);
  }

  values(): string[] {
    return [...this.disclosures];
  }
}

/** Add one result-level component while preserving the registry's full shape. */
export function engageResultComponent(
  entries: ComponentStatusEntry[],
  component: ComponentId,
  status?: RuleStatus,
): ComponentStatusEntry[] {
  const tracker = new ComponentStatusTracker();
  tracker.merge(entries);
  tracker.engage(component, status);
  return tracker.entries();
}

const VALIDITY_RANK: Record<ResultValidity, number> = {
  OK: 0,
  APPROXIMATE: 1,
  WITHHELD: 2,
};

/** The more severe of two validity levels: OK < APPROXIMATE < WITHHELD. */
export function worstValidity(a: ResultValidity, b: ResultValidity): ResultValidity {
  return VALIDITY_RANK[a] >= VALIDITY_RANK[b] ? a : b;
}

/**
 * The §2.3 mapping from engaged component statuses to a row's own validity.
 *   1. engaged UNSUPPORTED and substitutive -> WITHHELD
 *   2. otherwise any engaged non-VERIFIED   -> APPROXIMATE
 *   3. otherwise                            -> OK
 */
export function validityFromComponents(
  entries: ComponentStatusEntry[],
): ResultValidity {
  const engaged = entries.filter((e) => e.engaged);
  if (engaged.some((e) => e.status === "UNSUPPORTED" && e.substitutive)) return "WITHHELD";
  if (engaged.some((e) => e.status !== "VERIFIED")) return "APPROXIMATE";
  return "OK";
}

/** A figure may drive a recommendation only when every engaged component is VERIFIED. */
export function isAdviceGrade(status: RuleStatus): boolean {
  return status === "VERIFIED";
}

/** The engaged, non-VERIFIED components that block generated advice. */
export function adviceBlockers(
  entries: ComponentStatusEntry[],
): ComponentStatusEntry[] {
  return entries.filter((e) => e.engaged && !isAdviceGrade(e.status));
}

/**
 * Components that may change an automatic ordering to the legacy deterministic
 * fallback. VALID-2 coverage components suppress downstream recommendations
 * but do not change the selected projection, preserving numerical anchors.
 */
export function automaticSelectionBlockers(
  entries: ComponentStatusEntry[],
): ComponentStatusEntry[] {
  return adviceBlockers(entries).filter(
    (entry) =>
      (COMPONENT_STATUS_REGISTRY[entry.component] as ComponentStatusDefinition)
        .blocksAutomaticSelection === true,
  );
}




export type ProvinceKey =
  | "AB"
  | "BC"
  | "MB"
  | "NB"
  | "NL"
  | "NS"
  | "NT"
  | "NU"
  | "ON"
  | "PE"
  | "QC"
  | "SK"
  | "YT"
  | "CUSTOM";

/** Pension jurisdiction governing locked-in (LIRA/LIF) money. */
export type JurisdictionKey =
  | "ON"
  | "FED"
  | "AB"
  | "MB"
  | "NS"
  | "NB"
  | "BC"
  | "QC"
  /** Saskatchewan is UNSUPPORTED in Batch 0C (Erratum 4); saved plans must still load. */
  | "SK";

export type AccountType =
  | "RRSP"
  | "RRIF"
  | "LIRA"
  | "LIF"
  | "DCPP"
  /** Manitoba prescribed RRIF: RRIF minimums, no maximum, pension-eligible at 65+. */
  | "PRRIF"
  | "TFSA"
  | "NONREG";

/** 'A' and 'B' are the two people; 'JOINT' is owned together. */
export type OwnerKey = "A" | "B" | "JOINT";

export type PersonKey = "A" | "B";

/**
 * Relationship status. Married and common-law partners are spouses for
 * income-splitting, spousal rollovers and the CPP survivor's pension.
 * 'partners' get none of the three. 'single' is a one-person plan.
 */
export type PlanType = "single" | "married" | "commonlaw" | "partners";

export type WithdrawalStrategy =
  | "auto"
  | "nonreg_reg_tfsa"
  | "reg_nonreg_tfsa"
  | "tfsa_nonreg_reg"
  | "prorata";

/** A dated benefit stream entered as the age-65 entitlement. */
export interface BenefitInput {
  /** Annual amount in today's dollars, as the age-65 entitlement. */
  amt: number;
  /** Age the benefit starts. */
  age: number;
}

/**
 * Source classification for a bridge-style benefit.
 *
 * CRA treats bridging benefits as *temporary* benefits, distinct from RPP
 * lifetime retirement benefits, so a payment is not pension-income-credit
 * eligible merely because it is labelled "bridge" or paid by an RPP.
 * Only a stream classified as an RPP lifetime retirement benefit may be
 * affirmed as eligible; RCA/SERP/non-registered supplements never can be.
 */
export type BridgeSourceClass =
  | "RPP_BRIDGE"
  | "RPP_LIFETIME"
  | "RCA"
  | "SERP"
  | "NONREG"
  | "OTHER";

export interface BridgeInput {
  /** Annual bridge benefit in today's dollars. */
  amt: number;
  /** Age the bridge ends (usually 65, when CPP/OAS begin). */
  end: number;
  /**
   * Optional source classification. Absent on plans saved before this field
   * existed; absent is treated as "RPP_BRIDGE" (temporary, not eligible).
   */
  sourceClass?: BridgeSourceClass;
  /**
   * Explicit affirmation that the stream is an RPP lifetime retirement
   * benefit. Defaults to false; never inferred. Not yet user-facing — a future
   * batch must add the input and its disclosure text.
   */
  eligibleAffirmed?: boolean;
}

/**
 * A bridge stream enters the pension income credit and pension splitting only
 * when it is explicitly affirmed AND its source class permits affirmation.
 */
export function bridgeIsPensionEligible(b: BridgeInput | undefined): boolean {
  if (!b) return false;
  return b.eligibleAffirmed === true && b.sourceClass === "RPP_LIFETIME";
}


/**
 * CPP-5 (issue #98): optional, explicit CPP retirement-pension component
 * record (CPP Act s.46(1)(a), (b), (c)).
 *
 * Same basis as `cpp.amt`: ANNUAL amounts in today's dollars, as the age-65
 * entitlement, that is, WITHOUT the s.46(3)-(6) early/late claiming-age
 * factor. The three portions must add up to `cpp.amt` (to the cent). They are
 * never derived, prorated, defaulted or split from `cpp.amt`; when the record
 * is absent the component calculation is simply not used.
 */
export interface CppComponentInput {
  /** s.46(1)(a): 25% of average monthly pensionable earnings, annualized. */
  base: number;
  /** s.46(1)(b): 8.33% of first additional monthly pensionable earnings, annualized. */
  firstAdditional: number;
  /** s.46(1)(c): 33.33% of second additional monthly pensionable earnings, annualized. */
  secondAdditional: number;
}

export interface PersonInput {
  id: PersonKey;
  firstName: string;
  lastName: string;
  /** Date of birth, ISO yyyy-mm-dd. Authoritative when a draft is normalized. */
  dob?: string;
  /** Runtime current age in whole years; persisted drafts may use it as a legacy fallback. */
  curAge: number;
  /** Retirement age. Use 999 for "already retired / never works". */
  retAge: number;
  /** Pre-retirement employment income, today's dollars. */
  employ: number;
  /** Age at death for survivor modelling. 0 = not modelled. */
  deathAge: number;
  cpp: BenefitInput;
  /**
   * CPP-5 (issue #98): optional CPP component record. Absent on every plan
   * saved before this field existed; absent means the legacy survivor
   * calculation runs exactly as before.
   */
  cppComponents?: CppComponentInput | null;
  oas: BenefitInput;
  /** Defined-benefit workplace pension. */
  pen: BenefitInput;
  bridge: BridgeInput;
  gender?: string;
  /**
   * Current available TFSA contribution room at the plan start date, as shown
   * by CRA. Used verbatim in the plan-start year (Erratum 2) — it already
   * includes this year's dollar limit. Null means unknown, which is zero
   * verified capacity, never the annual limit and never unlimited.
   */
  tfsaRoom?: number | null;
  /** Current available RRSP *contribution room* at the plan start date. */
  rrspRoom?: number | null;
  /**
   * RRSP deduction limit from the Notice of Assessment. Optional; when absent
   * it is derived from the CRA identity
   * `deduction limit = contribution room + undeducted contributions`.
   */
  rrspDeductionLimitOpen?: number | null;
  /** Contributions already made but not yet deducted. */
  rrspUndeductedContributions?: number | null;
  /**
   * Pension adjustment for the plan-start year. Null means unknown; for a
   * pension-plan member a zero PA is only ever a disclosed estimate.
   */
  pensionAdjustment?: number | null;
  /** TFSA withdrawals in the year before the plan starts, if reported. */
  tfsaWithdrawalsPriorYear?: number | null;
  /** Earned income history, most recent last. Optional. */
  earnedIncomeHistory?: number[];
  /**
   * Issue #149: the member's own annual contribution to a registered pension
   * plan, in today's dollars, deducted under ITA s.147.2(4) and s.8(1)(m).
   * Paid in each year the person has employment income and indexed as
   * employment income is. `null` or absent means unknown (a working member
   * of a workplace pension then engages `pension.memberContributionUnrecorded`);
   * an explicit zero means none. A plan without the field is unchanged.
   */
  pensionContribution?: number | null;

}

/** Non-registered return mix, as fractions summing to 1. */
export interface ReturnMix {
  int: number;
  div: number;
  cg: number;
}

export interface AccountInput {
  id: string;
  name: string;
  type: AccountType;
  owner: OwnerKey;
  /** Current balance. */
  bal: number;
  /** Equity allocation percent, 0-100. */
  eq: number;
  /** Adjusted cost base (non-registered). */
  acb: number;
  /** Explicit conversion age. 0 = auto (RRSP at 71, LIRA/DC at retirement). */
  conv: number;
  /** Percent of a LIRA/LIF to unlock into an RRSP. 0 = none. */
  unlock: number;
  juris: JurisdictionKey;
  /**
   * Expected return for this account as a fraction, overriding the blend
   * implied by the equity allocation. Null/undefined means "use the blend".
   */
  retOverride?: number | null;
  /** Annual contribution in today's dollars. */
  contrib: number;
  /** Contribute until this owner age. 0 = no end. */
  contribEnd: number;
  /**
   * Issue #149: an employer's annual contribution, in today's dollars, added
   * to the account without being taken from the household's cash and indexed
   * as employment income is. Paid in each year the owner has employment
   * income, up to `employerContribEnd`. Accepted only on a DCPP account (an
   * employer contribution to a registered pension plan is not a taxable
   * benefit, ITA s.6(1)(a)(i)). On any other account type it is refused with
   * the named reason of `pension.employerContributionRefused`. Absent, null
   * or zero means none.
   */
  employerContrib?: number | null;
  /** Issue #149: the owner age after which the employer stops contributing. 0 or absent = no end. */
  employerContribEnd?: number | null;
  /** Scheduled annual withdrawal in today's dollars. */
  wd: number;
  wdStart: number;
  wdEnd: number;
  mix: ReturnMix;
  /**
   * Batch 0D (§6.1). Optional explicit distribution yields, as non-negative
   * fractions of the balance. When absent the legacy `mix` convention applies,
   * so saved plans need no migration. Non-eligible dividends are deliberately
   * absent: §6.2 remains an open gap in the verified rules layer.
   */
  yields?: {
    interest?: number | null;
    eligDiv?: number | null;
    cgDist?: number | null;
    roc?: number | null;
  } | null;
}

export interface ExpenseInput {
  /** Stable row id, used as a UI key. */
  id?: string;
  name: string;
  /** Person A's age when the expense lands. */
  age: number;
  /** Amount in today's dollars. */
  amt: number;
}

export interface OtherIncomeInput {
  /** Stable row id, used as a UI key. */
  id?: string;
  name: string;
  /** Annual amount in today's dollars. */
  amt: number;
  owner: OwnerKey;
  start: number;
  end: number;
  taxable: boolean;
  indexed: boolean;
}

export interface LumpSumInput {
  /** Stable row id, used as a UI key. */
  id?: string;
  name: string;
  /** Owner's age when it arrives. */
  age: number;
  amt: number;
  dest: AccountType;
  owner: PersonKey;
  taxable: boolean;
}

export interface HardAssetInput {
  /** Stable row id, used as a UI key. */
  id?: string;
  name: string;
  /** Current value. */
  val: number;
  /** Annual appreciation as a fraction (0.03 = 3%). */
  apr: number;
  /** Person A's age at full sale. 0 = never. */
  sale: number;
  /** Person A's age at a future purchase. 0 = already owned. */
  buyAge?: number;
  /** Purchase price in today's dollars, for a future purchase. */
  buyCost?: number;
  /** Person A's age at downsize. 0 = never. */
  dsAge: number;
  /** Percent of value freed by the downsize. */
  dsPct: number;
  /** Whether a gain on sale is taxable (a principal residence is not). */
  taxable: boolean;
  acb: number;
  /** Selling costs (commission, legal, staging) in today's dollars. */
  sellCost?: number;
}

export interface LiabilityInput {
  /** Stable row id, used as a UI key. */
  id?: string;
  name: string;
  bal: number;
  /** Annual interest rate as a fraction. */
  rate: number;
  /** Annual payment. The UI collects a monthly figure and multiplies by 12. */
  pay: number;
  /**
   * Years left to pay the loan off. Presentation only — the projection runs
   * off balance, rate and payment — but it lets the tool calculate a payment.
   */
  amortYears?: number;
  /*
   * Issue #131 optional debt terms. Each is absent or `null` when unknown.
   * The optimization evaluation core reads them. The projection reads only
   * `interestDeductible`, and only when the run is asked to make an extra
   * payment on this debt (to engage `debt.interestDeductibility`), so a plan
   * without an extra payment projects exactly as before, with or without
   * these terms.
   */
  kind?: LiabilityKind | null;
  /** Minimum annual payment the contract requires. */
  minPayment?: number | null;
  rateType?: "fixed" | "variable" | null;
  /** Annual prepayment the contract allows without penalty, in dollars. */
  prepaymentAllowance?: number | null;
  /** Whether the interest is deductible for income tax. */
  interestDeductible?: boolean | null;
  /** Renewal or maturity date, ISO `YYYY-MM-DD`. Recorded only; not modelled. */
  renewalDate?: string | null;
}

export type LiabilityKind = "mortgage" | "line_of_credit" | "loan" | "credit_card" | "other";

/**
 * Issue #131: an extra payment on one debt, applied after the year's
 * scheduled payment. Amount is annual, in today's dollars (indexed like a
 * goal save), and applies only while `owner` is alive and below their
 * retirement age. Capped each year at `annualCap` (nominal) when given and at
 * the remaining balance.
 */
export interface ExtraDebtPayment {
  /** Index into `PlanInputs.liabilities`. */
  liabilityIndex: number;
  amt: number;
  owner: PersonKey;
  annualCap?: number | null;
}

/** Tax settings that the original tool exposed as editable advanced fields. */
export interface TaxSettings {
  provinceKey: ProvinceKey;
  /** Federal basic personal amount (maximum, before phase-out). */
  fedBPA: number;
  /** Provincial basic personal amount. */
  provBPA: number;
  /** OAS recovery-tax threshold. */
  oasThresh: number;
  /** LIF maximum reference rate, percent. */
  lifRate: number;
}

export interface PlanInputs {
  /** Tax year whose constants apply. */
  taxYear: number;
  planType: PlanType;
  /** Project to Person A's age. */
  endAge: number;
  /** Annual inflation as a fraction. */
  inflation: number;
  /**
   * Batch 0D. Annual indexation rate applied to statutory amounts in years
   * beyond the last published tax table. Null/absent = use `inflation`.
   */
  indexationRate?: number | null;
  /** Household after-tax spending need in retirement, today's dollars. */
  spendNeed: number;
  /**
   * Household after-tax spending today, while still working. Null means the
   * client has not said, and retirement spending is used throughout.
   */
  currentSpend?: number | null;
  /** Expected equity return as a fraction. */
  eqRet: number;
  /** Expected fixed-income return as a fraction. */
  fiRet: number;
  /** Share of a deceased's DB pension continuing to the survivor, as a fraction. */
  survivorPct: number;
  strategy: WithdrawalStrategy;
  tax: TaxSettings;
  people: PersonInput[];
  accounts: AccountInput[];
  expenses: ExpenseInput[];
  otherIncome: OtherIncomeInput[];
  lumpSums: LumpSumInput[];
  hardAssets: HardAssetInput[];
  liabilities: LiabilityInput[];
}

/* ------------------------------------------------------------------ */
/* Tax engine shapes                                                   */
/* ------------------------------------------------------------------ */

export interface IncomeComponents {
  ordinary: number;
  eligDiv: number;
  capGainsTaxable: number;
  /**
   * @deprecated Erratum 5 — legacy single scalar. Still accepted, and treated
   * as `pensionEligibleAnyAge`, so hand-built inputs keep their meaning.
   */
  pensionEligible?: number;
  /**
   * Erratum 5: RPP lifetime retirement benefits (plus a bridge affirmed as
   * RPP_LIFETIME). Credit-eligible at ANY age, for the pensioner and for a
   * transferee who receives it through a T1032 split.
   */
  pensionEligibleAnyAge?: number;
  /**
   * Erratum 5: RRIF / LIF / PRRIF cash. Already gated to 65+ for the holder by
   * Erratum 1; for a transferee it counts only if the TRANSFEREE is 65+.
   */
  pensionEligible65Plus?: number;
  oasReceived: number;
  age: number;
  /**
   * RRSP deduction claimed this year. A Division C style deduction: it reduces
   * both taxable income and the net-income base that credits and the OAS
   * recovery tax are measured against.
   */
  rrspDeduction?: number;
  /**
   * Issue #129: employee CPP, CPP2 and EI premiums for the year, calculated by
   * `employeePayrollPremiums` and passed explicitly. Absent means none: the
   * tax is then exactly what it was before this field existed.
   */
  payroll?: EmployeePayrollPremiums;
  /**
   * Issue #149: registered pension plan contributions deductible this year
   * (ITA s.147.2(4), deducted in computing employment income under
   * s.8(1)(m); line 20700 of the return). Absent or zero means none: the tax
   * is then exactly what it was before this field existed.
   */
  rppDeduction?: number;
}

/**
 * Issue #149: limitations carried with every result in which a member's
 * registered pension plan contribution is deducted. Not removable by any
 * user input.
 */
export const PENSION_CONTRIBUTION_LIMITATIONS = [
  "One contribution amount is used for all of a member's pay: plans that charge a lower rate up to the CPP earnings ceiling (YMPE) and a higher rate above it must be entered as the total contribution.",
  "Past-service purchases and additional voluntary contributions to a registered pension plan are not modelled; only the contribution entered is deducted.",
  "Contribution holidays are not modelled: the entered contribution is assumed to be paid in every year the member has employment income.",
  "The pension adjustment is an entered fact and is not derived from the pension contributions. For every later year the RRSP room ledger subtracts the same entered amount, not indexed, from that year's new room (or zero, as a disclosed estimate, when it is not entered), so RRSP room in later years may be misstated for a pension plan member.",
  "No statutory or plan limit is applied to pension contributions: the money purchase limit, the limit of 18% of compensation and the plan's own terms are not checked. A contribution above them is treated as entered, and is limited only to the year's employment income.",
] as const;

/** Issue #149: one person's registered pension plan contributions for one projection year. */
export interface PensionContributionRowEntry {
  personIndex: number;
  /** The member's contribution entered on the person (`PersonInput.pensionContribution`), withheld from pay. */
  memberContribution: number;
  /** The person's own contributions to DCPP accounts (`AccountInput.contrib`), paid from household cash. */
  dcppMemberContribution: number;
  /** ITA s.147.2(4) deduction: the sum of the two member amounts. */
  deduction: number;
  /** Employer contributions added to the person's DCPP accounts; never household cash and never income. */
  employerContribution: number;
}

/**
 * Issue #129: limitations carried with every supported premium result. Not
 * removable by any user input.
 */
export const PAYROLL_PREMIUM_LIMITATIONS = [
  "Employment income is assumed to be pensionable employment under the Canada Pension Plan and insurable employment under the Employment Insurance Act.",
  "All employment income in a year is assumed to come from one employer; overpayments from several employers are neither modelled nor refunded.",
  "No election to stop contributing to the CPP is assumed: a worker aged 65 to 69 who receives a CPP retirement pension is assumed to keep contributing.",
  "The post-retirement benefit earned by contributions made after the CPP retirement pension starts is not modelled.",
  // Added by the independent verification of 2026-12-07 (issue #129): a
  // complete return for an employee also claims this federal credit, which
  // the engine has never modelled. Disclosed with every supported result
  // until it is modelled.
  "The Canada employment amount, a federal tax credit for employees, is not modelled, so federal tax is overstated by a small amount for each employed person (about $210 in 2026).",
] as const;

/** Issue #129: why a person's premiums were not deducted in a year. */
export type PayrollUnsupportedCode =
  "QUEBEC_QPP_QPIP_NOT_MODELLED" | "PROVINCE_CREDIT_NOT_VERIFIED" | "YEAR_NOT_IN_RULES_DATA";

/** Issue #129: one employed person's premium outcome for one projection year. */
export type PayrollPremiumRowEntry =
  | {
      personIndex: number;
      status: "computed";
      employmentIncome: number;
      premiums: EmployeePayrollPremiums;
      /** Cash withheld: the sum of the four premiums. */
      total: number;
      /** ITA s.60(e.1) deduction: first plus second additional contributions. */
      enhancedDeduction: number;
      /** ITA s.118.7 credit base: base CPP plus EI. */
      creditBase: number;
      /** True when the whole-year age proxy makes this a part-year case. */
      partYear: boolean;
    }
  | {
      personIndex: number;
      status: "unsupported";
      employmentIncome: number;
      reasonCode: PayrollUnsupportedCode;
      reason: string;
    };

/** Issue #129: one person's employee premiums for one year, in dollars. */
export interface EmployeePayrollPremiums {
  /** CPP Act s.8(1) base contribution: credit base, ITA s.118.7 B(b). */
  cppBase: number;
  /** CPP Act s.8(1.1) first additional contribution: deductible, ITA s.60(e.1). */
  cppFirstAdditional: number;
  /** CPP Act s.8(1.2) second additional contribution: deductible, ITA s.60(e.1). */
  cppSecondAdditional: number;
  /** EI Act s.67 employee premium: credit base, ITA s.118.7 B(a). */
  ei: number;
}


export interface TaxResult {
  tax: number;
  taxable: number;
  netIncome: number;
  oasClawback: number;
  /** Tax before the OAS recovery tax, used for marginal-rate probing. */
  marginalBase: number;
}

export interface HouseholdTaxResult {
  tax: number;
  perPerson: TaxResult[];
  /** Amount of pension income shifted between spouses. */
  splitAmt: number;
  /** Index of the person who transferred income, or -1. */
  dir: number;
}

/* ------------------------------------------------------------------ */
/* Projection output                                                   */
/* ------------------------------------------------------------------ */

export interface PerPersonRow {
  name: string;
  age: number;
  alive: boolean;
  taxable: number;
  tax: number;
}

export interface ProjectionRow {
  /** Years from the start of the projection. */
  off: number;
  /** Calendar year. */
  yr: number;
  /** Cumulative inflation factor at this offset. */
  infFac: number;
  ages: number[];
  /** Person A's age; the timeline reference. */
  age: number;
  balances: Record<string, number>;
  contribTotal: number;
  contribBy: Record<string, number>;
  totalPortfolio: number;
  assetTotal: number;
  liabTotal: number;
  netWorth: number;
  liabPay: number;
  cpp: number;
  oas: number;
  pen: number;
  employ: number;
  other: number;
  regWithdraw: number;
  tfsaWithdraw: number;
  nonregWithdraw: number;
  taxable: number;
  tax: number;
  oasClaw: number;
  splitAmt: number;
  anyDeceased: boolean;
  perPerson: PerPersonRow[];
  avgRate: number;
  margRate: number;
  afterTax: number;
  spendTarget: number;
  shortfall: number;
  /**
   * Plan-status flags. These are deliberately separate concepts:
   *
   * - `fundingShortfall` — after-tax resources could not fund the year's
   *   spending need. This is the plan-failure signal.
   * - `portfolioEmpty` — the investable portfolio is ~zero. A balance-sheet
   *   state, not by itself a failure.
   * - `portfolioExhausted` — investable assets existed earlier and have now
   *   been drawn to ~zero.
   */
  fundingShortfall: boolean;
  portfolioEmpty: boolean;
  portfolioExhausted: boolean;
  /** Total remaining in LIF accounts. */
  lifRemaining: number;
  /** True when a shortfall is driven by LIF maximum-withdrawal limits. */
  lifBound: boolean;
  /** Per-person TFSA/RRSP room ledger for this year (Batch 0B). */
  roomLedger: PersonRoomYear[];
  /** Total RRSP deduction claimed by the household this year. */
  rrspDeduction: number;
  /**
   * Batch 0D. After-tax cash above the spending target that was contributed
   * back to the portfolio (TFSA to room, then non-registered) instead of
   * disappearing. Typically a forced RRIF-minimum year.
   */
  surplusSwept: number;
  /**
   * Batch 0D. Taxable non-registered distributions accrued this year:
   * interest + eligible dividends + the taxable half of capital-gains
   * distributions and of any gain realized by return of capital. These accrue
   * in loss years too (§6.1).
   */
  distributionsTaxable: number;
  /** True when this year's tax table was derived by indexation, not published. */
  taxYearDerived: boolean;
  /** VALID-1: this row's validity, after forward propagation. */
  validity: ResultValidity;
  /** VALID-1: accumulated reasons, deduplicated by code. */
  validityReasons: ValidityReason[];
  /**
   * CPP-5 (issue #98): per-survivor record of which survivor's-pension path
   * ran this year. Present ONLY on rows where a surviving spouse is paid a
   * survivor's pension and at least one spouse supplied a CPP component
   * record; absent otherwise, so plans without the record are unchanged.
   */
  cppSurvivorS58?: CppSurvivorS58RowEntry[];
  /**
   * Issue #129: household employee CPP, CPP2 and EI premiums withheld this
   * year (supported cases only), already deducted from `afterTax`. Present
   * only in a year with employment income (zero when every employed case is
   * unsupported), so a plan without employment is unchanged byte for byte.
   */
  payrollPremiums?: number;
  /**
   * Issue #129: per-person premium outcome. Present only in a year with
   * employment income; a year without it carries no key at all.
   */
  payrollPremiumEntries?: PayrollPremiumRowEntry[];
  /**
   * Issue #149: household registered pension plan contributions withheld
   * from pay this year (`PersonInput.pensionContribution`), already deducted
   * from `afterTax`, as premiums are. DCPP account contributions stay in
   * `contribTotal`. Present only in a year with a pension contribution or an
   * employer contribution, so a plan without either is unchanged byte for byte.
   */
  pensionContributions?: number;
  /** Issue #149: per-person pension contribution outcome; present only with `pensionContributions`. */
  pensionContributionEntries?: PensionContributionRowEntry[];
}

/** CPP-5: a stated limitation of the s.58(2) component result. */
export interface CppS58Limitation {
  code:
    | "INTERNATIONAL_AGREEMENT_NOT_ASSESSED"
    | "POST_RETIREMENT_DISABILITY_BENEFIT_NOT_MODELLED"
    | "FUTURE_VALUES_PROJECTED_AT_PLAN_INFLATION";
  detail: string;
}

/** CPP-5: one survivor's s.58(2) outcome for one projection year. */
export type CppSurvivorS58RowEntry =
  | {
      personIndex: number;
      path: "s58(2)-components";
      branch: "s58(2)(a)" | "s58(2)(c)";
      /** Annual survivor's pension added to the survivor's CPP income (unrounded). */
      annualSurvivorPension: number;
      /** What the legacy scalar calculation would have produced this year. */
      legacyAnnualSurvivorPension: number;
      /** Annual base-portion ceiling, 25% of the MPEA, s.45(2)-adjusted. */
      annualBaseCeiling: number;
      /** Ceiling year: later of the qualifying year and own-pension commencement year. */
      baseCeilingYear: number;
      ledger: {
        base: number;
        firstAdditional: number;
        secondAdditional: number;
        flatRateTerm: number;
        baseCeilingTrim: number;
      };
      /**
       * Conditions this figure depends on that the plan cannot confirm for
       * the client. Never empty: the result is not presented as holding for
       * an individual without them.
       */
      limitations: CppS58Limitation[];
    }
  | {
      personIndex: number;
      path: "legacy-fallback";
      /** Stable machine-readable reason. Tests assert this. */
      reasonCode: CppS58UnsupportedCode;
      reason: string;
      legacyAnnualSurvivorPension: number;
    };

/** CPP-5: every named reason the component path declines a case. */
export type CppS58UnsupportedCode =
  | "MISSING_COMPONENT_INPUTS"
  | "INVALID_COMPONENT_INPUTS"
  | "COMPONENTS_INCONSISTENT_WITH_CPP_AMOUNT"
  | "OWN_RETIREMENT_PENSION_NOT_PAYABLE"
  | "S46_5_DOWNWARD_ADJUSTMENT"
  | "QPP_NOT_MODELLED"
  | "BASE_CEILING_YEAR_NOT_IN_RULES_DATA"
  | "S58_2_B"
  | "S58_2_D"
  | "NEGATIVE_BASE_CEILING_ROOM";

export interface AccountMeta {
  id: string;
  name: string;
  type: AccountType;
}

export interface ProjectionResult {
  rows: ProjectionRow[];
  acctMeta: AccountMeta[];
  opts: TaxSettings;
  taxYear: number;
  curAge: number;
  endAge: number;
  couple: boolean;
  people: PersonInput[];
  /**
   * False when the household holds no investable assets at any point in the
   * projection. An intake/information state, never a plan failure.
   */
  hadInvestableAssets: boolean;
  /** Distinct room/contribution disclosures raised anywhere in the run. */
  roomDisclosures: string[];
  /**
   * Locked-in (Batch 0C) disclosures: withheld calculations for UNSUPPORTED
   * jurisdictions and flagged APPROXIMATE numbers, gated at the point of use.
   */
  lockedInDisclosures: string[];
  /** Input-contract problems (e.g. the RRSP CRA identity failing). */
  roomValidationErrors: string[];
  /**
   * Batch 0D. Raised once when any projected year uses a tax table derived by
   * indexation rather than a published one — an APPROXIMATE input that must be
   * disclosed wherever those years' numbers are shown (§13).
   */
  taxYearDisclosures: string[];
  /** Batch 0D. Non-registered distribution/ACB notices (e.g. ROC through zero). */
  nonregDisclosures: string[];
  /**
   * Issue #129: payroll-premium limitations (every supported result) and the
   * named reasons for any unsupported case. Present only when non-empty, so a
   * plan without employment income is unchanged byte for byte.
   */
  payrollDisclosures?: string[];
  /**
   * Issue #149: pension-contribution limitations and named reasons. Present
   * only when non-empty, so a plan without the new inputs is unchanged.
   */
  pensionContributionDisclosures?: string[];
  /**
   * Registry-backed rule components. VALID-2 includes the pre-existing VALID-1
   * components plus locked-in, derived-tax-year, estate, age-basis and payroll
   * coverage used by the advice gates.
   */
  componentStatuses: ComponentStatusEntry[];
  /**
   * Aggregation of row validity, for display only. Worst row, reasons
   * deduplicated by code. MUST NOT appear in any conditional anywhere in the
   * engine. Gating is always per component at the point of use.
   */
  validity: ResultValidity;
  validityReasons: ValidityReason[];
}


/** A projection plus the withdrawal strategy that produced it. */
export interface PlanResult extends ProjectionResult {
  /** The ordering actually used. */
  chosenStrategy: WithdrawalStrategy;
  /** True when "auto" picked the ordering rather than the user. */
  autoSelected: boolean;
  /**
   * Batch 0D (§7.8). The auto tie-break ranks orderings on an APPROXIMATE
   * after-tax estate (flat 38% / 8% haircuts), not a terminal-year return.
   * `"APPROXIMATE"` is present on an auto-selected result whose tie-break rests
   * on that approximation. `"WITHHELD"` is present when automatic selection was
   * suppressed — `autoSelected` is then false and `autoSelectionBlockers` names
   * the components responsible. Surfaced wherever the chosen strategy is shown.
   */
  autoSelectionStatus?: "APPROXIMATE" | "WITHHELD";
  autoSelectionNote?: string;
  /** Component identifiers that suppressed automatic selection. */
  autoSelectionBlockers?: string[];
}

/**
 * Scenario hooks. The original tool used these to run what-if variants
 * (fee drag, market shocks, delayed CPP, downsizing) without duplicating
 * the engine.
 */
export interface MarketShock {
  /** Person A's age when the shock begins. */
  age: number;
  /** Equity return during the shock, in percent. */
  pct: number;
  /** How many years it lasts. */
  years: number;
}

export interface GoalSave {
  amt: number;
  type: AccountType;
  /**
   * Required for engine-generated saving: room is per person, so an
   * engine-generated contribution must name whose ledger it uses. The engine
   * never manufactures an owner.
   */
  owner: PersonKey;
}


export interface ProjectionOverride {
  strategy?: WithdrawalStrategy;
  /**
   * Explicit projection start year. Optional. When omitted the projection uses
   * the current calendar year, exactly as before. Runtime-only: this is not
   * persisted with a plan, and saved plans require no migration.
   */
  startYear?: number;
  /** Replace the spending target outright. */
  spendSet?: number;
  /** Add to the spending target. */
  spendAdj?: number;
  /** Add to the pre-retirement (current) spending target. */
  currentSpendAdj?: number;
  /** Shift every retirement age by this many years. */
  retAdj?: number;
  /** Add to every account's return (e.g. -0.012 for fee drag). */
  retDelta?: number;
  /** Force this unlock percentage on all locked-in accounts. */
  unlockAll?: number;
  shocks?: MarketShock[];
  goalSave?: GoalSave;
  goalSaves?: GoalSave[];
  /** Issue #131: extra debt payments. Absent or empty leaves the run unchanged. */
  extraDebtPayments?: ExtraDebtPayment[];
  /** Mutate people before the run (e.g. change a CPP start age). */
  mods?: (people: PersonInput[]) => void;
  /** Mutate accounts before the run (e.g. change a conversion age). */
  acctMod?: (accounts: WorkingAccount[]) => void;
  /** Mutate hard assets before the run (e.g. add a downsize). */
  assetMod?: (assets: WorkingAsset[]) => void;
}

/** An account as mutated during a projection run. */
export interface WorkingAccount extends AccountInput {
  /** Blended expected return, derived from the equity allocation. */
  ret: number;
  /**
   * Cumulative fraction (0–1) of this locked-in account already unlocked.
   * Batch 0C: replaces the one-shot `_split` boolean so a partial unlock at 55
   * and a later full unlock at 65 are both representable. `_split` is still
   * read at load time for saved-plan compatibility.
   */
  unlockedFraction?: number;
  /** @deprecated Batch 0C legacy flag, migrated to `unlockedFraction` on load. */
  _split?: boolean;
  /** Id of the destination account created by an unlock from this account. */
  _unlockDestId?: string;
}

/** A hard asset as mutated during a projection run. */
export interface WorkingAsset extends HardAssetInput {
  sold: boolean;
  dsDone?: boolean;
}
