import { useState } from "react";
import { Plus, RadioTower, X } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api.js";

export default function Dashboard({ projects, selectedProjectId, loading, onSelect }) {
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState("");
  const [vision, setVision] = useState("");
  const [githubRepo, setGithubRepo] = useState("");
  const [branchPrefix, setBranchPrefix] = useState("uros/sprint-");
  const queryClient = useQueryClient();

  const createProject = useMutation({
    mutationFn: api.createProject,
    onSuccess: (project) => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
      onSelect(project.id);
      setIsOpen(false);
      setName("");
      setVision("");
      setGithubRepo("");
      setBranchPrefix("uros/sprint-");
    }
  });

  function submit(event) {
    event.preventDefault();
    createProject.mutate({
      name,
      vision,
      github_repo: githubRepo,
      github_branch_prefix: branchPrefix
    });
  }

  return (
    <div className="project-nav">
      <button className="new-project-button" type="button" onClick={() => setIsOpen(true)}>
        <Plus size={16} />
        Новый проект
      </button>

      <div className="project-list">
        {loading ? <div className="muted-row">Загрузка...</div> : null}
        {!loading && projects.length === 0 ? <div className="muted-row">Нет проектов</div> : null}
        {projects.map((project) => (
          <button
            className={`project-nav-item ${project.id === selectedProjectId ? "active" : ""}`}
            key={project.id}
            type="button"
            onClick={() => onSelect(project.id)}
          >
            <RadioTower size={15} />
            <span>
              {project.name}
              <small>{project.active_sprint || `${project.sprints?.length || 0} sprint`}</small>
            </span>
            {project.active_sprint ? <i className="live-dot" /> : null}
          </button>
        ))}
      </div>

      {isOpen ? (
        <div className="modal-backdrop">
          <form className="modal" onSubmit={submit}>
            <div className="modal-header">
              <h2>Новый проект</h2>
              <button type="button" className="icon-button" onClick={() => setIsOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <label>
              Название
              <input value={name} onChange={(event) => setName(event.target.value)} required />
            </label>
            <label>
              Vision
              <textarea value={vision} onChange={(event) => setVision(event.target.value)} rows={5} />
            </label>
            <label>
              GitHub repo
              <input
                value={githubRepo}
                onChange={(event) => setGithubRepo(event.target.value)}
                placeholder="https://github.com/owner/repo"
              />
            </label>
            <label>
              Branch prefix
              <input value={branchPrefix} onChange={(event) => setBranchPrefix(event.target.value)} />
            </label>
            <div className="modal-actions">
              <button type="button" className="secondary-button" onClick={() => setIsOpen(false)}>
                Отмена
              </button>
              <button className="primary-button" type="submit" disabled={createProject.isPending}>
                Создать
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
