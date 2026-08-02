"""Auth endpoint tests, including regression guards for two shipped defects."""

from sqlalchemy import select

from app.models import RefreshToken


class TestLogin:
    def test_valid_credentials_return_a_token_pair(self, client, user):
        res = client.post(
            "/api/auth/login", json={"email": user.email, "password": "correct-horse"}
        )
        assert res.status_code == 200
        body = res.json()
        assert body["access_token"] and body["refresh_token"]
        assert body["token_type"] == "bearer"

    def test_email_is_case_insensitive(self, client, user):
        res = client.post(
            "/api/auth/login", json={"email": "TESTER@EXAMPLE.COM", "password": "correct-horse"}
        )
        assert res.status_code == 200

    def test_wrong_password_says_so(self, client, user):
        # REGRESSION: the client used to rewrite every 401 as "your session
        # expired". The server's wording is what the user needs to see, so it
        # must stay specific and must stay a 401.
        res = client.post(
            "/api/auth/login", json={"email": user.email, "password": "wrong"}
        )
        assert res.status_code == 401
        assert res.json()["detail"] == "Incorrect email or password"

    def test_unknown_email_is_indistinguishable_from_a_wrong_password(self, client, user):
        res = client.post(
            "/api/auth/login", json={"email": "nobody@example.com", "password": "whatever"}
        )
        assert res.status_code == 401
        assert res.json()["detail"] == "Incorrect email or password"


class TestRegister:
    def test_creates_an_account_and_signs_it_in(self, client):
        res = client.post(
            "/api/auth/register",
            json={
                "email": "new@example.com",
                "password": "long-enough-pw",
                "display_name": "New",
                "timezone": "UTC",
            },
        )
        assert res.status_code == 201
        assert res.json()["access_token"]

    def test_duplicate_email_conflicts(self, client, user):
        res = client.post(
            "/api/auth/register",
            json={
                "email": user.email,
                "password": "long-enough-pw",
                "display_name": "Clone",
                "timezone": "UTC",
            },
        )
        assert res.status_code == 409
        assert res.json()["detail"] == "An account with that email already exists"

    def test_short_password_is_rejected(self, client):
        res = client.post(
            "/api/auth/register",
            json={
                "email": "short@example.com",
                "password": "short",
                "display_name": "Short",
                "timezone": "UTC",
            },
        )
        assert res.status_code == 422


class TestRefresh:
    def test_rotates_the_refresh_token(self, client, user):
        pair = client.post(
            "/api/auth/login", json={"email": user.email, "password": "correct-horse"}
        ).json()

        res = client.post("/api/auth/refresh", json={"refresh_token": pair["refresh_token"]})
        assert res.status_code == 200
        assert res.json()["refresh_token"] != pair["refresh_token"]

    def test_reusing_a_rotated_token_fails(self, client, user):
        pair = client.post(
            "/api/auth/login", json={"email": user.email, "password": "correct-horse"}
        ).json()
        client.post("/api/auth/refresh", json={"refresh_token": pair["refresh_token"]})

        res = client.post("/api/auth/refresh", json={"refresh_token": pair["refresh_token"]})
        assert res.status_code == 401
        assert res.json()["detail"] == "Invalid or expired refresh token"

    def test_garbage_token_fails(self, client, user):
        res = client.post("/api/auth/refresh", json={"refresh_token": "not-a-token"})
        assert res.status_code == 401


class TestLogout:
    def test_revokes_only_the_presented_token(self, client, user, db):
        first = client.post(
            "/api/auth/login", json={"email": user.email, "password": "correct-horse"}
        ).json()
        second = client.post(
            "/api/auth/login", json={"email": user.email, "password": "correct-horse"}
        ).json()

        assert client.post(
            "/api/auth/logout", json={"refresh_token": first["refresh_token"]}
        ).status_code == 204

        # The other device is untouched.
        assert client.post(
            "/api/auth/refresh", json={"refresh_token": second["refresh_token"]}
        ).status_code == 200


class TestChangePassword:
    def test_wrong_current_password_is_rejected(self, client, auth):
        res = client.post(
            "/api/auth/password",
            json={"current_password": "nope", "new_password": "brand-new-pw"},
            headers=auth,
        )
        assert res.status_code == 400
        assert res.json()["detail"] == "Current password is incorrect"

    def test_new_password_works_and_old_one_stops(self, client, auth, user):
        client.post(
            "/api/auth/password",
            json={"current_password": "correct-horse", "new_password": "brand-new-pw"},
            headers=auth,
        )
        assert client.post(
            "/api/auth/login", json={"email": user.email, "password": "correct-horse"}
        ).status_code == 401
        assert client.post(
            "/api/auth/login", json={"email": user.email, "password": "brand-new-pw"}
        ).status_code == 200

    def test_returns_a_usable_pair_for_the_calling_device(self, client, auth, user):
        # REGRESSION: this used to return 204 while revoking *every* refresh
        # token, including the caller's. The calling device kept working until
        # its access token aged out and was then silently signed out, despite the
        # UI promising that only other devices would be.
        res = client.post(
            "/api/auth/password",
            json={"current_password": "correct-horse", "new_password": "brand-new-pw"},
            headers=auth,
        )
        assert res.status_code == 200
        issued = res.json()

        assert client.post(
            "/api/auth/refresh", json={"refresh_token": issued["refresh_token"]}
        ).status_code == 200
        assert client.get(
            "/api/auth/me", headers={"Authorization": f"Bearer {issued['access_token']}"}
        ).status_code == 200

    def test_other_devices_are_signed_out(self, client, auth, user, db):
        other = client.post(
            "/api/auth/login", json={"email": user.email, "password": "correct-horse"}
        ).json()

        client.post(
            "/api/auth/password",
            json={"current_password": "correct-horse", "new_password": "brand-new-pw"},
            headers=auth,
        )

        assert client.post(
            "/api/auth/refresh", json={"refresh_token": other["refresh_token"]}
        ).status_code == 401

    def test_exactly_one_live_token_remains(self, client, auth, user, db):
        client.post("/api/auth/login", json={"email": user.email, "password": "correct-horse"})
        client.post("/api/auth/login", json={"email": user.email, "password": "correct-horse"})

        client.post(
            "/api/auth/password",
            json={"current_password": "correct-horse", "new_password": "brand-new-pw"},
            headers=auth,
        )

        live = db.scalars(
            select(RefreshToken).where(
                RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None)
            )
        ).all()
        assert len(live) == 1


class TestProtectedRoutes:
    def test_me_requires_a_token(self, client):
        assert client.get("/api/auth/me").status_code == 401

    def test_me_rejects_a_bad_token(self, client):
        res = client.get("/api/auth/me", headers={"Authorization": "Bearer nonsense"})
        assert res.status_code == 401

    def test_me_returns_the_profile(self, client, auth, user):
        res = client.get("/api/auth/me", headers=auth)
        assert res.status_code == 200
        assert res.json()["email"] == user.email

    def test_profile_can_be_updated(self, client, auth):
        res = client.patch(
            "/api/auth/me", json={"display_name": "Renamed", "timezone": "Asia/Tokyo"}, headers=auth
        )
        assert res.status_code == 200
        assert res.json()["display_name"] == "Renamed"
        assert res.json()["timezone"] == "Asia/Tokyo"
