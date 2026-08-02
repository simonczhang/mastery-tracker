import { useMemo, useState, type FormEvent } from "react";
import { useAuth } from "../auth";

/**
 * Optional convenience prefill for a personal instance, supplied at build time
 * from the (gitignored) .env via compose build args — never hardcoded here, so
 * no credential ends up in the repo or in git history.
 *
 * Empty by default: with nothing set the form starts blank, which is what any
 * build that isn't yours should do. See "Local development" in the README.
 */
const DEMO_EMAIL = import.meta.env.VITE_DEMO_EMAIL ?? "";
const DEMO_PASSWORD = import.meta.env.VITE_DEMO_PASSWORD ?? "";

export default function Login() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState(DEMO_EMAIL);
  const [password, setPassword] = useState(DEMO_PASSWORD);
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isRegister = mode === "register";

  // A scattering of lit cells: what a few hundred hours looks like against 10,000.
  const mosaic = useMemo(
    () => Array.from({ length: 24 * 14 }, (_, i) => i % 37 === 0 || i % 53 === 0),
    [],
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (isRegister) {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
        await register(email, password, displayName, tz);
      } else {
        await login(email, password);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <section className="auth-stage">
        <div className="masthead-eyebrow reveal" style={{ "--i": 0 } as React.CSSProperties}>
          <span className="label" style={{ color: "var(--brass)" }}>
            ◆ Chronograph
          </span>
          <span className="label">Deliberate practice, measured</span>
        </div>

        <div>
          <h1 className="auth-numeral reveal" style={{ "--i": 1 } as React.CSSProperties}>
            10,000
            <em>hours</em>
          </h1>
          <p className="auth-creed reveal" style={{ "--i": 3 } as React.CSSProperties}>
            Mastery isn't a gift, it's a <strong>balance</strong>. Every session you log is
            deposited and never spent. Start the clock when you sit down, stop it when you get
            up — and don't you dare quit before the hours are in.
          </p>
        </div>

        <div className="row reveal" style={{ "--i": 5 } as React.CSSProperties}>
          <span className="label">Self-hosted</span>
          <span className="label" style={{ color: "var(--line-2)" }}>
            /
          </span>
          <span className="label">Your data, your machine</span>
        </div>

        <div className="auth-mosaic" aria-hidden="true">
          {mosaic.map((lit, i) => (
            <i key={i} className={lit ? "lit" : ""} />
          ))}
        </div>
      </section>

      <section className="auth-panel">
        <div className="auth-form reveal" style={{ "--i": 2 } as React.CSSProperties}>
          <div style={{ marginBottom: 30 }}>
            <div className="label">{isRegister ? "New account" : "Returning"}</div>
            <h2 className="modal-title" style={{ marginTop: 10 }}>
              {isRegister ? "Begin the count" : "Resume the count"}
            </h2>
          </div>

          <form onSubmit={handleSubmit}>
            {error && <div className="error">{error}</div>}

            {isRegister && (
              <div className="field">
                <label htmlFor="name">Name</label>
                <input
                  id="name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  required
                  autoComplete="name"
                />
              </div>
            )}

            <div className="field">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>

            <div className="field">
              <label htmlFor="password">Password</label>
              <input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={isRegister ? 8 : undefined}
                autoComplete={isRegister ? "new-password" : "current-password"}
              />
              {isRegister && <div className="hint">Minimum 8 characters.</div>}
            </div>

            <button
              className="btn btn-primary btn-lg"
              style={{ width: "100%" }}
              disabled={busy}
            >
              {busy ? "···" : isRegister ? "Start the clock" : "Sign in"}
            </button>
          </form>

          <div className="auth-switch">
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => {
                const next = isRegister ? "login" : "register";
                setMode(next);
                setError(null);
                // Don't carry the demo credentials into the register form —
                // they'd only ever produce "that email already exists".
                setEmail(next === "login" ? DEMO_EMAIL : "");
                setPassword(next === "login" ? DEMO_PASSWORD : "");
              }}
            >
              {isRegister ? "← I already have an account" : "Create an account →"}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
