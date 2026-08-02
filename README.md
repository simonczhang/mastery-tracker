# 10,000 Hours

A self-hosted time tracker built around one idea: **you don't get to quit until you've put in the hours.**

Create a project for each goal, hit Start when you sit down, hit Stop when you get up. The app accumulates every session across days, months, and years, and shows you how far you are from mastery — and how long it'll take at your current pace.

- **Server-authoritative timers.** Start on your laptop, stop from your phone. There's only ever one running timer per project, enforced by the database.
- **Streaks and milestones** — consecutive-day counters and celebrations at 10, 25, 50, 100, 250, 500, 1,000, 2,500, 5,000, 7,500 and 10,000 hours.
- **Daily practice at a glance** — minutes per day on the dashboard, stacked by project, so you can see both how much you did and where it went.
- **Manual editing** for the times you forget to stop the timer, or want to backfill hours you already put in.
- **Charts and pace** — daily, weekly, monthly breakdowns plus a projected completion date.
- **API-first**, so a native iOS app is a second client rather than a rewrite. See [docs/IOS.md](docs/IOS.md).

## Quick start

```bash
cp .env.example .env
# Required — generate a secret:
openssl rand -hex 32   # paste into JWT_SECRET in .env

docker compose up -d --build
```

Open <http://localhost:8080> and create your account.

| Service | URL | Notes |
| --- | --- | --- |
| Web app | http://localhost:8080 | nginx serving the SPA, proxying `/api` |
| API | http://localhost:8000 | exposed directly for native clients |
| API docs | http://localhost:8000/docs | interactive OpenAPI browser |

Once your account exists, set `ALLOW_REGISTRATION=false` in `.env` and run `docker compose up -d` to close signups.

### Using it from your phone

Both containers bind to all interfaces, so on the same wifi just visit `http://<your-computer-lan-ip>:8080`. On iOS, **Share → Add to Home Screen** installs it as a full-screen web app — useful before the native client exists.

## Architecture

```
┌─────────────┐     ┌─────────────┐     ┌──────────────┐
│  web        │     │  api        │     │  db          │
│  nginx +    │────▶│  FastAPI    │────▶│  Postgres 16 │
│  React SPA  │     │  + Alembic  │     │              │
└─────────────┘     └─────────────┘     └──────────────┘
   :8080               :8000               internal
        ▲                  ▲
        │                  │
    browser          future iOS app
```

| | |
| --- | --- |
| Backend | FastAPI, SQLAlchemy 2.0, Alembic, Postgres 16 |
| Auth | JWT access tokens (30 min) + rotating opaque refresh tokens (60 days), Argon2 password hashing |
| Frontend | React 18, TypeScript, Vite, Recharts |
| Design | "Chronograph" — brass marks accumulated hours, ember marks a live timer. Fonts (Fraunces / Archivo / Azeret Mono) are self-hosted, so it renders correctly with no internet. |
| Deploy | Docker Compose; migrations run automatically on API start |

### Data model

- **User** — email, Argon2 hash, display name, IANA timezone.
- **Project** — a goal, with `goal_hours` (default 10,000) and a colour.
- **Session** — one continuous stretch of work. `ended_at IS NULL` means it's running *right now*.

Pausing is just ending a session; resuming starts a new one. Your total is the sum of every session, so the model stays simple and every pause is auditable.

**One timer per project, but as many projects at once as you like.** The uniqueness rule is enforced per project, so you can have Guitar and Reading both counting without them interfering.

### Losing a timer is impossible; forgetting one isn't

Starting a timer writes `started_at` and nothing else. Elapsed time is always derived — `(ended_at or now) - started_at` — so it lives entirely in Postgres and nothing accumulates in the browser. Close the tab, crash the machine, `docker compose kill` the API and the database mid-session: the timer is still running when you come back and no time is lost. There is nothing to checkpoint, because there is no in-memory total to lose.

The failure that *can* cost you is the opposite one — a timer you forget to stop quietly banks hours you didn't work. So a client with timers on screen sends a heartbeat once a minute, recorded as `sessions.last_seen_at`. It is **advisory and never used in any total**: starting a timer and walking away from the screen is the normal case, so a missing heartbeat proves nothing on its own.

When you return to a timer nothing has watched for over two hours, the app asks rather than acts — keep it all, stop it now, trim it back to the last sighting, set the end time yourself, or discard it. Nothing is ever trimmed automatically, because the app cannot tell a forgotten timer from a long session away from the keyboard, and guessing wrong would destroy real work.

Times are stored in UTC. Your timezone decides which calendar day a stretch of work belongs to, and sessions that cross local midnight are **split** across both days — a 23:00–01:00 session gives an hour to each day rather than dumping two hours on one.

## Configuration

All variables live in `.env`:

| Variable | Default | Purpose |
| --- | --- | --- |
| `JWT_SECRET` | *(required)* | Signs access tokens. Changing it logs everyone out. |
| `POSTGRES_USER` / `_PASSWORD` / `_DB` | `mastery` | Database credentials |
| `WEB_PORT` / `API_PORT` | `8080` / `8000` | Host ports |
| `CORS_ORIGINS` | `localhost:5173,localhost:8080` | Browser origins allowed to call the API |
| `ALLOW_REGISTRATION` | `true` | Set `false` to close signups after you register |

## Local development

```bash
# API with reload
cd backend
pip install -r requirements.txt
export DATABASE_URL=postgresql+psycopg://mastery:mastery@localhost:5432/mastery
alembic upgrade head
uvicorn app.main:app --reload

# Frontend with HMR (proxies /api to localhost:8000)
cd web
npm install
npm run dev        # http://localhost:5173
```

### Signing in without retyping

On a machine only you can reach, set these in `.env` and rebuild — the sign-in form
comes up filled and you're one click from the dashboard:

```bash
VITE_DEMO_EMAIL=you@example.com
VITE_DEMO_PASSWORD=your-password
docker compose up -d --build web
```

They're build-time values baked into the bundle, never read from source, so nothing
lands in git. Leave them blank and the form starts empty.

### Tests

```bash
# Backend — pytest. Needs a running db; creates and reuses a `mastery_test`
# database beside the real one, so your data is never touched.
docker compose run --rm -v "$PWD/backend:/app" api \
  sh -c "pip install -q -r requirements-dev.txt && pytest"

# Frontend — vitest, plus the type check the build runs.
cd web && npm test && npm run typecheck
```

The backend tests cover the time math the app's numbers rest on: which local day
a session belongs to (including sessions that cross midnight or a DST boundary),
streaks, milestones and pace. The frontend tests are pinned to `America/Chicago`
so date handling is exercised west of UTC, where off-by-one errors surface.

### Migrations

```bash
docker compose exec api alembic revision --autogenerate -m "describe change"
docker compose exec api alembic upgrade head    # also runs automatically on boot
```

### Backup and restore

```bash
docker compose exec -T db pg_dump -U mastery mastery > backup.sql
cat backup.sql | docker compose exec -T db psql -U mastery mastery
```

## Deploying publicly

The compose file is deliberately close to production-ready — you'll need to:

1. **Clear `VITE_DEMO_EMAIL` / `VITE_DEMO_PASSWORD` in `.env`** and rebuild. They prefill the sign-in form for convenience on a private instance, and they are baked into the JavaScript bundle — anyone who can load the page can read them.
2. Put a TLS terminator (Caddy, Traefik, or a cloud load balancer) in front of `web`. **Never expose the API over plain HTTP**: tokens travel in the `Authorization` header.
3. Set a strong `JWT_SECRET` and Postgres password.
4. Set `ALLOW_REGISTRATION=false` once your accounts exist.
5. Add your real domain to `CORS_ORIGINS`.
6. Point the `db` service at managed Postgres, or make sure `db_data` is on backed-up storage.

A real iOS app needs a publicly reachable HTTPS API — step 2 is the prerequisite for shipping to the App Store.

## API reference

Full interactive docs at `/docs`. Everything except `/api/health`, `/api/config`, and `/api/auth/{register,login,refresh}` requires `Authorization: Bearer <access_token>`.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/register` | Create account → token pair |
| `POST` | `/api/auth/login` | → token pair |
| `POST` | `/api/auth/refresh` | Rotate refresh token → new pair |
| `POST` | `/api/auth/logout` | Revoke a refresh token |
| `GET`/`PATCH` | `/api/auth/me` | Profile (display name, timezone) |
| `POST` | `/api/auth/password` | Change password; revokes every refresh token → new token pair for the calling device |
| `GET`/`POST` | `/api/projects` | List / create |
| `GET`/`PATCH`/`DELETE` | `/api/projects/{id}` | Read / update / delete |
| `POST` | `/api/projects/{id}/start` | Start the timer (`409` if *this project* is already running) |
| `POST` | `/api/projects/{id}/stop` | Stop it (`409` if not running) |
| `POST` | `/api/timers/heartbeat` | Report every running timer still on screen (advisory) |
| `POST` | `/api/projects/{id}/celebrate` | Acknowledge a milestone |
| `GET`/`POST` | `/api/projects/{id}/sessions` | List / log time manually |
| `PATCH`/`DELETE` | `/api/sessions/{id}` | Edit / delete a session |
| `GET` | `/api/projects/{id}/stats` | Charts, pace, streaks, milestones |
| `GET` | `/api/stats/overview` | Cross-project totals and streaks |

Every response carries an `X-Server-Time` header so clients can correct for clock skew while ticking a running timer locally.
