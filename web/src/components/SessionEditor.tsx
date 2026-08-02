import { useState, type FormEvent } from "react";
import type { WorkSession } from "../api";
import { isoToLocalInput, localInputToIso } from "../lib/format";

interface Props {
  initial?: WorkSession;
  onSubmit: (values: { started_at: string; ended_at: string; note: string | null }) => Promise<void>;
  onCancel: () => void;
}

function defaultStart(): string {
  const d = new Date();
  d.setHours(d.getHours() - 1);
  return isoToLocalInput(d.toISOString());
}

export default function SessionEditor({ initial, onSubmit, onCancel }: Props) {
  const [start, setStart] = useState(
    initial ? isoToLocalInput(initial.started_at) : defaultStart(),
  );
  const [end, setEnd] = useState(
    initial?.ended_at
      ? isoToLocalInput(initial.ended_at)
      : isoToLocalInput(new Date().toISOString()),
  );
  const [note, setNote] = useState(initial?.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Editing the times means the previous complaint no longer applies.
  const clearError = () => setError(null);

  const durationLabel = (() => {
    const ms = new Date(end).getTime() - new Date(start).getTime();
    if (!Number.isFinite(ms) || ms <= 0) return null;
    const mins = Math.round(ms / 60000);
    const h = Math.floor(mins / 60);
    return h > 0 ? `${h}h ${mins % 60}m` : `${mins}m`;
  })();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (new Date(end) <= new Date(start)) {
      setError("End time must be after the start time");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await onSubmit({
        started_at: localInputToIso(start),
        ended_at: localInputToIso(end),
        note: note.trim() || null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      {error && <div className="error">{error}</div>}

      <div className="field">
        <label htmlFor="s-start">Started</label>
        <input
          id="s-start"
          type="datetime-local"
          value={start}
          onChange={(e) => {
            setStart(e.target.value);
            clearError();
          }}
          required
        />
      </div>

      <div className="field">
        <label htmlFor="s-end">Ended</label>
        <input
          id="s-end"
          type="datetime-local"
          value={end}
          onChange={(e) => {
            setEnd(e.target.value);
            clearError();
          }}
          required
        />
      </div>

      <div className="field">
        <label htmlFor="s-note">Note (optional)</label>
        <input
          id="s-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Optional — what did you work on?"
        />
      </div>

      {durationLabel && (
        <div className="row" style={{ gap: 10 }}>
          <span className="label">Duration</span>
          <span
            className="data"
            style={{ fontSize: 16, fontWeight: 600, color: "var(--brass-lit)" }}
          >
            {durationLabel}
          </span>
        </div>
      )}

      <div className="row" style={{ justifyContent: "flex-end", marginTop: 26 }}>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={busy}>
          {busy ? "···" : "Save"}
        </button>
      </div>
    </form>
  );
}
