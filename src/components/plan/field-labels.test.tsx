/**
 * Plan field labels are programmatically associated with their controls
 * (issue #109, CWC-T-20). Presentational only: no engine behaviour involved.
 *
 * Each `<label for=…>` must point at an id that exists exactly once in the
 * rendered markup and belongs to the interactive control itself (an
 * `<input>` or the select trigger `<button>`), so assistive technology
 * announces the visible label as the control's name.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  DateField,
  Field,
  MonthlyMoneyField,
  NumberField,
  SelectField,
  TextField,
} from "@/components/plan/fields";

const noop = () => {};

function labelFors(html: string): string[] {
  return [...html.matchAll(/<label\b[^>]*\bfor="([^"]+)"/g)].map((m) => m[1]!);
}

/** The tag of the element carrying `id`, asserting the id is unique. */
function tagWithId(html: string, id: string): string {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = [...html.matchAll(new RegExp(`<(\\w+)\\b[^>]*\\bid="${escaped}"`, "g"))];
  expect(matches).toHaveLength(1);
  return matches[0]![1]!;
}

function expectAssociated(html: string, controlTag: "input" | "button") {
  const fors = labelFors(html);
  expect(fors).toHaveLength(1);
  expect(tagWithId(html, fors[0]!)).toBe(controlTag);
}

describe("plan field label association", () => {
  it("NumberField labels its number input", () => {
    const html = renderToStaticMarkup(
      <NumberField label="Age" value={60} onChange={noop} prefix="$" suffix="yrs" />,
    );
    expectAssociated(html, "input");
    expect(html).toMatch(
      /<input[^>]*type="number"[^>]*id="|<input[^>]*id="[^"]+"[^>]*type="number"/,
    );
  });

  it("TextField labels its text input", () => {
    const html = renderToStaticMarkup(<TextField label="Name" value="" onChange={noop} />);
    expectAssociated(html, "input");
  });

  it("DateField labels its date input", () => {
    const html = renderToStaticMarkup(
      <DateField label="Date of birth" value={null} onChange={noop} />,
    );
    expectAssociated(html, "input");
  });

  it("SelectField labels its select trigger", () => {
    const html = renderToStaticMarkup(
      <SelectField
        label="Province"
        value={null}
        onChange={noop}
        options={[{ value: "ON", label: "Ontario" }]}
      />,
    );
    expectAssociated(html, "button");
    expect(html).toMatch(/<button[^>]*role="combobox"/);
  });

  it("MonthlyMoneyField inherits the association from NumberField", () => {
    const html = renderToStaticMarkup(
      <MonthlyMoneyField label="Spending" annualValue={12_000} onChangeAnnual={noop} />,
    );
    expectAssociated(html, "input");
  });

  it("gives each field on the same page a distinct id", () => {
    const html = renderToStaticMarkup(
      <div>
        <TextField label="First name" value="" onChange={noop} />
        <TextField label="Last name" value="" onChange={noop} />
        <NumberField label="Age" value={null} onChange={noop} />
      </div>,
    );
    const fors = labelFors(html);
    expect(fors).toHaveLength(3);
    expect(new Set(fors).size).toBe(3);
    for (const id of fors) expect(tagWithId(html, id)).toBe("input");
  });

  it("keeps the visible label text and hint unchanged", () => {
    const html = renderToStaticMarkup(
      <TextField label="Name" hint="As on your SIN record" value="" onChange={noop} />,
    );
    expect(html).toMatch(/<label[^>]*class="[^"]*text-sm font-medium[^"]*"[^>]*>Name<\/label>/);
    expect(html).toContain("As on your SIN record");
  });

  it("Field without htmlFor still renders a plain label (backwards compatible)", () => {
    const html = renderToStaticMarkup(
      <Field label="Custom">
        <span>child</span>
      </Field>,
    );
    expect(labelFors(html)).toHaveLength(0);
    expect(html).toContain(">Custom</label>");
  });
});
