import { Check, Pencil, X } from "lucide-react";
import { useState } from "react";
import { api } from "../api.js";
import { useProjectMutation } from "../hooks/useProject.js";

export default function TZApprovalModal({ projectId, tz }) {
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState(false);
  const approve = useProjectMutation(projectId, () => api.approveTZ(projectId, tz));
  const reject = useProjectMutation(projectId, () => api.rejectTZ(projectId, reason));

  return (
    <div className="modal-backdrop">
      <div className="modal tz-modal">
        <div className="modal-header">
          <div>
            <span className="eyebrow">{tz.sprint_id}</span>
            <h2>ТЗ готово</h2>
          </div>
          <button className="icon-button" type="button" onClick={() => reject.mutate()}>
            <X size={16} />
          </button>
        </div>

        <div className="tz-summary">
          <h3>{tz.title}</h3>
          <p>{tz.goal}</p>
          <div className="metric-strip">
            <span>{tz.components.length} агентов</span>
            <span>{tz.estimated_minutes} мин</span>
            <span>{tz.mode}</span>
          </div>
        </div>

        <div className="component-list">
          {tz.components.map((component, index) => (
            <div className="component-row" key={component.id}>
              <b>{index + 1}</b>
              <div>
                <strong>{component.title}</strong>
                <span>{component.stack}</span>
                <p>{component.task}</p>
              </div>
            </div>
          ))}
        </div>

        {editing ? (
          <label>
            Комментарий
            <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} />
          </label>
        ) : null}

        <div className="modal-actions">
          <button className="secondary-button" type="button" onClick={() => setEditing(!editing)}>
            <Pencil size={16} />
            Правки
          </button>
          <button className="danger-button" type="button" onClick={() => reject.mutate()}>
            <X size={16} />
            Отклонить
          </button>
          <button className="primary-button" type="button" onClick={() => approve.mutate()}>
            <Check size={16} />
            Подтвердить
          </button>
        </div>
      </div>
    </div>
  );
}
