import { Bot } from "lucide-react";
import { api } from "../api.js";
import { useProjectMutation } from "../hooks/useProject.js";

export default function AutoAcceptToggle({ project }) {
  const mutation = useProjectMutation(project.id, (enabled) => api.setAutoAccept(project.id, enabled));

  return (
    <button
      className={`toggle-button ${project.auto_accept ? "enabled" : ""}`}
      type="button"
      onClick={() => mutation.mutate(!project.auto_accept)}
      aria-pressed={project.auto_accept}
    >
      <Bot size={16} />
      <span>Auto</span>
      <i>{project.auto_accept ? "ON" : "OFF"}</i>
    </button>
  );
}
