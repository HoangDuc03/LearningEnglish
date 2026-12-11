# System Design Document — AI English Learning Web Platform (CEFR A1–C1)

**Version:** 1.0.0  
**Target Workspace:** `c:\Users\Duchm\Documents\WEB`  
**Scope:** Architecture, PostgreSQL 16 ERD & DDL (12 tables), 33 REST Endpoints, AI-via-URL Integration & Mock AI Contract, UI/UX User Flows, StartUp 1–8 (80-Unit) & Cambridge A2 Key (KET) Alignment, and Canonical Syllabus Schemas + Sample Templates.

---

## 1. High-Level Architecture & Container Topology

### 1.1 C4 Container Architecture (Mermaid)

```mermaid
C4Container
title AI English Learning Platform (CEFR A1-C1) - Container & Network Architecture

Person(learner, "Learner", "Web Browser (React 18 SPA, Web Audio API & MediaRecorder)")

System_Boundary(docker_net, "Docker Compose Network (englishai_net)") {
  Container(nginx, "Frontend + Reverse Proxy", "Nginx 1.27-alpine + React 18 SPA", "Port 3000:80. Serves SPA static bundle; proxies /api/*, /swagger/*, /health/*")
  Container(api, "Backend Web API", "C# / ASP.NET Core 8 (Clean Architecture)", "Port 8080. JWT/Guest Auth, 4-Skill Services, Exam Timer & Syllabus Engine, AI Gateway")
  ContainerDb(pg, "PostgreSQL 16", "postgres:16-alpine", "Port 5432. 12 relational + jsonb tables, UTC timestamptz, volume: pgdata")
  Container(mockai, "Mock AI HTTP Server", "Node.js 20 HTTP (Profile: mock/test)", "Port 8081. Deterministic /v1/chat/completions, /v1/audio/transcriptions, /v1/audio/speech")
  ContainerDb(vol_media, "Persistent Media & Key Volumes", "Docker Volumes", "media_data (/app/data/audio) + dataprotection_keys (/app/dataprotection-keys)")
}

System_Ext(ext_ai, "External AI Provider (via URL)", "OpenAI / OpenRouter / Azure OpenAI / Ollama / Whisper / Kokoro TTS")

Rel(learner, nginx, "HTTP/HTTPS", "SPA UI + Audio Uploads/Streams")
Rel(nginx, api, "Reverse Proxy", "HTTP :8080 (/api/*, /swagger/*, /health/*)")
Rel(api, pg, "EF Core 8 + Npgsql", "TCP :5432")
Rel(api, vol_media, "Audio storage & DataProtection ring", "POSIX Volume Mount")
Rel(api, ext_ai, "AI-via-URL (Chat, STT, TTS)", "HTTPS")
Rel(api, mockai, "AI-via-URL (CI / Offline E2E)", "HTTP :8081")
```

### 1.2 Docker Compose Network & Volume Topology

| Component | Image / Build | Internal Port | Host Port (Dev/Prod) | Persistent Volume(s) | Health Probe |
|---|---|---|---|---|---|
| `frontend` | `src/frontend/Dockerfile` (`node:20-alpine` -> `nginx:1.27-alpine`) | `80` | `3000:80` | — | `wget -q --spider http://localhost/` |
| `backend` | `src/backend/Dockerfile` (`dotnet/sdk:8.0` -> `dotnet/aspnet:8.0-alpine`) | `8080` | `8080:8080` (optional) | `media_data:/app/data/audio`, `dataprotection_keys:/app/dataprotection-keys` | `GET http://localhost:8080/health/ready` |
| `db` | `postgres:16-alpine` | `5432` | `5432:5432` (optional) | `pgdata:/var/lib/postgresql/data` | `pg_isready -U ${POSTGRES_USER} -d ${POSTGRES_DB}` |
| `mock-ai` | `docker/mock-ai/Dockerfile` (`node:20-alpine`) | `8081` | `8081:8081` (profile `mock`) | — | `GET http://localhost:8081/health` |

- Root `.dockerignore` excludes `StartUp */` (>2 GB of local MP3s, videos, and PDFs) so Docker builds stay lean and deterministic.
- Nginx proxies `/api/`, `/swagger/`, and `/health/` to `http://backend:8080` with `client_max_body_size 30m;` and `proxy_read_timeout 120s;`.

### 1.3 AI-via-URL Security & Data Flow

1. **API Key Protection**: When a user saves an AI configuration (`PUT /api/ai-config`), `IAiSecretProtector` encrypts `apiKey` using `IDataProtectionProvider.CreateProtector("EnglishAi.AiApiKeys.v1")` backed by `/app/dataprotection-keys`. Plaintext keys are never returned to clients (`maskedApiKey` only, e.g., `sk-***1234`).
2. **SSRF Protection**: `ISsrfUrlValidator` validates `baseUrl` on both save (`PUT /api/ai-config`) and test (`POST /api/ai-config/test`). Only `http`/`https` schemes are permitted. DNS-resolved IPs in loopback (`127.0.0.0/8`, `::1`), RFC1918 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local (`169.254.0.0/16`, `fe80::/10`), multicast, or unspecified ranges are rejected (`422 Unprocessable Entity`) unless `AI_ALLOW_PRIVATE_URLS=true` or the host is in `AI_ALLOWED_INTERNAL_HOSTS` (e.g., `mock-ai`). `HttpClientHandler.AllowAutoRedirect` is set to `false`.
3. **Media Streaming**: Generated TTS audio (`TtsListening`, `DialogueExaminerTts`) and user speaking audio (`SpeakingUpload`, `SpeakingTurn`) are stored in `/app/data/audio` keyed by `media_assets.id`, and streamed via authenticated HTTP Range requests (`GET /api/media/audio/{assetId}`).

---

## 2. PostgreSQL 16 Database Design (ERD & Full SQL DDL)

### 2.1 Entity-Relationship Diagram (Mermaid)

```mermaid
erDiagram
  users ||--o{ ai_provider_configs : configures
  users ||--o{ syllabus_templates : owns
  users ||--o{ media_assets : uploads
  users ||--o{ exams : takes
  users ||--o{ speaking_dialogues : participates
  users ||--o{ writing_submissions : writes
  curriculum_topics ||--o{ question_bank : contains
  curriculum_topics ||--o{ speaking_dialogues : focuses
  curriculum_topics ||--o{ writing_submissions : prompts
  media_assets ||--o{ question_bank : audio_for
  syllabus_templates ||--o{ exams : generates
  exams ||--o{ exam_questions : freezes
  exams ||--o{ exam_answers : records
  exams ||--o{ speaking_dialogues : includes
  exams ||--o{ writing_submissions : includes
  question_bank ||--o{ exam_questions : snapshots
  exam_questions ||--o| exam_answers : answered_by
  media_assets ||--o{ exam_answers : speaking_audio
  speaking_dialogues ||--o{ speaking_turns : has
  media_assets ||--o{ speaking_turns : turn_audio
```

**Schema Consolidation Rationale:**
- **Unified Practice & Exam Persistence**: The `exams` table uses `mode IN ('Practice', 'FourSkillExam', 'SyllabusExam')`. Standalone Listening, Reading, and Speaking monologue practice sessions persist as `exams` rows with `mode = 'Practice'`, allowing `sessionId` in `/api/practice/{listening,reading,speaking}/*` to map cleanly to `exams.id` and unifying `/api/history` queries across practice and timed exam attempts.
- **Multi-Topic Selection**: `exams.topic_ids_json` (`JSONB` array of `curriculum_topics.id` UUIDs) preserves selected topics cleanly for both single-topic practice and multi-topic 4-skill exams without redundant join-table churn.
- **Standalone & Embedded Speaking/Writing**: `speaking_dialogues` and `writing_submissions` carry a nullable `exam_id` FK (`REFERENCES exams(id) ON DELETE CASCADE`) so they operate both standalone (`/api/practice/speaking/dialogue/*`, `/api/practice/writing/*`) and embedded inside a simultaneous 4-skill exam.

### 2.2 Complete SQL DDL (12 Tables)

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. USERS (Registered + Guest accounts)
CREATE TABLE users (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email           VARCHAR(255) UNIQUE,
    password_hash   VARCHAR(512),
    display_name    VARCHAR(100) NOT NULL,
    is_guest        BOOLEAN NOT NULL DEFAULT FALSE,
    target_cefr     VARCHAR(4) NOT NULL DEFAULT 'A2'
                    CHECK (target_cefr IN ('A1', 'A2', 'B1', 'B2', 'C1')),
    created_at_utc  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at_utc  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_users_registered_creds CHECK (
        is_guest = TRUE OR (email IS NOT NULL AND password_hash IS NOT NULL)
    )
);
CREATE INDEX ix_users_email ON users (email) WHERE email IS NOT NULL;

-- 2. AI_PROVIDER_CONFIGS (User-configured AI-via-URL endpoints & encrypted keys)
CREATE TABLE ai_provider_configs (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name               VARCHAR(100) NOT NULL DEFAULT 'Default AI Provider',
    provider_mode      VARCHAR(32) NOT NULL DEFAULT 'OpenAiCompatible'
                       CHECK (provider_mode IN ('OpenAiCompatible', 'CustomEndpoint', 'Mock')),
    base_url           VARCHAR(500) NOT NULL,
    api_key_encrypted  TEXT,
    chat_model         VARCHAR(120) NOT NULL DEFAULT 'gpt-4o-mini',
    stt_model          VARCHAR(120) NOT NULL DEFAULT 'whisper-1',
    tts_model          VARCHAR(120) NOT NULL DEFAULT 'tts-1',
    chat_path          VARCHAR(200) NOT NULL DEFAULT '/v1/chat/completions',
    stt_path           VARCHAR(200) NOT NULL DEFAULT '/v1/audio/transcriptions',
    tts_path           VARCHAR(200) NOT NULL DEFAULT '/v1/audio/speech',
    timeout_seconds    INTEGER NOT NULL DEFAULT 60 CHECK (timeout_seconds BETWEEN 5 AND 300),
    is_active          BOOLEAN NOT NULL DEFAULT TRUE,
    created_at_utc     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at_utc     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ix_ai_provider_configs_user_active ON ai_provider_configs (user_id, is_active);

-- 3. CURRICULUM_TOPICS (Seeded 80-unit StartUp 1-8 catalog + Cambridge KET metadata)
CREATE TABLE curriculum_topics (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    cefr_level        VARCHAR(4) NOT NULL CHECK (cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1')),
    startup_level     SMALLINT NOT NULL CHECK (startup_level BETWEEN 1 AND 8),
    unit_number       SMALLINT NOT NULL CHECK (unit_number BETWEEN 0 AND 12),
    slug              VARCHAR(120) NOT NULL UNIQUE,
    title             VARCHAR(200) NOT NULL,
    description       TEXT NOT NULL,
    grammar_focus     JSONB NOT NULL DEFAULT '[]'::jsonb,
    vocabulary_focus  JSONB NOT NULL DEFAULT '[]'::jsonb,
    gse_range         VARCHAR(20) NOT NULL,
    is_system_seed    BOOLEAN NOT NULL DEFAULT TRUE,
    created_at_utc    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ix_curriculum_topics_cefr_startup ON curriculum_topics (cefr_level, startup_level, unit_number);

-- 4. MEDIA_ASSETS (TTS audio & Speaking uploads, max 25 MB)
CREATE TABLE media_assets (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind            VARCHAR(32) NOT NULL
                    CHECK (kind IN ('TtsListening', 'SpeakingUpload', 'SpeakingTurn', 'DialogueExaminerTts')),
    storage_path    VARCHAR(500) NOT NULL,
    original_name   VARCHAR(255),
    mime_type       VARCHAR(100) NOT NULL,
    size_bytes      BIGINT NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 26214400),
    duration_sec    INTEGER CHECK (duration_sec IS NULL OR duration_sec >= 0),
    created_at_utc  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ix_media_assets_owner ON media_assets (owner_user_id, created_at_utc DESC);

-- 5. SYLLABUS_TEMPLATES (Pre-seeded Sample Templates + user imported JSON/MD/CSV blueprints)
CREATE TABLE syllabus_templates (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id           UUID REFERENCES users(id) ON DELETE CASCADE,
    title                   VARCHAR(200) NOT NULL,
    description             TEXT,
    source_format           VARCHAR(16) NOT NULL DEFAULT 'Json' CHECK (source_format IN ('Json', 'Markdown', 'Csv')),
    cefr_min                VARCHAR(4) NOT NULL CHECK (cefr_min IN ('A1', 'A2', 'B1', 'B2', 'C1')),
    cefr_max                VARCHAR(4) NOT NULL CHECK (cefr_max IN ('A1', 'A2', 'B1', 'B2', 'C1')),
    is_sample_template      BOOLEAN NOT NULL DEFAULT FALSE,
    blueprint_json          JSONB NOT NULL,
    suggested_duration_sec  INTEGER NOT NULL CHECK (suggested_duration_sec BETWEEN 300 AND 14400),
    created_at_utc          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ix_syllabus_templates_sample_owner ON syllabus_templates (is_sample_template, owner_user_id);

-- 6. QUESTION_BANK (Seeded Cambridge KET / StartUp & reusable AI-generated items)
CREATE TABLE question_bank (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    topic_id        UUID REFERENCES curriculum_topics(id) ON DELETE SET NULL,
    skill           VARCHAR(16) NOT NULL CHECK (skill IN ('Listening', 'Speaking', 'Reading', 'Writing')),
    cefr_level      VARCHAR(4) NOT NULL CHECK (cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1')),
    sub_mode        VARCHAR(32) CHECK (sub_mode IN ('Comprehension', 'Vocabulary', 'SentenceStructure', 'Dialogue', 'Monologue', 'GuidedWriting', 'Essay')),
    question_type   VARCHAR(32) NOT NULL CHECK (question_type IN ('Mcq', 'Matching', 'OpenCloze', 'GapFill', 'WritingPrompt', 'SpeakingPrompt')),
    prompt_text     TEXT NOT NULL,
    passage_text    TEXT,
    options_json    JSONB NOT NULL DEFAULT '[]'::jsonb,
    correct_answer  TEXT,
    explanation     TEXT,
    audio_asset_id  UUID REFERENCES media_assets(id) ON DELETE SET NULL,
    source_tag      VARCHAR(64) NOT NULL DEFAULT 'Seed',
    created_at_utc  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ix_question_bank_filter ON question_bank (cefr_level, skill, topic_id);

-- 7. EXAMS (Practice sessions + FourSkillExam + SyllabusExam attempts)
CREATE TABLE exams (
    id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title                    VARCHAR(250) NOT NULL,
    mode                     VARCHAR(24) NOT NULL CHECK (mode IN ('Practice', 'FourSkillExam', 'SyllabusExam')),
    syllabus_template_id     UUID REFERENCES syllabus_templates(id) ON DELETE SET NULL,
    cefr_level               VARCHAR(4) NOT NULL CHECK (cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1')),
    topic_ids_json           JSONB NOT NULL DEFAULT '[]'::jsonb,
    skills_json              JSONB NOT NULL DEFAULT '[]'::jsonb,
    suggested_duration_sec   INTEGER NOT NULL CHECK (suggested_duration_sec >= 0),
    configured_duration_sec  INTEGER NOT NULL CHECK (configured_duration_sec >= 0),
    status                   VARCHAR(16) NOT NULL DEFAULT 'Draft'
                             CHECK (status IN ('Draft', 'InProgress', 'Submitted', 'TimedOut')),
    started_at_utc           TIMESTAMPTZ,
    expires_at_utc           TIMESTAMPTZ,
    submitted_at_utc         TIMESTAMPTZ,
    total_score              NUMERIC(6,2),
    max_score                NUMERIC(6,2),
    overall_feedback_json    JSONB,
    created_at_utc           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ix_exams_user_created ON exams (user_id, created_at_utc DESC);
CREATE INDEX ix_exams_active_expiry ON exams (status, expires_at_utc) WHERE status = 'InProgress';

-- 8. EXAM_QUESTIONS (Frozen shuffled question snapshot per attempt)
CREATE TABLE exam_questions (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id           UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    skill             VARCHAR(16) NOT NULL CHECK (skill IN ('Listening', 'Speaking', 'Reading', 'Writing')),
    order_index       INTEGER NOT NULL CHECK (order_index >= 0),
    question_bank_id  UUID REFERENCES question_bank(id) ON DELETE SET NULL,
    snapshot_json     JSONB NOT NULL
);
CREATE UNIQUE INDEX ix_exam_questions_exam_order ON exam_questions (exam_id, order_index);

-- 9. EXAM_ANSWERS (Autosaved drafts + final per-question scores & feedback)
CREATE TABLE exam_answers (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id           UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    exam_question_id  UUID NOT NULL REFERENCES exam_questions(id) ON DELETE CASCADE,
    user_answer_text  TEXT,
    audio_asset_id    UUID REFERENCES media_assets(id) ON DELETE SET NULL,
    transcript        TEXT,
    is_correct        BOOLEAN,
    score             NUMERIC(6,2),
    max_score         NUMERIC(6,2) NOT NULL DEFAULT 1,
    ai_feedback_json  JSONB,
    answered_at_utc   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX ix_exam_answers_exam_question ON exam_answers (exam_id, exam_question_id);

-- 10. SPEAKING_DIALOGUES (Standalone or Exam-linked multi-turn Q&A session)
CREATE TABLE speaking_dialogues (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id              UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    exam_id              UUID REFERENCES exams(id) ON DELETE CASCADE,
    topic_id             UUID REFERENCES curriculum_topics(id) ON DELETE SET NULL,
    cefr_level           VARCHAR(4) NOT NULL CHECK (cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1')),
    max_turns            SMALLINT NOT NULL CHECK (max_turns BETWEEN 3 AND 6),
    current_turn         SMALLINT NOT NULL DEFAULT 1,
    status               VARCHAR(16) NOT NULL DEFAULT 'InProgress' CHECK (status IN ('InProgress', 'Completed')),
    final_feedback_json  JSONB,
    created_at_utc       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at_utc     TIMESTAMPTZ
);
CREATE INDEX ix_speaking_dialogues_user ON speaking_dialogues (user_id, created_at_utc DESC);

-- 11. SPEAKING_TURNS (Individual question/audio reply turns)
CREATE TABLE speaking_turns (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dialogue_id          UUID NOT NULL REFERENCES speaking_dialogues(id) ON DELETE CASCADE,
    turn_index           SMALLINT NOT NULL CHECK (turn_index >= 1),
    ai_question_text     TEXT NOT NULL,
    ai_audio_asset_id    UUID REFERENCES media_assets(id) ON DELETE SET NULL,
    user_audio_asset_id  UUID REFERENCES media_assets(id) ON DELETE SET NULL,
    user_transcript      TEXT,
    turn_notes_json      JSONB,
    created_at_utc       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX ix_speaking_turns_dialogue_idx ON speaking_turns (dialogue_id, turn_index);

-- 12. WRITING_SUBMISSIONS (Standalone or Exam-linked essay prompts & evaluations)
CREATE TABLE writing_submissions (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id               UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    exam_id               UUID REFERENCES exams(id) ON DELETE CASCADE,
    topic_id              UUID REFERENCES curriculum_topics(id) ON DELETE SET NULL,
    cefr_level            VARCHAR(4) NOT NULL CHECK (cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1')),
    task_type             VARCHAR(32) NOT NULL DEFAULT 'Email',
    prompt_text           TEXT NOT NULL,
    min_words             INTEGER NOT NULL DEFAULT 25,
    max_words             INTEGER NOT NULL DEFAULT 250,
    essay_text            TEXT,
    word_count            INTEGER NOT NULL DEFAULT 0,
    score                 NUMERIC(6,2),
    max_score             NUMERIC(6,2) NOT NULL DEFAULT 20,
    rubric_feedback_json  JSONB,
    created_at_utc        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    submitted_at_utc      TIMESTAMPTZ
);
CREATE INDEX ix_writing_submissions_user ON writing_submissions (user_id, created_at_utc DESC);
```

---

## 3. REST API Specification (All 33 Endpoints)

All `/api/*` endpoints except `/api/auth/register`, `/api/auth/login`, and `/api/auth/guest` require `Authorization: Bearer <jwt>`. Exact schemas are defined formally in `docs/openapi.yaml`.

### 3.1 Authentication & User Profile (`/api/auth/*`)

| Method & Path | Request Payload | Success Response | Errors |
|---|---|---|---|
| `POST /api/auth/register` | `{ email, password, displayName, targetCefr }` | `201 { token, user: { id, email, displayName, isGuest, targetCefr } }` | `400`, `409` |
| `POST /api/auth/login` | `{ email, password }` | `200 { token, user }` | `400`, `401` |
| `POST /api/auth/guest` | `{ displayName?, targetCefr? }` | `201 { token, user }` | `400` |
| `POST /api/auth/upgrade-guest` | `{ email, password, displayName }` | `200 { token, user }` *(preserves existing `user.id` & history)* | `400`, `401`, `409` |
| `GET /api/auth/me` | *(Bearer JWT)* | `200 { id, email, displayName, isGuest, targetCefr }` | `401` |

### 3.2 AI Provider Configuration (`/api/ai-config*`)

| Method & Path | Request Payload | Success Response | Errors |
|---|---|---|---|
| `GET /api/ai-config` | *(Bearer JWT)* | `200 { configs: [{ id, name, providerMode, baseUrl, maskedApiKey, chatModel, sttModel, ttsModel, chatPath, sttPath, ttsPath, timeoutSeconds, isActive }] }` | `401` |
| `PUT /api/ai-config` | `{ id?, name, providerMode, baseUrl, apiKey?, chatModel, sttModel, ttsModel, chatPath?, sttPath?, ttsPath?, timeoutSeconds, isActive }` | `200 { config }` | `400`, `401`, `422` |
| `POST /api/ai-config/test` | `{ baseUrl?, apiKey?, providerMode?, chatModel?, sttModel?, ttsModel? }` *(falls back to saved active config if omitted)* | `200 { success, chatOk, sttOk, ttsOk, latencyMs, message }` | `400`, `401`, `422`, `502` |

### 3.3 Curriculum & Media Streaming

| Method & Path | Request Payload / Params | Success Response | Errors |
|---|---|---|---|
| `GET /api/curriculum/topics` | Query: `?cefr=A1..C1&startupLevel=1..8&search=<keyword>` | `200 { topics: [{ id, cefrLevel, startupLevel, unitNumber, slug, title, description, grammarFocus[], vocabularyFocus[], gseRange }] }` | `400`, `401` |
| `GET /api/media/audio/{assetId}` | Path: `assetId` (`uuid`), optional `Range` header | `200`/`206` binary `audio/wav` \| `audio/mpeg` (`Accept-Ranges: bytes`) | `401`, `403`, `404` |

### 3.4 4-Skill Practice Endpoints (`/api/practice/*`)

| Method & Path | Request Payload | Success Response | Errors |
|---|---|---|---|
| `POST /api/practice/listening/generate` | `{ cefrLevel, topicIds[], questionCount, generateAudio }` | `200 { sessionId, title, audioAssetId, audioUrl, maxPlays, questions: [{ id, questionType, prompt, options[] }] }` | `400`, `401`, `502` |
| `POST /api/practice/listening/{sessionId}/submit` | `{ answers: [{ questionId, answerText }] }` | `200 { score, maxScore, transcript, perQuestionFeedback: [{ questionId, userAnswer, correctAnswer, isCorrect, feedback }], overallFeedback }` | `400`, `401`, `404` |
| `POST /api/practice/speaking/evaluate` | `multipart/form-data`: `audio` (file `<=25MB`), `cefrLevel`, `topicId?`, `promptText` | `200 { sessionId, audioAssetId, transcript, scores: { grammarAndVocabulary, pronunciation, discourseCoherence, taskCompletion, overallBand }, feedback, improvementNotes[] }` | `400`, `401`, `413`, `502` |
| `POST /api/practice/speaking/dialogue/start` | `{ cefrLevel, topicId?, maxTurns? }` | `200 { dialogueId, maxTurns, currentTurn: 1, examinerQuestion, examinerAudioUrl? }` | `400`, `401`, `502` |
| `POST /api/practice/speaking/dialogue/{dialogueId}/turn` | `multipart/form-data`: `audio` (file `<=25MB`) | `200 { turnIndex, userTranscript, isComplete, nextQuestion?, nextAudioUrl?, finalEvaluation? }` | `400`, `401`, `404`, `413`, `502` |
| `POST /api/practice/speaking/dialogue/{dialogueId}/finish` | *(empty or `{}`)* | `200 { dialogueId, finalEvaluation }` | `400`, `401`, `404`, `502` |
| `POST /api/practice/reading/generate` | `{ cefrLevel, topicIds[], subMode: Comprehension\|Vocabulary\|SentenceStructure, questionCount }` | `200 { sessionId, title, subMode, passage, questions: [{ id, questionType, prompt, options[] }] }` | `400`, `401`, `502` |
| `POST /api/practice/reading/{sessionId}/submit` | `{ answers: [{ questionId, answerText }] }` | `200 { score, maxScore, perQuestionFeedback: [{ questionId, userAnswer, correctAnswer, isCorrect, feedback }], overallFeedback }` | `400`, `401`, `404` |
| `POST /api/practice/writing/prompt` | `{ cefrLevel, topicIds[], taskType? }` | `200 { sessionId, promptText, taskType, minWords, maxWords, checklistHints[] }` | `400`, `401`, `502` |
| `POST /api/practice/writing/{sessionId}/submit` | `{ essayText }` | `200 { wordCount, scores: { content, communicativeAchievement, organisation, language, total }, overallFeedback, corrections: [{ original, suggestion, reason }], improvementTips[] }` | `400`, `401`, `404`, `502` |

### 3.5 Timed Exams, Syllabi & History

| Method & Path | Request Payload / Params | Success Response | Errors |
|---|---|---|---|
| `POST /api/exams/suggested-duration` | `{ cefrLevel, skills[], questionCountBySkill }` | `200 { suggestedMinutes, breakdown: { Reading?, Listening?, Writing?, Speaking? } }` | `400`, `401` |
| `POST /api/exams` | `{ title, mode, cefrLevel, topicIds[], skills[], configuredDurationMinutes, syllabusTemplateId? }` | `201 { examId, title, mode, cefrLevel, suggestedDurationMinutes, configuredDurationMinutes, status, questions[] }` | `400`, `401` |
| `POST /api/exams/{examId}/start` | *(empty)* | `200 { examId, startedAtUtc, expiresAtUtc, status: "InProgress" }` | `401`, `404`, `409` |
| `PATCH /api/exams/{examId}/draft` | `{ answers: [{ examQuestionId, answerText?, audioAssetId? }] }` | `200 { savedAtUtc }` | `400`, `401`, `404`, `409` |
| `POST /api/exams/{examId}/speaking-upload` | `multipart/form-data`: `examQuestionId`, `audio` (file `<=25MB`) | `200 { audioAssetId, transcript }` | `400`, `401`, `404`, `413`, `502` |
| `POST /api/exams/{examId}/submit` | `{ submissionReason: Manual\|Timeout, answers: [{ examQuestionId, answerText?, audioAssetId? }] }` | `200 { examId, status, totalScore, maxScore, skillBreakdown, perQuestionFeedback[], overallFeedback }` | `400`, `401`, `404`, `409` |
| `GET /api/syllabus-templates` | *(Bearer JWT)* | `200 { sampleTemplates[], userTemplates[] }` | `401` |
| `POST /api/syllabus-templates/parse` | `{ format: Json\|Markdown\|Csv, content }` | `200 { valid, blueprint?, errors: [{ line?, field, code, message }] }` | `400`, `401` |
| `POST /api/syllabus-templates/generate-exam` | `{ templateId?, format?, content?, shuffleQuestions: true, shuffleOptions: true, configuredDurationMinutes? }` | `201 { examId, title, suggestedDurationMinutes, configuredDurationMinutes, questions[] }` | `400`, `401`, `404`, `502` |
| `GET /api/history` | Query: `?mode=&skill=&cefr=&page=1&pageSize=20` | `200 { items: [{ attemptId, kind, title, cefrLevel, status, score, maxScore, createdAtUtc }], totalCount, page, pageSize }` | `401` |
| `GET /api/history/{attemptId}` | Path: `attemptId` (`uuid`) | `200 { attemptId, kind, title, cefrLevel, status, score, maxScore, breakdown, items[], overallFeedback, createdAtUtc }` | `401`, `404` |

### 3.6 Health Probes

| Method & Path | Auth | Success Response | Errors |
|---|---|---|---|
| `GET /health/live` | Anonymous | `200 { status: "Healthy" }` | — |
| `GET /health/ready` | Anonymous | `200 { status: "Ready", database: "Connected" }` | `503` |

### 3.7 RFC 7807 `ProblemDetails` Error Contract

All `4xx`/`5xx` error responses emit `Content-Type: application/problem+json`:
```json
{
  "type": "https://englishai.local/errors/validation-failed",
  "title": "One or more validation errors occurred.",
  "status": 400,
  "detail": "configuredDurationMinutes must be between 5 and 240.",
  "traceId": "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00",
  "errors": {
    "configuredDurationMinutes": ["Must be between 5 and 240."]
  }
}
```

---

## 4. AI-via-URL Integration Protocol & JSON Schemas

### 4.1 Protocol Modes & Request Headers

- **Chat Completions**: `POST {BaseUrl}{ChatPath}` with `Authorization: Bearer {decryptedApiKey}` (omitted if null/empty), `Content-Type: application/json`, and `response_format: { "type": "json_object" }`.
- **Speech-to-Text (STT)**: `POST {BaseUrl}{SttPath}` as `multipart/form-data` with fields `file`, `model`, and `language=en`.
- **Text-to-Speech (TTS)**: `POST {BaseUrl}{TtsPath}` with JSON `{ "model": "<ttsModel>", "input": "<text>", "voice": "alloy", "response_format": "wav" }`.
- **Resilience**: Every LLM JSON response undergoes strict `System.Text.Json` schema validation; on malformed JSON, the backend issues **1 automatic repair retry** before failing cleanly with HTTP `502`.

### 4.2 Six Concrete AI Prompt & JSON Response Schemas

1. **Use Case 1 — Listening Script + Questions + TTS**:
   - System: `"You are a CEFR-calibrated English listening assessment author. Return strict JSON only."`
   - JSON Schema:
     ```json
     {
       "title": "string",
       "transcript": "string",
       "questions": [
         {
           "type": "Mcq | GapFill",
           "prompt": "string",
           "options": ["string"],
           "correctAnswer": "string",
           "explanation": "string"
         }
       ]
     }
     ```
   - Followed by `POST {BaseUrl}{TtsPath}` with `input = transcript` -> stored as `media_assets` (`kind = 'TtsListening'`).

2. **Use Case 2 — Speaking Monologue STT + Evaluation**:
   - Step 1: `POST {BaseUrl}{SttPath}` -> `{ "text": "<transcript>" }`.
   - Step 2: Chat JSON Schema:
     ```json
     {
       "scores": {
         "grammarAndVocabulary": 4.0,
         "pronunciation": 3.5,
         "discourseCoherence": 4.0,
         "taskCompletion": 4.5,
         "overallBand": 4.0
       },
       "estimatedCefr": "B1",
       "feedback": "string",
       "improvementNotes": ["string"]
     }
     ```

3. **Use Case 3 — Speaking Dialogue Turn Follow-Up & End-of-Dialogue Evaluation**:
   - Next Turn JSON Schema:
     ```json
     {
       "briefAcknowledgment": "string",
       "nextQuestion": "string"
     }
     ```
   - Final Evaluation JSON Schema:
     ```json
     {
       "scores": {
         "interactiveCommunication": 4.0,
         "grammarAndVocabulary": 4.0,
         "pronunciation": 3.5,
         "coherence": 4.0,
         "globalAchievement": 4.0
       },
       "estimatedCefr": "A2",
       "overallFeedback": "string",
       "perTurnTips": [
         { "turnIndex": 1, "tip": "string" }
       ],
       "improvementChecklist": ["string"]
     }
     ```

4. **Use Case 4 — Reading (`Comprehension` | `Vocabulary` | `SentenceStructure`) Generation & Review**:
   - Generation JSON Schema:
     ```json
     {
       "title": "string",
       "passage": "string",
       "questions": [
         {
           "type": "Mcq | OpenCloze | Matching",
           "prompt": "string",
           "options": ["string"],
           "acceptedAnswers": ["string"],
           "correctAnswer": "string",
           "explanation": "string"
         }
       ]
     }
     ```
   - Submission Review JSON Schema:
     ```json
     {
       "overallFeedback": "string",
       "perQuestionFeedback": [
         {
           "questionId": "uuid",
           "isCorrect": true,
           "feedback": "string"
         }
       ]
     }
     ```

5. **Use Case 5 — Writing Prompt & 4-Subscale Rubric Evaluation**:
   - Prompt JSON Schema:
     ```json
     {
       "taskType": "GuidedEmail | Story | Email | Article | Essay | Report",
       "promptText": "string",
       "minWords": 25,
       "maxWords": 150,
       "checklistHints": ["string"]
     }
     ```
   - Evaluation JSON Schema:
     ```json
     {
       "scores": {
         "content": 4,
         "communicativeAchievement": 4,
         "organisation": 3,
         "language": 4,
         "total": 15
       },
       "overallFeedback": "string",
       "corrections": [
         {
           "original": "string",
           "suggestion": "string",
           "reason": "string"
         }
       ],
       "improvementTips": ["string"]
     }
     ```

6. **Use Case 6 — Syllabus Outline-to-Questions Synthesis**:
   - Outline JSON Schema:
     ```json
     {
       "questions": [
         {
           "skill": "Listening | Reading | Writing | Speaking",
           "type": "Mcq | OpenCloze | WritingPrompt | SpeakingPrompt",
           "prompt": "string",
           "passage": "string|null",
           "options": ["string"],
           "correctAnswer": "string",
           "explanation": "string"
         }
       ]
     }
     ```

### 4.3 Deterministic Mock AI Contract (`docker/mock-ai/`)

- Exposes `GET /health`, `POST /v1/chat/completions`, `POST /v1/audio/transcriptions`, `POST /v1/audio/speech` on port `8081`.
- Generates deterministic, schema-valid JSON keyed by prompt markers and requested CEFR level, valid 44-byte RIFF PCM WAV audio (`16 kHz`, mono, `16-bit`, synthesized tone), and deterministic English STT transcripts for non-empty multipart audio uploads.
- Honors `X-Mock-Fail: true` header by returning HTTP `503` so Tier 5 adversarial E2E and xUnit failure tests can verify upstream resilience.

---

## 5. Business & UI/UX User Flows

### 5.1 End-to-End Navigation & Bootstrap Flow (Mermaid)

```mermaid
flowchart TD
  App["App Bootstrap (Auto Guest JWT or Login)"] --> Nav["Top Navigation: Dashboard | Practice | Timed Exam | Syllabus Builder | History | AI Settings"]
  Nav --> AISet["AI Settings (/settings/ai): BaseURL, Mode, Models, Test Connection"]
  Nav --> Prac["Practice Hub (/practice): Select CEFR A1-C1 + StartUp Topics"]
  Prac --> Listen["Listening: Play AI TTS Audio + Answer Qs + Reveal Transcript"]
  Prac --> Speak["Speaking: Web Mic Record or File Upload OR 4-6 Turn Q&A Dialogue"]
  Prac --> Read["Reading: Comprehension / Vocab / Structure + Per-Q & Final Feedback"]
  Prac --> Write["Writing: Prompt + Live Word Counter + 4-Subscale Rubric & Corrections"]
  Nav --> ExamCfg["Exam Setup (/exams/new): Multi-Topic + 4-Skill + Suggested/Custom Timer"]
  ExamCfg --> ExamRun["Live Exam Runner: Countdown + 15s Autosave + 4 Skill Tabs"]
  ExamRun -->|Timer hits 00:00| LockAuto["Lock Inputs + Auto-Submit (Timeout) + 15s Server Grace"]
  ExamRun -->|Manual Submit| Result["Composite & Per-Skill Score Breakdown"]
  LockAuto --> Result
  Nav --> Syl["Syllabus Builder (/syllabus): View/Use/Download Sample Template + Upload JSON/MD/CSV + Shuffle"]
  Syl --> ExamRun
  Nav --> Hist["Attempt History (/history): Filter & Drill Down"]
```

### 5.2 Screen-by-Screen UI Specifications

1. **`/login` & `/register` (Auth & Guest Continuity)**:
   - Email/password login and registration forms with target CEFR selector (`A1`–`C1`), plus one-click **"Continue as Guest"**.
   - Guest sessions display a subtle top banner allowing instant upgrade (`POST /api/auth/upgrade-guest`) without losing prior attempts.
2. **`/settings/ai` (AI-via-URL Settings)**:
   - Mode selector (`OpenAiCompatible` | `CustomEndpoint` | `Mock`), Base URL input, optional API key input (displays `maskedApiKey` when saved), Chat/STT/TTS model names, timeout slider (`5–300s`), and **"Test Connection"** button rendering green/red badges for `chatOk`, `sttOk`, `ttsOk`, and `latencyMs`.
3. **`/practice` (4-Skill Practice Hub)**:
   - CEFR level tabs (`A1`–`C1`) + StartUp 1–8 unit topic multi-select cards.
   - **Listening Tab**: Question count + "Synthesize AI Audio" toggle -> `AudioPlayer` with transcript hidden until submit, then full transcript + per-question review.
   - **Speaking Tab**: Toggle between **Monologue** (browser `MediaRecorder` waveform/timer + file upload fallback) and **Interactive Q&A Dialogue** (turn counter `1/4`..`6`, examiner question + optional TTS playback, per-turn web audio reply, and rich end-of-dialogue feedback panel).
   - **Reading Tab**: Sub-mode tabs (`Comprehension` | `Vocabulary` | `SentenceStructure`), split-pane passage + questions, revealing **both** per-question correctness/explanation cards and an overall summary card.
   - **Writing Tab**: Prompt card with task type & target word range (`minWords`–`maxWords`), live word counter, 0–20 rubric breakdown, inline diff-style `corrections[]`, and `improvementTips[]`.
4. **`/exams/new` (Multi-Topic Timed Exam Configurator)**:
   - Multi-topic picker across A1–C1, 4-skill checkboxes (`Listening`, `Reading`, `Writing`, `Speaking`), per-skill item counts, live **"Suggested Duration"** pill computed by `POST /api/exams/suggested-duration`, and editable duration input (`5–240` min).
5. **`/exams/:examId` (Live Timed 4-Skill Exam Runner)**:
   - Sticky `TimerBanner` synced to server `expiresAtUtc` (amber `< 5m`, red pulsing `< 1m`, `aria-live="polite"`), skill navigation tabs, Listening 2-play counter badge (`Plays remaining: 2/2`), Speaking inline recorder/upload (`POST /api/exams/{examId}/speaking-upload`), 15s background autosave indicator ("Saved at HH:MM:SS"), and automatic `00:00` input lock + timeout submission.
6. **`/syllabus` (Syllabus Builder & Visible Sample Templates)**:
   - Prominent **"Sample Syllabus Templates"** gallery right at the top with **"View Sample"**, **"Use Sample"**, and **"Download Sample"** buttons for Cambridge A2 KET and StartUp Multi-Level templates across `.json`, `.md`, and `.csv`.
   - Code/upload editor + parsed blueprint preview (`POST /api/syllabus-templates/parse`), `shuffleQuestions` and `shuffleOptions` toggles (default `true`), and "Generate & Start Exam" action.
7. **`/history` & `/history/:attemptId`**:
   - Filterable attempt table (`mode`, `skill`, `cefr`, pagination) and full drill-down view displaying frozen questions, learner answers, transcripts/essays, and AI feedback.

---

## 6. Curriculum & Exam Reference Alignment (`StartUp 1`–`8` & Cambridge KET)

### 6.1 Local `StartUp 1`–`8` Asset Inventory & Resilience Rule

| Folder | PDFs on Disk | Audio Subfolders | MP3s | Videos | Local Coverage Gaps |
|---|---|---|---|---|---|
| `StartUp 1` | `Student Book.pdf`, `Teacher_s Book.pdf` | `u01`..`u10` | 52 | 36 | No `welcome` audio folder |
| `StartUp 2` | `Student Book.pdf` | `u01`..`u08` | 44 | 25 | Missing Teacher's Book, `u09`–`u10` audio |
| `StartUp 3` | *None* | `welcome`, `u01`..`u07` | 39 | 34 | Missing all PDFs, `u08`–`u10` audio |
| `StartUp 4` | `Teacher_s Book.pdf` | `st4_sbaud_welcome`, `u01`..`u10` | 54 | 0 | Missing Student Book PDF |
| `StartUp 5` | `Teacher_s Book.pdf`, `Workbook.pdf` | `st5_sbaud_welcome`, `u01`,`u02`,`u04`..`u10` | 51 | 0 | Missing `u03` audio folder |
| `StartUp 6` | *None* | `st6_sbaud_welcome`, `u01`..`u10` | 49 | 0 | Missing all PDFs |
| `StartUp 7` | `Teacher_s Book.pdf` | `Starter`, `Unit_1`..`Unit_9` | 49 | 0 | Missing `Unit_10` audio |
| `StartUp 8` | `Teacher_s Book.pdf`, `Workbook.pdf` | `Welcome`, `Unit_1`..`Unit_10` | 46 | 0 | Missing Student Book PDF |

Because PDFs and audio units are incomplete on disk and total >2 GB, the application seeds all **80 core units** (plus Welcome/Starter orientation metadata) directly into PostgreSQL `curriculum_topics`, excludes `StartUp */` in `.dockerignore`, and synthesizes listening audio dynamically via AI TTS / `mock-ai`.

### 6.2 Pearson *StartUp* Levels 1–8 CEFR & GSE Mapping

| StartUp Level | Official CEFR | Canonical `CefrLevel` | Bridge Tag | Pearson GSE Range | Welcome / Starter Unit (`unit_number = 0` orientation) |
|---|---|---|---|---|---|
| **Level 1** | `A1` | `A1` | `A1` | `22–33` | Welcome: In the classroom / Book & App orientation |
| **Level 2** | `A2` | `A2` | `A2` | `30–37` | Welcome: In the classroom / Book & App orientation |
| **Level 3** | `A2+` | `A2` | `A2+` | `34–43` | Welcome: In the classroom / Book & App orientation |
| **Level 4** | `B1` | `B1` | `B1` | `41–51` | Welcome: In the classroom / Book & App orientation |
| **Level 5** | `B1+` | `B1` | `B1+` | `48–58` | Welcome: Classroom & course orientation |
| **Level 6** | `B2` | `B2` | `B2` | `56–66` | Welcome: Classroom & course orientation |
| **Level 7** | `B2+` | `B2` | `B2+` | `64–75` | Starter: Classroom & course orientation |
| **Level 8** | `C1` | `C1` | `C1` | `73–84+` | Welcome: Advanced orientation & communication strategies |

### 6.3 Complete 80-Unit `StartUp 1`–`8` Curriculum Catalog

#### Level 1 (`A1` | GSE `22–33`)
| Unit | Title | Topic Themes | Core Vocabulary Focus | Core Grammar Focus |
|---|---|---|---|---|
| **L1.U01** | *How's it going?* | Greetings, introductions, work | Meet & greet, occupations, office items, countries | Statements with *be*; articles *a/an*; regular plurals; *need/have* |
| **L1.U02** | *Who are they?* | Family, personal relationships | Family members, general relationships | Possessive adjectives; *who/what* questions; negative & yes/no *be* |
| **L1.U03** | *What a beautiful home!* | Homes, rooms, neighborhood | Rooms, furniture, kitchen/house items, neighborhood | Adjective + noun; prepositions of location; *there is/are*; *where + be* |
| **L1.U04** | *Where are you now?* | Dates, communication, transit | Calendar, ways to connect, transportation | *When + be*; prepositions of time; affirmative/negative imperatives |
| **L1.U05** | *Do I need an umbrella?* | Weather, seasons, shopping | Weather, temperature, seasons, clothing items | Regular & irregular plurals; asking about prices |
| **L1.U06** | *What do you like to do?* | Hobbies, music, free time | Music genres, personal interests, free-time activities | Simple present (affirmative, negative, yes/no, *wh-* questions) |
| **L1.U07** | *Are you ready to order?* | Food, beverages, dining out | Food groups, restaurant items, meals | Count/non-count nouns; *some/any*; *can/could* for requests |
| **L1.U08** | *Do you have a reservation?* | Hotels, housing, city places | Hotels, travel reservations, rooms & places in town | *There is/are* questions; *like/want/need* + infinitive; *at/on/in* |
| **L1.U09** | *Is everything OK?* | Devices, everyday activities | Electronics, personal items, daily actions | Possessive nouns; *this/that/these/those*; present continuous; frequency adverbs |
| **L1.U10** | *How was your weekend?* | Past weekend activities | Weekend chores, leisure activities, past time expressions | Simple past of *be* (*was/were*); simple past regular & irregular verbs |

#### Level 2 (`A2` | GSE `30–37`)
| Unit | Title | Topic Themes | Core Vocabulary Focus | Core Grammar Focus |
|---|---|---|---|---|
| **L2.U01** | *What do you do?* | Jobs, commuting, routines | Occupations, commuting, workplace tasks | Review of simple present (*be* & action verbs); yes/no & *wh-* questions |
| **L2.U02** | *Who's that?* | Appearance, personality | Physical appearance, personality adjectives | Descriptive adjectives; modifiers (*very, quite*); *be like* vs *look like* |
| **L2.U03** | *What are you doing today?* | Daily schedules, appointments | Calendar actions, schedules, time expressions | Present continuous (statements/questions) vs simple present |
| **L2.U04** | *Whose phone is this?* | Personal gadgets, property | Tech gadgets, everyday objects, shopping | Possessive pronouns (*mine, yours*); *whose* questions |
| **L2.U05** | *Any plans for the weekend?* | Weekend plans, invitations | Leisure events, invitations, social plans | Present continuous for future arrangements; making/accepting invitations |
| **L2.U06** | *Are you OK?* | Health, remedies, routines | Body parts, illnesses, injuries, home remedies | Adverbs of frequency; *should/shouldn't* for advice |
| **L2.U07** | *How do I get there?* | City transit, directions | Public transport, landmarks, directions | Imperatives for directions; *have to / can* for possibility/necessity |
| **L2.U08** | *How was your vacation?* | Holidays, travel stories | Tourist activities, destinations, weather | Simple past (*was/were* + regular/irregular verbs) in narratives |
| **L2.U09** | *What's for dinner?* | Cooking, groceries, menus | Foods, measurements, cooking verbs, restaurant menus | *How much / How many*; *some/any* review; *would like* |
| **L2.U10** | *Where are you going?* | Life milestones, future goals | Life events, dates, past/future time markers, goals | Simple past questions; *be going to* for future plans |

#### Level 3 (`A2+` -> Canonical `A2` | GSE `34–43`)
| Unit | Title | Topic Themes | Core Vocabulary Focus | Core Grammar Focus |
|---|---|---|---|---|
| **L3.U01** | *What's going on with you?* | Life updates, modern lifestyles | Personal news, life changes, lifestyle phrases | Present continuous review; present perfect for recent changes |
| **L3.U02** | *What do you think?* | Opinions, tech habits | Opinions, digital gadgets, preferences | State vs action verbs; gerunds & infinitives for preferences |
| **L3.U03** | *How was your weekend?* | Feelings, weekend stories | Participial adjectives (*-ed/-ing*), feelings, activities | Simple past vs past continuous (*when/while*); present perfect experiences |
| **L3.U04** | *Would you like something to eat?* | Dining, barbecues, food customs | Lunch/barbecue foods, partitives, containers | Count/non-count (*some/any/no*); quantifiers (*too much/many, enough*) |
| **L3.U05** | *When can we meet?* | Workplace tech, scheduling | Office technology, hardware issues, meeting prep | *Could/should* suggestions; *will/may/might* likelihood; *have to/need to* |
| **L3.U06** | *How's your lunch? / Life Plans* | Dining reviews, changing plans | Cafes/food reviews, career qualifications, personal plans | Future intentions (*be going to, will, present continuous*); certainty |
| **L3.U07** | *Where are you going? / What happened?* | Itineraries, unexpected events | Travel routes, emergencies, safety equipment | Past perfect tense; narrative sequencing structures |
| **L3.U08** | *What are you doing tonight?* | Entertainment, consumer choices | Entertainment plans, shopping, advertising, complaints | Comparative & superlative adjectives/adverbs; *as...as* comparisons |
| **L3.U09** | *Where do you want to meet?* | Landmarks, memories | Meeting spots, childhood habits, milestones | *Used to* and *would* for past habits |
| **L3.U10** | *How long did you work there?* | Work history, rules & advice | Career duration, workplace rules, health advice | Modals of advice & obligation (*should, had better, must, have to*) |

#### Level 4 (`B1` | GSE `41–51`)
| Unit | Title | Topic Themes | Core Vocabulary Focus | Core Grammar Focus |
|---|---|---|---|---|
| **L4.U01** | *What are your favorite things?* | Interests, objects, fashion | Personal interests, accessories, descriptive adjectives | Restrictive relative clauses; adjective order; zero article |
| **L4.U02** | *What is the weather like?* | Climate, extreme weather | Weather phenomena, hazards, environmental impact | Modals of deduction (*must/may/might/could*); present perfect (simple & cont.); *so/such...that* |
| **L4.U03** | *How well do you work together?* | Teamwork, workplace conflict | Workplace problems, communication, conflict resolution | Object complements; making suggestions; imperatives in reported speech |
| **L4.U04** | *How do you relax?* | Leisure, entertainment, media | Ways to connect, movie genres, media habits | *Used to / would*; *so/neither/too/either*; present & past passives |
| **L4.U05** | *What are we eating?* | Cuisine, restaurants, nutrition | Restaurant service, menus, party foods | Tag questions; *would rather / would prefer*; advanced quantifiers |
| **L4.U06** | *How do you stay healthy? / Making a Living* | Wellness, fitness, careers | Fitness, employment terms, professional skills | Gerunds & infinitives as subjects/objects; causatives (*make, have, get, let*) |
| **L4.U07** | *How do you do this? / Innovation* | Processes, tech design | Instructions, breakthroughs, design concepts | Passive voice across tenses; defining & non-defining relative clauses |
| **L4.U08** | *How are you feeling? / Going Places* | Emotions, empathy, travel | Feelings, empathy, tourism impact, navigation | Future time clauses; future continuous & future perfect |
| **L4.U09** | *Can you tell me a story? / Perspectives* | Storytelling, news, viewpoints | Narratives, media reporting, global trends | Reported speech (statements, questions, commands); reporting verbs |
| **L4.U10** | *What will the future bring? / What if?* | Predictions, dilemmas, future | Tech trends, dilemmas, environmental challenges | Second conditional (present/future unreal); noun clauses with *that* |

#### Level 5 (`B1+` -> Canonical `B1` | GSE `48–58`)
| Unit | Title | Topic Themes | Core Vocabulary Focus | Core Grammar Focus |
|---|---|---|---|---|
| **L5.U01** | *How was your trip?* | Weather impacts, wildlife | Bad weather effects (*get soaked/stuck*), animals | *Get* for change & *get*-passive; *so/such*; *though/although/even though* |
| **L5.U02** | *What skills are you looking for?* | Hiring, job qualifications | Career advancement, employee traits, networking | Reported speech; defining relative clauses; *so / therefore* |
| **L5.U03** | *What's going on?* | Cultural events, TV/media | Networking events, TV shows (*finale, spoilers*), lifestyle | Superlative adjectives; negative questions; adverbial intensifiers |
| **L5.U04** | *What should I buy?* | E-commerce, consumer rights | Online shopping, coupon codes, return policies | Embedded *wh-* questions; *think/imagine/wonder* requests; *while/whereas* |
| **L5.U05** | *Do you belong to a gym?* | Fitness, injuries, sleep | Healthy living, symptoms, injuries, sleep habits | Past intentions (*was going to / planning on*); *so/too/neither/either*; future plans |
| **L5.U06** | *Has the criminal been caught?* | Crime, law, forensics | Law enforcement, crime types, legal process | Past perfect; present perfect passive; *do/did* verb substitutes; causatives |
| **L5.U07** | *Did you see what she's wearing?* | Fashion, social image | Clothing details, styles, appearance descriptors | Past modals of deduction (*must/might/couldn't have*); participle clauses |
| **L5.U08** | *Do I need to install something?* | Tech support, software | Software troubleshooting, hardware, digital tools | Second & third unreal conditionals; wishes/regrets (*wish / if only* + past perfect) |
| **L5.U09** | *Are you ready to walk away?* | Negotiations, altruism, choices | Negotiations, conflict, altruism, life decisions | *Have to / had better (not)*; linking verbs + prepositions |
| **L5.U10** | *How's everything?* | Living arrangements, milestones | Life updates, travel, personal milestones, social exchanges | Integrated tense review (past/present/future) & narrative fluency |

#### Level 6 (`B2` | GSE `56–66`)
| Unit | Title | Topic Themes | Core Vocabulary Focus | Core Grammar Focus |
|---|---|---|---|---|
| **L6.U01** | *What have you been watching?* | Movies, TV critique | Describing & analyzing films/TV series | Present perfect continuous; *what*-clauses for emphasis; *by* + gerund |
| **L6.U02** | *What's your return policy?* | Retail, loans, crowdfunding | Return policies, loans, financial agreements | *As long as / providing that / unless*; past unreal conditional; contrast connectives |
| **L6.U03** | *Have you seen a doctor?* | Healthcare, medical research | Flu symptoms (*nauseous, fatigued*), injuries, treatments | *If I were you*; past modals of advice/regret; reporting advice; *not only...but also* |
| **L6.U04** | *Are you doing anything special?* | Outdoors, park rules, nature | Park regulations, outdoor adventures (*snorkel, raft*) | *Be supposed to*; future continuous; reduced restrictive relative clauses; future time clauses |
| **L6.U05** | *What seems to be the problem?* | Tech troubleshooting | Tech failures (*frozen, log-in failed*), tech support | Past perfect continuous; *need* + gerund/passive infinitive; cause/effect clauses |
| **L6.U06** | *Where was it made?* | Craft, manufacturing, music | Materials, decorative objects, musical terms | Present/past passive review; restrictive vs non-restrictive relative clauses; general truths |
| **L6.U07** | *When do you fly out? / How was your trip?* | Air travel, ecotourism | Flight/transit (*terminal, connections*), ecotourism | Comparative adjectives/adverbs + intensifiers; past perfect with *by the time / once* |
| **L6.U08** | *How have you been?* | Social behavior, conflict | Interpersonal conflict, apologies, emotional states | Perfect modals (*should/could/might/must have*); *wish / if only* |
| **L6.U09** | *Would you mind helping me?* | Project workflow, requests | Writing/project stages (*brainstorm, revise*), workplace ops | *Would/Do you mind*; modals with passive (*can be done / should be finished*) |
| **L6.U10** | *Has the city changed?* | Urban change, landmarks | Urban development (*renovate, tear down, landmark*) | Emphatic *do/did*; past perfect with time clauses; comment relative clauses |

#### Level 7 (`B2+` -> Canonical `B2` | GSE `64–75`)
*(Note: Regional printings of StartUp 7 occasionally reorder Units 2–10; all 10 canonical Level 7 unit themes are seeded with explicit `unitNumber`, `title`, and `cefrLevel`.)*

| Unit | Title | Topic Themes | Core Vocabulary Focus | Core Grammar Focus |
|---|---|---|---|---|
| **L7.U01** | *What's over there?* | Space, urban exploration, travel | Travel planning, space exploration, urban exploration | Present perfect vs simple past; indefinite pronouns; types of adverbs |
| **L7.U02** | *What's your superpower?* | Human potential, optimization | Superpowers, tech optimization, persistence (*rage to master*) | Present & future real/unreal conditionals; modals of possibility/deduction |
| **L7.U03** | *How'd you come up with that?* | Genius, inventions, discoveries | Accomplishments, inventions, phrasal verbs (*ran into, pass up*) | Verb + gerund vs infinitive; verb + object + infinitive; past perfect continuous |
| **L7.U04** | *Are you an animal person?* | Animal behavior, unusual traits | Unusual phenomena, animal behavior, emotions | Passive voice nuances; descriptive clauses & modifiers; narrative cohesion |
| **L7.U05** | *Is this going to work? / What is it worth?* | Entrepreneurship, valuation | Starting a business, entrepreneurship, financial value | Future forms & hypothetical business outcomes; complex clauses |
| **L7.U06** | *Can I have a raise?* | Compensation, workplace negotiation | Salaries, benefits, compensation, financial negotiation | Modals & expressions of probability/certainty (*likely to, doubtful that*); causatives |
| **L7.U07** | *What are you going to do about it?* | Social advocacy, change | Social action, civic issues, personal responsibility | Unreal conditionals; advanced adverbial clauses & modifiers |
| **L7.U08** | *What's our story?* | Marketing, branding, ethics | Product launch, brand strategy, green products, PR | Impersonal/passive reporting structures (*It is known that... / reported to have...*) |
| **L7.U09** | *Do you follow any sports?* | Athletics, performance, risk | Sports industry, athletic performance, risk idioms | Complex subordination & advanced discourse markers |
| **L7.U10** | *Remember when?* | Life milestones, retrospection | Milestones, memories, turning points, speculation | Mixed narrative tense sequences (past perfect continuous + simple past) |

#### Level 8 (`C1` | GSE `73–84+`)
| Unit | Title | Topic Themes | Core Vocabulary Focus | Core Grammar Focus |
|---|---|---|---|---|
| **L8.U01** | *Do you accept the challenge?* | Performance, drive, global issues | Achievement, initiative, oversight, 30-day challenges | Noun clauses (subject/object/complement); advanced future; preparatory *it/here/there* |
| **L8.U02** | *Are you a member?* | Stereotypes, fandom, communities | Stereotypes, fandom, bias (*correlate, trigger, replicate*) | Passive (agent vs no agent); causative verbs; active vs passive reporting |
| **L8.U03** | *How do you explain that?* | Mysteries, unexplained events | Urban legends, mysteries, investigation | Past modals of speculation & expectation; passive modals; emphatic inversion |
| **L8.U04** | *Is it art?* | Street art, AI in art, creativity | Visual arts, street art, murals, AI art, improvisation | Substitution (*so/not*); phrasal verbs; past perfect (simple & cont.); subjunctive |
| **L8.U05** | *Say that again?* | Nuanced language, diplomacy | Slang, cultural communication (*cringeworthy, solidarity*) | Subjunctive mood; embedded yes/no & *wh-* questions; hedging devices |
| **L8.U06** | *What are they hiding?* | Privacy, ethics, financial crime | Financial crime, secrecy (*bribery, scandal, cover-up*) | Past modals of deduction; complex passive reporting structures |
| **L8.U07** | *So you think we should break up?* | Consumption, resources, tough choices | Resource management (*outweigh, mitigate, debris, viable*) | Concessive clauses; contrast linkers; mixed & inverted conditionals |
| **L8.U08** | *Get it?* | Humor, sociology, evolution | Humor, evolution, social bonding (*dominate, exclude*) | Cause & effect in participial phrases; relative clauses with quantifiers |
| **L8.U09** | *Can we talk about this?* | Conflict resolution, negotiation | Negotiations, competition, sensitive discussions | Modals of probability/certainty; softening opinions & commentary clauses |
| **L8.U10** | *How do you feel?* | Emotional intelligence, life events | Grief, compassion, resilience (*heartbroken, uplifting, savor*) | Psychological/emotional clause structures; advanced narrative cohesion |

### 6.4 Cambridge A2 Key (KET) 3-Paper / 14-Part Structure & 0–5 Rubrics

| Paper | Duration | Parts | Questions | Raw Marks | Official Weight | App Policy |
|---|---|---|---|---|---|---|
| **Paper 1: Reading & Writing** | `60 min` | **7 parts** (R: 1–5, W: 6–7) | **32 Qs** (R: 30, W: 2) | `60` (R: 30, W: 30) | `50%` (R: 25%, W: 25%) | Reading = `1` mark/Q; Writing = `15` marks/task |
| **Paper 2: Listening** | `~30 min` | **5 parts** | **25 Qs** | `25` | `25%` | **All clips heard TWICE (`maxPlays = 2` in exam mode)** |
| **Paper 3: Speaking** | `8–10 min` | **2 parts** (Interview + Discussion) | Dialogue turns | `45` (scaled to 25%) | `25%` | Solo AI dialogue mode uses **4 turns** at A1–A2 |
| **Total** | `~1h 40m` | **14 parts** *(12 R&W/L + 2 S)* | **57 items + 2 Speaking parts** | `130` raw | **100%** *(25%/skill in 4-skill exam)* | Normalized to `0–100` + Cambridge Scale bands |

**0–5 Assessment Scales:**
- **Writing (0–5 whole numbers)**: A2 KET uses `Content` + `Organisation` + `Language` (`15` marks/task); B1–C1 adds `Communicative Achievement` (`20` marks normalized to `0–100`).
- **Speaking (0–5, half-marks `0.5` allowed)**: Assessor criteria `Grammar & Vocabulary`, `Pronunciation`, `Interactive Communication` (plus `Discourse Management` at B1–C1), and Interlocutor `Global Achievement`.
- **Cambridge A2 Key Scale**: `140–150` Grade A (`B1`), `133–139` Grade B (`A2`), `120–132` Grade C (`A2`), `100–119` (`A1`), `82–99` (`Below A1`).

### 6.5 CEFR A1–C1 Scaling Matrix & Speaking Q&A Turn Budgets

| Dimension | **A1** *(Movers / SU1)* | **A2** *(KET / SU2–3)* | **B1** *(Preliminary / SU4–5)* | **B2** *(First / SU6–7)* | **C1** *(Advanced / SU8)* |
|---|---|---|---|---|---|
| **Reading Passage Length** | `80–150` words | `150–300` words | `300–500` words | `550–750` words | `750–1,000` words |
| **Reading/Use of English Types** | Matching, Yes/No, 3-opt MCQ, bank cloze | 3-opt MCQ, 3-text matching, MC cloze, open cloze (1 word) | 4-opt MCQ, matching, gapped text, MC/open cloze | + Word Formation, Key Word Transformation | + Cross-text matching, Word Formation, Key Word Transformation |
| **Writing Word Targets** | Min `15` (target `15–25`) | Email min `25`; Story min `35` | Min `80` (target `100`, max `140`) | Min `140` (target `140–190`, max `240`) | Min `220` (target `220–260`, max `320`) |
| **Listening Audio Length & Replays** | `30–60s` (`maxPlays=2` exam) | `45–90s` (`maxPlays=2` exam) | `60–120s` (`maxPlays=2` exam) | `90–180s` (`maxPlays=2` exam) | `120–240s` (`maxPlays=2` exam) |
| **Speaking Q&A Dialogue Turns** | **4 turns** | **4 turns** | **5 turns** | **5 turns** | **6 turns** |

### 6.6 Deterministic Suggested Exam Duration Formula

`suggestedMinutes = clamp(ceil(qR * rPerQ[cefr] + qL * lPerQ[cefr] + qW * wPerTask[cefr] + qS * sPerTask[cefr]), 5, 240)`

- `rPerQ`: `A1=1.0, A2=1.25, B1=1.5, B2=1.75, C1=2.0`
- `lPerQ`: `A1=1.2, A2=1.5, B1=1.75, B2=2.0, C1=2.25`
- `wPerTask`: `A1=10, A2=15, B1=22, B2=35, C1=45`
- `sPerTask`: `A1=6, A2=8, B1=10, B2=12, C1=15`

Example: A2 4-Skill Quick Exam (`10 R + 5 L + 1 W + 1 S`) = `ceil(12.5 + 7.5 + 15 + 8) = 43 minutes`. Custom overrides outside `5..240` return `400 ProblemDetails`.

---

## 7. Canonical Syllabus Formats, Shuffling & Sample Templates

### 7.1 Supported Formats (`.json`, `.md`, `.csv`) & Validation Rules

- **Max Payload**: `2 MB` (`2,097,152` bytes), UTF-8.
- **Modes**: `question_bank` (explicit `questions[]`), `outline_only` (`objectives[]` + `questions: []`, synthesized via AI/Mock AI), and `hybrid`.
- **Required Fields**: `title` (`3..150` chars), `cefrLevel` (`A1|A2|B1|B2|C1`), optional `recommendedDurationMinutes` (`5..240`), and `units[]` (`>= 1` unit with unique `unitCode`, non-empty `topic`, and `questions.length >= 1` OR `objectives.length >= 1`).
- **Question Validation**: `skill` (`listening|reading|writing|speaking`), `type` (`mcq|multiple_matching|mc_cloze|open_cloze|word_formation|key_word_transformation|gap_fill|matching|guided_email|story|essay|article|report|review|proposal|monologue|dialogue_qa`), non-empty `prompt`, `mcq`/`mc_cloze` require `2..6` options + valid `0 <= correctOptionIndex < options.length`, cloze/gap types require `acceptedAnswers.length >= 1`.

### 7.2 Durstenfeld / Fisher-Yates Shuffling & MCQ Index Remapping

```csharp
var rng = seed.HasValue ? new Random(seed.Value) : Random.Shared;
for (int i = items.Count - 1; i > 0; i--)
{
    int j = rng.Next(0, i + 1);
    (items[i], items[j]) = (items[j], items[i]);
}
```

- **Question Shuffling (`shuffleQuestions = true`)**: Single-skill/mixed exams shuffle the full list; 4-skill combined exams keep section order (`Listening -> Reading -> Writing -> Speaking`) and Fisher-Yates shuffle **within each skill section** (preserving contiguous `audioGroupId` blocks).
- **MCQ Option Shuffling (`shuffleOptions = true`)**: Pairs `(optionText, isCorrect: idx == originalCorrectOptionIndex)`, runs Fisher-Yates on the pairs, and emits `newCorrectOptionIndex = shuffled.FindIndex(x => x.isCorrect)`. **Invariant**: `shuffledOptions[newCorrectOptionIndex] == originalOptions[originalCorrectOptionIndex]`.

### 7.3 Ready-to-Use Sample Syllabus Templates

All 6 templates below are pre-seeded / exposed in `/syllabus` ("View Sample", "Use Sample", "Download Sample"):

#### Template A1: Cambridge A2 Key (KET) Sample Mock — JSON (`.json`)
```json
{
  "title": "Cambridge A2 Key (KET) Sample Mock",
  "cefrLevel": "A2",
  "recommendedDurationMinutes": 45,
  "units": [
    {
      "unitCode": "KET-P1-R",
      "topic": "Everyday Notices, Cloze & Comprehension",
      "objectives": [
        "Understand short real-world notices and messages (Part 1)",
        "Select A2 vocabulary in factual cloze texts (Part 4)",
        "Complete 1-word grammar gaps in emails (Part 5)"
      ],
      "questions": [
        {
          "questionId": "KET-R1-01",
          "skill": "reading",
          "type": "mcq",
          "prompt": "Notice: 'LIBRARY CLOSED ON FRIDAY FOR CLEANING. RETURN BOOKS IN THE BOX OUTSIDE.' What should students do on Friday?",
          "options": [
            "Leave their books in the outside box",
            "Wait until Monday to return books",
            "Go inside the library to clean"
          ],
          "correctOptionIndex": 0,
          "explanation": "The notice explicitly instructs returning books in the box outside on Friday."
        },
        {
          "questionId": "KET-R4-01",
          "skill": "reading",
          "type": "mc_cloze",
          "prompt": "The museum is very ___ with tourists during the summer holidays.",
          "options": ["popular", "heavy", "careful"],
          "correctOptionIndex": 0,
          "explanation": "'Popular with' is the standard A2 collocation meaning liked by many people."
        },
        {
          "questionId": "KET-R5-01",
          "skill": "reading",
          "type": "open_cloze",
          "prompt": "Hi Sam, thanks ___ inviting me to your birthday picnic next Saturday!",
          "acceptedAnswers": ["for"],
          "explanation": "The verb 'thank' takes the preposition 'for' before a gerund."
        }
      ]
    },
    {
      "unitCode": "KET-P1-W",
      "topic": "Guided Email & Picture Story (Parts 6-7)",
      "objectives": ["Write a 25+ word email responding to 3 prompts"],
      "questions": [
        {
          "questionId": "KET-W6-01",
          "skill": "writing",
          "type": "guided_email",
          "prompt": "Write an email (25-35 words) to your friend Alex: say what time you want to meet tomorrow, where to meet, and what to bring.",
          "minWords": 25,
          "maxWords": 60
        }
      ]
    },
    {
      "unitCode": "KET-P2-L",
      "topic": "Everyday Dialogues & Form Completion",
      "objectives": ["Extract key facts from short dialogues (Part 1)"],
      "questions": [
        {
          "questionId": "KET-L1-01",
          "skill": "listening",
          "type": "mcq",
          "audioScript": "Woman: Did you take the train to work today, Ben? Man: No, the station was crowded, so I rode my bike instead.",
          "prompt": "How did Ben travel to work today?",
          "options": ["By bicycle", "By train", "By bus"],
          "correctOptionIndex": 0,
          "explanation": "Ben says he rode his bike instead of taking the train."
        }
      ]
    },
    {
      "unitCode": "KET-P3-S",
      "topic": "Personal Interview & Hobbies Discussion",
      "objectives": ["Answer everyday personal questions across 4 interactive turns"],
      "questions": [
        {
          "questionId": "KET-S1-01",
          "skill": "speaking",
          "type": "dialogue_qa",
          "prompt": "Let's talk about your free time. What hobbies do you enjoy on weekends, and why?",
          "dialogueTurns": 4
        }
      ]
    }
  ]
}
```

#### Template A2: Cambridge A2 Key (KET) Sample Mock — Markdown (`.md`)
```markdown
---
title: Cambridge A2 Key (KET) Sample Mock
cefrLevel: A2
recommendedDurationMinutes: 45
---

## Unit KET-P1-R: Everyday Notices, Cloze & Comprehension
Objectives:
- Understand short real-world notices and messages (Part 1)
- Complete 1-word grammar gaps in emails (Part 5)

### Question KET-R1-01
- skill: reading
- type: mcq
- prompt: Notice: 'SWIMMING POOL OPENS AT 7 AM ON WEEKENDS.' When can you swim on Sunday?
- options:
  - * From 7:00 AM
  - Only in the afternoon
  - Never on Sundays
- explanation: Weekends include Saturday and Sunday, opening at 7 AM.

### Question KET-R5-01
- skill: reading
- type: open_cloze
- prompt: I usually go to school ___ bus because it is fast.
- acceptedAnswers: by
- explanation: Transport means without an article use 'by' (by bus).

## Unit KET-P1-W: Guided Email (Part 6)
Objectives:
- Write a 25+ word email responding to a friend

### Question KET-W6-01
- skill: writing
- type: guided_email
- minWords: 25
- prompt: Write an email (25-35 words) to your friend Sam inviting them to a movie this weekend.
```

#### Template A3: Cambridge A2 Key (KET) Sample Mock — CSV (`.csv`)
```csv
title,cefrLevel,recommendedDurationMinutes,unitCode,topic,objectives,questionId,skill,type,prompt,options,correctOptionIndex,acceptedAnswers,minWords,explanation
Cambridge A2 Key (KET) Sample Mock,A2,45,KET-P1-R,Everyday Notices & Cloze,Understand signs;Use A2 grammar,KET-R1-01,reading,mcq,"Sign: 'NO FOOD OR DRINK IN THIS ROOM.' Where can you see this sign?","In a computer lab|At a restaurant|In a supermarket",0,,,"Food and drink are banned in labs or libraries, not restaurants."
Cambridge A2 Key (KET) Sample Mock,A2,45,KET-P1-R,Everyday Notices & Cloze,Understand signs;Use A2 grammar,KET-R5-01,reading,open_cloze,"There ___ three bedrooms in my new apartment.",,,"are",,"Plural noun 'three bedrooms' requires 'are'."
Cambridge A2 Key (KET) Sample Mock,A2,45,KET-P1-W,Guided Email,Write 25+ word email,KET-W6-01,writing,guided_email,"Write a 25-35 word email to your cousin about your favorite hobby.",,,,25,"Assessed on Content, Organisation, and Language (0-5)."
```

#### Template B1: StartUp Multi-Level Hybrid — JSON (`.json`)
```json
{
  "title": "StartUp 2 & 4 Cross-Level Travel & Workplace Review",
  "cefrLevel": "B1",
  "recommendedDurationMinutes": 35,
  "units": [
    {
      "unitCode": "SU2-U08",
      "topic": "How was your vacation? (StartUp 2 - A2)",
      "objectives": ["Simple past regular and irregular verbs", "Travel and holiday vocabulary"],
      "questions": [
        {
          "questionId": "SU2-U08-01",
          "skill": "reading",
          "type": "mcq",
          "prompt": "Last summer we ___ to Da Nang by train and stayed near the beach.",
          "options": ["traveled", "traveling", "travels"],
          "correctOptionIndex": 0,
          "explanation": "'Last summer' indicates completed past time, requiring past simple 'traveled'."
        }
      ]
    },
    {
      "unitCode": "SU4-U03",
      "topic": "How well do you work together? (StartUp 4 - B1)",
      "objectives": ["Workplace conflict resolution vocabulary", "Making polite suggestions and reporting imperatives"],
      "targetQuestionCount": 3,
      "questions": []
    }
  ]
}
```

#### Template B2: StartUp Multi-Level Outline-Only — Markdown (`.md`)
```markdown
---
title: StartUp Levels 1-8 Topic Outline Sample
cefrLevel: B1
recommendedDurationMinutes: 30
---

## Unit SU4-U01: What are your favorite things? (StartUp 4 - B1)
Objectives:
- Restrictive relative clauses (who, which, that)
- Describing personal interests and objects

## Unit SU4-U02: What is the weather like? (StartUp 4 - B1)
Objectives:
- Modals for conclusions (must, may, might, could)
- Cause and effect with so/such...that
```

#### Template B3: StartUp Multi-Level Sample — CSV (`.csv`)
```csv
title,cefrLevel,recommendedDurationMinutes,unitCode,topic,objectives,questionId,skill,type,prompt,options,correctOptionIndex,acceptedAnswers,minWords,explanation
StartUp Multi-Level Review,B1,30,SU4-U01,What are your favorite things?,Restrictive relative clauses;Personal interests,SU4-U01-01,reading,mcq,"The camera ___ I bought last week takes crystal-clear photos.","which|who|where",0,,,"Use 'which' (or 'that') for objects like 'camera'."
StartUp Multi-Level Review,B1,30,SU4-U02,What is the weather like?,Modals of deduction;Extreme weather,SU4-U02-01,reading,open_cloze,"The streets are completely flooded; it ___ have rained heavily all night.",,,"must",,"Use 'must have + past participle' for strong logical deduction about the past."
StartUp Multi-Level Review,B1,30,SU4-U03,How well do you work together?,Teamwork;Conflict resolution,SU4-U03-01,speaking,dialogue_qa,"Describe a time you solved a problem in a team. What did you suggest?",,,,,"5-turn B1 conversational Q&A dialogue."
```
