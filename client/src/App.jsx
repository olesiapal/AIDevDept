import { useEffect } from "react";
import { Building2, Cpu, Settings } from "lucide-react";
import { useAppStore } from "./store/appStore.js";
import { useProjects } from "./hooks/useProject.js";
import Dashboard from "./pages/Dashboard.jsx";
import ProjectView from "./pages/ProjectView.jsx";
import SettingsPage from "./pages/Settings.jsx";
import DeviceLab from "./pages/DeviceLab.jsx";

export default function App() {
  const { data: projects = [], isLoading } = useProjects();
  const selectedProjectId = useAppStore((state) => state.selectedProjectId);
  const view = useAppStore((state) => state.view);
  const setSelectedProjectId = useAppStore((state) => state.setSelectedProjectId);
  const setView = useAppStore((state) => state.setView);

  useEffect(() => {
    if (!selectedProjectId && projects.length > 0) {
      setSelectedProjectId(projects[0].id);
    }
  }, [projects, selectedProjectId, setSelectedProjectId]);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Building2 size={19} />
          </div>
          <div>
            <strong>AI Dev</strong>
            <span>Department</span>
          </div>
        </div>

        <Dashboard
          projects={projects}
          selectedProjectId={selectedProjectId}
          loading={isLoading}
          onSelect={setSelectedProjectId}
        />

        <button
          className={`sidebar-settings secondary-nav ${view === "deviceLab" ? "active" : ""}`}
          type="button"
          onClick={() => setView("deviceLab")}
        >
          <Cpu size={17} />
          Device Lab
        </button>

        <button
          className={`sidebar-settings ${view === "settings" ? "active" : ""}`}
          type="button"
          onClick={() => setView("settings")}
        >
          <Settings size={17} />
          Настройки
        </button>
      </aside>

      <main className="main-shell">
        {view === "settings" ? (
          <SettingsPage />
        ) : view === "deviceLab" && selectedProjectId ? (
          <DeviceLab projectId={selectedProjectId} />
        ) : selectedProjectId ? (
          <ProjectView projectId={selectedProjectId} />
        ) : (
          <div className="empty-main">Проектов пока нет.</div>
        )}
      </main>
    </div>
  );
}
