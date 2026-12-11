# B0-1 — Manitoba's two unlocking rights, consumed independently (issue #99)

Status: **draft, financial methodology — independent statutory/methodology
review and explicit owner approval required before integration.**

## What changed

Batch 0C replaced the one-shot `_split` boolean with a cumulative
`unlockedFraction`. That let Manitoba's age-65 right top up an earlier age-55
transfer, but it still treated "unlocking" as one generic entitlement:

1. any year in which the cumulative target exceeded the fraction already moved
   re-exercised the **partial** right (for example after a transfer capped by
   RRIF minimum retention), although Manitoba's age-55 transfer is
   _once-in-a-lifetime_ and the federal/Ontario/Alberta/Nova Scotia partial
   rights are one-time with no carry-forward;
2. `UnlockRule.oneTime` was carried on every rule and read nowhere;
3. the saved-plan migration turned a legacy Manitoba `_split` with
   `unlock: 100` into an unlocked fraction of 1.0, so the remaining locked
   balance could never use the age-65 right.

Now:

- `registered.ts` — `unlockRightAtAge(rule, age)` returns the statutory right
  that governs an unlock at that age (`partial` or `full`), with its cumulative
  percentage, destination vehicle and whether one exercise consumes it.
  `maxUnlockPctAtAge` is now derived from it and returns the same values.
- `types.ts` — `WorkingAccount.unlockRightsUsed: { partial?, full? }`.
- `projection.ts` step 2 — each right is consumed independently. A
  single-exercise right is consumed by its first transfer even if less than
  requested moved. Under a `oneTime` rule any exercised right forecloses further
  unlocking. The destination account is chosen by the exercised right's
  vehicle. The legacy `_split` migration consumes only the partial right and
  caps the migrated fraction at the rule's partial percentage.

## Sources relied on

- Manitoba Pension Commission Policy Bulletin #1; Bill 8, in force 1 Oct 2021
  (as recorded in the canonical specification §3.2-MB and the MB rule record):
  age 55+ once-in-a-lifetime transfer of up to 50% to a prescribed RRIF; age
  65+ the owner may unlock the balance.
- OSFI, _Unlocking funds from a pension plan or locked-in retirement savings_:
  one-time 50%, no carry-forward (FED rule record).
- ITA s.146.3(1) "minimum amount" and Income Tax Regulations s.7308(3) for the
  hand-derived PRRIF minimums in the fixtures.

These primary texts were **not re-fetched in this session**; the fixtures rely
on the rule records and §3.2-MB as already recorded.

## Effect on protected benchmarks

None moved. The single, couple, accumulation and Manitoba locked-in golden
anchors, and the Phase 0 gate tests, pass unchanged.

## Open methodology questions for the reviewer

1. **Destination of the age-65 right.** The engine still sends money moved under
   Manitoba's age-65 right to the same PRRIF as the age-55 transfer (behaviour
   carried unchanged). Whether that right's destination should instead be cash,
   an RRSP or a RRIF is not settled by the sources recorded here.
2. **Retention-capped single exercise.** A transfer capped by ITA
   s.146.3(2)(e.1) minimum retention now consumes a single-exercise right. This
   follows the federal "less than 50% forfeits the remainder" wording; whether a
   regulator would treat a retention-capped transfer as a completed exercise is
   unverified. Manitoba's age-65 right remains completable in later years.
3. **Legacy `_split` with `unlock: 0`.** The migrated fraction stays 1.0, as
   before; it is unreachable in practice because nothing unlocks without a
   request.
