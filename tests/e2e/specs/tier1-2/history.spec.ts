import fs from 'fs';
import path from 'path';
import { expect, test } from '@playwright/test';
import { ensureMockAiConfigured } from '../../helpers/ai-config';
import {
  ApiClient,
  ApiResponse,
  CefrLevel,
  ExamAnswerInput,
  PracticeAnswerInput,
  QuestionDto,
  Skill,
  TopicDto,
} from '../../helpers/api-client';
import { readAudioFixture } from '../../helpers/audio';
import {
  createGuestUser,
  createRegisteredUser,
  loginViaUi,
} from '../../helpers/auth';
import { env, uniqueEmail } from '../../helpers/env';
import { ROUTES, selectors } from '../../helpers/selectors';

const ALL_FOUR_SKILLS: Skill[] = ['Listening', 'Reading', 'Writing', 'Speaking'];
const SYLLABI_DIR = path.resolve(__dirname, '../../fixtures/syllabi');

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

async function fetchTopicsForCefr(
  client: ApiClient,
  cefr: CefrLevel
): Promise<TopicDto[]> {
  const res = await client.getCurriculumTopics({ cefr });
  const data = requireData(res, `getCurriculumTopics(${cefr})`);
  expect(data.topics.length).toBeGreaterThan(0);
  return data.topics;
}

function buildPracticeAnswers(questions: QuestionDto[]): PracticeAnswerInput[] {
  return questions.map((q) => ({
    questionId: q.id,
    answerText: q.options && q.options.length > 0 ? q.options[0] : 'sample answer',
  }));
}

async function createCompletedReadingAttempt(
  client: ApiClient,
  cefrLevel: CefrLevel,
  topicId: string
): Promise<{ attemptId: string; score: number; maxScore: number }> {
  const gen = requireData(
    await client.generateReading({
      cefrLevel,
      topicIds: [topicId],
      subMode: 'Comprehension',
      questionCount: 3,
    }),
    'generateReading'
  );
  const sub = requireData(
    await client.submitReading(gen.sessionId, {
      answers: buildPracticeAnswers(gen.questions),
    }),
    'submitReading'
  );
  return {
    attemptId: gen.sessionId,
    score: sub.score,
    maxScore: sub.maxScore,
  };
}

async function createCompletedListeningAttempt(
  client: ApiClient,
  cefrLevel: CefrLevel,
  topicId: string
): Promise<{ attemptId: string; score: number; maxScore: number }> {
  const gen = requireData(
    await client.generateListening({
      cefrLevel,
      topicIds: [topicId],
      questionCount: 3,
      generateAudio: false,
    }),
    'generateListening'
  );
  const sub = requireData(
    await client.submitListening(gen.sessionId, {
      answers: buildPracticeAnswers(gen.questions),
    }),
    'submitListening'
  );
  return {
    attemptId: gen.sessionId,
    score: sub.score,
    maxScore: sub.maxScore,
  };
}

async function createCompletedWritingAttempt(
  client: ApiClient,
  cefrLevel: CefrLevel,
  topicId: string
): Promise<{ attemptId: string }> {
  const prompt = requireData(
    await client.createWritingPrompt({
      cefrLevel,
      topicIds: [topicId],
    }),
    'createWritingPrompt'
  );
  requireData(
    await client.submitWriting(prompt.sessionId, {
      essayText:
        'I enjoy learning English every day because it helps me communicate at work and understand international news articles clearly. Practicing writing improves my grammar and organization.',
    }),
    'submitWriting'
  );
  return { attemptId: prompt.sessionId };
}

async function createCompletedSyllabusAttempt(
  client: ApiClient
): Promise<{ attemptId: string; score: number; maxScore: number }> {
  const ketContent = fs.readFileSync(path.join(SYLLABI_DIR, 'ket-sample.json'), 'utf8');
  const genRes = await client.generateExamFromSyllabus({
    format: 'Json',
    content: ketContent,
    shuffleQuestions: true,
    shuffleOptions: true,
  });
  expect(genRes.status, `generateExamFromSyllabus failed: ${genRes.rawText}`).toBe(201);
  const exam = requireData(genRes, 'generateExamFromSyllabus');

  requireData(await client.startExam(exam.examId), 'startExam SyllabusExam');
  const wav = readAudioFixture('sample-speech.wav');
  const answers: ExamAnswerInput[] = [];
  for (const q of exam.questions) {
    if (q.skill === 'Speaking') {
      const up = requireData(
        await client.uploadExamSpeaking(exam.examId, q.id, {
          name: 'sample-speech.wav',
          mimeType: 'audio/wav',
          buffer: wav,
        }),
        'uploadExamSpeaking SyllabusExam'
      );
      answers.push({
        examQuestionId: q.id,
        audioAssetId: up.audioAssetId,
        answerText: up.transcript,
      });
    } else if (q.skill === 'Writing') {
      answers.push({
        examQuestionId: q.id,
        answerText:
          'Hi Sam, take the bus from the train station down High Street and turn left at the library to reach my office.',
      });
    } else {
      answers.push({
        examQuestionId: q.id,
        answerText: q.options?.[0] ?? 'goes',
      });
    }
  }

  const sub = requireData(
    await client.submitExam(exam.examId, {
      submissionReason: 'Manual',
      answers,
    }),
    'submitExam SyllabusExam'
  );
  expect(sub.status).toBe('Submitted');
  return {
    attemptId: exam.examId,
    score: sub.totalScore,
    maxScore: sub.maxScore,
  };
}

// ============================================================================
// Feature #4 (History): Attempt History Persistence & Drill-Down — Tier 1
// ============================================================================
test.describe('Feature #4: Learning History & Drill-Down — Tier 1 (Happy Path)', () => {
  test('HI-F04-T1-01: Listening and Reading practice attempts persist in /api/history and /api/history/{attemptId}', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const listening = await createCompletedListeningAttempt(
      session.client,
      'A2',
      topics[0].id
    );
    const reading = await createCompletedReadingAttempt(
      session.client,
      'A2',
      topics[0].id
    );

    const list = requireData(await session.client.getHistory(), 'getHistory');
    expect(list.totalCount).toBeGreaterThanOrEqual(2);

    const listeningSummary = list.items.find((i) => i.attemptId === listening.attemptId);
    const readingSummary = list.items.find((i) => i.attemptId === reading.attemptId);
    expect(listeningSummary).toBeTruthy();
    expect(readingSummary).toBeTruthy();
    expect(listeningSummary?.score).toBe(listening.score);
    expect(listeningSummary?.maxScore).toBe(listening.maxScore);
    expect(readingSummary?.score).toBe(reading.score);
    expect(readingSummary?.maxScore).toBe(reading.maxScore);

    const readingDetail = requireData(
      await session.client.getHistoryDetail(reading.attemptId),
      'getHistoryDetail(reading)'
    );
    expect(readingDetail.attemptId).toBe(reading.attemptId);
    expect(readingDetail.cefrLevel).toBe('A2');
    expect((readingDetail.overallFeedback ?? '').trim().length).toBeGreaterThan(0);
    expect((readingDetail.items ?? []).length).toBeGreaterThanOrEqual(3);

    const listeningDetail = requireData(
      await session.client.getHistoryDetail(listening.attemptId),
      'getHistoryDetail(listening)'
    );
    expect(listeningDetail.attemptId).toBe(listening.attemptId);
    expect((listeningDetail.overallFeedback ?? '').trim().length).toBeGreaterThan(0);
    expect((listeningDetail.items ?? []).length).toBeGreaterThanOrEqual(3);
  });

  test('HI-F04-T1-02: Speaking Monologue, Speaking Dialogue, and Writing attempts persist with breakdown & feedback', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');
    const wav = readAudioFixture('sample-speech.wav');

    // 1. Speaking Monologue
    const mono = requireData(
      await session.client.evaluateSpeaking(
        {
          cefrLevel: 'B1',
          topicId: topics[0].id,
          promptText: 'Describe your favorite workplace skill.',
        },
        { name: 'sample-speech.wav', mimeType: 'audio/wav', buffer: wav }
      ),
      'evaluateSpeaking'
    );

    // 2. Speaking Dialogue (3-turn adjustable dialogue)
    const dialogueStart = requireData(
      await session.client.startDialogue({
        cefrLevel: 'B1',
        topicId: topics[0].id,
        maxTurns: 3,
      }),
      'startDialogue'
    );
    for (let t = 0; t < dialogueStart.maxTurns; t++) {
      const turnRes = requireData(
        await session.client.submitDialogueTurn(dialogueStart.dialogueId, {
          name: 'sample-speech.wav',
          mimeType: 'audio/wav',
          buffer: wav,
        }),
        `submitDialogueTurn(${t + 1})`
      );
      if (turnRes.isComplete) {
        break;
      }
    }

    // 3. Writing
    const writing = await createCompletedWritingAttempt(
      session.client,
      'B1',
      topics[0].id
    );

    const list = requireData(await session.client.getHistory(), 'getHistory');
    const ids = new Set(list.items.map((i) => i.attemptId));
    expect(ids.has(mono.sessionId)).toBe(true);
    expect(ids.has(dialogueStart.dialogueId)).toBe(true);
    expect(ids.has(writing.attemptId)).toBe(true);

    for (const attemptId of [mono.sessionId, dialogueStart.dialogueId, writing.attemptId]) {
      const detail = requireData(
        await session.client.getHistoryDetail(attemptId),
        `getHistoryDetail(${attemptId})`
      );
      expect(detail.attemptId).toBe(attemptId);
      expect((detail.overallFeedback ?? '').trim().length).toBeGreaterThan(0);
      expect(Object.keys(detail.breakdown ?? {}).length).toBeGreaterThan(0);
    }
  });

  test('HI-F04-T1-03: FourSkillExam (Submitted & TimedOut) and SyllabusExam attempts persist with breakdown and mode=SyllabusExam filter', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');
    const wav = readAudioFixture('sample-speech.wav');

    // Exam 1: Manual Submitted 4-Skill Exam
    const examSubmitted = requireData(
      await session.client.createExam({
        title: 'History 4-Skill Submitted Exam',
        mode: 'FourSkillExam',
        cefrLevel: 'A2',
        topicIds: [topics[0].id],
        skills: ALL_FOUR_SKILLS,
        configuredDurationMinutes: 30,
      }),
      'createExam Submitted'
    );
    requireData(await session.client.startExam(examSubmitted.examId), 'startExam Submitted');

    const answers: ExamAnswerInput[] = [];
    for (const q of examSubmitted.questions) {
      if (q.skill === 'Speaking') {
        const up = requireData(
          await session.client.uploadExamSpeaking(examSubmitted.examId, q.id, {
            name: 'sample-speech.wav',
            mimeType: 'audio/wav',
            buffer: wav,
          }),
          'uploadExamSpeaking'
        );
        answers.push({
          examQuestionId: q.id,
          audioAssetId: up.audioAssetId,
          answerText: up.transcript,
        });
      } else if (q.skill === 'Writing') {
        answers.push({
          examQuestionId: q.id,
          answerText:
            'Hi Sam, I can meet you near the station entrance at ten o clock tomorrow morning.',
        });
      } else {
        answers.push({
          examQuestionId: q.id,
          answerText: q.options?.[0] ?? 'goes',
        });
      }
    }
    const subOk = requireData(
      await session.client.submitExam(examSubmitted.examId, {
        submissionReason: 'Manual',
        answers,
      }),
      'submitExam Manual'
    );
    expect(subOk.status).toBe('Submitted');

    // Exam 2: Timeout TimedOut 4-Skill Exam
    const examTimedOut = requireData(
      await session.client.createExam({
        title: 'History 4-Skill TimedOut Exam',
        mode: 'FourSkillExam',
        cefrLevel: 'A2',
        topicIds: [topics[0].id],
        skills: ALL_FOUR_SKILLS,
        configuredDurationMinutes: 5,
      }),
      'createExam TimedOut'
    );
    requireData(await session.client.startExam(examTimedOut.examId), 'startExam TimedOut');
    const subTimeout = requireData(
      await session.client.submitExam(examTimedOut.examId, {
        submissionReason: 'Timeout',
        answers: [],
      }),
      'submitExam Timeout'
    );
    expect(subTimeout.status).toBe('TimedOut');

    const detailSubmitted = requireData(
      await session.client.getHistoryDetail(examSubmitted.examId),
      'detail Submitted'
    );
    expect(detailSubmitted.status).toBe('Submitted');
    expect(Object.keys(detailSubmitted.breakdown ?? {}).length).toBeGreaterThanOrEqual(4);

    const detailTimedOut = requireData(
      await session.client.getHistoryDetail(examTimedOut.examId),
      'detail TimedOut'
    );
    expect(detailTimedOut.status).toBe('TimedOut');
    expect(detailTimedOut.score).toBe(0);

    // Exam 3: Submitted SyllabusExam
    const syllabusAttempt = await createCompletedSyllabusAttempt(session.client);
    const syllabusList = requireData(
      await session.client.getHistory({ mode: 'SyllabusExam' }),
      'getHistory mode=SyllabusExam'
    );
    const syllabusSummary = syllabusList.items.find(
      (i) => i.attemptId === syllabusAttempt.attemptId
    );
    expect(syllabusSummary).toBeTruthy();
    expect(syllabusSummary?.status).toBe('Submitted');
    expect(syllabusSummary?.cefrLevel).toBe('A2');
    expect(syllabusList.items.some((i) => i.attemptId === examSubmitted.examId)).toBe(false);

    const detailSyllabus = requireData(
      await session.client.getHistoryDetail(syllabusAttempt.attemptId),
      'detail SyllabusExam'
    );
    expect(detailSyllabus.attemptId).toBe(syllabusAttempt.attemptId);
    expect(detailSyllabus.status).toBe('Submitted');
    expect(detailSyllabus.cefrLevel).toBe('A2');
    expect((detailSyllabus.overallFeedback ?? '').trim().length).toBeGreaterThan(0);
    expect(Object.keys(detailSyllabus.breakdown ?? {}).length).toBeGreaterThanOrEqual(4);
  });

  test('HI-F04-T1-04: GET /api/history pagination (page=1&pageSize=2, page=2&pageSize=2) returns accurate non-overlapping slices', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A1');

    const createdIds: string[] = [];
    for (let i = 0; i < 5; i++) {
      const attempt = await createCompletedReadingAttempt(
        session.client,
        'A1',
        topics[i % topics.length].id
      );
      createdIds.push(attempt.attemptId);
    }

    const page1 = requireData(
      await session.client.getHistory({ page: 1, pageSize: 2 }),
      'getHistory page 1'
    );
    const page2 = requireData(
      await session.client.getHistory({ page: 2, pageSize: 2 }),
      'getHistory page 2'
    );
    const page3 = requireData(
      await session.client.getHistory({ page: 3, pageSize: 2 }),
      'getHistory page 3'
    );

    expect(page1.totalCount).toBe(5);
    expect(page1.page).toBe(1);
    expect(page1.pageSize).toBe(2);
    expect(page1.items).toHaveLength(2);
    expect(page2.items).toHaveLength(2);
    expect(page3.items).toHaveLength(1);

    const allPagedIds = [
      ...page1.items.map((i) => i.attemptId),
      ...page2.items.map((i) => i.attemptId),
      ...page3.items.map((i) => i.attemptId),
    ];
    expect(new Set(allPagedIds).size).toBe(5);
    for (const id of createdIds) {
      expect(allPagedIds).toContain(id);
    }
  });

  test('HI-F04-T1-05: GET /api/history filters by cefr, skill, and mode, and UI /history filters update rows', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);

    const a1Topics = await fetchTopicsForCefr(session.client, 'A1');
    const b2Topics = await fetchTopicsForCefr(session.client, 'B2');

    const a1Reading = await createCompletedReadingAttempt(
      session.client,
      'A1',
      a1Topics[0].id
    );
    const b2Listening = await createCompletedListeningAttempt(
      session.client,
      'B2',
      b2Topics[0].id
    );
    const b2Exam = requireData(
      await session.client.createExam({
        title: 'B2 Filterable 4-Skill Exam',
        mode: 'FourSkillExam',
        cefrLevel: 'B2',
        topicIds: [b2Topics[0].id],
        skills: ALL_FOUR_SKILLS,
        configuredDurationMinutes: 20,
      }),
      'create B2 exam'
    );
    requireData(await session.client.startExam(b2Exam.examId), 'start B2 exam');
    requireData(
      await session.client.submitExam(b2Exam.examId, {
        submissionReason: 'Manual',
        answers: [],
      }),
      'submit B2 exam'
    );
    const a2SyllabusExam = await createCompletedSyllabusAttempt(session.client);

    const byCefrA1 = requireData(
      await session.client.getHistory({ cefr: 'A1' }),
      'filter cefr=A1'
    );
    expect(byCefrA1.items.some((i) => i.attemptId === a1Reading.attemptId)).toBe(true);
    expect(byCefrA1.items.every((i) => i.cefrLevel === 'A1')).toBe(true);

    const bySkillListening = requireData(
      await session.client.getHistory({ skill: 'Listening' }),
      'filter skill=Listening'
    );
    expect(bySkillListening.items.some((i) => i.attemptId === b2Listening.attemptId)).toBe(true);
    expect(bySkillListening.items.some((i) => i.attemptId === a1Reading.attemptId)).toBe(false);

    const byModeExam = requireData(
      await session.client.getHistory({ mode: 'FourSkillExam' }),
      'filter mode=FourSkillExam'
    );
    expect(byModeExam.items.some((i) => i.attemptId === b2Exam.examId)).toBe(true);
    expect(byModeExam.items.some((i) => i.attemptId === a1Reading.attemptId)).toBe(false);
    expect(byModeExam.items.some((i) => i.attemptId === a2SyllabusExam.attemptId)).toBe(false);

    const byModeSyllabus = requireData(
      await session.client.getHistory({ mode: 'SyllabusExam' }),
      'filter mode=SyllabusExam'
    );
    expect(byModeSyllabus.items.some((i) => i.attemptId === a2SyllabusExam.attemptId)).toBe(true);
    expect(byModeSyllabus.items.some((i) => i.attemptId === b2Exam.examId)).toBe(false);
    expect(byModeSyllabus.items.some((i) => i.attemptId === a1Reading.attemptId)).toBe(false);

    // UI /history filtering
    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.history);
    await expect(page.getByText('B2 Filterable 4-Skill Exam').first()).toBeVisible();

    const cefrFilter = selectors.historyCefrFilter(page).first();
    await expect(cefrFilter).toBeVisible();
    await cefrFilter.selectOption('A1');
    await expect(page.getByText('B2 Filterable 4-Skill Exam')).toHaveCount(0);
  });

  test('HI-F04-T1-06: UI /history -> /history/:attemptId drill-down persists across reload and retains Guest-to-Registered history', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const guest = await createGuestUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(guest.client);
    const topics = await fetchTopicsForCefr(guest.client, 'A2');

    // Guest completes an exam before upgrading
    const guestExam = requireData(
      await guest.client.createExam({
        title: 'Guest Continuity Midterm Exam',
        mode: 'FourSkillExam',
        cefrLevel: 'A2',
        topicIds: [topics[0].id],
        skills: ALL_FOUR_SKILLS,
        configuredDurationMinutes: 20,
      }),
      'guest createExam'
    );
    requireData(await guest.client.startExam(guestExam.examId), 'guest startExam');
    requireData(
      await guest.client.submitExam(guestExam.examId, {
        submissionReason: 'Manual',
        answers: [],
      }),
      'guest submitExam'
    );

    // Upgrade Guest -> Registered on the same user_id
    const upgradedEmail = uniqueEmail('upgraded-history');
    const upgradedPassword = 'TestPass123!';
    const upgraded = requireData(
      await guest.client.upgradeGuest({
        email: upgradedEmail,
        password: upgradedPassword,
        displayName: 'Upgraded History Learner',
      }),
      'upgradeGuest'
    );
    expect(upgraded.user.id).toBe(guest.user.id);
    expect(upgraded.user.isGuest).toBe(false);

    const upgradedClient = api.withToken(upgraded.token);
    const postUpgradeHistory = requireData(
      await upgradedClient.getHistory(),
      'post-upgrade history'
    );
    expect(postUpgradeHistory.items.some((i) => i.attemptId === guestExam.examId)).toBe(true);

    // Login as upgraded user in browser, navigate to /history, reload, drill down
    await loginViaUi(page, {
      email: upgradedEmail,
      password: upgradedPassword,
    });
    await page.goto(ROUTES.history);
    await expect(page.getByText('Guest Continuity Midterm Exam').first()).toBeVisible();

    await page.reload();
    await expect(page.getByText('Guest Continuity Midterm Exam').first()).toBeVisible();

    const detailLink = page
      .locator(`a[href*="${guestExam.examId}"]`)
      .or(page.getByRole('link', { name: /Guest Continuity Midterm Exam|view|detail/i }))
      .first();
    if ((await detailLink.count()) > 0) {
      await detailLink.click();
    } else {
      await page.getByText('Guest Continuity Midterm Exam').first().click();
    }

    await expect(page).toHaveURL(new RegExp(`/history/${guestExam.examId}(?:[?#]|$)`));
    await expect(page.getByText('Guest Continuity Midterm Exam').first()).toBeVisible();
    await expect(page.getByText(/overall\s*feedback|breakdown|submitted/i).first()).toBeVisible();

    await page.reload();
    await expect(page.getByText('Guest Continuity Midterm Exam').first()).toBeVisible();
  });
});

// ============================================================================
// Feature #4 (History): Boundary & Error Cases — Tier 2
// ============================================================================
test.describe('Feature #4: Learning History & Drill-Down — Tier 2 (Boundary & Error Cases)', () => {
  test('HI-F04-T2-01: Brand-new user empty history returns 200 items=[] and UI /history renders clean empty state', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A1' });

    const res = await session.client.getHistory();
    expect(res.status).toBe(200);
    const data = requireData(res, 'empty user history');
    expect(data.items).toEqual([]);
    expect(data.totalCount).toBe(0);
    expect(data.page).toBe(1);
    expect(data.pageSize).toBe(20);

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.history);
    await expect(
      page.getByText(/no\s*(attempts|history|records|results)|haven't completed/i).first()
    ).toBeVisible();
    await expect(selectors.alertBanner(page)).toHaveCount(0);
  });

  test('HI-F04-T2-02: Cross-user history isolation hides User A attempts from User B (404 on detail)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const userA = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(userA.client);
    const topics = await fetchTopicsForCefr(userA.client, 'A2');

    const attemptA = await createCompletedReadingAttempt(
      userA.client,
      'A2',
      topics[0].id
    );

    const userB = await createRegisteredUser(api, { targetCefr: 'A2' });
    const listB = requireData(await userB.client.getHistory(), 'User B getHistory');
    expect(listB.items.some((i) => i.attemptId === attemptA.attemptId)).toBe(false);

    const detailB = await userB.client.getHistoryDetail(attemptA.attemptId);
    expectProblemDetails(detailB, 404);
  });

  test('HI-F04-T2-03: Nonexistent UUID attemptId returns 404 ProblemDetails and UI handles unknown attempt cleanly', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    const missingId = '00000000-0000-0000-0000-000000000099';

    const res = await session.client.getHistoryDetail(missingId);
    expectProblemDetails(res, 404);

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.historyDetail(missingId));
    await expect(
      selectors
        .alertBanner(page)
        .or(page.getByText(/not\s*found|doesn't\s*exist|404|error/i))
        .first()
    ).toBeVisible();
  });

  test('HI-F04-T2-04: Malformed non-UUID attemptId rejected with 400 or 404 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });

    const res = await session.client.getHistoryDetail('not-a-valid-uuid');
    expectProblemDetails(res, [400, 404]);
  });

  test('HI-F04-T2-05: Invalid pagination and filter query parameters rejected with 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    const apiBase = env.apiOrigin.replace(/\/+$/, '');

    const invalidQueries = [
      'page=0',
      'pageSize=101',
      'cefr=Z9',
      'skill=InvalidSkill',
    ];

    for (const qs of invalidQueries) {
      const rawRes = await request.get(`${apiBase}/api/history?${qs}`, {
        headers: { Authorization: `Bearer ${session.token}` },
      });
      const bodyText = await rawRes.text();
      expect(rawRes.status(), `Expected 400 for ?${qs}, got ${rawRes.status()}: ${bodyText}`).toBe(
        400
      );
      expect(rawRes.headers()['content-type'] ?? '').toContain('problem+json');
      const parsed = JSON.parse(bodyText) as { status?: number; title?: string };
      expect(parsed.status).toBe(400);
      expect((parsed.title ?? '').trim().length).toBeGreaterThan(0);
    }
  });

  test('HI-F04-T2-06: Unauthenticated GET /api/history and GET /api/history/{attemptId} return 401 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const anon = api.withToken(null);

    const unauthList = await anon.getHistory();
    expectProblemDetails(unauthList, 401);

    const unauthDetail = await anon.getHistoryDetail(
      '00000000-0000-0000-0000-000000000001'
    );
    expectProblemDetails(unauthDetail, 401);
  });
});
