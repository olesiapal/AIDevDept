import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const DESTRUCTIVE_PATTERNS = [
  /\brm\s+-rf\b/i,
  /\bmkfs\b/i,
  /\bdd\b/i,
  /\bfastboot\s+(flash|erase|format|oem|flashing)\b/i,
  /\bbootloader\s+unlock\b/i,
  /\bparted\b/i,
  /\bsfdisk\b/i
];

function isSafeRelativePath(value = "") {
  return Boolean(value) && !value.startsWith("/") && !value.includes("..") && !value.includes("~");
}

function commandLine(command, args) {
  return [command, ...args].join(" ");
}

function isAllowed(command, args) {
  if (command === "node" && args.length === 2 && args[0] === "--check") {
    return isSafeRelativePath(args[1]);
  }

  if (command === "node" && args.length === 1) {
    return ["tests/smoke.test.mjs", "tests/qa.test.mjs", "scripts/build.mjs", "scripts/visual-qa.mjs"].includes(args[0]);
  }

  if (command === "qemu-system-aarch64" && args.length === 1) {
    return args[0] === "--version";
  }

  if (command === "git" && args.length <= 2) {
    return args[0] === "diff" || args[0] === "status";
  }

  return false;
}

export async function runSandboxedCommand({ command, args = [], cwd, timeoutMs = 30_000, optional = false }) {
  const rendered = commandLine(command, args);
  if (DESTRUCTIVE_PATTERNS.some((pattern) => pattern.test(rendered))) {
    return {
      ok: false,
      skipped: false,
      blocked: true,
      command: rendered,
      stdout: "",
      stderr: "Command blocked by destructive-command policy."
    };
  }

  if (!isAllowed(command, args)) {
    return {
      ok: false,
      skipped: false,
      blocked: true,
      command: rendered,
      stdout: "",
      stderr: "Command is not in the pipeline allowlist."
    };
  }

  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      cwd,
      timeout: timeoutMs,
      shell: false,
      maxBuffer: 1024 * 1024
    });
    return {
      ok: true,
      skipped: false,
      blocked: false,
      command: rendered,
      stdout: stdout.trim(),
      stderr: stderr.trim()
    };
  } catch (error) {
    const missing = error.code === "ENOENT";
    return {
      ok: false,
      skipped: optional && missing,
      blocked: false,
      command: rendered,
      stdout: String(error.stdout || "").trim(),
      stderr: missing ? `${command} is not installed or not on PATH` : String(error.stderr || error.message).trim()
    };
  }
}
