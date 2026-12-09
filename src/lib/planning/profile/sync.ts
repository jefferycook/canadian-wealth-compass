/**
 * Keeping a stored profile and its draft in step (issue #130).
 *
 * A saved draft may carry a `profile`. The engine never reads it: it reads
 * the draft's own fields. So two things can go wrong. A screen that does not
 * know about the profile (the legacy wizard, scenario promotion, a feature
 * not written yet) can change the engine fields and leave the profile
 * describing a plan that no longer exists. Or a profile can be stored beside
 * engine fields it was never reconciled with.
 *
 * There is one writer, `attachProfile`. It stores, with the profile, a
 * fingerprint of the engine fields the profile was saved with. Any later
 * change to those fields changes the fingerprint, and `ensureProfile` then
 * refuses the profile (`OUT_OF_SYNC`). A profile that is not known to
 * describe its plan is never used to describe it.
 *
 * Pure: imports engine types only.
 */

import type { PlanDraft } from "../draft";
import { mappingIsComplete, profileToDraft } from "./toDraft";
import type { HouseholdProfile, MappingIssue } from "./types";

/** Every draft field the engine reads: all of `PlanDraft` but the profile's own two. */
export const ENGINE_DRAFT_FIELDS = [
  "taxYear",
  "planType",
  "endAge",
  "inflation",
  "eqRet",
  "fiRet",
  "survivorPct",
  "strategy",
  "spendNeed",
  "currentSpend",
  "tax",
  "people",
  "accounts",
  "expenses",
  "otherIncome",
  "lumpSums",
  "hardAssets",
  "liabilities",
] as const satisfies readonly (keyof PlanDraft)[];

type UnlistedField = Exclude<
  keyof PlanDraft,
  (typeof ENGINE_DRAFT_FIELDS)[number] | "profile" | "profileFingerprint"
>;
/** Fails to compile when `PlanDraft` gains a field that is not listed above. */
export const ALL_ENGINE_FIELDS_LISTED: [UnlistedField] extends [never] ? true : false = true;

/**
 * A value as JSON with object keys in a fixed order, so two values that would
 * be stored identically compare equal whatever order their keys were written
 * in. A key whose value is `undefined` is the same as an absent key, as in
 * stored JSON.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : v,
  );
}

/** A short deterministic hash of a string. An integrity check, not a security control. */
function hash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
  return hex(h2) + hex(h1);
}

/** The fingerprint of the fields of `draft` that the engine reads. */
export function engineFingerprint(draft: PlanDraft): string {
  const fields = draft as unknown as Record<string, unknown>;
  return hash(canonicalJson(ENGINE_DRAFT_FIELDS.map((f) => [f, fields[f]])));
}

/** True when the draft's engine fields are the ones its profile was saved with. */
export function profileInStep(draft: PlanDraft): boolean {
  return (
    typeof draft.profileFingerprint === "string" &&
    draft.profileFingerprint === engineFingerprint(draft)
  );
}

/**
 * The only supported way to store a profile in a draft.
 *
 * - When the profile maps with no blocking issue, every engine field of the
 *   result is what the profile maps to, so the engine runs the profile's plan.
 * - When blocking issues remain, the engine fields of `base` are left exactly
 *   as they are. An incomplete profile never overwrites a plan's engine
 *   inputs, and no reader gives an outlook for it (see serverView.ts).
 *
 * Either way the profile is stored with the fingerprint of the engine fields
 * saved beside it. Fields of `base` that the engine does not read are kept.
 */
export function attachProfile(
  base: PlanDraft,
  profile: HouseholdProfile,
): { draft: PlanDraft; issues: MappingIssue[]; engineFieldsWritten: boolean } {
  const mapping = profileToDraft(profile);
  const engineFieldsWritten = mappingIsComplete(mapping);
  const draft: PlanDraft = engineFieldsWritten
    ? { ...base, ...mapping.draft, profile }
    : { ...base, profile };
  draft.profileFingerprint = engineFingerprint(draft);
  return { draft, issues: mapping.issues, engineFieldsWritten };
}
