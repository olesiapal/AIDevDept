import { useEffect, useState } from "react";
import { Archive, BookOpen, CheckCircle2, GitBranch, Pause, RefreshCw, Rocket, Save } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api.js";
import { useWebSocket } from "../hooks/useWebSocket.js";
import {
  useAgents,
  useGitHubStatus,
  useMemory,
  useProject,
  useProjectMutation,
  useRelease,
  useRepoStatus,
  useVisualBaselines
} from "../hooks/useProject.js";
import { getActiveSprint, getLatestCompletedSprint } from "../hooks/useSprint.js";
import AutoAcceptToggle from "../components/AutoAcceptToggle.jsx";
import ChatWithManager from "../components/ChatWithManager.jsx";
import GitHubStatus from "../components/GitHubStatus.jsx";
import IdeaList from "../components/IdeaList.jsx";
import SprintBoard from "../components/SprintBoard.jsx";

const emptyRepo = {
  mode: "none",
  local_path: "",
  github_repo: "",
  default_branch: "main",
  branch_prefix: "uros/sprint-",
  protected_paths: ["kernel/", "boot/", "device/", "vendor/", ".github/workflows/"],
  require_clean_tree: true,
  ownership_rules: [],
  enforce_ownership: "conflicts_only"
};

function RepoPanel({ project, status, agents }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ ...emptyRepo, ...(project.repo || {}) });
  const [ownershipText, setOwnershipText] = useState("[]");
  const [ownershipError, setOwnershipError] = useState("");
  const latestRepoPackage = [...(agents || [])]
    .reverse()
    .map((agent) => agent.result?.repo)
    .find(Boolean);

  useEffect(() => {
    setForm({ ...emptyRepo, ...(project.repo || {}) });
    setOwnershipText(JSON.stringify(project.repo?.ownership_rules || [], null, 2));
    setOwnershipError("");
  }, [project.repo]);

  const connectRepo = useMutation({
    mutationFn: () => {
      let ownershipRules = [];
      try {
        ownershipRules = ownershipText.trim() ? JSON.parse(ownershipText) : [];
      } catch {
        setOwnershipError("Ownership rules must be valid JSON.");
        throw new Error("Ownership rules must be valid JSON.");
      }
      setOwnershipError("");
      return api.connectRepo(project.id, {
        repo: {
          ...form,
          ownership_rules: ownershipRules,
          mode: form.local_path?.trim() ? "local" : form.mode
        }
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["project", project.id] });
      queryClient.invalidateQueries({ queryKey: ["repo-status", project.id] });
    }
  });

  function update(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  return (
    <section className="ops-panel">
      <div className="settings-panel-title">
        <GitBranch size={18} />
        <h2>Repo</h2>
      </div>
      <div className={`readiness ${status?.blocked ? "blocked" : status?.configured ? "ready" : "attention"}`}>
        {status?.blocked ? "blocked" : status?.configured ? status.reason || "configured" : "not configured"}
      </div>
      <label>
        Local path
        <input value={form.local_path} onChange={(event) => update("local_path", event.target.value)} placeholder="/path/to/repo" />
      </label>
      <label>
        Branch prefix
        <input value={form.branch_prefix} onChange={(event) => update("branch_prefix", event.target.value)} />
      </label>
      <label>
        Protected paths
        <input
          value={(form.protected_paths || []).join(", ")}
          onChange={(event) => update("protected_paths", event.target.value.split(",").map((item) => item.trim()).filter(Boolean))}
        />
      </label>
      <label>
        Ownership mode
        <select value={form.enforce_ownership} onChange={(event) => update("enforce_ownership", event.target.value)}>
          <option value="conflicts_only">conflicts_only</option>
          <option value="strict">strict</option>
          <option value="off">off</option>
        </select>
      </label>
      <label>
        Ownership rules JSON
        <textarea
          rows={5}
          value={ownershipText}
          onChange={(event) => setOwnershipText(event.target.value)}
          spellCheck="false"
        />
      </label>
      {ownershipError ? <div className="readiness blocked">{ownershipError}</div> : null}
      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={form.require_clean_tree}
          onChange={(event) => update("require_clean_tree", event.target.checked)}
        />
        Require clean tree
      </label>
      <button className="secondary-button" type="button" onClick={() => connectRepo.mutate()} disabled={connectRepo.isPending}>
        <Save size={16} />
        Save repo
      </button>
      {latestRepoPackage?.temp_clone ? (
        <div className="ops-list">
          <div className="ops-row">
            <strong>Temp clone {latestRepoPackage.temp_clone.status}</strong>
            <span>target mutated: no · {latestRepoPackage.temp_clone.diff_files?.length || 0} diff file(s)</span>
            <p>{latestRepoPackage.temp_clone.reason}</p>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function MemoryPanel({ memory }) {
  const entries = memory?.entries || [];
  return (
    <section className="ops-panel">
      <div className="settings-panel-title">
        <BookOpen size={18} />
        <h2>Memory</h2>
      </div>
      {entries.length ? (
        <div className="ops-list">
          {entries.slice(0, 5).map((entry) => (
            <div className="ops-row" key={entry.path}>
              <strong>{entry.title}</strong>
              <span>{entry.type} · {entry.path}</span>
              <p>{entry.preview}</p>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-state">ADR и проектная память появятся после следующего v3.1 sprint.</div>
      )}
    </section>
  );
}

function ReleasePanel({ projectId, sprintId, release, baselines }) {
  const queryClient = useQueryClient();
  const releases = release?.releases || [];
  const acceptMutation = useMutation({
    mutationFn: () => api.acceptJob(projectId, sprintId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["release", projectId, sprintId] });
      queryClient.invalidateQueries({ queryKey: ["visual-baselines", projectId] });
      queryClient.invalidateQueries({ queryKey: ["project", projectId] });
    }
  });
  return (
    <section className="ops-panel">
      <div className="settings-panel-title">
        <Rocket size={18} />
        <h2>Release Evidence</h2>
      </div>
      <div className={`readiness ${release?.ready_for_human_accept ? "ready" : "attention"}`}>
        {release ? `${release.status} · ${releases.length}/${release.stage_count} release(s)` : "waiting"}
      </div>
      <button
        className="secondary-button"
        type="button"
        onClick={() => acceptMutation.mutate()}
        disabled={!release?.ready_for_human_accept || !sprintId || acceptMutation.isPending}
      >
        <CheckCircle2 size={16} />
        Accept sprint
      </button>
      <div className="readiness attention">{baselines?.entries?.length || 0} visual baseline(s)</div>
      {releases.length ? (
        <div className="ops-list">
          {releases.slice(0, 5).map((item) => (
            <div className="ops-row" key={`${item.agent_id}-${item.created_at}`}>
              <strong>{item.agent_id} · {item.status}</strong>
              <span>
                score {item.quality_score} · temp clone {item.repo?.temp_clone_applied ? "applied" : "skipped"} · hardware{" "}
                {item.device_gate?.hardware_deploy}
              </span>
              <p>{item.rollback?.strategy}</p>
            </div>
          ))}
        </div>
      ) : (
        <div className="empty-state">Release manifest пока не создан.</div>
      )}
    </section>
  );
}

function CiPanel({ agents }) {
  const matrices = agents.map((agent) => agent.result?.ci_matrix).filter(Boolean);
  const pass = matrices.filter((matrix) => matrix.status === "pass").length;
  return (
    <section className="ops-panel">
      <div className="settings-panel-title">
        <Archive size={18} />
        <h2>CI Matrix</h2>
      </div>
      <div className={`readiness ${matrices.length && pass === matrices.length ? "ready" : "attention"}`}>
        {matrices.length ? `${pass}/${matrices.length} pass` : "waiting"}
      </div>
      <div className="ops-list">
        {matrices.slice(0, 5).map((matrix, index) => (
          <div className="ops-row" key={`${matrix.created_at}-${index}`}>
            <strong>{matrix.status}</strong>
            <span>{matrix.checks?.length || 0} checks · {matrix.blocking_failures?.length || 0} blocking</span>
          </div>
        ))}
      </div>
    </section>
  );
}

export default function ProjectView({ projectId }) {
  useWebSocket(projectId);
  const queryClient = useQueryClient();

  const projectQuery = useProject(projectId);
  const agentsQuery = useAgents(projectId);
  const githubQuery = useGitHubStatus(projectId);
  const repoQuery = useRepoStatus(projectId);
  const memoryQuery = useMemory(projectId);
  const visualBaselinesQuery = useVisualBaselines(projectId);
  const pauseMutation = useProjectMutation(projectId, () => api.pause(projectId));
  const project = projectQuery.data;
  const activeSprint = getActiveSprint(project);
  const latestCompletedSprint = getLatestCompletedSprint(project);
  const releaseSprintId = activeSprint?.sprint_id || latestCompletedSprint?.sprint_id;
  const releaseQuery = useRelease(projectId, releaseSprintId);

  if (projectQuery.isLoading) {
    return <div className="empty-main">Загрузка проекта...</div>;
  }

  if (projectQuery.isError) {
    return <div className="empty-main">Не удалось открыть проект.</div>;
  }

  const agents = agentsQuery.data || [];

  return (
    <div className="project-view">
      <header className="project-header">
        <div>
          <div className="eyebrow">{activeSprint ? `${activeSprint.sprint_id} активен` : "Готов к задаче"}</div>
          <h1>{project.name}</h1>
        </div>
        <div className="header-actions">
          <GitHubStatus project={project} status={githubQuery.data} />
          <AutoAcceptToggle project={project} />
          <button className="secondary-button" type="button" onClick={() => pauseMutation.mutate()}>
            <Pause size={16} />
            Пауза
          </button>
          <button
            className="icon-button"
            type="button"
            onClick={() => {
              projectQuery.refetch();
              queryClient.invalidateQueries({ queryKey: ["agents", projectId] });
              queryClient.invalidateQueries({ queryKey: ["github-status", projectId] });
              queryClient.invalidateQueries({ queryKey: ["repo-status", projectId] });
              queryClient.invalidateQueries({ queryKey: ["memory", projectId] });
              queryClient.invalidateQueries({ queryKey: ["visual-baselines", projectId] });
            }}
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </header>

      <section className="work-grid">
        <ChatWithManager project={project} />
        <SprintBoard project={project} agents={agents} loading={agentsQuery.isLoading} />
      </section>

      <section className="ops-grid">
        <RepoPanel project={project} status={repoQuery.data} agents={agents} />
        <CiPanel agents={agents} />
        <ReleasePanel
          projectId={projectId}
          sprintId={releaseSprintId}
          release={releaseQuery.data}
          baselines={visualBaselinesQuery.data}
        />
        <MemoryPanel memory={memoryQuery.data} />
      </section>

      <IdeaList sprint={latestCompletedSprint} />
    </div>
  );
}
