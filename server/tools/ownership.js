import { isProtectedRepoPath, normalizeRepoProfile, pathMatchesPrefix } from "./repoWorkspace.js";

function nowIso() {
  return new Date().toISOString();
}

function normalizeToken(value = "") {
  return String(value || "").toLowerCase().trim();
}

export function pathsOverlap(left = "", right = "") {
  return pathMatchesPrefix(left, right) || pathMatchesPrefix(right, left);
}

function taskIdentity(task = {}, agentId = "") {
  return [agentId, task.id, task.title, task.task, task.stack, ...(task.deliverables || [])]
    .filter(Boolean)
    .map(normalizeToken)
    .join(" ");
}

function ruleAllowsAgent(rule, task, agentId) {
  if (!rule.allowed_agents?.length) return true;
  const identity = taskIdentity(task, agentId);
  return rule.allowed_agents.some((entry) => {
    const token = normalizeToken(entry);
    return token === "*" || identity.includes(token);
  });
}

function matchedRules(filePath, rules = []) {
  return rules.filter((rule) => rule.paths.some((rulePath) => pathMatchesPrefix(filePath, rulePath)));
}

function ownershipClaim({ filePath, rule, agentId, sprintId }) {
  return {
    path: filePath,
    agent_id: agentId,
    sprint_id: sprintId,
    owner: rule?.owner || "unowned",
    rule_id: rule?.id || null,
    exclusive: Boolean(rule?.exclusive),
    claimed_at: nowIso()
  };
}

export function makeReserveConflictViolations(conflicts = []) {
  return conflicts.map((conflict) => ({
    type: "exclusive_claim_conflict",
    severity: "block",
    path: conflict.path,
    owner: conflict.owner,
    rule_id: conflict.rule_id,
    conflicting_agent: conflict.conflicting_agent,
    conflicting_path: conflict.conflicting_path,
    message: `${conflict.path} overlaps exclusive claim by ${conflict.conflicting_agent}.`
  }));
}

export function reviewOwnership({
  project = {},
  repoStatus = null,
  patchSummary = null,
  sprintId,
  agentId,
  task = {},
  existingClaims = []
}) {
  const profile = normalizeRepoProfile(project.repo || {}, {
    github_repo: project.github_repo || "",
    branch_prefix: project.github_branch_prefix || "uros/sprint-"
  });
  const files = patchSummary?.files || [];
  const warnings = [];
  const violations = [];
  const claims = [];
  const suggestions = [];

  if (profile.enforce_ownership === "off") {
    return {
      schema: "aidevdept.ownership-review.v1",
      created_at: nowIso(),
      status: "skipped",
      enforcement: profile.enforce_ownership,
      sprint_id: sprintId,
      agent_id: agentId,
      files: files.map((file) => file.path),
      claims: [],
      warnings: [{ type: "ownership_disabled", message: "Ownership enforcement is disabled for this project." }],
      violations: [],
      inferred_suggestions: []
    };
  }

  for (const file of files) {
    const filePath = file.path;
    const rules = matchedRules(filePath, profile.ownership_rules);
    const protectedPath = isProtectedRepoPath(filePath, profile.protected_paths);

    if (protectedPath) {
      violations.push({
        type: "protected_path",
        severity: "block",
        path: filePath,
        message: `${filePath} is inside a protected repo path.`
      });
    }

    if (!rules.length) {
      const suggestion = {
        path: filePath,
        suggested_owner: filePath.split("/")[0] || "repo",
        exclusive: false,
        notes: "Inferred from first path segment; add a manual rule to enforce it."
      };
      warnings.push({
        type: "unowned_path",
        path: filePath,
        message: `${filePath} has no manual ownership rule.`
      });
      suggestions.push(suggestion);
      claims.push(ownershipClaim({ filePath, rule: null, agentId, sprintId }));
    }

    for (const rule of rules) {
      const allowed = ruleAllowsAgent(rule, task, agentId);
      if (!allowed) {
        violations.push({
          type: "owner_disallowed_agent",
          severity: "block",
          path: filePath,
          owner: rule.owner,
          rule_id: rule.id,
          allowed_agents: rule.allowed_agents,
          message: `${agentId} is not allowed to modify ${filePath} under owner ${rule.owner}.`
        });
      }

      const claim = ownershipClaim({ filePath, rule, agentId, sprintId });
      claims.push(claim);

      for (const existing of existingClaims) {
        if (existing.agent_id === agentId) continue;
        if (!pathsOverlap(filePath, existing.path)) continue;
        if (!claim.exclusive && !existing.exclusive) continue;
        violations.push({
          type: "exclusive_claim_conflict",
          severity: "block",
          path: filePath,
          owner: rule.owner,
          rule_id: rule.id,
          conflicting_agent: existing.agent_id,
          conflicting_path: existing.path,
          message: `${filePath} overlaps exclusive claim by ${existing.agent_id}.`
        });
      }
    }
  }

  return {
    schema: "aidevdept.ownership-review.v1",
    created_at: nowIso(),
    status: violations.length ? "blocked" : "pass",
    enforcement: profile.enforce_ownership,
    sprint_id: sprintId,
    agent_id: agentId,
    repo: {
      configured: Boolean(repoStatus?.configured),
      protected_paths: profile.protected_paths,
      rule_count: profile.ownership_rules.length
    },
    files: files.map((file) => file.path),
    claims,
    warnings,
    violations,
    inferred_suggestions: suggestions
  };
}
