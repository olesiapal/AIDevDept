import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Loader2, RotateCw } from "lucide-react";
import { useState } from "react";
import { api } from "../api.js";
import { useProjectMutation } from "../hooks/useProject.js";
import AgentLog from "./AgentLog.jsx";

const STATUS_ICON = {
  done: CheckCircle2,
  working: Loader2,
  blocked: AlertTriangle,
  crashed: AlertTriangle
};

export default function AgentCard({ projectId, agent }) {
  const [open, setOpen] = useState(agent.status === "working");
  const relaunch = useProjectMutation(projectId, () => api.relaunchAgent(projectId, agent.agent_id));
  const Icon = STATUS_ICON[agent.status] || Loader2;
  const ExpandIcon = open ? ChevronDown : ChevronRight;

  return (
    <article className={`agent-row ${agent.status}`}>
      <button className="agent-main" type="button" onClick={() => setOpen(!open)}>
        <ExpandIcon size={16} />
        <Icon className={agent.status === "working" ? "spin" : ""} size={17} />
        <div>
          <strong>{agent.agent_id} · {agent.title}</strong>
          <span>{agent.stack}</span>
        </div>
        <i>{agent.status}</i>
      </button>

      {open ? (
        <AgentLog
          progress={agent.progress}
          result={agent.result || agent.pipeline ? { ...(agent.result || {}), pipeline: agent.pipeline } : null}
        />
      ) : null}

      {agent.status === "blocked" || agent.status === "crashed" ? (
        <button className="small-action" type="button" onClick={() => relaunch.mutate()}>
          <RotateCw size={14} />
          Relaunch
        </button>
      ) : null}
    </article>
  );
}
