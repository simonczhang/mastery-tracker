# Building the iOS client

The backend was built so a native SwiftUI app is a *second client*, not a rewrite. Nothing in the API is web-specific: no cookies, no sessions, no CSRF, no server-rendered HTML. Just JSON and a bearer token.

## 1. Generate a typed Swift client (optional but recommended)

FastAPI publishes an OpenAPI 3.1 spec at `http://localhost:8000/openapi.json`. Apple's own generator turns it into type-safe Swift:

```bash
curl http://localhost:8000/openapi.json -o openapi.json
```

Then add [swift-openapi-generator](https://github.com/apple/swift-openapi-generator) to your Xcode project. Every model in this document — `ProjectOut`, `SessionOut`, `ProjectStats` — comes across with its types intact, so the contract stays in sync as the API evolves.

If you'd rather hand-roll, the models are small enough to write as `Codable` structs in an afternoon. Both approaches are fine.

## 2. Authentication

Two-token scheme, standard for mobile:

| Token | Lifetime | Storage |
| --- | --- | --- |
| Access (JWT) | 30 minutes | memory |
| Refresh (opaque) | 60 days, rotating | **Keychain** |

```
POST /api/auth/login
{ "email": "...", "password": "..." }

→ { "access_token": "...", "refresh_token": "...", "expires_in": 1800 }
```

Send `Authorization: Bearer <access_token>` on every request. On a `401`, call:

```
POST /api/auth/refresh
{ "refresh_token": "<stored>" }
```

and retry once with the new access token.

**Refresh tokens rotate.** Each refresh revokes the token you presented and issues a new one, so you must persist the new refresh token immediately. Two concurrent requests both hitting `401` must share a *single* refresh attempt — if the second one replays the already-consumed token it gets a `401` and the user is signed out. (`web/src/api.ts` solves this with a shared in-flight promise; do the equivalent with an actor in Swift.)

Store the refresh token in the Keychain with `kSecAttrAccessibleAfterFirstUnlock` so background refreshes work.

## 3. The timer model — read this before designing the UI

**A timer's state lives on the server, not the device.** A session is a row with a `started_at` and a nullable `ended_at`; `ended_at IS NULL` means it's running right now. A partial unique index guarantees at most one running session per project, so two devices racing to start the same timer resolve cleanly — one wins, the other gets `409 Conflict`.

This gives you cross-device continuity for free: start on the Mac, and the iPhone shows it running.

Consequences for the client:

- **Never track elapsed time locally as the source of truth.** `GET /api/projects` returns `running_session.started_at`; compute elapsed as `now - started_at` and re-render on a timer for display only.
- **`completed_seconds` counts finished sessions only.** The live total is `completed_seconds + (now - running_session.started_at)`. This split is deliberate — it keeps the server number stable so the two never disagree.
- **Correct for clock skew.** Every response includes an `X-Server-Time` header. Compute `skew = serverTime - deviceTime` once and apply it, or a device with a wrong clock displays hours that were never worked.
- **Refetch on foreground.** In `scenePhase == .active`, re-fetch projects. The timer may have been stopped elsewhere.
- **Handle `409` gracefully.** Start on an already-running timer, or stop one that isn't running, returns `409` — refetch and reconcile rather than showing an error.

## 4. Suggested screens

| Screen | Endpoints |
| --- | --- |
| Project list with live timers | `GET /api/projects`, `POST /api/projects/{id}/start` and `/stop` |
| Project detail: charts, milestones | `GET /api/projects/{id}/stats` |
| Session history, edit/delete | `GET /api/projects/{id}/sessions`, `PATCH`/`DELETE /api/sessions/{id}` |
| Manual entry | `POST /api/projects/{id}/sessions` |
| Settings | `GET`/`PATCH /api/auth/me` |

Natural iOS-only additions, none of which need backend changes:

- **Live Activity / Dynamic Island** for the running timer — it's just `started_at` and a project name.
- **Home Screen widget** showing today's hours and the current streak (`GET /api/stats/overview`).
- **Shortcuts / Siri** — "Hey Siri, start Learn Guitar" maps to one POST.
- **Watch app** — start and stop are single calls with no payload.

## 5. Timezones

The server stores UTC and uses the **account's** IANA timezone (from `GET /api/auth/me`) to decide which calendar day a stretch of work falls on. Sessions crossing local midnight are split across both days.

Send `TimeZone.current.identifier` on registration, and offer to `PATCH /api/auth/me` if the device timezone changes permanently — otherwise streaks will roll over at the wrong hour after a move.

## 6. Dates

All timestamps are ISO 8601 UTC with fractional seconds (`2026-08-01T22:43:17.341101Z`). `ISO8601DateFormatter` needs `.withFractionalSeconds` in its `formatOptions`, or decoding fails.

## 7. Pointing the app at your server

During development, point `baseURL` at your machine's LAN IP (`http://192.168.x.x:8000`) and add an ATS exception for that host in `Info.plist`.

For anything shipped, the API must be behind HTTPS — App Transport Security requires it, and bearer tokens over plain HTTP are readable by anyone on the network. See the deployment section of the main README.
