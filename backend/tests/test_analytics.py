"""Time-math tests.

These pin down the behaviour the app's numbers depend on: which calendar day a
stretch of work belongs to, how streaks survive gaps, and when a milestone is
crossed. All pure functions — no database.
"""

from datetime import date, datetime, timedelta, timezone
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest

from app.analytics import (
    compute_streaks,
    daily_seconds,
    daily_seconds_by_project,
    fill_daily_by_project,
    fill_daily_series,
    group_monthly,
    group_weekly,
    highest_milestone_reached,
    milestone_progress,
    milestones_for,
    pace,
    split_across_local_days,
    total_seconds,
    user_tz,
)
from app.models import WorkSession

CHICAGO = ZoneInfo("America/Chicago")
TOKYO = ZoneInfo("Asia/Tokyo")
HOUR = 3600


def utc(y, m, d, h=0, minute=0) -> datetime:
    return datetime(y, m, d, h, minute, tzinfo=timezone.utc)


def session(start: datetime, end: datetime | None = None) -> WorkSession:
    return WorkSession(started_at=start, ended_at=end)


# --- timezone / midnight splitting --------------------------------------


class TestSplitAcrossLocalDays:
    def test_session_inside_one_day_is_not_split(self):
        # 09:00-11:00 Chicago.
        out = split_across_local_days(utc(2026, 7, 31, 14), utc(2026, 7, 31, 16), CHICAGO)
        assert out == {date(2026, 7, 31): 2 * HOUR}

    def test_session_crossing_local_midnight_splits_evenly(self):
        # 23:00 Jul 30 - 01:00 Jul 31 Chicago. The documented behaviour: an hour
        # to each day, rather than two hours on the day it started.
        out = split_across_local_days(utc(2026, 7, 31, 4), utc(2026, 7, 31, 6), CHICAGO)
        assert out == {date(2026, 7, 30): HOUR, date(2026, 7, 31): HOUR}

    def test_same_instants_bucket_differently_in_another_zone(self):
        # The exact span above lands wholly inside Jul 31 in Tokyo. This is the
        # regression guard for timezone-aware bucketing.
        out = split_across_local_days(utc(2026, 7, 31, 4), utc(2026, 7, 31, 6), TOKYO)
        assert out == {date(2026, 7, 31): 2 * HOUR}

    def test_multi_day_session_covers_every_day(self):
        out = split_across_local_days(utc(2026, 7, 30, 12), utc(2026, 8, 2, 12), CHICAGO)
        assert sorted(out) == [date(2026, 7, 30), date(2026, 7, 31), date(2026, 8, 1), date(2026, 8, 2)]
        assert sum(out.values()) == 3 * 24 * HOUR

    def test_split_preserves_total_duration(self):
        start, end = utc(2026, 3, 8, 3), utc(2026, 3, 8, 15)
        out = split_across_local_days(start, end, CHICAGO)
        assert sum(out.values()) == int((end - start).total_seconds())

    def test_spring_forward_preserves_elapsed_time(self):
        # US DST begins 2026-03-08. Wall clocks skip an hour; elapsed time doesn't.
        # 23:00 Mar 7 - 06:00 Mar 8 local reads as 7 wall-clock hours but is only
        # 6 real ones, and the buckets must add up to the 6.
        start, end = utc(2026, 3, 8, 5), utc(2026, 3, 8, 11)
        out = split_across_local_days(start, end, CHICAGO)
        assert sum(out.values()) == 6 * HOUR
        assert out == {date(2026, 3, 7): HOUR, date(2026, 3, 8): 5 * HOUR}

    def test_fall_back_preserves_elapsed_time(self):
        # US DST ends 2026-11-01; 01:00-02:00 local happens twice, so 23:00 Oct 31
        # to 06:00 Nov 1 local is 8 real hours despite reading as 7.
        start, end = utc(2026, 11, 1, 4), utc(2026, 11, 1, 12)
        out = split_across_local_days(start, end, CHICAGO)
        assert sum(out.values()) == 8 * HOUR
        assert out == {date(2026, 10, 31): HOUR, date(2026, 11, 1): 7 * HOUR}

    def test_empty_span_produces_nothing(self):
        assert split_across_local_days(utc(2026, 7, 31), utc(2026, 7, 31), CHICAGO) == {}


class TestUserTz:
    def test_resolves_iana_name(self):
        assert user_tz("Asia/Tokyo") == ZoneInfo("Asia/Tokyo")

    @pytest.mark.parametrize("bad", ["Not/AZone", "", "gibberish"])
    def test_falls_back_to_utc(self, bad):
        assert user_tz(bad) == ZoneInfo("UTC")


class TestDailySeconds:
    def test_running_session_counts_up_to_now(self):
        now = utc(2026, 7, 31, 16)
        totals = daily_seconds([session(utc(2026, 7, 31, 14))], CHICAGO, now)
        assert totals == {date(2026, 7, 31): 2 * HOUR}

    def test_sessions_on_the_same_day_accumulate(self):
        now = utc(2026, 7, 31, 20)
        sessions = [
            session(utc(2026, 7, 31, 14), utc(2026, 7, 31, 15)),
            session(utc(2026, 7, 31, 17), utc(2026, 7, 31, 19)),
        ]
        assert daily_seconds(sessions, CHICAGO, now) == {date(2026, 7, 31): 3 * HOUR}

    def test_total_seconds_sums_every_session(self):
        now = utc(2026, 7, 31, 20)
        sessions = [
            session(utc(2026, 7, 31, 14), utc(2026, 7, 31, 15)),
            session(utc(2026, 7, 31, 17), utc(2026, 7, 31, 19)),
        ]
        assert total_seconds(sessions, now) == 3 * HOUR


# --- streaks ------------------------------------------------------------


class TestDailyByProject:
    def _session(self, project_id, start, end):
        s = session(start, end)
        s.project_id = project_id
        return s

    def test_keeps_projects_apart_within_a_day(self):
        now = utc(2026, 7, 31, 22)
        guitar, rust = uuid4(), uuid4()
        sessions = [
            self._session(guitar, utc(2026, 7, 31, 13), utc(2026, 7, 31, 15)),
            self._session(rust, utc(2026, 7, 31, 16), utc(2026, 7, 31, 17)),
        ]
        out = daily_seconds_by_project(sessions, CHICAGO, now)
        assert out == {date(2026, 7, 31): {guitar: 2 * HOUR, rust: HOUR}}

    def test_splits_a_midnight_crossing_session_per_project(self):
        now = utc(2026, 7, 31, 22)
        guitar = uuid4()
        sessions = [self._session(guitar, utc(2026, 7, 31, 4), utc(2026, 7, 31, 6))]
        out = daily_seconds_by_project(sessions, CHICAGO, now)
        assert out == {
            date(2026, 7, 30): {guitar: HOUR},
            date(2026, 7, 31): {guitar: HOUR},
        }

    def test_per_project_totals_agree_with_the_overall_daily_totals(self):
        now = utc(2026, 7, 31, 22)
        guitar, rust = uuid4(), uuid4()
        sessions = [
            self._session(guitar, utc(2026, 7, 31, 4), utc(2026, 7, 31, 6)),
            self._session(rust, utc(2026, 7, 31, 16), utc(2026, 7, 31, 17)),
        ]
        overall = daily_seconds(sessions, CHICAGO, now)
        split = daily_seconds_by_project(sessions, CHICAGO, now)
        assert {d: sum(v.values()) for d, v in split.items()} == overall

    def test_fill_produces_a_dense_series_in_minutes(self):
        guitar = uuid4()
        totals = {date(2026, 7, 30): {guitar: 90 * 60}}
        series = fill_daily_by_project(totals, date(2026, 7, 29), date(2026, 7, 31))
        assert [row["total_minutes"] for row in series] == [0, 90.0, 0]
        assert series[1]["minutes"] == {guitar: 90.0}
        assert series[0]["minutes"] == {}


class TestStreaks:
    def test_no_activity_is_zero(self):
        assert compute_streaks(set(), date(2026, 8, 1)) == (0, 0)

    def test_consecutive_days_through_today(self):
        days = {date(2026, 7, 30), date(2026, 7, 31), date(2026, 8, 1)}
        assert compute_streaks(days, date(2026, 8, 1)) == (3, 3)

    def test_today_not_yet_worked_keeps_streak_alive(self):
        # The documented grace: a day that isn't over yet can't break a streak.
        days = {date(2026, 7, 30), date(2026, 7, 31)}
        assert compute_streaks(days, date(2026, 8, 1)) == (2, 2)

    def test_two_idle_days_breaks_the_streak(self):
        days = {date(2026, 7, 29), date(2026, 7, 30)}
        current, longest = compute_streaks(days, date(2026, 8, 1))
        assert current == 0
        assert longest == 2

    def test_longest_survives_a_later_gap(self):
        days = {
            date(2026, 7, 1), date(2026, 7, 2), date(2026, 7, 3), date(2026, 7, 4),
            date(2026, 7, 31), date(2026, 8, 1),
        }
        assert compute_streaks(days, date(2026, 8, 1)) == (2, 4)

    def test_single_day_today(self):
        assert compute_streaks({date(2026, 8, 1)}, date(2026, 8, 1)) == (1, 1)


# --- chart series -------------------------------------------------------


class TestSeries:
    def test_fill_daily_includes_zero_days(self):
        totals = {date(2026, 7, 30): HOUR}
        series = fill_daily_series(totals, date(2026, 7, 29), date(2026, 7, 31))
        assert [row["hours"] for row in series] == [0, 1.0, 0]

    def test_weekly_buckets_start_on_monday(self):
        # 2026-07-30 is a Thursday; its week starts Monday 2026-07-27.
        totals = {date(2026, 7, 30): 2 * HOUR}
        weekly = group_weekly(totals, date(2026, 7, 27), date(2026, 8, 2))
        assert weekly == [{"period": "2026-07-27", "hours": 2.0}]

    def test_weekly_sums_days_within_a_week(self):
        totals = {date(2026, 7, 27): HOUR, date(2026, 7, 30): HOUR}
        weekly = group_weekly(totals, date(2026, 7, 27), date(2026, 8, 2))
        assert weekly == [{"period": "2026-07-27", "hours": 2.0}]

    def test_monthly_groups_and_sorts(self):
        totals = {date(2026, 8, 1): HOUR, date(2026, 7, 31): 2 * HOUR}
        assert group_monthly(totals) == [
            {"period": "2026-07", "hours": 2.0},
            {"period": "2026-08", "hours": 1.0},
        ]


# --- milestones ---------------------------------------------------------


class TestMilestones:
    def test_marks_below_goal_plus_the_goal_itself(self):
        assert milestones_for(100) == [10.0, 25.0, 50.0, 100.0]

    def test_goal_is_always_the_last_mark(self):
        assert milestones_for(10000)[-1] == 10000.0

    def test_small_goal_has_only_the_goal(self):
        assert milestones_for(5) == [5.0]

    def test_progress_flags_crossed_marks(self):
        now = utc(2026, 7, 31, 20)
        # 12 hours in one sitting crosses the 10 h mark and nothing above it.
        sessions = [session(utc(2026, 7, 31, 8), utc(2026, 7, 31, 20))]
        progress = milestone_progress(sessions, 100, now)
        reached = {m["hours"]: m["reached"] for m in progress}
        assert reached == {10.0: True, 25.0: False, 50.0: False, 100.0: False}

    def test_progress_dates_the_crossing_inside_the_session(self):
        now = utc(2026, 7, 31, 20)
        sessions = [session(utc(2026, 7, 31, 8), utc(2026, 7, 31, 20))]
        crossed = next(m for m in milestone_progress(sessions, 100, now) if m["hours"] == 10.0)
        # Ten hours into a session that began at 08:00.
        assert crossed["reached_at"] == utc(2026, 7, 31, 18)

    def test_highest_reached(self):
        assert highest_milestone_reached(12.0, 100) == 10.0
        assert highest_milestone_reached(9.9, 100) == 0.0
        assert highest_milestone_reached(100.0, 100) == 100.0


# --- pace ---------------------------------------------------------------


class TestPace:
    def test_no_activity_projects_nothing(self):
        avg, projected, years = pace({}, remaining_hours=100, today=date(2026, 8, 1))
        assert (avg, projected, years) == (0.0, None, None)

    def test_finished_goal_projects_nothing(self):
        totals = {date(2026, 8, 1): 10 * HOUR}
        _, projected, years = pace(totals, remaining_hours=0, today=date(2026, 8, 1))
        assert projected is None and years is None

    def test_average_is_over_the_window_not_active_days(self):
        # 30 hours in a single day, averaged across a 30-day window.
        totals = {date(2026, 8, 1): 30 * HOUR}
        avg, _, _ = pace(totals, remaining_hours=100, today=date(2026, 8, 1))
        assert avg == 1.0

    def test_projection_follows_the_average(self):
        totals = {date(2026, 8, 1): 30 * HOUR}  # 1 h/day
        _, projected, years = pace(totals, remaining_hours=10, today=date(2026, 8, 1))
        assert projected == date(2026, 8, 11)
        assert years == round(10 / 365.25, 2)

    def test_work_outside_the_window_is_ignored(self):
        totals = {date(2026, 1, 1): 300 * HOUR}
        avg, projected, _ = pace(totals, remaining_hours=100, today=date(2026, 8, 1))
        assert avg == 0.0
        assert projected is None

    def test_absurdly_slow_pace_does_not_overflow(self):
        # One second in 30 days against a 10,000 h goal overflows date arithmetic
        # if it isn't clamped.
        totals = {date(2026, 8, 1): 1}
        _, projected, _ = pace(totals, remaining_hours=10000, today=date(2026, 8, 1))
        assert projected is None

    def test_window_boundary_is_inclusive(self):
        today = date(2026, 8, 1)
        totals = {today - timedelta(days=29): 30 * HOUR}
        avg, _, _ = pace(totals, remaining_hours=100, today=today)
        assert avg == 1.0
