import { expect, Page, test } from '@playwright/test';
import { ensureMockAiConfigured } from '../../helpers/ai-config';
import {
  ApiClient,
  ApiResponse,
  CefrLevel,
  ExamAnswerInput,
  ExamDetailResponse,
  QuestionDto,
  Skill,
  TopicDto,
} from '../../helpers/api-client';
import { AUDIO_FIXTURE_PATHS, readAudioFixture } from '../../helpers/audio';
import {
  createRegisteredUser,
  loginViaUi,
} from '../../helpers/auth';
import { ROUTES, selectors } from '../../helpers/selectors';

const ALL_FOUR_SKILLS: Skill[] = ['Listening', 'Reading', 'Writing', 'Speaking'];
const SECTION_ORDER: Record<string, number> = {
  Listening: 0,
  Reading: 1,
  Writing: 2,
  Speaking: 3,
};

function requireData<T>(res: ApiResponse<T>, context: string): T {
  expect(res.ok, `${context} failed (${res.status}): ${res.rawText}`).toBeTruthy();
  if (!res.data) {
    throw new Error(`${context} returned empty payload (${res.status})`);
  }
  return res.data;
}

function expectProblemDetails(
  res: ApiResponse<unknown>,
  expectedStatus: number | number[],
  options: { requireErrors?: boolean } = {}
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

  if (options.requireErrors && res.status === 400) {
    const hasErrors =
      res.problem?.errors !== undefined && Object.keys(res.problem.errors).length > 0;
    const hasDetail =
      typeof res.problem?.detail === 'string' && res.problem.detail.trim().length > 0;
    expect(hasErrors || hasDetail).toBe(true);
  }
}

async function fetchTopicsForCefr(
  client: ApiClient,
  cefr: CefrLevel
): Promise<TopicDto[]> {
  const res = await client.getCurriculumTopics({ cefr });
  const data = requireData(res, `getCurriculumTopics(${cefr})`);
  expect(data.topics.length).toBeGreaterThan(0);
  return data.topics;
}

async function createAndStartExam(
  client: ApiClient,
  params: {
    title: string;
    mode: 'Practice' | 'FourSkillExam' | 'SyllabusExam';
    cefrLevel: CefrLevel;
    topicIds: string[];
    skills: Skill[];
    configuredDurationMinutes: number;
  }
): Promise<{
  exam: ExamDetailResponse;
  startedAtUtc: string;
  expiresAtUtc: string;
}> {
  const createRes = await client.createExam(params);
  expect(createRes.status, `createExam failed: ${createRes.rawText}`).toBe(201);
  const exam = requireData(createRes, 'createExam');
  expect(exam.questions.length).toBeGreaterThan(0);

  const startRes = await client.startExam(exam.examId);
  expect(startRes.status, `startExam failed: ${startRes.rawText}`).toBe(200);
  const started = requireData(startRes, 'startExam');
  expect(started.status).toBe('InProgress');

  return {
    exam,
    startedAtUtc: started.startedAtUtc,
    expiresAtUtc: started.expiresAtUtc,
  };
}

async function buildCompletedFourSkillAnswers(
  client: ApiClient,
  examId: string,
  questions: QuestionDto[]
): Promise<ExamAnswerInput[]> {
  const wavBuffer = readAudioFixture('sample-speech.wav');
  const answers: ExamAnswerInput[] = [];

  for (const question of questions) {
    if (question.skill === 'Speaking') {
      const uploadRes = await client.uploadExamSpeaking(examId, question.id, {
        name: 'sample-speech.wav',
        mimeType: 'audio/wav',
        buffer: wavBuffer,
      });
      const uploaded = requireData(uploadRes, `uploadExamSpeaking(${question.id})`);
      expect(uploaded.audioAssetId).toBeTruthy();
      expect(uploaded.transcript.trim().length).toBeGreaterThan(0);
      answers.push({
        examQuestionId: question.id,
        audioAssetId: uploaded.audioAssetId,
        answerText: uploaded.transcript,
      });
    } else if (question.skill === 'Writing') {
      answers.push({
        examQuestionId: question.id,
        answerText:
          'Hi Alex, thanks for your message! Let us meet outside the central station at nine tomorrow morning. Please bring your notebook, a pen, and comfortable shoes for our walk.',
      });
    } else if (question.options && question.options.length > 0) {
      answers.push({
        examQuestionId: question.id,
        answerText: question.options[0],
      });
    } else {
      answers.push({
        examQuestionId: question.id,
        answerText: 'goes',
      });
    }
  }

  return answers;
}

async function selectTopicsAndSkillsInExamBuilder(
  page: Page,
  options: {
    cefr?: CefrLevel;
    skills?: Skill[];
    topicTitles?: string[];
    title?: string;
    durationMinutes?: number;
  }
): Promise<void> {
  if (options.title) {
    const titleInput = page.getByLabel(/exam\s*title|title/i).first();
    await expect(titleInput).toBeVisible();
    await titleInput.fill(options.title);
  }

  if (options.cefr) {
    const cefrTab = selectors.cefrTab(page, options.cefr);
    const cefrSelect = selectors.cefrSelect(page);
    if ((await cefrTab.count()) > 0) {
      await cefrTab.first().click();
    } else {
      await expect(cefrSelect.first(), `Expected CEFR tab or select for ${options.cefr}`).toBeVisible();
      await cefrSelect.first().selectOption(options.cefr);
    }
  }

  if (options.skills) {
    for (const skill of options.skills) {
      const skillCheckbox = page.getByRole('checkbox', {
        name: new RegExp(`^${skill}$|\\b${skill}\\b`, 'i'),
      });
      const skillBtn = page.getByRole('button', {
        name: new RegExp(`^${skill}$`, 'i'),
      });
      if ((await skillCheckbox.count()) > 0) {
        if (!(await skillCheckbox.first().isChecked())) {
          await skillCheckbox.first().check();
        }
      } else {
        await expect(skillBtn.first(), `Expected checkbox or button for skill ${skill}`).toBeVisible();
        await skillBtn.first().click();
      }
    }
  }

  if (options.topicTitles && options.topicTitles.length > 0) {
    for (const topicTitle of options.topicTitles) {
      const escaped = topicTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const topicCheckbox = page.getByRole('checkbox', {
        name: new RegExp(escaped, 'i'),
      });
      const topicButton = page.getByRole('button', {
        name: new RegExp(escaped, 'i'),
      });
      if ((await topicCheckbox.count()) > 0) {
        if (!(await topicCheckbox.first().isChecked())) {
          await topicCheckbox.first().check();
        }
      } else {
        await expect(
          topicButton.first(),
          `Expected topic checkbox or button for "${topicTitle}"`
        ).toBeVisible();
        await topicButton.first().click();
      }
    }
  } else {
    const firstTopicCheckbox = page
      .locator('[data-testid*="topic"] input[type="checkbox"], input[type="checkbox"]')
      .first();
    await expect(firstTopicCheckbox).toBeVisible();
    if (!(await firstTopicCheckbox.isChecked())) {
      await firstTopicCheckbox.check();
    }
  }

  if (options.durationMinutes !== undefined) {
    const durationInput = selectors.examDurationInput(page).first();
    await expect(durationInput).toBeVisible();
    await durationInput.fill(String(options.durationMinutes));
  }
}

async function launchExamFromBuilder(
  page: Page
): Promise<{ examId: string; startedAtUtc?: string; expiresAtUtc?: string }> {
  let startedPayload: { examId?: string; startedAtUtc?: string; expiresAtUtc?: string } | null = null;
  page.on('response', async (res) => {
    if (res.url().includes('/api/exams/') && res.url().endsWith('/start') && res.status() === 200) {
      try {
        startedPayload = (await res.json()) as {
          examId?: string;
          startedAtUtc?: string;
          expiresAtUtc?: string;
        };
      } catch {
        // Ignore parse errors on non-JSON responses
      }
    }
  });

  const createResponsePromise = page.waitForResponse(
    (res) => res.url().endsWith('/api/exams') && res.request().method() === 'POST'
  );

  const createBtn = page.getByRole('button', {
    name: /create\s*(&|and)?\s*start\s*exam|create\s*exam|start\s*exam|generate\s*exam/i,
  });
  await createBtn.first().click();

  const createRes = await createResponsePromise;
  expect(createRes.status()).toBe(201);
  const created = (await createRes.json()) as { examId: string };
  expect(created.examId).toBeTruthy();

  await expect(page).toHaveURL(new RegExp(`/exams/${created.examId}(?:[?#]|$)`));

  // Handle two-step flow if exam starts in Draft on /exams/:examId
  const startBtn = selectors.startExamButton(page);
  if (!startedPayload && (await startBtn.count()) > 0 && (await startBtn.first().isVisible())) {
    const startPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/exams/${created.examId}/start`) &&
        res.request().method() === 'POST'
    );
    await startBtn.first().click();
    const startRes = await startPromise;
    expect(startRes.status()).toBe(200);
    startedPayload = (await startRes.json()) as {
      examId?: string;
      startedAtUtc?: string;
      expiresAtUtc?: string;
    };
  }

  await expect(selectors.timerDisplay(page).first()).toBeVisible();

  const startInfo = startedPayload as {
    startedAtUtc?: string;
    expiresAtUtc?: string;
  } | null;

  return {
    examId: created.examId,
    startedAtUtc: startInfo?.startedAtUtc,
    expiresAtUtc: startInfo?.expiresAtUtc,
  };
}

// ============================================================================
// Feature #14: Timed Exam with Suggested Duration
// ============================================================================
test.describe('Feature #14: Timed Exam & Suggested Duration — Tier 1 (Happy Path)', () => {
  test('EX-F14-T1-01: Suggested duration deterministic formula (A2 10R+5L+1W+1S -> 43m) and CEFR scaling', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });

    const a2Res = await session.client.getSuggestedDuration({
      cefrLevel: 'A2',
      skills: ALL_FOUR_SKILLS,
      questionCountBySkill: { Reading: 10, Listening: 5, Writing: 1, Speaking: 1 },
    });
    const a2Data = requireData(a2Res, 'getSuggestedDuration(A2)');
    expect(a2Data.suggestedMinutes).toBe(43);
    expect(Object.keys(a2Data.breakdown).length).toBeGreaterThanOrEqual(4);

    // Same counts scale monotonically with CEFR: A1 <= B1 <= C1
    const a1Res = await session.client.getSuggestedDuration({
      cefrLevel: 'A1',
      skills: ALL_FOUR_SKILLS,
      questionCountBySkill: { Reading: 6, Listening: 4, Writing: 1, Speaking: 1 },
    });
    const b1Res = await session.client.getSuggestedDuration({
      cefrLevel: 'B1',
      skills: ALL_FOUR_SKILLS,
      questionCountBySkill: { Reading: 6, Listening: 4, Writing: 1, Speaking: 1 },
    });
    const c1Res = await session.client.getSuggestedDuration({
      cefrLevel: 'C1',
      skills: ALL_FOUR_SKILLS,
      questionCountBySkill: { Reading: 6, Listening: 4, Writing: 1, Speaking: 1 },
    });

    const a1Min = requireData(a1Res, 'suggestedDuration(A1)').suggestedMinutes;
    const b1Min = requireData(b1Res, 'suggestedDuration(B1)').suggestedMinutes;
    const c1Min = requireData(c1Res, 'suggestedDuration(C1)').suggestedMinutes;
    expect(a1Min).toBeLessThanOrEqual(b1Min);
    expect(b1Min).toBeLessThanOrEqual(c1Min);
    expect(c1Min).toBeGreaterThan(a1Min);
  });

  test('EX-F14-T1-02: Suggested duration clamps minimum to 5 and maximum to 240 minutes', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A1' });

    // A1 1R = 1.0 raw -> clamped up to 5
    const minRes = await session.client.getSuggestedDuration({
      cefrLevel: 'A1',
      skills: ['Reading'],
      questionCountBySkill: { Reading: 1 },
    });
    expect(requireData(minRes, 'suggestedDuration min clamp').suggestedMinutes).toBe(5);

    // C1 100R + 50L + 4W + 4S = 200 + 112.5 + 180 + 60 = 552.5 -> clamped down to 240
    const maxRes = await session.client.getSuggestedDuration({
      cefrLevel: 'C1',
      skills: ALL_FOUR_SKILLS,
      questionCountBySkill: { Reading: 100, Listening: 50, Writing: 4, Speaking: 4 },
    });
    expect(requireData(maxRes, 'suggestedDuration max clamp').suggestedMinutes).toBe(240);
  });

  test('EX-F14-T1-03: Create and start exam transitions Draft -> InProgress with exact server expiresAtUtc', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const createRes = await session.client.createExam({
      title: 'A2 Timed Server Expiry Verification',
      mode: 'Practice',
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      skills: ['Reading'],
      configuredDurationMinutes: 25,
    });
    expect(createRes.status).toBe(201);
    const created = requireData(createRes, 'createExam');
    if (created.status !== undefined) {
      expect(created.status).toBe('Draft');
    }
    expect(created.configuredDurationMinutes).toBe(25);
    expect(created.suggestedDurationMinutes).toBeGreaterThanOrEqual(5);
    expect(created.suggestedDurationMinutes).toBeLessThanOrEqual(240);

    const startRes = await session.client.startExam(created.examId);
    expect(startRes.status).toBe(200);
    const started = requireData(startRes, 'startExam');
    expect(started.examId).toBe(created.examId);
    expect(started.status).toBe('InProgress');

    const startedMs = Date.parse(started.startedAtUtc);
    const expiresMs = Date.parse(started.expiresAtUtc);
    expect(Number.isFinite(startedMs)).toBe(true);
    expect(Number.isFinite(expiresMs)).toBe(true);
    const diffSeconds = Math.round((expiresMs - startedMs) / 1000);
    expect(diffSeconds).toBe(25 * 60);
  });

  test('EX-F14-T1-04: Configured duration valid boundaries 5 and 240 minutes both succeed with 201', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    const minBoundaryRes = await session.client.createExam({
      title: 'Min Boundary 5m Exam',
      mode: 'Practice',
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
      skills: ['Reading'],
      configuredDurationMinutes: 5,
    });
    expect(minBoundaryRes.status).toBe(201);
    expect(requireData(minBoundaryRes, '5m boundary').configuredDurationMinutes).toBe(5);

    const maxBoundaryRes = await session.client.createExam({
      title: 'Max Boundary 240m Exam',
      mode: 'Practice',
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
      skills: ['Reading'],
      configuredDurationMinutes: 240,
    });
    expect(maxBoundaryRes.status).toBe(201);
    expect(requireData(maxBoundaryRes, '240m boundary').configuredDurationMinutes).toBe(240);
  });

  test('EX-F14-T1-05: UI /exams/new live Suggested Duration pill updates and accepts custom 15m override', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.examsNew);

    const suggestedReqPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/exams/suggested-duration') &&
        res.request().method() === 'POST'
    );

    await selectTopicsAndSkillsInExamBuilder(page, {
      cefr: 'A2',
      skills: ['Reading', 'Writing'],
      topicTitles: [topics[0].title],
      title: 'UI Custom 15m Exam',
      durationMinutes: 15,
    });

    await suggestedReqPromise;
    await expect(selectors.suggestedDurationText(page).first()).toBeVisible();
    await expect(selectors.examDurationInput(page).first()).toHaveValue('15');

    const launched = await launchExamFromBuilder(page);
    expect(launched.examId).toBeTruthy();
    await expect(selectors.timerDisplay(page).first()).toContainText(/15:00|14:\d{2}/);
  });

  test('EX-F14-T1-06: UI /exams/:examId TimerBanner counts down and preserves remaining time across reload', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.examsNew);

    await selectTopicsAndSkillsInExamBuilder(page, {
      cefr: 'A2',
      skills: ['Reading'],
      topicTitles: [topics[0].title],
      title: 'Reload Timer Persistence Exam',
      durationMinutes: 20,
    });

    await launchExamFromBuilder(page);
    const timer = selectors.timerDisplay(page).first();
    await expect(timer).toBeVisible();
    const beforeReloadText = (await timer.innerText()).trim();
    expect(beforeReloadText).toMatch(/\d{1,2}:\d{2}/);

    await page.reload();
    await expect(selectors.timerDisplay(page).first()).toBeVisible();
    const afterReloadText = (await selectors.timerDisplay(page).first().innerText()).trim();
    expect(afterReloadText).toMatch(/19:\d{2}|20:00/);
  });
});

test.describe('Feature #14: Timed Exam & Suggested Duration — Tier 2 (Boundary & Error Cases)', () => {
  test('EX-F14-T2-01: configuredDurationMinutes = 4 (just below min 5) rejected with 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const res = await session.client.createExam({
      title: 'Below Min Duration 4m',
      mode: 'Practice',
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      skills: ['Reading'],
      configuredDurationMinutes: 4,
    });
    expectProblemDetails(res, 400, { requireErrors: true });
  });

  test('EX-F14-T2-02: configuredDurationMinutes = 0 and -1 rejected with 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    for (const invalidMinutes of [0, -1]) {
      const res = await session.client.createExam({
        title: `Invalid Duration ${invalidMinutes}`,
        mode: 'Practice',
        cefrLevel: 'A2',
        topicIds: [topics[0].id],
        skills: ['Reading'],
        configuredDurationMinutes: invalidMinutes,
      });
      expectProblemDetails(res, 400, { requireErrors: true });
    }
  });

  test('EX-F14-T2-03: configuredDurationMinutes = 241 (above max 240) rejected with 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B2' });
    const topics = await fetchTopicsForCefr(session.client, 'B2');

    const res = await session.client.createExam({
      title: 'Above Max Duration 241m',
      mode: 'Practice',
      cefrLevel: 'B2',
      topicIds: [topics[0].id],
      skills: ['Reading'],
      configuredDurationMinutes: 241,
    });
    expectProblemDetails(res, 400, { requireErrors: true });
  });

  test('EX-F14-T2-04: POST /api/exams/suggested-duration with empty skills [] returns 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });

    const res = await session.client.getSuggestedDuration({
      cefrLevel: 'A2',
      skills: [],
      questionCountBySkill: {},
    });
    expectProblemDetails(res, 400, { requireErrors: true });
  });

  test('EX-F14-T2-05: Double start returns 409 ProblemDetails and unknown examId returns 404 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const { exam } = await createAndStartExam(session.client, {
      title: 'Double Start Guard',
      mode: 'Practice',
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      skills: ['Reading'],
      configuredDurationMinutes: 10,
    });

    const secondStart = await session.client.startExam(exam.examId);
    expectProblemDetails(secondStart, 409);

    const notFoundStart = await session.client.startExam(
      '00000000-0000-0000-0000-000000000099'
    );
    expectProblemDetails(notFoundStart, 404);
  });

  test('EX-F14-T2-06: Unauthenticated exam endpoints return 401 and UI rejects invalid duration 4/241', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const anon = api.withToken(null);

    const unauthSuggested = await anon.getSuggestedDuration({
      cefrLevel: 'A2',
      skills: ['Reading'],
      questionCountBySkill: { Reading: 5 },
    });
    expectProblemDetails(unauthSuggested, 401);

    const unauthCreate = await anon.createExam({
      title: 'Unauth Exam',
      mode: 'Practice',
      cefrLevel: 'A2',
      topicIds: ['00000000-0000-0000-0000-000000000001'],
      skills: ['Reading'],
      configuredDurationMinutes: 10,
    });
    expectProblemDetails(unauthCreate, 401);

    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.examsNew);

    await selectTopicsAndSkillsInExamBuilder(page, {
      cefr: 'A2',
      skills: ['Reading'],
      topicTitles: [topics[0].title],
      title: 'Invalid Duration UI Test',
    });

    const submitBtn = page
      .getByRole('button', {
        name: /create\s*(&|and)?\s*start\s*exam|create\s*exam|start\s*exam|generate\s*exam/i,
      })
      .first();
    const durationEl = selectors.examDurationInput(page).first();

    for (const invalidMinutes of [4, 241]) {
      await expect(durationEl).toBeVisible();
      await durationEl.fill(String(invalidMinutes));
      if (await submitBtn.isEnabled()) {
        await submitBtn.click();
      }

      // Must remain on /exams/new and either show validation alert/message or native validity error
      await expect(page).toHaveURL(new RegExp(`${ROUTES.examsNew}(?:[?#]|$)`));
      const isNativeInvalid = await durationEl.evaluate(
        (el) => !(el as HTMLInputElement).checkValidity()
      );
      if (!isNativeInvalid) {
        await expect(
          selectors
            .alertBanner(page)
            .or(
              page.getByText(
                /between\s*5|5\s*(and|to|-)\s*240|at\s*(least|most)\s*(5|240)|invalid\s*duration|maximum\s*240|minimum\s*5/i
              )
            )
            .first()
        ).toBeVisible();
      }
    }
  });
});

// ============================================================================
// Feature #15: Multi-Topic Selection
// ============================================================================
test.describe('Feature #15: Multi-Topic Selection — Tier 1 (Happy Path)', () => {
  test('EX-F15-T1-01: Single-topic exam creation returns 201 with valid questions', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A1');

    const res = await session.client.createExam({
      title: 'Single Topic A1 Exam',
      mode: 'Practice',
      cefrLevel: 'A1',
      topicIds: [topics[0].id],
      skills: ['Reading'],
      configuredDurationMinutes: 15,
    });
    expect(res.status).toBe(201);
    const data = requireData(res, 'single-topic createExam');
    expect(data.questions.length).toBeGreaterThan(0);
  });

  test('EX-F15-T1-02: Multiple same-CEFR topics (3 A2 topics) produce balanced multi-topic exam', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');
    expect(topics.length).toBeGreaterThanOrEqual(3);

    const selectedTopicIds = topics.slice(0, 3).map((t) => t.id);
    const res = await session.client.createExam({
      title: '3-Topic Same-CEFR A2 Exam',
      mode: 'FourSkillExam',
      cefrLevel: 'A2',
      topicIds: selectedTopicIds,
      skills: ALL_FOUR_SKILLS,
      configuredDurationMinutes: 40,
    });
    expect(res.status).toBe(201);
    const exam = requireData(res, '3-topic A2 exam');
    expect(exam.questions.length).toBeGreaterThanOrEqual(4);

    const skillsPresent = new Set(exam.questions.map((q) => q.skill));
    for (const skill of ALL_FOUR_SKILLS) {
      expect(skillsPresent.has(skill)).toBe(true);
    }
  });

  test('EX-F15-T1-03: Cross-CEFR multi-topic selection (A1 + B1 + C1) succeeds in one exam', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);

    const a1Topics = await fetchTopicsForCefr(session.client, 'A1');
    const b1Topics = await fetchTopicsForCefr(session.client, 'B1');
    const c1Topics = await fetchTopicsForCefr(session.client, 'C1');

    const res = await session.client.createExam({
      title: 'Cross-CEFR A1+B1+C1 Diagnostic Exam',
      mode: 'FourSkillExam',
      cefrLevel: 'B1',
      topicIds: [a1Topics[0].id, b1Topics[0].id, c1Topics[0].id],
      skills: ALL_FOUR_SKILLS,
      configuredDurationMinutes: 45,
    });
    expect(res.status).toBe(201);
    const exam = requireData(res, 'cross-CEFR exam');
    expect(exam.questions.length).toBeGreaterThanOrEqual(4);
  });

  test('EX-F15-T1-04: GET /api/curriculum/topics filters by cefr and search query for topic selection', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });

    const b1All = await fetchTopicsForCefr(session.client, 'B1');
    expect(b1All.every((t) => t.cefrLevel === 'B1')).toBe(true);

    const keyword = b1All[0].title.split(/\s+/).find((w) => w.length >= 4) ?? b1All[0].title;
    const filteredRes = await session.client.getCurriculumTopics({
      cefr: 'B1',
      search: keyword,
    });
    const filtered = requireData(filteredRes, 'filtered curriculum topics');
    expect(filtered.topics.length).toBeGreaterThan(0);
    expect(
      filtered.topics.some(
        (t) =>
          t.id === b1All[0].id ||
          t.title.toLowerCase().includes(keyword.toLowerCase()) ||
          t.description.toLowerCase().includes(keyword.toLowerCase())
      )
    ).toBe(true);
  });

  test('EX-F15-T1-05: UI /exams/new multi-topic picker & search creates exam and navigates to /exams/:examId', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');
    const chosen = topics.slice(0, Math.min(2, topics.length));

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.examsNew);

    const searchBox = selectors.topicSearchInput(page).first();
    await expect(searchBox).toBeVisible();
    await searchBox.fill(chosen[0].title.split(' ')[0]);
    await expect(page.getByText(chosen[0].title).first()).toBeVisible();
    await searchBox.clear();

    await selectTopicsAndSkillsInExamBuilder(page, {
      cefr: 'B1',
      skills: ['Reading', 'Writing'],
      topicTitles: chosen.map((t) => t.title),
      title: 'UI Multi-Topic Exam',
      durationMinutes: 25,
    });

    const launched = await launchExamFromBuilder(page);
    expect(launched.examId).toBeTruthy();
  });
});

test.describe('Feature #15: Multi-Topic Selection — Tier 2 (Boundary & Error Cases)', () => {
  test('EX-F15-T2-01: Empty topicIds [] rejected with 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });

    const res = await session.client.createExam({
      title: 'Zero Topics Exam',
      mode: 'Practice',
      cefrLevel: 'A2',
      topicIds: [],
      skills: ['Reading'],
      configuredDurationMinutes: 15,
    });
    expectProblemDetails(res, 400, { requireErrors: true });
  });

  test('EX-F15-T2-02: Nonexistent topic UUID rejected cleanly with 400/404 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });

    const res = await session.client.createExam({
      title: 'Nonexistent Topic Exam',
      mode: 'Practice',
      cefrLevel: 'A2',
      topicIds: ['00000000-0000-0000-0000-000000000999'],
      skills: ['Reading'],
      configuredDurationMinutes: 15,
    });
    expectProblemDetails(res, [400, 404]);
  });

  test('EX-F15-T2-03: Duplicate topicIds handled cleanly (201 deduplicated or 400 ProblemDetails, never 500)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const res = await session.client.createExam({
      title: 'Duplicate Topic IDs Exam',
      mode: 'Practice',
      cefrLevel: 'A2',
      topicIds: [topics[0].id, topics[0].id],
      skills: ['Reading'],
      configuredDurationMinutes: 15,
    });
    expect([201, 400]).toContain(res.status);
    if (res.status === 201) {
      expect(requireData(res, 'duplicate topics deduplicated').questions.length).toBeGreaterThan(0);
    } else {
      expectProblemDetails(res, 400);
    }
  });

  test('EX-F15-T2-04: Malformed UUID string in topicIds rejected with 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });

    const res = await session.client.createExam({
      title: 'Malformed Topic UUID',
      mode: 'Practice',
      cefrLevel: 'A2',
      topicIds: ['not-a-valid-uuid'],
      skills: ['Reading'],
      configuredDurationMinutes: 15,
    });
    expectProblemDetails(res, 400, { requireErrors: true });
  });

  test('EX-F15-T2-05: Cross-user exam isolation prevents User B from starting or submitting User A exam (404)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const userA = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(userA.client);
    const topics = await fetchTopicsForCefr(userA.client, 'A2');

    const createRes = await userA.client.createExam({
      title: 'User A Private Multi-Topic Exam',
      mode: 'Practice',
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      skills: ['Reading'],
      configuredDurationMinutes: 15,
    });
    const examA = requireData(createRes, 'User A createExam');

    const userB = await createRegisteredUser(api, { targetCefr: 'A2' });
    const startByB = await userB.client.startExam(examA.examId);
    expectProblemDetails(startByB, 404);

    const submitByB = await userB.client.submitExam(examA.examId, {
      submissionReason: 'Manual',
      answers: [],
    });
    expectProblemDetails(submitByB, 404);
  });
});

// ============================================================================
// Feature #16: Simultaneous 4-Skill Exam
// ============================================================================
test.describe('Feature #16: Simultaneous 4-Skill Exam — Tier 1 (Happy Path)', () => {
  test('EX-F16-T1-01: FourSkillExam orders sections Listening -> Reading -> Writing -> Speaking with Listening maxPlays=2', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const createRes = await session.client.createExam({
      title: 'A2 Simultaneous 4-Skill Order Test',
      mode: 'FourSkillExam',
      cefrLevel: 'A2',
      topicIds: topics.slice(0, Math.min(2, topics.length)).map((t) => t.id),
      skills: ALL_FOUR_SKILLS,
      configuredDurationMinutes: 45,
    });
    expect(createRes.status).toBe(201);
    const exam = requireData(createRes, '4-skill createExam');

    let highestRankSeen = -1;
    const seenSkills = new Set<string>();
    for (const q of exam.questions) {
      const rank = SECTION_ORDER[q.skill] ?? 99;
      expect(rank).toBeLessThan(99);
      expect(rank).toBeGreaterThanOrEqual(highestRankSeen);
      highestRankSeen = rank;
      seenSkills.add(q.skill);

      if (q.skill === 'Listening') {
        expect(q.maxPlays).toBe(2);
        expect(q.audioUrl).toBeTruthy();
      }
    }

    for (const skill of ALL_FOUR_SKILLS) {
      expect(seenSkills.has(skill)).toBe(true);
    }
  });

  test('EX-F16-T1-02: POST /api/exams/{examId}/speaking-upload accepts sample-speech.wav and returns audioAssetId + transcript', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    const { exam } = await createAndStartExam(session.client, {
      title: '4-Skill Speaking Upload Exam',
      mode: 'FourSkillExam',
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
      skills: ALL_FOUR_SKILLS,
      configuredDurationMinutes: 30,
    });

    const speakingQ = exam.questions.find((q) => q.skill === 'Speaking');
    expect(speakingQ).toBeTruthy();

    const uploadRes = await session.client.uploadExamSpeaking(exam.examId, speakingQ!.id, {
      name: 'sample-speech.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('sample-speech.wav'),
    });
    expect(uploadRes.status).toBe(200);
    const uploaded = requireData(uploadRes, 'uploadExamSpeaking');
    expect(uploaded.audioAssetId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
    expect(uploaded.transcript.trim().length).toBeGreaterThan(0);

    const mediaRes = await session.client.getMediaAudio(uploaded.audioAssetId);
    expect(mediaRes.status).toBe(200);
    expect(mediaRes.buffer.byteLength).toBeGreaterThan(44);
  });

  test('EX-F16-T1-03: Full 4-skill API exam manual submit returns Submitted with all 4 skills in skillBreakdown', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const { exam } = await createAndStartExam(session.client, {
      title: 'Full 4-Skill API Submission',
      mode: 'FourSkillExam',
      cefrLevel: 'A2',
      topicIds: topics.slice(0, Math.min(2, topics.length)).map((t) => t.id),
      skills: ALL_FOUR_SKILLS,
      configuredDurationMinutes: 45,
    });

    const answers = await buildCompletedFourSkillAnswers(session.client, exam.examId, exam.questions);
    const submitRes = await session.client.submitExam(exam.examId, {
      submissionReason: 'Manual',
      answers,
    });
    expect(submitRes.status).toBe(200);
    const result = requireData(submitRes, 'submitExam Manual');
    expect(result.status).toBe('Submitted');
    expect(result.maxScore).toBeGreaterThan(0);
    expect(result.totalScore).toBeGreaterThanOrEqual(0);
    expect(result.totalScore).toBeLessThanOrEqual(result.maxScore);
    expect(result.overallFeedback.trim().length).toBeGreaterThan(0);
    expect(result.perQuestionFeedback.length).toBe(exam.questions.length);

    const breakdownKeys = Object.keys(result.skillBreakdown).map((k) => k.toLowerCase());
    for (const skill of ALL_FOUR_SKILLS) {
      expect(breakdownKeys).toContain(skill.toLowerCase());
    }
  });

  test('EX-F16-T1-04: UI 4-skill runner renders all 4 skill tabs and enforces Listening 2-play limit', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.examsNew);

    await selectTopicsAndSkillsInExamBuilder(page, {
      cefr: 'A2',
      skills: ALL_FOUR_SKILLS,
      topicTitles: [topics[0].title],
      title: 'UI 4-Skill Tabs & 2-Play Exam',
      durationMinutes: 40,
    });

    await launchExamFromBuilder(page);

    for (const skill of ALL_FOUR_SKILLS) {
      await expect(selectors.examSkillTab(page, skill).first()).toBeVisible();
    }

    await selectors.examSkillTab(page, 'Listening').first().click();
    const badge = selectors.playsRemainingBadge(page).first();
    await expect(badge).toBeVisible();
    await expect(badge).toContainText(/2\s*\/\s*2|2/);

    const playBtn = selectors.playAudioButton(page).first();
    await expect(playBtn).toBeEnabled();
    await playBtn.click();
    await expect(badge).toContainText(/1\s*\/\s*2|1/);

    await playBtn.click();
    await expect(badge).toContainText(/0\s*\/\s*2|0/);
    await expect(playBtn).toBeDisabled();
  });

  test('EX-F16-T1-05: UI 4-skill speaking audio upload & manual submission displays composite & skill breakdown', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.examsNew);

    await selectTopicsAndSkillsInExamBuilder(page, {
      cefr: 'B1',
      skills: ALL_FOUR_SKILLS,
      topicTitles: [topics[0].title],
      title: 'UI 4-Skill Complete & Submit',
      durationMinutes: 45,
    });

    const { examId } = await launchExamFromBuilder(page);

    // Answer Reading
    await selectors.examSkillTab(page, 'Reading').first().click();
    const readingRadios = page.getByRole('radiogroup');
    const rgCount = await readingRadios.count();
    for (let i = 0; i < rgCount; i++) {
      await readingRadios.nth(i).getByRole('radio').first().check();
    }
    const readingInputs = page.getByRole('textbox');
    const readingInputCount = await readingInputs.count();
    expect(rgCount + readingInputCount).toBeGreaterThan(0);
    for (let i = 0; i < readingInputCount; i++) {
      if (await readingInputs.nth(i).isEditable()) {
        await readingInputs.nth(i).fill('travels');
      }
    }

    // Answer Writing
    await selectors.examSkillTab(page, 'Writing').first().click();
    const writingBox = page.getByRole('textbox').first();
    await expect(writingBox).toBeVisible();
    await writingBox.fill(
      'Dear Jordan, I am writing to confirm our meeting schedule for Thursday morning at ten. Please review the updated project notes before we discuss the budget.'
    );

    // Upload Speaking audio
    await selectors.examSkillTab(page, 'Speaking').first().click();
    const fileInput = selectors.audioFileInput(page);
    await expect(fileInput).toBeAttached();
    const uploadPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/exams/${examId}/speaking-upload`) &&
        res.request().method() === 'POST'
    );
    await fileInput.setInputFiles(AUDIO_FIXTURE_PATHS['sample-speech.wav']);
    const uploadRes = await uploadPromise;
    expect(uploadRes.status()).toBe(200);

    const submitPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/exams/${examId}/submit`) &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    const submitRes = await submitPromise;
    expect(submitRes.status()).toBe(200);
    const submitJson = (await submitRes.json()) as { status: string; totalScore: number };
    expect(submitJson.status).toBe('Submitted');

    await expect(
      page.getByText(/submitted|total\s*score|skill\s*breakdown/i).first()
    ).toBeVisible();
  });

  test('EX-F16-T1-06: UI autosaved Writing draft survives page.reload() on /exams/:examId', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.examsNew);

    await selectTopicsAndSkillsInExamBuilder(page, {
      cefr: 'A2',
      skills: ALL_FOUR_SKILLS,
      topicTitles: [topics[0].title],
      title: 'UI Reload Draft Preservation Exam',
      durationMinutes: 30,
    });

    const { examId } = await launchExamFromBuilder(page);
    const draftEssay =
      'Persisted draft sentence for reload check: meeting at Cambridge station at half past ten.';

    await selectors.examSkillTab(page, 'Writing').first().click();
    const draftPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/exams/${examId}/draft`) &&
        res.request().method() === 'PATCH'
    );
    await page.getByRole('textbox').first().fill(draftEssay);
    const draftRes = await draftPromise;
    expect(draftRes.status()).toBe(200);

    await page.reload();
    await selectors.examSkillTab(page, 'Writing').first().click();
    await expect(page.getByRole('textbox').first()).toHaveValue(draftEssay);
  });
});

test.describe('Feature #16: Simultaneous 4-Skill Exam — Tier 2 (Boundary & Error Cases)', () => {
  test('EX-F16-T2-01: Double submit returns 409 ProblemDetails', async ({ request }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const { exam } = await createAndStartExam(session.client, {
      title: 'Double Submit Guard Exam',
      mode: 'FourSkillExam',
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      skills: ALL_FOUR_SKILLS,
      configuredDurationMinutes: 30,
    });

    const answers = await buildCompletedFourSkillAnswers(session.client, exam.examId, exam.questions);
    const firstSubmit = await session.client.submitExam(exam.examId, {
      submissionReason: 'Manual',
      answers,
    });
    expect(firstSubmit.status).toBe(200);

    const secondSubmit = await session.client.submitExam(exam.examId, {
      submissionReason: 'Manual',
      answers,
    });
    expectProblemDetails(secondSubmit, 409);
  });

  test('EX-F16-T2-02: speaking-upload rejects empty.wav (0 bytes) and spoofed-text.mp3 with 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const { exam } = await createAndStartExam(session.client, {
      title: 'Bad Audio Upload Exam',
      mode: 'FourSkillExam',
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      skills: ALL_FOUR_SKILLS,
      configuredDurationMinutes: 30,
    });

    const speakingQ = exam.questions.find((q) => q.skill === 'Speaking');
    expect(speakingQ).toBeTruthy();

    const emptyRes = await session.client.uploadExamSpeaking(exam.examId, speakingQ!.id, {
      name: 'empty.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('empty.wav'),
    });
    expectProblemDetails(emptyRes, 400);

    const spoofedRes = await session.client.uploadExamSpeaking(exam.examId, speakingQ!.id, {
      name: 'spoofed-text.mp3',
      mimeType: 'audio/mpeg',
      buffer: readAudioFixture('spoofed-text.mp3'),
    });
    expectProblemDetails(spoofedRes, 400);
  });

  test('EX-F16-T2-03: speaking-upload exceeding 25 MB limit rejected with 413 or 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const { exam } = await createAndStartExam(session.client, {
      title: 'Oversized Audio Upload Exam',
      mode: 'FourSkillExam',
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      skills: ALL_FOUR_SKILLS,
      configuredDurationMinutes: 30,
    });

    const speakingQ = exam.questions.find((q) => q.skill === 'Speaking');
    expect(speakingQ).toBeTruthy();

    const { buildSizedWavBuffer } = await import('../../helpers/audio');
    const oversizedWav = buildSizedWavBuffer(26_214_401); // 25 MiB + 1 byte
    const res = await session.client.uploadExamSpeaking(exam.examId, speakingQ!.id, {
      name: 'oversized.wav',
      mimeType: 'audio/wav',
      buffer: oversizedWav,
    });
    expect([400, 413]).toContain(res.status);
    expect(res.ok).toBe(false);
    if (res.problem) {
      expect(res.problem.status).toBe(res.status);
    }
  });

  test('EX-F16-T2-04: speaking-upload with nonexistent or non-speaking examQuestionId returns 400 or 404 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    const { exam } = await createAndStartExam(session.client, {
      title: 'Invalid Speaking Question ID Exam',
      mode: 'FourSkillExam',
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
      skills: ALL_FOUR_SKILLS,
      configuredDurationMinutes: 30,
    });

    const wav = readAudioFixture('sample-speech.wav');

    const unknownQRes = await session.client.uploadExamSpeaking(
      exam.examId,
      '00000000-0000-0000-0000-000000000777',
      { name: 'sample-speech.wav', mimeType: 'audio/wav', buffer: wav }
    );
    expectProblemDetails(unknownQRes, [400, 404]);

    const readingQ = exam.questions.find((q) => q.skill === 'Reading');
    expect(readingQ).toBeTruthy();
    const wrongSkillRes = await session.client.uploadExamSpeaking(exam.examId, readingQ!.id, {
      name: 'sample-speech.wav',
      mimeType: 'audio/wav',
      buffer: wav,
    });
    expectProblemDetails(wrongSkillRes, [400, 404]);
  });

  test('EX-F16-T2-05: POST /api/exams with empty skills [] returns 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const res = await session.client.createExam({
      title: 'Empty Skills Exam',
      mode: 'FourSkillExam',
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      skills: [],
      configuredDurationMinutes: 30,
    });
    expectProblemDetails(res, 400, { requireErrors: true });
  });
});

// ============================================================================
// Feature #17: Exam Timeout Handling
// ============================================================================
test.describe('Feature #17: Exam Timeout Handling — Tier 1 (Happy Path)', () => {
  test('EX-F17-T1-01: PATCH /api/exams/{examId}/draft autosaves partial answers and returns savedAtUtc', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const { exam } = await createAndStartExam(session.client, {
      title: 'API Draft Save Test',
      mode: 'FourSkillExam',
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      skills: ALL_FOUR_SKILLS,
      configuredDurationMinutes: 20,
    });

    const readingQ = exam.questions.find((q) => q.skill === 'Reading');
    expect(readingQ).toBeTruthy();

    const draftRes = await session.client.saveExamDraft(exam.examId, {
      answers: [
        {
          examQuestionId: readingQ!.id,
          answerText: readingQ!.options?.[0] ?? 'draft answer',
        },
      ],
    });
    expect(draftRes.status).toBe(200);
    const saved = requireData(draftRes, 'saveExamDraft');
    expect(Number.isFinite(Date.parse(saved.savedAtUtc))).toBe(true);
  });

  test('EX-F17-T1-02: UI triggers 1s debounced and 15s periodic autosave showing "Saved at" status', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.clock.install({ time: Date.now() });
    await page.goto(ROUTES.examsNew);

    await selectTopicsAndSkillsInExamBuilder(page, {
      cefr: 'B1',
      skills: ['Reading', 'Writing'],
      topicTitles: [topics[0].title],
      title: 'Autosave Interval UI Exam',
      durationMinutes: 10,
    });

    const { examId } = await launchExamFromBuilder(page);
    let draftCallCount = 0;
    page.on('response', (res) => {
      if (
        res.url().includes(`/api/exams/${examId}/draft`) &&
        res.request().method() === 'PATCH' &&
        res.status() === 200
      ) {
        draftCallCount++;
      }
    });

    await selectors.examSkillTab(page, 'Writing').first().click();

    // Register waitForResponse BEFORE advancing virtual clock past 1s debounce
    const debounceResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/exams/${examId}/draft`) &&
        res.request().method() === 'PATCH' &&
        res.status() === 200
    );
    await page.getByRole('textbox').first().fill('Autosave debounce test paragraph.');

    await page.clock.runFor(2_000);
    await debounceResponsePromise;
    await expect.poll(() => draftCallCount).toBeGreaterThanOrEqual(1);
    const countAfterDebounce = draftCallCount;

    // Register waitForResponse BEFORE advancing virtual clock past 15s periodic interval
    const periodicResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/exams/${examId}/draft`) &&
        res.request().method() === 'PATCH' &&
        res.status() === 200
    );
    await page.clock.runFor(16_000);
    await periodicResponsePromise;
    await expect.poll(() => draftCallCount).toBeGreaterThan(countAfterDebounce);
    await expect(selectors.autosaveStatus(page).first()).toBeVisible();
  });

  test('EX-F17-T1-03: UI countdown reaching 00:00 locks all inputs and auto-submits with submissionReason=Timeout', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    const clockStartMs = Date.now();
    await page.clock.install({ time: clockStartMs });
    await page.goto(ROUTES.examsNew);

    await selectTopicsAndSkillsInExamBuilder(page, {
      cefr: 'B1',
      skills: ['Reading', 'Writing'],
      topicTitles: [topics[0].title],
      title: 'Clock Expiry 00:00 Auto-Submit Exam',
      durationMinutes: 5,
    });

    const { examId, expiresAtUtc } = await launchExamFromBuilder(page);

    // Enter partial answer in Writing before expiry
    await selectors.examSkillTab(page, 'Writing').first().click();
    const essayBox = page.getByRole('textbox').first();
    await essayBox.fill('Partial writing answer before timer hits zero.');

    let capturedReason: string | null = null;
    const timeoutSubmitPromise = page.waitForResponse(async (res) => {
      if (
        res.url().includes(`/api/exams/${examId}/submit`) &&
        res.request().method() === 'POST'
      ) {
        try {
          const postJson = res.request().postDataJSON() as { submissionReason?: string };
          capturedReason = postJson.submissionReason ?? null;
        } catch {
          capturedReason = null;
        }
        return true;
      }
      return false;
    });

    const expiryMs = expiresAtUtc ? Date.parse(expiresAtUtc) : clockStartMs + 5 * 60_000;
    const advanceMs = Math.max(5 * 60_000 + 3_000, expiryMs - clockStartMs + 3_000);
    await page.clock.fastForward(advanceMs);

    const submitRes = await timeoutSubmitPromise;
    expect(submitRes.status()).toBe(200);
    expect(capturedReason).toBe('Timeout');

    const submitted = (await submitRes.json()) as { status: string };
    expect(submitted.status).toBe('TimedOut');

    // Inputs are locked/disabled or replaced by finalized TimedOut results
    if ((await essayBox.count()) > 0 && (await essayBox.isVisible())) {
      await expect(essayBox).toBeDisabled();
    }
    await expect(page.getByText(/timed\s*out|time\s*expired/i).first()).toBeVisible();
  });

  test('EX-F17-T1-04: API Timeout submit with partial/empty answers scores answered items and grades unanswered as 0', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    // Case A: Partial answers on Timeout
    const { exam: partialExam } = await createAndStartExam(session.client, {
      title: 'Partial Timeout Exam',
      mode: 'FourSkillExam',
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      skills: ALL_FOUR_SKILLS,
      configuredDurationMinutes: 10,
    });
    const firstReading = partialExam.questions.find((q) => q.skill === 'Reading');
    expect(firstReading).toBeTruthy();

    const partialRes = await session.client.submitExam(partialExam.examId, {
      submissionReason: 'Timeout',
      answers: [
        {
          examQuestionId: firstReading!.id,
          answerText: firstReading!.options?.[0] ?? 'answer',
        },
      ],
    });
    expect(partialRes.status).toBe(200);
    const partialData = requireData(partialRes, 'partial timeout submit');
    expect(partialData.status).toBe('TimedOut');
    expect(partialData.totalScore).toBeLessThanOrEqual(partialData.maxScore);
    expect(partialData.perQuestionFeedback.length).toBe(partialExam.questions.length);

    // Case B: Completely unanswered Timeout -> totalScore === 0
    const { exam: emptyExam } = await createAndStartExam(session.client, {
      title: 'All Unanswered Timeout Exam',
      mode: 'Practice',
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      skills: ['Reading'],
      configuredDurationMinutes: 5,
    });
    const emptyRes = await session.client.submitExam(emptyExam.examId, {
      submissionReason: 'Timeout',
      answers: [],
    });
    expect(emptyRes.status).toBe(200);
    const emptyData = requireData(emptyRes, 'empty timeout submit');
    expect(emptyData.status).toBe('TimedOut');
    expect(emptyData.totalScore).toBe(0);
  });

  test('EX-F17-T1-05: Timed-out exam persists in GET /api/history and GET /api/history/{examId} as TimedOut', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    const { exam } = await createAndStartExam(session.client, {
      title: 'History TimedOut Persistence Check',
      mode: 'FourSkillExam',
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
      skills: ALL_FOUR_SKILLS,
      configuredDurationMinutes: 5,
    });

    const submitRes = await session.client.submitExam(exam.examId, {
      submissionReason: 'Timeout',
      answers: [],
    });
    expect(submitRes.status).toBe(200);
    expect(requireData(submitRes, 'timeout submit').status).toBe('TimedOut');

    const listRes = await session.client.getHistory({ cefr: 'B1' });
    const list = requireData(listRes, 'getHistory');
    const summary = list.items.find((item) => item.attemptId === exam.examId);
    expect(summary).toBeTruthy();
    expect(summary?.status).toBe('TimedOut');

    const detailRes = await session.client.getHistoryDetail(exam.examId);
    const detail = requireData(detailRes, 'getHistoryDetail');
    expect(detail.attemptId).toBe(exam.examId);
    expect(detail.status).toBe('TimedOut');
  });
});

test.describe('Feature #17: Exam Timeout Handling — Tier 2 (Boundary & Error Cases)', () => {
  test('EX-F17-T2-01: PATCH /draft on unstarted Draft exam rejected with 409 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const createRes = await session.client.createExam({
      title: 'Draft Before Start Guard',
      mode: 'Practice',
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      skills: ['Reading'],
      configuredDurationMinutes: 10,
    });
    const exam = requireData(createRes, 'createExam Draft');

    const draftRes = await session.client.saveExamDraft(exam.examId, {
      answers: [{ examQuestionId: exam.questions[0].id, answerText: 'early' }],
    });
    expectProblemDetails(draftRes, 409);
  });

  test('EX-F17-T2-02: PATCH /draft after exam is finalized (Submitted or TimedOut) returns 409 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const { exam } = await createAndStartExam(session.client, {
      title: 'Draft After TimedOut Guard',
      mode: 'Practice',
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      skills: ['Reading'],
      configuredDurationMinutes: 5,
    });

    const submitRes = await session.client.submitExam(exam.examId, {
      submissionReason: 'Timeout',
      answers: [],
    });
    expect(submitRes.status).toBe(200);

    const lateDraftRes = await session.client.saveExamDraft(exam.examId, {
      answers: [{ examQuestionId: exam.questions[0].id, answerText: 'too late' }],
    });
    expectProblemDetails(lateDraftRes, 409);
  });

  test('EX-F17-T2-03: Submit after TimedOut finalization returns 409 and submit on unstarted Draft returns 409/400', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    // Unstarted Draft submit
    const draftExam = requireData(
      await session.client.createExam({
        title: 'Submit Unstarted Draft Guard',
        mode: 'Practice',
        cefrLevel: 'A2',
        topicIds: [topics[0].id],
        skills: ['Reading'],
        configuredDurationMinutes: 5,
      }),
      'create unstarted exam'
    );
    const unstartedSubmit = await session.client.submitExam(draftExam.examId, {
      submissionReason: 'Manual',
      answers: [],
    });
    expectProblemDetails(unstartedSubmit, [400, 409]);

    // Second submit after TimedOut
    const { exam } = await createAndStartExam(session.client, {
      title: 'Re-submit TimedOut Guard',
      mode: 'Practice',
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      skills: ['Reading'],
      configuredDurationMinutes: 5,
    });
    const firstTimeout = await session.client.submitExam(exam.examId, {
      submissionReason: 'Timeout',
      answers: [],
    });
    expect(firstTimeout.status).toBe(200);

    const secondSubmit = await session.client.submitExam(exam.examId, {
      submissionReason: 'Manual',
      answers: [],
    });
    expectProblemDetails(secondSubmit, 409);
  });

  test('EX-F17-T2-04: PATCH /draft with unknown examQuestionId rejected with 400 or 404 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const { exam } = await createAndStartExam(session.client, {
      title: 'Unknown Question Draft Guard',
      mode: 'Practice',
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      skills: ['Reading'],
      configuredDurationMinutes: 10,
    });

    const badDraft = await session.client.saveExamDraft(exam.examId, {
      answers: [
        {
          examQuestionId: '00000000-0000-0000-0000-000000000888',
          answerText: 'invalid',
        },
      ],
    });
    expectProblemDetails(badDraft, [400, 404]);
  });

  test('EX-F17-T2-05: POST /submit with invalid submissionReason rejected with 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const { exam } = await createAndStartExam(session.client, {
      title: 'Invalid SubmissionReason Guard',
      mode: 'Practice',
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      skills: ['Reading'],
      configuredDurationMinutes: 10,
    });

    const badSubmit = await session.client.submitExam(exam.examId, {
      submissionReason: 'ForceAbort' as 'Manual',
      answers: [],
    });
    expectProblemDetails(badSubmit, 400, { requireErrors: true });
  });

  test('EX-F17-T2-06: Unauthenticated PATCH /draft and POST /submit return 401 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const anon = api.withToken(null);
    const dummyId = '00000000-0000-0000-0000-000000000099';

    const unauthDraft = await anon.saveExamDraft(dummyId, { answers: [] });
    expectProblemDetails(unauthDraft, 401);

    const unauthSubmit = await anon.submitExam(dummyId, {
      submissionReason: 'Timeout',
      answers: [],
    });
    expectProblemDetails(unauthSubmit, 401);
  });
});
