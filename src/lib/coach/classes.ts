import { groupClass, timetable } from "@/content/classes";
import { getService } from "@/content/services";
import type { ClassSession } from "@/content/types";
import { classesOnDate } from "../class-dates";
import { poundsToPence } from "./money";
import { addDays, addMonths, formatClock, formatDate, isDateKey, londonToUtc, type DateKey } from "./time";

/**
 * Group class dates for the portal, from the one timetable in
 * src/content/classes.ts (the same one the public site and /book use),
 * including any dated calendar that replaces the weekly classes for a period.
 */

/** The classes on a date: an occurrence's `slot` carries that date's own day and start. */
function classesOn(date: DateKey): ClassSession[] {
  return classesOnDate(date, timetable.sessions, timetable.changes);
}

export interface ClassOccurrence {
  date: DateKey;
  slot: ClassSession;
  /** UTC ISO instant of the start, from UK local time. */
  startsAt: string;
}

export function classSlots(): readonly ClassSession[] {
  return timetable.sessions;
}

export function findSlot(id: string): ClassSession | undefined {
  return timetable.sessions.find((s) => s.id === id);
}

/** How far back and ahead the portal accepts class dates. */
export const CLASS_DATE_LIMITS = { pastMonths: 24, futureMonths: 12 } as const;

/**
 * Server check: does this class really run on this date (per the weekly
 * timetable or the dated calendar for the period) within the portal's window?
 * Used before anything is written.
 */
export function isTimetableClass(date: string, slotId: string, today: DateKey): boolean {
  if (!isDateKey(date)) return false;
  if (date < addMonths(today, -CLASS_DATE_LIMITS.pastMonths) || date > addMonths(today, CLASS_DATE_LIMITS.futureMonths)) return false;
  return classesOn(date).some((c) => c.id === slotId);
}

/** A class on a date, with that date's own day and start when the calendar moves it. */
export function occurrence(date: DateKey, slot: ClassSession): ClassOccurrence {
  const dated = classesOn(date).find((c) => c.id === slot.id) ?? slot;
  return { date, slot: dated, startsAt: londonToUtc(date, dated.start) };
}

/** Every class from `from` to `to` inclusive, in time order. */
export function classOccurrences(from: DateKey, to: DateKey): ClassOccurrence[] {
  const list: ClassOccurrence[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    for (const slot of classesOn(date)) list.push({ date, slot, startsAt: londonToUtc(date, slot.start) });
  }
  return list;
}

/** "Saturday 10:15 am" */
export function slotLabel(slot: ClassSession): string {
  return `${slot.day} ${formatClock(slot.start)}`;
}

export function classDurationMinutes(slot: ClassSession): number {
  return slot.durationMinutes ?? 60;
}

export const CLASS_NAME = groupClass.name;

/**
 * Places on a class: its own capacity when the coach has set one, else the
 * usual capacity from content/classes.ts (the same number the public booking
 * page shows). The database only blocks a booking beyond a capacity that has
 * been set on the class itself.
 */
export function classCapacity(row: { capacity: number | null } | undefined | null): number {
  return row?.capacity ?? groupClass.capacity;
}

/** Default prices for the portal's forms, from the published prices (the coach can change them). */
export function defaultPrices(): { classPence: number; ptPence: number; onlinePence: number; packagePence: number; packageSessions: number } {
  const price = (id: Parameters<typeof getService>[0], i = 0) => getService(id).prices[i]?.amountGbp ?? 0;
  return {
    classPence: poundsToPence(price("group-classes")),
    ptPence: poundsToPence(price("one-to-one")),
    onlinePence: poundsToPence(price("online-coaching")),
    // "Four sessions: £130 per month" (the published one-to-one offer).
    packagePence: poundsToPence(price("one-to-one", 1)),
    packageSessions: 4,
  };
}

/** Description used on a class place's charge. */
export function classChargeDescription(date: DateKey, slot: ClassSession): string {
  return `${slot.name ?? CLASS_NAME}, ${formatDate(date)}, ${formatClock(slot.start)}`;
}
