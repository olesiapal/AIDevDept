import { DevAgent } from "./DevAgent.js";
import pLimit from "p-limit";

function agentId(index) {
  return `dev-${String(index + 1).padStart(2, "0")}`;
}

export class AgentPool {
  constructor({ storage, broadcast }) {
    this.storage = storage;
    this.broadcast = broadcast;
  }

  async runSprint(projectId, sprintId, components) {
    const settings = await this.storage.getSettings();
    const limit = pLimit(Math.max(1, Number(settings.runtime?.parallel_agents || components.length)));
    const agents = components.map((task, index) => {
      return new DevAgent({
        projectId,
        sprintId,
        agentId: agentId(index),
        task,
        storage: this.storage,
        broadcast: this.broadcast
      });
    });

    const results = new Array(agents.length);
    await Promise.all(
      agents.map((agent, index) =>
        limit(async () => {
          await this.storage.updateJob(projectId, sprintId, (job) => ({
            ...job,
            stages: (job.stages || []).map((stage) =>
              stage.agent_id === agent.agentId
                ? { ...stage, status: "running", started_at: new Date().toISOString() }
                : stage
            )
          }));
          const result = await agent.run();
          results[index] = result;
          await this.storage.updateJob(projectId, sprintId, (job) => ({
            ...job,
            stages: (job.stages || []).map((stage) =>
              stage.agent_id === agent.agentId
                ? { ...stage, status: result.status, completed_at: new Date().toISOString(), result }
                : stage
            )
          }));
        })
      )
    );
    return results;
  }

  async relaunch(projectId, agentIdToRelaunch) {
    const agentState = await this.storage.getAgent(projectId, agentIdToRelaunch);
    const agent = new DevAgent({
      projectId,
      sprintId: agentState.sprint_id,
      agentId: agentState.agent_id,
      task: {
        id: agentState.agent_id,
        title: agentState.title,
        task: agentState.task,
        stack: agentState.stack,
        deliverables: ["retry previous work"],
        tests_required: true
      },
      storage: this.storage,
      broadcast: this.broadcast
    });

    return agent.run({ relaunch: true });
  }
}
