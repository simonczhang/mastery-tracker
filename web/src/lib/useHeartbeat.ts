import { useEffect, useRef } from "react";
import { api } from "../api";

/** How often a visible client reports that it still has timers on screen. */
const INTERVAL_MS = 60_000;

/**
 * Tells the server this client still has running timers in view.
 *
 * This is a safety net, not a source of truth. Elapsed time is always
 * `now - started_at` on the server, so nothing here is load-bearing: if every
 * heartbeat fails, or the browser is closed for a week, no recorded time
 * changes. What it buys is the ability to tell "practised for three hours" from
 * "left a timer running overnight", which is otherwise indistinguishable.
 *
 * Deliberately pauses on a hidden tab. A backgrounded tab shouldn't vouch for a
 * timer nobody is watching, and browsers throttle its timers anyway.
 */
export function useHeartbeat(active: boolean) {
  // Kept in a ref so the effect doesn't resubscribe on every render.
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    if (!active) return;

    let cancelled = false;
    const beat = () => {
      if (cancelled || !activeRef.current || document.hidden) return;
      // Best-effort: a missed beat is harmless, so never surface an error.
      api.post("/api/timers/heartbeat").catch(() => {});
    };

    beat();
    const id = window.setInterval(beat, INTERVAL_MS);
    // Coming back to the tab is the most valuable moment to check in — it marks
    // the boundary of a stretch where nothing was watching.
    document.addEventListener("visibilitychange", beat);

    return () => {
      cancelled = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", beat);
    };
  }, [active]);
}
