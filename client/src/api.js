const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3001";
const WS_URL = import.meta.env.VITE_WS_URL || API_URL.replace(/^http/, "ws");

async function request(path, options = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    ...options
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || `Request failed: ${response.status}`);
  }

  return response.json();
}

export const api = {
  apiUrl: API_URL,
  wsUrl: WS_URL,
  health: () => request("/api/health"),
  getSettings: () => request("/api/settings"),
  updateSettings: (payload) =>
    request("/api/settings", {
      method: "PUT",
      body: JSON.stringify(payload)
    }),
  testAgents: () =>
    request("/api/settings/test-agents", {
      method: "POST",
      body: JSON.stringify({})
    }),
  listProjects: () => request("/api/projects"),
  createProject: (payload) =>
    request("/api/projects", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  getProject: (projectId) => request(`/api/projects/${projectId}`),
  updateProject: (projectId, payload) =>
    request(`/api/projects/${projectId}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    }),
  sendMessage: (projectId, content) =>
    request(`/api/projects/${projectId}/message`, {
      method: "POST",
      body: JSON.stringify({ content })
    }),
  approveTZ: (projectId, tz) =>
    request(`/api/projects/${projectId}/approve-tz`, {
      method: "POST",
      body: JSON.stringify({ tz })
    }),
  rejectTZ: (projectId, reason) =>
    request(`/api/projects/${projectId}/reject-tz`, {
      method: "POST",
      body: JSON.stringify({ reason })
    }),
  setAutoAccept: (projectId, enabled) =>
    request(`/api/projects/${projectId}/auto-accept`, {
      method: "POST",
      body: JSON.stringify({ enabled })
    }),
  pause: (projectId) =>
    request(`/api/projects/${projectId}/pause`, {
      method: "POST",
      body: JSON.stringify({})
    }),
  getAgents: (projectId) => request(`/api/projects/${projectId}/agents`),
  getJob: (projectId, sprintId) => request(`/api/projects/${projectId}/jobs/${sprintId}`),
  getRelease: (projectId, sprintId) => request(`/api/projects/${projectId}/jobs/${sprintId}/release`),
  acceptJob: (projectId, sprintId) =>
    request(`/api/projects/${projectId}/jobs/${sprintId}/accept`, {
      method: "POST",
      body: JSON.stringify({})
    }),
  getAgentLog: (projectId, agentId) => request(`/api/projects/${projectId}/agents/${agentId}/log`),
  relaunchAgent: (projectId, agentId) =>
    request(`/api/projects/${projectId}/agents/${agentId}/relaunch`, {
      method: "POST",
      body: JSON.stringify({})
    }),
  getDeviceLabStatus: (projectId) => request(`/api/projects/${projectId}/device-lab/status`),
  updateDeviceLabProfile: (projectId, payload) =>
    request(`/api/projects/${projectId}/device-lab/profile`, {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  generateDeviceLabPlan: (projectId) =>
    request(`/api/projects/${projectId}/device-lab/plan`, {
      method: "POST",
      body: JSON.stringify({})
    }),
  getGitHubStatus: (projectId) => request(`/api/projects/${projectId}/github/status`),
  connectGitHub: (projectId, payload) =>
    request(`/api/projects/${projectId}/github/connect`, {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  getRepoStatus: (projectId) => request(`/api/projects/${projectId}/repo/status`),
  connectRepo: (projectId, payload) =>
    request(`/api/projects/${projectId}/repo/connect`, {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  getMemory: (projectId) => request(`/api/projects/${projectId}/memory`),
  getVisualBaselines: (projectId) => request(`/api/projects/${projectId}/visual-baselines`),
  addMemoryAdr: (projectId, payload) =>
    request(`/api/projects/${projectId}/memory/adr`, {
      method: "POST",
      body: JSON.stringify(payload)
    })
};
