import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api.js";
import { useEventStore } from "../store/appStore.js";

const PROJECT_EVENTS = new Set([
  "manager_message",
  "tz_ready",
  "awaiting_approval",
  "sprint_started",
  "sprint_completed",
  "ideologist_done",
  "critic_done",
  "project_updated"
]);

const AGENT_EVENTS = new Set([
  "agent_spawned",
  "agent_progress",
  "agent_done",
  "agent_crashed",
  "agent_relaunched",
  "agent_blocked"
]);

export function useWebSocket(projectId) {
  const queryClient = useQueryClient();
  const pushEvent = useEventStore((state) => state.pushEvent);

  useEffect(() => {
    if (!projectId) return undefined;

    const socket = new WebSocket(`${api.wsUrl}/project/${projectId}`);
    socket.onmessage = (message) => {
      const event = JSON.parse(message.data);
      pushEvent(event);

      if (PROJECT_EVENTS.has(event.type)) {
        queryClient.invalidateQueries({ queryKey: ["project", projectId] });
        queryClient.invalidateQueries({ queryKey: ["projects"] });
      }

      if (AGENT_EVENTS.has(event.type)) {
        queryClient.invalidateQueries({ queryKey: ["agents", projectId] });
      }
    };

    return () => socket.close();
  }, [projectId, pushEvent, queryClient]);
}
