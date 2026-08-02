import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type OverviewStats, type Project } from "../api";
import ProjectCard from "../components/ProjectCard";
import ProjectForm, { type ProjectFormValues } from "../components/ProjectForm";
import Modal from "../components/Modal";
import StrayTimer, { findStrays } from "../components/StrayTimer";
import { DailyByProjectChart } from "../components/Charts";
import { useAuth } from "../auth";
import { formatHours } from "../lib/format";
import { useHeartbeat } from "../lib/useHeartbeat";
import { useRefreshOnFocus } from "../lib/useTicker";

export default function Dashboard() {
  const { user } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [stats, setStats] = useState<OverviewStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const load = useCallback(async () => {
    try {
      const [p, s] = await Promise.all([
        api.get<Project[]>("/api/projects?include_archived=true"),
        api.get<OverviewStats>("/api/stats/overview"),
      ]);
      setProjects(p);
      setStats(s);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useRefreshOnFocus(load);

  const anyRunning = projects.some((p) => p.running_session);
  useEffect(() => {
    if (!anyRunning) return;
    const id = setInterval(() => void load(), 30_000);
    return () => clearInterval(id);
  }, [anyRunning, load]);

  // Vouch for the running timers while this tab is watching them.
  useHeartbeat(anyRunning);

  // One prompt at a time — several forgotten timers are answered in turn.
  const strays = useMemo(() => findStrays(projects), [projects]);

  const replaceProject = (updated: Project) =>
    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));

  async function toggleTimer(project: Project, action: "start" | "stop") {
    setBusyId(project.id);
    try {
      const updated = await api.post<Project>(`/api/projects/${project.id}/${action}`);
      replaceProject(updated);
      setError(null);
      void api.get<OverviewStats>("/api/stats/overview").then(setStats).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed");
      void load();
    } finally {
      setBusyId(null);
    }
  }

  async function createProject(values: ProjectFormValues) {
    const created = await api.post<Project>("/api/projects", values);
    setProjects((prev) => [...prev, created]);
    setCreating(false);
  }

  const visible = useMemo(
    () => (showArchived ? projects : projects.filter((p) => !p.archived)),
    [projects, showArchived],
  );

  const celebrating = useMemo(
    () => projects.find((p) => p.pending_milestone !== null),
    [projects],
  );

  async function dismissCelebration(project: Project) {
    const updated = await api.post<Project>(`/api/projects/${project.id}/celebrate`, {
      milestone_hours: project.pending_milestone,
    });
    replaceProject(updated);
  }

  if (loading) {
    return (
      <div className="empty" style={{ paddingTop: "30vh" }}>
        <span className="label">Reading the instrument…</span>
      </div>
    );
  }

  const runningCount = projects.filter((p) => p.running_session).length;
  const archivedCount = projects.filter((p) => p.archived).length;

  return (
    <>
      <section className="masthead">
        <div className="masthead-eyebrow reveal" style={{ "--i": 0 } as React.CSSProperties}>
          <span className="label">{stamp()}</span>
          <span className="label" style={{ color: "var(--line-2)" }}>
            /
          </span>
          <span className="label" style={{ color: runningCount ? "var(--ember)" : undefined }}>
            {runningCount
              ? `${runningCount} timer${runningCount === 1 ? "" : "s"} running`
              : "All timers idle"}
          </span>
        </div>

        <h1 className="reveal" style={{ "--i": 1 } as React.CSSProperties}>
          {greeting()}, <em>{user?.display_name.split(" ")[0]}</em>
        </h1>

        <p className="masthead-note reveal" style={{ "--i": 2 } as React.CSSProperties}>
          {stats && stats.total_hours > 0 ? (
            <>
              You've banked <strong style={{ color: "var(--bone)" }}>
                {formatHours(stats.total_hours)} hours
              </strong>{" "}
              of deliberate practice. It compounds. Keep the clock running.
            </>
          ) : (
            <>Every master has a first hour that looks exactly like yours. Start a timer.</>
          )}
        </p>
      </section>

      {stats && (
        <div
          className="gauges reveal"
          style={{ "--i": 3, marginTop: 32 } as React.CSSProperties}
        >
          <Gauge value={formatHours(stats.today_hours)} unit="h" label="Today" hot={runningCount > 0} />
          <Gauge value={formatHours(stats.week_hours)} unit="h" label="This week" />
          <Gauge value={formatHours(stats.total_hours)} unit="h" label="All time" brass />
          <Gauge value={String(stats.current_streak)} unit="d" label="Streak" brass={stats.current_streak > 0} />
          <Gauge value={String(stats.longest_streak)} unit="d" label="Record" />
        </div>
      )}

      {error && (
        <div className="error" style={{ marginTop: 24 }}>
          {error}
        </div>
      )}

      <div className="plate">
        <span className="plate-index">01</span>
        <span className="plate-title">Projects</span>
        <span className="plate-rule" />
        <button className="btn btn-ghost btn-sm" onClick={() => setShowArchived((v) => !v)}>
          {showArchived ? "Hide archived" : "Archived"}
        </button>
        <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
          + New
        </button>
      </div>

      {visible.length === 0 ? (
        <div className="panel empty">
          <div className="empty-mark">◆</div>
          {projects.length === 0 ? (
            <>
              <div className="empty-title">Nothing being counted</div>
              <p className="prose" style={{ maxWidth: "40ch", margin: "0 auto" }}>
                Create a project for each goal you refuse to quit on. One timer, ten thousand
                hours.
              </p>
              <button
                className="btn btn-primary btn-lg"
                style={{ marginTop: 28 }}
                onClick={() => setCreating(true)}
              >
                Create the first
              </button>
            </>
          ) : (
            <>
              <div className="empty-title">Everything is archived</div>
              <p className="prose" style={{ maxWidth: "44ch", margin: "0 auto" }}>
                {archivedCount === 1 ? "1 project is" : archivedCount + " projects are"} put away.
                Nothing is being counted right now.
              </p>
              <button
                className="btn btn-lg"
                style={{ marginTop: 28 }}
                onClick={() => setShowArchived(true)}
              >
                Show archived
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="grid">
          {visible.map((p, i) => (
            <ProjectCard
              key={p.id}
              project={p}
              index={i}
              busy={busyId === p.id}
              onStart={() => toggleTimer(p, "start")}
              onStop={() => toggleTimer(p, "stop")}
            />
          ))}
        </div>
      )}

      {stats && projects.length > 0 && (
        <>
          <div className="plate">
            <span className="plate-index">02</span>
            <span className="plate-title">Daily practice</span>
            <span className="plate-rule" />
            <span className="label">Minutes / day, last 30</span>
          </div>
          <div className="chart-panel">
            <DailyByProjectChart
              data={stats.daily_by_project}
              projects={stats.per_project}
            />
          </div>
        </>
      )}

      {creating && (
        <Modal eyebrow="New project" title="What are you mastering?" onClose={() => setCreating(false)}>
          <ProjectForm
            submitLabel="Create"
            onSubmit={createProject}
            onCancel={() => setCreating(false)}
          />
        </Modal>
      )}

      {strays.length > 0 && (
        <StrayTimer key={strays[0].project.id} stray={strays[0]} onResolved={load} />
      )}

      {celebrating && (
        <>
          {/* The banner is fixed to the viewport, so without this the last row of
              cards sits underneath it with its Start button unreachable. */}
          <div className="celebration-spacer" aria-hidden="true" />
          <div className="celebration" role="status">
            <div>
              <div className="celebration-label">Milestone reached</div>
              <div className="celebration-text">
                {formatHours(celebrating.pending_milestone!, 0)} hours on {celebrating.name}
              </div>
            </div>
            <button onClick={() => dismissCelebration(celebrating)}>Onward</button>
          </div>
        </>
      )}
    </>
  );
}

function Gauge({
  value,
  unit,
  label,
  hot,
  brass,
}: {
  value: string;
  unit: string;
  label: string;
  hot?: boolean;
  brass?: boolean;
}) {
  return (
    <div className={`gauge${hot ? " is-hot" : ""}${brass && !hot ? " is-brass" : ""}`}>
      <div className="gauge-value">
        {value}
        <span className="unit">{unit}</span>
      </div>
      <div className="label">{label}</div>
    </div>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return "Still up";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

function stamp(): string {
  return new Date()
    .toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })
    .toUpperCase();
}
