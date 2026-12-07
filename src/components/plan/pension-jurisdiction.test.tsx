/**
 * Pension-jurisdiction selector and blocking validation (issue #107, CWC-T-18).
 *
 * UI and validation only. The engine's locked-in rule records and its refusal
 * behaviour are unchanged and independently covered by
 * `src/lib/planning/lockedin.test.ts`.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PensionJurisdictionField } from "@/components/plan/PlanWizard";
import {
  PENSION_JURISDICTION_COVERAGE,
  PENSION_JURISDICTION_NOT_LISTED_NOTE,
  PENSION_JURISDICTION_OPTIONS,
  isLockedInType,
  pensionJurisdictionIssue,
  pensionJurisdictionIssues,
  withAccountType,
} from "@/components/plan/pension-jurisdiction";
import { missingRequiredInputs } from "@/lib/planning/defaults";
import type { PlanDraft } from "@/lib/planning/draft";
import { UNLOCK_SOURCE_TYPES } from "@/lib/planning/projection";
import { UNLOCK_RULES, recordStatus } from "@/lib/planning/registered";
import type { AccountInput, AccountType, JurisdictionKey } from "@/lib/planning/types";

const ALL_KEYS = Object.keys(UNLOCK_RULES) as JurisdictionKey[];
const SUPPORTED = ALL_KEYS.filter((k) => recordStatus(k) !== "UNSUPPORTED");
const UNSUPPORTED = ALL_KEYS.filter((k) => recordStatus(k) === "UNSUPPORTED");

function account(patch: Partial<AccountInput> = {}): AccountInput {
  return {
    id: "acct-1",
    name: "",
    type: "LIRA",
    owner: "A",
    bal: 100_000,
    eq: 60,
    acb: 0,
    conv: 0,
    unlock: 0,
    juris: "ON",
    retOverride: null,
    contrib: 0,
    contribEnd: 0,
    wd: 0,
    wdStart: 0,
    wdEnd: 0,
    mix: { int: 0.3, div: 0.3, cg: 0.4 },
    ...patch,
  };
}

/** An account whose jurisdiction is absent, as a saved plan may hold. */
function withoutJuris(a: AccountInput): AccountInput {
  const { juris: _j, ...rest } = a;
  return rest as AccountInput;
}

function draftWith(accounts: AccountInput[]): PlanDraft {
  return { accounts } as unknown as PlanDraft;
}

function render(a: AccountInput): string {
  return renderToStaticMarkup(<PensionJurisdictionField account={a} onChange={() => {}} />);
}

describe("pension-jurisdiction options", () => {
  it("lists every jurisdiction key the engine has a rule record for, once each", () => {
    const values = PENSION_JURISDICTION_OPTIONS.map((o) => o.value);
    expect(values.sort()).toEqual([...ALL_KEYS].sort());
    expect(new Set(values).size).toBe(values.length);
  });

  it("marks each option supported/unsupported from its rule record, never silently", () => {
    for (const o of PENSION_JURISDICTION_OPTIONS) {
      const unsupported = recordStatus(o.value) === "UNSUPPORTED";
      expect(o.supported).toBe(!unsupported);
      expect(o.disabled).toBe(unsupported);
      expect(o.label.includes("not yet supported")).toBe(unsupported);
    }
  });

  it("has at least one supported and one unsupported jurisdiction today", () => {
    expect(SUPPORTED.length).toBeGreaterThan(0);
    expect(UNSUPPORTED.length).toBeGreaterThan(0);
  });
});

describe("jurisdiction coverage is explicit", () => {
  it("pins the supported and the unsupported lists, so coverage never changes silently", () => {
    // Coverage on main at the time of #107. A change here is a decision, not a
    // side effect: update this list only together with the engine's records.
    expect(PENSION_JURISDICTION_COVERAGE.supported).toEqual([
      "ON",
      "FED",
      "AB",
      "MB",
      "NS",
      "BC",
      "QC",
    ]);
    expect(PENSION_JURISDICTION_COVERAGE.unsupported).toEqual(["NB", "SK"]);
  });

  it("accounts for every key the engine has, in exactly one list", () => {
    const { supported, unsupported } = PENSION_JURISDICTION_COVERAGE;
    expect([...supported, ...unsupported].sort()).toEqual([...ALL_KEYS].sort());
    expect(supported.filter((k) => unsupported.includes(k))).toEqual([]);
  });

  it("blocks a jurisdiction the engine has no record for, and leaves the value as entered", () => {
    // Newfoundland and Labrador has no key in the engine today. A saved account
    // that holds such a value must block and must not be rewritten.
    const a = account({ juris: "NL" as unknown as JurisdictionKey });
    const issue = pensionJurisdictionIssue(a);
    expect(issue?.problem).toBe("unknown");
    expect(issue?.message).toMatch(/No other jurisdiction's rules are substituted/);
    expect(a.juris).toBe("NL");
  });

  it("never yields a jurisdiction the person did not choose", () => {
    const types: AccountType[] = ["RRSP", "RRIF", "TFSA", "NONREG", "LIRA", "LIF", "DCPP"];
    for (const from of types) {
      for (const to of types) {
        for (const juris of [undefined, "ON", "NB", "NL"] as const) {
          const before = account({ type: from });
          const start =
            juris === undefined
              ? withoutJuris(before)
              : { ...before, juris: juris as unknown as JurisdictionKey };
          const after = withAccountType(start, to);
          // The result either keeps the value it was given or has none.
          expect([juris, undefined]).toContain(after.juris);
        }
      }
    }
  });
});

describe("pensionJurisdictionIssue", () => {
  it("does not apply to accounts that are not locked in", () => {
    const types: AccountType[] = ["RRSP", "RRIF", "PRRIF", "TFSA", "NONREG"];
    for (const type of types) {
      expect(isLockedInType(type)).toBe(false);
      expect(pensionJurisdictionIssue(withoutJuris(account({ type })))).toBeNull();
      for (const juris of UNSUPPORTED) {
        expect(pensionJurisdictionIssue(account({ type, juris }))).toBeNull();
      }
    }
  });

  it("treats exactly the engine's locked-in source types as needing a jurisdiction", () => {
    const all: AccountType[] = ["RRSP", "RRIF", "LIRA", "LIF", "DCPP", "PRRIF", "TFSA", "NONREG"];
    expect(all.filter(isLockedInType).sort()).toEqual([...UNLOCK_SOURCE_TYPES].sort());
  });

  it.each(["LIRA", "LIF", "DCPP"] as const)("blocks a %s with no pension jurisdiction", (type) => {
    const issue = pensionJurisdictionIssue(withoutJuris(account({ type })));
    expect(issue?.problem).toBe("missing");
    expect(issue?.message).toMatch(/choose the pension jurisdiction/i);
    expect(issue?.message).toMatch(/no jurisdiction is assumed/i);
  });

  it("blocks an empty-string or null jurisdiction as missing", () => {
    for (const juris of ["", null]) {
      const a = account({ juris: juris as unknown as JurisdictionKey });
      expect(pensionJurisdictionIssue(a)?.problem).toBe("missing");
    }
  });

  it("blocks an unrecognised jurisdiction key without substituting one", () => {
    const a = account({ juris: "XX" as unknown as JurisdictionKey });
    const issue = pensionJurisdictionIssue(a);
    expect(issue?.problem).toBe("unknown");
    expect(issue?.message).toMatch(/no other jurisdiction's rules are substituted/i);
  });

  it.each(UNSUPPORTED)(
    "blocks unsupported jurisdiction %s with an explanatory message",
    (juris) => {
      for (const type of ["LIRA", "LIF", "DCPP"] as const) {
        const issue = pensionJurisdictionIssue(account({ type, juris }));
        expect(issue?.problem).toBe("unsupported");
        expect(issue?.message).toContain(UNLOCK_RULES[juris].name);
        expect(issue?.message).toMatch(/not yet supported/i);
        expect(issue?.message).toMatch(/results are withheld/i);
        expect(issue?.message).toMatch(/no other province's rules are substituted/i);
      }
    },
  );

  it.each(SUPPORTED)("does not block supported jurisdiction %s", (juris) => {
    for (const type of ["LIRA", "LIF", "DCPP"] as const) {
      expect(pensionJurisdictionIssue(account({ type, juris }))).toBeNull();
    }
  });
});

describe("pensionJurisdictionIssues (draft level)", () => {
  it("returns nothing for a draft whose locked-in accounts are all supported", () => {
    const d = draftWith([
      account({ id: "a", juris: "ON" }),
      account({ id: "b", type: "RRSP" }),
      account({ id: "c", type: "LIF", juris: SUPPORTED[SUPPORTED.length - 1]! }),
    ]);
    expect(pensionJurisdictionIssues(d)).toEqual([]);
  });

  it("reports every blocked account in order, named for the gaps list", () => {
    const d = draftWith([
      account({ id: "a", name: "Old job LIRA", juris: UNSUPPORTED[0]! }),
      account({ id: "b", type: "TFSA" }),
      withoutJuris(account({ id: "c", type: "LIF" })),
    ]);
    const issues = pensionJurisdictionIssues(d);
    expect(issues.map((i) => i.accountId)).toEqual(["a", "c"]);
    expect(issues[0]!.gap).toContain("Old job LIRA");
    expect(issues[1]!.gap).toMatch(/pension jurisdiction for /);
  });

  it("reports a defined-contribution pension with a missing or unsupported jurisdiction", () => {
    const d = draftWith([
      withoutJuris(account({ id: "a", type: "DCPP", name: "Work pension" })),
      account({ id: "b", type: "DCPP", juris: UNSUPPORTED[0]! }),
      account({ id: "c", type: "DCPP", juris: "ON" }),
    ]);
    const issues = pensionJurisdictionIssues(d);
    expect(issues.map((i) => [i.accountId, i.problem])).toEqual([
      ["a", "missing"],
      ["b", "unsupported"],
    ]);
    expect(issues[0]!.gap).toContain("Work pension");
  });

  it("is additive to, and does not alter, the existing required-input check", () => {
    const d = draftWith([account({ juris: UNSUPPORTED[0]! })]);
    const full = {
      ...d,
      tax: { provinceKey: "ON" },
      people: [],
      spendNeed: 50_000,
    } as unknown as PlanDraft;
    expect(missingRequiredInputs(full)).toEqual([]);
    expect(pensionJurisdictionIssues(full)).toHaveLength(1);
  });
});

describe("withAccountType: no silent jurisdiction default", () => {
  it("clears a carried-over jurisdiction when an account becomes locked in", () => {
    for (const to of ["LIRA", "LIF", "DCPP"] as const) {
      const next = withAccountType(account({ type: "RRSP", juris: "ON" }), to);
      expect(next.type).toBe(to);
      expect("juris" in next).toBe(false);
      expect(pensionJurisdictionIssue(next)?.problem).toBe("missing");
    }
  });

  it("keeps an explicit jurisdiction when moving between LIRA and LIF", () => {
    const next = withAccountType(account({ type: "LIRA", juris: "MB" }), "LIF");
    expect(next).toMatchObject({ type: "LIF", juris: "MB" });
    expect(pensionJurisdictionIssue(next)).toBeNull();
  });

  it("keeps an explicit jurisdiction when moving between a defined-contribution pension and a LIRA", () => {
    const toLira = withAccountType(account({ type: "DCPP", juris: "MB" }), "LIRA");
    expect(toLira).toMatchObject({ type: "LIRA", juris: "MB" });
    const toDcpp = withAccountType(account({ type: "LIRA", juris: "MB" }), "DCPP");
    expect(toDcpp).toMatchObject({ type: "DCPP", juris: "MB" });
  });

  it("clears the new-account default when a new account becomes a defined-contribution pension", () => {
    // The wizard creates accounts as an RRSP carrying `juris: "ON"`.
    const next = withAccountType(account({ type: "RRSP", juris: "ON" }), "DCPP");
    expect("juris" in next).toBe(false);
    expect(pensionJurisdictionIssue(next)?.problem).toBe("missing");
  });

  it("leaves every other field untouched", () => {
    const before = account({ type: "RRSP", bal: 1234, unlock: 25 });
    const { juris: _a, type: _b, ...restBefore } = before;
    const { type: _c, ...restAfter } = withAccountType(before, "LIRA");
    expect(restAfter).toEqual(restBefore);
  });

  it("does not touch the jurisdiction when the new type is not locked in", () => {
    const next = withAccountType(account({ type: "LIRA", juris: "AB" }), "RRSP");
    expect(next).toMatchObject({ type: "RRSP", juris: "AB" });
  });
});

describe("PensionJurisdictionField rendering", () => {
  it("shows a placeholder, not a default, and a blocking alert when missing", () => {
    const html = render(withoutJuris(account()));
    expect(html).toContain("Pension jurisdiction");
    expect(html).toContain("Choose a jurisdiction…");
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-jurisdiction-issue="missing"');
  });

  it("shows the unsupported alert for an unsupported saved jurisdiction", () => {
    const juris = UNSUPPORTED[0]!;
    const html = render(account({ juris }));
    expect(html).toContain('data-jurisdiction-issue="unsupported"');
    expect(html).toContain(UNLOCK_RULES[juris].name);
  });

  it("blocks a saved defined-contribution pension the same way", () => {
    const missing = render(withoutJuris(account({ type: "DCPP" })));
    expect(missing).toContain('data-jurisdiction-issue="missing"');
    const unsupported = render(account({ type: "DCPP", juris: UNSUPPORTED[0]! }));
    expect(unsupported).toContain('data-jurisdiction-issue="unsupported"');
    for (const juris of SUPPORTED) {
      expect(render(account({ type: "DCPP", juris }))).not.toContain('role="alert"');
    }
  });

  it("tells the person not to choose another jurisdiction, in every state", () => {
    for (const a of [
      withoutJuris(account()),
      account({ juris: UNSUPPORTED[0]! }),
      account({ juris: SUPPORTED[0]! }),
      account({ type: "DCPP", juris: SUPPORTED[0]! }),
    ]) {
      const html = render(a);
      expect(html).toContain("data-jurisdiction-not-listed");
      expect(html).toContain(PENSION_JURISDICTION_NOT_LISTED_NOTE);
    }
  });

  it("renders no alert on the supported path", () => {
    for (const juris of SUPPORTED) {
      const html = render(account({ juris }));
      expect(html).not.toContain('role="alert"');
      expect(html).not.toContain("data-jurisdiction-issue");
    }
  });
});
