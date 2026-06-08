import { Octokit } from "@octokit/rest";
import { config } from "../config.js";

function parseGitHubRepo(repoUrl) {
  const normalized = repoUrl.includes("github.com") ? repoUrl : `https://github.com/${repoUrl}`;
  const match = normalized.match(/github\.com[:/](?<owner>[^/]+)\/(?<repo>[^/.#?]+)(?:\.git)?/);
  if (!match?.groups) return null;
  return match.groups;
}

export async function getGitHubStatus(repoUrl) {
  const parsed = parseGitHubRepo(repoUrl || "");
  if (!parsed) {
    return { configured: false, connected: false, reason: "Repository URL is not configured." };
  }

  if (!config.githubToken) {
    return {
      configured: true,
      connected: false,
      owner: parsed.owner,
      repo: parsed.repo,
      html_url: `https://github.com/${parsed.owner}/${parsed.repo}`,
      reason: "GITHUB_TOKEN is not configured."
    };
  }

  const octokit = new Octokit({ auth: config.githubToken });
  const { data } = await octokit.repos.get({ owner: parsed.owner, repo: parsed.repo });
  return {
    configured: true,
    connected: true,
    owner: parsed.owner,
    repo: parsed.repo,
    default_branch: data.default_branch,
    private: data.private,
    html_url: data.html_url
  };
}

export async function createDraftPullRequest({ repoUrl, head, base, title, body }) {
  const parsed = parseGitHubRepo(repoUrl || "");
  if (!parsed || !config.githubToken) {
    return { created: false, reason: "GitHub repository or token is not configured." };
  }

  const octokit = new Octokit({ auth: config.githubToken });
  const { data } = await octokit.pulls.create({
    owner: parsed.owner,
    repo: parsed.repo,
    head,
    base,
    title,
    body,
    draft: true
  });

  return { created: true, url: data.html_url, number: data.number };
}
