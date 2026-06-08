import { useEffect, useState } from "react";
import { Bot, CheckCircle2, FlaskConical, GitBranch, Save, ServerCog, ShieldCheck } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api.js";
import { useSettings } from "../hooks/useProject.js";

const emptySettings = {
  models: {
    manager: "",
    developer: "",
    ideologist: "",
    critic: ""
  },
  runtime: {
    parallel_agents: 6,
    auto_relaunch: true,
    max_retries: 5,
    agent_step_delay_ms: 900,
    token_policy: "unlimited"
  },
  github: {
    default_repo: "",
    branch_prefix: "uros/sprint-"
  },
  repo: {
    mode: "none",
    local_path: "",
    github_repo: "",
    default_branch: "main",
    branch_prefix: "uros/sprint-",
    protected_paths: ["kernel/", "boot/", "device/", "vendor/", ".github/workflows/"],
    require_clean_tree: true,
    ownership_rules: [],
    enforce_ownership: "conflicts_only"
  },
  secrets: {}
};

function StatusFlag({ active, label }) {
  return (
    <span className={`settings-flag ${active ? "ok" : "idle"}`}>
      <CheckCircle2 size={14} />
      {label}
    </span>
  );
}

function TestResult({ result }) {
  if (!result) return null;

  return (
    <div className="test-results">
      <div className="test-results-header">
        <strong>{result.status}</strong>
        <span>{new Date(result.ts).toLocaleTimeString("ru")}</span>
      </div>
      {result.results.map((item) => (
        <div className={`test-row ${item.status}`} key={item.role}>
          <div>
            <strong>{item.role}</strong>
            <span>{item.provider} · {item.model_used || item.model_requested}</span>
          </div>
          <b>{item.status}</b>
          <p>{item.output || item.error || item.reason}</p>
        </div>
      ))}
    </div>
  );
}

export default function Settings() {
  const settingsQuery = useSettings();
  const [form, setForm] = useState(emptySettings);
  const [testResult, setTestResult] = useState(null);
  const [ownershipText, setOwnershipText] = useState("[]");
  const [ownershipError, setOwnershipError] = useState("");
  const queryClient = useQueryClient();

  useEffect(() => {
    if (settingsQuery.data) {
      setForm(settingsQuery.data);
      setOwnershipText(JSON.stringify(settingsQuery.data.repo?.ownership_rules || [], null, 2));
      setOwnershipError("");
    }
  }, [settingsQuery.data]);

  const saveSettings = useMutation({
    mutationFn: api.updateSettings,
    onSuccess: (settings) => {
      setForm(settings);
      queryClient.invalidateQueries({ queryKey: ["settings"] });
    }
  });

  const testAgents = useMutation({
    mutationFn: api.testAgents,
    onSuccess: setTestResult
  });

  function update(path, value) {
    const [section, key] = path;
    setForm((current) => ({
      ...current,
      [section]: {
        ...(current[section] || {}),
        [key]: value,
        ...(section === "repo" && key === "local_path" && String(value || "").trim() ? { mode: "local" } : {})
      }
    }));
  }

  function submit(event) {
    event.preventDefault();
    let ownershipRules = [];
    try {
      ownershipRules = ownershipText.trim() ? JSON.parse(ownershipText) : [];
    } catch {
      setOwnershipError("Ownership rules must be valid JSON.");
      return;
    }
    setOwnershipError("");
    saveSettings.mutate({
      ...form,
      repo: {
        ...(form.repo || {}),
        ownership_rules: ownershipRules
      }
    });
  }

  return (
    <form className="settings-page" onSubmit={submit}>
      <header className="project-header">
        <div>
          <span className="eyebrow">Control plane</span>
          <h1>Настройки</h1>
        </div>
        <div className="header-actions">
          <button className="secondary-button" type="button" onClick={() => testAgents.mutate()} disabled={testAgents.isPending}>
            <FlaskConical size={16} />
            Test agents
          </button>
          <button className="primary-button" type="submit" disabled={saveSettings.isPending}>
            <Save size={16} />
            Save
          </button>
        </div>
      </header>

      <section className="settings-grid">
        <div className="settings-panel">
          <div className="settings-panel-title">
            <Bot size={18} />
            <h2>Models</h2>
          </div>
          <label>
            Manager
            <input value={form.models.manager} onChange={(event) => update(["models", "manager"], event.target.value)} />
          </label>
          <label>
            Developer
            <input
              value={form.models.developer}
              onChange={(event) => update(["models", "developer"], event.target.value)}
            />
          </label>
          <label>
            Ideologist
            <input
              value={form.models.ideologist}
              onChange={(event) => update(["models", "ideologist"], event.target.value)}
            />
          </label>
          <label>
            Critic
            <input value={form.models.critic} onChange={(event) => update(["models", "critic"], event.target.value)} />
          </label>
        </div>

        <div className="settings-panel">
          <div className="settings-panel-title">
            <ServerCog size={18} />
            <h2>Runtime</h2>
          </div>
          <label>
            Parallel agents
            <input
              type="number"
              min="1"
              value={form.runtime.parallel_agents}
              onChange={(event) => update(["runtime", "parallel_agents"], Number(event.target.value))}
            />
          </label>
          <label>
            Max relaunch retries
            <input
              type="number"
              min="0"
              value={form.runtime.max_retries}
              onChange={(event) => update(["runtime", "max_retries"], Number(event.target.value))}
            />
          </label>
          <label>
            Agent step delay ms
            <input
              type="number"
              min="0"
              value={form.runtime.agent_step_delay_ms}
              onChange={(event) => update(["runtime", "agent_step_delay_ms"], Number(event.target.value))}
            />
          </label>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={form.runtime.auto_relaunch}
              onChange={(event) => update(["runtime", "auto_relaunch"], event.target.checked)}
            />
            Auto relaunch
          </label>
          <div className="settings-flag ok">
            <ShieldCheck size={14} />
            Token caps off
          </div>
        </div>

        <div className="settings-panel">
          <div className="settings-panel-title">
            <GitBranch size={18} />
            <h2>Integrations</h2>
          </div>
          <div className="settings-flags">
            <StatusFlag active={form.secrets?.openai} label="OpenAI" />
            <StatusFlag active={form.secrets?.anthropic} label="Anthropic" />
            <StatusFlag active={form.secrets?.github} label="GitHub token" />
            <StatusFlag active label="urOS Build Lab" />
          </div>
          <label>
            Default GitHub repo
            <input
              value={form.github.default_repo}
              onChange={(event) => update(["github", "default_repo"], event.target.value)}
              placeholder="https://github.com/owner/repo"
            />
          </label>
          <label>
            Branch prefix
            <input value={form.github.branch_prefix} onChange={(event) => update(["github", "branch_prefix"], event.target.value)} />
          </label>
          <label>
            Default local repo
            <input value={form.repo?.local_path || ""} onChange={(event) => update(["repo", "local_path"], event.target.value)} />
          </label>
          <label>
            Protected paths
            <input
              value={(form.repo?.protected_paths || []).join(", ")}
              onChange={(event) =>
                update(
                  ["repo", "protected_paths"],
                  event.target.value.split(",").map((item) => item.trim()).filter(Boolean)
                )
              }
            />
          </label>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={form.repo?.require_clean_tree !== false}
              onChange={(event) => update(["repo", "require_clean_tree"], event.target.checked)}
            />
            Require clean repo
          </label>
          <label>
            Ownership mode
            <select
              value={form.repo?.enforce_ownership || "conflicts_only"}
              onChange={(event) => update(["repo", "enforce_ownership"], event.target.value)}
            >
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
        </div>

        <div className="settings-panel wide">
          <div className="settings-panel-title">
            <FlaskConical size={18} />
            <h2>Agent smoke test</h2>
          </div>
          <TestResult result={testResult} />
          {!testResult ? <div className="empty-state">Нажмите Test agents для быстрой проверки провайдеров.</div> : null}
        </div>
      </section>
    </form>
  );
}
