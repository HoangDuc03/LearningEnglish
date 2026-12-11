# Independent BRD & Curriculum Traceability Checklist

**Verification Scope:** 1:1 independent traceability audit of `c:\Users\Duchm\Documents\WEB\BRD.txt` (`BRD-01`..`BRD-16`), `ORIGINAL_REQUEST.md` (`REQ-01`..`REQ-14`), Pearson `StartUp 1`–`8` (80 units), and Cambridge English A2 Key (KET) across M1 design deliverables (`docs/PLAN.md`, `docs/LEARN.md`, `docs/SYSTEM_DESIGN.md`, `docs/openapi.yaml`, `README.md`).

---

## 1. 1:1 `BRD.txt` Clause Traceability (`BRD-01`..`BRD-16`)

| ID | `BRD.txt` Line & Verbatim Clause | Target Verification Evidence in M1 Docs | Implementation Milestone | M1 Status |
|---|---|---|---|---|
| **BRD-01** | L2: `+ Fontend: React` | `PLAN.md` §1.1, §2 (`2.6`, `3.4`, `4.4`, `5.3`); `LEARN.md` §1 (`§1.1`–`§1.5`); `SYSTEM_DESIGN.md` §1.1, §5; `README.md` §1 | M2–M5 (`src/frontend/`) | **PASS** |
| **BRD-02** | L3: `+ Backend: C#` | `PLAN.md` §1.1, §2 (`2.1`–`2.4`, `3.1`–`3.3`, `4.1`–`4.3`); `LEARN.md` §2 (`§2.1`–`§2.5`); `SYSTEM_DESIGN.md` §1.1, §3; `openapi.yaml` | M2–M5 (`src/backend/`) | **PASS** |
| **BRD-03** | L4: `+ Cơ sở dữ liệu: postgresql` | `PLAN.md` §1.1, §2 (`2.2`); `LEARN.md` §3 (`§3.1`–`§3.3`); `SYSTEM_DESIGN.md` §2 (`§2.1` ERD & `§2.2` 12-table DDL) | M2 (`EnglishAi.Infrastructure`) | **PASS** |
| **BRD-04** | L5: `+ Triển khai trên máy chủ: Docker` | `PLAN.md` §1.1, §2 (`5.1`); `LEARN.md` §4 (`§4.1`–`§4.4`); `SYSTEM_DESIGN.md` §1.2; `README.md` §4 | M2, M5 (`docker-compose.yml`) | **PASS** |
| **BRD-05** | L7: `Tạo 1 trang web học tiếng anh áp dụng AI (sử dụng kết nối AI qua URL).` | `PLAN.md` §2 (`2.4`, `2.5`); `LEARN.md` §2.4, §5.1, §5.2; `SYSTEM_DESIGN.md` §1.3, §2.2 (`ai_provider_configs`), §3.2, §4; `openapi.yaml` `/api/ai-config*` | M2 (`OpenAiCompatibleGateway`, Settings UI) | **PASS** |
| **BRD-06** | L10: `Ôn tập 4 kĩ năng trong tiếng anh: Nghe, nói, đọc , viết theo các chủ đề từ A1 -> C1` | `PLAN.md` §1.2, §2 (`2.2`, `3.1`–`3.4`); `LEARN.md` §5.3, §6; `SYSTEM_DESIGN.md` §2.2 (`curriculum_topics`), §3.3, §6; `openapi.yaml` `/api/curriculum/topics` | M2 (Seed), M3 (4 Skills) | **PASS** |
| **BRD-07** | L11: `Nghe: Nếu có thể có thể triển khai các file nghe do AI tự tổng hợp` | `PLAN.md` §2 (`3.1`); `LEARN.md` §5.4; `SYSTEM_DESIGN.md` §2.2 (`media_assets`), §3.3 (`/api/media/audio/{assetId}`), §3.4, §4.2 (#1), §5.2; `openapi.yaml` `/api/practice/listening/*` | M3 (Listening + TTS) | **PASS** |
| **BRD-08** | L12: `Nói: Cho phép ghi âm trực tiếp trên web hoặc cho phép tải file ghi âm lên. Qua đánh giá và cho nhận xét, lưu ý cần cải thiện.` | `PLAN.md` §2 (`3.2`, `3.4`); `LEARN.md` §1.4, §2.5, §5.5; `SYSTEM_DESIGN.md` §3.4, §4.2 (#2), §5.2; `openapi.yaml` `/api/practice/speaking/evaluate` | M3 (Speaking Monologue) | **PASS** |
| **BRD-09** | L13: `Đọc: Tạo các bài kiểm tra theo chủ đề. Bên cạnh đó có các bài để kiểm tra Từ vựng, cấu trúc câu ,...` | `PLAN.md` §2 (`3.3`); `LEARN.md` §5.6; `SYSTEM_DESIGN.md` §2.2 (`question_bank.sub_mode`), §3.4, §4.2 (#4), §5.2; `openapi.yaml` `/api/practice/reading/generate` (`Comprehension\|Vocabulary\|SentenceStructure`) | M3 (Reading/Vocab/Structure) | **PASS** |
| **BRD-10** | L13: `Có đưa đánh giá cuối bài và nhận xét từng câu trả lời.` | `PLAN.md` §2 (`3.3`, `5.2`); `LEARN.md` §5.6; `SYSTEM_DESIGN.md` §3.4 (`perQuestionFeedback[]`, `overallFeedback`), §4.2 (#4); `openapi.yaml` `/api/practice/reading/{sessionId}/submit` | M3 (Reading Feedback) | **PASS** |
| **BRD-11** | L14: `Viết: Tạo chủ đề, sau khi viết sẽ đánh giá bài viết.` | `PLAN.md` §2 (`3.3`, `3.4`); `LEARN.md` §5.6; `SYSTEM_DESIGN.md` §2.2 (`writing_submissions`), §3.4, §4.2 (#5), §5.2; `openapi.yaml` `/api/practice/writing/*` | M3 (Writing Module) | **PASS** |
| **BRD-12** | L15: `Các bài kiểm tra sẽ có thời gian như người dùng cài đặt(có đề cử thời gian).` | `PLAN.md` §2 (`4.1`); `LEARN.md` §5.7; `SYSTEM_DESIGN.md` §2.2 (`exams.suggested_duration_sec`, `configured_duration_sec`), §3.5, §5.2, §6.6; `openapi.yaml` `/api/exams/suggested-duration`, `/api/exams` | M4 (Exam Timer & Duration) | **PASS** |
| **BRD-13** | L15: `Cho phép chọn các loại chủ đề trong 1 bài kiểm tra.` | `PLAN.md` §2 (`4.1`, `4.4`); `LEARN.md` §5.7; `SYSTEM_DESIGN.md` §2.2 (`exams.topic_ids_json`), §3.5 (`topicIds[]`), §5.2; `openapi.yaml` `CreateExamRequest.topicIds` | M4 (Multi-Topic Exam) | **PASS** |
| **BRD-14** | L15: `Có thể có bài kiểm tra cùng lúc 4 kĩ năng.` | `PLAN.md` §2 (`4.1`, `4.4`); `LEARN.md` §5.7, §6; `SYSTEM_DESIGN.md` §2.2 (`exams.mode = 'FourSkillExam'`, `skills_json`), §3.5, §5.2, §6.4; `openapi.yaml` `/api/exams*` | M4 (4-Skill Exam Runner) | **PASS** |
| **BRD-15** | L15: `Bài kiểm tra nói có phần đối đáp, đưa câu hỏi và yêu cầu người học sẽ ghi âm ngay câu trả lời lên web, đưa ra nhận xét khi kết thúc cuộc đối thoại.` | `PLAN.md` §2 (`3.2`, `3.4`); `LEARN.md` §5.5; `SYSTEM_DESIGN.md` §2.2 (`speaking_dialogues`, `speaking_turns`), §3.4, §4.2 (#3), §5.2, §6.5; `openapi.yaml` `/api/practice/speaking/dialogue/*` | M3 (Speaking Q&A Dialogue) | **PASS** |
| **BRD-16** | L16: `Có tự tạo bài kiểm tra theo đề cương(trộn câu hỏi).` | `PLAN.md` §2 (`4.2`, `4.4`); `LEARN.md` §5.8; `SYSTEM_DESIGN.md` §2.2 (`syllabus_templates`, `exam_questions`), §3.5, §4.2 (#6), §5.2, §7; `openapi.yaml` `/api/syllabus-templates/*` | M4 (Syllabus Engine) | **PASS** |

---

## 2. `ORIGINAL_REQUEST.md` Requirements & Acceptance Criteria (`REQ-01`..`REQ-14`)

| ID | Source Clause in `ORIGINAL_REQUEST.md` | Target Verification Evidence in M1 Docs | Target Milestone | M1 Status |
|---|---|---|---|---|
| **REQ-01** | R1 (L15–16): Pre-implementation plan (`/plan`) in `WEB` | `docs/PLAN.md` (§§1–7); `docs/BRD_CHECKLIST.md` §§1–2 | M1 | **PASS** |
| **REQ-02** | R1 (L16): Common project rules (`/learn`) in `WEB` | `docs/LEARN.md` (§§1–6); `docs/BRD_CHECKLIST.md` §§1–2 | M1 | **PASS** |
| **REQ-03** | R1 (L16): Complete System Design (architecture, PostgreSQL, API, flows) | `docs/SYSTEM_DESIGN.md` (§§1–7); `docs/openapi.yaml` | M1 | **PASS** |
| **REQ-04** | R2 (L18–19): Full React + C# + PostgreSQL + Docker implementation | `PLAN.md` §2 (WBS 2.1–5.4); `LEARN.md` §§1–4; `SYSTEM_DESIGN.md` §§1–2 | M2–M5 | **PASS** |
| **REQ-05** | R2 (L19): Team-defined AI-via-URL protocol & configuration | `LEARN.md` §2.4, §5.1; `SYSTEM_DESIGN.md` §1.3, §3.2, §4.1–4.2; `openapi.yaml` `/api/ai-config*` | M2 | **PASS** |
| **REQ-06** | R2 (L19): Team-defined user accounts & persistent attempt history | `LEARN.md` §5.3; `SYSTEM_DESIGN.md` §2.2 (`users`, `exams`, `speaking_dialogues`, `writing_submissions`), §3.1, §3.5; `openapi.yaml` `/api/auth/*`, `/api/history*` | M2, M4 | **PASS** |
| **REQ-07** | R3 (L22) + AC1 (L34): Integration of `StartUp 1`–`8` topics & Cambridge KET | `PLAN.md` §1.2; `LEARN.md` §3.3, §6; `SYSTEM_DESIGN.md` §6 (§6.1–§6.6); §3 & §4 below | M1, M2 | **PASS** |
| **REQ-08** | R3 (L24): Concrete Speaking Q&A dialogue turn budget & flow | `LEARN.md` §5.5 (`4` A1–A2, `5` B1–B2, `6` C1 turns); `SYSTEM_DESIGN.md` §3.4, §5.2, §6.5; `openapi.yaml` `/api/practice/speaking/dialogue/*` | M3 | **PASS** |
| **REQ-09** | R4 (L29): Concrete exam timeout handling policy | `LEARN.md` §5.7 (15s autosave, `00:00` lock, `expiresAtUtc + 15s` grace, unanswered = `0`); `SYSTEM_DESIGN.md` §3.5, §5.2; `openapi.yaml` `/api/exams/{examId}/{draft,submit}` | M4 | **PASS** |
| **REQ-10** | R4 (L29) + AC3 (L42): Concrete syllabus format + clearly visible sample template | `LEARN.md` §5.8; `SYSTEM_DESIGN.md` §5.2 (`/syllabus`), §7.1–§7.3 (6 templates across JSON/MD/CSV); `openapi.yaml` `/api/syllabus-templates*` | M4 | **PASS** |
| **REQ-11** | AC1 (L34): Independent checklist verification of `BRD.txt` | `docs/BRD_CHECKLIST.md` §§1–5; `PLAN.md` §7 (Gate M1) | M1 | **PASS** |
| **REQ-12** | AC2 (L37): Docker build & boot serving React UI + C# API + PostgreSQL | `PLAN.md` §2 (`5.1`), §7 (Gate M5); `LEARN.md` §4; `SYSTEM_DESIGN.md` §1.2; `README.md` §4 | M2, M5 | **PASS** |
| **REQ-13** | AC2 (L38): Automated test suite + mock AI endpoint when no external AI server exists | `PLAN.md` §2 (`2.5`, `5.2`–`5.4`), §5; `LEARN.md` §5.2; `SYSTEM_DESIGN.md` §1.2, §4.3 | M2, M5 | **PASS** |
| **REQ-14** | AC3 (L41–42): End-to-end verification of 4 skills A1–C1 + R4 exam/syllabus/template flows | `PLAN.md` §5, §7 (Gate M5); §5 below | M5 | **PASS** |

---

## 3. `StartUp 1`–`8` Curriculum Integration Verification

| Check Item | Expected Coverage | Verified Location | Status |
|---|---|---|---|
| **Local Asset Inventory** | Documents all 8 local folders (`StartUp 1`–`8`), PDFs/MP3s/Videos, and missing-asset gaps (`StartUp 3/6` no PDFs; `StartUp 5` no `u03`; `2/3/7` missing final units) | `SYSTEM_DESIGN.md` §6.1; `PLAN.md` §6 (`R-02`, `R-03`) | **PASS** |
| **Zero Runtime PDF/Disk Dependency** | Prohibits runtime parsing of `StartUp */` and mandates `.dockerignore` exclusion | `LEARN.md` §3.3, §4.2; `PLAN.md` §6 (`R-02`, `R-03`) | **PASS** |
| **CEFR & GSE Mapping** | Maps Levels 1–8 across `A1`, `A2`, `A2+`, `B1`, `B1+`, `B2`, `B2+`, `C1` with GSE ranges and Welcome/Starter orientation | `SYSTEM_DESIGN.md` §6.2; `LEARN.md` §6 | **PASS** |
| **Complete 80-Unit Catalog** | All 80 units (`L1.U01`–`L8.U10`, 10 units per level) documented with titles, themes, vocabulary, and grammar focuses | `SYSTEM_DESIGN.md` §6.3 | **PASS** |

---

## 4. Cambridge A2 Key (KET) & CEFR A1–C1 Alignment Verification

| Check Item | Expected Coverage | Verified Location | Status |
|---|---|---|---|
| **KET 3-Paper / 14-Part Structure** | Paper 1 R&W (`60m`, 7 parts, 32 Qs, 60 marks, 50%), Paper 2 Listening (`~30m`, 5 parts, 25 Qs, 25 marks, 25%), Paper 3 Speaking (`8–10m`, 2 parts, 45 marks, 25%) | `SYSTEM_DESIGN.md` §6.4; `PLAN.md` §1.2 | **PASS** |
| **Listening 2-Play Policy** | Enforces `maxPlays = 2` in Timed Exam mode; unlimited in Practice mode | `LEARN.md` §5.4; `SYSTEM_DESIGN.md` §5.2, §6.4, §6.5 | **PASS** |
| **0–5 Rubric Scales** | Writing (`Content`, `Communicative Achievement`, `Organisation`, `Language`) and Speaking (`Grammar & Vocabulary`, `Pronunciation`, `Interactive Communication`, `Discourse Management`, `Global Achievement`) | `SYSTEM_DESIGN.md` §4.2 (#2, #3, #5), §6.4, §6.5 | **PASS** |
| **CEFR A1–C1 Scaling & Turn Budgets** | Scales passage lengths, writing min/target/max words, listening clip lengths, and Speaking Q&A turns (`4` A1–A2, `5` B1–B2, `6` C1) | `SYSTEM_DESIGN.md` §6.5; `LEARN.md` §5.5 | **PASS** |
| **Suggested Exam Duration Formula** | Deterministic CEFR + skill + item count formula clamped to `5..240` min | `SYSTEM_DESIGN.md` §6.6; `LEARN.md` §5.7; `openapi.yaml` `/api/exams/suggested-duration` | **PASS** |
| **Sample KET & StartUp Templates** | 6 concrete `.json`/`.md`/`.csv` sample templates + Fisher-Yates shuffling + MCQ index remapping | `SYSTEM_DESIGN.md` §7.1–§7.3; `LEARN.md` §5.8 | **PASS** |

---

## 5. OpenAPI 3.0.3 & Endpoint Count Verification (33 Operations)

- **Auth (5)**: `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/guest`, `POST /api/auth/upgrade-guest`, `GET /api/auth/me`
- **AI Config (3)**: `GET /api/ai-config`, `PUT /api/ai-config`, `POST /api/ai-config/test`
- **Curriculum & Media (2)**: `GET /api/curriculum/topics`, `GET /api/media/audio/{assetId}`
- **Practice (10)**: `POST /api/practice/listening/generate`, `POST /api/practice/listening/{sessionId}/submit`, `POST /api/practice/speaking/evaluate`, `POST /api/practice/speaking/dialogue/start`, `POST /api/practice/speaking/dialogue/{dialogueId}/turn`, `POST /api/practice/speaking/dialogue/{dialogueId}/finish`, `POST /api/practice/reading/generate`, `POST /api/practice/reading/{sessionId}/submit`, `POST /api/practice/writing/prompt`, `POST /api/practice/writing/{sessionId}/submit`
- **Exams, Syllabi & History (11)**: `POST /api/exams/suggested-duration`, `POST /api/exams`, `POST /api/exams/{examId}/start`, `PATCH /api/exams/{examId}/draft`, `POST /api/exams/{examId}/speaking-upload`, `POST /api/exams/{examId}/submit`, `GET /api/syllabus-templates`, `POST /api/syllabus-templates/parse`, `POST /api/syllabus-templates/generate-exam`, `GET /api/history`, `GET /api/history/{attemptId}`
- **Health (2)**: `GET /health/live`, `GET /health/ready`

**Total Verified Operations:** **33** (`docs/SYSTEM_DESIGN.md` §3 and `docs/openapi.yaml` match 100%).
