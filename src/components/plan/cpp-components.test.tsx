/**
 * Issue #124 (CPP-5 follow-up): wizard intake and saved-plan pass-through of
 * the optional CPP component record read by the s.58(2) component path.
 *
 * UI and intake plumbing only. The engine method, its fail-closed cases and
 * the advice gate are covered by src/lib/planning/cpp-s58-2*.test.ts and are
 * unchanged. Every component amount below is SYNTHETIC (the same invented
 * couple as cpp-s58-2.projection.test.ts), not a Service Canada case.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  CPP_COMPONENT_APPROXIMATE_NOTE,
  CPP_COMPONENT_SOURCE_NOTE,
  CppComponentFields,
  CppS58RowNotes,
  cppComponentEntryFromDraft,
  evaluateCppComponentEntry,
  withCppComponentOutcome,
  type CppComponentEntry,
} from "@/components/plan/cpp-components";
import { PlanWizard } from "@/components/plan/PlanWizard";
import { adviceGateFromStatuses } from "@/lib/planning/advice-gate";
import { CPP_S58_LIMITATIONS, validateCppComponentInput } from "@/lib/planning/benefits";
import { emptyPerson, newPlanDraft } from "@/lib/planning/defaults";
import {
  draftFromInputs,
  normalizeDraft,
  type PersonDraft,
  type PlanDraft,
} from "@/lib/planning/draft";
import { regressionFixturePlan } from "@/lib/planning/fixtures";
import { projection } from "@/lib/planning/projection";
import { runScenario, scenarioInputs } from "@/lib/planning/scenario";
import type { CppComponentInput, ProjectionResult, ProjectionRow } from "@/lib/planning/types";

/** Deceased spouse B (synthetic): 15,000 + 900 + 120 = 16,020 / yr at 65. */
const B_REC: CppComponentInput = { base: 15000, firstAdditional: 900, secondAdditional: 120 };
const B_AMT = 16020;
/** Survivor A (synthetic): 11,000 + 600 + 0 = 11,600 / yr at 65. */
const A_REC: CppComponentInput = { base: 11000, firstAdditional: 600, secondAdditional: 0 };
const A_AMT = 11600;

const entryOf = (r: CppComponentInput): CppComponentEntry => ({ ...r });

/**
 * A plan filled in the way the wizard fills it: blank people from
 * `emptyPerson`, answers patched in, and the component record applied only
 * through the same intake helpers `CppComponentFields` calls. Current ages are
 * given as persisted ages (no date of birth) so the test does not depend on
 * today's date.
 */
function wizardDraft(
  opts: { aEntry?: CppComponentEntry; bEntry?: CppComponentEntry } = {},
): PlanDraft {
  const base = newPlanDraft(2026);
  const fixture = regressionFixturePlan();
  let a: PersonDraft = {
    ...emptyPerson("A"),
    curAge: 66,
    retAge: 60,
    deathAge: null,
    cpp: { amt: A_AMT, age: 70 },
    oas: { amt: 9024, age: 65 },
    pen: { amt: 0, age: 65 },
    bridge: { amt: 0, end: 65 },
  };
  let b: PersonDraft = {
    ...emptyPerson("B"),
    curAge: 68,
    retAge: 60,
    deathAge: 70,
    cpp: { amt: B_AMT, age: 65 },
    oas: { amt: 9024, age: 65 },
    pen: { amt: 0, age: 65 },
    bridge: { amt: 0, end: 65 },
  };
  if (opts.aEntry)
    a = withCppComponentOutcome(a, evaluateCppComponentEntry(opts.aEntry, a.cpp.amt));
  if (opts.bEntry)
    b = withCppComponentOutcome(b, evaluateCppComponentEntry(opts.bEntry, b.cpp.amt));
  return {
    ...base,
    planType: "married",
    endAge: 80,
    inflation: 0,
    spendNeed: 40000,
    strategy: "nonreg_reg_tfsa",
    tax: { ...base.tax, provinceKey: "ON" },
    people: [a, b],
    accounts: fixture.accounts
      .filter((x) => x.type === "TFSA" || x.type === "NONREG")
      .map((x) => ({ ...x, owner: "A", bal: 50_000, acb: 50_000 })),
  };
}

const run = (d: PlanDraft): ProjectionResult => projection(normalizeDraft(d), { startYear: 2026 });
const rowAt = (P: ProjectionResult, ageA: number): ProjectionRow => {
  const r = P.rows.find((x) => x.ages[0] === ageA);
  if (!r) throw new Error(`no row for A at ${ageA}`);
  return r;
};

describe("evaluateCppComponentEntry: the engine validator decides, nothing is estimated", () => {
  it("all three blank means no record", () => {
    expect(
      evaluateCppComponentEntry(
        { base: null, firstAdditional: null, secondAdditional: null },
        A_AMT,
      ),
    ).toEqual({ kind: "none" });
  });

  it("a complete record that adds up is kept exactly as entered", () => {
    const o = evaluateCppComponentEntry(entryOf(A_REC), A_AMT);
    expect(o).toEqual({ kind: "record", record: A_REC });
  });

  it("cents are kept, never rounded", () => {
    const rec = { base: 10000.33, firstAdditional: 599.66, secondAdditional: 0.01 };
    const o = evaluateCppComponentEntry(rec, 10600);
    expect(o).toEqual({ kind: "record", record: rec });
  });

  it.each([
    ["base only", { base: 11000, firstAdditional: null, secondAdditional: null }],
    ["two of three", { base: 11000, firstAdditional: 600, secondAdditional: null }],
  ])("a partly filled record (%s) is refused with the validator's reason", (_n, e) => {
    const o = evaluateCppComponentEntry(e, A_AMT);
    expect(o.kind).toBe("refused");
    const v = validateCppComponentInput(e as unknown as CppComponentInput, A_AMT);
    expect(v.ok).toBe(false);
    if (o.kind === "refused" && !v.ok) {
      expect(v.code).toBe("INVALID_COMPONENT_INPUTS");
      expect(o.message).toBe(v.message);
    }
  });

  it("a negative portion is refused with the validator's reason", () => {
    const e = { base: 11700, firstAdditional: -100, secondAdditional: 0 };
    const o = evaluateCppComponentEntry(e, A_AMT);
    const v = validateCppComponentInput(e, A_AMT);
    expect(v.ok).toBe(false);
    expect(o).toEqual({ kind: "refused", message: !v.ok ? v.message : "" });
  });

  it("portions that do not add up to the CPP amount are refused, not reconciled", () => {
    const e = { base: 11000, firstAdditional: 600, secondAdditional: 0.01 };
    const o = evaluateCppComponentEntry(e, A_AMT);
    const v = validateCppComponentInput(e, A_AMT);
    expect(!v.ok && v.code).toBe("COMPONENTS_INCONSISTENT_WITH_CPP_AMOUNT");
    expect(o).toEqual({ kind: "refused", message: !v.ok ? v.message : "" });
  });

  it("portions entered before the CPP amount are refused with the validator's reason", () => {
    const o = evaluateCppComponentEntry(entryOf(A_REC), null);
    const v = validateCppComponentInput(A_REC, Number.NaN);
    expect(o).toEqual({ kind: "refused", message: !v.ok ? v.message : "" });
  });
});

describe("withCppComponentOutcome: only an accepted record is kept", () => {
  const p = { ...emptyPerson("A"), cpp: { amt: A_AMT, age: 65 }, cppComponents: A_REC };

  it("a refused entry removes the record entirely (no partial record survives)", () => {
    const next = withCppComponentOutcome(p, { kind: "refused", message: "x" });
    expect("cppComponents" in next).toBe(false);
  });

  it("clearing all three boxes removes the record entirely", () => {
    const next = withCppComponentOutcome(p, { kind: "none" });
    expect("cppComponents" in next).toBe(false);
  });

  it("an accepted record replaces the stored one and touches nothing else", () => {
    const rec = { base: 11600, firstAdditional: 0, secondAdditional: 0 };
    const next = withCppComponentOutcome(p, { kind: "record", record: rec });
    expect(next.cppComponents).toEqual(rec);
    const { cppComponents: _a, ...restNext } = next;
    const { cppComponents: _b, ...restPrev } = p;
    expect(restNext).toEqual(restPrev);
  });
});

describe("no prefill, default, proration or split of the CPP amount", () => {
  it("a new person has no record", () => {
    expect("cppComponents" in emptyPerson("A")).toBe(false);
  });

  it("the boxes start blank even when a CPP amount is entered", () => {
    const p = { ...emptyPerson("A"), cpp: { amt: A_AMT, age: 65 } };
    expect(cppComponentEntryFromDraft(p)).toEqual({
      base: null,
      firstAdditional: null,
      secondAdditional: null,
    });
    const html = renderToStaticMarkup(<CppComponentFields person={p} onChange={() => {}} />);
    const values = [...html.matchAll(/<input[^>]*value="([^"]*)"/g)].map((m) => m[1]);
    expect(values).toEqual(["", "", ""]);
  });

  it("a stored record is shown as stored", () => {
    const p = { ...emptyPerson("A"), cpp: { amt: A_AMT, age: 65 }, cppComponents: A_REC };
    const html = renderToStaticMarkup(<CppComponentFields person={p} onChange={() => {}} />);
    const values = [...html.matchAll(/<input[^>]*value="([^"]*)"/g)].map((m) => m[1]);
    expect(values).toEqual(["11000", "600", "0"]);
    expect(html).not.toContain('data-testid="cpp-component-refused"');
  });
});

describe("CppComponentFields messaging", () => {
  it("states the result is APPROXIMATE and advice-gated, and where the figures come from", () => {
    const p = { ...emptyPerson("A"), cpp: { amt: A_AMT, age: 65 } };
    const html = renderToStaticMarkup(<CppComponentFields person={p} onChange={() => {}} />);
    expect(CPP_COMPONENT_APPROXIMATE_NOTE).toMatch(/APPROXIMATE/);
    expect(CPP_COMPONENT_APPROXIMATE_NOTE).toMatch(/advice-gated/);
    expect(CPP_COMPONENT_SOURCE_NOTE).toMatch(/own Service Canada records/);
    expect(html).toContain("APPROXIMATE");
    expect(html).toContain("advice-gated");
    expect(html).toContain("own Service Canada records");
  });

  it("offers no input that declares a limitation away", () => {
    const p = { ...emptyPerson("A"), cpp: { amt: A_AMT, age: 65 } };
    const html = renderToStaticMarkup(<CppComponentFields person={p} onChange={() => {}} />);
    expect(html.match(/<input/g)).toHaveLength(3);
    expect(html).not.toMatch(/role="checkbox"|type="checkbox"/);
  });

  it("a stored record that no longer matches the CPP amount shows the validator's reason", () => {
    const p = { ...emptyPerson("A"), cpp: { amt: 12000, age: 65 }, cppComponents: A_REC };
    const html = renderToStaticMarkup(<CppComponentFields person={p} onChange={() => {}} />);
    const v = validateCppComponentInput(A_REC, 12000);
    expect(v.ok).toBe(false);
    expect(html).toContain('data-testid="cpp-component-refused"');
    expect(html).toContain(!v.ok ? v.message : "unreachable");
  });
});

describe("PlanWizard income step", () => {
  it("shows the three portion boxes for each spouse in a couple", () => {
    const html = renderToStaticMarkup(
      <PlanWizard step="income" draft={wizardDraft()} onChange={() => {}} />,
    );
    expect(html.match(/data-testid="cpp-component-fields"/g)).toHaveLength(2);
  });

  it("does not show them in a single-person plan (no survivor's pension)", () => {
    const d = { ...wizardDraft(), planType: "single" as const, people: [wizardDraft().people[0]!] };
    const html = renderToStaticMarkup(<PlanWizard step="income" draft={d} onChange={() => {}} />);
    expect(html).not.toContain('data-testid="cpp-component-fields"');
  });
});

describe("draft pass-through, save and load", () => {
  it("a draft without the record normalizes with no cppComponents key at all", () => {
    const n = normalizeDraft(wizardDraft());
    for (const p of n.people) expect("cppComponents" in p).toBe(false);
  });

  it("an explicit null record normalizes exactly like an absent one", () => {
    const d = wizardDraft();
    const withNull: PlanDraft = {
      ...d,
      people: d.people.map((p) => ({ ...p, cppComponents: null })),
    };
    expect(normalizeDraft(withNull)).toEqual(normalizeDraft(d));
    expect(JSON.stringify(normalizeDraft(withNull))).toBe(JSON.stringify(normalizeDraft(d)));
  });

  it("the record reaches the engine inputs unchanged", () => {
    const n = normalizeDraft(wizardDraft({ aEntry: entryOf(A_REC), bEntry: entryOf(B_REC) }));
    expect(n.people[0]!.cppComponents).toEqual(A_REC);
    expect(n.people[1]!.cppComponents).toEqual(B_REC);
    expect(n.people[0]!.cpp).toEqual({ amt: A_AMT, age: 70 });
  });

  it("round-trips through save (JSON) and load, with the record", () => {
    const d = wizardDraft({ aEntry: entryOf(A_REC), bEntry: entryOf(B_REC) });
    const loaded = JSON.parse(JSON.stringify(d)) as PlanDraft;
    expect(loaded.people[0]!.cppComponents).toEqual(A_REC);
    expect(normalizeDraft(loaded)).toEqual(normalizeDraft(d));
    const reopened = draftFromInputs(normalizeDraft(loaded));
    expect(reopened.people[0]!.cppComponents).toEqual(A_REC);
    expect(reopened.people[1]!.cppComponents).toEqual(B_REC);
    expect(normalizeDraft(reopened)).toEqual(normalizeDraft(d));
  });

  it("round-trips through save (JSON) and load, without the record", () => {
    const d = wizardDraft();
    const loaded = JSON.parse(JSON.stringify(d)) as PlanDraft;
    const reopened = draftFromInputs(normalizeDraft(loaded));
    for (const p of reopened.people) expect("cppComponents" in p).toBe(false);
    expect(JSON.stringify(normalizeDraft(reopened))).toBe(JSON.stringify(normalizeDraft(d)));
  });

  it("draftFromInputs on the regression fixture adds no cppComponents key", () => {
    const d = draftFromInputs(regressionFixturePlan());
    for (const p of d.people) expect("cppComponents" in p).toBe(false);
  });
});

describe("byte-identical projection without the record", () => {
  it("regression fixture: draft round trip projects byte-identically", () => {
    const inputs = regressionFixturePlan();
    const viaDraft = normalizeDraft(draftFromInputs(inputs));
    for (const p of viaDraft.people) expect("cppComponents" in p).toBe(false);
    const a = projection(inputs, { startYear: 2026 });
    const b = projection(viaDraft, { startYear: 2026 });
    expect(JSON.stringify(b.rows)).toBe(JSON.stringify(a.rows));
  });

  it("wizard couple: an absent and a null record project byte-identically, with no s.58(2) key", () => {
    const d = wizardDraft();
    const withNull: PlanDraft = {
      ...d,
      people: d.people.map((p) => ({ ...p, cppComponents: null })),
    };
    const P = run(d);
    expect(JSON.stringify(run(withNull))).toBe(JSON.stringify(P));
    expect(P.rows.some((r) => "cppSurvivorS58" in r)).toBe(false);
  });

  it("a stored scenario applied to a plan without the record runs as before", () => {
    const d = wizardDraft();
    const patch = { retireDeferYears: 1, cppAgeByPerson: { A: 68 } };
    const n = scenarioInputs(d, patch);
    for (const p of n.people) expect("cppComponents" in p).toBe(false);
  });
});

describe("end to end: wizard-shaped draft → normalizeDraft() → component-path rows", () => {
  const d = wizardDraft({ aEntry: entryOf(A_REC), bEntry: entryOf(B_REC) });
  const P = run(d);

  it("produces s58(2) component-path rows once A's own pension is payable", () => {
    // B dies at 70 (2028); A defers own CPP to 70 (2030). Hand derivation and
    // expected 5,796/yr: cpp-s58-2.projection.test.ts (indexation off).
    const r = rowAt(P, 70);
    expect(r.cppSurvivorS58).toHaveLength(1);
    const e = r.cppSurvivorS58![0]!;
    expect(e.path).toBe("s58(2)-components");
    if (e.path !== "s58(2)-components") return;
    expect(e.personIndex).toBe(0);
    expect(e.branch).toBe("s58(2)(c)");
    expect(e.annualSurvivorPension).toBeCloseTo(5796, 8);
    expect(e.limitations.length).toBeGreaterThan(0);
  });

  it("before A's own pension is payable, falls back with the engine's reason", () => {
    const e = rowAt(P, 68).cppSurvivorS58![0]!;
    expect(e.path).toBe("legacy-fallback");
    if (e.path === "legacy-fallback")
      expect(e.reasonCode).toBe("OWN_RETIREMENT_PENSION_NOT_PAYABLE");
  });

  it("engages the advice gate", () => {
    const gate = adviceGateFromStatuses(P.componentStatuses);
    expect(gate.adviceWithheld).toBe(true);
    expect(gate.adviceBlockers).toContain("cpp.survivorS58Components");
    expect(gate.adviceReasons.map((x) => x.code)).toContain(
      "CPP_SURVIVOR_S58_COMPONENT_APPROXIMATE",
    );
  });

  it("a stored scenario keeps the record and still reaches the component path", () => {
    const patch = { retireDeferYears: 1 };
    const n = scenarioInputs(d, patch);
    expect(n.people[0]!.cppComponents).toEqual(A_REC);
    const s = runScenario(d, patch);
    expect(s.output.adviceGate.adviceBlockers).toContain("cpp.survivorS58Components");
  });

  it("a record for only one spouse falls back, reports why, and is not estimated for the other", () => {
    const one = wizardDraft({ aEntry: entryOf(A_REC) });
    expect("cppComponents" in one.people[1]!).toBe(false);
    const Q = run(one);
    const e = rowAt(Q, 70).cppSurvivorS58![0]!;
    expect(e.path).toBe("legacy-fallback");
    if (e.path === "legacy-fallback") expect(e.reasonCode).toBe("MISSING_COMPONENT_INPUTS");
    const gate = adviceGateFromStatuses(Q.componentStatuses);
    expect(gate.adviceBlockers).toContain("cpp.survivorS58Fallback");
  });

  it("a refused entry is not saved, so the plan runs as one without the record", () => {
    const bad = wizardDraft({
      aEntry: { base: 11000, firstAdditional: 600, secondAdditional: null },
      bEntry: entryOf(B_REC),
    });
    expect("cppComponents" in bad.people[0]!).toBe(false);
    expect(bad.people[1]!.cppComponents).toEqual(B_REC);
  });
});

describe("CppS58RowNotes: the engine's own wording next to the figure", () => {
  const P = run(wizardDraft({ aEntry: entryOf(A_REC), bEntry: entryOf(B_REC) }));

  it("lists every limitation the engine reports for a component-path row, verbatim", () => {
    const r = rowAt(P, 70);
    const html = renderToStaticMarkup(<CppS58RowNotes entries={r.cppSurvivorS58} />);
    const e = r.cppSurvivorS58![0]!;
    if (e.path !== "s58(2)-components") throw new Error("expected component path");
    for (const l of e.limitations) {
      expect(l.detail).toBe(CPP_S58_LIMITATIONS[l.code]);
      expect(html).toContain(`data-limitation="${l.code}"`);
    }
    // React escapes apostrophes; compare against the escaped engine text.
    const esc = (s: string) => renderToStaticMarkup(<>{s}</>);
    for (const l of e.limitations) expect(html).toContain(esc(l.detail));
    expect(html).toContain("APPROXIMATE");
    expect(html).toContain("advice-gated");
  });

  it("shows the engine's fallback reason verbatim", () => {
    const r = rowAt(P, 68);
    const e = r.cppSurvivorS58![0]!;
    if (e.path !== "legacy-fallback") throw new Error("expected fallback");
    const html = renderToStaticMarkup(<CppS58RowNotes entries={r.cppSurvivorS58} />);
    expect(html).toContain(renderToStaticMarkup(<>{e.reason}</>));
    expect(html).toContain(`data-reason="${e.reasonCode}"`);
  });

  it("renders nothing for a row without entries", () => {
    expect(renderToStaticMarkup(<CppS58RowNotes entries={undefined} />)).toBe("");
    expect(renderToStaticMarkup(<CppS58RowNotes entries={[]} />)).toBe("");
  });
});
