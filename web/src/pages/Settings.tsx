import { useState, type FormEvent } from "react";
import { api, tokens, type TokenPair } from "../api";
import { useAuth } from "../auth";
import { formatDate } from "../lib/format";

const COMMON_ZONES = [
  "UTC",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/New_York",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Africa/Lagos",
  "Africa/Johannesburg",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Pacific/Auckland",
];

export default function Settings() {
  const { user, logout, updateUser } = useAuth();
  const [displayName, setDisplayName] = useState(user?.display_name ?? "");
  const [timezone, setTimezone] = useState(user?.timezone ?? "UTC");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [pwMessage, setPwMessage] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);

  const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zones = Array.from(new Set([detected, timezone, ...COMMON_ZONES].filter(Boolean)));

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    try {
      await updateUser({ display_name: displayName, timezone });
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save");
    }
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    setPwError(null);
    setPwMessage(null);
    try {
      // The server revokes every refresh token and reissues a pair for this
      // device, so store them or this tab is signed out at the next refresh.
      const pair = await api.post<TokenPair>("/api/auth/password", {
        current_password: currentPassword,
        new_password: newPassword,
      });
      tokens.set(pair.access_token, pair.refresh_token);
      setPwMessage("Password changed — every other device signed out.");
      setCurrentPassword("");
      setNewPassword("");
    } catch (err) {
      setPwError(err instanceof Error ? err.message : "Failed to change password");
    }
  }

  return (
    <>
      <section className="masthead">
        <div className="masthead-eyebrow reveal" style={{ "--i": 0 } as React.CSSProperties}>
          <span className="label">{user?.email}</span>
          {user && (
            <>
              <span className="label" style={{ color: "var(--line-2)" }}>
                /
              </span>
              <span className="label">Counting since {formatDate(user.created_at)}</span>
            </>
          )}
        </div>
        <h1 className="reveal" style={{ "--i": 1 } as React.CSSProperties}>
          Settings
        </h1>
      </section>

      <div className="plate">
        <span className="plate-index">01</span>
        <span className="plate-title">Profile</span>
        <span className="plate-rule" />
      </div>

      <div className="panel">
        <form onSubmit={saveProfile} style={{ maxWidth: 430 }}>
          {error && <div className="error">{error}</div>}

          <div className="field">
            <label htmlFor="name">Display name</label>
            <input
              id="name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="tz">Timezone</label>
            <select id="tz" value={timezone} onChange={(e) => setTimezone(e.target.value)}>
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z}
                  {z === detected ? "  (detected)" : ""}
                </option>
              ))}
            </select>
            <div className="hint">
              Sets when your day rolls over. Streaks and daily charts are measured against this,
              and sessions crossing local midnight are split across both days.
            </div>
          </div>

          <div className="row">
            <button className="btn btn-primary">Save</button>
            {saved && <span className="ok">✓ Saved</span>}
          </div>
        </form>
      </div>

      <div className="plate">
        <span className="plate-index">02</span>
        <span className="plate-title">Password</span>
        <span className="plate-rule" />
      </div>

      <div className="panel">
        <form onSubmit={changePassword} style={{ maxWidth: 430 }}>
          {pwError && <div className="error">{pwError}</div>}
          {pwMessage && (
            <div className="ok" style={{ display: "block", marginBottom: 18 }}>
              ✓ {pwMessage}
            </div>
          )}

          <div className="field">
            <label htmlFor="cur">Current password</label>
            <input
              id="cur"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
              autoComplete="current-password"
            />
          </div>

          <div className="field">
            <label htmlFor="new">New password</label>
            <input
              id="new"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
            />
          </div>

          <button className="btn">Change password</button>
        </form>
      </div>

      <div className="plate">
        <span className="plate-index">03</span>
        <span className="plate-title">Session</span>
        <span className="plate-rule" />
      </div>

      <div className="panel">
        <p className="prose" style={{ marginTop: 0, maxWidth: "52ch" }}>
          Signing out clears this device only. Any timer you left running keeps running on the
          server — it'll still be counting when you come back.
        </p>
        <button className="btn btn-danger" style={{ marginTop: 8 }} onClick={logout}>
          Sign out
        </button>
      </div>
    </>
  );
}
