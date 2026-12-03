import type { ClassDate, Timetable } from "./types";

/**
 * Group class timetable. Class names, descriptions and times updated
 * 2026-11-05 from Alex's latest timetable (RAENG website changes): Monday
 * 18:30 KB HIIT, Wednesday 18:30 Double KB, Saturday 09:00 KB Mix. Slot ids
 * are kept from the earlier timetable so existing class dates and bookings in
 * the coach portal still line up. The 60-minute length was confirmed for the
 * earlier timetable (2026-10-17); Alex to confirm it still applies. See CORE.md.
 *
 * December 2026 runs to Alex's own class calendar (supplied 2026-12-03), which
 * replaces the weekly timetable for the month: Saturday classes start at 08:30
 * (December only), Sat 12th moves to Tue 8th at 19:00, Sat 19th moves to Sun
 * 20th at 10:00, and the last class is Wed 30th. The moved classes keep the
 * Saturday class's id ("sat-morning").
 */
const mon = "mon-evening";
const wed = "wed-evening";
const sat = "sat-morning";

const december2026: ClassDate[] = [
  { date: "2026-12-02", slotId: wed, start: "18:30" },
  { date: "2026-12-05", slotId: sat, start: "08:30" },
  { date: "2026-12-07", slotId: mon, start: "18:30" },
  { date: "2026-12-08", slotId: sat, start: "19:00", note: "Moved from Saturday 12 December" },
  { date: "2026-12-09", slotId: wed, start: "18:30" },
  { date: "2026-12-14", slotId: mon, start: "18:30" },
  { date: "2026-12-16", slotId: wed, start: "18:30" },
  { date: "2026-12-20", slotId: sat, start: "10:00", note: "Moved from Saturday 19 December" },
  { date: "2026-12-21", slotId: mon, start: "18:30" },
  { date: "2026-12-23", slotId: wed, start: "18:30" },
  { date: "2026-12-26", slotId: sat, start: "08:30" },
  { date: "2026-12-28", slotId: mon, start: "18:30" },
  { date: "2026-12-30", slotId: wed, start: "18:30", note: "Last class of the month" },
];

export const timetable: Timetable = {
  status: "confirmed",
  sessions: [
    {
      id: "mon-evening",
      day: "Monday",
      start: "18:30",
      durationMinutes: 60,
      name: "KB HIIT",
      description: "Kettlebell conditioning and full-body training to build strength and fitness.",
    },
    {
      id: "wed-evening",
      day: "Wednesday",
      start: "18:30",
      durationMinutes: 60,
      name: "Double KB",
      description: "Build strength, coordination and control using two kettlebells.",
    },
    {
      id: "sat-morning",
      day: "Saturday",
      start: "09:00",
      durationMinutes: 60,
      name: "KB Mix",
      description: "A varied session combining strength, conditioning and kettlebell skills.",
    },
  ],
  changes: [{
      id: "december-2026",
      label: "December 2026",
      from: "2026-12-01",
      to: "2026-12-31",
      note: "Saturday classes start at 8:30 am in December only.",
      classes: december2026,
    },],
};

/**
 * How Alex describes group classes in general (his class listing, supplied by
 * the project owner 2026-10-17). Used where a class has no description of its own.
 */
export const groupClass = {
  name: "Kettlebell Training",
  description:
    "A 60-minute kettlebell training session designed to build strength, conditioning and movement quality. Suitable for all experience levels, with exercises scaled to your ability.",
  payment: "Pay by bank transfer or cash.",
  /**
   * Places per class (15, from Alex's website changes; Alex to confirm).
   * Shown to visitors as "N spaces remaining" or "Full", never as booked/capacity. The coach can set a
   * different capacity for a single date in the portal.
   */
  capacity: 15,
} as const;
