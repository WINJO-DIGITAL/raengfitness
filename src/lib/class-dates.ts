import type { ScheduleChange, Weekday } from "@/content/types";
import { weekdayIndex, type DateKey } from "./availability/dates";
import { classLabel } from "./schedule";

/**
 * Which classes run on a date. Pure and browser-safe, so the booking pages,
 * the server checks and the coach portal all read the timetable the same way.
 *
 * Normally that is the weekly timetable. Inside a ScheduleChange period only
 * the dated classes listed there run (a moved class appears on its new date
 * and time, not the old one), each keeping its weekly class's id.
 */

const WEEKDAYS: Weekday[] = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Anything with a weekday and a start: a timetable class, a published class or a status row. */
type WeeklyClass = { day: string; start: string; id?: string };

export function classesOnDate<S extends WeeklyClass>(date: DateKey, sessions: readonly S[], changes: readonly ScheduleChange[] = []): S[] {
  const day = WEEKDAYS[weekdayIndex(date)];
  if (!day) return [];
  const change = changes.find((c) => date >= c.from && date <= c.to);
  const list = change
    ? change.classes.flatMap((c) => {
        const base = c.date === date ? sessions.find((s) => s.id === c.slotId) : undefined;
        // The spread keeps every other field of the weekly class; only the day and start are the date's own.
        return base ? [{ ...base, day, start: c.start } as S] : [];
      })
    : sessions.filter((s) => s.day === day);
  return list.sort((a, b) => a.start.localeCompare(b.start));
}

/** The class on `date` named by a booking label such as "Tuesday 7:00 pm", with that label attached. */
export function findClassOn<S extends WeeklyClass>(
  date: DateKey,
  label: string,
  sessions: readonly S[],
  changes: readonly ScheduleChange[] = [],
): (S & { label: string }) | undefined {
  const found = classesOnDate(date, sessions, changes).find((c) => classLabel(c) === label);
  return found ? { ...found, label } : undefined;
}

/** The class with this timetable id as it runs on `date` (its own start if the calendar moves it), or undefined. */
export function classWithIdOn<S extends WeeklyClass & { id: string }>(
  date: DateKey,
  id: string,
  sessions: readonly S[],
  changes: readonly ScheduleChange[] = [],
): S | undefined {
  return classesOnDate(date, sessions, changes).find((c) => c.id === id);
}
