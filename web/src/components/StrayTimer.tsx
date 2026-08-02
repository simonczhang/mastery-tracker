import { useState } from "react";
import { api, serverNow, type Project } from "../api";
import { formatDateTime, formatDuration, isoToLocalInput, localInputToIso } from "../lib/format";
import Modal from "./Modal";

/**
 * A running timer is queried once no client has reported seeing it for this
 * long. It is *not* a cap on session length — starting a timer and leaving the
 * screen to actually practise is the normal case, so the bar is set where "I
 * forgot to stop this" becomes more likely than "I'm still going".
 */
export const UNWATCHED_MS = 2 * 60 * 60 * 1000;

export interface Stray {
  project: Project;
  startedAt: Date;
  lastSeenAt: Date;
  elapsedSeconds: number;
  watchedSeconds: number;
}

/** Running timers that nothing has watched for a while, oldest sighting first. */
export function findStrays(projects: Project[]): Stray[] {
  const now = serverNow().getTime();
  const strays: Stray[] = [];

  for (const project of projects) {
    const running = project.running_session;
    if (!running) continue;

    const startedAt = new Date(running.started_at);
    // A timer with no sighting on record is treated as unwatched since it began.
    const lastSeenAt = new Date(running.last_seen_at ?? running.started_at);
    if (now - lastSeenAt.getTime() < UNWATCHED_MS) continue;

    strays.push({
      project,
      startedAt,
      lastSeenAt,
      elapsedSeconds: Math.max(0, Math.floor((now - startedAt.getTime()) / 1000)),
      watchedSeconds: Math.max(
        0,
        Math.floor((lastSeenAt.getTime() - startedAt.getTime()) / 1000),
      ),
    });
  }

  return strays.sort((a, b) => a.lastSeenAt.getTime() - b.lastSeenAt.getTime());
}

interface Props {
  stray: Stray;
  onResolved: () => void;
}

/**
 * Asks what to do about a timer that has been running unwatched.
 *
 * Every option is the user's explicit choice — nothing is trimmed or discarded
 * automatically, because the app cannot tell a forgotten timer from a long
 * session away from the screen, and guessing wrong silently destroys real work.
 */
export default function StrayTimer({ stray, onResolved }: Props) {
  const { project, startedAt, elapsedSeconds, watchedSeconds } = stray;
  const running = project.running_session!;

  const [editing, setEditing] = useState(false);
  const [endValue, setEndValue] = useState(() => isoToLocalInput(serverNow().toISOString()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Trimming to a sighting only makes sense if the timer ran past it at all.
  const canTrim = watchedSeconds > 0;

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onResolved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't update that timer");
      setBusy(false);
    }
  }

  const keepAll = () =>
    // Vouching for it now resets the clock on the question, so it won't be
    // asked again until the timer goes unwatched for another stretch.
    run(() => api.post("/api/timers/heartbeat"));

  const stopNow = () => run(() => api.post(`/api/projects/${project.id}/stop`));

  const trimToLastSeen = () =>
    run(() =>
      api.patch(`/api/sessions/${running.id}`, {
        ended_at: stray.lastSeenAt.toISOString(),
      }),
    );

  const setEndTime = () =>
    run(() =>
      api.patch(`/api/sessions/${running.id}`, { ended_at: localInputToIso(endValue) }),
    );

  const discard = () => run(() => api.del(`/api/sessions/${running.id}`));

  return (
    <Modal
      eyebrow="Timer left running"
      title={`${project.name} has been running ${formatDuration(elapsedSeconds)}`}
      onClose={onResolved}
    >
      {error && <div className="error">{error}</div>}

      <p className="stray-body">
        Started <strong>{formatDateTime(startedAt.toISOString())}</strong>.{" "}
        {canTrim ? (
          <>
            A screen last had it open <strong>{formatDuration(watchedSeconds)}</strong> in.
          </>
        ) : (
          <>No screen has had it open since it started.</>
        )}
      </p>
      <p className="stray-note">
        Nothing has been changed. If you really did practise that whole time, keep it.
      </p>

      {editing ? (
        <>
          <div className="field">
            <label htmlFor="stray-end">Ended at</label>
            <input
              id="stray-end"
              type="datetime-local"
              value={endValue}
              onChange={(e) => setEndValue(e.target.value)}
            />
          </div>
          <div className="row" style={{ justifyContent: "flex-end", marginTop: 26 }}>
            <button className="btn btn-ghost" onClick={() => setEditing(false)} disabled={busy}>
              Back
            </button>
            <button className="btn btn-primary" onClick={setEndTime} disabled={busy}>
              Save end time
            </button>
          </div>
        </>
      ) : (
        <div className="stray-actions">
          <button className="btn btn-primary" onClick={keepAll} disabled={busy}>
            Keep all {formatDuration(elapsedSeconds)} — still going
          </button>
          <button className="btn" onClick={stopNow} disabled={busy}>
            Stop it now, keep {formatDuration(elapsedSeconds)}
          </button>
          {canTrim && (
            <button className="btn" onClick={trimToLastSeen} disabled={busy}>
              Trim to {formatDuration(watchedSeconds)} — when it was last seen
            </button>
          )}
          <button className="btn" onClick={() => setEditing(true)} disabled={busy}>
            Set the end time myself
          </button>
          <button className="btn btn-danger" onClick={discard} disabled={busy}>
            Discard this session
          </button>
        </div>
      )}
    </Modal>
  );
}
