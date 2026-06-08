export class Ideologist {
  generateIdeas({ project, sprint, agentResults }) {
    const filesChanged = agentResults.flatMap((result) => result.files_changed || []);
    const hasDevice = Boolean(project.connected_device);
    const hasGithub = Boolean(project.github_repo);

    const ideas = [
      {
        id: "idea-01",
        area: "Testing",
        title: "Добавить реальные end-to-end проверки спринта",
        description: "Сейчас локальный режим подтверждает жизненный цикл агентов, но не проверяет целевой репозиторий.",
        effort: "MEDIUM",
        impact: "HIGH",
        suggested_stack: "Node.js + Vitest",
        references: filesChanged.slice(0, 3)
      },
      {
        id: "idea-02",
        area: "Architecture",
        title: "Разделить симулятор и реальные AI-провайдеры",
        description: "Выделить общий интерфейс AgentRuntime, чтобы OpenAI/Anthropic и локальный режим были взаимозаменяемыми.",
        effort: "MEDIUM",
        impact: "HIGH",
        suggested_stack: "Node.js",
        references: ["server/orchestrator/DevAgent.js"]
      }
    ];

    if (hasGithub) {
      ideas.push({
        id: "idea-03",
        area: "Network",
        title: "Автоматизировать создание draft PR после завершения спринта",
        description: "После successful sprint можно создавать draft PR с отчётом менеджера и списком файлов.",
        effort: "LOW",
        impact: "MEDIUM",
        suggested_stack: "@octokit/rest",
        references: ["server/tools/github.js"]
      });
    }

    if (hasDevice) {
      ideas.push({
        id: "idea-04",
        area: "Build Lab",
        title: "Сохранять urOS build diagnostics snapshot",
        description:
          "Для Linux-first bring-up полезно прикладывать host preflight, QEMU boot log, ARM64 artifact manifest и fastboot evidence, если плата подключена.",
        effort: "LOW",
        impact: "MEDIUM",
        suggested_stack: "Node.js + QEMU + fastboot",
        references: ["server/tools/deviceLab.js"]
      });
    }

    return {
      sprint_summary: `${sprint.sprint_id} completed with ${agentResults.length} agent reports.`,
      files_changed: filesChanged,
      ideas
    };
  }
}
