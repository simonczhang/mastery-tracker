import { useState, type FormEvent } from "react";
import type { Project } from "../api";

/** Aged-metal and pigment tones — they sit inside the instrument, not on top of it. */
const PRESET_COLORS = [
  { hex: "#c9a227", name: "Brass" },
  { hex: "#5f8d7a", name: "Patina" },
  { hex: "#b5502f", name: "Oxide" },
  { hex: "#7b8794", name: "Steel" },
  { hex: "#4a72a8", name: "Indigo" },
  { hex: "#8a5a7d", name: "Plum" },
  { hex: "#77873f", name: "Moss" },
  { hex: "#b9b2a6", name: "Bone" },
];

const GOAL_PRESETS = [100, 1000, 10000];

export interface ProjectFormValues {
  name: string;
  description: string | null;
  goal_hours: number;
  color: string;
}

interface Props {
  initial?: Project;
  submitLabel: string;
  onSubmit: (values: ProjectFormValues) => Promise<void>;
  onCancel: () => void;
}

export default function ProjectForm({ initial, submitLabel, onSubmit, onCancel }: Props) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [goalHours, setGoalHours] = useState(String(initial?.goal_hours ?? 10000));
  const [color, setColor] = useState(initial?.color ?? PRESET_COLORS[0].hex);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const goal = Number(goalHours);
    if (!Number.isFinite(goal) || goal <= 0) {
      setError("Goal hours must be a positive number");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await onSubmit({
        name: name.trim(),
        description: description.trim() || null,
        goal_hours: goal,
        color,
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
        <label htmlFor="p-name">Project or goal</label>
        <input
          id="p-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Learning guitar"
          required
          autoFocus
        />
      </div>

      <div className="field">
        <label htmlFor="p-desc">Why it matters</label>
        <input
          id="p-desc"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Optional — the reason you won't quit"
        />
      </div>

      <div className="field">
        <label htmlFor="p-goal">Hours to mastery</label>
        <input
          id="p-goal"
          type="number"
          min="1"
          step="any"
          value={goalHours}
          onChange={(e) => {
            setGoalHours(e.target.value);
            setError(null);
          }}
          required
        />
        <div className="row" style={{ gap: 6, marginTop: 10 }}>
          {GOAL_PRESETS.map((g) => (
            <button
              type="button"
              key={g}
              className="btn btn-sm"
              style={{
                borderColor: Number(goalHours) === g ? "var(--brass)" : undefined,
                color: Number(goalHours) === g ? "var(--brass-lit)" : undefined,
              }}
              onClick={() => setGoalHours(String(g))}
            >
              {g.toLocaleString()}
            </button>
          ))}
        </div>
        <div className="hint">
          10,000 is the classic mastery number. Lower it for a goal with a nearer horizon.
        </div>
      </div>

      <div className="field">
        <label>Accent</label>
        <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
          {PRESET_COLORS.map((c) => (
            <button
              type="button"
              key={c.hex}
              onClick={() => setColor(c.hex)}
              title={c.name}
              aria-label={c.name}
              aria-pressed={color === c.hex}
              style={{
                width: 30,
                height: 30,
                borderRadius: 2,
                background: c.hex,
                outline: color === c.hex ? "1px solid var(--bone)" : "1px solid transparent",
                outlineOffset: 2,
                transition: "outline-color 0.15s",
              }}
            />
          ))}
        </div>
      </div>

      <div className="row" style={{ justifyContent: "flex-end", marginTop: 26 }}>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={busy}>
          {busy ? "···" : submitLabel}
        </button>
      </div>
    </form>
  );
}
