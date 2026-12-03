import { timetable } from "@/content/classes";
import { Provisional } from "@/components/ui/Provisional";
import { formatLongDate } from "@/lib/availability/dates";
import { formatTime } from "@/lib/schedule";
import { cn } from "@/lib/cn";

/**
 * Dated calendars that replace the weekly timetable for a period (December
 * 2026 at the moment): every class date with its own time, and any note such
 * as a class that has moved. Renders nothing when there are none.
 */
export function TimetableChanges({ tone = "paper" }: { tone?: "paper" | "ink" }) {
  const changes = timetable.changes ?? [];
  if (changes.length === 0) return null;
  const line = tone === "ink" ? "border-line-inverse" : "border-ink";
  const muted = tone === "ink" ? "text-muted-inverse" : "text-muted";

  return (
    <Provisional status={timetable.status} fallback={null}>
      {changes.map((change) => {
        const headingId = `timetable-${change.id}-heading`;
        return (
          <section key={change.id} aria-labelledby={headingId} className="mt-14 max-w-2xl">
            <h3 id={headingId} className="font-display text-h3">
              {change.label} class calendar
            </h3>
            {change.note ? <p className={cn("mt-2", muted)}>{change.note}</p> : null}
            <ul className="mt-5 grid grid-cols-1">
              {change.classes.map((c) => {
                const session = timetable.sessions.find((s) => s.id === c.slotId);
                return (
                  <li key={`${c.date}-${c.slotId}`} className={cn("flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t py-3", line)}>
                    <span className="font-semibold">
                      {formatLongDate(c.date)}
                      {session?.name ? <span className={cn("font-normal", muted)}> · {session.name}</span> : null}
                    </span>
                    <span className="tabular-nums">
                      <time dateTime={`${c.date}T${c.start}`}>{formatTime(c.start)}</time>
                      {c.note ? <span className={cn("ml-3 text-sm", muted)}>{c.note}</span> : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </Provisional>
  );
}
