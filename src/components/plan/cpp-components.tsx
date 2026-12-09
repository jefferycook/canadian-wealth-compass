/**
 * Issue #124 (CPP-5 follow-up): intake of the optional CPP component record
 * that the engine's s.58(2) survivor's-pension component path reads.
 *
 * Presentation and intake only. The record is validated with the engine's own
 * `validateCppComponentInput()` (no second validator), and every message about
 * the calculation itself is the engine's wording, shown verbatim. Nothing here
 * prefills, defaults, prorates or splits the single CPP amount into portions,
 * and a partly filled or invalid record is never kept in the plan.
 */
import { useState } from "react";

import { NumberField, money } from "@/components/plan/fields";
import { validateCppComponentInput } from "@/lib/planning/benefits";
import type { PersonDraft } from "@/lib/planning/draft";
import type { CppComponentInput, CppSurvivorS58RowEntry } from "@/lib/planning/types";

/** The three boxes as typed: null means the box is blank. */
export interface CppComponentEntry {
  base: number | null;
  firstAdditional: number | null;
  secondAdditional: number | null;
}

export type CppComponentEntryOutcome =
  /** All three blank: no record. */
  | { kind: "none" }
  /** Complete and accepted by the engine validator. */
  | { kind: "record"; record: CppComponentInput }
  /** Refused: not kept in the plan. `message` is the validator's reason. */
  | { kind: "refused"; message: string };

export const BLANK_CPP_COMPONENT_ENTRY: CppComponentEntry = {
  base: null,
  firstAdditional: null,
  secondAdditional: null,
};

/** The boxes to show for a stored record (or blank when there is none). */
export function cppComponentEntryFromDraft(
  p: Pick<PersonDraft, "cppComponents">,
): CppComponentEntry {
  const r = p.cppComponents;
  if (r == null) return BLANK_CPP_COMPONENT_ENTRY;
  return { base: r.base, firstAdditional: r.firstAdditional, secondAdditional: r.secondAdditional };
}

/**
 * Decide what one person's entry means. All three blank is "no record". Any
 * other entry, including a partly filled one, goes through the engine's
 * validator against the CPP amount at 65 (annual) exactly as entered; only a
 * record it accepts is kept.
 */
export function evaluateCppComponentEntry(
  entry: CppComponentEntry,
  cppAnnualAmt: number | null,
): CppComponentEntryOutcome {
  const parts = [entry.base, entry.firstAdditional, entry.secondAdditional];
  if (parts.every((x) => x == null)) return { kind: "none" };
  // Blank boxes are passed as null so the validator reports them; they are
  // never filled in here.
  const candidate = {
    base: entry.base,
    firstAdditional: entry.firstAdditional,
    secondAdditional: entry.secondAdditional,
  } as unknown as CppComponentInput;
  const v = validateCppComponentInput(candidate, cppAnnualAmt ?? Number.NaN);
  if (!v.ok) return { kind: "refused", message: v.message };
  return {
    kind: "record",
    record: {
      base: entry.base as number,
      firstAdditional: entry.firstAdditional as number,
      secondAdditional: entry.secondAdditional as number,
    },
  };
}

/**
 * Apply an outcome to a person: keep only an accepted record. "none" and
 * "refused" both leave the person with NO `cppComponents` key, so the plan
 * runs exactly as one that never had the field.
 */
export function withCppComponentOutcome(p: PersonDraft, o: CppComponentEntryOutcome): PersonDraft {
  const { cppComponents: _drop, ...rest } = p;
  return o.kind === "record" ? { ...rest, cppComponents: o.record } : rest;
}

/** Stated with the inputs: what the result is and how it is treated. */
export const CPP_COMPONENT_APPROXIMATE_NOTE =
  "Optional. When both spouses enter their portions and the case is supported, the " +
  "survivor's pension is calculated portion by portion under CPP Act s.58(2). That " +
  "result is APPROXIMATE and advice-gated: it is shown for planning context only and " +
  "is not used to generate recommendations. Its limitations, and the reason whenever " +
  "it cannot be used, come from the calculation itself.";

/**
 * Help text. No primary source has been cited for where a person finds the
 * three portions, so this says only where the figures must come from.
 */
export const CPP_COMPONENT_SOURCE_NOTE =
  "These figures must come from your own Service Canada records. Do not estimate them " +
  "or split your CPP amount yourself. Leave all three blank if you do not have them.";

/** The three optional portion boxes for one person, with the validator's verdict. */
export function CppComponentFields({
  person,
  onChange,
}: {
  person: PersonDraft;
  onChange: (p: PersonDraft) => void;
}) {
  const [entry, setEntry] = useState<CppComponentEntry>(() => cppComponentEntryFromDraft(person));
  const outcome = evaluateCppComponentEntry(entry, person.cpp.amt);

  const set = (key: keyof CppComponentEntry) => (v: number | null) => {
    const next = { ...entry, [key]: v };
    setEntry(next);
    onChange(withCppComponentOutcome(person, evaluateCppComponentEntry(next, person.cpp.amt)));
  };

  const target =
    person.cpp.amt != null && !Number.isNaN(person.cpp.amt)
      ? ` They must add up to your CPP at 65: ${money(person.cpp.amt)} per year.`
      : "";

  return (
    <div className="space-y-3 sm:col-span-2" data-testid="cpp-component-fields">
      <p className="text-sm font-medium">CPP retirement pension portions at 65 (per year)</p>
      <p className="text-xs text-muted-foreground" data-testid="cpp-component-approximate">
        {CPP_COMPONENT_APPROXIMATE_NOTE}
      </p>
      <p className="text-xs text-muted-foreground" data-testid="cpp-component-source">
        {CPP_COMPONENT_SOURCE_NOTE}
        {target}
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        <NumberField
          label="Base portion"
          prefix="$"
          suffix="/yr"
          step={0.01}
          min={0}
          value={entry.base}
          onChange={set("base")}
        />
        <NumberField
          label="First additional portion"
          prefix="$"
          suffix="/yr"
          step={0.01}
          min={0}
          value={entry.firstAdditional}
          onChange={set("firstAdditional")}
        />
        <NumberField
          label="Second additional portion"
          prefix="$"
          suffix="/yr"
          step={0.01}
          min={0}
          value={entry.secondAdditional}
          onChange={set("secondAdditional")}
        />
      </div>
      {outcome.kind === "refused" ? (
        <p role="alert" className="text-xs text-destructive" data-testid="cpp-component-refused">
          {outcome.message} These portions are not used until this is corrected.
        </p>
      ) : null}
    </div>
  );
}

/**
 * The s.58(2) outcome for one projection year, in the engine's own wording:
 * the limitations it lists for a component result, or the reason it fell
 * back. Renders nothing when the row carries no entries.
 */
export function CppS58RowNotes({
  entries,
  personName,
}: {
  entries: readonly CppSurvivorS58RowEntry[] | undefined;
  personName?: (personIndex: number) => string;
}) {
  if (!entries || entries.length === 0) return null;
  const who = (i: number) => personName?.(i) ?? `Person ${i + 1}`;
  return (
    <div className="space-y-2 text-xs" data-testid="cpp-s58-row-notes">
      {entries.map((e) =>
        e.path === "s58(2)-components" ? (
          <div key={e.personIndex} data-cpp-s58-path={e.path}>
            <p className="font-medium">
              {who(e.personIndex)}: survivor&apos;s pension {money(e.annualSurvivorPension)} per
              year (CPP Act {e.branch}). APPROXIMATE — advice-gated; not used for recommendations.
            </p>
            <ul className="list-inside list-disc text-muted-foreground">
              {e.limitations.map((l) => (
                <li key={l.code} data-limitation={l.code}>
                  {l.detail}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div key={e.personIndex} data-cpp-s58-path={e.path} data-reason={e.reasonCode}>
            <p className="font-medium">
              {who(e.personIndex)}: survivor&apos;s pension {money(e.legacyAnnualSurvivorPension)}{" "}
              per year (simplified calculation). APPROXIMATE — advice-gated.
            </p>
            <p className="text-muted-foreground">{e.reason}</p>
          </div>
        ),
      )}
    </div>
  );
}
