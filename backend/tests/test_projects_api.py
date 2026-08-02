"""Project, timer and stats endpoints.

The timer rules are the ones worth guarding: at most one running session per
project, and totals/day-buckets that follow the user's timezone.
"""


def start(client, project, auth):
    return client.post(f"/api/projects/{project.id}/start", headers=auth)


def stop(client, project, auth):
    return client.post(f"/api/projects/{project.id}/stop", headers=auth)


class TestProjectCrud:
    def test_create_and_list(self, client, auth):
        res = client.post(
            "/api/projects",
            json={"name": "Pottery", "goal_hours": 100, "color": "#b5502f"},
            headers=auth,
        )
        assert res.status_code == 201
        assert res.json()["name"] == "Pottery"

        listed = client.get("/api/projects", headers=auth).json()
        assert [p["name"] for p in listed] == ["Pottery"]

    def test_update_fields(self, client, auth, project):
        res = client.patch(
            f"/api/projects/{project.id}",
            json={"name": "Renamed", "goal_hours": 1000},
            headers=auth,
        )
        assert res.status_code == 200
        assert res.json()["name"] == "Renamed"
        assert res.json()["goal_hours"] == 1000

    def test_archived_projects_are_hidden_by_default(self, client, auth, project):
        client.patch(f"/api/projects/{project.id}", json={"archived": True}, headers=auth)

        assert client.get("/api/projects", headers=auth).json() == []
        included = client.get("/api/projects?include_archived=true", headers=auth).json()
        assert len(included) == 1

    def test_delete_removes_it(self, client, auth, project):
        assert client.delete(f"/api/projects/{project.id}", headers=auth).status_code == 204
        assert client.get(f"/api/projects/{project.id}", headers=auth).status_code == 404

    def test_projects_are_private_to_their_owner(self, client, auth, project):
        other = client.post(
            "/api/auth/register",
            json={
                "email": "other@example.com",
                "password": "long-enough-pw",
                "display_name": "Other",
                "timezone": "UTC",
            },
        ).json()
        headers = {"Authorization": f"Bearer {other['access_token']}"}

        assert client.get(f"/api/projects/{project.id}", headers=headers).status_code == 404
        assert client.get("/api/projects", headers=headers).json() == []

    def test_requires_authentication(self, client, project):
        assert client.get("/api/projects").status_code == 401


class TestTimer:
    def test_start_marks_the_project_running(self, client, auth, project):
        res = start(client, project, auth)
        assert res.status_code == 200
        assert res.json()["running_session"] is not None

    def test_starting_twice_conflicts(self, client, auth, project):
        start(client, project, auth)
        res = start(client, project, auth)
        assert res.status_code == 409
        assert "already running" in res.json()["detail"]

    def test_stop_ends_the_session(self, client, auth, project):
        start(client, project, auth)
        res = stop(client, project, auth)
        assert res.status_code == 200
        assert res.json()["running_session"] is None

    def test_stopping_an_idle_timer_conflicts(self, client, auth, project):
        assert stop(client, project, auth).status_code == 409

    def test_stop_banks_the_time(self, client, auth, project):
        start(client, project, auth)
        stop(client, project, auth)
        sessions = client.get(f"/api/projects/{project.id}/sessions", headers=auth).json()
        assert len(sessions) == 1
        assert sessions[0]["ended_at"] is not None

    def test_start_stop_start_produces_two_sessions(self, client, auth, project):
        # Pausing is just ending a session; resuming starts a new one.
        start(client, project, auth)
        stop(client, project, auth)
        start(client, project, auth)
        stop(client, project, auth)
        sessions = client.get(f"/api/projects/{project.id}/sessions", headers=auth).json()
        assert len(sessions) == 2

    def test_responses_carry_server_time(self, client, auth, project):
        # Clients correct for clock skew with this while ticking a live timer.
        assert start(client, project, auth).headers.get("X-Server-Time")


class TestManualSessions:
    def test_log_time_manually(self, client, auth, project):
        res = client.post(
            f"/api/projects/{project.id}/sessions",
            json={
                "started_at": "2026-07-31T13:00:00Z",
                "ended_at": "2026-07-31T15:00:00Z",
                "note": "Backfill",
            },
            headers=auth,
        )
        assert res.status_code == 201
        assert res.json()["note"] == "Backfill"

    def test_end_before_start_is_rejected(self, client, auth, project):
        res = client.post(
            f"/api/projects/{project.id}/sessions",
            json={"started_at": "2026-07-31T15:00:00Z", "ended_at": "2026-07-31T13:00:00Z"},
            headers=auth,
        )
        assert res.status_code in (400, 422)

    def test_edit_a_session(self, client, auth, project):
        created = client.post(
            f"/api/projects/{project.id}/sessions",
            json={"started_at": "2026-07-31T13:00:00Z", "ended_at": "2026-07-31T15:00:00Z"},
            headers=auth,
        ).json()

        res = client.patch(
            f"/api/sessions/{created['id']}",
            json={"ended_at": "2026-07-31T14:00:00Z"},
            headers=auth,
        )
        assert res.status_code == 200

        stats = client.get(f"/api/projects/{project.id}/stats", headers=auth).json()
        assert stats["total_hours"] == 1.0

    def test_delete_a_session(self, client, auth, project):
        created = client.post(
            f"/api/projects/{project.id}/sessions",
            json={"started_at": "2026-07-31T13:00:00Z", "ended_at": "2026-07-31T15:00:00Z"},
            headers=auth,
        ).json()

        assert client.delete(f"/api/sessions/{created['id']}", headers=auth).status_code == 204
        assert client.get(f"/api/projects/{project.id}/sessions", headers=auth).json() == []


class TestStats:
    def _log(self, client, auth, project, start_iso, end_iso):
        return client.post(
            f"/api/projects/{project.id}/sessions",
            json={"started_at": start_iso, "ended_at": end_iso},
            headers=auth,
        )

    def test_totals_and_remaining(self, client, auth, project):
        self._log(client, auth, project, "2026-07-31T13:00:00Z", "2026-07-31T15:00:00Z")
        stats = client.get(f"/api/projects/{project.id}/stats", headers=auth).json()
        assert stats["total_hours"] == 2.0
        assert stats["goal_hours"] == 100.0
        assert stats["remaining_hours"] == 98.0

    def test_midnight_crossing_session_splits_across_two_days(self, client, auth, project):
        # 23:00-01:00 in the user's zone (America/Chicago) — an hour each side.
        self._log(client, auth, project, "2026-07-31T04:00:00Z", "2026-07-31T06:00:00Z")
        stats = client.get(f"/api/projects/{project.id}/stats", headers=auth).json()

        worked = {row["date"]: row["hours"] for row in stats["daily"] if row["hours"] > 0}
        assert worked == {"2026-07-30": 1.0, "2026-07-31": 1.0}

    def test_changing_timezone_rebuckets_the_same_session(self, client, auth, project):
        self._log(client, auth, project, "2026-07-31T04:00:00Z", "2026-07-31T06:00:00Z")
        client.patch("/api/auth/me", json={"timezone": "Asia/Tokyo"}, headers=auth)

        stats = client.get(f"/api/projects/{project.id}/stats", headers=auth).json()
        worked = {row["date"]: row["hours"] for row in stats["daily"] if row["hours"] > 0}
        assert worked == {"2026-07-31": 2.0}

    def test_milestone_becomes_pending_then_clears(self, client, auth, project):
        # 12 hours crosses the 10 h mark on a 100 h goal.
        self._log(client, auth, project, "2026-07-31T08:00:00Z", "2026-07-31T20:00:00Z")

        pending = client.get(f"/api/projects/{project.id}", headers=auth).json()["pending_milestone"]
        assert pending == 10.0

        client.post(
            f"/api/projects/{project.id}/celebrate",
            json={"milestone_hours": 10.0},
            headers=auth,
        )
        after = client.get(f"/api/projects/{project.id}", headers=auth).json()
        assert after["pending_milestone"] is None

    def test_projected_date_is_a_plain_calendar_date(self, client, auth, project):
        # The web client pins date-only values to local midnight; this is the
        # shape it relies on.
        self._log(client, auth, project, "2026-07-31T08:00:00Z", "2026-07-31T20:00:00Z")
        stats = client.get(f"/api/projects/{project.id}/stats", headers=auth).json()
        projected = stats["projected_completion_date"]
        assert projected is None or len(projected) == 10

    def test_overview_aggregates_projects(self, client, auth, project):
        self._log(client, auth, project, "2026-07-31T13:00:00Z", "2026-07-31T15:00:00Z")
        overview = client.get("/api/stats/overview", headers=auth).json()
        assert overview["total_hours"] == 2.0
