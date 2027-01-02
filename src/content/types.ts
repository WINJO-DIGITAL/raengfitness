/**
 * Every piece of business information that could mislead a customer if wrong
 * carries a status. Provisional content is hidden on production builds and
 * only shown (with a visible marker) when CONTENT_PREVIEW=true.
 * See CONTENT.md for the approval workflow.
 */
export type ContentStatus = "confirmed" | "provisional";

export type Weekday =
  | "Monday"
  | "Tuesday"
  | "Wednesday"
  | "Thursday"
  | "Friday"
  | "Saturday"
  | "Sunday";

/** 24-hour clock, e.g. "18:30". */
export type TimeOfDay = `${number}:${number}`;

export interface ClassSession {
  id: string;
  day: Weekday;
  start: TimeOfDay;
  /** Leave undefined until the client confirms class length. */
  durationMinutes?: number;
  /** The class's own name. None at the moment (owner, 2027-01-02): the general group class name is used instead. */
  name?: string;
  /** A short line about the class, e.g. "Full-body strength & conditioning.". */
  tagline?: string;
  description?: string;
}

/** One class on one date. `slotId` is the weekly class it belongs to (its id in `Timetable.sessions`). */
export interface ClassDate {
  /** "YYYY-MM-DD". */
  date: string;
  slotId: string;
  /** The start on that date, which may differ from the weekly class's usual time. */
  start: TimeOfDay;
  /** Shown beside the date, e.g. "Moved from Saturday 12 December". */
  note?: string;
}

/**
 * A dated calendar that replaces the weekly timetable between `from` and `to`
 * (inclusive): only the listed classes run, so a moved class is simply listed
 * on its new date and time and omitted from the old one.
 */
export interface ScheduleChange {
  id: string;
  /** e.g. "December 2026". */
  label: string;
  from: string;
  to: string;
  /** One line shown above the dates, e.g. what differs from the usual timetable. */
  note?: string;
  classes: ClassDate[];
}

export interface Timetable {
  status: ContentStatus;
  sessions: ClassSession[];
  /** Dated calendars that override the weekly sessions for a period (e.g. a month with moved classes). */
  changes?: ScheduleChange[];
}

export interface Price {
  status: ContentStatus;
  /** Whole pounds sterling. */
  amountGbp: number;
  /** Shown before the amount, e.g. "From". */
  prefix?: string;
  /** Shown after the amount, e.g. "per session". */
  unit: string;
  label: string;
  /** Sessions the price covers, where it's a bundle (shown as dots and a per-session figure). */
  sessions?: number;
  /** A line under the price saying what it covers. */
  description?: string;
}

export interface Service {
  id: "group-classes" | "one-to-one" | "online-coaching";
  name: string;
  shortName: string;
  href: string;
  summary: string;
  /** Verified description points only. */
  points: string[];
  prices: Price[];
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
  /** Answers that depend on provisional data inherit that status. */
  status: ContentStatus;
}

export interface Photo {
  src: string;
  width: number;
  height: number;
  alt: string;
  /** CSS object-position for cropped frames, e.g. "50% 20%". Defaults to centre. */
  position?: string;
}

/** One chapter of Alex's story, e.g. "Where it started". */
export interface JourneyChapter {
  label: string;
  title: string;
  body: string;
}

/** A real number worth showing, e.g. Instagram followers. Never estimated. */
export interface Highlight {
  value: string;
  label: string;
}

export interface Journey {
  /** "provisional" until Alex approves the words and photos; hidden on production until then. */
  status: ContentStatus;
  title: string;
  intro: string;
  chapters: JourneyChapter[];
  /** Genuine photos of Alex, same framing if possible. Null leaves an empty slot in previews only. */
  before: Photo | null;
  after: Photo | null;
  /** e.g. "2019 → 2025". */
  beforeLabel: string;
  afterLabel: string;
  caption: string;
  highlights: Highlight[];
}
