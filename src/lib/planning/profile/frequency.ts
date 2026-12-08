/**
 * The one frequency model (issue #130). Income, contributions, payments and
 * expenses all use `Frequency` and `annualize()`. Amounts are stored as
 * entered; only this function turns them into annual figures, and it refuses
 * one-time and irregular amounts rather than guessing a rate for them.
 */

import type { EnteredAmount, Fact, Frequency } from "./types";

/** Exact occurrences per year for each recurring frequency. */
export const PERIODS_PER_YEAR = {
  weekly: 52,
  biweekly: 26,
  semimonthly: 24,
  monthly: 12,
  quarterly: 4,
  semiannual: 2,
  annual: 1,
} as const satisfies Partial<Record<Frequency, number>>;

export type RecurringFrequency = keyof typeof PERIODS_PER_YEAR;

export const FREQUENCIES: readonly Frequency[] = [
  "weekly",
  "biweekly",
  "semimonthly",
  "monthly",
  "quarterly",
  "semiannual",
  "annual",
  "one_time",
  "irregular",
];

export type AnnualizeResult =
  { ok: true; annual: number } | { ok: false; reason: "ONE_TIME" | "IRREGULAR" | "INVALID_AMOUNT" };

/**
 * Annualize one amount. Refuses `one_time` and `irregular` frequencies and
 * any non-finite amount; never returns a substitute value.
 */
export function annualize(amount: number, frequency: Frequency): AnnualizeResult {
  if (frequency === "one_time") return { ok: false, reason: "ONE_TIME" };
  if (frequency === "irregular") return { ok: false, reason: "IRREGULAR" };
  if (typeof amount !== "number" || !Number.isFinite(amount)) {
    return { ok: false, reason: "INVALID_AMOUNT" };
  }
  return { ok: true, annual: amount * PERIODS_PER_YEAR[frequency] };
}

/** Outcome of annualizing an entered amount that may be unknown. */
export type AnnualizedFact =
  | { ok: true; annual: number }
  | { ok: false; reason: "UNKNOWN" | "ONE_TIME" | "IRREGULAR" | "INVALID_AMOUNT" };

export function annualizeEntered(e: EnteredAmount): AnnualizedFact {
  if (e.amount.status === "unknown") return { ok: false, reason: "UNKNOWN" };
  return annualize(e.amount.value, e.frequency);
}

/* ------------------------------------------------------------------ */
/* Fact helpers                                                        */
/* ------------------------------------------------------------------ */

export const unknown = <T>(): Fact<T> => ({ status: "unknown" });
export const known = <T>(value: T): Fact<T> => ({ status: "known", value });
export const estimated = <T>(value: T): Fact<T> => ({ status: "estimated", value });

/** The value of a fact, or null when it is unknown. */
export function factValue<T>(f: Fact<T> | null | undefined): T | null {
  if (!f || f.status === "unknown") return null;
  return f.value;
}

/** A legacy value the application cannot vouch for: estimated, or unknown if absent. */
export function legacyFact<T>(v: T | null | undefined): Fact<T> {
  return v == null || (typeof v === "number" && Number.isNaN(v)) ? unknown<T>() : estimated(v);
}

export function annualAmount(v: number | null | undefined): EnteredAmount {
  return { amount: legacyFact(v), frequency: "annual" };
}

export function oneTimeAmount(v: number | null | undefined): EnteredAmount {
  return { amount: legacyFact(v), frequency: "one_time" };
}
