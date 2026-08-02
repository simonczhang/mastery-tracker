const ACCESS_KEY = "mt_access";
const REFRESH_KEY = "mt_refresh";

// The API base is same-origin behind nginx; VITE_API_BASE overrides it for
// other hosts (and documents exactly what a native client should point at).
const BASE = import.meta.env.VITE_API_BASE ?? "";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const tokens = {
  access: () => localStorage.getItem(ACCESS_KEY),
  refresh: () => localStorage.getItem(REFRESH_KEY),
  set(access: string, refresh: string) {
    localStorage.setItem(ACCESS_KEY, access);
    localStorage.setItem(REFRESH_KEY, refresh);
  },
  clear() {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
  },
};

/**
 * Difference between the server's clock and this device's, in ms.
 * Running timers are ticked locally, so without this a phone whose clock is a
 * minute off would display a minute of work that never happened.
 */
let clockSkewMs = 0;
export const serverNow = () => new Date(Date.now() + clockSkewMs);

function noteServerTime(res: Response) {
  const header = res.headers.get("X-Server-Time");
  if (!header) return;
  const serverMs = new Date(header).getTime();
  if (!Number.isNaN(serverMs)) clockSkewMs = serverMs - Date.now();
}

let refreshInFlight: Promise<boolean> | null = null;

async function tryRefresh(): Promise<boolean> {
  // Refresh tokens rotate server-side, so parallel 401s must share one attempt
  // or the losers will burn an already-consumed token and log the user out.
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const refresh = tokens.refresh();
    if (!refresh) return false;
    try {
      const res = await fetch(`${BASE}/api/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refresh }),
      });
      if (!res.ok) return false;
      const data = await res.json();
      tokens.set(data.access_token, data.refresh_token);
      return true;
    } catch {
      return false;
    } finally {
      // Cleared on the next tick so concurrent callers observe this result.
      setTimeout(() => (refreshInFlight = null), 0);
    }
  })();

  return refreshInFlight;
}

let onAuthFailure: (() => void) | null = null;
export const setAuthFailureHandler = (fn: () => void) => {
  onAuthFailure = fn;
};

/**
 * Endpoints that trade credentials for tokens. A 401 from one of these is a
 * rejected credential, never a lapsed session, so it must not trigger a refresh
 * attempt or sign the user out. `/api/auth/me` is deliberately absent: it *is* a
 * session-bearing request and should refresh like any other.
 */
const CREDENTIAL_PATHS = new Set([
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/refresh",
  "/api/auth/logout",
]);

async function request<T>(
  path: string,
  options: RequestInit = {},
  retry = true,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const access = tokens.access();
  if (access) headers.set("Authorization", `Bearer ${access}`);

  const res = await fetch(`${BASE}${path}`, { ...options, headers });
  noteServerTime(res);

  // Only a request we authenticated can have an *expired* session. A 401 from
  // signing in means the credentials were wrong, and that message has to reach
  // the user intact rather than being rewritten as "your session expired".
  if (res.status === 401 && retry && access && !CREDENTIAL_PATHS.has(path)) {
    if (await tryRefresh()) return request<T>(path, options, false);
    tokens.clear();
    onAuthFailure?.();
    throw new ApiError(401, "Your session expired. Please sign in again.");
  }

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (typeof body.detail === "string") detail = body.detail;
      else if (Array.isArray(body.detail) && body.detail[0]?.msg) detail = body.detail[0].msg;
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(res.status, detail);
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body: unknown) =>
    request<T>(path, { method: "PATCH", body: JSON.stringify(body) }),
  del: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};

// --- types mirroring the FastAPI schemas ---------------------------------

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
}

export interface User {
  id: string;
  email: string;
  display_name: string;
  timezone: string;
  created_at: string;
}

export interface RunningSession {
  id: string;
  started_at: string;
  note: string | null;
  /** When a client last reported this timer on screen. Advisory only. */
  last_seen_at: string | null;
}

export interface Project {
  id: string;
  name: string;
  description: string | null;
  goal_hours: number;
  color: string;
  archived: boolean;
  created_at: string;
  /** Finished sessions only — add the running session's elapsed time for a live total. */
  completed_seconds: number;
  session_count: number;
  running_session: RunningSession | null;
  current_streak: number;
  last_worked_on: string | null;
  pending_milestone: number | null;
}

export interface WorkSession {
  id: string;
  project_id: string;
  started_at: string;
  ended_at: string | null;
  note: string | null;
  duration_seconds: number | null;
}

export interface DayPoint {
  date: string;
  hours: number;
}

export interface PeriodPoint {
  period: string;
  hours: number;
}

export interface Milestone {
  hours: number;
  reached: boolean;
  reached_at: string | null;
}

export interface ProjectSlice {
  project_id: string;
  name: string;
  color: string;
  hours: number;
}

export interface DayByProjectPoint {
  date: string;
  /** project id -> minutes that day. Projects with no time are omitted. */
  minutes: Record<string, number>;
  total_minutes: number;
}

export interface OverviewStats {
  total_hours: number;
  total_sessions: number;
  active_projects: number;
  today_hours: number;
  week_hours: number;
  month_hours: number;
  current_streak: number;
  longest_streak: number;
  daily: DayPoint[];
  daily_by_project: DayByProjectPoint[];
  per_project: ProjectSlice[];
}

export interface ProjectStats {
  total_hours: number;
  goal_hours: number;
  percent_complete: number;
  remaining_hours: number;
  session_count: number;
  days_active: number;
  current_streak: number;
  longest_streak: number;
  avg_hours_per_active_day: number;
  avg_hours_per_day_recent: number;
  projected_completion_date: string | null;
  years_to_goal_at_current_pace: number | null;
  first_session_at: string | null;
  last_session_at: string | null;
  daily: DayPoint[];
  weekly: PeriodPoint[];
  monthly: PeriodPoint[];
  milestones: Milestone[];
}
