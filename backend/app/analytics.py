"""Pure time-math helpers.

Everything is stored in UTC. A "day" for streaks and daily charts means a
calendar day in the *user's* timezone, so these helpers all take a tzinfo.
"""

import uuid
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .models import WorkSession

# Milestones worth celebrating on the road to mastery. Filtered against the
# project's goal so a 500-hour goal doesn't advertise a 10,000-hour marker.
MILESTONE_HOURS = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 7500, 10000]


def user_tz(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")


def session_bounds(s: WorkSession, now: datetime) -> tuple[datetime, datetime]:
    """End of a running session is 'now', so live timers count toward totals."""
    end = s.ended_at or now
    return s.started_at, max(end, s.started_at)


def duration_seconds(s: WorkSession, now: datetime) -> int:
    start, end = session_bounds(s, now)
    return int((end - start).total_seconds())


def total_seconds(sessions: list[WorkSession], now: datetime) -> int:
    return sum(duration_seconds(s, now) for s in sessions)


def split_across_local_days(start: datetime, end: datetime, tz: ZoneInfo) -> dict[date, int]:
    """Attribute a time span to local calendar days, splitting over midnight.

    A session from 23:00 to 01:00 contributes an hour to each of two days
    rather than dumping two hours on whichever day it started.
    """
    out: dict[date, int] = {}
    # All arithmetic is done on UTC instants. Subtracting two aware datetimes
    # that share a tzinfo compares wall clocks and silently drops the offset, so
    # doing this in local time loses (or invents) an hour across a DST change.
    cur = start.astimezone(timezone.utc)
    end_utc = end.astimezone(timezone.utc)
    while cur < end_utc:
        day = cur.astimezone(tz).date()
        next_midnight = datetime.combine(
            day + timedelta(days=1), time.min, tzinfo=tz
        ).astimezone(timezone.utc)
        chunk_end = min(next_midnight, end_utc)
        if chunk_end <= cur:  # guard against pathological DST arithmetic
            chunk_end = end_utc
        out[day] = out.get(day, 0) + int((chunk_end - cur).total_seconds())
        cur = chunk_end
    return out


def daily_seconds(
    sessions: list[WorkSession], tz: ZoneInfo, now: datetime
) -> dict[date, int]:
    totals: dict[date, int] = defaultdict(int)
    for s in sessions:
        start, end = session_bounds(s, now)
        for day, secs in split_across_local_days(start, end, tz).items():
            totals[day] += secs
    return dict(totals)


def daily_seconds_by_project(
    sessions: list[WorkSession], tz: ZoneInfo, now: datetime
) -> dict[date, dict[uuid.UUID, int]]:
    """Per-day totals kept split by project, for the stacked dashboard chart.

    Same day attribution as `daily_seconds` — a session crossing local midnight
    is split — so a stacked column and the day's overall total always agree.
    """
    totals: dict[date, dict[uuid.UUID, int]] = defaultdict(lambda: defaultdict(int))
    for s in sessions:
        start, end = session_bounds(s, now)
        for day, secs in split_across_local_days(start, end, tz).items():
            totals[day][s.project_id] += secs
    return {day: dict(by_project) for day, by_project in totals.items()}


def fill_daily_by_project(
    totals: dict[date, dict[uuid.UUID, int]], start: date, end: date
) -> list[dict]:
    """Dense day-by-day series in minutes, zero days included.

    Minutes rather than hours: a chart of daily practice is mostly sub-hour
    values, and 45 reads better than 0.75.
    """
    out = []
    day = start
    while day <= end:
        by_project = totals.get(day, {})
        out.append(
            {
                "date": day,
                "minutes": {pid: round(secs / 60, 2) for pid, secs in by_project.items()},
                "total_minutes": round(sum(by_project.values()) / 60, 2),
            }
        )
        day += timedelta(days=1)
    return out


def compute_streaks(active_days: set[date], today: date) -> tuple[int, int]:
    """Returns (current_streak, longest_streak).

    The current streak survives a day that isn't over yet: if you worked
    yesterday but haven't started today, the streak still stands.
    """
    if not active_days:
        return 0, 0

    ordered = sorted(active_days)

    longest = 1
    run = 1
    for prev, cur in zip(ordered, ordered[1:]):
        run = run + 1 if (cur - prev).days == 1 else 1
        longest = max(longest, run)

    anchor = today if today in active_days else today - timedelta(days=1)
    current = 0
    day = anchor
    while day in active_days:
        current += 1
        day -= timedelta(days=1)

    return current, longest


def fill_daily_series(
    totals: dict[date, int], start: date, end: date
) -> list[dict]:
    """Dense day-by-day series (zeros included) so charts don't lie about gaps."""
    out = []
    day = start
    while day <= end:
        out.append({"date": day, "hours": round(totals.get(day, 0) / 3600, 4)})
        day += timedelta(days=1)
    return out


def group_weekly(totals: dict[date, int], start: date, end: date) -> list[dict]:
    buckets: dict[date, int] = defaultdict(int)
    day = start
    while day <= end:
        week_start = day - timedelta(days=day.weekday())  # Monday
        buckets[week_start] += totals.get(day, 0)
        day += timedelta(days=1)
    return [
        {"period": k.isoformat(), "hours": round(v / 3600, 4)}
        for k, v in sorted(buckets.items())
    ]


def group_monthly(totals: dict[date, int]) -> list[dict]:
    buckets: dict[str, int] = defaultdict(int)
    for day, secs in totals.items():
        buckets[f"{day.year:04d}-{day.month:02d}"] += secs
    return [{"period": k, "hours": round(v / 3600, 4)} for k, v in sorted(buckets.items())]


def milestones_for(goal_hours: float) -> list[float]:
    marks = [float(m) for m in MILESTONE_HOURS if m < goal_hours]
    marks.append(float(goal_hours))
    return marks


def milestone_progress(
    sessions: list[WorkSession], goal_hours: float, now: datetime
) -> list[dict]:
    """Walk sessions chronologically to find when each milestone was crossed."""
    marks = milestones_for(goal_hours)
    reached_at: dict[float, datetime] = {}
    cumulative = 0.0
    idx = 0

    for s in sorted(sessions, key=lambda x: x.started_at):
        start, end = session_bounds(s, now)
        secs = (end - start).total_seconds()
        before, cumulative = cumulative, cumulative + secs
        while idx < len(marks) and cumulative >= marks[idx] * 3600:
            needed = marks[idx] * 3600 - before
            frac = needed / secs if secs > 0 else 0
            reached_at[marks[idx]] = start + timedelta(seconds=secs * frac)
            idx += 1

    return [
        {"hours": m, "reached": m in reached_at, "reached_at": reached_at.get(m)}
        for m in marks
    ]


def highest_milestone_reached(total_hours: float, goal_hours: float) -> float:
    reached = [m for m in milestones_for(goal_hours) if total_hours >= m]
    return max(reached) if reached else 0.0


def pace(
    totals: dict[date, int],
    remaining_hours: float,
    today: date,
    window_days: int = 30,
) -> tuple[float, date | None, float | None]:
    """Returns (avg_hours_per_day_over_window, projected_finish, years_to_goal)."""
    window_start = today - timedelta(days=window_days - 1)
    windowed = sum(v for d, v in totals.items() if window_start <= d <= today)
    avg_per_day = windowed / 3600 / window_days

    if avg_per_day <= 0 or remaining_hours <= 0:
        return round(avg_per_day, 4), None, None

    days_needed = remaining_hours / avg_per_day
    years = days_needed / 365.25
    # datetime.date overflows past year 9999; clamp absurd projections.
    projected = today + timedelta(days=days_needed) if days_needed < 3_000_000 else None
    return round(avg_per_day, 4), projected, round(years, 2)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)
