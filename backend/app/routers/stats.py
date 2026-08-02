import uuid
from datetime import timedelta

from fastapi import APIRouter, Query
from sqlalchemy import select

from .. import analytics
from ..deps import CurrentUser, DbSession
from ..models import Project, WorkSession
from ..schemas import OverviewStats, ProjectStats
from .projects import get_owned_project

router = APIRouter(prefix="/api", tags=["stats"])


@router.get("/stats/overview", response_model=OverviewStats)
def overview(
    user: CurrentUser, db: DbSession, days: int = Query(30, ge=7, le=365)
) -> OverviewStats:
    now = analytics.utcnow()
    tz = analytics.user_tz(user.timezone)
    today = now.astimezone(tz).date()

    projects = list(db.scalars(select(Project).where(Project.user_id == user.id)))
    by_id = {p.id: p for p in projects}
    sessions = (
        list(db.scalars(select(WorkSession).where(WorkSession.project_id.in_(by_id.keys()))))
        if by_id
        else []
    )

    day_totals = analytics.daily_seconds(sessions, tz, now)
    by_project_totals = analytics.daily_seconds_by_project(sessions, tz, now)
    current_streak, longest_streak = analytics.compute_streaks(set(day_totals.keys()), today)

    week_start = today - timedelta(days=today.weekday())
    month_start = today.replace(day=1)

    per_project = []
    for p in projects:
        secs = analytics.total_seconds([s for s in sessions if s.project_id == p.id], now)
        if secs > 0:
            per_project.append(
                {
                    "project_id": p.id,
                    "name": p.name,
                    "color": p.color,
                    "hours": round(secs / 3600, 4),
                }
            )
    per_project.sort(key=lambda x: x["hours"], reverse=True)

    return OverviewStats(
        total_hours=round(analytics.total_seconds(sessions, now) / 3600, 4),
        total_sessions=len(sessions),
        active_projects=sum(1 for p in projects if not p.archived),
        today_hours=round(day_totals.get(today, 0) / 3600, 4),
        week_hours=round(
            sum(v for d, v in day_totals.items() if d >= week_start) / 3600, 4
        ),
        month_hours=round(
            sum(v for d, v in day_totals.items() if d >= month_start) / 3600, 4
        ),
        current_streak=current_streak,
        longest_streak=longest_streak,
        daily=analytics.fill_daily_series(day_totals, today - timedelta(days=days - 1), today),
        daily_by_project=analytics.fill_daily_by_project(
            by_project_totals, today - timedelta(days=days - 1), today
        ),
        per_project=per_project,
    )


@router.get("/projects/{project_id}/stats", response_model=ProjectStats)
def project_stats(
    project_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    days: int = Query(90, ge=7, le=730),
) -> ProjectStats:
    project = get_owned_project(db, user, project_id)
    now = analytics.utcnow()
    tz = analytics.user_tz(user.timezone)
    today = now.astimezone(tz).date()

    sessions = list(db.scalars(select(WorkSession).where(WorkSession.project_id == project.id)))
    total_secs = analytics.total_seconds(sessions, now)
    total_hours = total_secs / 3600
    remaining = max(project.goal_hours - total_hours, 0.0)

    day_totals = analytics.daily_seconds(sessions, tz, now)
    active_days = set(day_totals.keys())
    current_streak, longest_streak = analytics.compute_streaks(active_days, today)
    avg_per_day_recent, projected, years = analytics.pace(day_totals, remaining, today)

    starts = [s.started_at for s in sessions]
    ends = [s.ended_at or s.started_at for s in sessions]

    return ProjectStats(
        total_hours=round(total_hours, 4),
        goal_hours=project.goal_hours,
        percent_complete=round(min(total_hours / project.goal_hours * 100, 100), 2)
        if project.goal_hours
        else 0.0,
        remaining_hours=round(remaining, 4),
        session_count=len(sessions),
        days_active=len(active_days),
        current_streak=current_streak,
        longest_streak=longest_streak,
        avg_hours_per_active_day=round(total_hours / len(active_days), 4) if active_days else 0.0,
        avg_hours_per_day_recent=avg_per_day_recent,
        projected_completion_date=projected,
        years_to_goal_at_current_pace=years,
        first_session_at=min(starts, default=None),
        last_session_at=max(ends, default=None),
        daily=analytics.fill_daily_series(day_totals, today - timedelta(days=days - 1), today),
        # ~6 months of weeks: enough to read a trend without a wall of empty bars.
        weekly=analytics.group_weekly(day_totals, today - timedelta(days=181), today),
        monthly=analytics.group_monthly(day_totals),
        milestones=analytics.milestone_progress(sessions, project.goal_hours, now),
    )
