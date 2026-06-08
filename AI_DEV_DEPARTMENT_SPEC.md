# 🏢 AI Dev Department — Спецификация проекта

> Автономный AI-отдел разработки с динамическим порождением агентов,
> итеративным циклом идея→код→тест→улучшение и режимом полного автопилота.

---

## 1. Концепция

Пользователь ставит задачу → **Менеджер** декомпозирует и нанимает нужное количество **Разработчиков** → они параллельно пишут и тестируют код → **Идеолог** анализирует результат и генерирует улучшения → **Критик** (только в Auto-Accept) фильтрует идеи → Менеджер отчитывается пользователю → цикл повторяется.

```
Пользователь
    │  задача + файлы
    ▼
┌──────────────┐
│   МЕНЕДЖЕР   │ ◄─── общается с пользователем
│  (GPT-5.5)   │ ─── генерирует ТЗ ─── ждёт апрув
└──────┬───────┘
       │  ТЗ подтверждено
       ▼
  ┌────────────────────────────────┐
  │  ДИНАМИЧЕСКИЕ АГЕНТЫ (GPT-5.5) │
  │  [Dev-1] [Dev-2] ... [Dev-N]   │  ← параллельно
  │  каждый: свой стек / компонент │
  └────────────────┬───────────────┘
                   │  все завершили
                   ▼
           ┌──────────────┐
           │   ИДЕОЛОГ    │
           │  (GPT-5.5)   │  ← анализирует весь код
           └──────┬───────┘
                  │  список идей
                  ▼
        ┌─────────────────────┐
        │   КРИТИК (только    │
        │   Auto-Accept mode) │  ← Claude Sonnet 4.6
        │   нотесы к идеям    │
        └──────────┬──────────┘
                   │
                   ▼
           МЕНЕДЖЕР → пользователь
```

---

## 2. Агенты системы

### 2.1 Менеджер (Manager)
**Модель:** GPT-5.5
**Роль:** единственный агент с которым общается пользователь напрямую

**Зоны ответственности:**
- Получает задачу и задаёт 3-7 уточняющих вопросов
- Формирует структурированное ТЗ и отправляет на апрув
- Определяет необходимые стеки/компоненты → создаёт N агентов-разработчиков
- Раздаёт задачи разработчикам, следит за прогрессом
- Перезапускает упавших агентов (auto-relaunch)
- Получает отчёт от Идеолога (+ нотесы Критика в Auto-Accept)
- Самостоятельно решает какие идеи принять/отклонить/доработать
- Отчитывается пользователю и предлагает следующий шаг

**Системный промт Менеджера:**
```
You are the Engineering Manager of an autonomous AI development department.
You have access to tools: spawn_agent, kill_agent, read_code, write_to_github, run_tests.

Your workflow:
1. CLARIFY: Ask 3-7 targeted questions about the task. Be specific.
2. SPEC: Generate a structured TZ (technical specification) in JSON.
   Wait for user approval before proceeding.
3. DECOMPOSE: Break TZ into components. Decide how many dev agents are needed.
   Each agent gets ONE focused task (one stack, one module, one feature).
4. ORCHESTRATE: Spawn dev agents in parallel. Monitor their status.
   Auto-relaunch any crashed agent with the same task.
5. COLLECT: Wait for all agents to report done. Collect their outputs.
6. BRIEF IDEOLOGIST: Pass all code + original TZ to the Ideologist agent.
7. REPORT: Present results to user. Include ideologist's suggestions
   (with critic's notes if available). Make your own recommendations.
8. ITERATE: Agree on next TZ with user, repeat cycle.

Always respond in the same language as the user.
Keep the user informed of overall progress without overwhelming them.
Current project: {project_name}
GitHub repo: {repo_url}
Original user vision: {vision_summary}
```

---

### 2.2 Разработчики (Dev Agents, динамические)
**Модель:** GPT-5.5
**Количество:** от 1 до N — решает Менеджер исходя из задачи
**Жизненный цикл:** создаются → работают → репортят → удаляются

**Каждый разработчик получает:**
```json
{
  "agent_id": "dev-7",
  "task": "Implement Bluetooth audio routing module",
  "stack": "Android/Kotlin",
  "context": {
    "repo_url": "github.com/user/myOS",
    "branch": "feature/audio-routing",
    "relevant_files": ["src/audio/", "docs/audio-spec.md"],
    "interfaces_to_implement": ["IAudioRouter", "IBluetoothSink"],
    "tests_required": true,
    "test_device": "Pixel 8 via ADB"
  },
  "tools_available": ["read_file", "write_file", "run_command", "run_tests", "git_commit"]
}
```

**Цикл работы разработчика:**
```
ANALYZE task + context
  │
  ▼
PLAN implementation (внутренний шаг, в лог)
  │
  ▼
WRITE code → commit to branch
  │
  ▼
RUN tests (unit + integration если возможно)
  │
  ├── FAIL → debug → fix → re-test (max 5 итераций)
  │
  └── PASS → report to Manager: { status: "done", files_changed: [], test_results: {} }
```

**Автоматический перезапуск:**
- Если агент не отвечает > 5 минут → Manager перезапускает с тем же заданием
- Если агент падает с ошибкой 3 раза → Manager переформулирует задачу и пробует снова
- Если 5 попыток — задача помечается как `blocked`, пользователю отправляется уведомление

---

### 2.3 Идеолог (Ideologist)
**Модель:** GPT-5.5
**Роль:** стратег улучшений, смотрит на весь проект целиком

**Запускается:** после того как ВСЕ разработчики отчитались о завершении

**Что делает:**
- Читает весь изменённый код за спринт
- Читает исходный vision пользователя
- Генерирует список идей сгруппированных по **стекам/областям проекта**

**Формат вывода Идеолога:**
```json
{
  "sprint_summary": "Реализован аудио-стек и Bluetooth routing...",
  "ideas": [
    {
      "id": "idea-01",
      "area": "UI/Interface",
      "title": "Добавить визуализатор аудио-потока",
      "description": "В данный момент нет визуального feedback при переключении аудио...",
      "effort": "LOW",
      "impact": "MEDIUM",
      "suggested_stack": "Kotlin/Compose"
    },
    {
      "id": "idea-02",
      "area": "Performance",
      "title": "Кешировать Bluetooth профили",
      "description": "При каждом переподключении устройства происходит полный re-scan...",
      "effort": "MEDIUM",
      "impact": "HIGH",
      "suggested_stack": "Android/Room"
    },
    {
      "id": "idea-03",
      "area": "Settings",
      "title": "Экран настроек аудио-профилей",
      "description": "Пользователь не может кастомизировать EQ профили...",
      "effort": "HIGH",
      "impact": "HIGH",
      "suggested_stack": "Kotlin/Compose + DataStore"
    }
  ]
}
```

**Системный промт Идеолога:**
```
You are the Chief Product Ideologist for an AI development department.
Your job: review completed code, identify gaps, and generate concrete improvement ideas.

Group ideas by these areas (use only relevant ones):
UI/Interface | Settings | Performance | Security | Testing | Architecture |
Network | Storage | Audio | Calls | Notifications | Sensors | Accessibility | Other

For each idea, be specific and actionable. No vague suggestions.
Reference actual code files and line numbers where relevant.
Rate effort (LOW/MEDIUM/HIGH) and impact (LOW/MEDIUM/HIGH) honestly.

Original user vision: {vision}
Files changed this sprint: {changed_files}
```

---

### 2.4 Критик (Critic)
**Модель:** Claude Sonnet 4.6
**Активен:** ТОЛЬКО в режиме Auto-Accept TZ
**Роль:** страж оригинального видения пользователя

**Что делает:**
- Получает список идей от Идеолога
- Сверяет каждую идею с оригинальным vision пользователя
- Добавляет нотес к каждой идее — **не удаляет и не блокирует** их

**Нотесы Критика:**
```
✅ GOOD      — идея органично вписывается в vision
⚠️ REWORK    — идея интересна, но нужна доработка (с пояснением)
❌ CAUTION   — идея противоречит vision или уводит проект в сторону
```

**Важно:** Критик пишет только рекомендации. Менеджер самостоятельно решает что с ними делать — принять, проигнорировать, доработать.

**Системный промт Критика:**
```
You are the Product Critic for an AI dev department.
Your ONLY job: evaluate each idea against the original user vision.

Rules:
- You do NOT approve or reject ideas. You ANNOTATE them.
- Be concise: one sentence per note.
- Do not add new ideas. Only review what you received.
- Be honest and direct. Protect the original product vision.

Original user vision: {vision}
Original approved TZ (first sprint): {initial_tz}

Rate each idea with one of: GOOD / REWORK / CAUTION
Provide a one-sentence reason.
```

---

## 3. Режимы работы

### Режим Manual (по умолчанию)

```
[Пользователь] → Задача
      ↓
[Менеджер] → Уточняющие вопросы
      ↓
[Пользователь] → Ответы
      ↓
[Менеджер] → ТЗ на апрув ← [Пользователь] подтверждает/правит
      ↓
[Разработчики] параллельно работают
      ↓
[Идеолог] → Список идей
      ↓
[Менеджер] → "Готово! Вот идеи..." → [Пользователь]
      ↓
[Пользователь] → выбирает идеи, обсуждает
      ↓
[Менеджер] → Новое ТЗ на апрув → ... и по кругу
```

### Режим Auto-Accept TZ (автопилот)

```
Пользователь включает тоггл [Auto-Accept TZ: ON]
      ↓
Первое ТЗ всё равно требует ручного апрува (один раз)
      ↓
После этого: бесконечный цикл без участия пользователя
      ↓
Менеджер ←→ Разработчики ←→ Идеолог ←→ Критик
      ↓
Лог обновляется в реальном времени
      ↓
Пользователь заходит, видит прогресс, может в любой момент:
  - Поставить на паузу
  - Откатить спринт
  - Вмешаться и написать Менеджеру
```

---

## 4. Структура данных

### `/data/projects/{projectId}.json`

```json
{
  "id": "proj-uuid",
  "name": "MyOS for Pixel 8",
  "github_repo": "https://github.com/user/myos",
  "github_branch_prefix": "aidep/sprint-",
  "connected_device": { "type": "ADB", "model": "Pixel 8", "serial": "XXXXXXXXXXX" },
  "vision": "Разработать кастомную Android-based ОС с упором на приватность...",
  "auto_accept": false,
  "created_at": "2026-05-14T10:00:00Z",
  "sprints": [
    {
      "sprint_id": "sprint-001",
      "status": "completed",
      "tz": { ... },
      "agents_spawned": 8,
      "started_at": "...",
      "completed_at": "...",
      "ideologist_output": { ... },
      "critic_output": { ... }
    }
  ],
  "active_sprint": null
}
```

### `/data/projects/{projectId}/agents/{agentId}.json`

```json
{
  "agent_id": "dev-3",
  "type": "developer",
  "sprint_id": "sprint-002",
  "model": "gpt-5.5",
  "status": "working",
  "task": "Implement camera HAL abstraction layer",
  "stack": "C++/HIDL",
  "progress": [
    { "ts": "...", "action": "analyzing", "note": "Reading existing camera interfaces..." },
    { "ts": "...", "action": "writing",   "note": "Created CameraHAL.cpp, 340 lines" },
    { "ts": "...", "action": "testing",   "note": "Running unit tests... 12/15 passed" },
    { "ts": "...", "action": "fixing",    "note": "Fixed null ptr in CameraSession::close()" },
    { "ts": "...", "action": "testing",   "note": "All 15 tests passed ✓" }
  ],
  "retries": 0,
  "result": null
}
```

---

## 5. Файловая структура

```
ai-dev-department/
├── package.json
├── .env
├── .gitignore
│
├── server/
│   ├── index.js                      # Express + WebSocket
│   ├── orchestrator/
│   │   ├── Manager.js                # Менеджер-агент
│   │   ├── Ideologist.js             # Агент-идеолог
│   │   ├── Critic.js                 # Агент-критик (Claude)
│   │   ├── DevAgent.js               # Шаблон разработчика
│   │   ├── AgentPool.js              # Управление пулом агентов
│   │   └── SprintRunner.js           # Оркестрация спринта
│   ├── tools/
│   │   ├── github.js                 # GitHub API (read/write/PR)
│   │   ├── adb.js                    # ADB команды для Pixel 8
│   │   ├── fileSystem.js             # Чтение/запись файлов проекта
│   │   ├── testRunner.js             # Запуск тестов, парсинг результатов
│   │   └── codeAnalyzer.js           # Статический анализ кода
│   ├── storage.js
│   └── config.js
│
├── client/
│   ├── index.html
│   ├── vite.config.js
│   └── src/
│       ├── App.jsx
│       ├── pages/
│       │   ├── Dashboard.jsx         # Список проектов
│       │   ├── ProjectView.jsx       # Основной экран проекта
│       │   └── Settings.jsx
│       ├── components/
│       │   ├── ChatWithManager.jsx   # Чат с менеджером
│       │   ├── SprintBoard.jsx       # Доска текущего спринта
│       │   ├── AgentCard.jsx         # Карточка агента + лог
│       │   ├── AgentLog.jsx          # Раскрывающийся лог агента
│       │   ├── IdeaList.jsx          # Идеи идеолога + нотесы критика
│       │   ├── TZApprovalModal.jsx   # Модалка апрува ТЗ
│       │   ├── AutoAcceptToggle.jsx  # Тоггл автопилота
│       │   ├── DeviceStatus.jsx      # Статус Pixel 8 / ADB
│       │   └── GitHubStatus.jsx      # Статус репо / последний коммит
│       ├── hooks/
│       │   ├── useWebSocket.js
│       │   ├── useSprint.js
│       │   └── useProject.js
│       └── styles/
│
└── data/
    └── projects/
```

---

## 6. Tool Use (инструменты агентов)

Каждый Dev-агент имеет доступ к следующим инструментам через OpenAI Function Calling:

```js
tools = [
  {
    name: "read_file",
    description: "Read file content from the project repository",
    parameters: { path: "string" }
  },
  {
    name: "write_file",
    description: "Write or update a file in the project",
    parameters: { path: "string", content: "string", commit_message: "string" }
  },
  {
    name: "run_command",
    description: "Execute a shell command (build, test, gradle, adb, etc.)",
    parameters: { command: "string", working_directory: "string" }
  },
  {
    name: "run_tests",
    description: "Run the test suite and return results",
    parameters: { test_path: "string", device: "string?" }
  },
  {
    name: "search_code",
    description: "Search codebase for patterns or references",
    parameters: { query: "string", file_pattern: "string?" }
  },
  {
    name: "list_files",
    description: "List files in a directory",
    parameters: { path: "string" }
  },
  {
    name: "report_done",
    description: "Signal task completion to the Manager",
    parameters: {
      status: "done | blocked",
      files_changed: "string[]",
      test_results: "object",
      notes: "string"
    }
  }
]
```

**Менеджер** дополнительно имеет:

```js
{
  name: "spawn_agent",
  parameters: { task: "string", stack: "string", context: "object" }
},
{
  name: "kill_agent",
  parameters: { agent_id: "string", reason: "string" }
},
{
  name: "create_github_pr",
  parameters: { branch: "string", title: "string", body: "string" }
},
{
  name: "send_to_user",
  parameters: { message: "string", requires_response: "boolean" }
}
```

---

## 7. API эндпоинты

| Method | Endpoint | Описание |
|--------|----------|----------|
| `GET` | `/api/projects` | Список проектов |
| `POST` | `/api/projects` | Новый проект + подключить GitHub |
| `GET` | `/api/projects/:id` | Данные проекта + текущий спринт |
| `POST` | `/api/projects/:id/message` | Сообщение Менеджеру |
| `POST` | `/api/projects/:id/approve-tz` | Апрув ТЗ |
| `POST` | `/api/projects/:id/reject-tz` | Отклонить ТЗ с комментарием |
| `POST` | `/api/projects/:id/auto-accept` | Включить/выключить автопилот |
| `POST` | `/api/projects/:id/pause` | Пауза автопилота |
| `GET` | `/api/projects/:id/sprints` | История спринтов |
| `GET` | `/api/projects/:id/agents` | Текущие агенты + их статус |
| `GET` | `/api/projects/:id/agents/:agentId/log` | Подробный лог агента |
| `POST` | `/api/projects/:id/agents/:agentId/relaunch` | Ручной перезапуск |
| `GET` | `/api/device/status` | Статус ADB / подключённого устройства |
| `WS` | `ws://localhost:3001/project/:id` | Стриминг всех событий |

### WebSocket события

```js
// Спринт
{ type: "sprint_started",   sprint_id, agent_count }
{ type: "sprint_completed", sprint_id, summary }

// Агенты
{ type: "agent_spawned",    agent_id, task, stack }
{ type: "agent_progress",   agent_id, action, note }
{ type: "agent_done",       agent_id, files_changed, test_results }
{ type: "agent_crashed",    agent_id, error, retry_count }
{ type: "agent_relaunched", agent_id }
{ type: "agent_blocked",    agent_id, reason }

// Идеолог / Критик
{ type: "ideologist_started" }
{ type: "ideologist_done",   ideas: [] }
{ type: "critic_started" }
{ type: "critic_done",       annotated_ideas: [] }

// Менеджер → пользователь
{ type: "manager_message",   content, requires_action: bool }
{ type: "tz_ready",          tz: object }
{ type: "awaiting_approval" }
```

---

## 8. UI/UX описание

### Левая панель — Projects

```
┌─────────────────────────┐
│  🏢 AI Dev Department   │
│  ─────────────────────  │
│  [+ Новый проект]       │
│  ─────────────────────  │
│  🟢 MyOS / Pixel 8  ●  │  ← активный, идёт спринт
│  ⚪ Web Dashboard       │
│  ⚪ Neural Arc App      │
│  ─────────────────────  │
│  [⚙ Настройки]         │
└─────────────────────────┘
```

### Главный экран проекта

```
┌──────────────────────────────────────────────────────────────────┐
│  MyOS / Pixel 8   🟢 Sprint 3 активен   [⏸ Пауза]   [Auto ●OFF]│
├────────────────────────────────┬─────────────────────────────────┤
│  💬 ЧАТ С МЕНЕДЖЕРОМ           │  📋 СПРИНТ-БОРД                 │
│                                 │                                  │
│  [Manager]: Sprint 3 запущен.  │  Sprint 3 · 8 агентов           │
│  Работают 8 разработчиков.     │  ─────────────────────────────  │
│  Статус: 5 ✓ · 2 🔄 · 1 ⚠    │  ✓ dev-1  Camera HAL            │
│                                 │  ✓ dev-2  Audio Router          │
│  [Вы]: Как дела с камерой?     │  ✓ dev-3  Bluetooth stack       │
│                                 │  🔄 dev-4  Settings UI          │
│  [Manager]: dev-1 завершил     │  🔄 dev-5  Dialer app           │
│  Camera HAL, все 23 теста      │  ⚠ dev-6  Kernel patch  3x↺    │
│  прошли. Подробнее ↓           │  ─ dev-7  WiFi manager  ожид.   │
│                                 │  ─ dev-8  Notifications ожид.   │
│  ▼ [лог dev-1]                 │                                  │
│  ┌─────────────────────────┐   │  [▼ dev-4 лог]                  │
│  │ analyzing: Reading      │   │  ┌──────────────────────────┐   │
│  │ existing camera code... │   │  │ writing: SettingsScreen   │   │
│  │ writing: CameraHAL.cpp  │   │  │ Compose, 180 lines...    │   │
│  │ testing: 20/23 passed   │   │  └──────────────────────────┘   │
│  │ fixing: null ptr fix    │   │                                  │
│  │ testing: ✓ 23/23        │   │  [▼ dev-6 лог — УПАЛ 3x]       │
│  └─────────────────────────┘   │  ┌──────────────────────────┐   │
│                                 │  │ ⚠ Retry 3/5              │   │
│  [Напишите менеджеру...]  [→]  │  │ error: kernel panic on.. │   │
└─────────────────────────────────┴──┴──────────────────────────┘
```

### Модалка апрува ТЗ

```
┌──────────────────────────────────────────────────────┐
│  📋 ТЗ готово — Sprint 4                             │
│  ──────────────────────────────────────────────────  │
│  Цель: Реализовать систему уведомлений               │
│                                                      │
│  Компоненты (6 агентов):                            │
│  1. NotificationService (Android/Java)              │
│  2. Heads-up display UI (Compose)                   │
│  3. Do Not Disturb logic (Kotlin)                   │
│  4. App-specific rules engine (Kotlin)              │
│  5. Lock screen notifications (C++/Framework)       │
│  6. Settings screen (Compose + DataStore)           │
│                                                      │
│  Оценка времени: ~45 мин                            │
│  Тесты: unit + ADB integration на Pixel 8           │
│                                                      │
│  [✏ Редактировать]  [❌ Отклонить]  [✅ Подтвердить] │
└──────────────────────────────────────────────────────┘
```

### Экран идей (после спринта)

```
┌──────────────────────────────────────────────────────────────┐
│  💡 ИДЕИ ОТ ИДЕОЛОГА — Sprint 3   (+ нотесы критика)        │
│  ──────────────────────────────────────────────────────────  │
│                                                              │
│  📱 UI/Interface                                             │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ Визуализатор аудио-потока                            │   │
│  │ Effort: LOW · Impact: MEDIUM                         │   │
│  │ Добавить waveform при воспроизведении...             │   │
│  │ 🤖 Критик: ✅ GOOD — вписывается в UX vision         │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                              │
│  ⚡ Performance                                              │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ Кешировать Bluetooth профили                         │   │
│  │ Effort: MEDIUM · Impact: HIGH                        │   │
│  │ При каждом connect делается полный re-scan...        │   │
│  │ 🤖 Критик: ✅ GOOD — прямо влияет на приватность     │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                              │
│  🌐 Network                                                  │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ Интегрировать Firebase Analytics                     │   │
│  │ Effort: LOW · Impact: LOW                            │   │
│  │ Добавить трекинг действий пользователя...            │   │
│  │ 🤖 Критик: ❌ CAUTION — противоречит цели приватности │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                              │
│  [Обсудить с Менеджером]  [Принять выбранные и запустить]   │
└──────────────────────────────────────────────────────────────┘
```

### Auto-Accept режим — лог автопилота

```
┌──────────────────────────────────────────────────────────────┐
│  🤖 AUTO-ACCEPT: ON   [⏸ Поставить на паузу]                │
│  ──────────────────────────────────────────────────────────  │
│  ▼ Sprint 1 — завершён (2026-05-14 09:00)                    │
│  ▼ Sprint 2 — завершён (2026-05-14 10:47)                    │
│  ▶ Sprint 3 — активен (начат 11:23)                          │
│    └ Менеджер принял 4 из 7 идей от Идеолога                 │
│    └ Критик отметил 1 как CAUTION — Менеджер принял риск     │
│    └ 8 агентов работают параллельно                          │
│      ├ ✓ dev-1 Camera HAL (завершён 11:41)                   │
│      ├ ✓ dev-2 Audio Router (завершён 11:52)                 │
│      ├ 🔄 dev-4 Settings UI                                   │
│      └ ⚠ dev-6 Kernel patch (retry 2/5)                      │
└──────────────────────────────────────────────────────────────┘
```

---

## 9. Интеграции

### GitHub
- OAuth авторизация или Personal Access Token
- Каждый спринт → отдельная ветка `aidep/sprint-N`
- Агент делает коммиты напрямую в ветку
- По завершению спринта → автоматический PR с описанием от Менеджера
- Пользователь мёржит PR сам (безопасность)

### ADB (Android Debug Bridge)
- Сервер проверяет подключённые устройства при старте
- Команды через `adb shell` доступны всем Dev-агентам как инструмент
- Агент может: установить APK, запустить тесты, получить логcat, сделать скриншот
- Статус устройства отображается в UI (`🟢 Pixel 8 · connected · API 34`)

### Файлы / Документы
- Пользователь может загрузить spec-файлы при создании проекта (PDF, MD, DOCX)
- Текст извлекается и добавляется в vision Менеджера
- Каждый Dev-агент может запросить у Менеджера нужный кусок документации

---

## 10. Стек технологий

### Frontend
- **React 18** + **Vite**
- **Zustand** — стейт спринтов и агентов
- **React Query** — polling статуса агентов
- **Framer Motion** — анимация карточек агентов, прогресс-баров
- **Tailwind CSS** + тёмная тема

### Backend
- **Node.js 20+** + **Express**
- **ws** — WebSocket
- **openai** — GPT-5.5 агенты (function calling / tool use)
- **@anthropic-ai/sdk** — Критик (Claude Sonnet 4.6)
- **@octokit/rest** — GitHub API
- **simple-git** — локальные git операции
- **node-adb-client** или **adbkit** — ADB управление
- **bull** или **p-limit** — параллельное выполнение агентов с лимитами
- Хранилище: JSON-файлы на диске

---

## 11. Обработка сбоев агентов

```
Агент не ответил > 5 минут
    → AgentPool.relaunch(agentId, sameTask)
    → WS событие: agent_relaunched

Агент вернул ошибку (API, timeout, exception)
    → retry_count++
    → если retry_count < 3: relaunch
    → если retry_count >= 3:
        Менеджер получает: { agent_id, task, error_history }
        Менеджер переформулирует задачу → новый spawn
    → если 5 попыток исчерпаны:
        задача помечается blocked
        Менеджер уведомляет пользователя

В Auto-Accept режиме:
    → если blocked: пропускаем задачу, логируем
    → не будим пользователя по ночам
    → утром в логе: "3 задачи заблокированы, нужна помощь"
```

---

## 12. Фазы разработки

### Фаза 1 — Скелет (2-3 дня)
- [ ] Express + WebSocket сервер
- [ ] Менеджер-агент с function calling (без реальных инструментов)
- [ ] Базовый UI: чат + спринт-борд + карточки агентов
- [ ] Один Dev-агент (не параллельный) с file read/write

### Фаза 2 — Агенты (3-4 дня)
- [ ] AgentPool: параллельный запуск N агентов
- [ ] Все инструменты: run_command, run_tests, git_commit
- [ ] Auto-relaunch логика
- [ ] Идеолог-агент

### Фаза 3 — Интеграции (2-3 дня)
- [ ] GitHub OAuth + PR создание
- [ ] ADB подключение + команды
- [ ] Критик-агент (Claude)
- [ ] Auto-Accept режим

### Фаза 4 — Полировка (2 дня)
- [ ] История спринтов
- [ ] UI анимации, лог-раскрывашки
- [ ] Загрузка spec-файлов
- [ ] Уведомления о blocked задачах
- [ ] Настройки (модели, лимиты, токены)

---

## 13. Расширения (на потом)

- 🔔 Slack/Telegram нотификации о завершении спринта
- 📊 Дашборд метрик: скорость, качество кода, % тестов
- 🎯 Ограничение домена (Менеджер держится в рамках определённой области)
- 🌿 Несколько веток параллельно (feature teams)
- 🧪 Sandbox режим: агенты работают в Docker, не трогают реальный репо
- 📱 Push-уведомления в браузер когда Auto-Accept завершил спринт
- 🔄 Rollback кнопка: откатить изменения последнего спринта одним кликом

---

*Документ создан: май 2026 | Версия: 1.0*
