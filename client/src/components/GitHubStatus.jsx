import { ExternalLink, GitBranch, PlugZap, X } from "lucide-react";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api.js";
import { useProjectMutation } from "../hooks/useProject.js";

export default function GitHubStatus({ project, status }) {
  const [open, setOpen] = useState(false);
  const [repo, setRepo] = useState(project.github_repo || "");
  const [branchPrefix, setBranchPrefix] = useState(project.github_branch_prefix || "uros/sprint-");
  const queryClient = useQueryClient();
  const connected = Boolean(status?.connected);
  const configured = Boolean(status?.configured || project.github_repo);
  const label = connected ? `${status.owner}/${status.repo}` : configured ? "Repo set" : "Connect GitHub";
  const connect = useProjectMutation(project.id, (payload) => api.connectGitHub(project.id, payload));

  async function submit(event) {
    event.preventDefault();
    await connect.mutateAsync({
      github_repo: repo,
      github_branch_prefix: branchPrefix
    });
    queryClient.invalidateQueries({ queryKey: ["github-status", project.id] });
    setOpen(false);
  }

  return (
    <>
      <button
        className={`status-pill status-button ${connected ? "ok" : configured ? "warn" : "idle"}`}
        type="button"
        onClick={() => setOpen(true)}
      >
        <GitBranch size={15} />
        <span>{label}</span>
      </button>

      {open ? (
        <div className="modal-backdrop">
          <form className="modal github-modal" onSubmit={submit}>
            <div className="modal-header">
              <div>
                <span className="eyebrow">GitHub</span>
                <h2>Repository</h2>
              </div>
              <button className="icon-button" type="button" onClick={() => setOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <div className={`integration-banner ${connected ? "ok" : configured ? "warn" : "idle"}`}>
              <GitBranch size={17} />
              <div>
                <strong>{connected ? "Connected" : configured ? "Configured" : "Not configured"}</strong>
                <span>{status?.reason || status?.html_url || project.github_repo || "No repository URL"}</span>
              </div>
            </div>

            <label>
              Repository URL
              <input
                value={repo}
                onChange={(event) => setRepo(event.target.value)}
                placeholder="https://github.com/owner/repo"
              />
            </label>
            <label>
              Sprint branch prefix
              <input value={branchPrefix} onChange={(event) => setBranchPrefix(event.target.value)} />
            </label>

            <div className="modal-actions">
              {status?.html_url ? (
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => window.open(status.html_url, "_blank", "noopener,noreferrer")}
                >
                  <ExternalLink size={16} />
                  Open
                </button>
              ) : null}
              <button className="primary-button" type="submit" disabled={connect.isPending}>
                <PlugZap size={16} />
                Connect
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </>
  );
}
