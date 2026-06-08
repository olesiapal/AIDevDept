export function getActiveSprint(project) {
  if (!project?.active_sprint) return null;
  return project.sprints?.find((sprint) => sprint.sprint_id === project.active_sprint) || null;
}

export function getLatestCompletedSprint(project) {
  const completed = project?.sprints?.filter((sprint) => sprint.status === "completed") || [];
  return completed.at(-1) || null;
}

export function summarizeAgents(agents = []) {
  return agents.reduce(
    (acc, agent) => {
      acc.total += 1;
      acc[agent.status] = (acc[agent.status] || 0) + 1;
      return acc;
    },
    { total: 0, working: 0, done: 0, blocked: 0, crashed: 0 }
  );
}
