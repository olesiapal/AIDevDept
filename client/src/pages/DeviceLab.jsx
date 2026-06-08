import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Cpu, FlaskConical, LockKeyhole, RefreshCw, Save } from "lucide-react";
import { api } from "../api.js";
import { useProject } from "../hooks/useProject.js";

const defaultTarget = {
  dev_host: "Ubuntu 24.04 LTS x86_64 workstation",
  codename: "rb3-gen2",
  board: "Qualcomm RB3 Gen 2 / QRD later",
  soc_family: "Qualcomm Snapdragon ARM64",
  architecture: "arm64",
  kernel_target: "Linux 6.12 LTS ARM64",
  bsp_source: "Qualcomm BSP / vendor kernel package",
  image_strategy: "custom urOS image, QEMU first, Snapdragon board second",
  notes: "Build urOS on x86 Ubuntu, test ARM64 images in QEMU, then deploy to Snapdragon dev hardware."
};

function CheckRow({ check }) {
  const Icon = check.status === "pass" ? CheckCircle2 : AlertTriangle;
  return (
    <div className={`lab-check ${check.status}`}>
      <Icon size={16} />
      <div>
        <strong>{check.label}</strong>
        <span>{check.detail}</span>
      </div>
      <b>{check.status}</b>
    </div>
  );
}

function StageCard({ stage }) {
  return (
    <article className="lab-stage">
      <div>
        <span className="eyebrow">{stage.id}</span>
        <h3>{stage.name}</h3>
      </div>
      <p>{stage.goal}</p>
      <div className="lab-tags">
        {stage.agents.map((agent) => (
          <span key={agent}>{agent}</span>
        ))}
      </div>
      <ul>
        {stage.exit_criteria.map((criterion) => (
          <li key={criterion}>{criterion}</li>
        ))}
      </ul>
    </article>
  );
}

export default function DeviceLab({ projectId }) {
  const projectQuery = useProject(projectId);
  const queryClient = useQueryClient();
  const [target, setTarget] = useState(defaultTarget);

  const labQuery = useQuery({
    queryKey: ["device-lab-status", projectId],
    queryFn: () => api.getDeviceLabStatus(projectId),
    enabled: Boolean(projectId),
    refetchInterval: 12000
  });

  useEffect(() => {
    const saved = projectQuery.data?.device_lab?.target || labQuery.data?.target;
    if (saved) {
      setTarget({
        ...defaultTarget,
        ...saved
      });
    }
  }, [projectQuery.data, labQuery.data]);

  const saveProfile = useMutation({
    mutationFn: () => api.updateDeviceLabProfile(projectId, target),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["project", projectId] });
      queryClient.invalidateQueries({ queryKey: ["device-lab-status", projectId] });
    }
  });

  const generatePlan = useMutation({
    mutationFn: () => api.generateDeviceLabPlan(projectId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["project", projectId] });
    }
  });

  const project = projectQuery.data;
  const lab = labQuery.data;
  const plan = generatePlan.data || project?.device_lab?.latest_plan;

  function update(key, value) {
    setTarget((current) => ({ ...current, [key]: value }));
  }

  return (
    <div className="device-lab-page">
      <header className="project-header">
        <div>
          <span className="eyebrow">urOS Build Lab v1</span>
          <h1>x86 Ubuntu to ARM64 urOS pipeline</h1>
        </div>
        <div className="header-actions">
          <button className="secondary-button" type="button" onClick={() => labQuery.refetch()}>
            <RefreshCw size={16} />
            Scan host
          </button>
          <button className="secondary-button" type="button" onClick={() => saveProfile.mutate()} disabled={saveProfile.isPending}>
            <Save size={16} />
            Save profile
          </button>
          <button className="primary-button" type="button" onClick={() => generatePlan.mutate()} disabled={generatePlan.isPending}>
            <FlaskConical size={16} />
            Generate plan
          </button>
        </div>
      </header>

      <section className="lab-grid">
        <div className="settings-panel">
          <div className="settings-panel-title">
            <Cpu size={18} />
            <h2>Build Target</h2>
          </div>
          <label>
            Dev host
            <input value={target.dev_host} onChange={(event) => update("dev_host", event.target.value)} />
          </label>
          <label>
            Board codename
            <input value={target.codename} onChange={(event) => update("codename", event.target.value)} />
          </label>
          <label>
            Board
            <input value={target.board} onChange={(event) => update("board", event.target.value)} />
          </label>
          <label>
            SoC family
            <input value={target.soc_family} onChange={(event) => update("soc_family", event.target.value)} />
          </label>
          <label>
            Architecture
            <input value={target.architecture} onChange={(event) => update("architecture", event.target.value)} />
          </label>
          <label>
            Kernel target
            <input value={target.kernel_target} onChange={(event) => update("kernel_target", event.target.value)} />
          </label>
          <label>
            BSP source
            <input value={target.bsp_source} onChange={(event) => update("bsp_source", event.target.value)} />
          </label>
          <label>
            Image strategy
            <textarea value={target.image_strategy} onChange={(event) => update("image_strategy", event.target.value)} rows={3} />
          </label>
          <label>
            Notes
            <textarea value={target.notes} onChange={(event) => update("notes", event.target.value)} rows={4} />
          </label>
        </div>

        <div className="settings-panel">
          <div className="settings-panel-title">
            <LockKeyhole size={18} />
            <h2>Pipeline Rules</h2>
          </div>
          <div className="integration-banner ok">
            <LockKeyhole size={18} />
            <div>
              <strong>Hardware deploy locked</strong>
              <span>Build Lab v1 may build images and run QEMU tests. Physical flashing stays behind a future manual gate.</span>
            </div>
          </div>
          <div className="lab-policy-list">
            <span>Linux-only policy / No Android route</span>
            <span>x86 Ubuntu prototype: first-class target</span>
            <span>ARM64 QEMU smoke: required before board deploy</span>
            <span>Snapdragon board deploy: gated</span>
          </div>
        </div>

        <div className="settings-panel">
          <div className="settings-panel-title">
            <RefreshCw size={18} />
            <h2>Host Preflight</h2>
          </div>
          <div className={`readiness ${lab?.readiness || "attention"}`}>{lab?.readiness || "checking"}</div>
          <div className="lab-check-list">
            {(lab?.checks || []).map((check) => (
              <CheckRow check={check} key={check.id} />
            ))}
          </div>
        </div>
      </section>

      <section className="settings-panel wide lab-plan-panel">
        <div className="settings-panel-title">
          <FlaskConical size={18} />
          <h2>Build / Deploy / Test Plan</h2>
        </div>
        {!plan ? (
          <div className="empty-state">Generate the urOS x86-to-ARM64 pipeline plan for this project.</div>
        ) : (
          <>
            <div className="integration-banner warn">
              <AlertTriangle size={18} />
              <div>
                <strong>{plan.title}</strong>
                <span>Excluded paths: {(plan.excluded_paths || plan.forbidden_paths || []).join(", ")}</span>
              </div>
            </div>
            <div className="lab-stage-grid">
              {plan.stages.map((stage) => (
                <StageCard stage={stage} key={stage.id} />
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
