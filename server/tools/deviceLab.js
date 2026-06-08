import { execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";

const execFileAsync = promisify(execFile);

async function safeExec(command, args = [], timeout = 5000) {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, { timeout });
    return {
      ok: true,
      stdout: stdout.trim(),
      stderr: stderr.trim()
    };
  } catch (error) {
    return {
      ok: false,
      stdout: "",
      stderr: "",
      error: error.code === "ENOENT" ? `${command} is not installed or not on PATH` : error.message
    };
  }
}

function parseFastbootDevices(output) {
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [serial, state, ...details] = line.split(/\s+/);
      return {
        serial,
        state: state || "fastboot",
        details: details.join(" ")
      };
    });
}

function defaultTargetProfile(project) {
  return {
    dev_host: project.device_lab?.target?.dev_host || "Ubuntu 24.04 LTS x86_64 workstation",
    codename: project.device_lab?.target?.codename || "rb3-gen2",
    board: project.device_lab?.target?.board || "Qualcomm RB3 Gen 2 / QRD later",
    soc_family: project.device_lab?.target?.soc_family || "Qualcomm Snapdragon ARM64",
    architecture: project.device_lab?.target?.architecture || "arm64",
    kernel_target: project.device_lab?.target?.kernel_target || "Linux 6.12 LTS ARM64",
    bsp_source: project.device_lab?.target?.bsp_source || "Qualcomm BSP / vendor kernel package",
    image_strategy: project.device_lab?.target?.image_strategy || "custom urOS image, QEMU first, Snapdragon board second",
    os_strategy: "linux-first",
    allow_android: false,
    destructive_policy: "manual-approval-required",
    notes:
      project.device_lab?.target?.notes ||
      "Build urOS on an x86 Ubuntu workstation, test ARM64 images in QEMU, then deploy to Qualcomm Snapdragon dev hardware."
  };
}

function toolCheck(id, label, result, detailWhenOk) {
  return {
    id,
    label,
    status: result.ok ? "pass" : "warn",
    detail: result.ok ? detailWhenOk(result) : result.error
  };
}

function buildChecks({ commands, fastbootDevices, target }) {
  const isLinux = process.platform === "linux";
  const isX86 = process.arch === "x64";
  const ubuntu = commands.osRelease.stdout || "";
  const ubuntu2404 = ubuntu.includes("Ubuntu") && ubuntu.includes("24.04");

  return [
    {
      id: "host-os",
      label: "Dev host OS",
      status: isLinux && ubuntu2404 ? "pass" : "warn",
      detail: isLinux
        ? ubuntu2404
          ? "Ubuntu 24.04 LTS detected."
          : "Linux detected, but Ubuntu 24.04 LTS was not confirmed."
        : `${os.type()} detected. Target dev host should be Ubuntu 24.04 LTS.`
    },
    {
      id: "host-arch",
      label: "Dev host architecture",
      status: isX86 ? "pass" : "warn",
      detail: `${process.arch}; target workstation architecture is x86_64.`
    },
    toolCheck("tool-git", "git", commands.git, (result) => result.stdout.split("\n")[0]),
    toolCheck("tool-node", "Node.js", commands.node, (result) => result.stdout.split("\n")[0]),
    toolCheck("tool-python", "Python 3", commands.python, (result) => result.stdout.split("\n")[0]),
    toolCheck("tool-make", "make", commands.make, (result) => result.stdout.split("\n")[0]),
    toolCheck("tool-qemu", "QEMU ARM64", commands.qemu, (result) => result.stdout.split("\n")[0]),
    toolCheck("tool-cross-gcc", "aarch64 cross compiler", commands.crossGcc, (result) => result.stdout.split("\n")[0]),
    {
      id: "tool-fastboot",
      label: "fastboot",
      status: commands.fastboot.ok ? "pass" : "info",
      detail: commands.fastboot.ok ? commands.fastboot.stdout.split("\n")[0] : "Optional until Snapdragon hardware arrives."
    },
    {
      id: "target-soc",
      label: "Target SoC",
      status: target.soc_family.toLowerCase().includes("snapdragon") ? "pass" : "warn",
      detail: target.soc_family
    },
    {
      id: "linux-only-no-android",
      label: "Linux-only policy / No Android route",
      status: target.allow_android === false ? "pass" : "block",
      detail: "Android/AOSP route is blocked. urOS Build Lab only builds Linux-first urOS images."
    },
    {
      id: "arm-target",
      label: "Snapdragon target connected",
      status: fastbootDevices.length > 0 ? "pass" : "info",
      detail:
        fastbootDevices.length > 0
          ? `${fastbootDevices.length} fastboot target(s) detected.`
          : "No Snapdragon board connected yet. QEMU image tests are the next safe target."
    },
    {
      id: "destructive-lock",
      label: "Destructive deploy locked",
      status: "pass",
      detail: "No flash, erase, unlock or partition-write command runs in Build Lab v1."
    }
  ];
}

export async function getDeviceLabStatus(project) {
  const [
    osRelease,
    git,
    node,
    python,
    make,
    qemu,
    crossGcc,
    fastboot,
    fastbootList
  ] = await Promise.all([
    safeExec("lsb_release", ["-ds"]),
    safeExec("git", ["--version"]),
    safeExec("node", ["--version"]),
    safeExec("python3", ["--version"]),
    safeExec("make", ["--version"]),
    safeExec("qemu-system-aarch64", ["--version"]),
    safeExec("aarch64-linux-gnu-gcc", ["--version"]),
    safeExec("fastboot", ["--version"]),
    safeExec("fastboot", ["devices", "-l"])
  ]);

  const target = defaultTargetProfile(project);
  const fastbootDevices = fastbootList.ok ? parseFastbootDevices(fastbootList.stdout) : [];
  const commands = {
    osRelease,
    git,
    node,
    python,
    make,
    qemu,
    crossGcc,
    fastboot
  };
  const checks = buildChecks({ commands, fastbootDevices, target });
  const blocking = checks.some((check) => check.status === "block");
  const warnings = checks.some((check) => check.status === "warn");

  return {
    ts: new Date().toISOString(),
    mode: "uros-build-lab-v1",
    target,
    host: {
      platform: process.platform,
      arch: process.arch,
      release: os.release(),
      target_dev_host: "Ubuntu 24.04 LTS x86_64",
      commands,
      fastboot_devices: fastbootDevices
    },
    checks,
    readiness: blocking ? "blocked" : warnings ? "attention" : "ready"
  };
}

export function generateBringUpPlan(project, labStatus) {
  const target = labStatus?.target || defaultTargetProfile(project);
  const connectedDevice = labStatus?.host?.fastboot_devices?.[0] || null;

  return {
    id: `uros-plan-${Date.now()}`,
    created_at: new Date().toISOString(),
    title: "urOS x86-to-ARM64 Build / Deploy / Test Pipeline",
    target,
    connected_device: connectedDevice,
    excluded_paths: ["Android/AOSP route", "app-store packaging", "launcher compatibility layer"],
    destructive_policy: {
      default: "blocked",
      commands: ["fastboot flash", "fastboot erase", "bootloader unlock", "partition writes"],
      required_gate: "future-DESTRUCTIVE_DEPLOY_MANUAL_APPROVAL"
    },
    stages: [
      {
        id: "stage-00",
        name: "Ubuntu x86 workstation bootstrap",
        goal: "Standardize the dev host, package list, toolchain, QEMU and reproducible build environment.",
        agents: ["Host Platform Engineer", "QA Engineer"],
        exit_criteria: ["Ubuntu 24.04 x86_64 verified", "Toolchain installed", "One-command bootstrap works"]
      },
      {
        id: "stage-01",
        name: "urOS repo and system contract",
        goal: "Create repo layout, interface contracts, Tool Registry schemas and AI-only decision boundaries.",
        agents: ["Architecture Engineer", "Security Critic"],
        exit_criteria: ["Contracts versioned", "Linux-only policy documented", "Policy gates documented"]
      },
      {
        id: "stage-02",
        name: "Desktop prototype on Ubuntu",
        goal: "Run AI Core, Tool Registry, Memory SQLite and Zoom Navigation shell as normal Linux desktop processes.",
        agents: ["AI Core Engineer", "Shell/UI Engineer"],
        exit_criteria: ["Shell launches on x86", "Context objects render", "Tool calls are audited"]
      },
      {
        id: "stage-03",
        name: "ARM64 image builder",
        goal: "Build minimal urOS rootfs and kernel artifacts for ARM64 from the x86 host.",
        agents: ["Linux Build Engineer", "Kernel Engineer"],
        exit_criteria: ["ARM64 rootfs builds", "Kernel config builds", "Artifacts have checksums"]
      },
      {
        id: "stage-04",
        name: "QEMU ARM64 boot tests",
        goal: "Boot the urOS ARM64 image in QEMU before any physical board deploy.",
        agents: ["QA Engineer", "Release Engineer"],
        exit_criteria: ["QEMU boots", "system services start", "logs are captured"]
      },
      {
        id: "stage-05",
        name: "Wayland shell integration",
        goal: "Make Zoom Navigation run on a compositor stack suitable for both x86 desktop and ARM target.",
        agents: ["Shell/UI Engineer"],
        exit_criteria: ["Wayland session starts", "AI surface is always present", "No app-grid-first UX drift"]
      },
      {
        id: "stage-06",
        name: "OSTree / image update pipeline",
        goal: "Create atomic update artifacts and rollback metadata before hardware deploy work starts.",
        agents: ["OTA Engineer", "Security Critic"],
        exit_criteria: ["OSTree repo created", "Rollback metadata exists", "Images are signed or checksum-gated"]
      },
      {
        id: "stage-07",
        name: "Snapdragon RB3 deploy adapter",
        goal: "Prepare board-specific deploy scripts and serial/fastboot evidence collection without destructive defaults.",
        agents: ["Hardware Integration Engineer", "Recovery Engineer"],
        exit_criteria: ["Board profile exists", "Recovery path documented", "Deploy requires manual gate"]
      },
      {
        id: "stage-08",
        name: "Hardware service matrix",
        goal: "Track display, input, Wi-Fi, Bluetooth, audio, camera, modem and power states per board.",
        agents: ["Hardware Integration Engineer", "QA Engineer"],
        exit_criteria: ["Each subsystem has a test", "Failures are triaged", "Logs attach to sprint reports"]
      }
    ],
    first_safe_sprint: {
      title: "Create urOS Build Lab Foundation",
      scope: [
        "Probe host OS and required build tools",
        "Create repo skeleton for AI Core, Shell, Tool Registry and image builder",
        "Add QEMU ARM64 boot-test target",
        "Create artifact registry layout",
        "Generate board profile template for RB3 Gen 2 / QRD"
      ],
      explicitly_not_in_scope: ["Android/AOSP route", "physical flashing", "bootloader unlock"]
    }
  };
}
