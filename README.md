# AI English Learning Web Platform (CEFR A1–C1)

Production-ready AI-powered English learning platform supporting **A1 to C1** learners across all four skills (**Listening**, **Speaking**, **Reading**, **Writing**), multi-topic timed 4-skill exams, interactive multi-turn Speaking Q&A dialogues, and syllabus-based exam generation with question shuffling — connected to any **OpenAI-compatible AI endpoint via URL** (plus a deterministic `mock-ai` service for offline development and automated E2E testing).

---

## 1. Tech Stack

- **Frontend:** React 18, TypeScript (strict), Vite, React Router v6, TanStack Query v5, Web Audio / `MediaRecorder` (+ file upload fallback)
- **Backend:** C# / ASP.NET Core 8 (`net8.0`, Clean Architecture), EF Core 8, FluentValidation, RFC 7807 `ProblemDetails`, `IDataProtectionProvider`
- **Database:** PostgreSQL 16 (`uuid` PKs, UTC `timestamptz`, `jsonb`, snake_case conventions)
- **AI Integration:** Pluggable AI-via-URL (`OpenAiCompatible`, `CustomEndpoint`, `Mock`) supporting `/v1/chat/completions`, `/v1/audio/transcriptions`, `/v1/audio/speech`
- **Deployment:** Docker & Docker Compose, Nginx 1.27 reverse proxy, non-root multi-stage images

---

## 2. Repository Layout

```text
c:\Users\Duchm\Documents\WEB\
├── BRD.txt                              # Business Requirements Document
├── StartUp 1/ .. StartUp 8/             # Curriculum reference assets (excluded from Docker context via .dockerignore)
├── README.md                            # Project overview & quickstart
├── .dockerignore                        # Excludes StartUp */ (>2 GB) & build artifacts
├── .gitignore
├── .env.example
├── docker-compose.yml
├── docs/
│   ├── PLAN.md                          # /plan pre-implementation roadmap, WBS, risks, test strategy
│   ├── LEARN.md                         # /learn common engineering, security, Docker & business rules
│   ├── SYSTEM_DESIGN.md                 # C4/Docker topology, PostgreSQL 16 ERD/DDL, 33 APIs, AI schemas, StartUp/KET alignment
│   ├── openapi.yaml                     # OpenAPI 3.0.3 specification (all 33 endpoints)
│   └── BRD_CHECKLIST.md                 # 1:1 BRD.txt & StartUp/KET traceability checklist
├── docker/
│   ├── nginx/default.conf               # Reverse proxy (/api/, /swagger/, /health/) + SPA fallback
│   └── mock-ai/                         # Standalone deterministic HTTP Mock AI server
├── src/
│   ├── backend/
│   │   ├── EnglishAi.sln
│   │   ├── Dockerfile
│   │   ├── EnglishAi.Domain/
│   │   ├── EnglishAi.Application/
│   │   ├── EnglishAi.Infrastructure/
│   │   └── EnglishAi.Api/
│   └── frontend/
│       ├── Dockerfile
│       ├── package.json
│       ├── vitest.config.ts
│       ├── playwright.config.ts
│       └── src/
└── tests/
    ├── backend/EnglishAi.IntegrationTests/
    └── e2e/
```

---

## 3. Prerequisites (Windows / Linux Host for M2–M5 Builds)

- **.NET 8 SDK** (`8.0.x` LTS) — `winget install Microsoft.DotNet.SDK.8`
- **Node.js 20 LTS & npm** — `winget install OpenJS.NodeJS.LTS`
- **Git** (`2.40+`) — `winget install Git.Git`
- **Docker Desktop** (with WSL2 / Virtual Machine Platform or Hyper-V enabled on Windows) — `winget install Docker.DockerDesktop`
  - *Windows prerequisite*: Ensure **Virtual Machine Platform** and **WSL2** are enabled and up-to-date (in elevated PowerShell: `Enable-WindowsOptionalFeature -Online -FeatureName VirtualMachinePlatform -All -NoRestart`, `wsl --install --no-distribution`, and `wsl --update`, followed by a reboot if prompted) so Docker Desktop's `linux/wsl` engine can start.

---

## 4. Quickstart (Planned M2–M5 Stack)

### Docker Compose (Recommended Production/Demo Mode)

```powershell
# 1. Copy environment template and set strong POSTGRES_PASSWORD & Jwt__SigningKey (>= 32 chars)
Copy-Item .env.example .env

# 2. Launch PostgreSQL 16, ASP.NET Core 8 API, React+Nginx Frontend, and Mock AI (--profile mock)
docker compose --profile mock up -d --build

# 3. Verify container health & open the application
docker compose --profile mock ps
# Web UI:    http://localhost:3000
# Swagger:   http://localhost:3000/swagger/   (/swagger redirects cleanly to /swagger/)
# Liveness:  http://localhost:3000/health/live
# Readiness: http://localhost:3000/health/ready
```

> **SSRF & Environment Notes:** By default (`.env.example` & `docker-compose.yml`), `AI_ALLOW_PRIVATE_URLS=false` blocks loopback/RFC1918/metadata URLs while `AI_ALLOWED_INTERNAL_HOSTS=mock-ai,host.docker.internal` permits the Compose `mock-ai` service (`http://mock-ai:8081/v1`) and local host AI servers (`http://host.docker.internal:<port>/v1`). Omit `--profile mock` in production if connecting exclusively to an external AI provider URL.

To connect a real OpenAI-compatible AI provider (OpenAI, OpenRouter, Ollama, LM Studio, or Azure OpenAI), open **AI Settings (`/settings/ai`)** in the web UI, enter your Base URL, optional API key, and model names, and click **Test Connection**.

### Local Development & Test Commands (M2–M5)

```powershell
# Backend build & integration tests
dotnet build src/backend/EnglishAi.sln
dotnet test tests/backend/EnglishAi.IntegrationTests/EnglishAi.IntegrationTests.csproj

# Frontend build & unit tests
cd src/frontend
npm ci
npm run build
npm test

# End-to-End Playwright verification (from tests/e2e)
cd tests/e2e
npx playwright test
```

---

## 5. Documentation Index

- **[`docs/PLAN.md`](docs/PLAN.md)** — Pre-implementation plan (`/plan`): M1–M5 WBS, critical path, toolchain prerequisites, risk register, testing strategy, and verification gates.
- **[`docs/LEARN.md`](docs/LEARN.md)** — Common project rules (`/learn`): binding React/TS, C#/ASP.NET Core 8, PostgreSQL 16, Docker/Nginx, security, and AI/exam/syllabus rules.
- **[`docs/SYSTEM_DESIGN.md`](docs/SYSTEM_DESIGN.md)** — Full System Design: C4 & Docker architecture, 12-table PostgreSQL ERD & DDL, 33 REST endpoints, 6 AI JSON schemas, UI/UX flows, 80-unit StartUp 1–8 catalog, Cambridge A2 Key (KET) benchmarks, and sample syllabus templates.
- **[`docs/openapi.yaml`](docs/openapi.yaml)** — OpenAPI `3.0.3` machine-readable API contract.
- **[`docs/BRD_CHECKLIST.md`](docs/BRD_CHECKLIST.md)** — Independent 1:1 traceability checklist verifying `BRD.txt` (`BRD-01`..`BRD-16`), `REQ-01`..`REQ-14`, `StartUp 1`–`8`, and Cambridge KET coverage.
- **[`docs/API_KEY_GUIDE.md`](docs/API_KEY_GUIDE.md)** — Hướng dẫn cách lấy API Key (OpenAI, Gemini, Groq, OpenRouter, Anthropic, Ollama) và cấu hình vào `/settings/ai`.
