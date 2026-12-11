# Project Common Rules (`/learn`) — Engineering, Infrastructure & Business Governance

**Document Status:** Binding Project Rulebook  
**Scope:** All code, schemas, containers, tests, and documentation in `c:\Users\Duchm\Documents\WEB`.

---

## 1. Frontend Rules (React 18 + TypeScript + Vite)

### 1.1 Feature-Based Folder Architecture

1. Organize `src/frontend/src/` cleanly into:
   - `api/`: Typed `fetch` HTTP client, JWT/Guest token interceptor, and RFC 7807 `ProblemDetails` parser.
   - `components/`: Shared accessible UI primitives (`TimerBanner`, `AudioRecorder`, `AudioPlayer`, `CefrBadge`, `FeedbackCard`, `ErrorBoundary`, `Layout`).
   - `features/`: Self-contained vertical modules (`auth`, `ai-settings`, `curriculum`, `listening`, `speaking`, `reading`, `writing`, `exams`, `syllabus`, `history`).
   - `hooks/`: Reusable cross-cutting hooks (`useExamTimer`, `useAudioRecorder`, `useAutosave`).
   - `types/`: Shared TypeScript domain contracts matching `docs/openapi.yaml`.
   - `tests/`: Vitest + React Testing Library + MSW suites.
2. **Import Boundary Rule**: A feature module MUST NOT import internal private files of another feature module. Cross-feature navigation or shared state flows strictly through `api/`, `components/`, `hooks/`, `types/`, or React Router state.

### 1.2 Strict TypeScript Compiler Flags

1. `tsconfig.json` MUST enable:
   - `"strict": true`
   - `"noUncheckedIndexedAccess": true`
   - `"exactOptionalPropertyTypes": true`
   - `"noImplicitReturns": true`
   - `"noFallthroughCasesInSwitch": true`
2. **Zero `any` in Production Code**: Use `unknown` with explicit runtime type guards (or Zod schemas) when parsing untrusted JSON, syllabus uploads, or `localStorage` data.

### 1.3 State Management, Routing & Auth Bootstrap

1. **Server State**: All API reads and mutations MUST use **TanStack Query v5** with centralized query key factories (e.g., `queryKeys.topics.list(cefr)`, `queryKeys.exams.detail(examId)`, `queryKeys.history.list(filters)`).
2. **Routing**: Use **React Router v6** (`BrowserRouter`). Filterable catalog/history parameters (e.g., `?cefr=A2&startupLevel=2`) MUST be synced to URL search params.
3. **Auth & Guest Bootstrap**: Store the active JWT in memory + `localStorage` (`englishai_token`). On initial app load without a token, automatically invoke `POST /api/auth/guest` so learners can practice immediately, while offering a visible **"Save Progress / Upgrade Account"** CTA (`POST /api/auth/upgrade-guest`). Any HTTP `401` clears stale tokens and prompts clean re-bootstrap/login.

### 1.4 MediaRecorder Codec Negotiation & Upload Fallback

1. Probe `MediaRecorder.isTypeSupported(...)` in strict priority order:
   1. `audio/webm;codecs=opus`
   2. `audio/webm`
   3. `audio/mp4`
   4. Unspecified default constructor `new MediaRecorder(stream)`
2. **Stream Resource Cleanup**: Always invoke `stream.getTracks().forEach(track => track.stop())` on stop, error, and React effect unmount so browser microphone indicators release immediately.
3. **Resilient Upload Fallback**: Whenever `navigator.mediaDevices?.getUserMedia` is missing, HTTP is non-secure without localhost exemptions, or microphone permission is denied, the UI MUST NOT crash — it MUST immediately keep/show the file upload control accepting `.webm`, `.mp3`, `.wav`, `.m4a`, `.ogg` (max `25 MB`).

### 1.5 Accessibility (WCAG 2.1 AA) & Error Boundaries

1. Every form input, button, audio control, and option card MUST expose a clear accessible name (`aria-label` or `<label htmlFor>`), visible keyboard focus ring, and semantic HTML landmarks.
2. Exam countdown warnings (`< 5 minutes`, `< 1 minute`, `00:00` lock) and API errors MUST use `aria-live="polite"` / `role="alert"`.
3. Top-level and route-level React `ErrorBoundary` components MUST wrap all feature views and provide a safe recovery action.

---

## 2. Backend Rules (C# / ASP.NET Core 8)

### 2.1 Clean Architecture Layer Boundaries

| Project | Allowed Project References | Responsibilities |
|---|---|---|
| `EnglishAi.Domain` | *(None — zero external NuGet dependencies)* | Entities, value objects, domain enums (`CefrLevel`, `Skill`, `ExamMode`, `ExamStatus`, `QuestionType`, `ProviderMode`), domain exceptions |
| `EnglishAi.Application` | `EnglishAi.Domain` | Service interfaces (`IAiGateway`, `IMediaStorage`, `IExamTimerService`, `ISyllabusEngine`, `ISsrfUrlValidator`), DTOs, FluentValidation validators, use-case services |
| `EnglishAi.Infrastructure` | `EnglishAi.Application`, `EnglishAi.Domain` | EF Core 8 (`AppDbContext`), Npgsql, migrations & seeders, `HttpClient`-based `OpenAiCompatibleGateway`, `IDataProtectionProvider` secret protector, filesystem `MediaStorage`, `ExpiredExamSweepHostedService` |
| `EnglishAi.Api` | `EnglishAi.Application`, `EnglishAi.Infrastructure` | Thin REST Controllers, DI composition root, JWT authentication, Swagger/OpenAPI, RFC 7807 exception middleware, HealthChecks |

Controllers MUST NOT reference `AppDbContext` directly; all persistence and AI calls go through `Application` services/abstractions.

### 2.2 FluentValidation & RFC 7807 `ProblemDetails`

1. Every JSON request DTO MUST have a registered **FluentValidation** validator. Multipart upload endpoints MUST additionally enforce DataAnnotations and stream-level validation.
2. Every `4xx`/`5xx` error MUST serialize as `application/problem+json` conforming to **RFC 7807** (`type`, `title`, `status`, `detail`, `traceId`, and `errors` dictionary on `400` validation failures). Stack traces and internal connection strings MUST NEVER be exposed in `Production`.

### 2.3 Async & `CancellationToken` Discipline

1. Every async controller endpoint and `Application`/`Infrastructure` method MUST accept `CancellationToken cancellationToken` and forward it to EF Core (`ToListAsync`, `FirstOrDefaultAsync`, `SaveChangesAsync`), file I/O, and `HttpClient.SendAsync`.
2. Blocking calls (`.Result`, `.Wait()`, `.GetAwaiter().GetResult()`) are strictly prohibited.

### 2.4 API Key Encryption (`IDataProtectionProvider`) & SSRF URL Guard

1. **API Key Encryption**: User-supplied AI API keys MUST be encrypted before saving to `ai_provider_configs.api_key_encrypted` via `IDataProtectionProvider.CreateProtector("EnglishAi.AiApiKeys.v1")` backed by persisted keys in `/app/dataprotection-keys`. API responses MUST return `maskedApiKey` only (e.g., `sk-***1234`) and NEVER return plaintext keys.
2. **SSRF URL Guard**: Before storing or calling any user-configured `BaseUrl`:
   - Require `Uri.TryCreate(url, UriKind.Absolute, out var uri)` with scheme `http` or `https` (prefer `https` in production).
   - Resolve DNS host IP addresses and reject loopback (`127.0.0.0/8`, `::1`), RFC1918 private networks (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local (`169.254.0.0/16`, `fe80::/10`), multicast, and unspecified (`0.0.0.0`, `::`) addresses **unless** `AI_ALLOW_PRIVATE_URLS=true` (used in Docker Compose / local testing for `http://mock-ai:8081/v1` or local Ollama) or the hostname is explicitly listed in `AI_ALLOWED_INTERNAL_HOSTS`.
   - Disable automatic HTTP redirects (`AllowAutoRedirect = false`) on the AI `HttpClient` to prevent redirect-based SSRF bypasses.

### 2.5 Audio Upload Security (25 MB Limit & Magic-Byte Sniffing)

1. Multipart audio endpoints (`/api/practice/speaking/evaluate`, `/api/practice/speaking/dialogue/{dialogueId}/turn`, `/api/exams/{examId}/speaking-upload`) MUST enforce a hard `25 MB` ceiling (`[RequestSizeLimit(26_214_400)]` and multipart body length limit).
2. Uploaded files MUST be non-empty (`size_bytes > 0`) and validated via **magic-byte header inspection** (not solely by filename extension or `Content-Type` header):
   - WAV: `52 49 46 46` (`RIFF`) + `WAVE` at offset 8
   - MP3: `49 44 33` (`ID3`) or MPEG frame sync `0xFF` followed by `0xE0` mask (`(b1 & 0xE0) == 0xE0`)
   - WebM / Matroska: `1A 45 DF A3` (EBML)
   - Ogg: `4F 67 67 53` (`OggS`)
   - MP4 / M4A: `ftyp` at offset 4 (`66 74 79 70`)
3. Reject invalid/empty/spoofed files with HTTP `400 ProblemDetails` (or `413` if exceeding `25 MB`).

---

## 3. Database Rules (PostgreSQL 16 + EF Core 8)

### 3.1 Snake-Case Naming & Constraint Conventions

1. Configure `EFCore.NamingConventions` (`.UseSnakeCaseNamingConvention()`) so all tables and columns use `snake_case` pluralized table names (`users`, `ai_provider_configs`, `curriculum_topics`, `exams`, etc.).
2. Name constraints explicitly: `pk_<table>`, `fk_<table>_<target>`, `ix_<table>_<cols>`, and `chk_<rule>`.

### 3.2 UUID Primary Keys, UTC `timestamptz` & `jsonb`

1. All primary keys MUST be PostgreSQL `uuid` (`gen_random_uuid()` / `Guid.NewGuid()`).
2. All date/time columns MUST use `timestamp with time zone` (`timestamptz`), be named `*_at_utc`, and receive `DateTimeOffset.UtcNow` / `DateTime.UtcNow`. Never store local server timestamps.
3. Semi-structured payloads (topic `grammar_focus`/`vocabulary_focus`, `options_json`, `snapshot_json`, `blueprint_json`, `rubric_feedback_json`, `overall_feedback_json`) MUST use PostgreSQL `jsonb`.

### 3.3 Migrations & Zero Runtime Reliance on `StartUp` Folders

1. All schema evolution MUST use EF Core Migrations (`dotnet ef migrations add ...`). `Database.EnsureCreated()` is forbidden in production.
2. Application startup runs `await db.Database.MigrateAsync(ct)` followed by idempotent seeders for the 80 StartUp units, baseline Cambridge KET questions, and 6 Sample Syllabus Templates.
3. **Zero Runtime Reliance on `StartUp */`**: Backend and Docker containers MUST NEVER read PDFs, MP3s, or videos from `StartUp 1`–`8` on disk at runtime (since `StartUp 3/6` lack PDFs and `StartUp 5` lacks `u03`).

---

## 4. Infrastructure & Deployment Rules (Docker & Nginx)

### 4.1 Multi-Stage Builds & Non-Root Containers

1. `src/backend/Dockerfile`: Build stage `mcr.microsoft.com/dotnet/sdk:8.0` -> publish -> runtime stage `mcr.microsoft.com/dotnet/aspnet:8.0-alpine` (with `curl`/`wget` for healthchecks). Create non-root `appuser` (`UID 10001`), set writable ownership on `/app/data/audio` and `/app/dataprotection-keys`, run `USER appuser`, expose `8080`.
2. `src/frontend/Dockerfile`: Build stage `node:20-alpine` (`npm ci && npm run build`) -> runtime stage `nginx:1.27-alpine` copying `dist/` and `docker/nginx/default.conf`, expose `80`.

### 4.2 Mandatory `.dockerignore` Rules

Root `.dockerignore` MUST exclude:
- `StartUp */` (prevents >2.0 GB binary media from entering Docker build context)
- `**/.git`, `**/node_modules`, `**/bin`, `**/obj`, `**/dist`, `tests/`, `.env`

### 4.3 Nginx Reverse Proxy Configuration (`docker/nginx/default.conf`)

1. Proxy `/api/` -> `http://backend:8080/api/` with `client_max_body_size 30m;` and `proxy_read_timeout 120s;` (covers large audio uploads and AI inference/TTS latency).
2. Proxy `/swagger/` -> `http://backend:8080/swagger/`.
3. Proxy `/health/` -> `http://backend:8080/health/`.
4. Serve React SPA routes via `try_files $uri $uri/ /index.html;`.

### 4.4 Healthchecks & Persistent Volumes

| Service | Volume(s) | Healthcheck | Dependency |
|---|---|---|---|
| `db` (`postgres:16-alpine`) | `pgdata:/var/lib/postgresql/data` | `pg_isready -U ${POSTGRES_USER} -d ${POSTGRES_DB}` | — |
| `backend` (ASP.NET Core 8) | `media_data:/app/data/audio`, `dataprotection_keys:/app/dataprotection-keys` | `GET http://localhost:8080/health/ready` | `db` (`service_healthy`) |
| `frontend` (Nginx + React) | — | `wget -q --spider http://localhost/` | `backend` (`service_healthy`) |
| `mock-ai` (Node HTTP server) | — | `GET http://localhost:8081/health` | — (compose profile `mock` or enabled in test/demo) |

---

## 5. Business & AI-via-URL Rules

### 5.1 OpenAI-Compatible AI-via-URL Protocol

1. Supported `ProviderMode` values:
   - `OpenAiCompatible`: Uses `{BaseUrl}/v1/chat/completions`, `{BaseUrl}/v1/audio/transcriptions`, `{BaseUrl}/v1/audio/speech` (normalizing trailing slashes and avoiding duplicate `/v1` if already present in `BaseUrl`).
   - `CustomEndpoint`: Uses user-defined `ChatPath`, `SttPath`, `TtsPath` appended to `BaseUrl`.
   - `Mock`: Routes directly to deterministic mock behavior (or configured `http://mock-ai:8081/v1`).
2. All LLM calls request `response_format: { "type": "json_object" }`, parse via strict `System.Text.Json`, perform at most **1 automatic repair retry** on invalid JSON, and return RFC 7807 `502` if upstream AI remains invalid or unreachable.
3. `POST /api/ai-config/test` probes Chat, STT (with a minimal valid 1-second silent RIFF WAV clip), and TTS, returning `{ success, chatOk, sttOk, ttsOk, latencyMs, message }`.

### 5.2 Deterministic Mock AI Service Contract (`docker/mock-ai/`)

1. Runs as an independent HTTP server on port `8081` so `OpenAiCompatibleGateway` executes real `HttpClient` JSON/multipart/binary round-trips during automated tests and offline demos.
2. `POST /v1/chat/completions`: Inspects system/user prompt markers (`listening`, `speaking_monologue`, `speaking_dialogue_turn`, `speaking_dialogue_final`, `reading`, `writing_prompt`, `writing_eval`, `syllabus_outline`) and `cefrLevel` (`A1`..`C1`) to return schema-valid JSON matching `SYSTEM_DESIGN.md §4.2`.
3. `POST /v1/audio/speech`: Returns `200 audio/wav` containing a valid 44-byte RIFF PCM WAV header + non-silent synthesized sine-wave PCM frames.
4. `POST /v1/audio/transcriptions`: Validates non-empty multipart audio upload and returns deterministic English speech transcripts; supports adversarial header `X-Mock-Fail: true` -> `503` for fault-tolerance tests.

### 5.3 User Accounts, Guest Continuity & Curriculum Access

1. Users may register (`POST /api/auth/register`), log in (`POST /api/auth/login`), or immediately start as a Guest (`POST /api/auth/guest`).
2. Upgrading a Guest account (`POST /api/auth/upgrade-guest`) flips `is_guest = false` on the **same `user_id`**, preserving 100% of prior practice sessions, exams, audio assets, and AI configs.
3. Every `/api/curriculum/topics` query supports filtering by `cefr` (`A1`..`C1`), `startupLevel` (`1`..`8`), and optional keyword `search`.

### 5.4 Listening Practice & AI TTS Audio Rules

1. `POST /api/practice/listening/generate` generates a CEFR-calibrated transcript and questions (Cambridge Listening styles: MCQ, GapFill, Matching).
2. When `generateAudio = true`, the backend invokes TTS (`POST {BaseUrl}{TtsPath}`), saves the resulting WAV/MP3 bytes to `media_data` (`kind = 'TtsListening'`), and returns `audioAssetId` + `/api/media/audio/{assetId}`.
3. **Replay Policy**: Practice mode allows unlimited replays (`maxPlays = null` or `0`); Timed Exam mode enforces Cambridge KET's **2-play limit (`maxPlays = 2`)** in the UI player.
4. On submission, the full transcript and per-question explanations are revealed.

### 5.5 Speaking Monologue & Multi-Turn Q&A Dialogue Rules

1. **Monologue Evaluation (`POST /api/practice/speaking/evaluate`)**: Accepts browser `MediaRecorder` blob or uploaded audio file (<=25 MB, magic-byte validated), transcribes via STT, and evaluates via AI across `0–5` subscales (`Grammar & Vocabulary`, `Pronunciation`, `Discourse Coherence`, `Task Completion`, `Overall Band`), returning estimated CEFR, narrative feedback, and concrete `improvementNotes[]`.
2. **Multi-Turn Q&A Dialogue (`/api/practice/speaking/dialogue/{start,turn,finish}`)**:
   - Default turn budgets by CEFR: **`A1`–`A2` = 4 turns**, **`B1`–`B2` = 5 turns**, **`C1` = 6 turns** (adjustable `3–6` on start).
   - `start` creates `speaking_dialogues` + Turn 1 examiner question (+ optional TTS audio).
   - `turn` receives the learner's recorded audio reply, validates magic bytes, runs STT, saves `user_transcript`, and generates Turn `k+1` contextual follow-up question — or, upon completing `maxTurns`, triggers the **End-of-Dialogue Comprehensive Evaluation** (`Interactive Communication`, `Grammar & Vocabulary`, `Pronunciation`, `Coherence`, `Global Achievement`, per-turn tips, and improvement checklist).
   - `finish` allows early completion after `>= 1` answered turn and produces the same end-of-dialogue evaluation.

### 5.6 Reading & Writing Rules

1. **Reading (`POST /api/practice/reading/generate` & `submit`)**: Must explicitly support three distinct `subMode` values:
   - `Comprehension` (short/long texts, MCQ, matching)
   - `Vocabulary` (MC cloze, contextual collocations, word formation)
   - `SentenceStructure` (open cloze, grammar structure gaps, key-word transformation)
   Submission MUST return **both** `overallFeedback` (end-of-test evaluation) AND `perQuestionFeedback[]` (`questionId`, `userAnswer`, `correctAnswer`, `isCorrect`, `feedback`).
2. **Writing (`POST /api/practice/writing/prompt` & `submit`)**: Generates CEFR-calibrated task types (`GuidedEmail`, `Story`, `Email`, `Article`, `Essay`, `Report`, `Proposal`) with `minWords` and `maxWords`. Evaluation grades 4 subscales (`0–5` each: `Content`, `Communicative Achievement`, `Organisation`, `Language`, `total / 20`) plus inline `corrections[]` (`original`, `suggestion`, `reason`) and `improvementTips[]`.

### 5.7 Exam Timing, Suggested Duration, 15s Autosave & 15s Grace Timeout

1. **Suggested Duration Formula** (`POST /api/exams/suggested-duration`):
   - `Reading` per question: `A1=1.0, A2=1.25, B1=1.5, B2=1.75, C1=2.0` min
   - `Listening` per question (2-play policy): `A1=1.2, A2=1.5, B1=1.75, B2=2.0, C1=2.25` min
   - `Writing` per task: `A1=10, A2=15, B1=22, B2=35, C1=45` min
   - `Speaking` per item: `A1=6, A2=8, B1=10, B2=12, C1=15` min
   - `suggestedMinutes = clamp(ceil(sum), 5, 240)`. Custom `configuredDurationMinutes` MUST be an integer `5..240`.
2. **Multi-Topic & 4-Skill Support**: Exams accept `topicIds[]` (1 or multiple `curriculum_topics` across A1–C1) and `skills[]` (1 up to all 4: `Listening`, `Reading`, `Writing`, `Speaking`) in a single unified `exams` session.
3. **Server-Authoritative Timer & Timeout Handling**:
   - `POST /api/exams/{examId}/start` records `started_at_utc = UtcNow` and `expires_at_utc = UtcNow + configuredDuration`.
   - Frontend autosaves answers via `PATCH /api/exams/{examId}/draft` every **15 seconds** and debounced (`1s`) on answer change.
   - At `00:00`, the UI immediately locks all inputs and sends `POST /api/exams/{examId}/submit` with `submissionReason = "Timeout"`.
   - Backend accepts submissions up to **`expires_at_utc + 15s` grace window**. Any submission with `UtcNow > expires_at_utc` (or `submissionReason == Timeout`) is finalized as `status = "TimedOut"`, scoring all unanswered items as `0`. Submissions arriving after `expires_at_utc + 15s` once finalized return `409 Conflict` with the finalized result reference; `ExpiredExamSweepHostedService` auto-finalizes abandoned expired exams using their latest autosaved `exam_answers`.

### 5.8 Syllabus Formats (`.json`/`.md`/`.csv`), Fisher-Yates Shuffling & Sample Templates

1. Supported syllabus formats: `Json` (`.json`), `Markdown` (`.md`), and `Csv` (`.csv`) up to `2 MB` UTF-8.
2. Supported operating modes: `question_bank`, `outline_only` (AI synthesizes questions per unit/objective), and `hybrid`.
3. **Shuffling**: Question order and MCQ option order MUST use unbiased **Durstenfeld/Fisher-Yates** shuffling. When MCQ options are shuffled, `correctOptionIndex` MUST be remapped so `shuffledOptions[newIndex] == originalOptions[oldIndex]`. In 4-skill combined exams, section order (`Listening -> Reading -> Writing -> Speaking`) is preserved while shuffling items within each skill section (keeping shared-audio listening groups contiguous).
4. **Visible Sample Templates**: The `/syllabus` UI MUST visibly display built-in Sample Templates (e.g., *Cambridge A2 Key (KET) Sample Mock* and *StartUp Multi-Level Review* across JSON/MD/CSV) with one-click **View**, **Use in Editor**, and **Download** actions.

---

## 6. Curriculum & Assessment Alignment Rules (StartUp 1–8 & Cambridge KET)

1. Canonical `CefrLevel` enum in code and database is `A1 | A2 | B1 | B2 | C1`. StartUp bridge levels are stored with canonical `cefr_level` plus `startup_level` (`1`–`8`) and `gse_range` metadata (`StartUp 3` -> `A2` [bridge `A2+`]; `StartUp 5` -> `B1` [bridge `B1+`]; `StartUp 7` -> `B2` [bridge `B2+`]).
2. Composite 4-skill exam scoring normalizes each skill section to `0–100` (using Cambridge 0–5 rubrics for Writing/Speaking and item accuracy for Reading/Listening) and computes the weighted composite (`25%` per skill when all 4 are active; equal proportional weighting when a subset is chosen; or official KET `50% R&W / 25% L / 25% S` when configured as KET preset).
