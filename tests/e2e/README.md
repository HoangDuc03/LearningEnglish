# AI English Learning Web Platform — E2E Test Suite (`tests/e2e`)

Opaque-box, requirement-driven Playwright TypeScript end-to-end and REST API contract test suite for the AI English Learning Web Platform (CEFR A1–C1, *StartUp 1–8*, and *Cambridge A2 Key (KET)*).

## Prerequisites

- **Node.js LTS** (`>= 20.x`) and **npm** (if `node`/`npm` are not on `PATH` on Windows, prepend `C:\Users\Duchm\AppData\Local\Programs\nodejs` to `$env:PATH` in PowerShell)
- **Running application stack** (Frontend via Nginx on `:3000`, Backend API on `/api` or `:8080`, PostgreSQL, and `mock-ai` HTTP service on `:8081`)

## Installation

Install dependencies and the Playwright Chromium browser binary in user space (do **not** pass `--with-deps` on Windows or non-root Linux environments where OS-level package managers are unnecessary):

```bash
cd tests/e2e
npm ci
npx playwright install chromium
```

If no `package-lock.json` exists yet, run `npm install` instead of `npm ci`. On Windows, if `node`/`npm`/`npx` are not on `PATH`, prepend `C:\Users\Duchm\AppData\Local\Programs\nodejs` to `$env:PATH` first.

## Available Scripts

| Script | Command | Description |
|---|---|---|
| `npm run typecheck` | `tsc --noEmit` | Strict TypeScript type checking across config, helpers, and specs |
| `npm run test:list` | `playwright test --list` | Discover and validate all Playwright test specs without running them |
| `npm test` | `playwright test` | Execute the full E2E test suite (Tiers 1–4) |
| `npm run test:tier1-2` | `playwright test specs/tier1-2` | Run Tier 1 (happy-path) and Tier 2 (boundary/error) feature specs |
| `npm run test:tier3` | `playwright test specs/tier3` | Run Tier 3 pairwise cross-feature combination specs |
| `npm run test:tier4` | `playwright test specs/tier4` | Run Tier 4 real-world A1–C1 & Cambridge KET learner journeys |
| `npm run report` | `playwright show-report` | Open the generated HTML test report (`playwright-report/`) |

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `E2E_BASE_URL` | `http://localhost:3000` | Public browser entry URL (Frontend / Nginx reverse proxy) |
| `E2E_API_URL` | `${E2E_BASE_URL}` (`http://localhost:3000`) | API base URL (`http://localhost:3000/api` or `http://localhost:8080`; trailing `/api` is normalized automatically to avoid `/api/api/*`) |
| `E2E_HEALTH_URL` | Derived from `apiOrigin` | Base URL for `/health/live` and `/health/ready` probes (override with `http://localhost:8080` if Nginx only proxies `/api/*`) |
| `E2E_MOCK_AI_URL` | `http://mock-ai:8081/v1` | AI Provider URL saved into backend AI config (must be reachable from inside the backend container) |
| `E2E_MOCK_AI_HOST_URL` | `http://localhost:8081/v1` (or `E2E_MOCK_AI_URL` if localhost) | Mock-AI URL reachable directly from the Playwright host runner for `/chat/completions`, `/audio/transcriptions`, `/audio/speech` probes |
| `E2E_REPO_ROOT` | `../..` relative to `tests/e2e` | Workspace root path for verifying governance/design artifacts (`docs/PLAN.md`, `docs/LEARN.md`, `docs/SYSTEM_DESIGN.md`, `docs/openapi.yaml`, `docs/BRD_CHECKLIST.md`) |
| `E2E_BROWSER_CHANNEL` | *(unset — uses Playwright Chromium)* | Optional browser channel fallback (e.g., `chrome` or `msedge`) when running on hosts without downloaded Playwright Chromium |

## Fixture Inventory

### Audio Fixtures (`fixtures/audio/`)
- `sample-speech.wav` — Genuine 16 kHz mono 16-bit PCM RIFF/WAVE file (440 Hz sine wave, 32,044 bytes) used for valid WAV uploads and Chromium `--use-file-for-fake-audio-capture`.
- `sample-speech.mp3` — Genuine MPEG-1 Layer III stream (20 frames × 417 bytes = 8,340 bytes, `0xFF 0xFB 0x90 0xC4` frame sync) for valid `.mp3` upload tests.
- `empty.wav` — Exact 0-byte boundary file for empty-upload rejection (`400`/`422`).
- `spoofed-text.mp3` — Plain UTF-8 ASCII text saved with `.mp3` extension for magic-byte spoofing rejection (`400`/`415`/`422`).

### Syllabus Fixtures (`fixtures/syllabi/`)
- `ket-sample.json` — Canonical Cambridge A2 Key (KET) & StartUp 2 question-bank JSON syllabus covering reading, listening (with `audioScript`), writing, and speaking (`dialogue_qa` with `dialogueTurns: 4`), including `questionId` on every item and >=3 MCQ options for shuffle verification.
- `startup-outline.md` — Outline-only Markdown syllabus for StartUp 7 (CEFR B2) using canonical YAML frontmatter (`---`) and `## Unit ...` / `Objectives:` syntax without pre-written questions.
- `mixed-bank.csv` — Valid 15-column RFC 4180 CSV question bank spanning StartUp 2–4 (A2–B1) with `title`, `cefrLevel`, `recommendedDurationMinutes`, `objectives`, `questionId`, and `monologue` speaking item.
- `malformed.json` — Deliberately broken JSON syntax for parser error handling tests.
- `missing-fields.csv` — Canonical 15-column CSV with valid top-level metadata and intentional row-level schema/field violations (empty `prompt`, `invalid_skill`, out-of-range `correctOptionIndex`) for line-level validation error tests.

## Opaque-Box Isolation Rules

1. **Zero internal coupling**: Tests and helpers must NEVER import from `src/backend/` or `src/frontend/`, inspect C#/React source internals, or connect directly to PostgreSQL.
2. **Public contracts only**: All setup, execution, and assertions go strictly through the Playwright Chromium browser UI, public REST endpoints (`/api/*`, `/health/*`), and the external AI-via-URL endpoints (`/v1/*`).
3. **Per-test user isolation**: Every test uses unique generated `@example.test` accounts or guest sessions (`helpers/auth.ts`, `helpers/env.ts`) so concurrent and repeated runs never collide.
4. **Resilient accessible locators**: `helpers/selectors.ts` uses ARIA roles, labels, and visible text rather than internal CSS class names.
5. **Contract sync**: Endpoint DTOs in `helpers/api-client.ts`, routes/selectors in `helpers/selectors.ts`, AI helpers in `helpers/ai-config.ts`, and syllabus fixtures in `fixtures/syllabi/*` are synced 1:1 with `docs/SYSTEM_DESIGN.md`, `docs/LEARN.md`, and `docs/openapi.yaml` (E2E-M1b).
