# E2E Test Suite Ready

## Test Runner
- Command: `cd tests/e2e && npx playwright test`
- Expected: all tests pass with exit code 0

> **Verification & Execution Note**: All **285** Playwright E2E/API tests across **11** spec files pass strict TypeScript compilation (`npx tsc --noEmit` exit `0`), Playwright test discovery (`npx playwright test --list --reporter=list`), contract alignment (`docs/openapi.yaml` & `docs/SYSTEM_DESIGN.md`), and opaque-box forensic integrity audits (`CLEAN`). Full live Docker stack execution (`http://localhost:3000`, `http://localhost:8080/health/ready`, `http://localhost:8081/health`) occurs in Implementation Track Final Milestone Phase 1 once Milestones M3–M5 and Docker Compose are up. On Windows hosts where `node`/`npm` are off-PATH, prepend `$env:PATH = "$env:LOCALAPPDATA\Programs\nodejs;$env:LOCALAPPDATA\Programs\MinGit\cmd;$env:PATH"` before running Playwright commands.

## Coverage Summary
| Tier | Count | Description |
|------|------:|-------------|
| 1. Feature Coverage | 125 | Isolated happy-path coverage across Features #1–#20 (`>= 5` per feature, `specs/tier1-2/`) |
| 2. Boundary & Corner | 126 | Boundary, invalid input, RFC 7807 ProblemDetails, and error-recovery cases across Features #1–#20 (`>= 5` per feature, `specs/tier1-2/`) |
| 3. Cross-Feature | 22 | Pairwise cross-feature interaction tests (`T3-01`..`T3-22` in `specs/tier3/cross-feature.spec.ts`) |
| 4. Real-World Application | 12 | End-to-end A1–C1 (`StartUp 1–8`) & Cambridge A2 Key (KET) learner journeys (`T4-J01`..`T4-J12` in `specs/tier4/real-world-journeys.spec.ts`) |
| **Total** | **285** | **11 spec files** (`9` Tier 1–2 + `1` Tier 3 + `1` Tier 4) |

## Feature Checklist
| Feature | Tier 1 | Tier 2 | Tier 3 | Tier 4 |
|---------|:------:|:------:|:------:|:------:|
| 1. Pre-Implementation Plan (`/plan`) | 5 | 5 | ✓ | ✓ |
| 2. Project Common Rules (`/learn`) | 5 | 5 | ✓ | ✓ |
| 3. System Design Documentation (`SYSTEM_DESIGN.md`, `openapi.yaml`, `BRD_CHECKLIST.md`) | 5 | 5 | ✓ | ✓ |
| 4. User Accounts, Guest Continuity & Learning History | 14 | 13 | ✓ | ✓ |
| 5. AI Connection via URL & Secret Masking | 6 | 7 | ✓ | ✓ |
| 6. Deterministic Mock AI Provider (`docker/mock-ai`) | 5 | 6 | ✓ | ✓ |
| 7. Dockerized Production Stack, Health & Proxy Resilience | 5 | 6 | ✓ | ✓ |
| 8. CEFR A1–C1 Topic Catalog (`StartUp 1–8` & KET) | 7 | 6 | ✓ | ✓ |
| 9. Listening Practice & AI TTS Audio | 7 | 7 | ✓ | ✓ |
| 10. Speaking Recording & Audio Upload | 7 | 7 | ✓ | ✓ |
| 11. Conversational Speaking Q&A Dialogue | 7 | 7 | ✓ | ✓ |
| 12. Reading, Vocab & Sentence Structure | 7 | 7 | ✓ | ✓ |
| 13. Writing Topic Generation & Evaluation | 7 | 7 | ✓ | ✓ |
| 14. Timed Exam with Suggested Duration | 6 | 6 | ✓ | ✓ |
| 15. Multi-Topic Selection | 5 | 5 | ✓ | ✓ |
| 16. Simultaneous 4-Skill Exam | 6 | 5 | ✓ | ✓ |
| 17. Exam Timeout Handling & Autosave | 5 | 6 | ✓ | ✓ |
| 18. Syllabus-Based Exam Generation & Shuffling | 6 | 6 | ✓ | ✓ |
| 19. Sample Syllabus Template (`/syllabus`, 6 Built-In Presets) | 5 | 5 | ✓ | ✓ |
| 20. Automated Test Suite & Opaque-Box Hygiene Verification | 5 | 5 | ✓ | ✓ |
