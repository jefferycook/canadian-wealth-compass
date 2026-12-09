/**
 * The ONE place person IDs are mapped to the engine's "A" and "B" slots.
 *
 * Rule: slot A is `profile.primaryPersonId`. Slot B is the one other adult
 * when the household has exactly two. The order of `profile.people` and every
 * name are ignored, so reordering or renaming changes nothing, and adding a
 * spouse leaves slot A where it was.
 *
 * More than two adults is a `MappingIssue`; no adult is merged into another
 * and none beyond the primary is assigned a slot. Two people sharing one id
 * is also a `MappingIssue`, and then no slot is assigned at all: references
 * by that id could mean either person, so nobody is merged or guessed.
 */

import type { PersonKey } from "../types";
import type { HouseholdProfile, MappingIssue, PersonId } from "./types";

export interface SlotAssignment {
  /** Person id → engine slot. */
  slotOf: ReadonlyMap<PersonId, PersonKey>;
  /** Engine slot → person id. */
  personIn: Partial<Record<PersonKey, PersonId>>;
  issues: MappingIssue[];
}

export function engineSlots(
  profile: Pick<HouseholdProfile, "people" | "primaryPersonId">,
): SlotAssignment {
  const issues: MappingIssue[] = [];
  const slotOf = new Map<PersonId, PersonKey>();
  const personIn: Partial<Record<PersonKey, PersonId>> = {};
  const ids = profile.people.map((p) => p.id);

  if (new Set(ids).size !== ids.length) {
    issues.push({
      code: "DUPLICATE_PERSON_ID",
      path: "people",
      blocking: true,
      detail:
        "Two or more people share one id, so a reference could mean either of them. No slot is assigned and no one is merged.",
    });
    return { slotOf, personIn, issues };
  }
  if (!ids.includes(profile.primaryPersonId)) {
    issues.push({
      code: "SLOT_PRIMARY_PERSON_MISSING",
      path: "primaryPersonId",
      blocking: true,
      detail: "The primary person is not one of the household's people; no slot is assigned.",
    });
    return { slotOf, personIn, issues };
  }
  slotOf.set(profile.primaryPersonId, "A");
  personIn.A = profile.primaryPersonId;

  const others = ids.filter((id) => id !== profile.primaryPersonId);
  if (others.length === 1) {
    slotOf.set(others[0]!, "B");
    personIn.B = others[0]!;
  } else if (others.length > 1) {
    issues.push({
      code: "SLOT_MORE_THAN_TWO_ADULTS",
      path: "people",
      blocking: true,
      detail: `The household has ${ids.length} adults; the engine models at most two. No second person is mapped and no one is merged.`,
    });
  }
  return { slotOf, personIn, issues };
}
