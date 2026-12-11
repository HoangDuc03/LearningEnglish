import fs from 'fs';
import path from 'path';
import { expect, Locator, test } from '@playwright/test';
import { ensureMockAiConfigured } from '../../helpers/ai-config';
import {
  ApiClient,
  ApiResponse,
  ExamAnswerInput,
  QuestionDto,
  SyllabusFormat,
} from '../../helpers/api-client';
import { readAudioFixture } from '../../helpers/audio';
import {
  createRegisteredUser,
  loginViaUi,
} from '../../helpers/auth';
import { env } from '../../helpers/env';
import { ROUTES, selectors } from '../../helpers/selectors';

const SYLLABI_DIR = path.resolve(__dirname, '../../fixtures/syllabi');

const SECTION_ORDER: Record<string, number> = {
  Listening: 0,
  Reading: 1,
  Writing: 2,
  Speaking: 3,
};

function readSyllabusFixture(filename: string): string {
  return fs.readFileSync(path.join(SYLLABI_DIR, filename), 'utf8');
}

function requireData<T>(res: ApiResponse<T>, context: string): T {
  expect(res.ok, `${context} failed (${res.status}): ${res.rawText}`).toBeTruthy();
  if (!res.data) {
    throw new Error(`${context} returned empty payload (${res.status})`);
  }
  return res.data;
}

function expectProblemDetails(
  res: ApiResponse<unknown>,
  expectedStatus: number | number[]
): void {
  const allowed = Array.isArray(expectedStatus) ? expectedStatus : [expectedStatus];
  expect(
    allowed,
    `Expected HTTP ${allowed.join('/')}, got ${res.status}: ${res.rawText}`
  ).toContain(res.status);
  expect(res.ok).toBe(false);
  expect(res.headers['content-type'] ?? '').toContain('problem+json');
  expect(res.problem).toBeTruthy();
  expect(res.problem?.status).toBe(res.status);
  expect(typeof res.problem?.title).toBe('string');
  expect((res.problem?.title ?? '').trim().length).toBeGreaterThan(0);
}

// ============================================================================
// Feature #18: Syllabus-Based Exam Generation & Shuffling
// ============================================================================
test.describe('Feature #18: Syllabus Generation & Shuffling — Tier 1 (Happy Path)', () => {
  test('SY-F18-T1-01: POST /api/syllabus-templates/parse validates Json, Markdown, and Csv fixtures cleanly', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });

    const cases: Array<{ file: string; format: SyllabusFormat }> = [
      { file: 'ket-sample.json', format: 'Json' },
      { file: 'startup-outline.md', format: 'Markdown' },
      { file: 'mixed-bank.csv', format: 'Csv' },
    ];

    for (const c of cases) {
      const parseRes = await session.client.parseSyllabus({
        format: c.format,
        content: readSyllabusFixture(c.file),
      });
      expect(parseRes.status, `parse(${c.file}) failed: ${parseRes.rawText}`).toBe(200);
      const parsed = requireData(parseRes, `parse(${c.file})`);
      expect(parsed.valid).toBe(true);
      expect(parsed.errors).toEqual([]);
      expect(parsed.blueprint).toBeTruthy();
    }
  });

  test('SY-F18-T1-02: Unshuffled ket-sample.json generation preserves canonical question & option order', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    const ketContent = readSyllabusFixture('ket-sample.json');
    const sourceJson = JSON.parse(ketContent) as {
      units: Array<{
        questions: Array<{
          skill: string;
          prompt: string;
          options?: string[];
        }>;
      }>;
    };
    const sourceQuestions = sourceJson.units.flatMap((u) => u.questions);

    const genRes = await session.client.generateExamFromSyllabus({
      format: 'Json',
      content: ketContent,
      shuffleQuestions: false,
      shuffleOptions: false,
    });
    expect(genRes.status).toBe(201);
    const exam = requireData(genRes, 'unshuffled ket-sample.json');
    expect(exam.questions).toHaveLength(sourceQuestions.length);

    if (exam.mode !== undefined) {
      expect(exam.mode).toBe('SyllabusExam');
    }

    // Check canonical prompts and unshuffled MCQ options
    for (const srcQ of sourceQuestions) {
      const match = exam.questions.find((q) => q.prompt === srcQ.prompt);
      expect(match, `Missing question prompt: ${srcQ.prompt}`).toBeTruthy();
      if (srcQ.options && match?.options) {
        expect(match.options).toEqual(srcQ.options);
      }
    }

    // Verify section ordering Listening -> Reading -> Writing -> Speaking
    let prevRank = -1;
    for (const q of exam.questions) {
      const rank = SECTION_ORDER[q.skill] ?? 99;
      expect(rank).toBeGreaterThanOrEqual(prevRank);
      prevRank = rank;
    }
  });

  test('SY-F18-T1-03: Outline-only startup-outline.md synthesizes B2 questions via Mock AI', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B2' });
    await ensureMockAiConfigured(session.client);

    const mdContent = readSyllabusFixture('startup-outline.md');
    const genRes = await session.client.generateExamFromSyllabus({
      format: 'Markdown',
      content: mdContent,
      shuffleQuestions: true,
      shuffleOptions: true,
    });
    expect(genRes.status).toBe(201);
    const exam = requireData(genRes, 'outline-only startup-outline.md');
    expect(exam.questions.length).toBeGreaterThanOrEqual(3);
    for (const q of exam.questions) {
      expect(q.id).toBeTruthy();
      expect(q.prompt.trim().length).toBeGreaterThan(0);
    }
  });

  test('SY-F18-T1-04: 15-column mixed-bank.csv creates SyllabusExam covering Listening, Reading, Writing & Speaking', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);

    const csvContent = readSyllabusFixture('mixed-bank.csv');
    const genRes = await session.client.generateExamFromSyllabus({
      format: 'Csv',
      content: csvContent,
      shuffleQuestions: true,
      shuffleOptions: true,
    });
    expect(genRes.status).toBe(201);
    const exam = requireData(genRes, 'mixed-bank.csv');
    expect(exam.questions).toHaveLength(6);

    const skills = new Set(exam.questions.map((q) => q.skill));
    expect(skills.has('Listening')).toBe(true);
    expect(skills.has('Reading')).toBe(true);
    expect(skills.has('Writing')).toBe(true);
    expect(skills.has('Speaking')).toBe(true);
  });

  test('SY-F18-T1-05: Fisher-Yates K=8 runs vary question & option order while preserving 4-skill grouping and remapping correctOptionIndex', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    const ketContent = readSyllabusFixture('ket-sample.json');
    const canonicalPromptAnswers: Array<{
      prompt: string;
      correctAnswer: string;
      canonicalOptions?: string[];
      canonicalCorrectIndex?: number;
    }> = [
      {
        prompt: 'Where does a receptionist usually work?',
        correctAnswer: 'At a hotel front desk',
        canonicalOptions: [
          'At a hotel front desk',
          'In an airplane cockpit',
          'On a farm tractor',
        ],
        canonicalCorrectIndex: 0,
      },
      {
        prompt: 'She ___ to work by bus every morning.',
        correctAnswer: 'goes',
      },
      {
        prompt: 'What time does the morning office meeting start?',
        correctAnswer: 'At quarter past nine',
        canonicalOptions: [
          'At quarter past nine',
          'At half past eleven',
          'At five in the afternoon',
        ],
        canonicalCorrectIndex: 0,
      },
      {
        prompt: 'Which platform does the train to Cambridge leave from?',
        correctAnswer: 'Platform 6',
        canonicalOptions: ['Platform 2', 'Platform 6', 'Platform 9'],
        canonicalCorrectIndex: 1,
      },
    ];
    const expectedPromptSet = [
      ...canonicalPromptAnswers.map((c) => c.prompt),
      'Write an email (25-35 words) to your friend Sam explaining how to get from the train station to your workplace.',
      'Describe how you usually travel to school or work and what you like about your daily journey.',
    ].sort();

    const questionOrderSignatures: string[] = [];
    let observedShuffledOptionArray = false;
    let bestShiftedCorrectCount = 0;
    let examForGrading: { examId: string; questions: QuestionDto[] } | null = null;

    for (let run = 0; run < 8; run++) {
      const genRes = await session.client.generateExamFromSyllabus({
        format: 'Json',
        content: ketContent,
        shuffleQuestions: true,
        shuffleOptions: true,
      });
      expect(genRes.status).toBe(201);
      const exam = requireData(genRes, `shuffled run ${run + 1}`);
      expect(exam.questions).toHaveLength(6);

      // Identical prompt set invariant
      const sortedPrompts = exam.questions.map((q) => q.prompt).sort();
      expect(sortedPrompts).toEqual(expectedPromptSet);

      // 4-skill section order invariant: Listening -> Reading -> Writing -> Speaking
      let prevRank = -1;
      for (const q of exam.questions) {
        const rank = SECTION_ORDER[q.skill] ?? 99;
        expect(rank).toBeGreaterThanOrEqual(prevRank);
        prevRank = rank;
      }

      questionOrderSignatures.push(exam.questions.map((q) => q.prompt).join('||'));

      // Check option preservation & verify correct option itself shifted index
      let runShiftedCorrectCount = 0;
      for (const expected of canonicalPromptAnswers) {
        if (!expected.canonicalOptions || expected.canonicalCorrectIndex === undefined) {
          continue;
        }
        const match = exam.questions.find((q) => q.prompt === expected.prompt);
        expect(match).toBeTruthy();
        const opts = match?.options ?? [];
        expect([...opts].sort()).toEqual([...expected.canonicalOptions].sort());
        if (opts.join('|') !== expected.canonicalOptions.join('|')) {
          observedShuffledOptionArray = true;
        }
        if (opts[expected.canonicalCorrectIndex] !== expected.correctAnswer) {
          runShiftedCorrectCount++;
        }
      }

      if (runShiftedCorrectCount > bestShiftedCorrectCount) {
        bestShiftedCorrectCount = runShiftedCorrectCount;
        examForGrading = { examId: exam.examId, questions: exam.questions };
      }
    }

    // Multiple questions in Reading (2) and Listening (2) -> 2!*2! = 4 possible section-preserving orders;
    // Across K=8 runs probability of identical order across all 8 runs is (1/4)^7 < 0.0001 (~0.006%),
    // and probability that no MCQ ever shifts its correct option across 24 MCQ shuffles is (1/3)^24 < 10^-11.
    expect(new Set(questionOrderSignatures).size).toBeGreaterThanOrEqual(2);
    expect(observedShuffledOptionArray).toBe(true);
    expect(
      bestShiftedCorrectCount,
      'Expected at least one MCQ whose correct option shifted to a new index'
    ).toBeGreaterThanOrEqual(1);
    expect(examForGrading).not.toBeNull();

    // Verify correctOptionIndex remapping: submitting original correct answer text grades isCorrect: true
    const targetExam = examForGrading!;
    const startRes = await session.client.startExam(targetExam.examId);
    expect(startRes.status).toBe(200);

    const answers: ExamAnswerInput[] = [];
    for (const q of targetExam.questions) {
      const known = canonicalPromptAnswers.find((c) => c.prompt === q.prompt);
      if (known) {
        answers.push({ examQuestionId: q.id, answerText: known.correctAnswer });
      } else if (q.skill === 'Speaking') {
        const up = requireData(
          await session.client.uploadExamSpeaking(targetExam.examId, q.id, {
            name: 'sample-speech.wav',
            mimeType: 'audio/wav',
            buffer: readAudioFixture('sample-speech.wav'),
          }),
          'speaking upload for shuffled exam'
        );
        answers.push({
          examQuestionId: q.id,
          audioAssetId: up.audioAssetId,
          answerText: up.transcript,
        });
      } else {
        answers.push({
          examQuestionId: q.id,
          answerText:
            'Hi Sam, take the bus from the train station straight down High Street and turn left at the library to reach my office.',
        });
      }
    }

    const submitRes = await session.client.submitExam(targetExam.examId, {
      submissionReason: 'Manual',
      answers,
    });
    expect(submitRes.status).toBe(200);
    const result = requireData(submitRes, 'submit shuffled exam');

    // Assert every MCQ (and open cloze) with known canonical answer was graded isCorrect: true
    for (const expected of canonicalPromptAnswers) {
      const q = targetExam.questions.find((item) => item.prompt === expected.prompt);
      expect(q).toBeTruthy();
      const fb = result.perQuestionFeedback.find((f) => f.questionId === q!.id);
      expect(fb, `Missing feedback for "${expected.prompt}"`).toBeTruthy();
      expect(fb?.isCorrect).toBe(true);
    }
  });

  test('SY-F18-T1-06: UI /syllabus file upload, Parse preview, shuffle toggles, and Generate & Start Exam launches /exams/:examId', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.syllabus);

    await selectors.syllabusFileInput(page).setInputFiles(
      path.join(SYLLABI_DIR, 'ket-sample.json')
    );

    const formatSelect = selectors.syllabusFormatSelect(page).first();
    await expect(formatSelect).toBeVisible();
    await formatSelect.selectOption('Json');

    const parsePromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/syllabus-templates/parse') &&
        res.request().method() === 'POST'
    );
    await selectors.parseSyllabusButton(page).first().click();
    const parseRes = await parsePromise;
    expect(parseRes.status()).toBe(200);
    await expect(page.getByText(/valid|Cambridge A2 Key|U01/i).first()).toBeVisible();

    const shuffleQ = selectors.shuffleQuestionsToggle(page).first();
    await expect(shuffleQ).toBeVisible();
    if (!(await shuffleQ.isChecked())) {
      await shuffleQ.check();
    }
    const shuffleOpt = selectors.shuffleOptionsToggle(page).first();
    await expect(shuffleOpt).toBeVisible();
    if (!(await shuffleOpt.isChecked())) {
      await shuffleOpt.check();
    }

    const genPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/syllabus-templates/generate-exam') &&
        res.request().method() === 'POST'
    );
    await selectors.generateSyllabusExamButton(page).first().click();
    const genRes = await genPromise;
    expect(genRes.status()).toBe(201);
    const created = (await genRes.json()) as { examId: string };

    await expect(page).toHaveURL(new RegExp(`/exams/${created.examId}(?:[?#]|$)`));
  });
});

test.describe('Feature #18: Syllabus Generation & Shuffling — Tier 2 (Boundary & Error Cases)', () => {
  test('SY-F18-T2-01: malformed.json fails parse with structured errors and returns 400 on generate-exam + UI error banner', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    const badJson = readSyllabusFixture('malformed.json');

    const parseRes = await session.client.parseSyllabus({
      format: 'Json',
      content: badJson,
    });
    expect([200, 400]).toContain(parseRes.status);
    if (parseRes.status === 200) {
      expect(parseRes.data?.valid).toBe(false);
      expect(parseRes.data?.errors.length ?? 0).toBeGreaterThan(0);
    } else {
      expectProblemDetails(parseRes, 400);
    }

    const genRes = await session.client.generateExamFromSyllabus({
      format: 'Json',
      content: badJson,
      shuffleQuestions: true,
      shuffleOptions: true,
    });
    expectProblemDetails(genRes, 400);

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.syllabus);
    const formatSelect = selectors.syllabusFormatSelect(page).first();
    await expect(formatSelect).toBeVisible();
    await formatSelect.selectOption('Json');
    await selectors.syllabusTextArea(page).first().fill(badJson);
    await selectors.parseSyllabusButton(page).first().click();

    await expect(
      selectors
        .alertBanner(page)
        .or(page.getByText(/invalid|error|syntax|unexpected/i))
        .first()
    ).toBeVisible();
  });

  test('SY-F18-T2-02: missing-fields.csv reports row-level validation errors and returns 400 on generate-exam', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    const badCsv = readSyllabusFixture('missing-fields.csv');

    const parseRes = await session.client.parseSyllabus({
      format: 'Csv',
      content: badCsv,
    });
    expect([200, 400]).toContain(parseRes.status);
    if (parseRes.status === 200) {
      expect(parseRes.data?.valid).toBe(false);
      expect(parseRes.data?.errors.length ?? 0).toBeGreaterThanOrEqual(3);
    } else {
      expectProblemDetails(parseRes, 400);
    }

    const genRes = await session.client.generateExamFromSyllabus({
      format: 'Csv',
      content: badCsv,
      shuffleQuestions: true,
      shuffleOptions: true,
    });
    expectProblemDetails(genRes, 400);
  });

  test('SY-F18-T2-03: Empty syllabus content and missing both templateId & content rejected cleanly', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });

    const parseEmpty = await session.client.parseSyllabus({
      format: 'Json',
      content: '',
    });
    expect([200, 400]).toContain(parseEmpty.status);
    if (parseEmpty.status === 200) {
      expect(parseEmpty.data?.valid).toBe(false);
      expect(parseEmpty.data?.errors.length ?? 0).toBeGreaterThan(0);
    } else {
      expectProblemDetails(parseEmpty, 400);
    }

    const genEmpty = await session.client.generateExamFromSyllabus({
      format: 'Json',
      content: '',
      shuffleQuestions: true,
      shuffleOptions: true,
    });
    expectProblemDetails(genEmpty, 400);

    const genNeither = await session.client.generateExamFromSyllabus({
      shuffleQuestions: true,
      shuffleOptions: true,
    });
    expectProblemDetails(genNeither, 400);
  });

  test('SY-F18-T2-04: generate-exam rejects out-of-bounds configuredDurationMinutes (4 and 241) with 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    const ketContent = readSyllabusFixture('ket-sample.json');

    for (const invalidMinutes of [4, 241]) {
      const res = await session.client.generateExamFromSyllabus({
        format: 'Json',
        content: ketContent,
        shuffleQuestions: true,
        shuffleOptions: true,
        configuredDurationMinutes: invalidMinutes,
      });
      expectProblemDetails(res, 400);
    }
  });

  test('SY-F18-T2-05: Syllabus payload exceeding 2 MB UTF-8 limit rejected with 400 or 413 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });

    const oversizedTopic = 'A'.repeat(2_150_000);
    const oversizedPayload = JSON.stringify({
      title: 'Oversized 2MB+ Syllabus',
      cefrLevel: 'A2',
      units: [
        {
          unitCode: 'U01',
          topic: oversizedTopic,
          objectives: ['Oversized check'],
          questions: [],
        },
      ],
    });
    expect(Buffer.byteLength(oversizedPayload, 'utf8')).toBeGreaterThan(2_097_152);

    const parseRes = await session.client.parseSyllabus({
      format: 'Json',
      content: oversizedPayload,
    });
    expect([400, 413]).toContain(parseRes.status);
    expect(parseRes.ok).toBe(false);

    const genRes = await session.client.generateExamFromSyllabus({
      format: 'Json',
      content: oversizedPayload,
      shuffleQuestions: true,
      shuffleOptions: true,
    });
    expect([400, 413]).toContain(genRes.status);
    expect(genRes.ok).toBe(false);
  });

  test('SY-F18-T2-06: Invalid format enum returns 400 ProblemDetails and unreachable AI on outline-only returns 502 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B2' });

    const badFormatRes = await session.client.parseSyllabus({
      format: 'Xml' as SyllabusFormat,
      content: '<syllabus />',
    });
    expectProblemDetails(badFormatRes, 400);

    // Point AI config to unreachable endpoint, then trigger outline-only generation
    await ensureMockAiConfigured(session.client, {
      baseUrl: 'http://mock-ai:9999/v1',
    });

    const outlineFailRes = await session.client.generateExamFromSyllabus({
      format: 'Markdown',
      content: readSyllabusFixture('startup-outline.md'),
      shuffleQuestions: true,
      shuffleOptions: true,
    });
    expectProblemDetails(outlineFailRes, 502);
  });
});

// ============================================================================
// Feature #19: Sample Syllabus Templates (/syllabus)
// ============================================================================
test.describe('Feature #19: Sample Syllabus Templates — Tier 1 (Happy Path)', () => {
  test('SY-F19-T1-01: GET /api/syllabus-templates returns >= 6 built-in sample templates across Json, Markdown, Csv (KET & StartUp)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });

    const res = await session.client.getSyllabusTemplates();
    expect(res.status).toBe(200);
    const data = requireData(res, 'getSyllabusTemplates');
    expect(data.sampleTemplates.length).toBeGreaterThanOrEqual(6);

    const formats = new Set(data.sampleTemplates.map((t) => t.sourceFormat));
    expect(formats.has('Json')).toBe(true);
    expect(formats.has('Markdown')).toBe(true);
    expect(formats.has('Csv')).toBe(true);

    for (const tpl of data.sampleTemplates) {
      expect(tpl.id).toBeTruthy();
      expect(tpl.title.trim().length).toBeGreaterThan(0);
      expect(tpl.isSampleTemplate).toBe(true);
      expect(tpl.suggestedDurationMinutes).toBeGreaterThanOrEqual(5);
      expect(tpl.suggestedDurationMinutes).toBeLessThanOrEqual(240);
    }

    const titlesJoined = data.sampleTemplates.map((t) => t.title).join(' | ');
    expect(titlesJoined).toMatch(/KET|Cambridge A2/i);
    expect(titlesJoined).toMatch(/StartUp/i);
  });

  test('SY-F19-T1-02: generate-exam by built-in sample templateId creates 201 exam for KET and StartUp templates', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    const listData = requireData(
      await session.client.getSyllabusTemplates(),
      'getSyllabusTemplates'
    );
    const ketTemplate = listData.sampleTemplates.find((t) =>
      /KET|Cambridge A2/i.test(t.title)
    );
    const startupTemplate = listData.sampleTemplates.find((t) =>
      /StartUp/i.test(t.title)
    );
    expect(ketTemplate).toBeTruthy();
    expect(startupTemplate).toBeTruthy();

    for (const tpl of [ketTemplate!, startupTemplate!]) {
      const genRes = await session.client.generateExamFromSyllabus({
        templateId: tpl.id,
        shuffleQuestions: true,
        shuffleOptions: true,
      });
      expect(genRes.status, `generate from sample ${tpl.title} failed: ${genRes.rawText}`).toBe(201);
      const exam = requireData(genRes, `generateFromSample(${tpl.title})`);
      expect(exam.questions.length).toBeGreaterThan(0);
    }
  });

  test('SY-F19-T1-03: UI /syllabus visibly displays Sample Templates gallery with View, Use, and Download actions', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.syllabus);

    await expect(
      page.getByText(/sample\s*(syllabus\s*)?templates/i).first()
    ).toBeVisible();
    await expect(
      page.getByText(/Cambridge A2 Key|KET/i).first()
    ).toBeVisible();
    await expect(page.getByText(/StartUp/i).first()).toBeVisible();

    expect(await selectors.viewSampleTemplateButton(page).count()).toBeGreaterThanOrEqual(1);
    expect(await selectors.useSampleTemplateButton(page).count()).toBeGreaterThanOrEqual(1);
    expect(await selectors.downloadSampleTemplateButton(page).count()).toBeGreaterThanOrEqual(1);
  });

  test('SY-F19-T1-04: UI View Sample opens preview and Use Sample populates editor textarea & format selector', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.syllabus);
    await expect(selectors.viewSampleTemplateButton(page).first()).toBeVisible();
    await expect(page.getByText(/Cambridge A2 Key/i).first()).toBeVisible();

    // Locate the individual Cambridge A2 Key card (must contain exactly 1 View Sample button so outer wrappers like #root never match)
    const allKetCandidates = page
      .locator('article, section, div')
      .filter({ hasText: /Cambridge A2 Key/i })
      .filter({ has: selectors.viewSampleTemplateButton(page) })
      .filter({ has: selectors.useSampleTemplateButton(page) });

    let ketCard: Locator | null = null;
    const candidateCount = await allKetCandidates.count();
    for (let i = 0; i < candidateCount; i++) {
      const candidate = allKetCandidates.nth(i);
      const viewBtnCount = await candidate
        .getByRole('button', { name: /view\s*sample(\s*template)?/i })
        .count();
      if (viewBtnCount === 1) {
        const cardText = (await candidate.innerText()).trim();
        if (/\bjson\b|\.json/i.test(cardText)) {
          ketCard = candidate;
          break;
        }
        if (!ketCard) {
          ketCard = candidate;
        }
      }
    }
    expect(ketCard, 'Expected a dedicated Cambridge A2 Key sample template card').not.toBeNull();
    expect(
      await ketCard!.getByRole('button', { name: /view\s*sample(\s*template)?/i }).count()
    ).toBe(1);

    const viewBtn = ketCard!
      .getByRole('button', { name: /view\s*sample(\s*template)?/i })
      .first();
    await expect(viewBtn).toBeVisible();
    await viewBtn.click();

    const previewPanel = page
      .getByRole('dialog')
      .or(page.locator('pre, code'))
      .filter({ hasText: /Cambridge A2 Key|KET-R1-01|KET/i })
      .first();
    await expect(previewPanel).toBeVisible();
    await expect(previewPanel).toContainText(/Cambridge A2 Key|KET/i);

    // Close modal if a close button is shown
    const closeBtn = page.getByRole('button', { name: /close|dismiss/i });
    if ((await closeBtn.count()) > 0 && (await closeBtn.first().isVisible())) {
      await closeBtn.first().click();
    }

    const useBtn = ketCard!
      .getByRole('button', { name: /use\s*sample(\s*template)?|use\s*in\s*editor/i })
      .first();
    await expect(useBtn).toBeVisible();
    await useBtn.click();

    const editorValue = await selectors.syllabusTextArea(page).first().inputValue();
    expect(editorValue.trim().length).toBeGreaterThan(20);
    expect(editorValue).toMatch(/KET-R1-01|Cambridge A2 Key/i);

    const formatSelect = selectors.syllabusFormatSelect(page).first();
    await expect(formatSelect).toBeVisible();
    await expect(formatSelect).toHaveValue('Json');
  });

  test('SY-F19-T1-05: UI Download Sample triggers file download with valid .json/.md/.csv filename and content', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.syllabus);

    const downloadBtn = selectors.downloadSampleTemplateButton(page).first();
    await expect(downloadBtn).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      downloadBtn.click(),
    ]);

    expect(download.suggestedFilename()).toMatch(/\.(json|md|csv)$/i);
    const downloadedPath = await download.path();
    expect(downloadedPath).toBeTruthy();
    const fileContent = fs.readFileSync(downloadedPath!, 'utf8');
    expect(fileContent.trim().length).toBeGreaterThan(20);
  });
});

test.describe('Feature #19: Sample Syllabus Templates — Tier 2 (Boundary & Error Cases)', () => {
  test('SY-F19-T2-01: Nonexistent UUID templateId on generate-exam returns 404 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });

    const res = await session.client.generateExamFromSyllabus({
      templateId: '00000000-0000-0000-0000-000000000404',
      shuffleQuestions: true,
      shuffleOptions: true,
    });
    expectProblemDetails(res, 404);
  });

  test('SY-F19-T2-02: Malformed non-UUID templateId rejected with 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });

    const res = await session.client.generateExamFromSyllabus({
      templateId: 'not-a-valid-template-uuid',
      shuffleQuestions: true,
      shuffleOptions: true,
    });
    expectProblemDetails(res, 400);
  });

  test('SY-F19-T2-03: Unauthenticated requests to /api/syllabus-templates endpoints return 401 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const anon = api.withToken(null);

    const unauthList = await anon.getSyllabusTemplates();
    expectProblemDetails(unauthList, 401);

    const unauthParse = await anon.parseSyllabus({
      format: 'Json',
      content: readSyllabusFixture('ket-sample.json'),
    });
    expectProblemDetails(unauthParse, 401);

    const unauthGen = await anon.generateExamFromSyllabus({
      templateId: '00000000-0000-0000-0000-000000000001',
      shuffleQuestions: true,
      shuffleOptions: true,
    });
    expectProblemDetails(unauthGen, 401);
  });

  test('SY-F19-T2-04: System sample templates are immutable under HTTP mutating verbs and UI editor edits', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });

    const beforeList = requireData(
      await session.client.getSyllabusTemplates(),
      'initial getSyllabusTemplates'
    );
    const sample = beforeList.sampleTemplates[0];
    expect(sample).toBeTruthy();

    const apiBase = env.apiOrigin.replace(/\/+$/, '');
    for (const method of ['PUT', 'PATCH', 'DELETE'] as const) {
      const mutRes = await request.fetch(
        `${apiBase}/api/syllabus-templates/${encodeURIComponent(sample.id)}`,
        {
          method,
          headers: { Authorization: `Bearer ${session.token}` },
          ...(method === 'DELETE' ? {} : { data: { title: 'Tampered Sample' } }),
        }
      );
      expect([404, 405]).toContain(mutRes.status());
    }

    // UI Use Sample + edit locally must not mutate built-in sample
    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.syllabus);
    await selectors.useSampleTemplateButton(page).first().click();
    await selectors.syllabusTextArea(page).first().fill('{"title":"Local User Edit Only"}');

    const afterList = requireData(
      await session.client.getSyllabusTemplates(),
      'post-edit getSyllabusTemplates'
    );
    expect(afterList.sampleTemplates).toHaveLength(beforeList.sampleTemplates.length);
    const matchingSampleAfter = afterList.sampleTemplates.find((s) => s.id === sample.id);
    expect(matchingSampleAfter?.title).toBe(sample.title);
    expect(matchingSampleAfter?.rawSampleContent).toBe(sample.rawSampleContent);
  });

  test('SY-F19-T2-05: Sample template with shuffleQuestions=false and shuffleOptions=false generates deterministic unshuffled exam', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    const list = requireData(
      await session.client.getSyllabusTemplates(),
      'getSyllabusTemplates'
    );
    const ketJsonTemplate = list.sampleTemplates.find(
      (t) => /KET|Cambridge A2/i.test(t.title) && t.sourceFormat === 'Json'
    );
    expect(ketJsonTemplate).toBeTruthy();

    const run1 = requireData(
      await session.client.generateExamFromSyllabus({
        templateId: ketJsonTemplate!.id,
        shuffleQuestions: false,
        shuffleOptions: false,
      }),
      'unshuffled sample run 1'
    );
    const run2 = requireData(
      await session.client.generateExamFromSyllabus({
        templateId: ketJsonTemplate!.id,
        shuffleQuestions: false,
        shuffleOptions: false,
      }),
      'unshuffled sample run 2'
    );

    expect(run1.questions.map((q) => q.prompt)).toEqual(
      run2.questions.map((q) => q.prompt)
    );
    for (let i = 0; i < run1.questions.length; i++) {
      expect(run1.questions[i].options ?? []).toEqual(run2.questions[i].options ?? []);
    }
  });
});
