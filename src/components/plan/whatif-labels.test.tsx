/**
 * What If select labels are programmatically associated with their select
 * triggers (issue #109, CWC-T-20). Presentational only: the server function
 * is stubbed and no scenario is simulated, so no engine behaviour is involved.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServerFn: () => () => new Promise(() => {}),
}));
vi.mock("@/lib/plans.functions", () => ({ simulateScenario: () => {} }));

import { WhatIfWorkspace } from "@/components/plan/PlanWhatIf";
import { newPlanDraft } from "@/lib/planning/defaults";
import type { PlanDraft } from "@/lib/planning/draft";
import type { AccountInput } from "@/lib/planning/types";

function nonReg(id: string, owner: "A" | "B"): AccountInput {
  return {
    id,
    name: "",
    type: "NONREG",
    owner,
    bal: 1000,
    eq: 60,
    acb: 0,
    conv: 0,
  } as AccountInput;
}

function render(draft: PlanDraft): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <WhatIfWorkspace draft={draft} patch={{}} onChange={() => {}} />
    </QueryClientProvider>,
  );
}

/** Returns the tag that owns the id the named label points at. */
function controlFor(html: string, text: string): string {
  const label = new RegExp(`<label\\b[^>]*\\bfor="([^"]+)"[^>]*>${text}</label>`).exec(html);
  expect(label, `label "${text}" has a for attribute`).not.toBeNull();
  const id = label![1]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const owners = [...html.matchAll(new RegExp(`<(\\w+)\\b[^>]*\\bid="${id}"`, "g"))];
  expect(owners).toHaveLength(1);
  return owners[0]![0]!;
}

describe("What If select label association", () => {
  const base = newPlanDraft();
  const draft: PlanDraft = {
    ...base,
    people: [base.people[0]!, { ...(base.people[1] ?? base.people[0]!), id: "B" }],
    accounts: [nonReg("a", "A"), nonReg("b", "B")],
    hardAssets: [
      {
        name: "Cottage",
        val: 300_000,
        apr: 0.03,
        sale: 0,
        dsAge: 0,
        dsPct: 0,
        taxable: false,
        acb: 0,
      },
    ],
  };
  const html = render(draft);

  it.each(["Withdrawal order", "Whose account receives it", "Sell a property"])(
    "%s labels a combobox trigger",
    (text) => {
      const tag = controlFor(html, text);
      expect(tag.startsWith("<button")).toBe(true);
      expect(tag).toContain('role="combobox"');
    },
  );
});
