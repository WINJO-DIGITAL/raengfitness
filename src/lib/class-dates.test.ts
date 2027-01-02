import { describe, expect, it } from "vitest";
import { timetable } from "@/content/classes";
import { classAvailability, isClassDate } from "./availability/timetable";
import { classesOnDate, classWithIdOn, findClassOn } from "./class-dates";
import { classOccurrences, findSlot, isTimetableClass, occurrence } from "./coach/classes";

const weekly = timetable.sessions;
const changes = timetable.changes ?? [];
const times = (date: string) => classesOnDate(date, weekly, changes).map((c) => `${c.id} ${c.start}`);

describe("December 2026 class calendar (Alex's calendar, 2026-12-03)", () => {
  it("runs the listed classes on their listed times", () => {
    expect(times("2026-12-02")).toEqual(["wed-evening 18:30"]);
    expect(times("2026-12-05")).toEqual(["sat-morning 08:30"]); // Saturday is 8:30 in December
    expect(times("2026-12-26")).toEqual(["sat-morning 08:30"]);
    expect(times("2026-12-07")).toEqual(["mon-evening 18:30"]);
    expect(times("2026-12-30")).toEqual(["wed-evening 18:30"]);
  });

  it("moves Sat 12th to Tue 8th at 7pm and Sat 19th to Sun 20th at 10am", () => {
    expect(times("2026-12-12")).toEqual([]);
    expect(times("2026-12-19")).toEqual([]);
    expect(times("2026-12-08")).toEqual(["sat-morning 19:00"]);
    expect(times("2026-12-20")).toEqual(["sat-morning 10:00"]);
    expect(classesOnDate("2026-12-08", weekly, changes)[0].day).toBe("Tuesday");
    expect(classesOnDate("2026-12-20", weekly, changes)[0].day).toBe("Sunday");
  });

  it("has exactly the thirteen classes on the calendar, and none on other days", () => {
    const all: string[] = [];
    for (let d = 1; d <= 31; d++) {
      const date = `2026-12-${String(d).padStart(2, "0")}`;
      for (const c of classesOnDate(date, weekly, changes)) all.push(`${date} ${c.start}`);
    }
    expect(all).toEqual([
      "2026-12-02 18:30",
      "2026-12-05 08:30",
      "2026-12-07 18:30",
      "2026-12-08 19:00",
      "2026-12-09 18:30",
      "2026-12-14 18:30",
      "2026-12-16 18:30",
      "2026-12-20 10:00",
      "2026-12-21 18:30",
      "2026-12-23 18:30",
      "2026-12-26 08:30",
      "2026-12-28 18:30",
      "2026-12-30 18:30",
    ]);
  });

  it("leaves the weekly timetable alone outside December", () => {
    expect(times("2026-11-30")).toEqual(["mon-evening 18:30"]);
    expect(times("2026-11-28")).toEqual(["sat-morning 08:30"]);
    expect(times("2027-01-02")).toEqual(["sat-morning 08:30"]);
  });

  it("offers the moved classes for booking and refuses the cancelled dates", () => {
    const today = "2026-12-03";
    const window = classAvailability(weekly, today, new Set(), new Set(), changes);
    const slots = Object.fromEntries(window.days.map((d) => [d.date, d.slots.map((s) => s.time)]));
    expect(slots["2026-12-08"]).toEqual(["19:00"]);
    expect(slots["2026-12-12"]).toBeUndefined();
    expect(slots["2026-12-19"]).toBeUndefined();
    expect(slots["2026-12-20"]).toEqual(["10:00"]);

    const moved = findClassOn("2026-12-08", "Tuesday 7:00 pm", weekly, changes);
    expect(moved?.id).toBe("sat-morning");
    expect(isClassDate("2026-12-08", moved!, today, changes)).toBe(true);
    expect(findClassOn("2026-12-12", "Saturday 8:30 am", weekly, changes)).toBeUndefined();
    expect(findClassOn("2026-12-05", "Saturday 9:00 am", weekly, changes)).toBeUndefined(); // 8:30 in December
    expect(findClassOn("2026-12-05", "Saturday 8:30 am", weekly, changes)?.start).toBe("08:30");
  });

  it("finds a moved class by id on its own date only", () => {
    expect(classWithIdOn("2026-12-08", "sat-morning", weekly, changes)?.start).toBe("19:00");
    expect(classWithIdOn("2026-12-12", "sat-morning", weekly, changes)).toBeUndefined();
  });

  it("drives the coach portal from the same calendar", () => {
    const today = "2026-12-03";
    expect(isTimetableClass("2026-12-08", "sat-morning", today)).toBe(true);
    expect(isTimetableClass("2026-12-12", "sat-morning", today)).toBe(false);
    expect(isTimetableClass("2026-12-05", "mon-evening", today)).toBe(false);
    const list = classOccurrences("2026-12-01", "2026-12-31");
    expect(list).toHaveLength(13);
    expect(list.find((o) => o.date === "2026-12-05")?.startsAt).toBe("2026-12-05T08:30:00.000Z"); // GMT in December
    const moved = occurrence("2026-12-20", findSlot("sat-morning")!);
    expect(moved.startsAt).toBe("2026-12-20T10:00:00.000Z");
    expect(moved.slot.day).toBe("Sunday");
  });
});
