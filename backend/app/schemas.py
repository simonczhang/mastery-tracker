import uuid
from datetime import date, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# --- auth ---------------------------------------------------------------


def _validate_tz(v: str) -> str:
    try:
        ZoneInfo(v)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError(f"unknown IANA timezone: {v!r}")
    return v


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=256)
    display_name: str = Field(min_length=1, max_length=120)
    timezone: str = "UTC"

    _tz = field_validator("timezone")(_validate_tz)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class RefreshRequest(BaseModel):
    refresh_token: str


class TokenPair(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int


class UserOut(ORMModel):
    id: uuid.UUID
    email: EmailStr
    display_name: str
    timezone: str
    created_at: datetime


class UserUpdate(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=120)
    timezone: str | None = None

    @field_validator("timezone")
    @classmethod
    def check_tz(cls, v: str | None) -> str | None:
        return None if v is None else _validate_tz(v)


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=256)


# --- projects -----------------------------------------------------------


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str | None = None
    goal_hours: float = Field(default=10000.0, gt=0, le=1_000_000)
    color: str = Field(default="#f5a524", pattern=r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")


class ProjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    goal_hours: float | None = Field(default=None, gt=0, le=1_000_000)
    color: str | None = Field(default=None, pattern=r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")
    archived: bool | None = None


class RunningSession(ORMModel):
    id: uuid.UUID
    started_at: datetime
    note: str | None = None
    # When a client last reported this timer on screen. Lets the UI say "nobody
    # has watched this for 14 hours" and offer to trim it back to that point.
    last_seen_at: datetime | None = None


class ProjectOut(ORMModel):
    id: uuid.UUID
    name: str
    description: str | None
    goal_hours: float
    color: str
    archived: bool
    created_at: datetime
    # Seconds from *finished* sessions only. A client showing a live total adds
    # (now - running_session.started_at) itself, which keeps this number stable
    # and makes the running portion unambiguous across devices.
    completed_seconds: int
    session_count: int
    running_session: RunningSession | None
    current_streak: int
    last_worked_on: datetime | None
    pending_milestone: float | None


class CelebrateRequest(BaseModel):
    milestone_hours: float


# --- sessions -----------------------------------------------------------


class SessionOut(ORMModel):
    id: uuid.UUID
    project_id: uuid.UUID
    started_at: datetime
    ended_at: datetime | None
    note: str | None
    duration_seconds: int | None


class SessionCreate(BaseModel):
    """Manual entry for time already spent."""

    started_at: datetime
    ended_at: datetime
    note: str | None = Field(default=None, max_length=2000)


class SessionUpdate(BaseModel):
    started_at: datetime | None = None
    ended_at: datetime | None = None
    note: str | None = Field(default=None, max_length=2000)


class HeartbeatOut(BaseModel):
    seen_at: datetime
    running: int


class StartRequest(BaseModel):
    note: str | None = Field(default=None, max_length=2000)


class StopRequest(BaseModel):
    note: str | None = Field(default=None, max_length=2000)


# --- stats --------------------------------------------------------------


class DayPoint(BaseModel):
    date: date
    hours: float


class PeriodPoint(BaseModel):
    period: str
    hours: float


class ProjectSlice(BaseModel):
    project_id: uuid.UUID
    name: str
    color: str
    hours: float


class MilestoneOut(BaseModel):
    hours: float
    reached: bool
    reached_at: datetime | None


class DayByProjectPoint(BaseModel):
    date: date
    # project id -> minutes on that day. Absent projects contributed nothing;
    # the client fills the gaps so the payload stays small on sparse history.
    minutes: dict[uuid.UUID, float]
    total_minutes: float


class OverviewStats(BaseModel):
    total_hours: float
    total_sessions: int
    active_projects: int
    today_hours: float
    week_hours: float
    month_hours: float
    current_streak: int
    longest_streak: int
    daily: list[DayPoint]
    daily_by_project: list[DayByProjectPoint]
    per_project: list[ProjectSlice]


class ProjectStats(BaseModel):
    total_hours: float
    goal_hours: float
    percent_complete: float
    remaining_hours: float
    session_count: int
    days_active: int
    current_streak: int
    longest_streak: int
    avg_hours_per_active_day: float
    avg_hours_per_day_recent: float
    projected_completion_date: date | None
    years_to_goal_at_current_pace: float | None
    first_session_at: datetime | None
    last_session_at: datetime | None
    daily: list[DayPoint]
    weekly: list[PeriodPoint]
    monthly: list[PeriodPoint]
    milestones: list[MilestoneOut]
