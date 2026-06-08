import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api.js";

export function useProjects() {
  return useQuery({
    queryKey: ["projects"],
    queryFn: api.listProjects
  });
}

export function useProject(projectId) {
  return useQuery({
    queryKey: ["project", projectId],
    queryFn: () => api.getProject(projectId),
    enabled: Boolean(projectId)
  });
}

export function useAgents(projectId) {
  return useQuery({
    queryKey: ["agents", projectId],
    queryFn: () => api.getAgents(projectId),
    enabled: Boolean(projectId),
    refetchInterval: 3000
  });
}

export function useGitHubStatus(projectId) {
  return useQuery({
    queryKey: ["github-status", projectId],
    queryFn: () => api.getGitHubStatus(projectId),
    enabled: Boolean(projectId),
    refetchInterval: 15000
  });
}

export function useRepoStatus(projectId) {
  return useQuery({
    queryKey: ["repo-status", projectId],
    queryFn: () => api.getRepoStatus(projectId),
    enabled: Boolean(projectId),
    refetchInterval: 15000
  });
}

export function useMemory(projectId) {
  return useQuery({
    queryKey: ["memory", projectId],
    queryFn: () => api.getMemory(projectId),
    enabled: Boolean(projectId),
    refetchInterval: 15000
  });
}

export function useVisualBaselines(projectId) {
  return useQuery({
    queryKey: ["visual-baselines", projectId],
    queryFn: () => api.getVisualBaselines(projectId),
    enabled: Boolean(projectId),
    refetchInterval: 15000
  });
}

export function useRelease(projectId, sprintId) {
  return useQuery({
    queryKey: ["release", projectId, sprintId],
    queryFn: () => api.getRelease(projectId, sprintId),
    enabled: Boolean(projectId && sprintId),
    refetchInterval: 5000
  });
}

export function useSettings() {
  return useQuery({
    queryKey: ["settings"],
    queryFn: api.getSettings
  });
}

export function useProjectMutation(projectId, mutationFn) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      queryClient.invalidateQueries({ queryKey: ["project", projectId] });
      queryClient.invalidateQueries({ queryKey: ["agents", projectId] });
    }
  });
}
