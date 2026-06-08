import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { config } from "./config.js";
import { pathsOverlap } from "./tools/ownership.js";

const projectFile = (projectId) => path.join(config.dataDir, `${projectId}.json`);
const projectDir = (projectId) => path.join(config.dataDir, projectId);
const agentDir = (projectId) => path.join(projectDir(projectId), "agents");
const agentFile = (projectId, agentId) => path.join(agentDir(projectId), `${agentId}.json`);
const jobDir = (projectId) => path.join(projectDir(projectId), "jobs");
const jobFile = (projectId, sprintId) => path.join(jobDir(projectId), `${sprintId}.json`);
const memoryDir = (projectId) => path.join(projectDir(projectId), "memory");
const visualBaselineDir = (projectId) => path.join(memoryDir(projectId), "visual-baselines");
const workspaceDir = (projectId, sprintId, agentId) => path.join(projectDir(projectId), "workspaces", sprintId, agentId);
const artifactDir = (projectId, sprintId, agentId) => path.join(projectDir(projectId), "artifacts", sprintId, agentId);
const settingsFile = () => path.join(config.rootDir, "data", "settings.json");

async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

async function readJson(filePath) {
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw);
}

async function writeJson(filePath, value) {
  await ensureDir(path.dirname(filePath));
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function nowIso() {
  return new Date().toISOString();
}

function defaultRepoProfile(overrides = {}) {
  return {
    mode: "none",
    local_path: "",
    github_repo: "",
    default_branch: "main",
    branch_prefix: "uros/sprint-",
    protected_paths: ["kernel/", "boot/", "device/", "vendor/", ".github/workflows/"],
    require_clean_tree: true,
    ownership_rules: [],
    enforce_ownership: "conflicts_only",
    ...overrides
  };
}

function slugify(value = "") {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]+/gi, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
}

function memoryPreview(content = "") {
  return String(content || "").replace(/\s+/g, " ").trim().slice(0, 240);
}

async function listFilesRecursive(rootDir, baseDir = rootDir) {
  const entries = await fs.readdir(rootDir, { withFileTypes: true }).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFilesRecursive(fullPath, baseDir)));
    } else if (entry.isFile()) {
      files.push(path.relative(baseDir, fullPath));
    }
  }
  return files.sort();
}

async function sha256File(filePath) {
  const buffer = await fs.readFile(filePath);
  return createHash("sha256").update(buffer).digest("hex");
}

function normalizeOwnershipRules(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((rule, index) => ({
      id: String(rule?.id || `rule-${index + 1}`).trim(),
      owner: String(rule?.owner || "").trim(),
      paths: Array.isArray(rule?.paths)
        ? rule.paths.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim())
        : [],
      exclusive: Boolean(rule?.exclusive),
      allowed_agents: Array.isArray(rule?.allowed_agents)
        ? rule.allowed_agents.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim())
        : [],
      notes: String(rule?.notes || "").trim()
    }))
    .filter((rule) => rule.owner && rule.paths.length);
}

function normalizeRepoProfilePatch(input = {}, fallback = defaultRepoProfile()) {
  return {
    ...fallback,
    ...input,
    protected_paths: Array.isArray(input.protected_paths)
      ? input.protected_paths.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim())
      : fallback.protected_paths,
    require_clean_tree: input.require_clean_tree !== false,
    ownership_rules: normalizeOwnershipRules(input.ownership_rules ?? fallback.ownership_rules),
    enforce_ownership: ["off", "conflicts_only", "strict"].includes(input.enforce_ownership)
      ? input.enforce_ownership
      : fallback.enforce_ownership || "conflicts_only"
  };
}

function createSeedProject() {
  const id = "proj-demo";
  return {
    id,
    name: "urOS Build Lab",
    github_repo: "",
    github_branch_prefix: "uros/sprint-",
    repo: defaultRepoProfile(),
    connected_device: {
      type: "urOS Build Lab",
      model: "Ubuntu x86 host -> ARM64 image -> Snapdragon target",
      serial: "local-simulator"
    },
    vision: "Разработать Linux-first AI OS для x86 Ubuntu dev host, ARM64 image tests и Snapdragon hardware bring-up.",
    device_lab: {
      mode: "uros-build-lab-v1",
      target: {
        dev_host: "Ubuntu 24.04 LTS x86_64 workstation",
        codename: "rb3-gen2",
        board: "Qualcomm RB3 Gen 2 / QRD later",
        soc_family: "Qualcomm Snapdragon ARM64",
        architecture: "arm64",
        kernel_target: "Linux 6.12 LTS ARM64",
        bsp_source: "Qualcomm BSP / vendor kernel package",
        image_strategy: "custom urOS image, QEMU first, Snapdragon board second",
        os_strategy: "linux-first",
        allow_android: false,
        destructive_policy: "manual-approval-required",
        notes: "Build urOS on x86 Ubuntu, test ARM64 images in QEMU, then deploy to Snapdragon dev hardware."
      },
      latest_plan: null
    },
    auto_accept: false,
    paused: false,
    created_at: nowIso(),
    updated_at: nowIso(),
    messages: [
      {
        id: "msg-welcome",
        role: "manager",
        content:
          "Проект создан как urOS Build Lab. Первый безопасный спринт должен собрать x86 Ubuntu dev host, repo skeleton, ARM64 image builder и QEMU smoke test.",
        ts: nowIso()
      }
    ],
    sprints: [],
    active_sprint: null,
    pending_tz: null
  };
}

function defaultGitHubRepo() {
  if (config.githubOwner && config.githubRepo) {
    return `https://github.com/${config.githubOwner}/${config.githubRepo}`;
  }
  return "";
}

function createDefaultSettings() {
  return {
    version: 1,
    updated_at: nowIso(),
    models: {
      manager: config.managerModel,
      developer: config.developerModel,
      ideologist: config.ideologistModel,
      critic: config.criticModel
    },
    runtime: {
      provider_mode: config.openaiApiKey ? "ai-connected" : "local-simulator",
      token_policy: "unlimited",
      parallel_agents: 6,
      auto_relaunch: true,
      max_retries: config.agentMaxRetries,
      agent_step_delay_ms: config.agentStepDelayMs
    },
    github: {
      default_repo: defaultGitHubRepo(),
      branch_prefix: "uros/sprint-"
    },
    repo: defaultRepoProfile({
      github_repo: defaultGitHubRepo()
    })
  };
}

function mergeSettings(input = {}) {
  const defaults = createDefaultSettings();
  return {
    ...defaults,
    ...input,
    models: {
      ...defaults.models,
      ...(input.models || {})
    },
    runtime: {
      ...defaults.runtime,
      ...(input.runtime || {}),
      token_policy: "unlimited"
    },
    github: {
      ...defaults.github,
      ...(input.github || {})
    },
    repo: {
      ...defaults.repo,
      ...(input.repo || {}),
      protected_paths: Array.isArray(input.repo?.protected_paths)
        ? input.repo.protected_paths
        : defaults.repo.protected_paths,
      ownership_rules: normalizeOwnershipRules(input.repo?.ownership_rules ?? defaults.repo.ownership_rules),
      enforce_ownership: ["off", "conflicts_only", "strict"].includes(input.repo?.enforce_ownership)
        ? input.repo.enforce_ownership
        : defaults.repo.enforce_ownership
    }
  };
}

export class Storage {
  constructor() {
    this.jobLocks = new Map();
  }

  async withJobLock(projectId, sprintId, action) {
    const key = `${projectId}:${sprintId}`;
    const previous = this.jobLocks.get(key) || Promise.resolve();
    const next = previous.catch(() => {}).then(action);
    this.jobLocks.set(key, next);

    try {
      return await next;
    } finally {
      if (this.jobLocks.get(key) === next) {
        this.jobLocks.delete(key);
      }
    }
  }

  async init() {
    await ensureDir(config.dataDir);
    try {
      await fs.access(settingsFile());
    } catch {
      await writeJson(settingsFile(), createDefaultSettings());
    }

    const demoPath = projectFile("proj-demo");
    try {
      await fs.access(demoPath);
    } catch {
      const project = createSeedProject();
      await writeJson(demoPath, project);
      await ensureDir(agentDir(project.id));
      await ensureDir(jobDir(project.id));
      await ensureDir(memoryDir(project.id));
    }
  }

  async listProjects() {
    await ensureDir(config.dataDir);
    const entries = await fs.readdir(config.dataDir, { withFileTypes: true });
    const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".json") && !entry.name.includes(" 2."));
    const projects = await Promise.all(files.map((entry) => readJson(path.join(config.dataDir, entry.name))));
    const byId = new Map();
    for (const project of projects) {
      const previous = byId.get(project.id);
      if (!previous || new Date(project.updated_at) > new Date(previous.updated_at)) {
        byId.set(project.id, project);
      }
    }
    return Array.from(byId.values()).sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
  }

  async getProject(projectId) {
    return readJson(projectFile(projectId));
  }

  async saveProject(project) {
    const next = { ...project, updated_at: nowIso() };
    await writeJson(projectFile(project.id), next);
    await ensureDir(agentDir(project.id));
    await ensureDir(jobDir(project.id));
    await ensureDir(memoryDir(project.id));
    return next;
  }

  async createProject(input) {
    const id = `proj-${randomUUID()}`;
    const settings = await this.getSettings();
    const repo = input.repo || defaultRepoProfile({
      ...(settings.repo || {}),
      github_repo: input.github_repo?.trim() || settings.repo?.github_repo || "",
      branch_prefix: input.github_branch_prefix || settings.repo?.branch_prefix || "uros/sprint-"
    });
    const project = {
      id,
      name: input.name?.trim() || "New AI Project",
      github_repo: input.github_repo?.trim() || "",
      github_branch_prefix: input.github_branch_prefix || "uros/sprint-",
      repo,
      connected_device: input.connected_device || null,
      vision: input.vision?.trim() || "Пользователь ещё не описал vision проекта.",
      device_lab: input.device_lab || null,
      auto_accept: Boolean(input.auto_accept),
      paused: false,
      created_at: nowIso(),
      updated_at: nowIso(),
      messages: [
        {
          id: `msg-${randomUUID()}`,
          role: "manager",
          content: "Проект создан. Опишите задачу, я задам уточнения и соберу ТЗ.",
          ts: nowIso()
        }
      ],
      sprints: [],
      active_sprint: null,
      pending_tz: null
    };

    await writeJson(projectFile(id), project);
    await ensureDir(agentDir(id));
    await ensureDir(jobDir(id));
    await ensureDir(memoryDir(id));
    return project;
  }

  getMemoryDir(projectId) {
    return memoryDir(projectId);
  }

  getVisualBaselineDir(projectId) {
    return visualBaselineDir(projectId);
  }

  getWorkspaceDir(projectId, sprintId, agentId) {
    return workspaceDir(projectId, sprintId, agentId);
  }

  getArtifactDir(projectId, sprintId, agentId) {
    return artifactDir(projectId, sprintId, agentId);
  }

  async saveJob(projectId, job) {
    await writeJson(jobFile(projectId, job.sprint_id), job);
    return job;
  }

  async getJob(projectId, sprintId) {
    return readJson(jobFile(projectId, sprintId));
  }

  async updateJob(projectId, sprintId, updater) {
    return this.withJobLock(projectId, sprintId, async () => {
      let current;
      try {
        current = await this.getJob(projectId, sprintId);
      } catch (error) {
        if (error.code !== "ENOENT") {
          throw error;
        }
        current = {
          job_id: `job-${randomUUID()}`,
          project_id: projectId,
          sprint_id: sprintId,
          status: "created",
          stages: [],
          created_at: nowIso(),
          updated_at: nowIso()
        };
      }
      const next = typeof updater === "function" ? updater(current) : { ...current, ...updater };
      return this.saveJob(projectId, { ...next, updated_at: nowIso() });
    });
  }

  async updateProject(projectId, updater) {
    const current = await this.getProject(projectId);
    const next = typeof updater === "function" ? updater(current) : { ...current, ...updater };
    return this.saveProject(next);
  }

  async patchProject(projectId, patch) {
    const current = await this.getProject(projectId);
    const allowed = {};
    if (typeof patch.name === "string") allowed.name = patch.name.trim() || "Untitled project";
    if (typeof patch.vision === "string") allowed.vision = patch.vision.trim() || "Vision не задан.";
    if (typeof patch.github_repo === "string") allowed.github_repo = patch.github_repo.trim();
    if (typeof patch.github_branch_prefix === "string") {
      allowed.github_branch_prefix = patch.github_branch_prefix.trim() || "uros/sprint-";
    }
    if (patch.repo && typeof patch.repo === "object") {
      allowed.repo = normalizeRepoProfilePatch(patch.repo, current.repo || defaultRepoProfile());
    }
    if (patch.connected_device && typeof patch.connected_device === "object") {
      allowed.connected_device = patch.connected_device;
    }
    if (patch.device_lab && typeof patch.device_lab === "object") {
      allowed.device_lab = {
        ...(current.device_lab || {}),
        ...patch.device_lab,
        target: {
          ...(current.device_lab?.target || {}),
          ...(patch.device_lab.target || {})
        }
      };
    }
    return this.saveProject({ ...current, ...allowed });
  }

  async listAgents(projectId) {
    await ensureDir(agentDir(projectId));
    const entries = await fs.readdir(agentDir(projectId), { withFileTypes: true });
    const agents = await Promise.all(
      entries
        .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
        .map((entry) => readJson(path.join(agentDir(projectId), entry.name)))
    );
    return agents.sort((a, b) => a.agent_id.localeCompare(b.agent_id));
  }

  async getAgent(projectId, agentId) {
    return readJson(agentFile(projectId, agentId));
  }

  async saveAgent(projectId, agent) {
    await writeJson(agentFile(projectId, agent.agent_id), agent);
    return agent;
  }

  async listMemory(projectId) {
    const root = memoryDir(projectId);
    await ensureDir(root);
    await ensureDir(path.join(root, "adr"));
    const files = await listFilesRecursive(root);
    const entries = await Promise.all(
      files
        .filter((file) => file.endsWith(".md") || file.endsWith(".json"))
        .map(async (file) => {
          const fullPath = path.join(root, file);
          const stat = await fs.stat(fullPath);
          const content = await fs.readFile(fullPath, "utf8");
          const title = content.match(/^#\s+(.+)$/m)?.[1] || path.basename(file);
          return {
            path: file,
            title,
            type: file.startsWith("adr/") ? "adr" : file.endsWith(".json") ? "json" : "note",
            bytes: stat.size,
            updated_at: stat.mtime.toISOString(),
            preview: memoryPreview(content)
          };
        })
    );
    return {
      schema: "aidevdept.project-memory.v1",
      project_id: projectId,
      root,
      entries: entries.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))
    };
  }

  async listVisualBaselines(projectId) {
    const root = visualBaselineDir(projectId);
    await ensureDir(root);
    const manifestPath = path.join(root, "manifest.json");
    let manifest = {
      schema: "aidevdept.visual-baselines.v1",
      project_id: projectId,
      updated_at: null,
      entries: []
    };
    try {
      manifest = { ...manifest, ...(await readJson(manifestPath)) };
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return {
      ...manifest,
      root,
      entries: (manifest.entries || []).sort((a, b) => new Date(b.accepted_at) - new Date(a.accepted_at))
    };
  }

  async acceptSprint(projectId, sprintId) {
    return this.withJobLock(projectId, sprintId, async () => {
      const job = await this.getJob(projectId, sprintId);
      const root = visualBaselineDir(projectId);
      await ensureDir(root);
      const current = await this.listVisualBaselines(projectId);
      const acceptedAt = nowIso();
      const entriesByKey = new Map((current.entries || []).map((entry) => [`${entry.surface}:${entry.viewport}`, entry]));
      const seeded = [];

      for (const stage of job.stages || []) {
        const visualQa = stage.result?.visual_qa;
        if (!visualQa?.screenshots?.length || !stage.result?.artifact_dir) continue;
        const surface = visualQa.surface || slugify(stage.title || stage.agent_id) || stage.agent_id;
        for (const screenshot of visualQa.screenshots) {
          const viewport = path.basename(screenshot, path.extname(screenshot));
          const source = path.join(stage.result.artifact_dir, screenshot);
          const relativeTarget = path.join(surface, `${viewport}.png`);
          const target = path.join(root, relativeTarget);
          try {
            await ensureDir(path.dirname(target));
            await fs.copyFile(source, target);
            const entry = {
              surface,
              viewport,
              path: relativeTarget,
              project_id: projectId,
              sprint_id: sprintId,
              agent_id: stage.agent_id,
              source_artifact: screenshot,
              accepted_at: acceptedAt,
              sha256: await sha256File(target)
            };
            entriesByKey.set(`${surface}:${viewport}`, entry);
            seeded.push(entry);
          } catch (error) {
            if (error.code !== "ENOENT") throw error;
          }
        }
      }

      const manifest = {
        schema: "aidevdept.visual-baselines.v1",
        project_id: projectId,
        updated_at: acceptedAt,
        entries: Array.from(entriesByKey.values()).sort((a, b) => `${a.surface}:${a.viewport}`.localeCompare(`${b.surface}:${b.viewport}`))
      };
      await writeJson(path.join(root, "manifest.json"), manifest);

      const acceptance = {
        schema: "aidevdept.sprint-acceptance.v1",
        status: "accepted",
        accepted_at: acceptedAt,
        baseline_count: seeded.length,
        baselines: seeded
      };
      const nextJob = {
        ...job,
        acceptance,
        updated_at: acceptedAt
      };
      await this.saveJob(projectId, nextJob);

      const project = await this.getProject(projectId);
      await this.saveProject({
        ...project,
        sprints: (project.sprints || []).map((sprint) =>
          sprint.sprint_id === sprintId
            ? {
                ...sprint,
                acceptance,
                pipeline_job: {
                  ...(sprint.pipeline_job || {}),
                  accepted_at: acceptedAt,
                  baseline_count: seeded.length
                }
              }
            : sprint
        )
      });

      return acceptance;
    });
  }

  async addMemoryAdr(projectId, input = {}) {
    const title = String(input.title || "Architecture Decision").trim();
    const status = String(input.status || "proposed").trim();
    const body = String(input.body || "").trim();
    const sprintId = String(input.sprint_id || "").trim();
    const agentId = String(input.agent_id || "").trim();
    const fileName = `${new Date().toISOString().replace(/[:.]/g, "-")}-${slugify(title) || "adr"}.md`;
    const relativePath = path.join("adr", fileName);
    const content = [
      `# ${title}`,
      "",
      `Status: ${status}`,
      sprintId ? `Sprint: ${sprintId}` : "",
      agentId ? `Agent: ${agentId}` : "",
      `Created: ${nowIso()}`,
      "",
      "## Decision",
      "",
      body || "Decision details were not provided.",
      ""
    ]
      .filter((line) => line !== "")
      .join("\n");
    const fullPath = path.join(memoryDir(projectId), relativePath);
    await ensureDir(path.dirname(fullPath));
    await fs.writeFile(fullPath, content);
    return {
      path: relativePath,
      title,
      status,
      type: "adr",
      updated_at: nowIso(),
      preview: memoryPreview(content)
    };
  }

  async clearSprintAgents(projectId, sprintId) {
    await ensureDir(agentDir(projectId));
    const agents = await this.listAgents(projectId);
    await Promise.all(
      agents
        .filter((agent) => agent.sprint_id === sprintId)
        .map((agent) => fs.rm(agentFile(projectId, agent.agent_id), { force: true }))
    );
  }

  async getOwnershipClaims(projectId, sprintId) {
    try {
      const job = await this.getJob(projectId, sprintId);
      return job.ownership_claims || [];
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }

  async reserveOwnershipClaims(projectId, sprintId, { agentId, claims = [] } = {}) {
    return this.withJobLock(projectId, sprintId, async () => {
      const job = await this.getJob(projectId, sprintId);
      const existing = job.ownership_claims || [];
      const conflicts = [];

      for (const claim of claims) {
        for (const current of existing) {
          if (current.agent_id === agentId) continue;
          if (!claim.exclusive && !current.exclusive) continue;
          if (!pathsOverlap(claim.path, current.path)) continue;
          conflicts.push({
            path: claim.path,
            owner: claim.owner,
            rule_id: claim.rule_id,
            conflicting_agent: current.agent_id,
            conflicting_path: current.path
          });
        }
      }

      if (conflicts.length) {
        return { reserved: false, conflicts, claims: existing };
      }

      const deduped = new Map(existing.map((claim) => [`${claim.agent_id}:${claim.path}:${claim.rule_id || "none"}`, claim]));
      for (const claim of claims) {
        deduped.set(`${claim.agent_id}:${claim.path}:${claim.rule_id || "none"}`, claim);
      }
      const nextClaims = Array.from(deduped.values());
      await this.saveJob(projectId, {
        ...job,
        ownership_claims: nextClaims,
        updated_at: nowIso()
      });
      return { reserved: true, conflicts: [], claims: nextClaims };
    });
  }

  async getSettings() {
    try {
      return mergeSettings(await readJson(settingsFile()));
    } catch {
      const settings = createDefaultSettings();
      await writeJson(settingsFile(), settings);
      return settings;
    }
  }

  async saveSettings(settings) {
    const next = mergeSettings({
      ...settings,
      updated_at: nowIso()
    });
    await writeJson(settingsFile(), next);
    return next;
  }

  async updateSettings(patch) {
    const current = await this.getSettings();
    return this.saveSettings(
      mergeSettings({
        ...current,
        ...patch,
        models: {
          ...current.models,
          ...(patch.models || {})
        },
        runtime: {
          ...current.runtime,
          ...(patch.runtime || {}),
          token_policy: "unlimited"
        },
        github: {
          ...current.github,
          ...(patch.github || {})
        },
        repo: {
          ...current.repo,
          ...(patch.repo || {}),
          protected_paths: Array.isArray(patch.repo?.protected_paths)
            ? patch.repo.protected_paths
            : current.repo?.protected_paths,
          ownership_rules: normalizeOwnershipRules(patch.repo?.ownership_rules ?? current.repo?.ownership_rules),
          enforce_ownership: ["off", "conflicts_only", "strict"].includes(patch.repo?.enforce_ownership)
            ? patch.repo.enforce_ownership
            : current.repo?.enforce_ownership || "conflicts_only"
        }
      })
    );
  }
}
