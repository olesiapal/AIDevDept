import { useMemo, useState } from "react";
import { SendHorizonal } from "lucide-react";
import { api } from "../api.js";
import { useProjectMutation } from "../hooks/useProject.js";
import TZApprovalModal from "./TZApprovalModal.jsx";

function formatTime(value) {
  return new Intl.DateTimeFormat("ru", {
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));
}

export default function ChatWithManager({ project }) {
  const [message, setMessage] = useState("");
  const sendMutation = useProjectMutation(project.id, (content) => api.sendMessage(project.id, content));
  const messages = useMemo(() => project.messages || [], [project.messages]);

  function submit(event) {
    event.preventDefault();
    const content = message.trim();
    if (!content) return;
    sendMutation.mutate(content);
    setMessage("");
  }

  return (
    <section className="panel chat-panel">
      <div className="panel-header">
        <div>
          <span className="eyebrow">Manager</span>
          <h2>Чат</h2>
        </div>
      </div>

      <div className="message-list">
        {messages.map((item) => (
          <article className={`message ${item.role}`} key={item.id}>
            <div className="message-meta">
              <strong>{item.role === "user" ? "Вы" : "Manager"}</strong>
              <span>{formatTime(item.ts)}</span>
            </div>
            <p>{item.content}</p>
          </article>
        ))}
      </div>

      <form className="chat-input" onSubmit={submit}>
        <input
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          placeholder="Напишите задачу менеджеру"
        />
        <button className="send-button" type="submit" disabled={sendMutation.isPending}>
          <SendHorizonal size={18} />
        </button>
      </form>

      {project.pending_tz ? <TZApprovalModal projectId={project.id} tz={project.pending_tz} /> : null}
    </section>
  );
}
