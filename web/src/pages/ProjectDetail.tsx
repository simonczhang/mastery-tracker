import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, type Project, type ProjectStats, type WorkSession } from "../api";
import { DailyChart, PeriodChart } from "../components/Charts";
import MasteryGrid from "../components/MasteryGrid";
import Modal from "../components/Modal";
import ProjectForm, { type ProjectFormValues } from "../components/ProjectForm";
import SessionEditor from "../components/SessionEditor";
import {
  formatClock,
  formatDate,
  formatDateTime,
  formatDuration,
  formatHours,
  formatPercent,
  liveSeconds,
  parseApiDate,
  runningSeconds,
  splitClock,
} from "../lib/format";
import { useRefreshOnFocus, useTicker } from "../lib/useTicker";

export default function ProjectDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [project, setProject] = useState<Project | null>(null);
  const [stats, setStats] = useState<ProjectStats | null>(null);
  const [sessions, setSessions] = useState<WorkSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editingProject, setEditingProject] = useState(false);
  const [addingSession, setAddingSession] = useState(false);
  const [editingSession, setEditingSession] = useState<WorkSession | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmSession, setConfirmSession] = useState<WorkSession | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [p, s, sess] = await Promise.all([
        api.get<Project>(`/api/projects/${id}`),
        api.get<ProjectStats>(`/api/projects/${id}/stats`),
        api.get<WorkSession[]>(`/api/projects/${id}/sessions?limit=200`),
      ]);
      setProject(p);
      setStats(s);
      setSessions(sess);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useRefreshOnFocus(load);
  useTicker(project?.running_session != null);

  async function toggleTimer(action: "start" | "stop") {
    if (!project) return;
    setBusy(true);
    try {
      await api.post<Project>(`/api/projects/${project.id}/${action}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  async function saveProject(values: ProjectFormValues) {
    if (!project) return;
    await api.patch<Project>(`/api/projects/${project.id}`, values);
    setEditingProject(false);
    await load();
  }

  async function toggleArchive() {
    if (!project) return;
    await api.patch<Project>(`/api/projects/${project.id}`, { archived: !project.archived });
    await load();
  }

  async function deleteProject() {
    if (!project) return;
    await api.del(`/api/projects/${project.id}`);
    navigate("/");
  }

  async function addSession(values: { started_at: string; ended_at: string; note: string | null }) {
    await api.post(`/api/projects/${id}/sessions`, values);
    setAddingSession(false);
    await load();
  }

  async function saveSession(values: {
    started_at: string;
    ended_at: string;
    note: string | null;
  }) {
    if (!editingSession) return;
    await api.patch(`/api/sessions/${editingSession.id}`, values);
    setEditingSession(null);
    await load();
  }

  async function deleteSession(session: WorkSession) {
    await api.del(`/api/sessions/${session.id}`);
    setConfirmSession(null);
    await load();
  }

  if (loading) {
    return (
      <div className="empty" style={{ paddingTop: "30vh" }}>
        <span className="label">Reading the instrument…</span>
      </div>
    );
  }
  if (!project || !stats) {
    return (
      <div className="empty" style={{ paddingTop: "25vh" }}>
        <div className="empty-title">{error ?? "Project not found"}</div>
        <button className="btn btn-ghost" style={{ marginTop: 20 }} onClick={() => navigate("/")}>
          ← All projects
        </button>
      </div>
    );
  }

  const running = project.running_session !== null;
  const total = liveSeconds(project);
  const hours = total / 3600;
  const percent = Math.min((hours / project.goal_hours) * 100, 100);
  const { hm, sec } = splitClock(total);

  return (
    <>
      <section className="masthead" style={{ paddingBottom: 32 }}>
        <div className="masthead-eyebrow reveal" style={{ "--i": 0 } as React.CSSProperties}>
          <button className="label" onClick={() => navigate("/")} style={{ padding: 0 }}>
            ← All projects
          </button>
          {project.archived && (
            <>
              <span className="label" style={{ color: "var(--line-2)" }}>
                /
              </span>
              <span className="label">Archived</span>
            </>
          )}
        </div>

        <div className="row-between" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
          <h1 className="reveal" style={{ "--i": 1 } as React.CSSProperties}>
            {project.name}
          </h1>
          <div className="row reveal" style={{ "--i": 2 } as React.CSSProperties}>
            <button className="btn btn-ghost btn-sm" onClick={() => setEditingProject(true)}>
              Edit
            </button>
            <button className="btn btn-ghost btn-sm" onClick={toggleArchive}>
              {project.archived ? "Unarchive" : "Archive"}
            </button>
          </div>
        </div>

        {project.description && (
          <p className="masthead-note reveal" style={{ "--i": 3 } as React.CSSProperties}>
            {project.description}
          </p>
        )}
      </section>

      {error && (
        <div className="error" style={{ marginTop: 24 }}>
          {error}
        </div>
      )}

      {/* ── the readout ── */}
      <div
        className="panel reveal"
        style={
          { "--i": 4, "--accent": project.color, marginTop: 32, padding: 32 } as React.CSSProperties
        }
      >
        <div className="row-between" style={{ flexWrap: "wrap", gap: 24 }}>
          <div>
            <div className="label" style={{ marginBottom: 14 }}>
              {running ? "Counting now" : "Total banked"}
            </div>
            <div className={`readout readout-xl${running ? " live" : ""}`}>
              {hm}
              <span className="sec">:{sec}</span>
            </div>
            <div className="readout-note">
              {running ? (
                <>
                  <span className="live-dot" />
                  <span className="label" style={{ color: "var(--ember)" }}>
                    This session {formatClock(runningSeconds(project))}
                  </span>
                </>
              ) : (
                <span className="label">
                  {formatHours(stats.remaining_hours)} hours remain to mastery
                </span>
              )}
            </div>
          </div>

          <button
            className={`btn btn-lg ${running ? "btn-stop" : "btn-start"}`}
            onClick={() => toggleTimer(running ? "stop" : "start")}
            disabled={busy}
          >
            {running ? "■ Stop timer" : "▶ Start timer"}
          </button>
        </div>

        <div style={{ marginTop: 32 }}>
          <div className="rail">
            <div
              className={`rail-fill${running ? " live" : ""}`}
              style={{ width: percent > 0 ? `${Math.max(percent, 0.4)}%` : 0 }}
            />
          </div>
          <div className="rail-scale" aria-hidden="true" />
          <div className="rail-meta">
            <span>
              <strong>{formatHours(hours)}</strong> / {formatHours(project.goal_hours, 0)} hours
            </span>
            <span className="rail-pct">{formatPercent(percent)}</span>
          </div>
        </div>
      </div>

      <div className="gauges" style={{ marginTop: 18 }}>
        <Gauge value={String(stats.current_streak)} unit="d" label="Streak" hot={running} />
        <Gauge value={String(stats.longest_streak)} unit="d" label="Record" />
        <Gauge value={String(stats.days_active)} unit="" label="Days worked" />
        <Gauge value={formatHours(stats.avg_hours_per_active_day)} unit="h" label="Avg / day" />
        <Gauge value={String(stats.session_count)} unit="" label="Sessions" />
      </div>

      {/* ── the monument ── */}
      <div className="plate">
        <span className="plate-index">01</span>
        <span className="plate-title">The territory</span>
        <span className="plate-rule" />
      </div>
      <div className="panel">
        <MasteryGrid hours={hours} goalHours={project.goal_hours} color={project.color} />
      </div>

      {/* ── pace ── */}
      <div className="plate">
        <span className="plate-index">02</span>
        <span className="plate-title">Pace</span>
        <span className="plate-rule" />
      </div>
      <div className="panel">
        {stats.avg_hours_per_day_recent > 0 ? (
          <p className="prose" style={{ margin: 0, maxWidth: "62ch" }}>
            You're averaging{" "}
            <strong className="brass">{formatHours(stats.avg_hours_per_day_recent, 2)} hours a day</strong>{" "}
            over the last 30 days.
            {stats.remaining_hours > 0 && stats.projected_completion_date ? (
              <>
                {" "}
                Hold that and you reach {formatHours(project.goal_hours, 0)} hours around{" "}
                <strong className="brass">{formatDate(stats.projected_completion_date)}</strong>
                {stats.years_to_goal_at_current_pace !== null && (
                  <> — roughly {stats.years_to_goal_at_current_pace} years out.</>
                )}{" "}
                Add an hour a day and that date moves years closer.
              </>
            ) : (
              <> You've cleared the goal. That's mastery earned, not given.</>
            )}
          </p>
        ) : (
          <p className="prose" style={{ margin: 0 }}>
            Nothing logged in the last 30 days. The clock doesn't run itself — start a timer.
          </p>
        )}
      </div>

      {/* ── milestones ── */}
      <div className="plate">
        <span className="plate-index">03</span>
        <span className="plate-title">Milestones</span>
        <span className="plate-rule" />
      </div>
      <div className="panel">
        <div className="milestones">
          {stats.milestones.map((m) => (
            <div
              key={m.hours}
              className={`milestone${m.reached ? " reached" : ""}`}
              title={m.reached_at ? `Reached ${formatDate(m.reached_at)}` : "Not yet reached"}
            >
              {m.reached ? "✓ " : ""}
              {formatHours(m.hours, 0)} h
            </div>
          ))}
        </div>
      </div>

      {/* ── charts ── */}
      <div className="plate">
        <span className="plate-index">04</span>
        <span className="plate-title">Cadence</span>
        <span className="plate-rule" />
      </div>

      <div className="chart-panel">
        <div className="chart-head">
          <span className="label">Last 90 days</span>
          <span className="label">Hours / day</span>
        </div>
        <DailyChart data={stats.daily} color={project.color} />
      </div>

      <div className="chart-panel">
        <div className="chart-head">
          <span className="label">By week</span>
          <span className="label">Hours / week</span>
        </div>
        <PeriodChart
          data={stats.weekly}
          color={project.color}
          formatLabel={(p) =>
            parseApiDate(p).toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
            })
          }
        />
      </div>

      <div className="chart-panel">
        <div className="chart-head">
          <span className="label">By month</span>
          <span className="label">Hours / month</span>
        </div>
        <PeriodChart
          data={stats.monthly}
          color={project.color}
          formatLabel={(p) =>
            parseApiDate(`${p}-01`).toLocaleDateString(undefined, {
              month: "short",
              year: "2-digit",
            })
          }
        />
      </div>

      {/* ── ledger ── */}
      <div className="plate">
        <span className="plate-index">05</span>
        <span className="plate-title">Ledger</span>
        <span className="plate-rule" />
        <button className="btn btn-sm" onClick={() => setAddingSession(true)}>
          + Log time
        </button>
      </div>

      <div className="table-wrap">
        {sessions.length === 0 ? (
          <div className="empty" style={{ padding: 56 }}>
            <span className="label">No sessions recorded</span>
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Started</th>
                <th>Duration</th>
                <th>Note</th>
                <th style={{ width: 1 }} />
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td className="mono">{formatDateTime(s.started_at)}</td>
                  <td className="mono">
                    {s.ended_at === null ? (
                      <span className="tag-live">
                        <span className="live-dot" />
                        Running
                      </span>
                    ) : (
                      formatDuration(s.duration_seconds ?? 0)
                    )}
                  </td>
                  <td className="muted">{s.note ?? "—"}</td>
                  <td>
                    <div className="row" style={{ gap: 4, justifyContent: "flex-end" }}>
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={() => setEditingSession(s)}
                        disabled={s.ended_at === null}
                        title={s.ended_at === null ? "Stop the timer before editing" : "Edit"}
                      >
                        Edit
                      </button>
                      <button
                        className="btn btn-ghost btn-sm"
                        style={{ color: "var(--danger)" }}
                        onClick={() => setConfirmSession(s)}
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div style={{ marginTop: 56 }}>
        <button className="btn btn-danger btn-sm" onClick={() => setConfirmDelete(true)}>
          Delete this project
        </button>
      </div>

      {editingProject && (
        <Modal eyebrow="Edit" title={project.name} onClose={() => setEditingProject(false)}>
          <ProjectForm
            initial={project}
            submitLabel="Save"
            onSubmit={saveProject}
            onCancel={() => setEditingProject(false)}
          />
        </Modal>
      )}

      {addingSession && (
        <Modal
          eyebrow="Manual entry"
          title="Log time you already put in"
          onClose={() => setAddingSession(false)}
        >
          <SessionEditor onSubmit={addSession} onCancel={() => setAddingSession(false)} />
        </Modal>
      )}

      {editingSession && (
        <Modal eyebrow="Amend" title="Edit session" onClose={() => setEditingSession(null)}>
          <SessionEditor
            initial={editingSession}
            onSubmit={saveSession}
            onCancel={() => setEditingSession(null)}
          />
        </Modal>
      )}

      {confirmSession && (
        <Modal
          eyebrow="Irreversible"
          title="Delete this session?"
          onClose={() => setConfirmSession(null)}
        >
          <p className="prose">
            This removes{" "}
            <strong className="brass">
              {formatDuration(confirmSession.duration_seconds ?? 0)}
            </strong>{" "}
            logged on {formatDateTime(confirmSession.started_at)}. It cannot be undone.
          </p>
          <div className="row" style={{ justifyContent: "flex-end", marginTop: 26 }}>
            <button className="btn btn-ghost" onClick={() => setConfirmSession(null)}>
              Keep it
            </button>
            <button className="btn btn-danger" onClick={() => deleteSession(confirmSession)}>
              Delete
            </button>
          </div>
        </Modal>
      )}

      {confirmDelete && (
        <Modal eyebrow="Irreversible" title="Delete this project?" onClose={() => setConfirmDelete(false)}>
          <p className="prose">
            This erases <strong style={{ color: "var(--bone)" }}>{project.name}</strong> and{" "}
            {stats.session_count === 1 ? "its 1 session" : `all ${stats.session_count} sessions`} —{" "}
            <strong className="brass">{formatHours(stats.total_hours)} hours</strong> of proof
            that you showed up. It cannot be undone.
          </p>
          <div className="row" style={{ justifyContent: "flex-end", marginTop: 26 }}>
            <button className="btn btn-ghost" onClick={() => setConfirmDelete(false)}>
              Keep it
            </button>
            <button className="btn btn-danger" onClick={deleteProject}>
              Delete forever
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function Gauge({
  value,
  unit,
  label,
  hot,
}: {
  value: string;
  unit: string;
  label: string;
  hot?: boolean;
}) {
  return (
    <div className={`gauge${hot ? " is-hot" : ""}`}>
      <div className="gauge-value">
        {value}
        {unit && <span className="unit">{unit}</span>}
      </div>
      <div className="label">{label}</div>
    </div>
  );
}
