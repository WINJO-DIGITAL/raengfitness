import { timetable } from "@/content/classes";
import type { ScheduleChange } from "@/content/types";
import type { DateKey } from "./availability/dates";
import type { ClassSlot } from "./availability/timetable";
import { classWithIdOn, findClassOn } from "./class-dates";
import type { Env } from "./env";
import { isPublishable } from "./publish";
import { classLabel, sortSessions } from "./schedule";

export interface PublishedClass extends ClassSlot {
  /** The timetable id, e.g. "sat-morning" (links a request to its class in the coach portal). */
  id: string;
  /** e.g. "Monday 6:30 pm": the value a booking request carries. */
  label: string;
  durationMinutes?: number;
  /** The class's own name and line from the timetable, e.g. "Single KB". */
  name?: string;
  tagline?: string;
  description?: string;
}

/** Confirmed weekly classes. Empty until the timetable is publishable. */
export function publishedClasses(env: Env = process.env): PublishedClass[] {
  if (!isPublishable(timetable.status, env)) return [];
  return sortSessions(timetable.sessions).map((s) => ({
    id: s.id,
    label: classLabel(s),
    day: s.day,
    start: s.start,
    durationMinutes: s.durationMinutes,
    ...(s.name ? { name: s.name } : {}),
    ...(s.tagline ? { tagline: s.tagline } : {}),
    ...(s.description ? { description: s.description } : {}),
  }));
}

/** Dated calendars that replace the weekly classes for a period (e.g. December 2026). Empty until the timetable is publishable. */
export function publishedClassChanges(env: Env = process.env): ScheduleChange[] {
  return isPublishable(timetable.status, env) ? (timetable.changes ?? []) : [];
}

/** The published class a booking label such as "Tuesday 7:00 pm" names on `date` (its start is that date's own), or undefined if none runs then. */
export function publishedClassOn(date: DateKey, label: string, env: Env = process.env): PublishedClass | undefined {
  return findClassOn(date, label, publishedClasses(env), publishedClassChanges(env));
}

/** The published class with this id as it runs on `date`, or undefined if it doesn't run then. */
export function publishedClassWithIdOn(date: DateKey, id: string, env: Env = process.env): PublishedClass | undefined {
  return classWithIdOn(date, id, publishedClasses(env), publishedClassChanges(env));
}

/** Confirmed weekly class times as choices, e.g. "Monday 6:30 pm". */
export function publishedSessionLabels(env: Env = process.env): string[] {
  return publishedClasses(env).map((c) => c.label);
}
