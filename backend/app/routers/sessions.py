import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select

from .. import analytics
from ..deps import CurrentUser, DbSession
from ..models import Project, WorkSession
from ..schemas import HeartbeatOut, SessionCreate, SessionOut, SessionUpdate
from .projects import get_owned_project

router = APIRouter(prefix="/api", tags=["sessions"])

MAX_SESSION = timedelta(days=7)


def _to_out(s: WorkSession) -> SessionOut:
    now = analytics.utcnow()
    return SessionOut(
        id=s.id,
        project_id=s.project_id,
        started_at=s.started_at,
        ended_at=s.ended_at,
        note=s.note,
        duration_seconds=None if s.ended_at is None else analytics.duration_seconds(s, now),
    )


def _validate_span(start: datetime, end: datetime) -> None:
    if end <= start:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "End time must be after start time")
    if end - start > MAX_SESSION:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "A single session can't be longer than 7 days"
        )
    if start > analytics.utcnow() + timedelta(minutes=5):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Sessions can't start in the future")


def _as_utc(dt: datetime) -> datetime:
    """Treat a naive datetime from a client as UTC rather than rejecting it."""
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


@router.post("/timers/heartbeat", response_model=HeartbeatOut)
def heartbeat(user: CurrentUser, db: DbSession) -> HeartbeatOut:
    """Report that a client still has this user's running timers on screen.

    One call covers every running timer, so a user with several going doesn't
    pay per timer. This never touches elapsed time — it only records that
    something was watching, which is what makes an abandoned timer detectable.
    """
    now = analytics.utcnow()
    running = list(
        db.scalars(
            select(WorkSession)
            .join(Project, Project.id == WorkSession.project_id)
            .where(Project.user_id == user.id, WorkSession.ended_at.is_(None))
        )
    )
    for session in running:
        session.last_seen_at = now
        db.add(session)
    db.commit()
    return HeartbeatOut(seen_at=now, running=len(running))


def _get_owned_session(db: DbSession, user, session_id: uuid.UUID) -> WorkSession:
    session = db.get(WorkSession, session_id)
    if session is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Session not found")
    project = db.get(Project, session.project_id)
    if project is None or project.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Session not found")
    return session


@router.post(
    "/projects/{project_id}/sessions",
    response_model=SessionOut,
    status_code=status.HTTP_201_CREATED,
)
def create_manual_session(
    project_id: uuid.UUID, payload: SessionCreate, user: CurrentUser, db: DbSession
) -> SessionOut:
    """Log time you already put in — for a forgotten timer or historical backfill."""
    project = get_owned_project(db, user, project_id)
    start, end = _as_utc(payload.started_at), _as_utc(payload.ended_at)
    _validate_span(start, end)

    session = WorkSession(
        project_id=project.id, started_at=start, ended_at=end, note=payload.note
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return _to_out(session)


@router.patch("/sessions/{session_id}", response_model=SessionOut)
def update_session(
    session_id: uuid.UUID, payload: SessionUpdate, user: CurrentUser, db: DbSession
) -> SessionOut:
    session = _get_owned_session(db, user, session_id)
    data = payload.model_dump(exclude_unset=True)

    new_start = _as_utc(data["started_at"]) if data.get("started_at") else session.started_at
    if "ended_at" in data:
        new_end = _as_utc(data["ended_at"]) if data["ended_at"] else None
    else:
        new_end = session.ended_at

    if new_end is not None:
        _validate_span(new_start, new_end)
    elif session.ended_at is not None:
        # Reopening a finished session would create a second running timer.
        running = db.scalar(
            select(WorkSession).where(
                WorkSession.project_id == session.project_id,
                WorkSession.ended_at.is_(None),
                WorkSession.id != session.id,
            )
        )
        if running is not None:
            raise HTTPException(
                status.HTTP_409_CONFLICT, "This project already has a running timer"
            )

    session.started_at = new_start
    session.ended_at = new_end
    if "note" in data:
        session.note = data["note"]

    db.add(session)
    db.commit()
    db.refresh(session)
    return _to_out(session)


@router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_session(session_id: uuid.UUID, user: CurrentUser, db: DbSession) -> None:
    session = _get_owned_session(db, user, session_id)
    db.delete(session)
    db.commit()
