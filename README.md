# AI Dev Department

Autonomous AI development department based on `AI_DEV_DEPARTMENT_SPEC.md`.

The project includes:

- Express API and WebSocket event stream.
- JSON file storage under `data/projects`.
- Manager, Dev Agent, Agent Pool, Ideologist, Critic and Sprint Runner modules.
- React/Vite dashboard with project list, manager chat, sprint board, agent logs, TZ approval, ideas and integration status.
- Settings screen for model selection, runtime behavior, GitHub defaults and provider smoke tests.
- GitHub connect button per project. It stores repository metadata and checks the repository when `GITHUB_TOKEN` is configured.
- urOS Build Lab v1 for x86 Ubuntu workstation preflight, ARM64 image planning, QEMU smoke tests and gated Snapdragon deploy profiles.
- Executable pipeline v3.1: isolated per-agent workspaces, repo preflight, Linux-only architecture review, ownership review, repo temp apply in disposable clones, allowlisted commands, CI matrix, release evidence, human acceptance gates and checksum-backed outputs.
- QA + Visual pipeline: Dev agents ask the configured OpenAI developer model for a safe JSON patch contract, apply it inside the workspace, generate independent QA tests from the spec, run QA gates, attempt one debugger repair for implementation failures, and create Playwright visual QA reports plus screenshot diffs for UI-capable tasks.
- Project memory v1: file-based ADRs, repo rules, known decisions and release evidence under each project.
- Local simulation mode that works without OpenAI, Anthropic or GitHub credentials.

## Quick Start

```bash
npm install
npm run dev
```

Open the client at `http://localhost:5173`. The API runs at `http://localhost:3001`.

If those ports are busy, run with explicit ports:

```bash
PORT=3101 CLIENT_ORIGIN=http://localhost:5178 VITE_PORT=5178 \
VITE_API_URL=http://localhost:3101 VITE_WS_URL=ws://localhost:3101 npm run dev
```

## Environment

Copy `.env.example` to `.env` and fill optional tokens when you want live integrations:

```bash
cp .env.example .env
```

Without tokens, the app stays fully usable in local simulator mode.

## Main API

- `GET /api/projects`
- `POST /api/projects`
- `GET /api/projects/:id`
- `POST /api/projects/:id/message`
- `POST /api/projects/:id/approve-tz`
- `POST /api/projects/:id/reject-tz`
- `POST /api/projects/:id/auto-accept`
- `POST /api/projects/:id/pause`
- `GET /api/projects/:id/agents`
- `GET /api/projects/:id/jobs/:sprintId`
- `GET /api/projects/:id/jobs/:sprintId/release`
- `POST /api/projects/:id/jobs/:sprintId/accept`
- `GET /api/projects/:id/repo/status`
- `POST /api/projects/:id/repo/connect`
- `GET /api/projects/:id/memory`
- `POST /api/projects/:id/memory/adr`
- `GET /api/projects/:id/visual-baselines`
- `GET /api/projects/:id/device-lab/status`
- `POST /api/projects/:id/device-lab/plan`
- `WS /project/:id`
