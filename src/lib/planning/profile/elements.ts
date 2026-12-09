/**
 * Element-by-element disposition of the HouseholdProfile (issue #130).
 *
 * mapped: reaches an engine input through `profileToDraft`.
 * carried: stored in the profile only; the engine has no use for it today.
 * unmapped: the engine has no model of it; `profileToDraft` reports a
 *   `MappingIssue` naming it whenever it is present.
 *
 * docs/HOUSEHOLD-PROFILE.md lists every key of this table; a test enforces it.
 */

import { ACCOUNT_TYPE_RULES } from "./ownership";
import type { ProfileAccountType } from "./types";

export type Disposition = "mapped" | "carried" | "unmapped";

/**
 * What an element the engine does not take as entered can do to the result
 * (owner direction of 2026-12-08: every such element is reviewed).
 *
 * - `none`: it cannot change the projection; `because` says why.
 * - `blocks`: it can, so the mapping raises a blocking issue; `when` says in
 *   which case. The plan is then not complete and no outlook is given.
 * - `limitation`: it can, in a case the profile does not hold enough to
 *   detect. It is reported with the result and is listed for the owner.
 */
export type ElementImpact =
  | { kind: "none"; because: string }
  | { kind: "blocks"; when: string }
  | { kind: "limitation"; detail: string };

export interface ElementDisposition {
  disposition: Disposition;
  /** Engine input (PlanDraft path) for mapped elements; the reason otherwise. */
  note: string;
  /** Required for every carried or unmapped element (a test enforces it). */
  impact?: ElementImpact;
}

const none = (because: string): ElementImpact => ({ kind: "none", because });
const blocks = (when: string): ElementImpact => ({ kind: "blocks", when });

const accountTypeElements = Object.fromEntries(
  (Object.keys(ACCOUNT_TYPE_RULES) as ProfileAccountType[]).map((t) => {
    const r = ACCOUNT_TYPE_RULES[t];
    return [
      `accounts.type.${t}`,
      r.engineType
        ? { disposition: "mapped", note: `accounts[].type = ${r.engineType}` }
        : {
            disposition: "unmapped",
            note: r.unmappedReason ?? "No engine model.",
            impact: blocks(
              r.omittedBalanceMatters === false
                ? "it has contributions or withdrawals. Its balance is set aside for someone else's purpose and is not part of the retirement projection"
                : "its balance is unknown or not zero, or it has contributions or withdrawals",
            ),
          },
    ];
  }),
) as Record<string, ElementDisposition>;

export const PROFILE_ELEMENTS: Record<string, ElementDisposition> = {
  schemaVersion: {
    disposition: "carried",
    note: "Persistence version; parseProfile refuses unknown versions.",
    impact: none("It is not a fact about the household."),
  },
  primaryPersonId: { disposition: "mapped", note: "Selects engine slot A (people[0])." },
  "people[].id": {
    disposition: "mapped",
    note: "Engine slot via engineSlots(); never positional.",
  },
  "people[].firstName": { disposition: "mapped", note: "people[].firstName" },
  "people[].lastName": { disposition: "mapped", note: "people[].lastName" },
  "people[].dateOfBirth": {
    disposition: "mapped",
    note: "people[].dob. A recorded date that is not a usable calendar date blocks the plan; it is never set aside in favour of the age.",
  },
  "people[].ageAtEntry": { disposition: "mapped", note: "people[].curAge (legacy fallback)" },
  "people[].gender": { disposition: "mapped", note: "people[].gender" },
  "people[].retirement": {
    disposition: "mapped",
    note: "people[].retAge. A planned age maps as given. Already retired or not working maps to the youngest the person can be in the plan's tax year, never to the engine's 999 (which means no age was given and behaves as never retiring). Unknown stays missing.",
  },
  "people[].survivorScenario": {
    disposition: "mapped",
    note: "people[].deathAge (not modelled = 0, not answered = null). A modelled death blocks the plan for one adult, whose death age the engine ignores, and when the age is not after the person's current age.",
  },
  "people[].cpp": {
    disposition: "mapped",
    note: "people[].cpp {amt (annualized), age}. A start age before 60 blocks the plan: the engine pays from whatever age it is given.",
  },
  "people[].oas": {
    disposition: "mapped",
    note: "people[].oas {amt (annualized), age}. A start age before 65 blocks the plan.",
  },
  "people[].room.rrspContributionRoom": { disposition: "mapped", note: "people[].rrspRoom" },
  "people[].room.rrspDeductionLimit": {
    disposition: "mapped",
    note: "people[].rrspDeductionLimitOpen",
  },
  "people[].room.rrspUndeductedContributions": {
    disposition: "mapped",
    note: "people[].rrspUndeductedContributions",
  },
  "people[].room.pensionAdjustment": { disposition: "mapped", note: "people[].pensionAdjustment" },
  "people[].room.tfsa": { disposition: "mapped", note: "people[].tfsaRoom" },
  "people[].room.*.asOf": {
    disposition: "carried",
    note: "The engine treats room as current at the plan start.",
    impact: none(
      "It says how current a room figure is; the figure itself is what the engine uses.",
    ),
  },
  "people[].room.fhsa": {
    disposition: "unmapped",
    note: "The engine has no FHSA model.",
    impact: none(
      "Room matters only with an FHSA, and an FHSA account blocks the plan itself when it holds money or has contributions.",
    ),
  },
  relationship: {
    disposition: "mapped",
    note: "planType. A value that is not one of the four relationships blocks the plan and never reaches the engine, which would give it spousal treatment.",
  },
  provinceOfResidence: {
    disposition: "mapped",
    note: "tax.provinceKey. A province the engine has no tax tables for blocks the plan and is left missing; it has tables for Ontario, British Columbia and Alberta.",
  },
  "spending.retirementTarget": { disposition: "mapped", note: "spendNeed (annualized)" },
  "spending.current": {
    disposition: "mapped",
    note: "currentSpend (annualized). Unknown blocks the plan while anyone is still to retire: the engine would spend the retirement target in its place.",
  },
  priorities: {
    disposition: "carried",
    note: "The engine does not use plan priorities.",
    impact: none("They rank recommendations; they do not enter the projection."),
  },
  planning: {
    disposition: "mapped",
    note: "taxYear, endAge, inflation, eqRet, fiRet, survivorPct, strategy, tax overrides. A tax year after the engine's last published tables blocks the plan, as does a withdrawal strategy the engine does not have.",
  },
  "employment.answerByPerson": {
    disposition: "mapped",
    note: "has none = employ 0; not answered = employ missing and the plan blocked",
  },
  "employment[].kind.employee": {
    disposition: "mapped",
    note: "people[].employ (sum of annualized gross pay)",
  },
  "employment[].kind.self_employed": {
    disposition: "unmapped",
    note: "Self-employment income has no engine model.",
    impact: blocks(
      "always. The person's employment income is left missing, never mapped as zero or as a partial total",
    ),
  },
  "employment[].kind.incorporated_owner": {
    disposition: "unmapped",
    note: "Corporate income has no engine model.",
    impact: blocks(
      "always. The person's employment income is left missing, never mapped as zero or as a partial total",
    ),
  },
  "employment[].start": {
    disposition: "carried",
    note: "The engine pays employment income from the first year of the projection, which is today's calendar year.",
    impact: blocks("the job starts after that year, or the date recorded is not a calendar date"),
  },
  "employment[].expectedEnd": {
    disposition: "carried",
    note: "The engine pays employment income in every year the person is younger than the retirement age, counting from their age today.",
    impact: blocks(
      "the job is expected to end before the last of those years, or the date recorded is not a calendar date",
    ),
  },
  "employment[].pensionable": {
    disposition: "carried",
    note: "The engine charges CPP contributions on all employment income (issue #129) and has no input for this.",
    impact: blocks("it is unknown, or recorded as not pensionable"),
  },
  "employment[].insurable": {
    disposition: "carried",
    note: "The engine charges EI premiums on all employment income (issue #129) and has no input for this.",
    impact: blocks("it is unknown, or recorded as not insurable"),
  },
  "employment[].employerName": {
    disposition: "carried",
    note: "Descriptive.",
    impact: none("A label."),
  },
  "pensions.answerByPerson": {
    disposition: "mapped",
    note: "has none = pen 0; not answered = pen missing and the plan blocked",
  },
  "pensions[].defined_benefit.pension": {
    disposition: "mapped",
    note: "people[].pen.amt (annualized). The engine reads it as the pension in the dollars of the year the member is at the stated age, and indexes it from then.",
  },
  "pensions[].defined_benefit.atAge": { disposition: "mapped", note: "people[].pen.age" },
  "pensions[].defined_benefit.bridge": {
    disposition: "mapped",
    note: "people[].bridge {amt, end, sourceClass, eligibleAffirmed}. The engine pays a bridge from the retirement age, so the plan blocks when that is a different year from the pension's start. A source class the engine does not have blocks and is left out.",
  },
  "pensions[].defined_benefit.indexation": {
    disposition: "carried",
    note: "The engine increases every pension fully with inflation after it starts and has no input for this.",
    impact: blocks("it is unknown, or anything other than full indexation"),
  },
  "pensions[].defined_benefit.survivorForm": {
    disposition: "carried",
    note: "The engine uses the plan-wide survivor share (planning.survivorPensionShare), with no guarantee period and no benefit for a death before the pension starts.",
    impact: blocks(
      "the member's death is modelled and the form is unknown, pays a different share, has a guarantee period the death falls inside, or the death comes before the pension starts",
    ),
  },
  "pensions[].defined_benefit.jurisdiction": {
    disposition: "carried",
    note: "No engine rule reads a DB plan's jurisdiction.",
    impact: none("It does not change the pension income the engine projects."),
  },
  "pensions[].defined_benefit.memberContribution": {
    disposition: "unmapped",
    note: "The engine has no input for a member's contributions to a pension plan: it neither takes them from pay nor deducts them from income (ITA s.147.2(4)).",
    impact: blocks("the member has employment income and the contribution is unknown or not zero"),
  },
  "pensions[].accountId": {
    disposition: "carried",
    note: "Names the profile account that holds the plan's money; that account is what is mapped.",
    impact: blocks(
      "there is no such account, it does not belong to the plan's member, another plan is linked to it too, it is not of the plan's kind, or the plan and the account record different pension jurisdictions",
    ),
  },
  "pensions[].defined_contribution": {
    disposition: "carried",
    note: "Plan formula carried; the linked account (DC_PENSION) is mapped.",
    impact: blocks(
      "the plan has no linked account, or the member contributes: a contribution flow into a pension account gets no deduction in the engine (see accounts[].contributions)",
    ),
  },
  "pensions[].group_rrsp": {
    disposition: "carried",
    note: "Plan formula carried; the linked account (GROUP_RRSP) is mapped.",
    impact: blocks(
      "the plan has no linked account, or the member's contribution and the linked account's contribution flow are not the same figure",
    ),
  },
  "pensions[].employeeContribution": {
    disposition: "carried",
    note: "The member's own contribution reaches the engine only as the linked account's contribution flow.",
    impact: blocks(
      "it is unknown, it is not the same figure for a year as the linked account's contribution flow, that flow does not end with the member's last year of pay, or no employment is recorded",
    ),
  },
  "pensions[].employerContribution": {
    disposition: "unmapped",
    note: "The engine has no employer contribution: it pays every account contribution out of the household's own cash.",
    impact: blocks("it is unknown or not zero"),
  },
  "pensions[].dpsp": {
    disposition: "unmapped",
    note: "The engine has no DPSP model.",
    impact: blocks(
      "always: the plan needs a linked account with a contribution flow, and a DPSP account has no engine model",
    ),
  },
  "pensions[].matching": {
    disposition: "unmapped",
    note: "Employer matching has no engine model; matched money is an employer contribution.",
    impact: blocks("a matching formula is recorded with a match rate that is not zero"),
  },
  "accounts.answer": {
    disposition: "mapped",
    note: "Collection answer; not answered blocks the plan (none must be said, not assumed).",
  },
  ...accountTypeElements,
  "accounts[].ownership": { disposition: "mapped", note: "accounts[].owner (A, B or JOINT)" },
  "accounts[].ownership.spousal.contributorId": {
    disposition: "carried",
    note: "Attribution (ITA s.146(8.3)) is not modelled.",
    impact: {
      kind: "limitation",
      detail:
        "A withdrawal in the year of a contribution or the two years after it is taxed to the contributor. The profile does not record when the last contribution was made, so a withdrawal in the plan's first years may be taxed to the wrong spouse. A plan that still contributes is blocked.",
    },
  },
  "accounts[].ownership.spousal.contributions": {
    disposition: "unmapped",
    note: "The contributor's deduction and room (ITA s.146(5.1)); the engine cannot apply them to anyone but the account owner.",
    impact: blocks("always"),
  },
  "accounts[].balance": { disposition: "mapped", note: "accounts[].bal" },
  "accounts[].costBase": {
    disposition: "mapped",
    note: "accounts[].acb for non-registered money; null for a registered plan, which has no cost base",
  },
  "accounts[].pensionJurisdiction": {
    disposition: "mapped",
    note: "accounts[].juris for locked-in and pension types",
  },
  "accounts[].contributions": {
    disposition: "mapped",
    note: "accounts[].contrib (annualized), contribEnd. The engine takes the flow from the household's own cash and gives a deduction only for an RRSP, so a flow that is not zero blocks the plan for any type but an RRSP, a TFSA or non-registered money (a DC pension included). An end age already passed blocks too: the engine would never apply the flow.",
  },
  "accounts[].contributions.fromAge": {
    disposition: "unmapped",
    note: "The engine has no contribution start age.",
    impact: blocks("always"),
  },
  "accounts[].scheduledWithdrawals": {
    disposition: "mapped",
    note: "accounts[].wd (annualized), wdStart, wdEnd. Ages are the owner's; for a joint account the engine reads them as the primary person's. An end age already passed blocks the plan.",
  },
  "accounts[].model": {
    disposition: "mapped",
    note: "accounts[].eq, mix, retOverride, yields, conv, unlock, juris placeholder, acb placeholder (registered plans). A conversion age after 71 blocks the plan for an RRSP, a locked-in plan or a DC pension still to be converted: the engine would hold it with no minimum withdrawals. With no age given the engine converts a locked-in plan or a DC pension at its owner's retirement age, so a retirement after 71 blocks the same way until a conversion age is given. Distribution yields recorded with none above zero block the plan for non-registered money whose return mix has an interest or dividend share: the engine would set them aside and tax distributions worked out from the mix. Return mix shares that add up to more than the whole return block for non-registered money.",
  },
  "debts.answer": {
    disposition: "mapped",
    note: "Collection answer; not answered blocks the plan.",
  },
  "realProperty.answer": {
    disposition: "mapped",
    note: "Collection answer; not answered blocks the plan.",
  },
  "plannedExpenses.answer": {
    disposition: "mapped",
    note: "Collection answer; not answered blocks the plan.",
  },
  "otherIncome.answer": {
    disposition: "mapped",
    note: "Collection answer; not answered blocks the plan.",
  },
  "windfalls.answer": {
    disposition: "mapped",
    note: "Collection answer; not answered blocks the plan.",
  },
  "debts[].balance": { disposition: "mapped", note: "liabilities[].bal" },
  "debts[].rate": { disposition: "mapped", note: "liabilities[].rate" },
  "debts[].payment": { disposition: "mapped", note: "liabilities[].pay (annualized)" },
  "debts[].amortYears": { disposition: "mapped", note: "liabilities[].amortYears" },
  "debts[].ownership": {
    disposition: "carried",
    note: "The engine's liability model has no owner.",
    impact: none("The engine treats a debt as the household's, whoever owes it."),
  },
  "realProperty[].value": {
    disposition: "mapped",
    note: "hardAssets[].val. For a purchase still to come the engine buys at the purchase cost, and at this value only when no cost is given.",
  },
  "realProperty[].costBase": {
    disposition: "mapped",
    note: "hardAssets[].acb. For a purchase still to come the engine sets the cost base to what it paid.",
  },
  "realProperty[].gainTaxable": { disposition: "mapped", note: "hardAssets[].taxable" },
  "realProperty[].model": {
    disposition: "mapped",
    note: "hardAssets[].apr, sale, buyAge, buyCost, dsAge, dsPct, sellCost. Each of these blocks the plan: a sale or downsizing age already passed; a downsizing of 0% (the engine would sell its own 30%); a sale or downsizing no later than a purchase still to come; a purchase still to come at a price of 0 (the purchase cost, or the value when no cost is given).",
  },
  "realProperty[].ownership": {
    disposition: "carried",
    note: "The engine's hard-asset model has no owner: on a sale or downsizing it taxes a gain to the primary person and adds the proceeds to the first non-registered account that is the primary person's or joint, failing that to anyone's.",
    impact: blocks(
      "a sale or downsizing is modelled and the owner is unknown, a taxable gain is not the primary person's alone, or the account the engine would use for the proceeds is not held as the property is (or there is none)",
    ),
  },
  "plannedExpenses[].one_time": {
    disposition: "mapped",
    note: "expenses[] {age on the primary timeline, amt}. An age already passed blocks the plan: the engine would never reach it.",
  },
  "plannedExpenses[].recurring": {
    disposition: "unmapped",
    note: "The engine models planned expenses only as one-time amounts.",
    impact: blocks("always"),
  },
  "otherIncome[]": {
    disposition: "mapped",
    note: "otherIncome[] {amt (annualized), owner, start, end, taxable, indexed}. Ages are the recipient's; for a joint recipient the engine reads them as the primary person's. A start age of 0 is an income already being paid and an end age of 0 is one that never stops.",
  },
  "windfalls[]": {
    disposition: "mapped",
    note: "lumpSums[] {age, amt, dest, owner, taxable}. Blocks the plan when the age has already passed, when the destination is not a TFSA, an RRSP or non-registered money, or when the recipient has no such account for the engine to use.",
  },
  "windfalls[].destination.SPOUSAL_RRSP": {
    disposition: "unmapped",
    note: "The engine can only place a windfall in the recipient's own RRSP, not in the spouse's plan.",
    impact: blocks("always"),
  },
  "windfalls[].destination.unmappedType": {
    disposition: "unmapped",
    note: "A windfall into an account type with no engine model cannot be placed.",
    impact: blocks("always: the windfall would be left out of the projection"),
  },
};
