/**
 * Wizard intake for bridge-style benefits (issue #106, CWC-T-17).
 *
 * Covers the UI and intake plumbing only. The engine rule it feeds —
 * `bridgeIsPensionEligible` in `src/lib/planning/types.ts` — is unchanged and
 * independently covered by `src/lib/planning/pension-eligibility.test.ts`.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BRIDGE_AFFIRMATION_DISCLOSURE, BridgeSourceFields } from "@/components/plan/PlanWizard";
import { emptyPerson } from "@/lib/planning/defaults";
import {
  BRIDGE_SOURCE_CLASSES,
  type BridgeDraft,
  draftFromInputs,
  normalizeBridge,
  normalizeDraft,
  withBridgeAffirmation,
  withBridgeSourceClass,
} from "@/lib/planning/draft";
import { projection } from "@/lib/planning/projection";
import {
  bridgeIsPensionEligible,
  type BridgeSourceClass,
  type PlanInputs,
} from "@/lib/planning/types";

const ALL_CLASSES: BridgeSourceClass[] = [
  "RPP_BRIDGE",
  "RPP_LIFETIME",
  "RCA",
  "SERP",
  "NONREG",
  "OTHER",
];
const NON_LIFETIME = ALL_CLASSES.filter((c) => c !== "RPP_LIFETIME");

function render(bridge: BridgeDraft): string {
  return renderToStaticMarkup(
    <BridgeSourceFields idPrefix="bridge-A" bridge={bridge} onChange={() => {}} />,
  );
}

/** The checkbox's <button role="checkbox"> tag from the static markup. */
function checkboxTag(html: string): string {
  const m = html.match(/<button[^>]*role="checkbox"[^>]*>/);
  if (!m) throw new Error("affirmation checkbox not rendered");
  return m[0];
}

describe("bridge source-class options", () => {
  it("offers exactly the six engine source classes", () => {
    expect(BRIDGE_SOURCE_CLASSES.map((o) => o.value).sort()).toEqual([...ALL_CLASSES].sort());
  });

  it("labels RPP bridge, RPP lifetime, RCA, SERP, non-registered supplement and other", () => {
    const labels = BRIDGE_SOURCE_CLASSES.map((o) => o.label).join(" | ");
    expect(labels).toMatch(/bridge/i);
    expect(labels).toMatch(/lifetime retirement benefit/i);
    expect(labels).toMatch(/RCA/);
    expect(labels).toMatch(/SERP/);
    expect(labels).toMatch(/Non-registered/i);
    expect(labels).toMatch(/Other/i);
  });
});

describe("conservative defaults", () => {
  it("a new person's bridge has no source class and no affirmation", () => {
    const b = emptyPerson("A").bridge;
    expect(b.sourceClass ?? null).toBeNull();
    expect(b.eligibleAffirmed ?? false).toBe(false);
  });

  it("an unanswered bridge normalizes exactly as before (no new keys)", () => {
    expect(normalizeBridge({ amt: 12000, end: 65 })).toEqual({ amt: 12000, end: 65 });
    expect(normalizeBridge({ amt: 12000, end: 65, sourceClass: null })).toEqual({
      amt: 12000,
      end: 65,
    });
    expect(bridgeIsPensionEligible(normalizeBridge({ amt: 12000, end: 65 }))).toBe(false);
  });

  it("choosing RPP_LIFETIME alone does not affirm — eligibleAffirmed stays false", () => {
    const b = withBridgeSourceClass({ amt: 12000, end: 65 }, "RPP_LIFETIME");
    expect(b.eligibleAffirmed).toBe(false);
    const n = normalizeBridge(b);
    expect(n).toEqual({
      amt: 12000,
      end: 65,
      sourceClass: "RPP_LIFETIME",
      eligibleAffirmed: false,
    });
    expect(bridgeIsPensionEligible(n)).toBe(false);
  });
});

describe("affirmation is only possible for RPP_LIFETIME", () => {
  it("affirming a non-lifetime class is ignored", () => {
    for (const c of NON_LIFETIME) {
      const b = withBridgeAffirmation(withBridgeSourceClass({ amt: 1, end: 65 }, c), true);
      expect(b.eligibleAffirmed).toBe(false);
      expect(bridgeIsPensionEligible(normalizeBridge(b))).toBe(false);
    }
  });

  it("normalization drops a stale affirmation on a non-lifetime class", () => {
    for (const c of NON_LIFETIME) {
      const n = normalizeBridge({ amt: 1, end: 65, sourceClass: c, eligibleAffirmed: true });
      expect(n.eligibleAffirmed).toBe(false);
      expect(bridgeIsPensionEligible(n)).toBe(false);
    }
  });

  it("switching away from RPP_LIFETIME clears the affirmation; switching back does not restore it", () => {
    const affirmed = withBridgeAffirmation(
      withBridgeSourceClass({ amt: 1, end: 65 }, "RPP_LIFETIME"),
      true,
    );
    expect(affirmed.eligibleAffirmed).toBe(true);
    const moved = withBridgeSourceClass(affirmed, "RPP_BRIDGE");
    expect(moved.eligibleAffirmed).toBe(false);
    expect(withBridgeSourceClass(moved, "RPP_LIFETIME").eligibleAffirmed).toBe(false);
  });

  it("RPP_LIFETIME plus explicit affirmation is pension-eligible", () => {
    const b = withBridgeAffirmation(
      withBridgeSourceClass({ amt: 1, end: 65 }, "RPP_LIFETIME"),
      true,
    );
    expect(bridgeIsPensionEligible(normalizeBridge(b))).toBe(true);
    expect(bridgeIsPensionEligible(normalizeBridge(withBridgeAffirmation(b, false)))).toBe(false);
  });
});

describe("BridgeSourceFields rendering", () => {
  it("the checkbox is disabled and unticked when no source class is chosen", () => {
    const tag = checkboxTag(render({ amt: 12000, end: 65 }));
    expect(tag).toMatch(/ disabled=""/);
    expect(tag).toMatch(/aria-checked="false"/);
  });

  it("the checkbox is disabled for every non-lifetime class, even if a stale affirmation is stored", () => {
    for (const c of NON_LIFETIME) {
      const tag = checkboxTag(
        render({ amt: 12000, end: 65, sourceClass: c, eligibleAffirmed: true }),
      );
      expect(tag).toMatch(/ disabled=""/);
      expect(tag).toMatch(/aria-checked="false"/);
    }
  });

  it("the checkbox is enabled (unticked) for RPP_LIFETIME and reflects an affirmation", () => {
    const off = checkboxTag(render({ amt: 12000, end: 65, sourceClass: "RPP_LIFETIME" }));
    expect(off).not.toMatch(/ disabled=""/);
    expect(off).toMatch(/aria-checked="false"/);
    const on = checkboxTag(
      render({ amt: 12000, end: 65, sourceClass: "RPP_LIFETIME", eligibleAffirmed: true }),
    );
    expect(on).not.toMatch(/ disabled=""/);
    expect(on).toMatch(/aria-checked="true"/);
  });

  it("the checkbox has an associated label", () => {
    const html = render({ amt: 12000, end: 65, sourceClass: "RPP_LIFETIME" });
    expect(checkboxTag(html)).toMatch(/id="bridge-A-affirm"/);
    expect(html).toMatch(/<label[^>]*for="bridge-A-affirm"/);
  });

  it("shows the source-class question and the disclosure text", () => {
    const html = render({ amt: 12000, end: 65 });
    expect(html).toContain("What kind of payment is the bridge benefit?");
    expect(html).toContain("bridge-affirmation-disclosure");
    // Disclosure content required by docs/ENGINE-CORRECTNESS-BACKLOG.md
    // (Batch 0A follow-up).
    expect(BRIDGE_AFFIRMATION_DISCLOSURE).toMatch(/CRA treats bridging benefits as temporary/);
    expect(BRIDGE_AFFIRMATION_DISCLOSURE).toMatch(/distinct from RPP lifetime retirement benefits/);
    expect(BRIDGE_AFFIRMATION_DISCLOSURE).toMatch(
      /overstates the pension income credit and pension income splitting room/,
    );
    expect(html).toContain("CRA treats bridging benefits as temporary benefits");
  });
});

/** One retired 60-year-old with only a bridge stream, zero growth/spend. */
function bridgeOnlyPlan(bridge: BridgeDraft): PlanInputs {
  const base: PlanInputs = {
    taxYear: 2026,
    planType: "single",
    endAge: 60,
    inflation: 0,
    spendNeed: 0,
    eqRet: 0,
    fiRet: 0,
    survivorPct: 0.6,
    strategy: "nonreg_reg_tfsa",
    tax: { provinceKey: "ON", fedBPA: 16452, provBPA: 12989, oasThresh: 95323, lifRate: 6 },
    people: [
      {
        id: "A",
        firstName: "",
        lastName: "",
        curAge: 60,
        retAge: 55,
        employ: 0,
        deathAge: 0,
        cpp: { amt: 0, age: 65 },
        oas: { amt: 0, age: 65 },
        pen: { amt: 0, age: 60 },
        bridge: { amt: 40000, end: 65 },
      },
    ],
    accounts: [],
    expenses: [],
    otherIncome: [],
    lumpSums: [],
    hardAssets: [],
    liabilities: [],
  };
  // Round-trip through the intake draft so the test exercises the plumbing.
  const d = draftFromInputs(base);
  d.people[0]!.bridge = { ...d.people[0]!.bridge, ...bridge };
  return normalizeDraft(d);
}

describe("affirmation drives pension-income eligibility end to end", () => {
  it("only an affirmed RPP_LIFETIME bridge lowers tax via the pension credit", () => {
    const tax = (b: BridgeDraft) => projection(bridgeOnlyPlan(b)).rows[0]!.tax;
    const unanswered = tax({ amt: 40000, end: 65 });
    const lifetimeUnaffirmed = tax({ amt: 40000, end: 65, sourceClass: "RPP_LIFETIME" });
    const lifetimeAffirmed = tax({
      amt: 40000,
      end: 65,
      sourceClass: "RPP_LIFETIME",
      eligibleAffirmed: true,
    });
    // Default and unaffirmed are the conservative baseline.
    expect(lifetimeUnaffirmed).toBeCloseTo(unanswered, 6);
    // Affirmation brings the pension credit into play.
    expect(lifetimeAffirmed).toBeLessThan(unanswered - 1);
    // Non-lifetime classes cannot reach the credit even with a stale flag.
    for (const c of NON_LIFETIME) {
      expect(tax({ amt: 40000, end: 65, sourceClass: c, eligibleAffirmed: true })).toBeCloseTo(
        unanswered,
        6,
      );
    }
  });

  it("source class and affirmation survive a draft round trip", () => {
    const plan = bridgeOnlyPlan({
      amt: 40000,
      end: 65,
      sourceClass: "RPP_LIFETIME",
      eligibleAffirmed: true,
    });
    const again = normalizeDraft(draftFromInputs(plan));
    expect(again.people[0]!.bridge).toEqual({
      amt: 40000,
      end: 65,
      sourceClass: "RPP_LIFETIME",
      eligibleAffirmed: true,
    });
  });
});
