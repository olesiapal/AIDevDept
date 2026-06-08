import dotenv from "dotenv";
import path from "node:path";

const dotenvResult = dotenv.config();
const envFile = dotenvResult.parsed || {};

function runtimeEnv(name, fallback = "") {
  return process.env[name] ?? envFile[name] ?? fallback;
}

function secretEnv(name) {
  return envFile[name] ?? process.env[name] ?? "";
}

const rootDir = process.cwd();

export const config = {
  rootDir,
  port: Number(runtimeEnv("PORT", 3001)),
  clientOrigin: runtimeEnv("CLIENT_ORIGIN", "http://localhost:5173"),
  dataDir: path.resolve(rootDir, runtimeEnv("DATA_DIR", "./data/projects")),
  openaiApiKey: secretEnv("OPENAI_API_KEY"),
  anthropicApiKey: secretEnv("ANTHROPIC_API_KEY"),
  githubToken: secretEnv("GITHUB_TOKEN"),
  githubOwner: runtimeEnv("GITHUB_OWNER"),
  githubRepo: runtimeEnv("GITHUB_REPO"),
  managerModel: runtimeEnv("MANAGER_MODEL", runtimeEnv("OPENAI_MODEL", "gpt-5.5")),
  developerModel: runtimeEnv("DEVELOPER_MODEL", runtimeEnv("OPENAI_MODEL", "gpt-5.5")),
  ideologistModel: runtimeEnv("IDEOLOGIST_MODEL", runtimeEnv("OPENAI_MODEL", "gpt-5.5")),
  criticModel: runtimeEnv("CRITIC_MODEL", runtimeEnv("ANTHROPIC_MODEL", "claude-sonnet-4-6")),
  agentStepDelayMs: Number(runtimeEnv("AGENT_STEP_DELAY_MS", 900)),
  agentTimeoutMs: Number(runtimeEnv("AGENT_TIMEOUT_MS", 300_000)),
  agentMaxRetries: Number(runtimeEnv("AGENT_MAX_RETRIES", 5))
};

export function publicConfig() {
  return {
    mode: config.openaiApiKey ? "ai-connected" : "local-simulator",
    integrations: {
      openai: Boolean(config.openaiApiKey),
      anthropic: Boolean(config.anthropicApiKey),
      github: Boolean(config.githubToken)
    }
  };
}
