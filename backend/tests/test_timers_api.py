"""Concurrent timers, the heartbeat, and per-project daily analytics."""


def start(client, project_id, auth):
    return client.post(f"/api/projects/{project_id}/start", headers=auth)


def make_project(client, auth, name, goal=100):
    return client.post(
        "/api/projects", json={"name": name, "goal_hours": goal}, headers=auth
    ).json()


class TestConcurrentTimers:
    def test_several_projects_can_run_at_once(self, client, auth, project):
        # The uniqueness rule is one running session *per project*, not one
        # overall — practising two things at once is legitimate.
        second = make_project(client, auth, "Rust")
        third = make_project(client, auth, "Writing")

        assert start(client, project.id, auth).status_code == 200
        assert start(client, second["id"], auth).status_code == 200
        assert start(client, third["id"], auth).status_code == 200

        listed = client.get("/api/projects", headers=auth).json()
        assert sum(1 for p in listed if p["running_session"]) == 3

    def test_the_same_project_still_cannot_double_start(self, client, auth, project):
        start(client, project.id, auth)
        assert start(client, project.id, auth).status_code == 409

    def test_stopping_one_leaves_the_others_running(self, client, auth, project):
        second = make_project(client, auth, "Rust")
        start(client, project.id, auth)
        start(client, second["id"], auth)

        client.post(f"/api/projects/{project.id}/stop", headers=auth)

        listed = {p["name"]: p for p in client.get("/api/projects", headers=auth).json()}
        assert listed["Guitar"]["running_session"] is None
        assert listed["Rust"]["running_session"] is not None


class TestHeartbeat:
    def test_start_records_an_initial_sighting(self, client, auth, project):
        res = start(client, project.id, auth)
        running = res.json()["running_session"]
        assert running["last_seen_at"] is not None

    def test_one_call_covers_every_running_timer(self, client, auth, project):
        second = make_project(client, auth, "Rust")
        start(client, project.id, auth)
        start(client, second["id"], auth)

        res = client.post("/api/timers/heartbeat", headers=auth)
        assert res.status_code == 200
        assert res.json()["running"] == 2

    def test_heartbeat_moves_the_sighting_forward(self, client, auth, project, db):
        started = start(client, project.id, auth).json()["running_session"]["last_seen_at"]
        client.post("/api/timers/heartbeat", headers=auth)

        after = client.get(f"/api/projects/{project.id}", headers=auth).json()
        assert after["running_session"]["last_seen_at"] >= started

    def test_heartbeat_never_alters_recorded_time(self, client, auth, project):
        # The whole design rests on this: elapsed is derived from started_at, so
        # a heartbeat must be inert with respect to totals.
        start(client, project.id, auth)
        before = client.get(f"/api/projects/{project.id}/stats", headers=auth).json()
        client.post("/api/timers/heartbeat", headers=auth)
        after = client.get(f"/api/projects/{project.id}/stats", headers=auth).json()

        assert after["session_count"] == before["session_count"]
        assert after["total_hours"] >= before["total_hours"]  # only the clock moved

    def test_started_at_is_untouched_by_heartbeats(self, client, auth, project):
        started = start(client, project.id, auth).json()["running_session"]["started_at"]
        client.post("/api/timers/heartbeat", headers=auth)
        again = client.get(f"/api/projects/{project.id}", headers=auth).json()
        assert again["running_session"]["started_at"] == started

    def test_heartbeat_with_nothing_running_is_harmless(self, client, auth, project):
        res = client.post("/api/timers/heartbeat", headers=auth)
        assert res.status_code == 200
        assert res.json()["running"] == 0

    def test_heartbeat_requires_authentication(self, client):
        assert client.post("/api/timers/heartbeat").status_code == 401

    def test_heartbeat_only_touches_your_own_timers(self, client, auth, project):
        start(client, project.id, auth)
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

        assert client.post("/api/timers/heartbeat", headers=headers).json()["running"] == 0


class TestDailyByProject:
    def _log(self, client, auth, project_id, start_iso, end_iso):
        return client.post(
            f"/api/projects/{project_id}/sessions",
            json={"started_at": start_iso, "ended_at": end_iso},
            headers=auth,
        )

    def test_splits_a_day_between_projects(self, client, auth, project):
        second = make_project(client, auth, "Rust")
        # 2 h on Guitar and 1 h on Rust, same local day (America/Chicago).
        self._log(client, auth, project.id, "2026-07-31T13:00:00Z", "2026-07-31T15:00:00Z")
        self._log(client, auth, second["id"], "2026-07-31T16:00:00Z", "2026-07-31T17:00:00Z")

        overview = client.get("/api/stats/overview", headers=auth).json()
        day = next(d for d in overview["daily_by_project"] if d["date"] == "2026-07-31")

        assert day["minutes"][str(project.id)] == 120.0
        assert day["minutes"][second["id"]] == 60.0
        assert day["total_minutes"] == 180.0

    def test_stack_totals_match_the_overall_daily_series(self, client, auth, project):
        second = make_project(client, auth, "Rust")
        self._log(client, auth, project.id, "2026-07-31T13:00:00Z", "2026-07-31T15:00:00Z")
        self._log(client, auth, second["id"], "2026-07-31T16:00:00Z", "2026-07-31T17:00:00Z")

        overview = client.get("/api/stats/overview", headers=auth).json()
        stacked = {d["date"]: d["total_minutes"] for d in overview["daily_by_project"]}
        for row in overview["daily"]:
            assert stacked[row["date"]] == round(row["hours"] * 60, 2)

    def test_midnight_crossing_is_split_the_same_way(self, client, auth, project):
        # 23:00-01:00 Chicago: an hour on each day, attributed to this project.
        self._log(client, auth, project.id, "2026-07-31T04:00:00Z", "2026-07-31T06:00:00Z")

        overview = client.get("/api/stats/overview", headers=auth).json()
        worked = {
            d["date"]: d["minutes"].get(str(project.id))
            for d in overview["daily_by_project"]
            if d["total_minutes"] > 0
        }
        assert worked == {"2026-07-30": 60.0, "2026-07-31": 60.0}

    def test_days_without_work_are_present_and_empty(self, client, auth, project):
        self._log(client, auth, project.id, "2026-07-31T13:00:00Z", "2026-07-31T15:00:00Z")
        overview = client.get("/api/stats/overview", headers=auth).json()

        # Dense series so the chart shows gaps as gaps.
        assert len(overview["daily_by_project"]) == 30
        assert any(d["total_minutes"] == 0 and d["minutes"] == {} for d in overview["daily_by_project"])

    def test_a_running_timer_counts_toward_today(self, client, auth, project):
        start(client, project.id, auth)
        overview = client.get("/api/stats/overview", headers=auth).json()
        assert overview["daily_by_project"][-1]["total_minutes"] >= 0
        assert str(project.id) in overview["daily_by_project"][-1]["minutes"]
