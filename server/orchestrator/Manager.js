import { randomUUID } from "node:crypto";

const DEFAULT_STACKS = {
  backend: "Node.js/Express",
  frontend: "React/Vite",
  orchestration: "Node.js workers",
  integrations: "GitHub/Build Lab adapters",
  testing: "Vitest/API checks"
};

function titleFromMessage(message) {
  const cleaned = message.replace(/\s+/g, " ").trim();
  if (!cleaned) return "Новый автономный спринт";
  return cleaned.length > 92 ? `${cleaned.slice(0, 89)}...` : cleaned;
}

function contains(text, needles) {
  const value = text.toLowerCase();
  return needles.some((needle) => value.includes(needle));
}

function sprintNumber(project) {
  return String(project.sprints.length + 1).padStart(3, "0");
}

function baseAcceptanceCriteria() {
  return [
    "ТЗ декомпозировано на независимые задачи для агентов",
    "Все агенты отчитываются в едином формате",
    "Спринт генерирует WebSocket события для UI",
    "Результат можно увидеть в истории проекта"
  ];
}

export class Manager {
  createTechnicalSpec(project, userMessage) {
    const text = userMessage.trim();
    const number = sprintNumber(project);
    const components = this.planComponents(text);

    return {
      id: `tz-${randomUUID()}`,
      sprint_id: `sprint-${number}`,
      title: titleFromMessage(text),
      goal: text || "Сформировать первый рабочий спринт проекта",
      mode: project.auto_accept ? "auto-accept-ready" : "manual-approval",
      created_at: new Date().toISOString(),
      manager_questions: [
        "Какие файлы или репозитории считаются источником правды для этой задачи?",
        "Какие проверки должны обязательно пройти перед отчётом?",
        "Есть ли ограничения по стеку, архитектуре или устройству?",
        "Какие изменения нельзя делать без отдельного подтверждения?"
      ],
      components,
      estimated_minutes: Math.max(20, components.length * 12),
      tests: ["unit checks where applicable", "API smoke checks", "agent lifecycle simulation"],
      acceptance_criteria: baseAcceptanceCriteria(),
      risks: [
        "Без реальных API-ключей агенты работают в local simulator mode",
        "GitHub и Build Lab операции безопасно деградируют в статус unavailable"
      ]
    };
  }

  planComponents(message) {
    const tasks = [
      {
        id: "component-manager",
        title: "Manager workflow",
        stack: DEFAULT_STACKS.backend,
        task: "Сформировать ТЗ, управлять подтверждением и выпускать сообщения пользователю.",
        deliverables: ["structured TZ", "manager messages", "approval flow"],
        tests_required: true
      },
      {
        id: "component-agent-pool",
        title: "Agent lifecycle",
        stack: DEFAULT_STACKS.orchestration,
        task: "Запустить dev-агентов, отслеживать прогресс, ретраи и финальные отчёты.",
        deliverables: ["agent state files", "progress log", "done/blocked status"],
        tests_required: true
      },
      {
        id: "component-dashboard",
        title: "Project dashboard",
        stack: DEFAULT_STACKS.frontend,
        task: "Показать чат, спринт-борд, логи агентов, идеи и режим Auto-Accept.",
        deliverables: ["project view", "sprint board", "idea list"],
        tests_required: false
      }
    ];

    if (contains(message, ["github", "repo", "pull request", "pr", "ветк", "репозитор"])) {
      tasks.push({
        id: "component-github",
        title: "GitHub integration",
        stack: DEFAULT_STACKS.integrations,
        task: "Подготовить адаптер статуса репозитория и создания PR после спринта.",
        deliverables: ["repo status", "branch metadata", "safe PR stub"],
        tests_required: false
      });
    }

    if (
      contains(message, [
        "linux",
        "ubuntu",
        "arm",
        "arm64",
        "snapdragon",
        "qualcomm",
        "qemu",
        "kernel",
        "rootfs",
        "устройств",
        "телефон",
        "желез",
        "плата",
        "процессор",
        "операцион",
        "uros",
        "ииос"
      ])
    ) {
      tasks.push({
        id: "component-build-lab",
        title: "urOS Build Lab preflight",
        stack: DEFAULT_STACKS.integrations,
        task:
          "Проверить x86 Ubuntu host, ARM64 toolchain, QEMU target и gated Snapdragon deploy profile.",
        deliverables: ["host preflight", "ARM64 image target", "QEMU smoke checklist", "hardware deploy gate"],
        tests_required: false
      });
    }

    if (contains(message, ["test", "тест", "ci", "провер", "quality"])) {
      tasks.push({
        id: "component-tests",
        title: "Verification layer",
        stack: DEFAULT_STACKS.testing,
        task: "Добавить слой проверок для API, агентов и smoke-сценариев.",
        deliverables: ["test runner adapter", "smoke checklist", "result parser"],
        tests_required: true
      });
    }

    return tasks;
  }

  messageForTechnicalSpec(tz) {
    return [
      `Я подготовил ТЗ для ${tz.sprint_id}: ${tz.title}`,
      `Компонентов: ${tz.components.length}. Оценка: около ${tz.estimated_minutes} минут.`,
      "Проверьте состав работ и подтвердите запуск спринта."
    ].join("\n");
  }

  statusMessage(project, agents) {
    const activeSprint = project.sprints.find((sprint) => sprint.sprint_id === project.active_sprint);
    if (!activeSprint) {
      return "Активного спринта сейчас нет. Можно описать следующую задачу.";
    }

    const done = agents.filter((agent) => agent.status === "done").length;
    const working = agents.filter((agent) => agent.status === "working").length;
    const blocked = agents.filter((agent) => agent.status === "blocked").length;
    return `${activeSprint.sprint_id} активен: ${done} завершили, ${working} работают, ${blocked} заблокированы.`;
  }
}
