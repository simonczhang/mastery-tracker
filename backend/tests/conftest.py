"""Test fixtures.

The models use Postgres-specific column types (`postgresql.UUID`), so these run
against a real Postgres rather than SQLite — the same server the app uses, but a
separate `*_test` database that is created on demand and truncated between tests.
"""

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, sessionmaker

from app.config import settings
from app.database import Base, get_db
from app.main import app
from app.models import Project, User
from app.security import hash_password


def _test_database_url() -> str:
    url = make_url(settings.database_url)
    return url.set(database=f"{url.database}_test").render_as_string(hide_password=False)


@pytest.fixture(scope="session")
def engine():
    url = make_url(_test_database_url())

    # CREATE DATABASE can't run inside a transaction, hence AUTOCOMMIT on the
    # server's default database.
    admin = create_engine(
        url.set(database="postgres").render_as_string(hide_password=False),
        isolation_level="AUTOCOMMIT",
    )
    with admin.connect() as conn:
        exists = conn.execute(
            text("select 1 from pg_database where datname = :name"), {"name": url.database}
        ).scalar()
        if not exists:
            conn.execute(text(f'create database "{url.database}"'))
    admin.dispose()

    eng = create_engine(url.render_as_string(hide_password=False), future=True)
    # Rebuild from the models every run. `create_all` alone silently skips tables
    # that already exist, so a reused test database would keep an old schema and
    # fail with "column does not exist" the first time a column is added.
    Base.metadata.drop_all(eng)
    Base.metadata.create_all(eng)
    yield eng
    eng.dispose()


@pytest.fixture
def db(engine) -> Iterator[Session]:
    maker = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    session = maker()
    yield session
    session.close()
    # Truncate rather than roll back: the app's endpoints commit, so a wrapping
    # transaction wouldn't survive to be rolled back anyway.
    with engine.begin() as conn:
        conn.execute(text("truncate users, projects, sessions, refresh_tokens cascade"))


@pytest.fixture
def client(db: Session) -> Iterator[TestClient]:
    app.dependency_overrides[get_db] = lambda: db
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
def user(db: Session) -> User:
    u = User(
        email="tester@example.com",
        hashed_password=hash_password("correct-horse"),
        display_name="Tester",
        timezone="America/Chicago",
    )
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


@pytest.fixture
def auth(client: TestClient, user: User) -> dict[str, str]:
    """Signs the fixture user in and returns an Authorization header."""
    res = client.post(
        "/api/auth/login", json={"email": user.email, "password": "correct-horse"}
    )
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


@pytest.fixture
def project(db: Session, user: User) -> Project:
    p = Project(user_id=user.id, name="Guitar", goal_hours=100.0, color="#c9a227")
    db.add(p)
    db.commit()
    db.refresh(p)
    return p
