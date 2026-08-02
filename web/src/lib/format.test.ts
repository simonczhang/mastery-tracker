import { describe, expect, it } from "vitest";
import type { Project } from "../api";
import {
  formatClock,
  formatDate,
  formatDateTime,
  formatDuration,
  formatHours,
  formatPercent,
  isoToLocalInput,
  liveSeconds,
  localInputToIso,
  parseApiDate,
  relativeDay,
  runningSeconds,
  secondsToHours,
  splitClock,
} from "./format";

// Tests run pinned to America/Chicago (see vitest.config.ts), i.e. UTC-5/-6.

describe("parseApiDate", () => {
  it("reads a date-only value as local midnight", () => {
    const d = parseApiDate("2042-06-09");
    expect(d.getFullYear()).toBe(2042);
    expect(d.getMonth()).toBe(5); // June
    expect(d.getDate()).toBe(9);
    expect(d.getHours()).toBe(0);
  });

  it("leaves a timestamp as the instant it names", () => {
    // 13:00 UTC is 08:00 in Chicago (CDT).
    const d = parseApiDate("2026-07-31T13:00:00Z");
    expect(d.getHours()).toBe(8);
  });

  it("does not shift a date-only value across the year boundary", () => {
    const d = parseApiDate("2027-01-01");
    expect(d.getFullYear()).toBe(2027);
    expect(d.getMonth()).toBe(0);
    expect(d.getDate()).toBe(1);
  });
});

describe("formatDate", () => {
  it("renders the calendar date it was given", () => {
    // REGRESSION: `new Date("2042-06-09")` is UTC midnight, which formats as
    // Jun 8 anywhere west of UTC. The API's projected completion date was
    // consistently displayed a day early.
    expect(formatDate("2042-06-09")).toBe("Jun 9, 2042");
  });

  it("handles the first of a month", () => {
    expect(formatDate("2026-08-01")).toBe("Aug 1, 2026");
  });

  it("still formats full timestamps", () => {
    expect(formatDate("2026-07-31T13:00:00Z")).toBe("Jul 31, 2026");
  });
});

describe("formatDateTime", () => {
  it("renders a timestamp in local time", () => {
    expect(formatDateTime("2026-08-02T00:37:00Z")).toBe("Aug 1, 2026, 7:37 PM");
  });
});

describe("formatDuration", () => {
  it("shows minutes under an hour", () => {
    expect(formatDuration(600)).toBe("10m");
  });

  it("drops the minutes when they are zero", () => {
    expect(formatDuration(7200)).toBe("2h");
  });

  it("shows hours and minutes together", () => {
    expect(formatDuration(60000)).toBe("16h 40m");
  });

  it("keeps the mastery-grid legend honest", () => {
    // REGRESSION: the legend rounded hours per cell, so a 100 h goal read
    // "600 cells x 0.2 h" = 120 h. These are the goals the app offers, and each
    // divides evenly into 600 cells once minutes are allowed.
    expect(formatDuration((100 / 600) * 3600)).toBe("10m");
    expect(formatDuration((1000 / 600) * 3600)).toBe("1h 40m");
    expect(formatDuration((10000 / 600) * 3600)).toBe("16h 40m");
  });
});

describe("splitClock / formatClock", () => {
  it("splits hours, minutes and seconds", () => {
    expect(splitClock(3661)).toEqual({ hm: "1:01", sec: "01" });
  });

  it("does not roll hours over at 24", () => {
    // The headline readout is a running total, not a time of day.
    expect(splitClock(360000).hm).toBe("100:00");
  });

  it("groups thousands in the hours", () => {
    expect(splitClock(3600 * 1234).hm).toBe("1,234:00");
  });

  it("clamps negatives to zero", () => {
    expect(formatClock(-5)).toBe("0:00:00");
  });

  it("formats a whole clock", () => {
    expect(formatClock(7325)).toBe("2:02:05");
  });
});

describe("formatHours", () => {
  it("defaults to one decimal", () => {
    expect(formatHours(12.34)).toBe("12.3");
  });

  it("honours an explicit precision", () => {
    expect(formatHours(10, 0)).toBe("10");
  });
});

describe("secondsToHours", () => {
  it("converts", () => {
    expect(secondsToHours(5400)).toBe(1.5);
  });
});

describe("formatPercent", () => {
  it("shows zero plainly", () => {
    expect(formatPercent(0)).toBe("0%");
  });

  it("keeps two decimals below one percent so progress is visible", () => {
    expect(formatPercent(0.0153)).toBe("0.02%");
  });

  it("keeps one decimal below ten percent", () => {
    expect(formatPercent(7.14)).toBe("7.1%");
  });

  it("rounds to whole numbers above ten percent", () => {
    expect(formatPercent(14.4)).toBe("14%");
  });
});

describe("relativeDay", () => {
  const daysAgo = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return d.toISOString();
  };

  it("names today", () => {
    expect(relativeDay(new Date().toISOString())).toBe("today");
  });

  it("names yesterday", () => {
    expect(relativeDay(daysAgo(1))).toBe("yesterday");
  });

  it("counts recent days", () => {
    expect(relativeDay(daysAgo(4))).toBe("4 days ago");
  });

  it("switches to months", () => {
    expect(relativeDay(daysAgo(60))).toBe("2 months ago");
  });

  it("switches to years", () => {
    expect(relativeDay(daysAgo(400))).toBe("1 year ago");
  });
});

describe("datetime-local round trip", () => {
  it("survives a round trip through the input format", () => {
    const iso = localInputToIso("2026-07-31T08:00");
    expect(isoToLocalInput(iso)).toBe("2026-07-31T08:00");
  });

  it("converts local input to the correct UTC instant", () => {
    // 08:00 Chicago in July (CDT, UTC-5) is 13:00 UTC.
    expect(localInputToIso("2026-07-31T08:00")).toBe("2026-07-31T13:00:00.000Z");
  });

  it("pads single-digit months and days", () => {
    expect(isoToLocalInput("2026-01-05T09:05:00-06:00")).toBe("2026-01-05T09:05");
  });
});

describe("live timer totals", () => {
  const project = (overrides: Partial<Project> = {}): Project =>
    ({
      id: "p1",
      name: "Guitar",
      description: null,
      goal_hours: 10000,
      color: "#c9a227",
      archived: false,
      created_at: "2026-01-01T00:00:00Z",
      completed_seconds: 3600,
      session_count: 1,
      running_session: null,
      current_streak: 0,
      last_worked_on: null,
      pending_milestone: null,
      ...overrides,
    }) as Project;

  it("is just the banked time when idle", () => {
    expect(runningSeconds(project())).toBe(0);
    expect(liveSeconds(project())).toBe(3600);
  });

  it("adds the running session's elapsed time", () => {
    const startedAt = new Date(Date.now() - 120_000).toISOString();
    const p = project({ running_session: { id: "s1", started_at: startedAt, note: null, last_seen_at: null } });
    expect(runningSeconds(p)).toBeGreaterThanOrEqual(119);
    expect(runningSeconds(p)).toBeLessThanOrEqual(121);
    expect(liveSeconds(p)).toBeGreaterThanOrEqual(3719);
  });

  it("never counts a future start as negative time", () => {
    const startedAt = new Date(Date.now() + 60_000).toISOString();
    const p = project({ running_session: { id: "s1", started_at: startedAt, note: null, last_seen_at: null } });
    expect(runningSeconds(p)).toBe(0);
  });
});
