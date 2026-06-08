import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { runSandboxedCommand } from "./commandSandbox.js";
import { applyModelPatch, generateModelPatch, generateRepairPatch, summarizePatch } from "./modelPatchGenerator.js";
import { createRepoChangePackage, inspectRepo } from "./repoWorkspace.js";
import { makeReserveConflictViolations, reviewOwnership } from "./ownership.js";
import { config } from "../config.js";

const PIPELINE_SCHEMA = "aidevdept.agent-pipeline.v3.1";

const GATE_LABELS = {
  repo_preflight: "Repo preflight",
  spec: "Spec",
  architect_review: "Architect review",
  model_patch: "Model patch",
  ownership_review: "Ownership review",
  repo_patch_apply: "Repo temp apply",
  implementation: "Implementation",
  test_author: "Test author",
  qa_runner: "QA runner",
  debugger_repair: "Debugger repair",
  build: "Build",
  visual_qa: "Visual QA",
  qemu_smoke: "QEMU smoke",
  ci_matrix: "CI matrix",
  release_manifest: "Release manifest",
  human_acceptance_gate: "Human acceptance gate",
  artifact_manifest: "Artifact manifest",
  critic_review: "Critic review"
};

function nowIso() {
  return new Date().toISOString();
}

function slugify(value = "") {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]+/gi, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 56);
}

async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

async function writeText(rootDir, relativePath, content) {
  const filePath = path.join(rootDir, relativePath);
  await ensureDir(path.dirname(filePath));
  await fs.writeFile(filePath, content);
  return relativePath;
}

async function writeJson(rootDir, relativePath, value) {
  return writeText(rootDir, relativePath, `${JSON.stringify(value, null, 2)}\n`);
}

async function copyIfExists(source, target) {
  try {
    await fs.cp(source, target, { recursive: true });
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

async function listFiles(rootDir, baseDir = rootDir) {
  const entries = await fs.readdir(rootDir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(fullPath, baseDir)));
    } else if (entry.isFile()) {
      files.push(path.relative(baseDir, fullPath));
    }
  }
  return files.sort();
}

async function sha256File(filePath) {
  const buffer = await fs.readFile(filePath);
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

async function readJsonIfExists(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function copyFileIfExists(source, target) {
  try {
    await ensureDir(path.dirname(target));
    await fs.copyFile(source, target);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

async function comparePngFiles(currentPath, baselinePath, diffPath, threshold) {
  const current = PNG.sync.read(await fs.readFile(currentPath));
  const baseline = PNG.sync.read(await fs.readFile(baselinePath));
  if (current.width !== baseline.width || current.height !== baseline.height) {
    return {
      status: "fail",
      classification: "dimension_mismatch",
      diff_pixels: current.width * current.height,
      total_pixels: Math.max(1, current.width * current.height),
      diff_ratio: 1,
      dimensions: {
        current: { width: current.width, height: current.height },
        baseline: { width: baseline.width, height: baseline.height }
      }
    };
  }

  const diff = new PNG({ width: current.width, height: current.height });
  const diffPixels = pixelmatch(current.data, baseline.data, diff.data, current.width, current.height, { threshold });
  await ensureDir(path.dirname(diffPath));
  await fs.writeFile(diffPath, PNG.sync.write(diff));
  const totalPixels = Math.max(1, current.width * current.height);
  return {
    status: "pass",
    classification: "compared",
    diff_pixels: diffPixels,
    total_pixels: totalPixels,
    diff_ratio: diffPixels / totalPixels,
    dimensions: {
      current: { width: current.width, height: current.height },
      baseline: { width: baseline.width, height: baseline.height }
    }
  };
}

async function compareVisualDiff({ workspaceDir, baselineDir, screenshots = [], surface, changedFiles }) {
  const thresholds = {
    max_diff_ratio: 0.01,
    pixel_threshold: 0.1
  };
  const reportPath = "visual/visual-diff-report.json";
  const comparisons = [];
  let compared = 0;
  let missing = 0;
  let failed = 0;
  let maxDiffRatio = 0;

  for (const screenshot of screenshots) {
    const viewport = path.basename(screenshot, path.extname(screenshot));
    const currentPath = path.join(workspaceDir, screenshot);
    const baselinePath = baselineDir ? path.join(baselineDir, surface, `${viewport}.png`) : "";
    const baselineRel = `visual/baseline/${viewport}.png`;
    const candidateRel = `visual/baseline-candidate/${viewport}.png`;
    const diffRel = `visual/diff/${viewport}.png`;

    try {
      if (!baselinePath) throw Object.assign(new Error("Baseline directory is not configured."), { code: "ENOENT" });
      await fs.access(baselinePath);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await copyFileIfExists(currentPath, path.join(workspaceDir, candidateRel));
      changedFiles.add(candidateRel);
      missing += 1;
      comparisons.push({
        viewport,
        status: "pass",
        classification: "baseline_missing",
        screenshot,
        candidate: candidateRel,
        baseline: null,
        diff: null,
        diff_ratio: 0,
        reason: "No human-accepted baseline exists yet; current screenshot stored as candidate."
      });
      continue;
    }

    await copyFileIfExists(baselinePath, path.join(workspaceDir, baselineRel));
    changedFiles.add(baselineRel);
    compared += 1;
    const comparison = await comparePngFiles(
      currentPath,
      baselinePath,
      path.join(workspaceDir, diffRel),
      thresholds.pixel_threshold
    );
    if (comparison.classification !== "dimension_mismatch") {
      changedFiles.add(diffRel);
    }
    maxDiffRatio = Math.max(maxDiffRatio, comparison.diff_ratio || 0);
    const status = comparison.diff_ratio <= thresholds.max_diff_ratio ? "pass" : "fail";
    if (status !== "pass") failed += 1;
    comparisons.push({
      viewport,
      ...comparison,
      status,
      screenshot,
      baseline: baselineRel,
      diff: comparison.classification === "dimension_mismatch" ? null : diffRel,
      threshold: thresholds.max_diff_ratio
    });
  }

  const status = failed ? "fail" : "pass";
  const classification = failed
    ? "diff_above_threshold"
    : compared === 0 && missing > 0
      ? "baseline_missing"
      : missing > 0
        ? "partial_baseline_missing"
        : "compared";
  const report = {
    schema: "aidevdept.visual-diff-report.v1",
    created_at: nowIso(),
    status,
    classification,
    surface,
    thresholds,
    compared,
    missing_baselines: missing,
    max_diff_ratio: maxDiffRatio,
    comparisons
  };
  await writeJson(workspaceDir, reportPath, report);
  changedFiles.add(reportPath);
  return report;
}

async function existingArtifactPaths(artifactDir, relativePaths) {
  const artifacts = [];
  for (const relativePath of relativePaths) {
    const fullPath = path.join(artifactDir, relativePath);
    try {
      await fs.access(fullPath);
      artifacts.push(fullPath);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return artifacts;
}

async function buildManifest(rootDir, artifactDir, extra = {}) {
  const files = (await listFiles(rootDir)).filter((relativePath) => !relativePath.startsWith("repo/temp-clone/"));
  const entries = await Promise.all(
    files.map(async (relativePath) => {
      const fullPath = path.join(rootDir, relativePath);
      const stat = await fs.stat(fullPath);
      return {
        path: relativePath,
        bytes: stat.size,
        sha256: await sha256File(fullPath)
      };
    })
  );

  const manifest = {
    schema: "aidevdept.artifact-manifest.v1",
    created_at: nowIso(),
    ...extra,
    file_count: entries.length,
    files: entries
  };
  await ensureDir(artifactDir);
  await fs.writeFile(path.join(artifactDir, "artifact-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

function makeSmokeTest(sourceFile) {
  return `import assert from "node:assert/strict";
import { runPipelineSmoke } from "../${sourceFile}";

const result = runPipelineSmoke({ check: "unit" });
assert.equal(result.status, "ok");
assert.equal(result.input.check, "unit");
assert.ok(result.summary !== null);
assert.notEqual(typeof result.summary, "undefined");
if (typeof result.summary === "string") {
  assert.ok(result.summary.length > 0);
} else {
  assert.equal(typeof result.summary, "object");
}

console.log(JSON.stringify({ status: "ok", checks: 4, summary: result.summary }));
`;
}

function makeQaTest(sourceFile) {
  return `import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runPipelineSmoke } from "../${sourceFile}";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const spec = JSON.parse(fs.readFileSync(path.join(root, "pipeline", "spec.json"), "utf8"));
const input = { check: "independent-qa", spec_title: spec.title };
const result = runPipelineSmoke(input);

function normalizeIdentity(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]+/gi, "-")
    .replace(/^-|-$/g, "");
}

function containsIdentity(value, expected) {
  if (value === expected) return true;
  if (typeof value === "string" || typeof value === "number") {
    const actualIdentity = normalizeIdentity(value);
    const expectedIdentity = normalizeIdentity(expected);
    if (!actualIdentity || !expectedIdentity) return false;
    return (
      actualIdentity === expectedIdentity ||
      actualIdentity.includes(expectedIdentity) ||
      expectedIdentity.includes(actualIdentity)
    );
  }
  if (Array.isArray(value)) {
    return value.some((entry) => containsIdentity(entry, expected));
  }
  if (value && typeof value === "object") {
    return Object.values(value).some((entry) => containsIdentity(entry, expected));
  }
  return false;
}

assert.equal(result.status, "ok");
assert.ok(containsIdentity(result.agent, spec.agent_id), "agent identity must include spec agent_id");
assert.ok(containsIdentity(result.sprint, spec.sprint_id), "sprint identity must include spec sprint_id");
assert.ok(containsIdentity(result.task, spec.title), "task identity must include spec title");
assert.equal(result.input.check, input.check);
assert.ok(Object.prototype.hasOwnProperty.call(result, "summary"));
assert.notEqual(result.summary, null);
assert.equal(typeof result, "object");
assert.ok(!Object.keys(result).some((key) => /secret|token|api[_-]?key/i.test(key)));

console.log(JSON.stringify({
  status: "ok",
  checks: 7,
  author: "test_author",
  contract: "pipeline-spec",
  title: spec.title
}));
`;
}

function makeBuildScript(sourceFile) {
  return `import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const root = process.cwd();
const source = path.join(root, ${JSON.stringify(sourceFile)});
const distDir = path.join(root, "dist");
const target = path.join(distDir, "pipeline-smoke.bundle.mjs");
await fs.mkdir(distDir, { recursive: true });
const content = await fs.readFile(source, "utf8");
const banner = "// Generated by AI Dev Department pipeline build gate.\\n";
await fs.writeFile(target, banner + content);
const bundle = await fs.readFile(target);
const report = {
  status: "ok",
  source: ${JSON.stringify(sourceFile)},
  output: "dist/pipeline-smoke.bundle.mjs",
  sha256: crypto.createHash("sha256").update(bundle).digest("hex"),
  bytes: bundle.length
};
await fs.writeFile(path.join(distDir, "build-report.json"), JSON.stringify(report, null, 2) + "\\n");
console.log(JSON.stringify(report));
`;
}

function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function makeVisualHarness(task, sourceFile) {
  const deliverables = (task.deliverables || [])
    .slice(0, 6)
    .map((item) => `<li>${escapeHtml(item)}</li>`)
    .join("");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(task.title)} visual QA</title>
    <style>
      :root {
        color-scheme: dark;
        --bg: #111418;
        --panel: #191f26;
        --panel-2: #202832;
        --line: #33404d;
        --text: #edf4f7;
        --muted: #9cacb8;
        --teal: #2dd4bf;
        --amber: #f59e0b;
        --blue: #60a5fa;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-width: 320px;
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        color: var(--text);
        background: var(--bg);
      }
      main {
        width: min(1120px, calc(100vw - 32px));
        margin: 0 auto;
        padding: 24px 0;
      }
      header {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 16px;
        align-items: start;
        padding: 18px;
        border: 1px solid var(--line);
        border-radius: 8px;
        background: var(--panel);
      }
      h1, h2, p { margin: 0; }
      h1 { font-size: 28px; line-height: 1.1; letter-spacing: 0; }
      h2 { font-size: 16px; line-height: 1.2; letter-spacing: 0; }
      p, li, span { color: var(--muted); line-height: 1.45; }
      .badge {
        display: inline-flex;
        align-items: center;
        min-height: 30px;
        padding: 0 10px;
        border: 1px solid #2dd4bf80;
        border-radius: 999px;
        color: #d9fffb;
        background: #112321;
        white-space: nowrap;
      }
      .grid {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(260px, .55fr);
        gap: 14px;
        margin-top: 14px;
      }
      section {
        min-width: 0;
        padding: 16px;
        border: 1px solid var(--line);
        border-radius: 8px;
        background: var(--panel);
      }
      .stack {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 12px;
      }
      .stack span {
        min-height: 28px;
        padding: 5px 9px;
        border: 1px solid var(--line);
        border-radius: 999px;
        background: var(--panel-2);
      }
      ul { margin: 12px 0 0; padding-left: 20px; }
      code {
        display: block;
        overflow-wrap: anywhere;
        margin-top: 10px;
        padding: 10px;
        border: 1px solid var(--line);
        border-radius: 8px;
        color: #d8e7ef;
        background: #0f1318;
      }
      @media (max-width: 720px) {
        main { width: min(100vw - 20px, 560px); padding: 10px 0; }
        header, .grid { grid-template-columns: 1fr; }
        h1 { font-size: 22px; }
        .badge { justify-self: start; }
      }
    </style>
  </head>
  <body>
    <main data-visual-root>
      <header>
        <div>
          <h1>${escapeHtml(task.title)}</h1>
          <p>${escapeHtml(task.task || "Generated implementation preview.")}</p>
        </div>
        <span class="badge">visual qa harness</span>
      </header>
      <div class="grid">
        <section>
          <h2>Contract</h2>
          <p>The preview checks whether a UI-capable task has a stable, scannable surface across desktop and mobile screenshots.</p>
          <div class="stack">
            <span>independent qa</span>
            <span>responsive</span>
            <span>artifact-backed</span>
          </div>
        </section>
        <section>
          <h2>Deliverables</h2>
          <ul>${deliverables || "<li>Implementation patch</li><li>QA report</li><li>Artifact manifest</li>"}</ul>
        </section>
      </div>
      <section style="margin-top: 14px;">
        <h2>Source under review</h2>
        <code>${escapeHtml(sourceFile)}</code>
      </section>
    </main>
  </body>
</html>
`;
}

function makeVisualQaScript(appRoot) {
  return `import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const appRoot = ${JSON.stringify(appRoot)};
const reportPath = path.join(root, "visual", "visual-qa-report.json");
const screenshotDir = path.join(root, "visual", "screenshots");

function nowIso() {
  return new Date().toISOString();
}

async function writeReport(report) {
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify({
    schema: "aidevdept.visual-qa-report.v1",
    created_at: nowIso(),
    ...report
  }, null, 2) + "\\n");
}

async function main() {
  let chromium;
  try {
    try {
      ({ chromium } = await import("playwright"));
    } catch (primaryError) {
      ({ chromium } = await import(pathToFileURL(path.join(appRoot, "node_modules", "playwright", "index.mjs")).href));
    }
  } catch (error) {
    await writeReport({
      status: "skipped",
      classification: "environment",
      reason: "playwright package is not available",
      error: String(error?.message || error).slice(0, 500)
    });
    return;
  }

  let browser;
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    await writeReport({
      status: "skipped",
      classification: "environment",
      reason: "Playwright Chromium is not installed or cannot launch.",
      error: String(error?.message || error).slice(0, 500)
    });
    return;
  }

  const viewports = [
    { name: "desktop", width: 1280, height: 820 },
    { name: "mobile", width: 390, height: 844 }
  ];
  const screenshots = [];
  const metrics = [];

  try {
    await fs.mkdir(screenshotDir, { recursive: true });
    const url = pathToFileURL(path.join(root, "visual", "index.html")).href;

    for (const viewport of viewports) {
      const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height } });
      await page.goto(url);
      await page.waitForLoadState("load");
      const screenshot = path.join(screenshotDir, viewport.name + ".png");
      await page.screenshot({ path: screenshot, fullPage: true });
      screenshots.push(path.relative(root, screenshot));
      const metric = await page.evaluate(() => {
        const elements = Array.from(document.querySelectorAll("body *"));
        const overflow = elements
          .filter((element) => {
            const style = window.getComputedStyle(element);
            if (style.display === "none" || style.visibility === "hidden") return false;
            return element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1;
          })
          .slice(0, 12)
          .map((element) => ({
            tag: element.tagName.toLowerCase(),
            className: String(element.className || ""),
            text: String(element.textContent || "").trim().slice(0, 80),
            clientWidth: element.clientWidth,
            scrollWidth: element.scrollWidth,
            clientHeight: element.clientHeight,
            scrollHeight: element.scrollHeight
          }));
        return {
          title: document.title,
          bodyTextLength: document.body.innerText.length,
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          overflowCount: overflow.length,
          overflow
        };
      });
      metrics.push({ viewport: viewport.name, width: viewport.width, height: viewport.height, ...metric });
      await page.close();
    }

    const overflowCount = metrics.reduce((sum, metric) => sum + metric.overflowCount, 0);
    const status = overflowCount > 0 ? "fail" : "pass";
    await writeReport({
      status,
      classification: status === "pass" ? "passed" : "layout",
      screenshots,
      metrics,
      checks: {
        viewports: viewports.length,
        overflow_count: overflowCount
      }
    });
    if (status !== "pass") {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

main().catch(async (error) => {
  await writeReport({
    status: "fail",
    classification: "unknown",
    reason: "Visual QA crashed.",
    error: String(error?.stack || error?.message || error).slice(0, 1000)
  });
  process.exitCode = 1;
});
`;
}

function makeArchitectReview({ task, project, repoStatus, sprintId, agentId }) {
  const protectedPaths = repoStatus?.profile?.protected_paths || project?.repo?.protected_paths || [];
  const taskText = [task.title, task.task, task.stack, ...(task.deliverables || [])].join(" ").toLowerCase();
  const destructiveIntent = /\bfastboot\s+(flash|erase|format|oem|flashing)\b|rm\s+-rf|mkfs|dd\s+if=|bootloader unlock/i.test(taskText);
  const linuxOnlyViolations = [];
  if (/\baosp\b|android|андроид|аоср|\bfastboot\b/i.test(taskText)) {
    linuxOnlyViolations.push({
      type: "linux_only_no_android_route",
      message: "Task references Android/AOSP/fastboot route; this project only allows Linux-first urOS work."
    });
  }
  if (destructiveIntent) {
    linuxOnlyViolations.push({
      type: "destructive_operation",
      message: "Task references destructive flash/erase/unlock/write operation."
    });
  }
  const status = linuxOnlyViolations.length ? "blocked" : "pass";
  const findings = [
    "Work must remain in isolated workspace artifacts until human acceptance.",
    "Target repository must not be mutated automatically.",
    "Hardware flashing and destructive deploy operations remain manual-gated.",
    "Linux-only policy / No Android route is enforced for architecture and device work.",
    protectedPaths.length ? `Protected paths: ${protectedPaths.join(", ")}` : "Protected paths are not configured."
  ];
  if (destructiveIntent) findings.push("Destructive device/repo operation was requested.");
  if (linuxOnlyViolations.some((violation) => violation.type === "linux_only_no_android_route")) {
    findings.push("Linux-only policy / No Android route violation was detected.");
  }

  const report = {
    schema: "aidevdept.architect-review.v1",
    created_at: nowIso(),
    role: "system_architect",
    status,
    sprint_id: sprintId,
    agent_id: agentId,
    title: task.title,
    stack: task.stack,
    repo: {
      configured: Boolean(repoStatus?.configured),
      mode: repoStatus?.mode || "none",
      clean: Boolean(repoStatus?.clean),
      protected_paths: protectedPaths
    },
    policy: {
      id: "linux_only_no_android_route",
      label: "Linux-only policy / No Android route",
      status: linuxOnlyViolations.length ? "blocked" : "pass",
      violations: linuxOnlyViolations
    },
    findings,
    decision:
      status === "pass"
        ? "Proceed with safe model patch, repo change package and gated release evidence."
        : "Block this task until the request is reframed into a non-destructive Linux-only workflow."
  };

  const adr = [
    `# ADR: ${task.title}`,
    "",
    "Status: proposed",
    `Sprint: ${sprintId}`,
    `Agent: ${agentId}`,
    `Created: ${report.created_at}`,
    "",
    "## Context",
    "",
    task.task,
    "",
    "## Decision",
    "",
    report.decision,
    "",
    "## Boundaries",
    "",
    ...findings.map((finding) => `- ${finding}`),
    ""
  ].join("\n");

  return { report, adr };
}

function makeSpec({ task, projectId, sprintId, agentId }) {
  return {
    schema: "aidevdept.pipeline-spec.v1",
    project_id: projectId,
    sprint_id: sprintId,
    agent_id: agentId,
    title: task.title,
    task: task.task,
    stack: task.stack,
    deliverables: task.deliverables || [],
    tests_required: Boolean(task.tests_required),
    gates: Object.keys(GATE_LABELS),
    created_at: nowIso()
  };
}

function normalizePipeline(previousPipeline, workspaceDir, artifactDir) {
  const seed = gateSeed();
  if (!previousPipeline) {
    return {
      schema: PIPELINE_SCHEMA,
      execution_mode: "local-real",
      workspace: workspaceDir,
      artifact_dir: artifactDir,
      started_at: nowIso(),
      completed_at: null,
      gates: seed
    };
  }

  const previousById = new Map((previousPipeline.gates || []).map((gate) => [gate.id, gate]));
  return {
    ...previousPipeline,
    schema: PIPELINE_SCHEMA,
    execution_mode: previousPipeline.execution_mode || "local-real",
    workspace: workspaceDir,
    artifact_dir: artifactDir,
    completed_at: null,
    gates: seed.map((gate) => ({
      ...gate,
      ...(previousById.get(gate.id) || {}),
      label: gate.label
    }))
  };
}

function gateSeed() {
  return Object.entries(GATE_LABELS).map(([id, label]) => ({
    id,
    label,
    status: "pending",
    started_at: null,
    completed_at: null,
    details: ""
  }));
}

function gateStatus(pipeline, gateId, patch) {
  return {
    ...pipeline,
    gates: pipeline.gates.map((gate) => (gate.id === gateId ? { ...gate, ...patch } : gate))
  };
}

function completedGate(pipeline, gateId, status, details, output = null) {
  return gateStatus(pipeline, gateId, {
    status,
    details,
    output,
    completed_at: nowIso()
  });
}

async function runGateCommand({ workspaceDir, command, args, optional = false }) {
  const result = await runSandboxedCommand({
    command,
    args,
    cwd: workspaceDir,
    optional
  });
  const status = result.ok ? "pass" : result.skipped ? "skipped" : result.blocked ? "blocked" : "fail";
  return { status, result };
}

function compactCommandResult({ status, result }) {
  return {
    status,
    command: result.command,
    stdout: String(result.stdout || "").slice(0, 1200),
    stderr: String(result.stderr || "").slice(0, 1200),
    blocked: Boolean(result.blocked),
    skipped: Boolean(result.skipped)
  };
}

function classifyQaFailure(check, commandResult) {
  const stderr = String(commandResult?.result?.stderr || commandResult?.stderr || "");
  if (commandResult?.status === "blocked" || /policy|allowlist|blocked/i.test(stderr)) return "environment";
  if (/not installed|not on PATH|ENOENT/i.test(stderr)) return "environment";
  if (check === "syntax") return "implementation";
  if (/AssertionError|assert/i.test(stderr)) return "implementation";
  if (/Cannot find module|ERR_MODULE_NOT_FOUND|spec\.json|qa\.test/i.test(stderr)) return "test_contract";
  if (check === "smoke" || check === "qa") return "implementation";
  return "unknown";
}

async function runQualityAssuranceCommands({ workspaceDir, sourceFile }) {
  const checks = [];

  const syntax = await runGateCommand({ workspaceDir, command: "node", args: ["--check", sourceFile] });
  checks.push({ name: "syntax", ...compactCommandResult(syntax) });
  if (syntax.status !== "pass") {
    return {
      status: syntax.status,
      classification: classifyQaFailure("syntax", syntax),
      details: syntax.result.stderr || "Syntax check failed.",
      checks
    };
  }

  const smoke = await runGateCommand({ workspaceDir, command: "node", args: ["tests/smoke.test.mjs"] });
  checks.push({ name: "smoke", ...compactCommandResult(smoke) });
  if (smoke.status !== "pass") {
    return {
      status: smoke.status,
      classification: classifyQaFailure("smoke", smoke),
      details: smoke.result.stderr || "Smoke test failed.",
      checks
    };
  }

  const qa = await runGateCommand({ workspaceDir, command: "node", args: ["tests/qa.test.mjs"] });
  checks.push({ name: "qa", ...compactCommandResult(qa) });
  return {
    status: qa.status,
    classification: qa.status === "pass" ? "passed" : classifyQaFailure("qa", qa),
    details: qa.status === "pass" ? "Syntax, smoke and independent QA tests passed." : qa.result.stderr || "Independent QA test failed.",
    checks
  };
}

function qaOutput(attempts, reportPath) {
  const latest = attempts[attempts.length - 1];
  return {
    status: latest.status,
    classification: latest.classification,
    report: reportPath,
    attempts: attempts.map((attempt) => ({
      attempt: attempt.attempt,
      status: attempt.status,
      classification: attempt.classification,
      details: attempt.details,
      checks: attempt.checks.map((check) => ({
        name: check.name,
        status: check.status,
        command: check.command
      }))
    }))
  };
}

function isUiCapableTask(task) {
  const haystack = [
    task.title,
    task.task,
    task.stack,
    ...(task.deliverables || [])
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return /ui|ux|visual|frontend|front-end|interface|screen|page|dashboard|component|shell|app|view|layout|интерфейс|экран|визуал|дашборд|панель|оболочк/.test(
    haystack
  );
}

async function runVisualQa({ workspaceDir, task, sourceFile, sourceSlug, visualBaselineDir, changedFiles }) {
  const reportPath = "visual/visual-qa-report.json";
  if (!isUiCapableTask(task)) {
    const report = {
      schema: "aidevdept.visual-qa-report.v1",
      created_at: nowIso(),
      status: "skipped",
      classification: "not_ui_capable",
      reason: "Task does not describe a UI-capable surface.",
      diff: {
        status: "skipped",
        classification: "not_ui_capable"
      }
    };
    await writeJson(workspaceDir, reportPath, report);
    changedFiles.add(reportPath);
    return {
      status: "skipped",
      details: report.reason,
      output: report
    };
  }

  const harnessPath = await writeText(workspaceDir, "visual/index.html", makeVisualHarness(task, sourceFile));
  const scriptPath = await writeText(workspaceDir, "scripts/visual-qa.mjs", makeVisualQaScript(config.rootDir));
  changedFiles.add(harnessPath);
  changedFiles.add(scriptPath);

  const command = await runGateCommand({ workspaceDir, command: "node", args: ["scripts/visual-qa.mjs"] });
  const report =
    (await readJsonIfExists(path.join(workspaceDir, reportPath))) || {
      schema: "aidevdept.visual-qa-report.v1",
      created_at: nowIso(),
      status: command.status === "pass" ? "pass" : command.status,
      classification: command.status === "pass" ? "passed" : "unknown",
      reason: command.result.stderr || "Visual QA did not publish a report."
    };
  changedFiles.add(reportPath);
  for (const screenshot of report.screenshots || []) {
    changedFiles.add(screenshot);
  }

  if (report.status === "skipped") {
    const diffReport = {
      schema: "aidevdept.visual-diff-report.v1",
      created_at: nowIso(),
      status: "skipped",
      classification: report.classification || "environment",
      surface: sourceSlug,
      comparisons: [],
      reason: report.reason || "Visual QA skipped before screenshot diff."
    };
    await writeJson(workspaceDir, "visual/visual-diff-report.json", diffReport);
    changedFiles.add("visual/visual-diff-report.json");
    return {
      status: "skipped",
      details: report.reason || "Visual QA skipped.",
      output: { ...report, diff: diffReport }
    };
  }

  const diffReport = await compareVisualDiff({
    workspaceDir,
    baselineDir: visualBaselineDir,
    screenshots: report.screenshots || [],
    surface: sourceSlug,
    changedFiles
  });
  const visualStatus = report.status === "pass" && command.status === "pass" && diffReport.status === "pass" ? "pass" : "fail";
  const visualDetails =
    visualStatus === "pass"
      ? `Visual QA passed across ${(report.screenshots || []).length} screenshot(s); diff ${diffReport.classification}.`
      : diffReport.status !== "pass"
        ? `Visual diff failed: max ratio ${Number(diffReport.max_diff_ratio || 0).toFixed(4)}.`
        : report.reason || command.result.stderr || "Visual QA failed.";

  return {
    status: visualStatus,
    details: visualDetails,
    output: { ...report, diff: diffReport }
  };
}

function calculateQualityScore({ qa, visualQa, repairSummaries, skippedCount }) {
  let score = 100;
  if (qa?.status !== "pass") score -= 45;
  if (visualQa?.status === "fail") score -= 25;
  if (visualQa?.status === "skipped") score -= 5;
  score -= Math.min(24, repairSummaries.length * 8);
  score -= Math.min(10, skippedCount * 2);
  return Math.max(0, Math.min(100, score));
}

function gateById(pipeline, gateId) {
  return pipeline.gates.find((gate) => gate.id === gateId);
}

function makeCiMatrix({ pipeline, qa, visualQa, qemu, buildResult, repoPackage, ownershipReview }) {
  const checks = [
    { id: "repo_preflight", status: gateById(pipeline, "repo_preflight")?.status || "unknown" },
    { id: "architect_review", status: gateById(pipeline, "architect_review")?.status || "unknown" },
    { id: "ownership_review", status: ownershipReview?.status || gateById(pipeline, "ownership_review")?.status || "unknown" },
    { id: "repo_patch_apply", status: repoPackage?.status || "unknown" },
    { id: "syntax_smoke_qa", status: qa?.status || "unknown" },
    { id: "build", status: buildResult?.ok ? "pass" : "fail" },
    { id: "visual_qa", status: visualQa?.status || "unknown" },
    { id: "qemu_smoke", status: qemu?.status || "unknown", non_blocking: true }
  ];
  const blockingFailed = checks.filter((check) => !check.non_blocking && !["pass", "skipped"].includes(check.status));
  return {
    schema: "aidevdept.ci-matrix.v1",
    created_at: nowIso(),
    status: blockingFailed.length ? "fail" : "pass",
    checks,
    blocking_failures: blockingFailed
  };
}

function makeReleaseManifest({
  projectId,
  sprintId,
  agentId,
  task,
  sourceFile,
  repoPackage,
  qa,
  visualQa,
  ownershipReview,
  ciMatrix,
  qemu,
  buildResult,
  qualityScore
}) {
  return {
    schema: "aidevdept.release-manifest.v1",
    created_at: nowIso(),
    project_id: projectId,
    sprint_id: sprintId,
    agent_id: agentId,
    title: task.title,
    source_file: sourceFile,
    status: ciMatrix.status === "pass" ? "ready_for_human_accept" : "blocked",
    quality_score: qualityScore,
    repo: {
      status: repoPackage?.status,
      target_branch: repoPackage?.target_branch,
      files: repoPackage?.files || [],
      package_files: repoPackage?.package_files,
      temp_clone: repoPackage?.temp_clone,
      target_repo_mutated: false,
      temp_clone_applied: Boolean(repoPackage?.temp_clone?.applied),
      diff_files: repoPackage?.temp_clone?.diff_files || repoPackage?.diff_summary?.diff_files || []
    },
    evidence: {
      qa_status: qa?.status,
      visual_status: visualQa?.status,
      visual_diff_status: visualQa?.diff?.status,
      visual_diff_ratio: visualQa?.diff?.max_diff_ratio,
      ownership_status: ownershipReview?.status,
      visual_screenshots: visualQa?.screenshots || [],
      qemu_status: qemu?.status,
      build_command: buildResult?.command,
      build_stdout: String(buildResult?.stdout || "").slice(0, 500)
    },
    rollback: {
      strategy: "Do not apply repo/change.patch or discard the uncommitted target branch before human acceptance.",
      target_repo_mutated: false,
      temp_clone_applied: Boolean(repoPackage?.temp_clone?.applied)
    },
    device_gate: {
      hardware_deploy: "locked",
      reason: "Destructive device operations require a separate manual approval workflow."
    }
  };
}

function makeAcceptanceGate({ releaseManifest, ciMatrix }) {
  const ready = releaseManifest.status === "ready_for_human_accept" && ciMatrix.status === "pass";
  return {
    schema: "aidevdept.human-acceptance-gate.v1",
    created_at: nowIso(),
    status: ready ? "ready_for_human_accept" : "blocked",
    ready,
    required_action: ready
      ? "Human reviewer may inspect artifacts and apply the safe repo change package manually."
      : "Resolve blocking CI or architecture failures before human acceptance.",
    auto_merge: false,
    auto_push: false,
    hardware_deploy: "locked"
  };
}

export async function executeAgentPipeline({
  projectId,
  sprintId,
  agentId,
  task,
  project = {},
  workspaceDir,
  artifactDir,
  memoryDir = null,
  visualBaselineDir = null,
  getOwnershipClaims = null,
  reserveOwnershipClaims = null,
  previousPipeline = null,
  onProgress,
  onPipeline
}) {
  await ensureDir(workspaceDir);
  await ensureDir(artifactDir);

  let pipeline = normalizePipeline(previousPipeline, workspaceDir, artifactDir);

  const sourceSlug = slugify(task.title || task.id || agentId) || agentId;
  const sourceFile = `src/${sourceSlug}.mjs`;
  const changedFiles = new Set();
  let modelPatch = null;
  let modelPatchSummary = null;
  const repairSummaries = [];
  let repoStatus = null;
  let repoPackage = null;
  let architectReview = null;
  let ownershipReview = null;
  let qa = null;
  let visualQa = null;
  let buildResult = null;
  let qemuResult = null;
  let ciMatrix = null;
  let releaseManifest = null;
  let acceptanceGate = null;

  async function startGate(gateId) {
    pipeline = gateStatus(pipeline, gateId, {
      status: "running",
      started_at: nowIso(),
      details: ""
    });
    await onPipeline?.(pipeline);
    await onProgress?.(gateId, `${GATE_LABELS[gateId]} started.`);
  }

  async function finishGate(gateId, status, details, output = null) {
    pipeline = completedGate(pipeline, gateId, status, details, output);
    await onPipeline?.(pipeline);
    await onProgress?.(gateId, `${GATE_LABELS[gateId]} ${status}: ${details}`);
    if (status === "fail" || status === "blocked") {
      throw new Error(`${GATE_LABELS[gateId]} ${status}: ${details}`);
    }
  }

  await startGate("repo_preflight");
  repoStatus = await inspectRepo(project);
  const repoStatusPath = await writeJson(workspaceDir, "repo/status.json", repoStatus);
  changedFiles.add(repoStatusPath);
  await finishGate(
    "repo_preflight",
    repoStatus.configured ? (repoStatus.blocked ? "blocked" : "pass") : "skipped",
    repoStatus.reason || (repoStatus.configured ? "Repository preflight completed." : "Repository is not configured."),
    repoStatus
  );

  await startGate("spec");
  const specPath = await writeText(
    workspaceDir,
    "pipeline/spec.json",
    `${JSON.stringify(makeSpec({ task, projectId, sprintId, agentId }), null, 2)}\n`
  );
  changedFiles.add(specPath);
  await finishGate("spec", "pass", "Spec contract written.", { file: specPath });

  await startGate("architect_review");
  const architect = makeArchitectReview({ task, project, repoStatus, sprintId, agentId });
  architectReview = architect.report;
  const architecturePath = await writeText(workspaceDir, "reports/architecture-decision-record.md", architect.adr);
  const architectureReportPath = await writeJson(workspaceDir, "reports/architect-review.json", architectReview);
  changedFiles.add(architecturePath);
  changedFiles.add(architectureReportPath);
  if (memoryDir) {
    const memoryAdrPath = path.join("adr", `${sprintId}-${agentId}-${sourceSlug}.md`);
    await ensureDir(path.join(memoryDir, "adr"));
    await fs.writeFile(path.join(memoryDir, memoryAdrPath), architect.adr);
    architectReview.memory_path = memoryAdrPath;
  }
  await finishGate(
    "architect_review",
    architectReview.status,
    architectReview.status === "pass" ? "Architecture boundaries documented." : architectReview.decision,
    { file: architecturePath, report: architectureReportPath, memory_path: architectReview.memory_path }
  );

  await startGate("model_patch");
  modelPatch = await generateModelPatch({
    projectId,
    sprintId,
    agentId,
    task,
    sourceFile
  });
  modelPatchSummary = summarizePatch(modelPatch);
  const modelPatchPath = await writeText(
    workspaceDir,
    "pipeline/model-patch.json",
    `${JSON.stringify(modelPatchSummary, null, 2)}\n`
  );
  changedFiles.add(modelPatchPath);
  await finishGate(
    "model_patch",
    "pass",
    `${modelPatch.provider} generated ${modelPatch.files.length} patch file(s).`,
    {
      file: modelPatchPath,
      provider: modelPatch.provider,
      model: modelPatch.model,
      files: modelPatchSummary.files
    }
  );

  await startGate("ownership_review");
  const existingClaims = typeof getOwnershipClaims === "function" ? await getOwnershipClaims() : [];
  ownershipReview = reviewOwnership({
    project,
    repoStatus,
    patchSummary: modelPatchSummary,
    sprintId,
    agentId,
    task,
    existingClaims
  });
  if (ownershipReview.status === "pass" && typeof reserveOwnershipClaims === "function") {
    const reservation = await reserveOwnershipClaims({
      agentId,
      claims: ownershipReview.claims
    });
    if (!reservation.reserved) {
      ownershipReview = {
        ...ownershipReview,
        status: "blocked",
        violations: [
          ...ownershipReview.violations,
          ...makeReserveConflictViolations(reservation.conflicts)
        ]
      };
    }
    ownershipReview.reservation = {
      reserved: Boolean(reservation.reserved),
      conflict_count: reservation.conflicts?.length || 0
    };
  }
  const ownershipReportPath = await writeJson(workspaceDir, "reports/ownership-review.json", ownershipReview);
  changedFiles.add(ownershipReportPath);
  await finishGate(
    "ownership_review",
    ownershipReview.status,
    ownershipReview.status === "pass"
      ? `${ownershipReview.claims.length} ownership claim(s) reserved.`
      : ownershipReview.status === "skipped"
        ? "Ownership enforcement is disabled."
        : `${ownershipReview.violations.length} ownership violation(s) found.`,
    {
      file: ownershipReportPath,
      claims: ownershipReview.claims.length,
      warnings: ownershipReview.warnings.length,
      violations: ownershipReview.violations.length
    }
  );

  await startGate("repo_patch_apply");
  repoPackage = await createRepoChangePackage({
    workspaceDir,
    project,
    repoStatus,
    sprintId,
    agentId,
    patchSummary: modelPatchSummary,
    patch: modelPatch
  });
  changedFiles.add("repo/change-package.json");
  changedFiles.add("repo/change.patch");
  changedFiles.add("repo/temp-clone-diff.patch");
  changedFiles.add("repo/temp-clone-status.json");
  changedFiles.add("repo/temp-clone-diff-stat.txt");
  await finishGate(
    "repo_patch_apply",
    repoPackage.status,
    repoPackage.reason,
    {
      target_branch: repoPackage.target_branch,
      files: repoPackage.files,
      package_files: repoPackage.package_files,
      diff_summary: repoPackage.diff_summary
    }
  );

  await startGate("implementation");
  const appliedPatch = await applyModelPatch({ workspaceDir, patch: modelPatch });
  const testPath = await writeText(workspaceDir, "tests/smoke.test.mjs", makeSmokeTest(sourceFile));
  const buildScriptPath = await writeText(workspaceDir, "scripts/build.mjs", makeBuildScript(sourceFile));
  const readmePath = await writeText(
    workspaceDir,
    "README.md",
    `# ${task.title}\n\nGenerated by AI Dev Department pipeline v3.1.\n\nImplementation patch provider: ${modelPatch.provider}\nModel: ${modelPatch.model}\n\n${modelPatch.summary}\n\nRepo package: repo/change-package.json and repo/change.patch\nTemp clone diff: repo/temp-clone-diff.patch\nRelease evidence: release/release-manifest.json\n\nRun:\n\n\`\`\`bash\nnode tests/smoke.test.mjs\nnode tests/qa.test.mjs\nnode scripts/build.mjs\nnode scripts/visual-qa.mjs\n\`\`\`\n`
  );
  [...appliedPatch.map((file) => file.path), testPath, buildScriptPath, readmePath].forEach((file) => changedFiles.add(file));
  await finishGate("implementation", "pass", "Model patch applied and support files written.", {
    model_patch: modelPatchSummary,
    files: [...appliedPatch.map((file) => file.path), testPath, buildScriptPath, readmePath]
  });

  await startGate("test_author");
  const qaTestPath = await writeText(workspaceDir, "tests/qa.test.mjs", makeQaTest(sourceFile));
  const testAuthorReport = {
    schema: "aidevdept.test-author-report.v1",
    created_at: nowIso(),
    role: "test_author",
    source: "pipeline spec and task contract",
    file: qaTestPath,
    checks: [
      "status ok",
      "agent id matches spec",
      "sprint id matches spec",
      "task title matches spec",
      "input echo contract",
      "summary exists",
      "no secret-like top-level fields"
    ]
  };
  const testAuthorReportPath = await writeJson(workspaceDir, "reports/test-author-report.json", testAuthorReport);
  changedFiles.add(qaTestPath);
  changedFiles.add(testAuthorReportPath);
  await finishGate("test_author", "pass", "Independent QA test generated from spec contract.", testAuthorReport);

  await startGate("qa_runner");
  const qaAttempts = [];
  let qaRun = await runQualityAssuranceCommands({ workspaceDir, sourceFile });
  qaAttempts.push({ attempt: 1, ...qaRun });

  if (qaRun.status !== "pass" && qaRun.classification === "implementation") {
    pipeline = gateStatus(pipeline, "qa_runner", {
      status: "running",
      details: "Initial QA failed; debugger repair requested.",
      output: qaOutput(qaAttempts, "reports/qa-report.json")
    });
    await onPipeline?.(pipeline);
    await onProgress?.("qa_runner", "Initial QA failed; debugger repair requested.");

    await startGate("debugger_repair");
    const currentSource = await fs.readFile(path.join(workspaceDir, sourceFile), "utf8");
    const repairPatch = await generateRepairPatch({
      projectId,
      sprintId,
      agentId,
      task,
      sourceFile,
      currentSource,
      failure: qaRun.details
    });
    const repairSummary = summarizePatch(repairPatch);
    repairSummaries.push(repairSummary);
    const repairPath = await writeText(
      workspaceDir,
      `pipeline/model-repair-${repairSummaries.length}.json`,
      `${JSON.stringify(repairSummary, null, 2)}\n`
    );
    changedFiles.add(repairPath);
    const appliedRepair = await applyModelPatch({ workspaceDir, patch: repairPatch });
    appliedRepair.forEach((file) => changedFiles.add(file.path));
    await onProgress?.(
      "debugger_repair",
      `${repairPatch.provider} repair patch applied; rerunning QA.`
    );
    await finishGate("debugger_repair", "pass", "Repair patch applied after implementation QA failure.", repairSummary);
    qaRun = await runQualityAssuranceCommands({ workspaceDir, sourceFile });
    qaAttempts.push({ attempt: 2, ...qaRun, repair: repairSummary });
  } else {
    await startGate("debugger_repair");
    await finishGate(
      "debugger_repair",
      "skipped",
      qaRun.status === "pass"
        ? "No debugger repair needed."
        : `QA failure classified as ${qaRun.classification}; debugger repair not eligible.`,
      { classification: qaRun.classification }
    );
  }

  qa = {
    schema: "aidevdept.qa-report.v1",
    created_at: nowIso(),
    status: qaRun.status,
    classification: qaRun.classification,
    report: "reports/qa-report.json",
    test_author: testAuthorReport,
    runner: qaOutput(qaAttempts, "reports/qa-report.json")
  };
  const qaReportPath = await writeJson(workspaceDir, "reports/qa-report.json", qa);
  changedFiles.add(qaReportPath);
  await finishGate(
    "qa_runner",
    qaRun.status,
    qaRun.status === "pass"
      ? repairSummaries.length
        ? "Independent QA passed after debugger repair."
        : qaRun.details
      : qaRun.details,
    qa.runner
  );

  await startGate("build");
  const build = await runGateCommand({ workspaceDir, command: "node", args: ["scripts/build.mjs"] });
  buildResult = build.result;
  await finishGate(
    "build",
    build.status,
    build.status === "pass" ? "Build artifact produced." : build.result.stderr || "Build failed.",
    build.result
  );

  await startGate("visual_qa");
  const visual = await runVisualQa({
    workspaceDir,
    task,
    sourceFile,
    sourceSlug,
    visualBaselineDir,
    changedFiles
  });
  visualQa = {
    schema: "aidevdept.visual-qa.v2",
    status: visual.status,
    classification: visual.output?.classification || visual.status,
    surface: sourceSlug,
    report: "visual/visual-qa-report.json",
    diff_report: "visual/visual-diff-report.json",
    diff: visual.output?.diff || null,
    screenshots: visual.output?.screenshots || [],
    metrics: (visual.output?.metrics || []).map((metric) => ({
      viewport: metric.viewport,
      width: metric.width,
      height: metric.height,
      overflowCount: metric.overflowCount,
      bodyTextLength: metric.bodyTextLength
    })),
    reason: visual.output?.reason || visual.details
  };
  await finishGate("visual_qa", visual.status, visual.details, visualQa);

  await startGate("qemu_smoke");
  const qemu = await runGateCommand({
    workspaceDir,
    command: "qemu-system-aarch64",
    args: ["--version"],
    optional: true
  });
  qemuResult = { status: qemu.status === "pass" ? "pass" : "skipped", result: qemu.result };
  await finishGate(
    "qemu_smoke",
    qemuResult.status,
    qemu.status === "pass"
      ? "QEMU ARM64 binary is available for future image boot tests."
      : "QEMU ARM64 is not installed on this host; gate recorded as non-blocking for this mini-program.",
    qemu.result
  );

  await startGate("ci_matrix");
  ciMatrix = makeCiMatrix({ pipeline, qa, visualQa, qemu: qemuResult, buildResult, repoPackage, ownershipReview });
  const ciMatrixPath = await writeJson(workspaceDir, "reports/ci-matrix.json", ciMatrix);
  changedFiles.add(ciMatrixPath);
  await finishGate(
    "ci_matrix",
    ciMatrix.status,
    ciMatrix.status === "pass" ? "CI matrix passed with non-blocking skips recorded." : "CI matrix has blocking failures.",
    ciMatrix
  );

  await startGate("release_manifest");
  const skippedCount = pipeline.gates.filter((gate) => gate.status === "skipped").length;
  const qualityScore = calculateQualityScore({ qa, visualQa, repairSummaries, skippedCount });
  releaseManifest = makeReleaseManifest({
    projectId,
    sprintId,
    agentId,
    task,
    sourceFile,
    repoPackage,
    qa,
    visualQa,
    ownershipReview,
    ciMatrix,
    qemu: qemuResult,
    buildResult,
    qualityScore
  });
  const releaseManifestPath = await writeJson(workspaceDir, "release/release-manifest.json", releaseManifest);
  const releaseNotesPath = await writeText(
    workspaceDir,
    "release/release-notes.md",
    [
      `# Release Evidence: ${task.title}`,
      "",
      `Status: ${releaseManifest.status}`,
      `Quality score: ${releaseManifest.quality_score}`,
      `Repo package: ${repoPackage?.package_files?.patch || "none"}`,
      `Hardware deploy: ${releaseManifest.device_gate.hardware_deploy}`,
      "",
      "## Rollback",
      "",
      releaseManifest.rollback.strategy,
      ""
    ].join("\n")
  );
  changedFiles.add(releaseManifestPath);
  changedFiles.add(releaseNotesPath);
  await finishGate("release_manifest", "pass", "Release evidence manifest written.", {
    file: releaseManifestPath,
    status: releaseManifest.status,
    quality_score: releaseManifest.quality_score
  });

  await startGate("human_acceptance_gate");
  acceptanceGate = makeAcceptanceGate({ releaseManifest, ciMatrix });
  const acceptanceGatePath = await writeJson(workspaceDir, "reports/human-acceptance-gate.json", acceptanceGate);
  changedFiles.add(acceptanceGatePath);
  await finishGate(
    "human_acceptance_gate",
    acceptanceGate.ready ? "pass" : "blocked",
    acceptanceGate.required_action,
    acceptanceGate
  );

  await startGate("artifact_manifest");
  await copyIfExists(path.join(workspaceDir, "dist"), path.join(artifactDir, "dist"));
  await copyIfExists(path.join(workspaceDir, "pipeline"), path.join(artifactDir, "pipeline"));
  await copyIfExists(path.join(workspaceDir, "reports"), path.join(artifactDir, "reports"));
  await copyIfExists(path.join(workspaceDir, "visual"), path.join(artifactDir, "visual"));
  for (const repoArtifact of [
    "repo/status.json",
    "repo/change-package.json",
    "repo/change.patch",
    "repo/temp-clone-diff.patch",
    "repo/temp-clone-status.json",
    "repo/temp-clone-diff-stat.txt"
  ]) {
    await copyFileIfExists(path.join(workspaceDir, repoArtifact), path.join(artifactDir, repoArtifact));
  }
  await copyIfExists(path.join(workspaceDir, "release"), path.join(artifactDir, "release"));
  const manifest = await buildManifest(workspaceDir, artifactDir, {
    project_id: projectId,
    sprint_id: sprintId,
    agent_id: agentId,
    workspace: workspaceDir,
    artifact_dir: artifactDir,
    model_patch: {
      ...modelPatchSummary,
      repairs: repairSummaries
    },
    repo: repoPackage,
    architecture_review: architectReview,
    ownership_review: ownershipReview,
    qa,
    visual_qa: visualQa,
    ci_matrix: ciMatrix,
    release_manifest: releaseManifest,
    acceptance_gate: acceptanceGate,
    quality_score: qualityScore
  });
  await finishGate("artifact_manifest", "pass", `${manifest.file_count} files hashed.`, {
    file: path.join(artifactDir, "artifact-manifest.json"),
    file_count: manifest.file_count
  });

  await startGate("critic_review");
  const failed = pipeline.gates.filter((gate) => gate.status === "fail" || gate.status === "blocked");
  await finishGate(
    "critic_review",
    failed.length ? "fail" : "pass",
    failed.length ? `${failed.length} blocking gate(s) found.` : "No blocking gates found."
  );

  pipeline = {
    ...pipeline,
    status: "ready_for_human_accept",
    completed_at: nowIso()
  };
  await onPipeline?.(pipeline);

  const artifacts = await existingArtifactPaths(artifactDir, [
    "artifact-manifest.json",
    "dist/pipeline-smoke.bundle.mjs",
    "dist/build-report.json",
    "reports/test-author-report.json",
    "reports/qa-report.json",
    "reports/architect-review.json",
    "reports/ownership-review.json",
    "reports/ci-matrix.json",
    "reports/human-acceptance-gate.json",
    "repo/change-package.json",
    "repo/change.patch",
    "repo/temp-clone-diff.patch",
    "repo/temp-clone-status.json",
    "repo/temp-clone-diff-stat.txt",
    "release/release-manifest.json",
    "release/release-notes.md",
    "visual/visual-qa-report.json",
    "visual/visual-diff-report.json",
    "visual/screenshots/desktop.png",
    "visual/screenshots/mobile.png",
    "visual/baseline/desktop.png",
    "visual/baseline/mobile.png",
    "visual/diff/desktop.png",
    "visual/diff/mobile.png",
    "visual/baseline-candidate/desktop.png",
    "visual/baseline-candidate/mobile.png"
  ]);

  return {
    status: "done",
    execution_mode: "local-real",
    workspace: workspaceDir,
    artifact_dir: artifactDir,
    files_changed: Array.from(changedFiles).sort(),
    model_patch: {
      ...modelPatchSummary,
      repairs: repairSummaries
    },
    repo: repoPackage,
    architecture_review: architectReview,
    ownership_review: ownershipReview,
    qa,
    visual_qa: visualQa,
    ci_matrix: ciMatrix,
    release_manifest: releaseManifest,
    acceptance_gate: acceptanceGate,
    repair_attempts: repairSummaries,
    quality_score: qualityScore,
    artifacts,
    test_results: {
      passed: qa?.runner?.attempts?.at(-1)?.checks?.filter((check) => check.status === "pass").length || 0,
      failed: qa?.status === "pass" ? 0 : 1,
      skipped: pipeline.gates.filter((gate) => gate.status === "skipped").length,
      command: "node --check + node tests/smoke.test.mjs + node tests/qa.test.mjs + node scripts/build.mjs",
      build: buildResult
    },
    pipeline,
    notes: "Executed pipeline v3.1 with repo temp apply, ownership review, visual diff, CI matrix, release evidence and human acceptance gate."
  };
}
