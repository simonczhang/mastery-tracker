import { useEffect, useState } from "react";

/** Re-renders once a second so running timers count up. */
export function useTicker(active: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [active]);
}

/**
 * Refetches when the tab regains focus. A timer started on the phone should
 * show up on the laptop as soon as you look at it.
 */
export function useRefreshOnFocus(refetch: () => void) {
  useEffect(() => {
    const handler = () => {
      if (document.visibilityState === "visible") refetch();
    };
    document.addEventListener("visibilitychange", handler);
    window.addEventListener("focus", handler);
    return () => {
      document.removeEventListener("visibilitychange", handler);
      window.removeEventListener("focus", handler);
    };
  }, [refetch]);
}
