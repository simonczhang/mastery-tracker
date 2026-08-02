from datetime import datetime, timezone

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from .config import settings
from .routers import auth, projects, sessions, stats

app = FastAPI(
    title="Mastery Tracker API",
    description=(
        "Track hours toward mastery. Timers are server-authoritative: starting one "
        "on any client makes it visible and stoppable from every other client."
    ),
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Server-Time"],
)


@app.middleware("http")
async def add_server_time(request: Request, call_next):
    """Clients tick running timers locally; this lets them correct clock skew."""
    response = await call_next(request)
    response.headers["X-Server-Time"] = datetime.now(timezone.utc).isoformat()
    return response


@app.get("/api/health", tags=["meta"])
def health() -> dict:
    return {"status": "ok", "registration_open": settings.allow_registration}


app.include_router(auth.router)
app.include_router(projects.router)
app.include_router(sessions.router)
app.include_router(stats.router)


@app.get("/api/config", tags=["meta"])
def public_config() -> dict:
    return {"allow_registration": settings.allow_registration}
