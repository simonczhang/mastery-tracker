import uuid
from collections import defaultdict
from datetime import timedelta

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from .. import analytics
from ..deps import CurrentUser, DbSession
from ..models import Project, User, WorkSession
from ..schemas import (
    CelebrateRequest,
    ProjectCreate,
    ProjectOut,
    ProjectUpdate,
    SessionOut,
    StartRequest,
    StopRequest,
)

router = APIRouter(prefix="/api/projects", tags=["projects"])


def get_owned_project(db: DbSession, user: User, project_id: uuid.UUID) -> Project:
    project = db.get(Project, project_id)
    if project is None or project.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")
    return project


def build_project_out(project: Project, sessions: list[WorkSession], user: User) -> ProjectOut:
    now = analytics.utcnow()
    tz = analytics.user_tz(user.timezone)

    completed = analytics.total_seconds([s for s in sessions if s.ended_at is not None], now)
    running = next((s for s in sessions if s.ended_at is None), None)
    # Milestones should account for time being accrued right now.
    total_hours = analytics.total_seconds(sessions, now) / 3600

    day_totals = analytics.daily_seconds(sessions, tz, now)
    current_streak, _ = analytics.compute_streaks(
        set(day_totals.keys()), now.astimezone(tz).date()
    )

    reached = analytics.highest_milestone_reached(total_hours, project.goal_hours)
    pending = reached if reached > project.last_celebrated_milestone else None

    last_worked = max((s.ended_at or s.started_at for s in sessions), default=None)

    return ProjectOut(
        id=project.id,
        name=project.name,
        description=project.description,
        goal_hours=project.goal_hours,
        color=project.color,
        archived=project.archived,
        created_at=project.created_at,
        completed_seconds=completed,
        session_count=len(sessions),
        running_session=running,
        current_streak=current_streak,
        last_worked_on=last_worked,
        pending_milestone=pending,
    )


def _sessions_by_project(db: DbSession, project_ids: list[uuid.UUID]) -> dict:
    grouped: dict[uuid.UUID, list[WorkSession]] = defaultdict(list)
    if not project_ids:
        return grouped
    for s in db.scalars(select(WorkSession).where(WorkSession.project_id.in_(project_ids))):
        grouped[s.project_id].append(s)
    return grouped


@router.get("", response_model=list[ProjectOut])
def list_projects(
    user: CurrentUser,
    db: DbSession,
    include_archived: bool = Query(False),
) -> list[ProjectOut]:
    stmt = select(Project).where(Project.user_id == user.id)
    if not include_archived:
        stmt = stmt.where(Project.archived.is_(False))
    projects = list(db.scalars(stmt.order_by(Project.created_at)))

    grouped = _sessions_by_project(db, [p.id for p in projects])
    return [build_project_out(p, grouped.get(p.id, []), user) for p in projects]


@router.post("", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
def create_project(payload: ProjectCreate, user: CurrentUser, db: DbSession) -> ProjectOut:
    project = Project(user_id=user.id, **payload.model_dump())
    db.add(project)
    db.commit()
    db.refresh(project)
    return build_project_out(project, [], user)


@router.get("/{project_id}", response_model=ProjectOut)
def get_project(project_id: uuid.UUID, user: CurrentUser, db: DbSession) -> ProjectOut:
    project = get_owned_project(db, user, project_id)
    sessions = list(db.scalars(select(WorkSession).where(WorkSession.project_id == project.id)))
    return build_project_out(project, sessions, user)


@router.patch("/{project_id}", response_model=ProjectOut)
def update_project(
    project_id: uuid.UUID, payload: ProjectUpdate, user: CurrentUser, db: DbSession
) -> ProjectOut:
    project = get_owned_project(db, user, project_id)
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(project, field, value)
    db.add(project)
    db.commit()
    db.refresh(project)
    sessions = list(db.scalars(select(WorkSession).where(WorkSession.project_id == project.id)))
    return build_project_out(project, sessions, user)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(project_id: uuid.UUID, user: CurrentUser, db: DbSession) -> None:
    project = get_owned_project(db, user, project_id)
    db.delete(project)
    db.commit()


@router.post("/{project_id}/start", response_model=ProjectOut)
def start_timer(
    project_id: uuid.UUID, user: CurrentUser, db: DbSession, payload: StartRequest | None = None
) -> ProjectOut:
    project = get_owned_project(db, user, project_id)
    started = analytics.utcnow()
    session = WorkSession(
        project_id=project.id,
        started_at=started,
        note=payload.note if payload else None,
        # Starting it counts as seeing it; heartbeats move this forward.
        last_seen_at=started,
    )
    db.add(session)
    try:
        db.commit()
    except IntegrityError:
        # The partial unique index caught a concurrent start from another device.
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "This project's timer is already running")

    sessions = list(db.scalars(select(WorkSession).where(WorkSession.project_id == project.id)))
    return build_project_out(project, sessions, user)


@router.post("/{project_id}/stop", response_model=ProjectOut)
def stop_timer(
    project_id: uuid.UUID, user: CurrentUser, db: DbSession, payload: StopRequest | None = None
) -> ProjectOut:
    project = get_owned_project(db, user, project_id)
    running = db.scalar(
        select(WorkSession).where(
            WorkSession.project_id == project.id, WorkSession.ended_at.is_(None)
        )
    )
    if running is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This project's timer isn't running")

    now = analytics.utcnow()
    # A timer stopped within the same second would violate ended_at > started_at.
    running.ended_at = max(now, running.started_at + timedelta(seconds=1))
    if payload and payload.note:
        running.note = payload.note
    db.add(running)
    db.commit()

    sessions = list(db.scalars(select(WorkSession).where(WorkSession.project_id == project.id)))
    return build_project_out(project, sessions, user)


@router.post("/{project_id}/celebrate", response_model=ProjectOut)
def acknowledge_milestone(
    project_id: uuid.UUID, payload: CelebrateRequest, user: CurrentUser, db: DbSession
) -> ProjectOut:
    """Marks a milestone as seen so its celebration doesn't fire on every load."""
    project = get_owned_project(db, user, project_id)
    project.last_celebrated_milestone = max(
        project.last_celebrated_milestone, payload.milestone_hours
    )
    db.add(project)
    db.commit()
    db.refresh(project)
    sessions = list(db.scalars(select(WorkSession).where(WorkSession.project_id == project.id)))
    return build_project_out(project, sessions, user)


@router.get("/{project_id}/sessions", response_model=list[SessionOut])
def list_sessions(
    project_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
) -> list[SessionOut]:
    project = get_owned_project(db, user, project_id)
    sessions = db.scalars(
        select(WorkSession)
        .where(WorkSession.project_id == project.id)
        .order_by(WorkSession.started_at.desc())
        .limit(limit)
        .offset(offset)
    )
    now = analytics.utcnow()
    return [
        SessionOut(
            id=s.id,
            project_id=s.project_id,
            started_at=s.started_at,
            ended_at=s.ended_at,
            note=s.note,
            duration_seconds=None if s.ended_at is None else analytics.duration_seconds(s, now),
        )
        for s in sessions
    ]
