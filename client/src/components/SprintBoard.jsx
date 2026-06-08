import { Activity } from "lucide-react";
import { getActiveSprint, summarizeAgents } from "../hooks/useSprint.js";
import AgentCard from "./AgentCard.jsx";

export default function SprintBoard({ project, agents, loading }) {
  const activeSprint = getActiveSprint(project);
  const latestSprint = project.sprints?.[project.sprints.length - 1];
  const pipelineJob = activeSprint?.pipeline_job || latestSprint?.pipeline_job;
  const summary = summarizeAgents(agents);

  return (
    <section className="panel sprint-panel">
      <div className="panel-header">
        <div>
          <span className="eyebrow">{activeSprint ? activeSprint.sprint_id : "Sprint Board"}</span>
          <h2>Агенты</h2>
        </div>
        <div className="summary-pills">
          {pipelineJob ? <span>{pipelineJob.status} pipeline</span> : null}
          <span>{summary.done} done</span>
          <span>{summary.working} active</span>
          <span>{summary.blocked + summary.crashed} risk</span>
        </div>
      </div>

      {loading ? <div className="muted-row">Загрузка агентов...</div> : null}

      {agents.length === 0 ? (
        <div className="empty-state">
          <Activity size={18} />
          Спринт ещё не запущен.
        </div>
      ) : (
        <div className="agent-list">
          {agents.map((agent) => (
            <AgentCard agent={agent} projectId={project.id} key={agent.agent_id} />
          ))}
        </div>
      )}
    </section>
  );
}
