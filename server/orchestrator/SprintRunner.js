import { randomUUID } from "node:crypto";
import { Manager } from "./Manager.js";
import { AgentPool } from "./AgentPool.js";
import { Ideologist } from "./Ideologist.js";
import { Critic } from "./Critic.js";

function nowIso() {
  return new Date().toISOString();
}

function makeMessage(role, content) {
  return {
    id: `msg-${randomUUID()}`,
    role,
    content,
    ts: nowIso()
  };
}

export class SprintRunner {
  constructor({ storage, broadcast }) {
    this.storage = storage;
    this.broadcast = broadcast;
    this.manager = new Manager();
    this.agentPool = new AgentPool({ storage, broadcast });
    this.ideologist = new Ideologist();
    this.critic = new Critic();
    this.running = new Map();
  }

  async handleUserMessage(projectId, content) {
    const project = await this.storage.getProject(projectId);
    const agents = await this.storage.listAgents(projectId);

    if (project.active_sprint) {
      const status = this.manager.statusMessage(project, agents);
      const updated = await this.storage.saveProject({
        ...project,
        messages: [...project.messages, makeMessage("user", content), makeMessage("manager", status)]
      });
      this.emitProject(projectId, "manager_message", { content: status, requires_action: false });
      return updated;
    }

    const tz = this.manager.createTechnicalSpec(project, content);
    const managerMessage = this.manager.messageForTechnicalSpec(tz);
    const updated = await this.storage.saveProject({
      ...project,
      pending_tz: tz,
      messages: [...project.messages, makeMessage("user", content), makeMessage("manager", managerMessage)]
    });

    this.emitProject(projectId, "manager_message", { content: managerMessage, requires_action: true });
    this.emitProject(projectId, "tz_ready", { tz });
    this.emitProject(projectId, "awaiting_approval", {});
    return updated;
  }

  async approveTechnicalSpec(projectId, tzOverride = null) {
    const project = await this.storage.getProject(projectId);
    const tz = tzOverride || project.pending_tz;
    if (!tz) {
      const error = new Error("No pending TZ to approve.");
      error.status = 409;
      throw error;
    }

    if (project.active_sprint) {
      const error = new Error("A sprint is already active.");
      error.status = 409;
      throw error;
    }

    const sprint = {
      sprint_id: tz.sprint_id,
      status: "active",
      tz,
      pipeline_job: {
        job_id: `job-${randomUUID()}`,
        status: "active",
        stage_count: tz.components.length,
        created_at: nowIso()
      },
      agents_spawned: tz.components.length,
      started_at: nowIso(),
      completed_at: null,
      ideologist_output: null,
      critic_output: null,
      agent_results: []
    };

    await this.storage.clearSprintAgents(projectId, sprint.sprint_id);
    await this.storage.saveJob(projectId, {
      ...sprint.pipeline_job,
      project_id: projectId,
      sprint_id: sprint.sprint_id,
      updated_at: nowIso(),
      stages: tz.components.map((component, index) => ({
        agent_id: `dev-${String(index + 1).padStart(2, "0")}`,
        component_id: component.id,
        title: component.title,
        status: "pending",
        workspace: this.storage.getWorkspaceDir(projectId, sprint.sprint_id, `dev-${String(index + 1).padStart(2, "0")}`),
        artifact_dir: this.storage.getArtifactDir(projectId, sprint.sprint_id, `dev-${String(index + 1).padStart(2, "0")}`)
      }))
    });
    const updated = await this.storage.saveProject({
      ...project,
      pending_tz: null,
      active_sprint: sprint.sprint_id,
      paused: false,
      messages: [
        ...project.messages,
        makeMessage("manager", `${sprint.sprint_id} запущен. Работают ${sprint.agents_spawned} dev-агентов.`)
      ],
      sprints: [...project.sprints, sprint]
    });

    this.emitProject(projectId, "sprint_started", {
      sprint_id: sprint.sprint_id,
      agent_count: sprint.agents_spawned
    });

    const runPromise = this.runSprint(projectId, sprint.sprint_id).finally(() => {
      this.running.delete(projectId);
    });
    this.running.set(projectId, runPromise);

    return updated;
  }

  async rejectTechnicalSpec(projectId, reason = "") {
    const project = await this.storage.getProject(projectId);
    const content = reason
      ? `ТЗ отклонено. Комментарий: ${reason}`
      : "ТЗ отклонено. Опишите правки, и я подготовлю новую версию.";
    const updated = await this.storage.saveProject({
      ...project,
      pending_tz: null,
      messages: [...project.messages, makeMessage("manager", content)]
    });
    this.emitProject(projectId, "manager_message", { content, requires_action: false });
    return updated;
  }

  async setAutoAccept(projectId, enabled) {
    const project = await this.storage.updateProject(projectId, { auto_accept: Boolean(enabled) });
    this.emitProject(projectId, "project_updated", { project });
    return project;
  }

  async pause(projectId) {
    const project = await this.storage.updateProject(projectId, { paused: true, auto_accept: false });
    this.emitProject(projectId, "manager_message", {
      content: "Auto-Accept выключен, проект помечен как paused.",
      requires_action: false
    });
    return project;
  }

  async relaunchAgent(projectId, agentId) {
    const existing = await this.storage.getAgent(projectId, agentId);
    await this.storage.updateJob(projectId, existing.sprint_id, (job) => ({
      ...job,
      status: "active",
      completed_at: null,
      stages: (job.stages || []).map((stage) =>
        stage.agent_id === agentId
          ? { ...stage, status: "running", started_at: nowIso(), completed_at: null }
          : stage
      )
    }));

    const result = await this.agentPool.relaunch(projectId, agentId);
    const updatedJob = await this.storage.updateJob(projectId, existing.sprint_id, (job) => {
      const stages = (job.stages || []).map((stage) =>
        stage.agent_id === agentId
          ? { ...stage, status: result.status, completed_at: nowIso(), result }
          : stage
      );
      const allDone = stages.length > 0 && stages.every((stage) => stage.status === "done");
      const hasAttention = stages.some((stage) => ["blocked", "crashed", "fail"].includes(stage.status));
      return {
        ...job,
        status: allDone ? "completed" : hasAttention ? "attention" : "active",
        completed_at: allDone || hasAttention ? nowIso() : null,
        stages
      };
    });

    const latest = await this.storage.getProject(projectId);
    const sprints = latest.sprints.map((sprint) => {
      if (sprint.sprint_id !== existing.sprint_id) return sprint;
      return {
        ...sprint,
        status: updatedJob.status === "completed" ? "completed" : sprint.status,
        pipeline_job: {
          ...(sprint.pipeline_job || {}),
          status: updatedJob.status,
          completed_at: updatedJob.completed_at
        },
        agent_results: (updatedJob.stages || []).map((stage) => stage.result).filter(Boolean)
      };
    });
    await this.storage.saveProject({ ...latest, sprints, active_sprint: updatedJob.status === "completed" ? null : latest.active_sprint });
    this.emitProject(projectId, "project_updated", { project_id: projectId });
    return result;
  }

  async runSprint(projectId, sprintId) {
    const project = await this.storage.getProject(projectId);
    const sprint = project.sprints.find((item) => item.sprint_id === sprintId);
    if (!sprint) return;

    const agentResults = await this.agentPool.runSprint(projectId, sprintId, sprint.tz.components);
    const doneCount = agentResults.filter((result) => result.status === "done").length;
    await this.storage.updateJob(projectId, sprintId, (job) => ({
      ...job,
      status: doneCount === agentResults.length ? "completed" : "attention",
      completed_at: nowIso(),
      stages: (job.stages || []).map((stage, index) => ({
        ...stage,
        status: agentResults[index]?.status || "unknown",
        result: agentResults[index] || null
      }))
    }));
    this.emitProject(projectId, "ideologist_started", { sprint_id: sprintId });
    const ideologistOutput = this.ideologist.generateIdeas({
      project,
      sprint,
      agentResults
    });
    this.emitProject(projectId, "ideologist_done", { ideas: ideologistOutput.ideas });

    let criticOutput = null;
    if (project.auto_accept) {
      this.emitProject(projectId, "critic_started", { sprint_id: sprintId });
      criticOutput = {
        annotated_ideas: this.critic.annotate({
          vision: project.vision,
          ideas: ideologistOutput.ideas
        })
      };
      this.emitProject(projectId, "critic_done", {
        annotated_ideas: criticOutput.annotated_ideas
      });
    }

    const latest = await this.storage.getProject(projectId);
    const sprints = latest.sprints.map((item) => {
      if (item.sprint_id !== sprintId) return item;
      return {
        ...item,
        status: "completed",
        pipeline_job: {
          ...(item.pipeline_job || {}),
          status: agentResults.every((result) => result.status === "done") ? "completed" : "attention",
          completed_at: nowIso()
        },
        completed_at: nowIso(),
        ideologist_output: ideologistOutput,
        critic_output: criticOutput,
        agent_results: agentResults
      };
    });

    const completedMessage = [
      `${sprintId} завершён.`,
      `Агенты: ${agentResults.filter((result) => result.status === "done").length}/${agentResults.length} done.`,
      `Идеолог предложил ${ideologistOutput.ideas.length} улучшения.`
    ].join(" ");

    const completed = await this.storage.saveProject({
      ...latest,
      sprints,
      active_sprint: null,
      messages: [...latest.messages, makeMessage("manager", completedMessage)]
    });

    this.emitProject(projectId, "sprint_completed", {
      sprint_id: sprintId,
      summary: completedMessage
    });
    this.emitProject(projectId, "manager_message", {
      content: completedMessage,
      requires_action: false
    });
    this.emitProject(projectId, "project_updated", { project: completed });
  }

  emitProject(projectId, type, payload) {
    this.broadcast(projectId, {
      type,
      ...payload,
      ts: nowIso()
    });
  }
}
