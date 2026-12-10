# Household profile

Issue #130 (CWC-T-21). Code: `src/lib/planning/profile/`. Status: application
code; no engine behaviour change, no golden value or VERIFIED flag changed.

## 1. The model

`HouseholdProfile` (`profile/types.ts`) is the application's own model of a
household. It is not a second engine input model: the engine still runs only on
`PlanInputs`, produced from a `PlanDraft` by `normalizeDraft`. The profile
reaches the engine only through `profileToDraft(profile)`, which returns
`{ draft: PlanDraft; issues: MappingIssue[] }`. Any interface reads and writes
the profile through its own adapter (a later task).

- **Versioned.** `schemaVersion: 1`. `parseProfile` refuses any other value
  (`UNRECOGNIZED_SCHEMA_VERSION`) and never reinterprets it. A later version
  adds a forward step to `PROFILE_MIGRATIONS`, keyed by the version it migrates
  from; steps run in order up to the current version.
- **Facts.** Every factual field is `Fact<T>`: `{ status: "known" | "estimated";
  value }` or `{ status: "unknown" }` with no value. Unknown is never zero,
  never "none" and never a default.
- **Collections.** Accounts, debts, real property, planned expenses, other
  income and windfalls are `AnsweredList`s (`has_some`, `has_none`,
  `not_answered`). Employment and pensions are answered per person
  (`PerPersonList.answerByPerson`). An answer that contradicts its items is a
  `COLLECTION_ANSWER_INCONSISTENT` issue.
- **One frequency model.** `Frequency` (weekly, biweekly, semimonthly, monthly,
  quarterly, semiannual, annual, one_time, irregular) and one `annualize()`
  (`profile/frequency.ts`): ×52, ×26, ×24, ×12, ×4, ×2, ×1. One-time and
  irregular amounts are refused, never annualized. Amounts are stored as entered
  (`EnteredAmount`).
- **Room belongs to the person.** `ProfilePerson.room` holds RRSP contribution
  room, RRSP deduction limit, undeducted contributions, pension adjustment, TFSA
  room and FHSA room, each a `RoomEntry { amount: Fact<number>; asOf:
  Fact<string> }`. No account type has a room field.
- **Structured employment.** `EmploymentRecord`: kind (employee,
  self_employed, incorporated_owner), gross pay with its frequency, start,
  expected end, pensionable and insurable (each may be unknown). Only employee
  records reach the engine's `employ`, as the sum of their annualized pay.
- **Structured pensions.** `DefinedBenefitPlan` (the pension in the dollars
  of the year the member reaches the stated age, and that age,
  indexation, bridge with end age, source class and affirmation, survivor form,
  jurisdiction, and what the member pays into the plan out of pay) and
  `CapitalAccumulationPlan` (defined contribution, group RRSP,
  DPSP: employee and employer contributions as an amount or a percent of pay with
  a frequency, a structured matching formula of match rate, cap and vesting, and
  a jurisdiction where one applies). A pension jurisdiction is never defaulted
  and never inferred from the province of residence.
- **Priorities.** `PlanPriorities` is the household's own ordered list drawn from
  retirement_age, lifestyle, financial_security, liquidity and legacy. It may be
  empty and no default order exists. Carried only.
- **Planning assumptions** (`planning`) are program-wide modelling choices
  (tax year, horizon, inflation, returns, survivor share, withdrawal strategy,
  statutory overrides), not household facts. They map to the engine as given,
  and block the plan where the engine cannot take them (section 4).
  Account and property `model` blocks are the same kind of choice.

## 2. Person IDs and engine slots

Each person has an immutable generated `id` (`person_<uuid>` for plans
converted by `draftToProfile`) that encodes no position, name or role. Every
reference to a person (owner, annuitant, contributor, earner, pension member,
recipient, timing) uses the `id`.

The **only** mapping from IDs to the engine's slots is `engineSlots()` in
`profile/slots.ts`:

- slot **A** is `profile.primaryPersonId`;
- slot **B** is the one other adult when there are exactly two;
- the order of `people` and all names are ignored, so reordering, renaming or
  adding a spouse changes no reference and does not move slot A;
- more than two adults is `SLOT_MORE_THAN_TWO_ADULTS`; no one is merged and no
  third adult is mapped. Records owned by an unmapped adult are reported
  (`OWNERSHIP_NOT_REPRESENTABLE`) and left out.
- two people sharing one id is `DUPLICATE_PERSON_ID`: a reference could mean
  either of them, so no slot is assigned at all and no one is merged.

## 3. Ownership rules and their sources

`Ownership` is `individual` (one owner), `joint` (owner IDs) or `spousal`
(annuitant and contributor). There is no household owner. A record that breaks
its type's rule is a blocking `MappingIssue` and is left out of the draft; it is
never reassigned to a person. A spousal RRSP with no contribution flow maps to
the annuitant's RRSP and reports `SPOUSAL_ATTRIBUTION_NOT_MODELLED`; its
contributor is kept. A spousal RRSP that still receives contributions is not
mapped (`SPOUSAL_CONTRIBUTION_NOT_MODELLED`, blocking): the contributor deducts
them within the contributor's own RRSP deduction limit (ITA s.146(5.1), read on
laws-lois.justice.gc.ca, Act current to 2026-11-12), and the engine can only
apply an account's contributions to its owner's room and deduction.

Every rule was read in its source on 2026-12-08: the federal Income Tax Act on
laws-lois.justice.gc.ca (Act current to 2026-11-12: s.146(1), s.146(5.1),
s.146(8.3), s.146.1(1), s.146.2(1)-(2), s.146.3(1), s.146.4(1) and (4),
s.146.6(1), s.147(2), s.147.1(1)); Ontario Regulation 909 s.1(1) on
ontario.ca/laws (consolidation of 2025-01-01); the Manitoba pension
regulator's Policy Bulletin 3; and Retraite Quebec's description of group
RRSPs. Locked-in accounts were read for Ontario only: the locked-in texts of
other jurisdictions were not re-read, and the one-annuitant rule they rest on
is federal. Joint ownership for non-registered accounts, cash, real property
and liabilities follows the owner direction in issue #130; no registered-plan
rule restricts it.

| Type | Rule | Engine type | Source |
| --- | --- | --- | --- |
| RRSP | single | RRSP | Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.146(1) "annuitant" and "retirement savings plan": the plan is for one individual annuitant. |
| SPOUSAL_RRSP | spousal | RRSP | Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.146(1) "spousal or common-law partner plan" and s.146(8.3): the annuitant and the contributing spouse are distinct; withdrawals may be attributed to the contributor. |
| RRIF | single | RRIF | Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.146.3(1) "annuitant" and "retirement income fund": an arrangement between a carrier and one annuitant. |
| PRRIF | single | PRRIF | Manitoba's regulator describes a prescribed RRIF as a registered retirement income fund as defined in the Income Tax Act (Canada) whose contract meets the Pension Benefits Regulation (Office of the Superintendent, Pension Commission, Policy Bulletin 3; The Pension Benefits Act s.21.4). It is therefore a RRIF with one annuitant (Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.146.3(1)). |
| TFSA | single | TFSA | Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.146.2(1) "holder" and "qualifying arrangement" (entered into with one individual) and s.146.2(2)(a)-(c) (exclusive benefit of the holder; only the holder contributes). |
| FHSA | single | none | Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.146.6(1) "holder" and "qualifying arrangement" (entered into with a qualifying individual). |
| LIRA | single | LIRA | Ontario Reg. 909 s.1(1): a "locked-in retirement account" means an RRSP that meets the requirements of Schedule 3. An RRSP has one annuitant (Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.146(1)). Read for Ontario (consolidation of 2025-01-01); the locked-in texts of other jurisdictions were not re-read, and the one-annuitant rule itself is federal. |
| LIF | single | LIF | Ontario Reg. 909 s.1(1): a "life income fund" means an RRIF that meets the requirements of either Schedule 1 or Schedule 1.1. A RRIF has one annuitant (Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.146.3(1)). Read for Ontario (consolidation of 2025-01-01); the locked-in texts of other jurisdictions were not re-read, and the one-annuitant rule itself is federal. |
| DC_PENSION | single | DCPP | Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.147.1(1) "money purchase provision": terms that require a separate account for each member, whose benefits are determined solely by that account; and "member": an individual with a right to benefits under the plan. |
| GROUP_RRSP | single | RRSP | The Income Tax Act has no separate group plan: each participant's contract is an RRSP with one annuitant (Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.146(1)). Retraite Quebec describes a group RRSP as a collection of individual RRSPs, with an individual contract registered for each participating employee. |
| DPSP | single | none | Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.147(2)(a): each payment to the trustee is allocated to the individual beneficiary for whom it was made; s.147(2)(i): each amount allocated vests irrevocably in that beneficiary. |
| RESP | joint_allowed | none | Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.146.1(1) "education savings plan": entered into by an individual, or by an individual and that individual's spouse or common-law partner together. Joint subscribers are therefore possible only between spouses or partners. |
| RDSP | single | none | Income Tax Act (R.S.C. 1985, c. 1 (5th Supp.)) s.146.4(1) "disability savings plan": a plan has one beneficiary; s.146.4(4)(a)(i): it is operated exclusively for the benefit of that beneficiary. A plan may have more than one holder; the owner recorded here is the beneficiary. |
| CORPORATE | joint_allowed | none | Not a statutory account type. The investments belong to the corporation and its shares to their holders, so no registered-plan ownership rule applies. |
| NON_REGISTERED | joint_allowed | NONREG | No registered-plan rule applies; joint ownership is a matter of property law (owner direction, issue #130). Income attribution between spouses is not modelled. |
| CASH | joint_allowed | NONREG | No registered-plan rule applies; joint ownership is a matter of property law (owner direction, issue #130). |

Debts, real property and other income allow joint ownership. The engine's
liability and hard-asset models have no owner, so their ownership is carried.

## 4. Unknowns and missing engine inputs

`profileToDraft` never writes zero for an unknown:

- a person-level value the draft can hold as `null` (date of birth, retirement
  age, death age, CPP/OAS amount and age, DB pension and bridge, employment,
  room, spending, province) is left `null` with a blocking
  `REQUIRED_VALUE_UNKNOWN`, `COLLECTION_NOT_ANSWERED` or
  `FREQUENCY_NOT_ANNUALIZABLE` issue (room unknowns are already `null` =
  unknown in the engine and raise no issue);
- a record that needs an unknown value (account balance, non-registered cost
  base, pension jurisdiction, contribution or withdrawal amount or age, debt,
  property, expense, other income or windfall field) is left out of the draft and
  a blocking issue names the field;
- an unknown relationship is `RELATIONSHIP_UNKNOWN` (blocking). The draft's
  required `planType` then carries `single` for one adult (definitional) or
  `partners` (no spousal treatment) as a placeholder; a draft with any blocking
  issue must not be presented as a complete plan (`mappingIsComplete`).

### What blocks a plan

Owner decisions of 2026-12-08. A blocking issue means the draft is not a
complete plan and no outlook is given for it (section 7). An issue blocks when
it leaves an engine input missing or misrepresented, or leaves out of the
projection something that could change its result. Beyond unknown values:

- **Income the engine cannot model.** Self-employment and income as an
  incorporated owner block, and the person's employment input is left
  missing. It is never mapped as zero or as a partial total.
- **Facts the engine assumes instead of taking as inputs.** A stated fact
  that differs blocks (`ENGINE_ASSUMPTION_NOT_MET`): earnings that are not
  pensionable or not insurable (the engine charges CPP and EI on all
  employment income), a job that starts after the projection's first year or
  ends before the last year the engine would pay it, a pension that is not
  fully indexed (the engine indexes every pension fully after it starts), and,
  when the member's
  death is modelled, a survivor form that pays a different share from the
  plan-wide one. Whether earnings are pensionable and insurable, and a
  pension's indexation, must be stated: unknown blocks. The years are the
  engine's own: it starts in today's calendar year, takes the person's age
  from their date of birth on today's date, and pays employment income in
  every year they are younger than the retirement age. `profileToDraft` reads
  today's date for these checks exactly as the engine does (an `asOf` option
  fixes it in tests), so a person whose birthday has not yet come this year
  is paid a year longer than one whose birthday has.
- **An already retired person.** The engine has no such state. Its sentinel
  999 means that no retirement age was given and behaves as never retiring: a
  bridge is never paid, the household is treated as still working, so current
  spending is used for life and the retirement target never takes over, and
  a locked-in account never converts. "Retired or not working" therefore
  maps to a retirement age that is not after the person's current age, as
  existing plans record a retired person: the youngest the person can be in
  the plan's tax year, which comes from stored facts and does not change as
  birthdays pass.
- **A bridge and its pension.** A bridge is paid with its pension, from the
  pension's start. The engine pays it from the retirement age. Where those
  are different first years (a pension deferred past retirement, a pension
  drawn before retirement, a retired person whose pension has not started)
  the plan blocks.
- **Benefit start ages.** The engine pays CPP and OAS from whatever start age
  it is given and limits only the adjustment factor. A CPP start age before
  60 or an OAS start age before 65 blocks (`VALUE_NOT_USABLE`).
- **A survivor scenario with no survivor.** For one adult the engine ignores
  a death age, so a modelled death blocks. A death age that is not after the
  person's current age is contradictory and blocks.
- **A survivor's pension the engine cannot represent.** From the modelled
  death the engine pays the survivor the plan's share of the pension. It has
  no guarantee period and no benefit for a death before the pension starts,
  so a modelled death inside a recorded guarantee period, or before the
  pension's start age, blocks.
- **Current spending.** While anyone is still to retire, the engine spends
  the household's current spending, and with none given it uses the
  retirement target in its place. Unknown current spending therefore blocks
  until everyone has retired, after which the engine never reads it.
- **Events at an age already passed.** The engine charges a planned expense,
  carries out a sale or downsizing, and pays a windfall only in the year the
  person is exactly the stated age. An age already passed never comes, so
  each of these blocks instead of being left out without a word. A
  contribution or withdrawal flow whose end age has already passed is the
  same case and blocks.
- **Values the engine would replace with its own.** The engine reads a
  downsizing percentage of 0 as its default and sells 30% of the property, so
  a downsizing with 0% blocks. For a purchase still to come it holds no
  property until the year after the purchase, so a sale or downsizing no
  later than the purchase blocks (it would never be carried out), and so does
  a purchase at a price of 0 (the engine would carry the property at
  nothing). The price is the purchase cost, or the property's value when no
  cost is given. A registered plan has
  to be converted by the end of the year its owner turns 71 (ITA
  s.146(2)(b.4); Reg. 8502(e)(i) for a pension plan). The engine converts at
  whatever age it is given and takes no minimum withdrawal until then, so a
  conversion age after 71 blocks for an RRSP, a locked-in plan or a DC
  pension. The check is on the age the engine will use: with none given it
  converts an RRSP at 71 and a locked-in plan or a DC pension at its owner's
  retirement age, so one of those left to convert at a retirement after 71
  blocks until a conversion age of 71 or earlier is given. The engine uses an account's recorded distribution yields only
  when one of them is above zero (defect D0D-1 in
  `docs/ENGINE-CORRECTNESS-BACKLOG.md`). A record of no distributions is set
  aside and the distributions are worked out from the return mix, so yields
  recorded with none above zero block for non-registered money whose mix has
  an interest or dividend share. Yields left unrecorded are not a record of
  nothing and map as before.
- **Plan contributions and the years of pay.** A member's contribution to a
  workplace savings plan comes out of pay. The engine pays employment income
  while the member is younger than the retirement age and applies an
  account's flow while its owner is no older than the flow's end age, so the
  linked account's flow must end at the member's last year of pay (the
  retirement age less one). A flow with no end, an earlier or later end, or a
  member contribution with no employment recorded, blocks.
- **A windfall the engine would misplace.** The engine can place a windfall
  in a TFSA, an RRSP or non-registered money. It uses the recipient's own
  account of that type, and for non-registered money falls back to the first
  such account of anyone's; into any other type it adds the money with no tax
  or room effect. So a windfall blocks unless its destination is one of the
  three and the recipient has such an account (their own, or for
  non-registered money one they hold jointly).
- **Ids that are names every object has** (issue #158). The engine keeps
  balances and results in plain tables keyed by record id, where a name such
  as `constructor`, `toString`, `hasOwnProperty`, `valueOf` or `__proto__`
  reads as an entry that was never stored. A person id, or a record id in any
  collection the duplicate-id check covers (employment, pensions, accounts,
  debts, real property, planned expenses, other income, windfalls), for which
  `id in Object.prototype` is true blocks (`VALUE_NOT_USABLE` at
  `people[<id>]` or `<collection>[<id>]`). Ids are generated, never typed, so
  no plan made in the application is affected.
- **Answer tables are read for their own entries only** (issue #158).
  `employment.answerByPerson` and `pensions.answerByPerson` are read with an
  own-property check. A person with no entry of their own has not answered
  (`COLLECTION_NOT_ANSWERED`) and their employment and pension inputs are left
  missing, whatever their id.
- **A figure that is not a finite number** (issue #158). An amount stays the
  household's to state: the mapping refuses no balance for being large. After
  the engine runs, `buildProfileView` checks every number in the outlook and
  the projection rows; if any is not finite, the view is blocked with
  `ENGINE_FAILED`, with no figure and no capability label.
- **Money the engine can only pay from the household's own cash.** The engine
  takes every contribution to an account out of the household's cash and
  gives a tax deduction only for a contribution to an RRSP. It has no employer
  contribution and no deduction for a contribution to a pension plan (ITA
  s.147.2(4)). So each of these blocks: an employer contribution to a
  workplace savings plan that is not a recorded zero, a matching formula with
  a match rate that is not zero, a contribution flow that is not zero into any
  account type other than an RRSP, a TFSA or non-registered money (a DC
  pension account included), and, for a member who has employment income, a
  contribution to a defined-benefit plan that is not a recorded zero. Each of
  these contributions must be stated: unknown blocks. A household in one of
  these cases gets no outlook until the engine models the contributions.
- **A sale the engine would attribute to the wrong person.** The engine has
  no owner for property. On a sale or downsizing it taxes the whole gain to
  the plan's primary person, and adds the proceeds to the first
  non-registered account that is the primary person's or joint, failing that
  to the first of anyone's, failing that to cash in hand for that year. So a
  modelled sale or downsizing blocks when the owner is unknown, when a
  taxable gain is not the primary person's alone, and when the account the
  engine would use for the proceeds is not held as the property is, or there
  is none.
- **Records that cannot be told apart.** The engine keeps balances, limits
  and results by record id, and a plan names its account by id. Two records
  of one kind with the same id block (`DUPLICATE_RECORD_ID`), as two people
  with one id do.
- **Values that cannot be used.** A recorded date of birth that is not a real
  calendar date, or gives an age outside 0 to 120, blocks
  (`VALUE_NOT_USABLE`) even when an age is also recorded: a wrong fact is not
  set aside in favour of a fallback. So does a recorded age that is not a
  whole number of years from 0 to 120 when there is no date of birth.
- **Values no household can have** (`profile/values.ts`). The engine does not
  check its inputs: it would subtract a negative contribution, never reach an
  event timed at age 62.5 (it compares ages for equality), and read an age of
  0 as one of its own sentinels (no end age, no retirement age, 65 for a
  bridge). So a negative amount, an age that is not a whole number of years
  from 1 to 120, a percentage or share outside its range, an interest rate
  that is not a fraction from 0 to 1, a rate of inflation, return or
  appreciation of minus 100% or worse (the engine would compound it into
  figures that change sign), a negative distribution yield (the engine reads
  it as none), and a plan end age the primary person has already passed each
  block (`VALUE_NOT_USABLE`). Only what is impossible is refused: an unusual
  figure is the household's to state, and contribution room may be negative.
  Three things that look like these are statements and are left alone. A
  plan that ends at the primary person's present age is a plan of one year.
  An income's start age of 0 is an income already being paid, and its end age
  of 0 is one that never stops: the engine reads both that way and existing
  plans record them so.
- **Values the profile's own types do not have.** A stored profile is checked
  for shape when it is loaded, and a named value is then only known to be
  text. Every one is either refused at load or blocked by the mapping, and a
  test sets each in turn to something unrecognised in a complete plan:
  relationship, province, withdrawal strategy, fact status, retirement
  status, survivor-scenario answer, collection answers, frequency, employment
  kind, plan kind, indexation, survivor form, bridge source class,
  contribution basis, account type, ownership kind, pension jurisdiction and
  windfall destination. The relationship matters most: the engine gives
  spousal treatment to any plan type that is neither "single" nor
  "partners", so an unrecognised one blocks and the draft carries "partners"
  as a placeholder. For non-registered money, return mix shares that add up
  to more than the whole return block too (the engine would tax more income
  than the account earns). A job's start or expected end that is recorded but
  is not a calendar date (yyyy-mm-dd) blocks: it is not an unknown date, and
  the years of pay could not be checked against it. The same test tries each
  named value as a name every object inherits ("constructor", "toString" and
  the like), which a careless lookup would take for a known value.
- **Nothing beyond a stored object's named fields reaches the engine.** A
  stored object may hold more than its type names, and the loader does not
  refuse extra fields. The mapping copies the statutory overrides, the return
  mix and the yields field by field, so an extra field cannot travel with
  them. A "provinceKey" among the overrides would otherwise have replaced the
  province of residence.
- **What the engine has no tables or rule for.** The engine has tax tables
  for Ontario, British Columbia and Alberta. It refuses any other province
  outright, and its "CUSTOM" table is a made-up schedule that is no
  household's province. Any other province of residence blocks
  (`UNMAPPED_PROVINCE`) and is left missing; no other province's tax stands
  in for it. A plan tax year after the engine's last published tables blocks
  (`ENGINE_ASSUMPTION_NOT_MET`): the engine would take the personal amounts
  and the OAS threshold from a table already indexed forward to that year and
  then index them again, so tax would be too low in every year. A tax year
  that is not a whole year, and a withdrawal strategy the engine does not
  have (it would stop part-way through the run), block as values that cannot
  be used (`VALUE_NOT_USABLE`). The mapping keeps its own copy of the engine's
  province list, last published year and strategy list, because it takes only
  types from the engine; a test holds each to the engine's own, so adding a
  province or a tax year to the engine fails that test until the mapping is
  brought in step.
- **Money or contributions left out.** An account type with no engine model
  blocks when its balance is unknown or not zero, or when it has
  contributions or withdrawals. An RESP is the one exception for its
  balance, which is set aside for a child's education and is not part of a
  retirement projection; its contributions still block. A workplace savings
  plan blocks when it has no linked account, or when the plan records a
  contribution by the member and the linked account's contribution flow is
  absent or zero. The linked account must belong to the plan's member, be
  linked by that plan alone, and be of the plan's kind (a DC pension account
  for a DC plan, a group RRSP or RRSP account for a group RRSP): the engine
  applies contributions, room and the deduction to the account's owner under
  the account's rules. A plan and its account that record different pension
  jurisdictions block for the same reason: the engine takes its locked-in
  rules from the account's. A windfall into an account type with no engine
  model blocks.
- **Collections not answered.** Every list feeds the projection, so "none"
  must be said: an unanswered accounts, debts, property, expenses, other
  income, windfalls, employment or pensions answer blocks.
- **Contradictions** (`CONTRADICTORY_INFORMATION` and the existing checks): a
  person recorded as retired with employment, a planned retirement age that is
  not after the person's current age while employment is recorded, a member's
  contribution to a workplace savings plan that is not the same figure for a
  year as its linked account's contribution flow (the engine uses the flow),
  ages that run backwards, "has none" beside listed items, a relationship that does not
  match the adults, an owner who is not in the household.

What is left non-blocking cannot change the result: plan priorities, a DB
plan's jurisdiction, FHSA room, a cost base recorded on a registered account,
a workplace plan's formula once its linked account carries the member's flow,
an empty account of a type with no engine model, and an RESP balance. One
limitation remains and is reported with the result: attribution of spousal
RRSP withdrawals (section 8). Section 8 records the effect of every element.

Two engine placeholders are documented here rather than invented silently.
Neither is read from a household fact or shown as one:

- `ENGINE_JURISDICTION_PLACEHOLDER` ("ON") fills the engine's `juris` field only
  for types with no pension jurisdiction (TFSA, RRSP, RRIF, non-registered,
  cash), where the engine never reads it. Legacy values are carried verbatim in
  `model.engineJurisdictionPlaceholder`. Locked-in and pension types use only
  `pensionJurisdiction`.
- the engine requires a cost-base number (`acb`) on every account and uses it
  for tax only on non-registered accounts. A registered plan has no cost base,
  so its `costBase` is `null`: there is no fact that could be unknown. The
  engine field is filled from `model.engineCostBasePlaceholder` (a legacy
  plan's number, carried verbatim; otherwise the engine's 0) and never from a
  household fact. A cost base recorded on a registered account anyway is
  carried and reported (`UNMAPPED_ELEMENT`, not blocking); it does not reach
  the engine.

## 5. Legacy plans: `draftToProfile`

`draftToProfile(draft)` converts a plan saved before this change. It generates
person IDs once (`ensureProfile` reuses a stored profile), makes draft person
`A` the primary person, marks every present value `estimated` and every `null`
`unknown` (nothing is `known`), and converts sentinels: `retAge 999` →
retirement unknown (999 is what normalization fills in when no age was given;
no screen writes it, so it is not a statement that the person has retired,
and it maps back to a missing age that normalizes to the same 999),
`deathAge 0` → no survivor scenario (`deathAge null`
→ survivor scenario not answered, which maps back to `null`), `employ 0` →
employment has none, a pension and a bridge that are both an explicit zero →
pensions has none. If either amount was left unanswered the person's pensions
are `not_answered`, and an explicit zero saved beside it is reported
(`LEGACY_VALUE_NOT_CARRIED`), never read as "none". Beside a recorded pension,
a bridge amount left unanswered stays an unknown bridge (a blocking issue on
mapping); only an explicit zero means no bridge. A legacy plan never recorded
what a member pays into a defined-benefit plan, so that contribution is
unknown (a blocking issue while the member has employment income). A
registered account's cost-base number becomes the engine placeholder, not a
fact. An empty
legacy list becomes `not_answered`, since a legacy plan cannot say "none". A
legacy registered account saved as joint keeps its joint ownership and raises
`LEGACY_REGISTERED_ACCOUNT_JOINT`. An age attached to a zero pension or bridge
is reported (`LEGACY_VALUE_NOT_CARRIED`) because it has no meaning. Rows without
an id receive one (ids are UI keys only).

For every fixture plan, `normalizeDraft(profileToDraft(draftToProfile(d)).draft)`
equals `normalizeDraft(d)` (tested).

## 6. Persistence and server boundary

The profile is saved as the optional `profile` object inside the existing
`draft` JSON of a saved plan. No database migration. `normalizeDraft` never
reads it, so engine inputs and projections are byte-identical with and without
it (tested on every fixture).

A stored profile and its draft cannot disagree unnoticed (`profile/sync.ts`).
The engine reads the draft's own fields, never the profile, so a screen that
does not know about the profile could change those fields and leave the
profile describing a plan that no longer exists. There is therefore one
writer, `attachProfile(draft, profile)`:

- when the profile maps with no blocking issue, it sets every engine field of
  the draft to what the profile maps to;
- when blocking issues remain, it leaves the draft's engine fields exactly as
  they were, so an incomplete profile never overwrites a plan's engine inputs;
- either way it stores `profileFingerprint`, a fingerprint of the engine
  fields saved beside the profile.

`ensureProfile` uses a stored profile only while that fingerprint still
matches the draft. If any engine field has changed since (the legacy wizard,
scenario promotion, a feature not written yet), or the profile was stored
without the writer, the profile is refused (`OUT_OF_SYNC`) and is never rebuilt
over. The list of engine fields is checked at compile time against `PlanDraft`,
so a new draft field cannot be forgotten. The fingerprint is an integrity
check, not a security control.

Stored JSON is untrusted and is read only through `parseProfile`. It refuses an
unrecognized `schemaVersion` and checks the shape and primitive types of every
structure the mapping and the views read, so a stored profile with a missing or
malformed structure is refused (`MALFORMED`) and a profile that parses can
always be mapped without throwing (tested by damaging a full profile at every
path). What a value means (an unknown account type, an owner who is not a
person, an ownership a type does not allow) is left to `profileToDraft`, which
reports it as a `MappingIssue`.

The engine runs on the server. `profileViewFn` in `plans.functions.ts` is
read-only: it imports `profile/serverView.ts` dynamically and returns the view
described in section 7. For a plan with no stored profile it derives one for
that request only, with a distinct id for each person; those ids are not
saved. Every other profile module imports only types from the engine and
tax-rule modules (tested). The one value import is the pure age helpers in
`ages.ts`, which import nothing themselves (tested) and are the same rule
normalization uses to decide whether a date of birth or an age is usable.

## 7. Capability and views

`capabilityFor(componentStatuses)` returns `unavailable` (no result),
`unsupported` (an engaged UNSUPPORTED component), `approximate` (an engaged
APPROXIMATE component) or `verified`. A result with any engaged non-VERIFIED
component is never `verified`.

`buildProfileView(draft)` returns one of two shapes, so that the interface
cannot receive an outlook that looks supported while the profile has
unresolved issues that could change it (owner decision of 2026-12-08):

- `status: "ready"` carries the capability label, the outlook, the projection
  rows and the remaining (non-blocking) mapping issues. It is returned only
  when the profile was accepted, its mapping has no blocking issue, and the
  saved draft gives the engine exactly what the profile maps to.
- `status: "blocked"` carries no capability label and no figure at all, only
  the reason and the issues: `PROFILE_REFUSED` (malformed, unrecognized
  version or out of step with the draft), `MAPPING_BLOCKED` (the blocking
  issues are listed), `DRAFT_DIFFERS_FROM_PROFILE`, `DRAFT_REFUSED` (the
  engine's own input check refused the draft) or `ENGINE_FAILED` (the engine
  stopped part-way through the run). The mapping reports every input it knows
  the engine to refuse or fail on as a blocking issue; one it missed still
  ends as one of these two, with no figure, and never as a failed request.

A legacy plan with no stored profile is treated the same way through the
profile derived from it: values it never answered are unknown, so most legacy
plans are blocked until those answers are confirmed. Their saved drafts still
project exactly as before everywhere else.

A plan saved from a profile that has blocking issues is saved work in
progress. This endpoint gives no outlook for it, but the screens that read a
draft directly do not know that. The interface tasks (#141, #135) must not
open such a plan as a complete plan on any screen.

`outlookView(run)` reads a `ScenarioRun`: funded (no shortfall years), first
shortfall age, sustainable spending against the target, validity, reasons,
disclosures and the advice gate. `projectionRowsView(result)` reads
`PlanResult.rows`: ages by slot, income by source, withdrawals and balances by
class, income tax, OAS recovery and payroll premiums (employee CPP, CPP2 and
EI, issue #129; zero in a year with no employment income), after-tax income,
spending, surplus (`surplusSwept`), shortfall and net worth. Per-year estate
is omitted with a reason: the engine computes an after-tax estate only for the
final year.

## 8. Element-by-element table

`PROFILE_ELEMENTS` in `profile/elements.ts`. A test checks that every row below
matches it, and that every carried or unmapped element records whether it can
change the result.

| Element | Disposition | Engine input or reason | Effect on the plan when not used as entered |
| --- | --- | --- | --- |
| `schemaVersion` | carried | Persistence version; parseProfile refuses unknown versions. | None. It is not a fact about the household. |
| `primaryPersonId` | mapped | Selects engine slot A (people[0]). |  |
| `people[].id` | mapped | Engine slot via engineSlots(); never positional. |  |
| `people[].firstName` | mapped | people[].firstName |  |
| `people[].lastName` | mapped | people[].lastName |  |
| `people[].dateOfBirth` | mapped | people[].dob. A recorded date that is not a usable calendar date blocks the plan; it is never set aside in favour of the age. |  |
| `people[].ageAtEntry` | mapped | people[].curAge (legacy fallback) |  |
| `people[].gender` | mapped | people[].gender |  |
| `people[].retirement` | mapped | people[].retAge. A planned age maps as given. Already retired or not working maps to the youngest the person can be in the plan's tax year, never to the engine's 999 (which means no age was given and behaves as never retiring). Unknown stays missing. |  |
| `people[].survivorScenario` | mapped | people[].deathAge (not modelled = 0, not answered = null). A modelled death blocks the plan for one adult, whose death age the engine ignores, and when the age is not after the person's current age. |  |
| `people[].cpp` | mapped | people[].cpp {amt (annualized), age}. A start age before 60 blocks the plan: the engine pays from whatever age it is given. |  |
| `people[].oas` | mapped | people[].oas {amt (annualized), age}. A start age before 65 blocks the plan. |  |
| `people[].room.rrspContributionRoom` | mapped | people[].rrspRoom |  |
| `people[].room.rrspDeductionLimit` | mapped | people[].rrspDeductionLimitOpen |  |
| `people[].room.rrspUndeductedContributions` | mapped | people[].rrspUndeductedContributions |  |
| `people[].room.pensionAdjustment` | mapped | people[].pensionAdjustment |  |
| `people[].room.tfsa` | mapped | people[].tfsaRoom |  |
| `people[].room.*.asOf` | carried | The engine treats room as current at the plan start. | None. It says how current a room figure is; the figure itself is what the engine uses. |
| `people[].room.fhsa` | unmapped | The engine has no FHSA model. | None. Room matters only with an FHSA, and an FHSA account blocks the plan itself when it holds money or has contributions. |
| `relationship` | mapped | planType. A value that is not one of the four relationships blocks the plan and never reaches the engine, which would give it spousal treatment. |  |
| `provinceOfResidence` | mapped | tax.provinceKey. A province the engine has no tax tables for blocks the plan and is left missing; it has tables for Ontario, British Columbia and Alberta. |  |
| `spending.retirementTarget` | mapped | spendNeed (annualized) |  |
| `spending.current` | mapped | currentSpend (annualized). Unknown blocks the plan while anyone is still to retire: the engine would spend the retirement target in its place. |  |
| `priorities` | carried | The engine does not use plan priorities. | None. They rank recommendations; they do not enter the projection. |
| `planning` | mapped | taxYear, endAge, inflation, eqRet, fiRet, survivorPct, strategy, tax overrides. A tax year after the engine's last published tables blocks the plan, as does a withdrawal strategy the engine does not have. |  |
| `employment.answerByPerson` | mapped | has none = employ 0; not answered = employ missing and the plan blocked |  |
| `employment[].kind.employee` | mapped | people[].employ (sum of annualized gross pay) |  |
| `employment[].kind.self_employed` | unmapped | Self-employment income has no engine model. | Always blocks the plan. The person's employment income is left missing, never mapped as zero or as a partial total. |
| `employment[].kind.incorporated_owner` | unmapped | Corporate income has no engine model. | Always blocks the plan. The person's employment income is left missing, never mapped as zero or as a partial total. |
| `employment[].start` | carried | The engine pays employment income from the first year of the projection, which is today's calendar year. | Blocks the plan when the job starts after that year, or the date recorded is not a calendar date. |
| `employment[].expectedEnd` | carried | The engine pays employment income in every year the person is younger than the retirement age, counting from their age today. | Blocks the plan when the job is expected to end before the last of those years, or the date recorded is not a calendar date. |
| `employment[].pensionable` | carried | The engine charges CPP contributions on all employment income (issue #129) and has no input for this. | Blocks the plan when it is unknown, or recorded as not pensionable. |
| `employment[].insurable` | carried | The engine charges EI premiums on all employment income (issue #129) and has no input for this. | Blocks the plan when it is unknown, or recorded as not insurable. |
| `employment[].employerName` | carried | Descriptive. | None. A label. |
| `pensions.answerByPerson` | mapped | has none = pen 0; not answered = pen missing and the plan blocked |  |
| `pensions[].defined_benefit.pension` | mapped | people[].pen.amt (annualized). The engine reads it as the pension in the dollars of the year the member is at the stated age, and indexes it from then. |  |
| `pensions[].defined_benefit.atAge` | mapped | people[].pen.age |  |
| `pensions[].defined_benefit.bridge` | mapped | people[].bridge {amt, end, sourceClass, eligibleAffirmed}. The engine pays a bridge from the retirement age, so the plan blocks when that is a different year from the pension's start. A source class the engine does not have blocks and is left out. |  |
| `pensions[].defined_benefit.indexation` | carried | The engine increases every pension fully with inflation after it starts and has no input for this. | Blocks the plan when it is unknown, or anything other than full indexation. |
| `pensions[].defined_benefit.survivorForm` | carried | The engine uses the plan-wide survivor share (planning.survivorPensionShare), with no guarantee period and no benefit for a death before the pension starts. | Blocks the plan when the member's death is modelled and the form is unknown, pays a different share, has a guarantee period the death falls inside, or the death comes before the pension starts. |
| `pensions[].defined_benefit.jurisdiction` | carried | No engine rule reads a DB plan's jurisdiction. | None. It does not change the pension income the engine projects. |
| `pensions[].defined_benefit.memberContribution` | unmapped | The engine has no input for a member's contributions to a pension plan: it neither takes them from pay nor deducts them from income (ITA s.147.2(4)). | Blocks the plan when the member has employment income and the contribution is unknown or not zero. |
| `pensions[].accountId` | carried | Names the profile account that holds the plan's money; that account is what is mapped. | Blocks the plan when there is no such account, it does not belong to the plan's member, another plan is linked to it too, it is not of the plan's kind, or the plan and the account record different pension jurisdictions. |
| `pensions[].defined_contribution` | carried | Plan formula carried; the linked account (DC_PENSION) is mapped. | Blocks the plan when the plan has no linked account, or the member contributes: a contribution flow into a pension account gets no deduction in the engine (see accounts[].contributions). |
| `pensions[].group_rrsp` | carried | Plan formula carried; the linked account (GROUP_RRSP) is mapped. | Blocks the plan when the plan has no linked account, or the member's contribution and the linked account's contribution flow are not the same figure. |
| `pensions[].employeeContribution` | carried | The member's own contribution reaches the engine only as the linked account's contribution flow. | Blocks the plan when it is unknown, it is not the same figure for a year as the linked account's contribution flow, that flow does not end with the member's last year of pay, or no employment is recorded. |
| `pensions[].employerContribution` | unmapped | The engine has no employer contribution: it pays every account contribution out of the household's own cash. | Blocks the plan when it is unknown or not zero. |
| `pensions[].dpsp` | unmapped | The engine has no DPSP model. | Always blocks the plan: the plan needs a linked account with a contribution flow, and a DPSP account has no engine model. |
| `pensions[].matching` | unmapped | Employer matching has no engine model; matched money is an employer contribution. | Blocks the plan when a matching formula is recorded with a match rate that is not zero. |
| `accounts.answer` | mapped | Collection answer; not answered blocks the plan (none must be said, not assumed). |  |
| `accounts.type.RRSP` | mapped | accounts[].type = RRSP |  |
| `accounts.type.SPOUSAL_RRSP` | mapped | accounts[].type = RRSP |  |
| `accounts.type.RRIF` | mapped | accounts[].type = RRIF |  |
| `accounts.type.PRRIF` | mapped | accounts[].type = PRRIF |  |
| `accounts.type.TFSA` | mapped | accounts[].type = TFSA |  |
| `accounts.type.FHSA` | unmapped | The engine has no FHSA model. | Blocks the plan when its balance is unknown or not zero, or it has contributions or withdrawals. |
| `accounts.type.LIRA` | mapped | accounts[].type = LIRA |  |
| `accounts.type.LIF` | mapped | accounts[].type = LIF |  |
| `accounts.type.DC_PENSION` | mapped | accounts[].type = DCPP |  |
| `accounts.type.GROUP_RRSP` | mapped | accounts[].type = RRSP |  |
| `accounts.type.DPSP` | unmapped | The engine has no DPSP model. | Blocks the plan when its balance is unknown or not zero, or it has contributions or withdrawals. |
| `accounts.type.RESP` | unmapped | The engine has no RESP model. | Blocks the plan when it has contributions or withdrawals. Its balance is set aside for someone else's purpose and is not part of the retirement projection. |
| `accounts.type.RDSP` | unmapped | The engine has no RDSP model. | Blocks the plan when its balance is unknown or not zero, or it has contributions or withdrawals. |
| `accounts.type.CORPORATE` | unmapped | Corporate investments belong to a corporation, not a person; the engine has no corporate model. | Blocks the plan when its balance is unknown or not zero, or it has contributions or withdrawals. |
| `accounts.type.NON_REGISTERED` | mapped | accounts[].type = NONREG |  |
| `accounts.type.CASH` | mapped | accounts[].type = NONREG |  |
| `accounts[].ownership` | mapped | accounts[].owner (A, B or JOINT) |  |
| `accounts[].ownership.spousal.contributorId` | carried | Attribution (ITA s.146(8.3)) is not modelled. | Limitation. A withdrawal in the year of a contribution or the two years after it is taxed to the contributor. The profile does not record when the last contribution was made, so a withdrawal in the plan's first years may be taxed to the wrong spouse. A plan that still contributes is blocked. |
| `accounts[].ownership.spousal.contributions` | unmapped | The contributor's deduction and room (ITA s.146(5.1)); the engine cannot apply them to anyone but the account owner. | Always blocks the plan. |
| `accounts[].balance` | mapped | accounts[].bal |  |
| `accounts[].costBase` | mapped | accounts[].acb for non-registered money; null for a registered plan, which has no cost base |  |
| `accounts[].pensionJurisdiction` | mapped | accounts[].juris for locked-in and pension types |  |
| `accounts[].contributions` | mapped | accounts[].contrib (annualized), contribEnd. The engine takes the flow from the household's own cash and gives a deduction only for an RRSP, so a flow that is not zero blocks the plan for any type but an RRSP, a TFSA or non-registered money (a DC pension included). An end age already passed blocks too: the engine would never apply the flow. |  |
| `accounts[].contributions.fromAge` | unmapped | The engine has no contribution start age. | Always blocks the plan. |
| `accounts[].scheduledWithdrawals` | mapped | accounts[].wd (annualized), wdStart, wdEnd. Ages are the owner's; for a joint account the engine reads them as the primary person's. An end age already passed blocks the plan. |  |
| `accounts[].model` | mapped | accounts[].eq, mix, retOverride, yields, conv, unlock, juris placeholder, acb placeholder (registered plans). A conversion age after 71 blocks the plan for an RRSP, a locked-in plan or a DC pension still to be converted: the engine would hold it with no minimum withdrawals. With no age given the engine converts a locked-in plan or a DC pension at its owner's retirement age, so a retirement after 71 blocks the same way until a conversion age is given. Distribution yields recorded with none above zero block the plan for non-registered money whose return mix has an interest or dividend share: the engine would set them aside and tax distributions worked out from the mix. Return mix shares that add up to more than the whole return block for non-registered money. |  |
| `debts.answer` | mapped | Collection answer; not answered blocks the plan. |  |
| `realProperty.answer` | mapped | Collection answer; not answered blocks the plan. |  |
| `plannedExpenses.answer` | mapped | Collection answer; not answered blocks the plan. |  |
| `otherIncome.answer` | mapped | Collection answer; not answered blocks the plan. |  |
| `windfalls.answer` | mapped | Collection answer; not answered blocks the plan. |  |
| `debts[].balance` | mapped | liabilities[].bal |  |
| `debts[].rate` | mapped | liabilities[].rate |  |
| `debts[].payment` | mapped | liabilities[].pay (annualized) |  |
| `debts[].amortYears` | mapped | liabilities[].amortYears |  |
| `debts[].ownership` | carried | The engine's liability model has no owner. | None. The engine treats a debt as the household's, whoever owes it. |
| `realProperty[].value` | mapped | hardAssets[].val. For a purchase still to come the engine buys at the purchase cost, and at this value only when no cost is given. |  |
| `realProperty[].costBase` | mapped | hardAssets[].acb. For a purchase still to come the engine sets the cost base to what it paid. |  |
| `realProperty[].gainTaxable` | mapped | hardAssets[].taxable |  |
| `realProperty[].model` | mapped | hardAssets[].apr, sale, buyAge, buyCost, dsAge, dsPct, sellCost. Each of these blocks the plan: a sale or downsizing age already passed; a downsizing of 0% (the engine would sell its own 30%); a sale or downsizing no later than a purchase still to come; a purchase still to come at a price of 0 (the purchase cost, or the value when no cost is given). |  |
| `realProperty[].ownership` | carried | The engine's hard-asset model has no owner: on a sale or downsizing it taxes a gain to the primary person and adds the proceeds to the first non-registered account that is the primary person's or joint, failing that to anyone's. | Blocks the plan when a sale or downsizing is modelled and the owner is unknown, a taxable gain is not the primary person's alone, or the account the engine would use for the proceeds is not held as the property is (or there is none). |
| `plannedExpenses[].one_time` | mapped | expenses[] {age on the primary timeline, amt}. An age already passed blocks the plan: the engine would never reach it. |  |
| `plannedExpenses[].recurring` | unmapped | The engine models planned expenses only as one-time amounts. | Always blocks the plan. |
| `otherIncome[]` | mapped | otherIncome[] {amt (annualized), owner, start, end, taxable, indexed}. Ages are the recipient's; for a joint recipient the engine reads them as the primary person's. A start age of 0 is an income already being paid and an end age of 0 is one that never stops. |  |
| `windfalls[]` | mapped | lumpSums[] {age, amt, dest, owner, taxable}. Blocks the plan when the age has already passed, when the destination is not a TFSA, an RRSP or non-registered money, or when the recipient has no such account for the engine to use. |  |
| `windfalls[].destination.SPOUSAL_RRSP` | unmapped | The engine can only place a windfall in the recipient's own RRSP, not in the spouse's plan. | Always blocks the plan. |
| `windfalls[].destination.unmappedType` | unmapped | A windfall into an account type with no engine model cannot be placed. | Always blocks the plan: the windfall would be left out of the projection. |
