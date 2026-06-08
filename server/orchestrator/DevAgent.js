import { randomUUID } from "node:crypto";
import { config } from "../config.js";
import { executeAgentPipeline } from "../tools/pipelineExecutor.js";

export class DevAgent {
  constructor({ projectId, sprintId, agentId, task, storage, broadcast }) {
    this.projectId = projectId;
    this.sprintId = sprintId;
    this.agentId = agentId;
    this.task = task;
    this.storage = storage;
    this.broadcast = broadcast;
  }

  async run({ relaunch = false } = {}) {
    const startedAt = new Date().toISOString();
    const existing = relaunch ? await this.storage.getAgent(this.projectId, this.agentId) : null;
    const agent = existing || {
      agent_id: this.agentId,
      type: "developer",
      sprint_id: this.sprintId,
      model: config.developerModel,
      status: "working",
      task: this.task.task,
      title: this.task.title,
      stack: this.task.stack,
      progress: [],
      retries: 0,
      result: null,
      pipeline: null,
      workspace: null,
      artifact_dir: null,
      started_at: startedAt,
      completed_at: null
    };

    if (relaunch) {
      agent.status = "working";
      agent.retries += 1;
      this.emit("agent_relaunched", { agent_id: this.agentId });
    } else {
      this.emit("agent_spawned", {
        agent_id: this.agentId,
        task: this.task.title,
        stack: this.task.stack
      });
    }

    await this.storage.saveAgent(this.projectId, agent);

    try {
      const project = await this.storage.getProject(this.projectId);
      agent.workspace = this.storage.getWorkspaceDir(this.projectId, this.sprintId, this.agentId);
      agent.artifact_dir = this.storage.getArtifactDir(this.projectId, this.sprintId, this.agentId);
      await this.progress(agent, "analyzing", `Preparing isolated workspace for ${this.task.title}.`);
      await this.progress(
        agent,
        "planning",
        "Pipeline gates: repo preflight, architect review, model patch, repo package, QA, CI matrix, release evidence, human acceptance."
      );

      const result = await executeAgentPipeline({
        projectId: this.projectId,
        sprintId: this.sprintId,
        agentId: this.agentId,
        task: this.task,
        project,
        workspaceDir: agent.workspace,
        artifactDir: agent.artifact_dir,
        memoryDir: this.storage.getMemoryDir(this.projectId),
        visualBaselineDir: this.storage.getVisualBaselineDir(this.projectId),
        getOwnershipClaims: () => this.storage.getOwnershipClaims(this.projectId, this.sprintId),
        reserveOwnershipClaims: (review) => this.storage.reserveOwnershipClaims(this.projectId, this.sprintId, review),
        previousPipeline: relaunch ? agent.pipeline : null,
        onProgress: async (action, note) => {
          await this.progress(agent, action, note);
        },
        onPipeline: async (pipeline) => {
          agent.pipeline = pipeline;
          await this.storage.saveAgent(this.projectId, agent);
          this.emit("agent_pipeline_updated", {
            agent_id: this.agentId,
            gates: pipeline.gates,
            status: pipeline.status || "running"
          });
        }
      });

      agent.status = "done";
      agent.result = result;
      agent.pipeline = result.pipeline;
      agent.completed_at = new Date().toISOString();
      await this.storage.saveAgent(this.projectId, agent);
      this.emit("agent_done", { agent_id: this.agentId, ...result });
      return result;
    } catch (error) {
      agent.status = agent.retries >= config.agentMaxRetries ? "blocked" : "crashed";
      agent.result = {
        status: agent.status,
        error: error.message,
        pipeline: agent.pipeline,
        notes: "Agent failed during executable pipeline run."
      };
      await this.storage.saveAgent(this.projectId, agent);
      this.emit(agent.status === "blocked" ? "agent_blocked" : "agent_crashed", {
        agent_id: this.agentId,
        error: error.message,
        retry_count: agent.retries
      });
      return agent.result;
    }
  }

  async progress(agent, action, note) {
    const entry = {
      id: `progress-${randomUUID()}`,
      ts: new Date().toISOString(),
      action,
      note
    };
    agent.progress.push(entry);
    await this.storage.saveAgent(this.projectId, agent);
    this.emit("agent_progress", {
      agent_id: this.agentId,
      action,
      note
    });
  }

  emit(type, payload) {
    this.broadcast(this.projectId, {
      type,
      sprint_id: this.sprintId,
      ...payload,
      ts: new Date().toISOString()
    });
  }
}
