import { Link } from "react-router-dom";
import type { Project } from "../api";
import Dial from "./Dial";
import {
  formatClock,
  formatHours,
  formatPercent,
  liveSeconds,
  relativeDay,
  runningSeconds,
  splitClock,
} from "../lib/format";
import { useTicker } from "../lib/useTicker";

interface Props {
  project: Project;
  index: number;
  busy: boolean;
  onStart: () => void;
  onStop: () => void;
}

export default function ProjectCard({ project, index, busy, onStart, onStop }: Props) {
  const running = project.running_session !== null;
  useTicker(running);

  const total = liveSeconds(project);
  const hours = total / 3600;
  const percent = Math.min((hours / project.goal_hours) * 100, 100);
  const { hm, sec } = splitClock(total);

  return (
    <article
      className={`card reveal${running ? " running" : ""}${
        project.archived ? " archived" : ""
      }`}
      style={{ "--i": index, "--accent": project.color } as React.CSSProperties}
    >
      <div className="card-head">
        <div style={{ minWidth: 0, flex: 1 }}>
          <Link to={`/projects/${project.id}`} className="card-title">
            {project.name}
          </Link>
          {project.description && <div className="card-desc">{project.description}</div>}
          {project.archived && <div className="badge-archived">Archived</div>}
        </div>
        <Dial percent={percent} live={running} />
      </div>

      <div>
        <div className={`readout${running ? " live" : ""}`}>
          {hm}
          <span className="sec">:{sec}</span>
        </div>
        <div className="readout-note">
          {running ? (
            <>
              <span className="live-dot" />
              <span className="label" style={{ color: "var(--ember)" }}>
                Running {formatClock(runningSeconds(project))}
              </span>
            </>
          ) : (
            <span className="label">
              {project.last_worked_on
                ? `Last worked ${relativeDay(project.last_worked_on)}`
                : "Awaiting first hour"}
            </span>
          )}
        </div>
      </div>

      <div>
        <div className="rail">
          <div
            className={`rail-fill${running ? " live" : ""}`}
            style={{ width: percent > 0 ? `${Math.max(percent, 0.4)}%` : 0 }}
          />
        </div>
        <div className="rail-scale" aria-hidden="true" />
        <div className="rail-meta">
          <span>
            <strong>{formatHours(hours)}</strong> / {formatHours(project.goal_hours, 0)} h
          </span>
          <span className="rail-pct">{formatPercent(percent)}</span>
        </div>
      </div>

      <div className="card-actions">
        {running ? (
          <button className="btn btn-stop" onClick={onStop} disabled={busy}>
            ■ Stop
          </button>
        ) : (
          <button className="btn btn-start" onClick={onStart} disabled={busy}>
            ▶ Start
          </button>
        )}
        {project.current_streak > 0 && (
          <span className="streak">▲ {project.current_streak}d</span>
        )}
        <div className="spacer" />
        <Link to={`/projects/${project.id}`} className="btn btn-ghost btn-sm">
          Detail →
        </Link>
      </div>
    </article>
  );
}
