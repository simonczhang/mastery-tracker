import { serverNow, type Project } from "../api";

/** Live total: finished sessions plus whatever the running timer has accrued. */
export function liveSeconds(project: Project): number {
  return project.completed_seconds + runningSeconds(project);
}

/** Elapsed time on the currently running timer, or 0 if it isn't running. */
export function runningSeconds(project: Project): number {
  if (!project.running_session) return 0;
  const started = new Date(project.running_session.started_at).getTime();
  return Math.max(0, Math.floor((serverNow().getTime() - started) / 1000));
}

export function formatClock(totalSeconds: number): string {
  const { hm, sec } = splitClock(totalSeconds);
  return `${hm}:${sec}`;
}

/** Hours:minutes split from seconds, so the readout can de-emphasise seconds. */
export function splitClock(totalSeconds: number): { hm: string; sec: string } {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return {
    hm: `${h.toLocaleString()}:${String(m).padStart(2, "0")}`,
    sec: String(s % 60).padStart(2, "0"),
  };
}

export function formatHours(hours: number, digits = 1): string {
  return hours.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function secondsToHours(seconds: number): number {
  return seconds / 3600;
}

export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Parses an API value into a Date the user's calendar agrees with.
 *
 * `new Date("2042-06-09")` is defined to mean UTC midnight, so anywhere west of
 * UTC it formats as the 8th — a whole day early. A calendar date carries no time
 * zone, so pin it to local midnight instead. Timestamps are left alone: those
 * really are instants and their offset is meaningful.
 */
export function parseApiDate(value: string): Date {
  return new Date(DATE_ONLY.test(value) ? `${value}T00:00:00` : value);
}

export function formatDate(iso: string): string {
  return parseApiDate(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function relativeDay(iso: string): string {
  const days = calendarDaysAgo(new Date(iso));
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  if (days < 365) {
    const months = Math.floor(days / 30);
    return months === 1 ? "1 month ago" : `${months} months ago`;
  }
  const years = Math.floor(days / 365);
  return years === 1 ? "1 year ago" : `${years} years ago`;
}

/** Whole calendar days between a date and today, in the device's local zone. */
function calendarDaysAgo(then: Date): number {
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((midnight(new Date()) - midnight(then)) / 86_400_000);
}

/** One percent format for the whole app, so the dial and the rail never disagree. */
export function formatPercent(percent: number): string {
  if (percent <= 0) return "0%";
  if (percent < 1) return `${percent.toFixed(2)}%`;
  if (percent < 10) return `${percent.toFixed(1)}%`;
  return `${Math.round(percent)}%`;
}

/** Converts a datetime-local input value to a UTC ISO string. */
export function localInputToIso(value: string): string {
  return new Date(value).toISOString();
}

/** Converts an ISO string to a value a datetime-local input accepts. */
export function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}
