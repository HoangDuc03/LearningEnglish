# Pre-Implementation Plan (`/plan`) — AI English Learning Web Platform (CEFR A1–C1)

**Document Status:** Baseline Approved for M1  
**Target Workspace:** `c:\Users\Duchm\Documents\WEB`  
**Scope:** Full-stack production web application covering `BRD.txt` (`BRD-01`..`BRD-16`), `StartUp 1`–`8` (80-unit curriculum catalog), and Cambridge A2 Key (KET) through C1 Advanced benchmarks.

---

## 1. Project Overview & Objectives

### 1.1 Target Product & Technology Stack

The goal of this project is to build a production-ready, containerized AI-powered English learning web platform supporting learners across CEFR levels **A1 to C1**, where all AI capabilities (text generation, rubric grading, Speech-to-Text, and Text-to-Speech) connect dynamically via a user-configurable **AI-via-URL** gateway.

| Layer | Technology | Role |
|---|---|---|
| **Frontend** | React 18 + TypeScript + Vite + React Router v6 + TanStack Query v5 | Accessible SPA (`WCAG 2.1 AA`), `MediaRecorder` + upload fallback, 4-skill practice workspaces, timed 4-skill exam runner, syllabus builder |
| **Reverse Proxy** | Nginx `1.27-alpine` | Serves static SPA assets, proxies `/api/*`, `/swagger/*`, and `/health/*` to backend (`30 MB` upload cap, `120s` AI timeout) |
| **Backend** | C# / ASP.NET Core 8 (`net8.0`, Clean Architecture) | REST API (33 endpoints), JWT + Guest continuity auth, `IDataProtectionProvider` secret encryption, SSRF-guarded `HttpClient` AI gateway, Exam Timer & Syllabus Engine |
| **Database** | PostgreSQL `16-alpine` + EF Core 8 (`Npgsql`) | 12 normalized tables (`uuid` PKs, UTC `timestamptz`, `jsonb`, snake_case conventions), 80-unit StartUp seed + KET samples |
| **AI Protocol** | OpenAI-Compatible HTTP (`/v1/chat/completions`, `/v1/audio/transcriptions`, `/v1/audio/speech`) + `CustomEndpoint` + `docker/mock-ai` | Connects to any OpenAI-compatible remote/local endpoint via URL, plus standalone HTTP `mock-ai` service for deterministic CI/E2E testing |
| **Deployment** | Docker & Docker Compose | Multi-stage non-root Dockerfiles, persistent volumes (`pgdata`, `media_data`, `dataprotection_keys`), healthchecks |

### 1.2 Authoritative Reference Baselines

1. **`BRD.txt` (`BRD-01`..`BRD-16`)**: Mandates React, C#, PostgreSQL, Docker, AI-via-URL, 4-skill practice (`A1`–`C1`), AI-synthesized Listening audio, Speaking web recording + file upload + feedback, Reading topic/vocabulary/sentence-structure tests with per-question & final review, Writing prompt generation & evaluation, timed exams with suggested duration, multi-topic selection, simultaneous 4-skill exams, Speaking Q&A dialogue with end-of-dialogue review, and syllabus-based exam generation with question shuffling.
2. **Pearson *StartUp 1*–*8* (`c:\Users\Duchm\Documents\WEB\StartUp 1`..`8`)**: 80 curriculum units across Levels 1–8 (`A1`, `A2`, `A2+`, `B1`, `B1+`, `B2`, `B2+`, `C1`). Because local folders omit some PDFs/MP3s (`StartUp 3` & `6` lack PDFs; `StartUp 5` lacks `u03` audio) and total >2 GB, the full 80-unit catalog is seeded directly in PostgreSQL and `StartUp */` is excluded from Docker builds via `.dockerignore`.
3. **Cambridge English Qualifications (A2 Key / KET Baseline & A1–C1 Scaling)**: Reading & Writing (7 parts, 32 Qs, 60m, 50% weight), Listening (5 parts, 25 Qs, ~30m, 25% weight, **2-play exam limit**), Speaking (2 parts, 8–10m, 25% weight), and 0–5 assessment scales scaled across A1 Movers → A2 Key → B1 Preliminary → B2 First → C1 Advanced.

---

## 2. Work Breakdown Structure (WBS) — M1 through M5

| WBS ID | Milestone | Work Package / Task | Target Paths | Owner Track | Exit Deliverable |
|---|---|---|---|---|---|
| **1.1** | **M1** | Author `/plan` Pre-Implementation Roadmap | `docs/PLAN.md` | Docs | WBS, critical path, toolchain prereqs, risks, test strategy, gates |
| **1.2** | **M1** | Author `/learn` Common Engineering & Business Rules | `docs/LEARN.md` | Docs | Coding, DB, Docker, security, AI-via-URL, exam/speaking/syllabus rules |
| **1.3** | **M1** | Author System Design & PostgreSQL 16 DDL | `docs/SYSTEM_DESIGN.md` | Docs | C4/Docker Mermaid, 12-table ERD & DDL, 6 AI schemas, UI flows, StartUp/KET |
| **1.4** | **M1** | Author OpenAPI 3.0.3 Contract & Repository README | `docs/openapi.yaml`, `README.md` | Docs | Valid OpenAPI YAML for all 33 endpoints + repo quickstart |
| **1.5** | **M1** | Author Independent BRD & Curriculum Traceability Matrix | `docs/BRD_CHECKLIST.md` | Docs | 1:1 `BRD-01`..`16` & `REQ-01`..`14` + StartUp/KET checklist |
| **2.1** | **M2** | Scaffold .NET 8 Solution & Clean Architecture Layers | `src/backend/EnglishAi.{sln,Domain,Application,Infrastructure,Api}` | Backend | Solution compiles cleanly (`dotnet build`) with strict layer boundaries |
| **2.2** | **M2** | EF Core 8 + Npgsql Schema, Migrations & Seeders | `src/backend/EnglishAi.Infrastructure/Persistence/` | Backend | 12 tables migrated + 80 StartUp topics + KET Qs + 6 sample templates seeded |
| **2.3** | **M2** | Auth (Register/Login/Guest/Upgrade) + Health Endpoints | `src/backend/EnglishAi.Api/Controllers/AuthController.cs` | Backend | JWT + Guest continuity + `/health/live` & `/health/ready` |
| **2.4** | **M2** | AI-via-URL Gateway, DataProtection Encryption & SSRF Guard | `src/backend/EnglishAi.Infrastructure/Ai/` | Backend | `GET/PUT /api/ai-config`, `POST /api/ai-config/test` |
| **2.5** | **M2** | Deterministic HTTP `mock-ai` Service | `docker/mock-ai/` | Infra/AI | Serves `/v1/chat/completions`, `/v1/audio/transcriptions`, `/v1/audio/speech` |
| **2.6** | **M2** | React 18 + Vite Scaffold, Auth/Guest Bootstrap, AI Settings UI & Topic Browser | `src/frontend/src/features/{auth,ai-settings,curriculum}/` | Frontend | Typed API client, Guest auto-session, AI Settings + Test UI |
| **3.1** | **M3** | Listening Practice Backend (AI Script/Qs + TTS + Range Audio Stream) | `ListeningService`, `MediaController` | Backend | `/api/practice/listening/*`, `/api/media/audio/{assetId}` |
| **3.2** | **M3** | Speaking Monologue & Multi-Turn Q&A Dialogue Backend | `SpeakingService`, `DialogueService` | Backend | `/api/practice/speaking/evaluate`, `/dialogue/{start,turn,finish}` |
| **3.3** | **M3** | Reading (Comprehension/Vocab/Structure) & Writing Rubric Backend | `ReadingService`, `WritingService` | Backend | `/api/practice/reading/*`, `/api/practice/writing/*` |
| **3.4** | **M3** | Frontend 4-Skill Practice Workspaces | `src/frontend/src/features/{listening,speaking,reading,writing}/` | Frontend | Audio player, `MediaRecorder` + upload, Q&A dialogue UI, essay editor |
| **4.1** | **M4** | Suggested Duration Calculator, Exam Configurator & Server Timer Engine | `ExamService`, `ExpiredExamSweepHostedService` | Backend | `/api/exams/*` + `expiresAtUtc` + 15s grace timeout enforcement |
| **4.2** | **M4** | Syllabus Parser (JSON/MD/CSV), Fisher-Yates Shuffler & Sample Templates | `SyllabusEngine`, `SyllabusController` | Backend | `/api/syllabus-templates/*` + 6 pre-seeded sample templates |
| **4.3** | **M4** | Attempt History & Drill-Down API | `HistoryController` | Backend | `/api/history`, `/api/history/{attemptId}` |
| **4.4** | **M4** | Frontend Timed 4-Skill Exam Runner, Syllabus Builder & History UI | `src/frontend/src/features/{exams,syllabus,history}/` | Frontend | 15s autosave, `00:00` lock/auto-submit, View/Use/Download template |
| **5.1** | **M5** | Production Dockerfiles, Nginx Proxy, `.dockerignore`, `.env.example` | `docker-compose.yml`, `docker/nginx/default.conf`, `.dockerignore` | Infra | Full `docker compose up --build` healthy across all 4 containers |
| **5.2** | **M5** | Backend xUnit + `WebApplicationFactory` Integration Test Suite | `tests/backend/EnglishAi.IntegrationTests/` | QA/Backend | 100% pass against real PostgreSQL 16 + HTTP `mock-ai` |
| **5.3** | **M5** | Frontend Vitest + RTL + MSW Unit/Component Test Suite | `src/frontend/src/tests/` | QA/Frontend | 100% pass for timer, recorder, syllabus, feedback components |
| **5.4** | **M5** | Playwright Full-Stack E2E (Tiers 1–4 + Tier 5 Adversarial) & Audit | `tests/e2e/` | QA/E2E | Full-stack Docker + `mock-ai` E2E pass + BRD acceptance sign-off |

---

## 3. Critical Path & Milestone Dependencies

```mermaid
flowchart LR
  M1["M1: /plan, /learn, System Design, OpenAPI, BRD Checklist"] --> M2["M2: Core Scaffold, DB Seed, Auth, AI Gateway, Mock AI"]
  M2 --> M3B["M3 Track A: 4-Skill Practice APIs"]
  M2 --> M3F["M3 Track B: 4-Skill Practice UI"]
  M3B --> M4B["M4 Track A: Timed Exam Engine, Syllabus Shuffler, History API"]
  M3F --> M4F["M4 Track B: 4-Skill Exam Runner, Syllabus Templates UI, History UI"]
  M3B --> M4F
  M4B --> M5["M5: Docker Hardening, xUnit, Vitest, Playwright E2E"]
  M4F --> M5
```

**Critical Path Analysis:**  
`M1 (Governance & Design) -> M2 (DB Schema + Seeders + AI-via-URL Gateway + Mock AI) -> M3 (4-Skill Practice Services & UI) -> M4 (Timed 4-Skill Exam Engine + Syllabus Engine) -> M5 (Production Docker Compose + Full Automated Verification)`.  
M2 is the primary technical bottleneck because all M3 practice services depend on PostgreSQL seeding, JWT/Guest auth, `IAiGateway`, and `mock-ai`. Frontend and backend tracks in M3 and M4 run in parallel once OpenAPI contracts (`docs/openapi.yaml`) are locked in M1.

---

## 4. Milestone Execution Roadmap & Host Toolchain Prerequisites

### 4.1 Windows Host Toolchain Audit & Prerequisites (Before M2 Builds)

Audit of the Windows 10 host (`c:\Users\Duchm\Documents\WEB`) during M1 established that **`.NET 8.0.14 Runtime`** and `winget` are currently installed, while `.NET 8 SDK`, `Node.js 20 LTS`, `Git`, and `Docker Desktop` (with WSL2/Hyper-V enabled) are not yet installed. Before starting M2 compilation and container builds, the host environment MUST provision:

| Tool | Minimum Version | Purpose | Provisioning Command / Action (Windows 10/11) |
|---|---|---|---|
| **.NET SDK** | `8.0.x` (LTS) | Compile C# solution (`dotnet build`), run EF Core migrations, run xUnit tests | `winget install Microsoft.DotNet.SDK.8` |
| **Node.js & npm** | `20.x LTS` | Build React + Vite SPA, run `mock-ai`, run Vitest & Playwright | `winget install OpenJS.NodeJS.LTS` |
| **Git** | `2.40+` | Version control & diff verification | `winget install Git.Git` |
| **Docker Desktop** | Latest (WSL2 / Hyper-V) | Build & run `postgres:16-alpine`, `backend`, `frontend`, `mock-ai` | Requires **Administrator + Hypervisor/WSL2 enabled** (`wsl --install`, then `winget install Docker.DockerDesktop`) |
| **PostgreSQL 16** | `16-alpine` (Container) | Primary relational + `jsonb` database (no bare-metal install required once Docker is running) | Launched via `docker compose up -d db` |

### 4.2 Milestone Execution Details (M1–M5)

- **M1 (Governance & Design)**: Deliver `docs/PLAN.md`, `docs/LEARN.md`, `docs/SYSTEM_DESIGN.md`, `docs/openapi.yaml`, `docs/BRD_CHECKLIST.md`, and `README.md` with zero unmapped BRD clauses.
- **M2 (Core Platform)**: Create Clean Architecture projects, apply initial EF Core migration for all 12 tables, seed all 80 StartUp units + baseline KET items + 6 sample syllabus templates, build Auth (JWT + Guest upgrade), build `OpenAiCompatibleGateway` with `IDataProtectionProvider` encryption and SSRF guard, stand up `docker/mock-ai`, and scaffold React SPA with Guest auto-bootstrap and AI Settings.
- **M3 (4-Skill Practice)**: Implement Listening (AI script + questions + TTS audio + HTTP Range streaming), Speaking (monologue recording/upload + STT + rubric, plus 4/5/6-turn interactive Q&A dialogue), Reading (`Comprehension`, `Vocabulary`, `SentenceStructure` with per-question & overall feedback), and Writing (prompt generation, word count, 4-subscale rubric + inline corrections).
- **M4 (Timed Exams, Syllabi & History)**: Implement deterministic Suggested Duration calculation, multi-topic & simultaneous 4-skill exam runner with 15s autosave and `00:00` lock/auto-submit (`expiresAtUtc + 15s` grace), `.json`/`.md`/`.csv` syllabus parser + Fisher-Yates question & MCQ option shuffling + visible Sample Templates panel, and unified Attempt History drill-down.
- **M5 (Docker Hardening & Full Verification)**: Harden `docker-compose.yml`, multi-stage non-root Dockerfiles, Nginx proxy, and `.dockerignore`; execute xUnit integration tests, Vitest component tests, and Playwright E2E Tiers 1–5 against the live Dockerized stack + `mock-ai`.

---

## 5. Testing Strategy

### 5.1 Backend Unit & Integration Tests (`xUnit` + `FluentAssertions` + `WebApplicationFactory`)

- **Location**: `tests/backend/EnglishAi.IntegrationTests/`
- **Unit Coverage**:
  - `SuggestedDurationCalculator` across A1–C1 and 1–4 skill combinations (including 5–240 min bounds).
  - `SyllabusParser` for valid/malformed `.json`, `.md`, `.csv` payloads in `question_bank`, `outline_only`, and `hybrid` modes.
  - `FisherYatesShuffler` permutation invariants (no lost/duplicated question IDs; `shuffledOptions[newCorrectIndex] == originalOptions[originalCorrectIndex]`).
  - `SsrfUrlValidator` blocking loopback/RFC1918/link-local IPs when `AI_ALLOW_PRIVATE_URLS=false` and allowing them when `true` or allowlisted.
- **Integration Coverage** (real `postgres:16-alpine` + real HTTP `mock-ai`):
  - Register, Login, Guest bootstrap, Guest-to-Registered upgrade preserving history.
  - `IDataProtectionProvider` API key encryption & masked API responses (`sk-***last4`).
  - AI Connection Test (`chatOk`, `sttOk`, `ttsOk`) & failure handling (`502 ProblemDetails`).
  - All 4 skills end-to-end (TTS WAV bytes + Range stream, Speaking WAV/MP3 magic-byte validation + STT + 4/5/6-turn dialogue, Reading 3 sub-modes + per-question feedback, Writing rubric).
  - Timed 4-skill exam lifecycle: draft autosave, manual submit, `00:00` timeout submit within 15s grace (`TimedOut`, unanswered = `0`), late submit rejection past grace (`409`), and background expiry sweep.

### 5.2 Frontend Unit & Component Tests (`Vitest` + `@testing-library/react` + `MSW`)

- **Location**: `src/frontend/src/tests/`
- **Coverage**:
  - `useExamTimer`: countdown tick, `<5m` yellow / `<1m` red warning states, `00:00` input lock and automatic timeout submission callback.
  - `useAudioRecorder`: codec negotiation (`audio/webm;codecs=opus` -> `audio/webm` -> `audio/mp4` -> default), `MediaStream` track cleanup on unmount, and automatic fallback to file upload when mic permission is denied.
  - Syllabus Builder UI: Sample Template viewer/loader/downloader, shuffle toggles, and validation error rendering.
  - Reading Feedback & AI Settings forms: per-question feedback cards, URL validation, and `ProblemDetails` alert rendering.

### 5.3 End-to-End Tests (`Playwright` against Live Docker Compose + `mock-ai`)

- **Location**: `tests/e2e/`
- **Tiers 1–4 (Core Functional Flows)**:
  - Guest bootstrap & account registration/upgrade.
  - AI Settings configuration pointing to `http://mock-ai:8081/v1` and passing Test Connection.
  - Full 4-skill practice flows across A1–C1 (Listening playback & transcript, Speaking audio upload + 4-turn Q&A dialogue -> final review, Reading Comprehension/Vocab/Structure + per-question feedback, Writing prompt + essay rubric).
  - Multi-topic 4-skill timed exam creation (suggested duration verification), live countdown, 15s autosave, timeout auto-submit, and Attempt History drill-down.
  - Syllabus Builder: viewing/using/downloading a Sample Template, importing `.json`/`.md`/`.csv`, verifying shuffled exam generation.
- **Tier 5 (Adversarial Hardening)**:
  - Unauthenticated/expired JWT rejection (`401`), SSRF private-IP URL rejection (`422`), spoofed/empty/oversized audio rejection (`400`/`413`), late exam submit past 15s grace (`409`), and malformed syllabus import error recovery (`400`).

---

## 6. Risk Register & Mitigations

| ID | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| **R-01** | Missing local `.NET 8 SDK`, `Node 20`, `Docker`, `Git` (`IsAdmin: False`) blocks M2 builds | High | Critical | Complete M1 documentation first; provision host toolchain (or enable WSL2/Docker Desktop with Admin) before M2 exit gate. |
| **R-02** | `StartUp 1`–`8` (>2 GB MP3/Video/PDF assets) bloats Docker build context & slows builds | High | High | Add `StartUp */` to `.dockerignore`; never copy or parse StartUp folders at runtime; seed structured 80-unit catalog in PostgreSQL. |
| **R-03** | Incomplete local StartUp files (`StartUp 3/6` lack PDFs; `StartUp 5` lacks `u03`; `2/3/7` lack final units) | High | Medium | Model all 80 units + Cambridge KET questions directly in EF Core seeders; dynamically synthesize listening audio via AI TTS / `mock-ai`. |
| **R-04** | External AI API unavailable, slow, or rate-limited during automated tests & offline demos | High | High | Build standalone HTTP `docker/mock-ai` implementing OpenAI-compatible JSON + RIFF WAV bytes so `HttpClient` integration runs deterministically offline. |
| **R-05** | SSRF vulnerability via user-supplied `BaseUrl` in AI Config | Medium | Critical | Enforce `http`/`https`, resolve DNS, block loopback/RFC1918/link-local IPs by default (`AI_ALLOW_PRIVATE_URLS=false`), allow Docker/local hosts only via explicit config toggle. |
| **R-06** | Browser `MediaRecorder` codec incompatibilities (Chrome `webm/opus` vs Safari `mp4`) or mic denial | Medium | Medium | Negotiate `isTypeSupported` in priority order and always provide drag-and-drop/file upload fallback (`.webm`, `.mp3`, `.wav`, `.m4a`, `.ogg`). |
| **R-07** | Client clock drift or browser tab throttling breaks timed 4-skill exam expiration | Medium | High | Persist authoritative `started_at_utc` & `expires_at_utc` on backend; autosave every 15s + on edit; enforce 15s grace window + background expiry sweep. |
| **R-08** | Malformed or non-JSON LLM responses crash grading or question generation | Medium | High | Enforce `response_format: { "type": "json_object" }`, validate against strict `System.Text.Json` DTOs with 1 automatic repair retry, and return clean RFC 7807 `502` on upstream failure. |

---

## 7. Per-Milestone Verification Gates

| Gate | Required Evidence & Acceptance Criteria |
|---|---|
| **Gate M1** | All 6 files (`docs/PLAN.md`, `docs/LEARN.md`, `docs/SYSTEM_DESIGN.md`, `docs/openapi.yaml`, `docs/BRD_CHECKLIST.md`, `README.md`) exist, contain zero placeholders, pass OpenAPI 3.0.3 structural/YAML checks, and achieve 100% 1:1 traceability for `BRD-01`..`BRD-16`, `REQ-01`..`REQ-14`, `StartUp 1`–`8`, and Cambridge KET. |
| **Gate M2** | `dotnet build` succeeds; EF Core migrations apply cleanly to PostgreSQL 16; `/health/ready` returns `200`; Auth + Guest continuity + AI Config encryption + `POST /api/ai-config/test` against `mock-ai` pass xUnit integration tests; `npm run build` succeeds for React SPA. |
| **Gate M3** | All 4 skill practice modules (Listening + AI TTS, Speaking mic/upload + 4/5/6-turn Q&A dialogue, Reading Comprehension/Vocab/Structure + per-question & final review, Writing prompt + rubric) pass backend integration and frontend unit tests across `A1`–`C1`. |
| **Gate M4** | Timed 4-skill exam (suggested duration, multi-topic, 15s autosave, `00:00` auto-submit, 15s grace), Syllabus parser + Fisher-Yates shuffler + visible Sample Templates UI, and Attempt History drill-down pass backend and frontend tests. |
| **Gate M5** | `docker compose --profile mock up -d --build` starts `db`, `backend`, `frontend`, and `mock-ai` healthy; 100% of xUnit, Vitest, and Playwright E2E (Tiers 1–5) pass; final independent BRD Acceptance audit reports `CLEAN`. |
