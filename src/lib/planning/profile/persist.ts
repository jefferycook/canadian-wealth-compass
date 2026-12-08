/**
 * Persistence of the profile inside a saved plan's `draft` JSON (issue #130).
 *
 * The profile is an optional, versioned `profile` object in the existing
 * `draft` column. No database migration. `normalizeDraft` never reads it, so
 * engine inputs are byte-identical with and without it.
 *
 * An unrecognized `schemaVersion` is REFUSED, never reinterpreted. A later
 * version adds one entry to `PROFILE_MIGRATIONS` that migrates its
 * predecessor forward; versions are applied in order up to the current one.
 */

import { PROFILE_SCHEMA_VERSION, type HouseholdProfile } from "./types";

/**
 * Forward migrations keyed by the version they migrate FROM. Version 1 is the
 * first version, so there are none yet. Example for a future version 2:
 * `{ 1: (v1) => ({ ...v1, schemaVersion: 2, newField: ... }) }`.
 */
export const PROFILE_MIGRATIONS: Readonly<
  Record<number, (raw: Record<string, unknown>) => Record<string, unknown>>
> = {};

export type ParseProfileResult =
  | { ok: true; profile: HouseholdProfile }
  | { ok: false; reason: "NOT_AN_OBJECT" | "UNRECOGNIZED_SCHEMA_VERSION" | "MALFORMED" };

type Loose = { [key: string]: unknown } & {
  schemaVersion?: unknown;
  people?: unknown;
  primaryPersonId?: unknown;
  answer?: unknown;
  items?: unknown;
  answerByPerson?: unknown;
  planning?: unknown;
  spending?: unknown;
  priorities?: unknown;
};

const isObj = (v: unknown): v is Loose => typeof v === "object" && v !== null && !Array.isArray(v);

const ANSWERED_LISTS = [
  "accounts",
  "debts",
  "realProperty",
  "plannedExpenses",
  "otherIncome",
  "windfalls",
] as const;
const ANSWERS = new Set(["has_some", "has_none", "not_answered"]);

/** Parse a stored profile. Structural checks only; mapping reports the rest. */
export function parseProfile(raw: unknown): ParseProfileResult {
  if (!isObj(raw)) return { ok: false, reason: "NOT_AN_OBJECT" };
  let cur: Loose = raw;
  const v0 = cur.schemaVersion;
  if (typeof v0 !== "number" || !Number.isInteger(v0) || v0 < 1 || v0 > PROFILE_SCHEMA_VERSION) {
    return { ok: false, reason: "UNRECOGNIZED_SCHEMA_VERSION" };
  }
  let version: number = v0;
  while (version < PROFILE_SCHEMA_VERSION) {
    const step = PROFILE_MIGRATIONS[version];
    if (!step) return { ok: false, reason: "UNRECOGNIZED_SCHEMA_VERSION" };
    cur = step(cur) as Loose;
    if (typeof cur.schemaVersion !== "number" || cur.schemaVersion <= version) {
      return { ok: false, reason: "UNRECOGNIZED_SCHEMA_VERSION" };
    }
    version = cur.schemaVersion;
  }
  if (!Array.isArray(cur.people) || typeof cur.primaryPersonId !== "string") {
    return { ok: false, reason: "MALFORMED" };
  }
  for (const k of ANSWERED_LISTS) {
    const l: unknown = cur[k];
    if (!isObj(l) || !ANSWERS.has(l.answer as string) || !Array.isArray(l.items)) {
      return { ok: false, reason: "MALFORMED" };
    }
  }
  for (const k of ["employment", "pensions"] as const) {
    const l: unknown = cur[k];
    if (!isObj(l) || !isObj(l.answerByPerson) || !Array.isArray(l.items)) {
      return { ok: false, reason: "MALFORMED" };
    }
    for (const a of Object.values(l.answerByPerson)) {
      if (!ANSWERS.has(a as string)) return { ok: false, reason: "MALFORMED" };
    }
  }
  if (!isObj(cur.planning) || !isObj(cur.spending) || !Array.isArray(cur.priorities)) {
    return { ok: false, reason: "MALFORMED" };
  }
  return { ok: true, profile: cur as unknown as HouseholdProfile };
}

/** Serialize a profile for storage inside `draft.profile`. */
export function serializeProfile(profile: HouseholdProfile): HouseholdProfile {
  return JSON.parse(JSON.stringify(profile)) as HouseholdProfile;
}
