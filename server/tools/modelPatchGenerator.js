import fs from "node:fs/promises";
import path from "node:path";
import OpenAI from "openai";
import { config } from "../config.js";

const MAX_FILE_BYTES = 80_000;
const FORBIDDEN_CONTENT = [
  /node:child_process/i,
  /child_process/i,
  /process\.env/i,
  /\beval\s*\(/i,
  /\bFunction\s*\(/,
  /\bfastboot\b/i,
  /\brm\s+-rf\b/i,
  /\bmkfs\b/i,
  /\bdd\s+if=/i
];

function nowIso() {
  return new Date().toISOString();
}

function byteLength(value) {
  return Buffer.byteLength(value, "utf8");
}

function isSafeRelativePath(value = "") {
  return (
    Boolean(value) &&
    !value.startsWith("/") &&
    !value.includes("..") &&
    !value.includes("~") &&
    !value.includes("\\")
  );
}

function extractJson(text = "") {
  const trimmed = text.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    return JSON.parse(trimmed);
  }

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    return JSON.parse(fenced[1].trim());
  }

  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first >= 0 && last > first) {
    return JSON.parse(trimmed.slice(first, last + 1));
  }

  throw new Error("Model did not return a JSON object.");
}

function fallbackSource({ task, agentId, sprintId }) {
  return `export function runPipelineSmoke(input = {}) {
  const result = {
    agent: ${JSON.stringify(agentId)},
    sprint: ${JSON.stringify(sprintId)},
    task: ${JSON.stringify(task.title)},
    status: "ok",
    implementation_source: "local-fallback",
    input
  };

  return {
    ...result,
    summary: \`model patch fallback executed for \${result.task}\`
  };
}
`;
}

function localFallbackPatch({ task, agentId, sprintId, sourceFile, reason }) {
  return normalizePatch(
    {
      schema: "aidevdept.model-patch.v1",
      provider: "local-fallback",
      model: "deterministic",
      summary: `Fallback implementation generated because model patch failed: ${reason}`,
      source_file: sourceFile,
      files: [
        {
          path: sourceFile,
          purpose: "fallback implementation",
          content: fallbackSource({ task, agentId, sprintId })
        },
        {
          path: "docs/model-implementation.md",
          purpose: "fallback notes",
          content: `# Model Patch Notes\n\nProvider: local-fallback\nReason: ${reason}\n`
        }
      ]
    },
    { sourceFile }
  );
}

function validateFile(file, sourceFile) {
  if (!file || typeof file !== "object") {
    throw new Error("Patch file entry must be an object.");
  }
  if (!isSafeRelativePath(file.path)) {
    throw new Error(`Unsafe patch path: ${file.path}`);
  }
  if (file.path !== sourceFile && !file.path.startsWith("docs/") && file.path !== "README.md") {
    throw new Error(`Patch path is outside the allowed model-write surface: ${file.path}`);
  }
  if (typeof file.content !== "string") {
    throw new Error(`Patch file content must be a string: ${file.path}`);
  }
  if (byteLength(file.content) > MAX_FILE_BYTES) {
    throw new Error(`Patch file is too large: ${file.path}`);
  }
  if (file.path === sourceFile && FORBIDDEN_CONTENT.some((pattern) => pattern.test(file.content))) {
    throw new Error(`Patch file contains forbidden content: ${file.path}`);
  }
}

function normalizePatch(rawPatch, { sourceFile }) {
  const files = Array.isArray(rawPatch.files) ? rawPatch.files : [];
  if (!files.length) {
    throw new Error("Patch must include at least one file.");
  }

  for (const file of files) {
    validateFile(file, sourceFile);
  }

  const sourceEntry = files.find((file) => file.path === sourceFile);
  if (!sourceEntry) {
    throw new Error(`Patch must include source file ${sourceFile}.`);
  }
  if (!sourceEntry.content.includes("export function runPipelineSmoke")) {
    throw new Error(`Source file must export runPipelineSmoke: ${sourceFile}`);
  }

  return {
    schema: "aidevdept.model-patch.v1",
    provider: rawPatch.provider || "openai",
    model: rawPatch.model || config.developerModel,
    generated_at: rawPatch.generated_at || nowIso(),
    summary: String(rawPatch.summary || "Model-generated implementation patch.").slice(0, 500),
    source_file: sourceFile,
    files: files.map((file) => ({
      path: file.path,
      purpose: String(file.purpose || "implementation").slice(0, 160),
      content: file.content
    }))
  };
}

function buildPrompt({ task, projectId, sprintId, agentId, sourceFile }) {
  return [
    "You are a senior implementation agent inside AI Dev Department.",
    "Return only one strict JSON object. No markdown fences. No commentary.",
    "",
    "You must generate a small, safe implementation patch for an isolated workspace.",
    "The executor will independently create and run tests and a build script.",
    "",
    "Hard requirements:",
    `- The patch must include ${sourceFile}.`,
    "- The source file must export function runPipelineSmoke(input = {}).",
    "- runPipelineSmoke must return an object with status: \"ok\", summary, task, agent, sprint, and input.",
    "- Do not use external packages, filesystem access, network access, process.env, eval, Function, child_process, fastboot, or shell commands.",
    "- Keep all content ASCII.",
    "- You may also include docs/model-implementation.md.",
    "",
    "JSON schema:",
    JSON.stringify(
      {
        schema: "aidevdept.model-patch.v1",
        summary: "short summary",
        source_file: sourceFile,
        files: [
          {
            path: sourceFile,
            purpose: "implementation",
            content: "ES module source code"
          },
          {
            path: "docs/model-implementation.md",
            purpose: "implementation notes",
            content: "markdown notes"
          }
        ]
      },
      null,
      2
    ),
    "",
    "Task context:",
    JSON.stringify(
      {
        project_id: projectId,
        sprint_id: sprintId,
        agent_id: agentId,
        title: task.title,
        task: task.task,
        stack: task.stack,
        deliverables: task.deliverables || []
      },
      null,
      2
    )
  ].join("\n");
}

function buildRepairPrompt({ task, projectId, sprintId, agentId, sourceFile, currentSource, failure }) {
  return [
    "You are repairing a model-generated implementation patch inside AI Dev Department.",
    "Return only one strict JSON object. No markdown fences. No commentary.",
    "",
    "Repair only the source implementation. Keep it safe and side-effect free.",
    `- The patch must include ${sourceFile}.`,
    "- The source file must export function runPipelineSmoke(input = {}).",
    "- runPipelineSmoke must return an object with status: \"ok\", summary, task, agent, sprint, and input.",
    "- summary may be a string or a plain object, but it must be present.",
    "- Do not use external packages, filesystem access, network access, process.env, eval, Function, child_process, fastboot, or shell commands.",
    "- Keep all content ASCII.",
    "",
    "Failure to repair:",
    failure,
    "",
    "Current source:",
    currentSource.slice(0, 12_000),
    "",
    "JSON schema:",
    JSON.stringify(
      {
        schema: "aidevdept.model-patch.v1",
        summary: "short repair summary",
        source_file: sourceFile,
        files: [
          {
            path: sourceFile,
            purpose: "repair implementation",
            content: "fixed ES module source code"
          },
          {
            path: "docs/model-repair.md",
            purpose: "repair notes",
            content: "markdown notes"
          }
        ]
      },
      null,
      2
    ),
    "",
    "Task context:",
    JSON.stringify(
      {
        project_id: projectId,
        sprint_id: sprintId,
        agent_id: agentId,
        title: task.title,
        task: task.task,
        stack: task.stack,
        deliverables: task.deliverables || []
      },
      null,
      2
    )
  ].join("\n");
}

export async function generateModelPatch({ task, projectId, sprintId, agentId, sourceFile }) {
  if (!config.openaiApiKey) {
    return localFallbackPatch({ task, agentId, sprintId, sourceFile, reason: "OPENAI_API_KEY is not configured" });
  }

  const client = new OpenAI({ apiKey: config.openaiApiKey });
  try {
    const response = await client.responses.create({
      model: config.developerModel,
      input: buildPrompt({ task, projectId, sprintId, agentId, sourceFile })
    });
    const rawPatch = extractJson(response.output_text || "");
    return normalizePatch(
      {
        ...rawPatch,
        provider: "openai",
        model: config.developerModel,
        generated_at: nowIso()
      },
      { sourceFile }
    );
  } catch (error) {
    return localFallbackPatch({
      task,
      agentId,
      sprintId,
      sourceFile,
      reason: String(error?.message || error || "unknown model patch error").slice(0, 220)
    });
  }
}

export async function generateRepairPatch({
  task,
  projectId,
  sprintId,
  agentId,
  sourceFile,
  currentSource,
  failure
}) {
  if (!config.openaiApiKey) {
    return localFallbackPatch({ task, agentId, sprintId, sourceFile, reason: "repair fallback without OPENAI_API_KEY" });
  }

  const client = new OpenAI({ apiKey: config.openaiApiKey });
  try {
    const response = await client.responses.create({
      model: config.developerModel,
      input: buildRepairPrompt({ task, projectId, sprintId, agentId, sourceFile, currentSource, failure })
    });
    const rawPatch = extractJson(response.output_text || "");
    return normalizePatch(
      {
        ...rawPatch,
        provider: "openai-repair",
        model: config.developerModel,
        generated_at: nowIso()
      },
      { sourceFile }
    );
  } catch (error) {
    return localFallbackPatch({
      task,
      agentId,
      sprintId,
      sourceFile,
      reason: `repair model failed: ${String(error?.message || error || "unknown").slice(0, 180)}`
    });
  }
}

export async function applyModelPatch({ workspaceDir, patch }) {
  const applied = [];
  for (const file of patch.files) {
    const filePath = path.join(workspaceDir, file.path);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, file.content);
    applied.push({
      path: file.path,
      bytes: byteLength(file.content),
      purpose: file.purpose
    });
  }
  return applied;
}

export function summarizePatch(patch) {
  return {
    schema: patch.schema,
    provider: patch.provider,
    model: patch.model,
    generated_at: patch.generated_at,
    summary: patch.summary,
    source_file: patch.source_file,
    files: patch.files.map((file) => ({
      path: file.path,
      purpose: file.purpose,
      bytes: byteLength(file.content)
    }))
  };
}
