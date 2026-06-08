import fs from "node:fs/promises";
import path from "node:path";
import simpleGit from "simple-git";

const DEFAULT_REPO = {
  mode: "none",
  local_path: "",
  github_repo: "",
  default_branch: "main",
  branch_prefix: "uros/sprint-",
  protected_paths: ["kernel/", "boot/", "device/", "vendor/", ".github/workflows/"],
  require_clean_tree: true,
  ownership_rules: [],
  enforce_ownership: "conflicts_only"
};

function nowIso() {
  return new Date().toISOString();
}

function safeArray(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim()) : [];
}

function normalizeLocalPath(value = "") {
  return String(value || "").trim();
}

function isSafeRelativePath(value = "") {
  return Boolean(value) && !value.startsWith("/") && !value.includes("..") && !value.includes("~") && !value.includes("\\");
}

function safeOwnershipRules(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((rule, index) => {
      const paths = safeArray(rule?.paths).map((item) => item.replace(/^\/+/, ""));
      return {
        id: String(rule?.id || `rule-${index + 1}`).trim(),
        owner: String(rule?.owner || "").trim(),
        paths,
        exclusive: Boolean(rule?.exclusive),
        allowed_agents: safeArray(rule?.allowed_agents),
        notes: String(rule?.notes || "").trim()
      };
    })
    .filter((rule) => rule.owner && rule.paths.length);
}

function normalizeEnforcement(value) {
  return ["off", "conflicts_only", "strict"].includes(value) ? value : "conflicts_only";
}

export function pathMatchesPrefix(filePath = "", prefix = "") {
  const file = String(filePath || "").replace(/^\/+/, "");
  const normalizedPrefix = String(prefix || "").replace(/^\/+/, "");
  if (!file || !normalizedPrefix) return false;
  if (normalizedPrefix.endsWith("/")) return file.startsWith(normalizedPrefix);
  return file === normalizedPrefix || file.startsWith(`${normalizedPrefix}/`);
}

export function isProtectedRepoPath(filePath, protectedPaths = []) {
  return protectedPaths.some((protectedPath) => pathMatchesPrefix(filePath, protectedPath));
}

function branchName(profile, sprintId, agentId) {
  const prefix = profile.branch_prefix || "uros/sprint-";
  return `${prefix}${sprintId}-${agentId}`.replace(/[^a-zA-Z0-9._/-]+/g, "-");
}

function unifiedNewFileDiff(file) {
  const lines = String(file.content || "").split("\n");
  const body = lines.map((line) => `+${line}`).join("\n");
  return [
    `diff --git a/${file.path} b/${file.path}`,
    "new file mode 100644",
    "index 0000000..0000000",
    "--- /dev/null",
    `+++ b/${file.path}`,
    `@@ -0,0 +1,${Math.max(1, lines.length)} @@`,
    body,
    ""
  ].join("\n");
}

async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

async function writeJson(rootDir, relativePath, value) {
  const filePath = path.join(rootDir, relativePath);
  await ensureDir(path.dirname(filePath));
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
  return relativePath;
}

async function writeText(rootDir, relativePath, value) {
  const filePath = path.join(rootDir, relativePath);
  await ensureDir(path.dirname(filePath));
  await fs.writeFile(filePath, value);
  return relativePath;
}

export function normalizeRepoProfile(input = {}, fallback = {}) {
  const merged = { ...DEFAULT_REPO, ...fallback, ...input };
  const mode = ["none", "local", "github"].includes(merged.mode) ? merged.mode : merged.local_path ? "local" : "none";
  return {
    mode,
    local_path: normalizeLocalPath(merged.local_path),
    github_repo: String(merged.github_repo || "").trim(),
    default_branch: String(merged.default_branch || "main").trim() || "main",
    branch_prefix: String(merged.branch_prefix || "uros/sprint-").trim() || "uros/sprint-",
    protected_paths: safeArray(merged.protected_paths).length ? safeArray(merged.protected_paths) : DEFAULT_REPO.protected_paths,
    require_clean_tree: merged.require_clean_tree !== false,
    ownership_rules: safeOwnershipRules(merged.ownership_rules),
    enforce_ownership: normalizeEnforcement(merged.enforce_ownership)
  };
}

export async function inspectRepo(project = {}) {
  const profile = normalizeRepoProfile(project.repo || {}, {
    github_repo: project.github_repo || "",
    branch_prefix: project.github_branch_prefix || "uros/sprint-"
  });

  const status = {
    schema: "aidevdept.repo-status.v1",
    checked_at: nowIso(),
    configured: profile.mode !== "none" && Boolean(profile.local_path || profile.github_repo),
    mode: profile.mode,
    profile,
    local_path: profile.local_path,
    github_repo: profile.github_repo,
    default_branch: profile.default_branch,
    branch_prefix: profile.branch_prefix,
    protected_paths: profile.protected_paths,
    require_clean_tree: profile.require_clean_tree,
    ownership_rules: profile.ownership_rules,
    enforce_ownership: profile.enforce_ownership,
    exists: false,
    is_git: false,
    clean: false,
    branch: "",
    files: [],
    blocked: false,
    reason: ""
  };

  if (!status.configured || profile.mode !== "local") {
    return {
      ...status,
      reason: status.configured ? "Only local repo mode is active in v3.1." : "Repository is not configured."
    };
  }

  try {
    const stat = await fs.stat(profile.local_path);
    status.exists = stat.isDirectory();
  } catch {
    return { ...status, blocked: true, reason: "Local repository path does not exist." };
  }

  try {
    await fs.access(path.join(profile.local_path, ".git"));
    status.is_git = true;
  } catch {
    return { ...status, blocked: true, reason: "Local repository path is not a git repository." };
  }

  try {
    const git = simpleGit(profile.local_path);
    const gitStatus = await git.status();
    status.branch = gitStatus.current || "";
    status.clean = gitStatus.files.length === 0;
    status.files = gitStatus.files.map((file) => ({
      path: file.path,
      index: file.index,
      working_dir: file.working_dir
    }));
    if (profile.require_clean_tree && !status.clean) {
      status.blocked = true;
      status.reason = "Repository working tree is dirty and require_clean_tree is enabled.";
    } else {
      status.reason = status.clean ? "Repository is clean." : "Repository has local changes, but clean tree is not required.";
    }
    return status;
  } catch (error) {
    return { ...status, blocked: true, reason: String(error?.message || error || "Failed to inspect repository.") };
  }
}

async function applyPatchFilesToClone(tempClonePath, patch) {
  const applied = [];
  for (const file of patch?.files || []) {
    if (!isSafeRelativePath(file.path)) {
      throw new Error(`Unsafe patch path: ${file.path}`);
    }
    const target = path.join(tempClonePath, file.path);
    await ensureDir(path.dirname(target));
    await fs.writeFile(target, file.content || "");
    applied.push({
      path: file.path,
      bytes: Buffer.byteLength(file.content || "", "utf8"),
      purpose: file.purpose || "implementation"
    });
  }
  return applied;
}

export async function createRepoChangePackage({ workspaceDir, project, repoStatus, sprintId, agentId, patchSummary, patch }) {
  const profile = normalizeRepoProfile(project.repo || {}, {
    github_repo: project.github_repo || "",
    branch_prefix: project.github_branch_prefix || "uros/sprint-"
  });
  const files = (patch?.files || []).map((file) => ({
    path: file.path,
    purpose: file.purpose || "implementation",
    bytes: Buffer.byteLength(file.content || "", "utf8"),
    safe: isSafeRelativePath(file.path),
    protected: isProtectedRepoPath(file.path, profile.protected_paths)
  }));
  const unsafeFiles = files.filter((file) => !file.safe);
  const protectedFiles = files.filter((file) => file.protected);
  const targetBranch = branchName(profile, sprintId, agentId);
  const report = {
    schema: "aidevdept.repo-change-package.v1.1",
    created_at: nowIso(),
    status: "pass",
    mode: profile.mode,
    target_branch: targetBranch,
    repo: {
      configured: repoStatus.configured,
      local_path: profile.local_path,
      github_repo: profile.github_repo,
      current_branch: repoStatus.branch,
      clean: repoStatus.clean,
      require_clean_tree: profile.require_clean_tree
    },
    source_patch: {
      provider: patchSummary?.provider,
      model: patchSummary?.model,
      summary: patchSummary?.summary
    },
    files,
    diff_summary: {
      file_count: files.length,
      protected_file_count: protectedFiles.length,
      unsafe_file_count: unsafeFiles.length,
      additions_only: true,
      diff_files: files.map((file) => file.path)
    },
    package_files: {
      manifest: "repo/change-package.json",
      patch: "repo/change.patch",
      temp_clone_diff: "repo/temp-clone-diff.patch",
      temp_clone_status: "repo/temp-clone-status.json",
      temp_clone_diff_stat: "repo/temp-clone-diff-stat.txt"
    },
    temp_clone: {
      status: "skipped",
      applied: false,
      path: "repo/temp-clone",
      branch: targetBranch,
      diff_files: [],
      artifacts: {
        diff: "repo/temp-clone-diff.patch",
        status: "repo/temp-clone-status.json",
        diff_stat: "repo/temp-clone-diff-stat.txt"
      },
      reason: "Temp clone apply has not run."
    },
    reason: "Safe change package prepared. Target repository was not mutated."
  };

  if (!repoStatus.configured) {
    report.status = "skipped";
    report.reason = "Repository is not configured; change package is workspace-only.";
  } else if (repoStatus.blocked) {
    report.status = "blocked";
    report.reason = repoStatus.reason;
  } else if (unsafeFiles.length) {
    report.status = "blocked";
    report.reason = `Patch contains unsafe path(s): ${unsafeFiles.map((file) => file.path).join(", ")}`;
  } else if (protectedFiles.length) {
    report.status = "blocked";
    report.reason = `Patch touches protected path(s): ${protectedFiles.map((file) => file.path).join(", ")}`;
  }

  const patchText = (patch?.files || [])
    .filter((file) => isSafeRelativePath(file.path))
    .map(unifiedNewFileDiff)
    .join("\n");
  await writeText(workspaceDir, "repo/change.patch", patchText || "# No repo patch files generated.\n");

  if (report.status === "pass" && profile.mode === "local") {
    const tempCloneRel = "repo/temp-clone";
    const tempClonePath = path.join(workspaceDir, tempCloneRel);
    try {
      await fs.rm(tempClonePath, { recursive: true, force: true });
      await ensureDir(path.dirname(tempClonePath));
      await simpleGit().clone(profile.local_path, tempClonePath, ["--no-hardlinks"]);
      const cloneGit = simpleGit(tempClonePath);
      await cloneGit.checkoutLocalBranch(targetBranch);
      await applyPatchFilesToClone(tempClonePath, patch);
      const gitStatus = await cloneGit.status();
      const diff = await cloneGit.diff(["--binary"]);
      const diffStat = await cloneGit.diff(["--stat"]);
      const porcelain = await cloneGit.raw(["status", "--porcelain"]);
      const diffFiles = gitStatus.files.map((file) => file.path).sort();
      const statusReport = {
        schema: "aidevdept.repo-temp-clone-status.v1",
        created_at: nowIso(),
        status: "pass",
        target_repo_mutated: false,
        temp_clone_applied: true,
        source_repo: profile.local_path,
        temp_clone_path: tempCloneRel,
        branch: targetBranch,
        porcelain: porcelain.trim(),
        files: gitStatus.files.map((file) => ({
          path: file.path,
          index: file.index,
          working_dir: file.working_dir
        }))
      };
      await writeText(workspaceDir, "repo/temp-clone-diff.patch", diff || "# No diff generated in temp clone.\n");
      await writeText(workspaceDir, "repo/temp-clone-diff-stat.txt", diffStat || "No diff stat generated.\n");
      await writeJson(workspaceDir, "repo/temp-clone-status.json", statusReport);
      report.temp_clone = {
        ...report.temp_clone,
        status: "pass",
        applied: true,
        diff_files: diffFiles,
        reason: "Patch applied to disposable temp clone; target repository was not mutated."
      };
      report.diff_summary.diff_files = diffFiles;
      report.diff_summary.additions_only = false;
      report.reason = "Repo temp apply completed in disposable clone. Target repository was not mutated.";
    } catch (error) {
      report.status = "blocked";
      report.reason = `Repo temp apply failed: ${String(error?.message || error).slice(0, 500)}`;
      report.temp_clone = {
        ...report.temp_clone,
        status: "fail",
        applied: false,
        reason: report.reason
      };
      await writeText(workspaceDir, "repo/temp-clone-diff.patch", "# Temp clone diff unavailable.\n");
      await writeText(workspaceDir, "repo/temp-clone-diff-stat.txt", "Temp clone diff stat unavailable.\n");
      await writeJson(workspaceDir, "repo/temp-clone-status.json", {
        schema: "aidevdept.repo-temp-clone-status.v1",
        created_at: nowIso(),
        status: "fail",
        target_repo_mutated: false,
        temp_clone_applied: false,
        source_repo: profile.local_path,
        temp_clone_path: "repo/temp-clone",
        branch: targetBranch,
        error: report.reason
      });
    }
  } else {
    await writeText(workspaceDir, "repo/temp-clone-diff.patch", "# Temp clone apply skipped.\n");
    await writeText(workspaceDir, "repo/temp-clone-diff-stat.txt", "Temp clone apply skipped.\n");
    await writeJson(workspaceDir, "repo/temp-clone-status.json", {
      schema: "aidevdept.repo-temp-clone-status.v1",
      created_at: nowIso(),
      status: report.status,
      target_repo_mutated: false,
      temp_clone_applied: false,
      reason: report.reason
    });
    report.temp_clone.reason = report.reason;
  }

  await writeJson(workspaceDir, "repo/change-package.json", report);
  return report;
}
