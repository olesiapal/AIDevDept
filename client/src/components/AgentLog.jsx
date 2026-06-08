function formatTime(value) {
  return new Intl.DateTimeFormat("ru", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  }).format(new Date(value));
}

function RoleLane({ title, status, children }) {
  return (
    <div className={`role-lane ${status || "idle"}`}>
      <div>
        <b>{title}</b>
        <span>{status || "pending"}</span>
      </div>
      {children}
    </div>
  );
}

export default function AgentLog({ progress = [], result }) {
  const pipeline = result?.pipeline;
  const artifacts = result?.artifacts || [];
  const modelPatch = result?.model_patch;
  const qa = result?.qa;
  const visualQa = result?.visual_qa;
  const repo = result?.repo;
  const architectureReview = result?.architecture_review;
  const ownershipReview = result?.ownership_review;
  const ciMatrix = result?.ci_matrix;
  const releaseManifest = result?.release_manifest;
  const acceptanceGate = result?.acceptance_gate;
  const repairAttempts = result?.repair_attempts || modelPatch?.repairs || [];
  const qualityScore = typeof result?.quality_score === "number" ? result.quality_score : null;
  const hasRoleLanes =
    modelPatch ||
    qa ||
    visualQa ||
    repo ||
    architectureReview ||
    ownershipReview ||
    ciMatrix ||
    releaseManifest ||
    acceptanceGate ||
    repairAttempts.length ||
    qualityScore !== null;

  return (
    <div className="agent-log">
      {progress.map((entry) => (
        <div className="log-row" key={entry.id}>
          <time>{formatTime(entry.ts)}</time>
          <b>{entry.action}</b>
          <span>{entry.note}</span>
        </div>
      ))}
      {result?.status ? (
        <div className="result-row">
          <b>{result.status}</b>
          <span>{result.notes || result.error}</span>
        </div>
      ) : null}

      {pipeline?.gates?.length ? (
        <div className="pipeline-gates">
          {pipeline.gates.map((gate) => (
            <div className={`pipeline-gate ${gate.status}`} key={gate.id}>
              <b>{gate.label}</b>
              <span>{gate.status}</span>
              <p>{gate.details || "Waiting"}</p>
            </div>
          ))}
        </div>
      ) : null}

      {hasRoleLanes ? (
        <div className="role-lanes">
          {repo ? (
            <RoleLane title="Repo temp apply" status={repo.status}>
              <p>{repo.reason}</p>
              <small>{repo.target_branch || "no branch"} · {repo.temp_clone?.diff_files?.length || repo.files?.length || 0} file(s)</small>
              {repo.temp_clone ? (
                <small>temp clone {repo.temp_clone.status} · target mutated: no</small>
              ) : null}
            </RoleLane>
          ) : null}

          {architectureReview ? (
            <RoleLane title="System architect" status={architectureReview.status}>
              <p>{architectureReview.decision}</p>
              <small>{architectureReview.policy?.label || "Linux-only policy / No Android route"}</small>
              <small>{architectureReview.memory_path || "artifact ADR only"}</small>
            </RoleLane>
          ) : null}

          {ownershipReview ? (
            <RoleLane title="Ownership Review" status={ownershipReview.status}>
              <p>{ownershipReview.enforcement} · {ownershipReview.violations?.length || 0} violation(s)</p>
              <small>{ownershipReview.claims?.length || 0} claim(s) · {ownershipReview.warnings?.length || 0} warning(s)</small>
            </RoleLane>
          ) : null}

          {modelPatch ? (
            <RoleLane title="Developer patch" status={modelPatch.provider}>
              <p>{modelPatch.summary}</p>
              {modelPatch.files?.map((file) => (
                <small key={file.path}>{file.path} · {file.bytes} bytes</small>
              ))}
            </RoleLane>
          ) : null}

          {qa?.test_author ? (
            <RoleLane title="Test author" status="pass">
              <p>{qa.test_author.file}</p>
              <small>{qa.test_author.checks?.length || 0} independent checks from spec</small>
            </RoleLane>
          ) : null}

          {qa?.runner ? (
            <RoleLane title="QA runner" status={qa.status}>
              <p>{qa.classification}</p>
              <small>{qa.runner.attempts?.length || 0} attempt(s) · {qa.report}</small>
            </RoleLane>
          ) : null}

          <RoleLane title="Debugger repair" status={repairAttempts.length ? "pass" : "skipped"}>
            <p>{repairAttempts.length ? `${repairAttempts.length} repair patch(es) applied` : "No repair needed"}</p>
            {repairAttempts.map((repair, index) => (
              <small key={`${repair.provider}-${index}`}>{repair.provider} · {repair.model}</small>
            ))}
          </RoleLane>

          {visualQa ? (
            <RoleLane title="Visual QA" status={visualQa.status}>
              <p>{visualQa.reason || visualQa.classification}</p>
              <small>{visualQa.screenshots?.length || 0} screenshot(s) · {visualQa.report}</small>
              {visualQa.diff ? (
                <small>
                  diff {visualQa.diff.status} · {visualQa.diff.classification} · ratio {Number(visualQa.diff.max_diff_ratio || 0).toFixed(4)}
                </small>
              ) : null}
            </RoleLane>
          ) : null}

          {ciMatrix ? (
            <RoleLane title="CI matrix" status={ciMatrix.status}>
              <p>{ciMatrix.blocking_failures?.length || 0} blocking failure(s)</p>
              <small>{ciMatrix.checks?.length || 0} check(s)</small>
            </RoleLane>
          ) : null}

          {releaseManifest ? (
            <RoleLane title="Release engineer" status={releaseManifest.status}>
              <p>{releaseManifest.device_gate?.reason}</p>
              <small>{releaseManifest.repo?.package_files?.patch || "no patch package"}</small>
            </RoleLane>
          ) : null}

          {acceptanceGate ? (
            <RoleLane title="Human acceptance" status={acceptanceGate.status}>
              <p>{acceptanceGate.required_action}</p>
              <small>auto merge: off · hardware deploy: {acceptanceGate.hardware_deploy}</small>
            </RoleLane>
          ) : null}

          {qualityScore !== null ? (
            <RoleLane title="Quality score" status={qualityScore >= 90 ? "pass" : qualityScore >= 70 ? "warn" : "fail"}>
              <p>{qualityScore}/100</p>
            </RoleLane>
          ) : null}
        </div>
      ) : null}

      {artifacts.length ? (
        <div className="artifact-list">
          <b>Artifacts</b>
          {artifacts.map((artifact) => (
            <span key={artifact}>{artifact}</span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
