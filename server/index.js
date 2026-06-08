import express from "express";
import cors from "cors";
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { WebSocketServer } from "ws";
import { config, publicConfig } from "./config.js";
import { Storage } from "./storage.js";
import { SprintRunner } from "./orchestrator/SprintRunner.js";
import { runAgentSmokeTest } from "./orchestrator/AgentSmokeTest.js";
import { getGitHubStatus } from "./tools/github.js";
import { generateBringUpPlan, getDeviceLabStatus } from "./tools/deviceLab.js";
import { inspectRepo, normalizeRepoProfile } from "./tools/repoWorkspace.js";

const app = express();
const server = http.createServer(app);
const storage = new Storage();
const clients = new Map();

function broadcast(projectId, event) {
  const payload = JSON.stringify(event);
  const sockets = clients.get(projectId);
  if (!sockets) return;

  for (const socket of sockets) {
    if (socket.readyState === socket.OPEN) {
      socket.send(payload);
    }
  }
}

const runner = new SprintRunner({ storage, broadcast });

function settingsPayload(settings) {
  return {
    ...settings,
    secrets: {
      openai: Boolean(config.openaiApiKey),
      anthropic: Boolean(config.anthropicApiKey),
      github: Boolean(config.githubToken)
    }
  };
}

function normalizeSettingsPatch(body = {}) {
  const patch = {
    models: {},
    runtime: {},
    github: {},
    repo: {}
  };

  for (const key of ["manager", "developer", "ideologist", "critic"]) {
    if (typeof body.models?.[key] === "string") {
      patch.models[key] = body.models[key].trim();
    }
  }

  if (Number.isFinite(Number(body.runtime?.parallel_agents))) {
    patch.runtime.parallel_agents = Math.max(1, Number(body.runtime.parallel_agents));
  }
  if (typeof body.runtime?.auto_relaunch === "boolean") {
    patch.runtime.auto_relaunch = body.runtime.auto_relaunch;
  }
  if (Number.isFinite(Number(body.runtime?.max_retries))) {
    patch.runtime.max_retries = Math.max(0, Number(body.runtime.max_retries));
  }
  if (Number.isFinite(Number(body.runtime?.agent_step_delay_ms))) {
    patch.runtime.agent_step_delay_ms = Math.max(0, Number(body.runtime.agent_step_delay_ms));
  }

  if (typeof body.github?.default_repo === "string") {
    patch.github.default_repo = body.github.default_repo.trim();
  }
  if (typeof body.github?.branch_prefix === "string") {
    patch.github.branch_prefix = body.github.branch_prefix.trim() || "uros/sprint-";
  }

  if (body.repo && typeof body.repo === "object") {
    patch.repo = normalizeRepoProfile(body.repo);
  }

  return patch;
}

function releasePayload(job) {
  const stages = job.stages || [];
  const releases = stages
    .map((stage) => stage.result?.release_manifest)
    .filter(Boolean);
  return {
    schema: "aidevdept.job-release.v1",
    project_id: job.project_id,
    sprint_id: job.sprint_id,
    status: job.status,
    stage_count: stages.length,
    release_count: releases.length,
    ready_for_human_accept: stages.length > 0 && stages.every((stage) => stage.result?.acceptance_gate?.ready === true),
    releases
  };
}

function asyncHandler(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (error) {
      next(error);
    }
  };
}

app.use(
  cors({
    origin: config.clientOrigin,
    credentials: true
  })
);
app.use(express.json({ limit: "2mb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, ts: new Date().toISOString(), config: publicConfig() });
});

app.get("/api/config", (_req, res) => {
  res.json(publicConfig());
});

app.get(
  "/api/settings",
  asyncHandler(async (_req, res) => {
    res.json(settingsPayload(await storage.getSettings()));
  })
);

app.put(
  "/api/settings",
  asyncHandler(async (req, res) => {
    const settings = await storage.updateSettings(normalizeSettingsPatch(req.body || {}));
    res.json(settingsPayload(settings));
  })
);

app.post(
  "/api/settings/test-agents",
  asyncHandler(async (_req, res) => {
    const result = await runAgentSmokeTest(await storage.getSettings());
    res.json(result);
  })
);

app.get(
  "/api/projects",
  asyncHandler(async (_req, res) => {
    res.json(await storage.listProjects());
  })
);

app.post(
  "/api/projects",
  asyncHandler(async (req, res) => {
    const project = await storage.createProject(req.body || {});
    res.status(201).json(project);
  })
);

app.get(
  "/api/projects/:id",
  asyncHandler(async (req, res) => {
    res.json(await storage.getProject(req.params.id));
  })
);

app.patch(
  "/api/projects/:id",
  asyncHandler(async (req, res) => {
    const project = await storage.patchProject(req.params.id, req.body || {});
    broadcast(req.params.id, {
      type: "project_updated",
      project,
      ts: new Date().toISOString()
    });
    res.json(project);
  })
);

app.post(
  "/api/projects/:id/message",
  asyncHandler(async (req, res) => {
    const content = String(req.body?.content || "").trim();
    if (!content) {
      res.status(400).json({ error: "Message content is required." });
      return;
    }
    const project = await runner.handleUserMessage(req.params.id, content);
    res.json(project);
  })
);

app.post(
  "/api/projects/:id/approve-tz",
  asyncHandler(async (req, res) => {
    const project = await runner.approveTechnicalSpec(req.params.id, req.body?.tz || null);
    res.json(project);
  })
);

app.post(
  "/api/projects/:id/reject-tz",
  asyncHandler(async (req, res) => {
    const project = await runner.rejectTechnicalSpec(req.params.id, req.body?.reason || "");
    res.json(project);
  })
);

app.post(
  "/api/projects/:id/auto-accept",
  asyncHandler(async (req, res) => {
    const project = await runner.setAutoAccept(req.params.id, Boolean(req.body?.enabled));
    res.json(project);
  })
);

app.post(
  "/api/projects/:id/pause",
  asyncHandler(async (req, res) => {
    const project = await runner.pause(req.params.id);
    res.json(project);
  })
);

app.get(
  "/api/projects/:id/sprints",
  asyncHandler(async (req, res) => {
    const project = await storage.getProject(req.params.id);
    res.json(project.sprints || []);
  })
);

app.get(
  "/api/projects/:id/agents",
  asyncHandler(async (req, res) => {
    res.json(await storage.listAgents(req.params.id));
  })
);

app.get(
  "/api/projects/:id/jobs/:sprintId",
  asyncHandler(async (req, res) => {
    res.json(await storage.getJob(req.params.id, req.params.sprintId));
  })
);

app.get(
  "/api/projects/:id/jobs/:sprintId/release",
  asyncHandler(async (req, res) => {
    res.json(releasePayload(await storage.getJob(req.params.id, req.params.sprintId)));
  })
);

app.post(
  "/api/projects/:id/jobs/:sprintId/accept",
  asyncHandler(async (req, res) => {
    const acceptance = await storage.acceptSprint(req.params.id, req.params.sprintId);
    const project = await storage.getProject(req.params.id);
    broadcast(req.params.id, {
      type: "sprint_accepted",
      sprint_id: req.params.sprintId,
      acceptance,
      ts: new Date().toISOString()
    });
    broadcast(req.params.id, {
      type: "project_updated",
      project,
      ts: new Date().toISOString()
    });
    res.json(acceptance);
  })
);

app.get(
  "/api/projects/:id/agents/:agentId/log",
  asyncHandler(async (req, res) => {
    const agent = await storage.getAgent(req.params.id, req.params.agentId);
    res.json(agent.progress || []);
  })
);

app.post(
  "/api/projects/:id/agents/:agentId/relaunch",
  asyncHandler(async (req, res) => {
    res.json(await runner.relaunchAgent(req.params.id, req.params.agentId));
  })
);

app.get(
  "/api/projects/:id/repo/status",
  asyncHandler(async (req, res) => {
    const project = await storage.getProject(req.params.id);
    res.json(await inspectRepo(project));
  })
);

app.post(
  "/api/projects/:id/repo/connect",
  asyncHandler(async (req, res) => {
    const repo = normalizeRepoProfile(req.body?.repo || req.body || {});
    const project = await storage.patchProject(req.params.id, { repo });
    const status = await inspectRepo(project);
    broadcast(req.params.id, {
      type: "project_updated",
      project,
      ts: new Date().toISOString()
    });
    res.json({ project, status });
  })
);

app.get(
  "/api/projects/:id/memory",
  asyncHandler(async (req, res) => {
    res.json(await storage.listMemory(req.params.id));
  })
);

app.get(
  "/api/projects/:id/visual-baselines",
  asyncHandler(async (req, res) => {
    res.json(await storage.listVisualBaselines(req.params.id));
  })
);

app.post(
  "/api/projects/:id/memory/adr",
  asyncHandler(async (req, res) => {
    const entry = await storage.addMemoryAdr(req.params.id, req.body || {});
    broadcast(req.params.id, {
      type: "memory_updated",
      entry,
      ts: new Date().toISOString()
    });
    res.status(201).json(entry);
  })
);

app.get(
  "/api/projects/:id/github/status",
  asyncHandler(async (req, res) => {
    const project = await storage.getProject(req.params.id);
    res.json(await getGitHubStatus(project.github_repo));
  })
);

app.post(
  "/api/projects/:id/github/connect",
  asyncHandler(async (req, res) => {
    const project = await storage.patchProject(req.params.id, {
      github_repo: req.body?.github_repo || "",
      github_branch_prefix: req.body?.github_branch_prefix || "uros/sprint-"
    });
    const status = await getGitHubStatus(project.github_repo);
    broadcast(req.params.id, {
      type: "project_updated",
      project,
      ts: new Date().toISOString()
    });
    res.json({ project, status });
  })
);

app.get(
  "/api/projects/:id/device-lab/status",
  asyncHandler(async (req, res) => {
    const project = await storage.getProject(req.params.id);
    res.json(await getDeviceLabStatus(project));
  })
);

app.post(
  "/api/projects/:id/device-lab/profile",
  asyncHandler(async (req, res) => {
    const project = await storage.patchProject(req.params.id, {
      device_lab: {
        target: {
          dev_host: req.body?.dev_host || "Ubuntu 24.04 LTS x86_64 workstation",
          codename: req.body?.codename || "rb3-gen2",
          board: req.body?.board || "Qualcomm RB3 Gen 2 / QRD later",
          soc_family: req.body?.soc_family || "Qualcomm Snapdragon ARM64",
          architecture: req.body?.architecture || "arm64",
          kernel_target: req.body?.kernel_target || "Linux 6.12 LTS ARM64",
          bsp_source: req.body?.bsp_source || "Qualcomm BSP / vendor kernel package",
          image_strategy: req.body?.image_strategy || "custom urOS image, QEMU first, Snapdragon board second",
          notes: req.body?.notes || "",
          os_strategy: "linux-first",
          allow_android: false,
          destructive_policy: "manual-approval-required"
        }
      }
    });
    broadcast(req.params.id, {
      type: "project_updated",
      project,
      ts: new Date().toISOString()
    });
    res.json(project.device_lab);
  })
);

app.post(
  "/api/projects/:id/device-lab/plan",
  asyncHandler(async (req, res) => {
    const project = await storage.getProject(req.params.id);
    const status = await getDeviceLabStatus(project);
    const plan = generateBringUpPlan(project, status);
    const updated = await storage.patchProject(req.params.id, {
      device_lab: {
        ...(project.device_lab || {}),
        latest_plan: plan
      }
    });
    broadcast(req.params.id, {
      type: "project_updated",
      project: updated,
      ts: new Date().toISOString()
    });
    res.json(plan);
  })
);

const distDir = path.join(config.rootDir, "client", "dist");
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(distDir, "index.html"));
  });
}

app.use((req, res) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.path}` });
});

app.use((error, _req, res, _next) => {
  const status = error.status || 500;
  if (status >= 500) {
    console.error(error);
  }
  res.status(status).json({ error: error.message || "Internal server error" });
});

const wss = new WebSocketServer({ server });
wss.on("connection", (socket, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const match = url.pathname.match(/^\/project\/(?<projectId>[^/]+)$/);
  if (!match?.groups?.projectId) {
    socket.close(1008, "Expected /project/:id");
    return;
  }

  const projectId = match.groups.projectId;
  if (!clients.has(projectId)) clients.set(projectId, new Set());
  clients.get(projectId).add(socket);

  socket.send(JSON.stringify({ type: "connected", project_id: projectId, ts: new Date().toISOString() }));
  socket.on("close", () => {
    clients.get(projectId)?.delete(socket);
    if (clients.get(projectId)?.size === 0) clients.delete(projectId);
  });
});

await storage.init();

server.listen(config.port, () => {
  console.log(`AI Dev Department API listening on http://localhost:${config.port}`);
});
