import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config.js";

const OPENAI_MODEL_CANDIDATES = [
  "gpt-5.5",
  "gpt-5.4",
  "gpt-5.4-mini",
  "gpt-5.2",
  "gpt-4.1",
  "gpt-4.1-mini",
  "gpt-4o",
  "gpt-4o-mini"
];

const ANTHROPIC_MODEL_CANDIDATES = [
  "claude-sonnet-4-6",
  "claude-sonnet-4-5",
  "claude-3-7-sonnet-latest",
  "claude-3-5-sonnet-latest",
  "claude-3-5-haiku-latest"
];

function preview(text = "") {
  return text.replace(/\s+/g, " ").trim().slice(0, 220);
}

function sanitizeError(error) {
  const message = String(error?.message || error || "Unknown provider error");
  if (message.includes("Incorrect API key")) {
    return "OpenAI authentication failed: API key was rejected.";
  }
  if (message.includes("credit balance is too low")) {
    return "Anthropic billing failed: credit balance is too low.";
  }
  return message
    .replace(/sk-[A-Za-z0-9_\-*.]+/g, "[redacted-api-key]")
    .replace(/AIza[A-Za-z0-9_\-]+/g, "[redacted-api-key]")
    .slice(0, 360);
}

function nowMs() {
  return Number(process.hrtime.bigint() / 1_000_000n);
}

function pickOpenAIModel(preferred, available) {
  if (preferred && available.includes(preferred)) return preferred;
  const candidate = OPENAI_MODEL_CANDIDATES.find((model) => available.includes(model));
  if (candidate) return candidate;
  const firstGpt = available.find((model) => /^gpt/i.test(model) && !model.includes("audio"));
  return firstGpt || preferred || "gpt-4o-mini";
}

function pickAnthropicModel(preferred, available) {
  if (preferred && available.includes(preferred)) return preferred;
  const candidate = ANTHROPIC_MODEL_CANDIDATES.find((model) => available.includes(model));
  if (candidate) return candidate;
  const firstSonnet = available.find((model) => model.includes("sonnet"));
  return firstSonnet || available[0] || preferred || "claude-3-5-haiku-latest";
}

async function listOpenAIModels(client) {
  try {
    const models = await client.models.list();
    return models.data.map((model) => model.id).sort();
  } catch {
    return [];
  }
}

async function listAnthropicModels(client) {
  try {
    const models = await client.models.list({ limit: 100 });
    return models.data.map((model) => model.id).sort();
  } catch {
    return [];
  }
}

async function runOpenAIAgent({ role, model, prompt }) {
  if (!config.openaiApiKey) {
    return {
      role,
      provider: "openai",
      status: "skipped",
      reason: "OPENAI_API_KEY is not configured."
    };
  }

  const started = nowMs();
  const client = new OpenAI({ apiKey: config.openaiApiKey });
  const availableModels = await listOpenAIModels(client);
  const modelUsed = pickOpenAIModel(model, availableModels);

  try {
    const response = await client.responses.create({
      model: modelUsed,
      input: prompt
    });

    return {
      role,
      provider: "openai",
      status: "ok",
      model_requested: model,
      model_used: modelUsed,
      duration_ms: nowMs() - started,
      output: preview(response.output_text || "")
    };
  } catch (error) {
    return {
      role,
      provider: "openai",
      status: "failed",
      model_requested: model,
      model_used: modelUsed,
      duration_ms: nowMs() - started,
      error: sanitizeError(error)
    };
  }
}

async function runAnthropicAgent({ role, model, prompt }) {
  if (!config.anthropicApiKey) {
    return {
      role,
      provider: "anthropic",
      status: "skipped",
      reason: "ANTHROPIC_API_KEY is not configured."
    };
  }

  const started = nowMs();
  const client = new Anthropic({ apiKey: config.anthropicApiKey });
  const availableModels = await listAnthropicModels(client);
  const modelUsed = pickAnthropicModel(model, availableModels);

  try {
    const response = await client.messages.create({
      model: modelUsed,
      max_tokens: 120,
      messages: [
        {
          role: "user",
          content: prompt
        }
      ]
    });
    const text = response.content
      .map((part) => (part.type === "text" ? part.text : ""))
      .filter(Boolean)
      .join(" ");

    return {
      role,
      provider: "anthropic",
      status: "ok",
      model_requested: model,
      model_used: modelUsed,
      duration_ms: nowMs() - started,
      output: preview(text)
    };
  } catch (error) {
    return {
      role,
      provider: "anthropic",
      status: "failed",
      model_requested: model,
      model_used: modelUsed,
      duration_ms: nowMs() - started,
      error: sanitizeError(error)
    };
  }
}

export async function runAgentSmokeTest(settings) {
  const prompts = {
    manager:
      "You are the Manager agent. Return one short JSON object with keys status and next_action for a test sprint.",
    developer:
      "You are a Dev agent. Return one short JSON object with keys status, files_changed and tests for a mock task.",
    ideologist:
      "You are the Ideologist agent. Return one short JSON object with keys status and ideas_count.",
    critic:
      "You are the Critic agent. Return one short JSON object with keys status and rating for a sample idea."
  };

  const results = await Promise.all([
    runOpenAIAgent({ role: "manager", model: settings.models.manager, prompt: prompts.manager }),
    runOpenAIAgent({ role: "developer", model: settings.models.developer, prompt: prompts.developer }),
    runOpenAIAgent({ role: "ideologist", model: settings.models.ideologist, prompt: prompts.ideologist }),
    runAnthropicAgent({ role: "critic", model: settings.models.critic, prompt: prompts.critic })
  ]);

  return {
    ts: new Date().toISOString(),
    token_policy: settings.runtime.token_policy,
    status: results.every((result) => result.status === "ok") ? "ok" : "attention",
    results
  };
}
