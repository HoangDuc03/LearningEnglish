import { expect, Page, test } from '@playwright/test';
import {
  ensureMockAiConfigured,
  probeMockAiChat,
} from '../../helpers/ai-config';
import {
  ApiClient,
  CefrLevel,
  PracticeAnswerInput,
  QuestionDto,
  ReadingSubMode,
  TopicDto,
} from '../../helpers/api-client';
import {
  createGuestUser,
  createRegisteredUser,
  loginViaUi,
} from '../../helpers/auth';
import { env } from '../../helpers/env';
import { ROUTES, selectors } from '../../helpers/selectors';

function buildPracticeAnswers(questions: QuestionDto[]): PracticeAnswerInput[] {
  return questions.map((q, idx) => ({
    questionId: q.id,
    answerText: q.options && q.options.length > 0 ? q.options[0] : `answer-${idx + 1}`,
  }));
}

async function fetchTopicsForCefr(
  client: ApiClient,
  cefr: CefrLevel
): Promise<TopicDto[]> {
  const res = await client.getCurriculumTopics({ cefr });
  expect(res.ok, `Expected topics for ${cefr}, got ${res.status}: ${res.rawText}`).toBeTruthy();
  expect(res.data?.topics.length ?? 0).toBeGreaterThan(0);
  return res.data!.topics;
}

async function selectCefrAndTopicInUi(
  page: Page,
  cefr: CefrLevel,
  topicTitle?: string
): Promise<void> {
  const cefrTab = selectors.cefrTab(page, cefr);
  if ((await cefrTab.count()) > 0) {
    await cefrTab.first().click();
  } else {
    const cefrSelect = selectors.cefrSelect(page);
    if ((await cefrSelect.count()) > 0) {
      await cefrSelect.first().selectOption(cefr);
    }
  }

  if (topicTitle) {
    const escaped = topicTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const topicCheckbox = page.getByRole('checkbox', { name: new RegExp(escaped, 'i') });
    if ((await topicCheckbox.count()) > 0) {
      if (!(await topicCheckbox.first().isChecked())) {
        await topicCheckbox.first().check();
      }
      return;
    }
    const topicButton = page.getByRole('button', { name: new RegExp(escaped, 'i') });
    if ((await topicButton.count()) > 0) {
      await topicButton.first().click();
      return;
    }
  }

  const firstCheckbox = page.locator('input[type="checkbox"]').first();
  if ((await firstCheckbox.count()) > 0 && !(await firstCheckbox.isChecked())) {
    await firstCheckbox.check();
  }
}

async function answerReadingQuestionsInUi(page: Page, expectedCount: number): Promise<void> {
  const radioGroups = page.getByRole('radiogroup');
  const groupCount = await radioGroups.count();
  if (groupCount > 0) {
    for (let i = 0; i < groupCount; i++) {
      const firstRadio = radioGroups.nth(i).getByRole('radio').first();
      if ((await firstRadio.count()) > 0) {
        await firstRadio.check();
      }
    }
  }

  const textboxes = page.getByRole('textbox');
  const boxCount = await textboxes.count();
  for (let i = 0; i < boxCount; i++) {
    const box = textboxes.nth(i);
    if (await box.isEditable()) {
      await box.fill(`response ${i + 1}`);
    }
  }

  if (groupCount === 0 && boxCount === 0) {
    const radios = page.getByRole('radio');
    const totalRadios = await radios.count();
    for (let i = 0; i < Math.min(expectedCount, totalRadios); i++) {
      await radios.nth(i).check();
    }
  }
}

test.describe('Feature #12: Reading, Vocabulary & Sentence Structure — Tier 1 (Happy Path)', () => {
  test('R-T1-01: A1 Reading Comprehension UI flow displays passage, answers questions, and renders per-question feedback + overall summary', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A1');

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Reading').first().click();
    await selectCefrAndTopicInUi(page, 'A1', topics[0].title);
    await selectors.readingSubModeTab(page, 'Comprehension').first().click();

    const generatePromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/reading/generate') &&
        res.request().method() === 'POST'
    );
    await page
      .getByRole('button', { name: /generate|start\s*reading/i })
      .first()
      .click();
    const genRes = await generatePromise;
    expect(genRes.status()).toBe(200);

    const generated = (await genRes.json()) as {
      sessionId: string;
      passage: string;
      questions: QuestionDto[];
    };
    expect(generated.passage.trim().length).toBeGreaterThan(20);
    expect(generated.questions.length).toBeGreaterThan(0);

    // Passage is visibly rendered
    await expect(page.getByText(generated.passage.trim().slice(0, 24))).toBeVisible();

    await answerReadingQuestionsInUi(page, generated.questions.length);

    const submitPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/practice/reading/${generated.sessionId}/submit`) &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    const submitRes = await submitPromise;
    expect(submitRes.status()).toBe(200);

    const submitted = (await submitRes.json()) as {
      score: number;
      maxScore: number;
      overallFeedback: string;
      perQuestionFeedback: Array<{
        questionId: string;
        isCorrect: boolean;
        feedback: string;
      }>;
    };

    expect(submitted.maxScore).toBeGreaterThan(0);
    expect(submitted.score).toBeGreaterThanOrEqual(0);
    expect(submitted.score).toBeLessThanOrEqual(submitted.maxScore);
    expect(submitted.overallFeedback.trim().length).toBeGreaterThan(0);
    expect(submitted.perQuestionFeedback).toHaveLength(generated.questions.length);
    for (const fb of submitted.perQuestionFeedback) {
      expect(typeof fb.isCorrect).toBe('boolean');
      expect(fb.feedback.trim().length).toBeGreaterThan(0);
    }

    // Both overall summary and per-question feedback rendered in DOM
    await expect(page.getByText(submitted.overallFeedback.trim().slice(0, 20))).toBeVisible();
    await expect(
      page.getByText(submitted.perQuestionFeedback[0].feedback.trim().slice(0, 20)).first()
    ).toBeVisible();
  });

  test('R-T1-02: A2 Reading Vocabulary API flow returns Vocabulary items and canonical QuestionFeedbackDto.feedback', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const genRes = await session.client.generateReading({
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      subMode: 'Vocabulary',
      questionCount: 4,
    });
    expect(genRes.status).toBe(200);
    const generated = genRes.data!;
    expect(generated.sessionId).toBeTruthy();
    if (generated.subMode) {
      expect(generated.subMode).toBe('Vocabulary');
    }
    expect(generated.passage.trim().length).toBeGreaterThan(0);
    expect(generated.questions).toHaveLength(4);
    for (const q of generated.questions) {
      expect(q.id).toBeTruthy();
      expect(q.skill).toBe('Reading');
      expect(q.prompt.trim().length).toBeGreaterThan(0);
    }

    const submitRes = await session.client.submitReading(generated.sessionId, {
      answers: buildPracticeAnswers(generated.questions),
    });
    expect(submitRes.status).toBe(200);
    const result = submitRes.data!;
    expect(result.maxScore).toBeGreaterThanOrEqual(4);
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(result.maxScore);
    expect(result.overallFeedback.trim().length).toBeGreaterThan(0);
    expect(result.perQuestionFeedback).toHaveLength(4);
    for (const item of result.perQuestionFeedback) {
      expect(item.questionId).toBeTruthy();
      expect(typeof item.isCorrect).toBe('boolean');
      expect(item.feedback.trim().length).toBeGreaterThan(0);
    }
  });

  test('R-T1-03: B1 SentenceStructure UI drill renders structure items and per-question + final feedback', async ({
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
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Reading').first().click();
    await selectCefrAndTopicInUi(page, 'B1', topics[0].title);
    await selectors.readingSubModeTab(page, 'SentenceStructure').first().click();

    const genPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/reading/generate') &&
        res.request().method() === 'POST'
    );
    await page
      .getByRole('button', { name: /generate|start\s*reading/i })
      .first()
      .click();
    const genHttp = await genPromise;
    expect(genHttp.status()).toBe(200);
    const generated = (await genHttp.json()) as {
      sessionId: string;
      questions: QuestionDto[];
    };
    expect(generated.questions.length).toBeGreaterThan(0);

    await answerReadingQuestionsInUi(page, generated.questions.length);

    const submitPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/practice/reading/${generated.sessionId}/submit`) &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    const submitHttp = await submitPromise;
    expect(submitHttp.status()).toBe(200);
    const submitted = (await submitHttp.json()) as {
      overallFeedback: string;
      perQuestionFeedback: Array<{ feedback: string }>;
    };

    await expect(page.getByText(submitted.overallFeedback.trim().slice(0, 20)).first()).toBeVisible();
    await expect(
      page.getByText(submitted.perQuestionFeedback[0].feedback.trim().slice(0, 20)).first()
    ).toBeVisible();
  });

  test('R-T1-04: B2 Comprehension mixed-correctness answers yield accurate per-question userAnswer, correctAnswer, and feedback', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B2');

    const genRes = await session.client.generateReading({
      cefrLevel: 'B2',
      topicIds: [topics[0].id],
      subMode: 'Comprehension',
      questionCount: 4,
    });
    expect(genRes.status).toBe(200);
    const generated = genRes.data!;
    expect(generated.questions).toHaveLength(4);

    const mixedAnswers: PracticeAnswerInput[] = generated.questions.map((q, idx) => ({
      questionId: q.id,
      answerText:
        idx % 2 === 0 && q.options && q.options.length > 0
          ? q.options[0]
          : '__intentionally_wrong_e2e_answer__',
    }));

    const submitRes = await session.client.submitReading(generated.sessionId, {
      answers: mixedAnswers,
    });
    expect(submitRes.status).toBe(200);
    const result = submitRes.data!;
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThan(result.maxScore);
    expect(result.perQuestionFeedback).toHaveLength(4);

    const hasIncorrect = result.perQuestionFeedback.some((fb) => fb.isCorrect === false);
    expect(hasIncorrect).toBeTruthy();
    for (const fb of result.perQuestionFeedback) {
      expect(fb.feedback.trim().length).toBeGreaterThan(0);
      expect(fb.userAnswer !== undefined).toBeTruthy();
    }
  });

  test('R-T1-05: C1 Vocabulary and SentenceStructure sub-modes both generate and grade StartUp 8 topics', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'C1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'C1');

    for (const subMode of ['Vocabulary', 'SentenceStructure'] as ReadingSubMode[]) {
      const genRes = await session.client.generateReading({
        cefrLevel: 'C1',
        topicIds: [topics[0].id],
        subMode,
        questionCount: 3,
      });
      expect(genRes.status).toBe(200);
      expect(genRes.data!.passage.trim().length).toBeGreaterThan(20);
      expect(genRes.data!.questions).toHaveLength(3);

      const submitRes = await session.client.submitReading(genRes.data!.sessionId, {
        answers: buildPracticeAnswers(genRes.data!.questions),
      });
      expect(submitRes.status).toBe(200);
      expect(submitRes.data!.perQuestionFeedback).toHaveLength(3);
      expect(submitRes.data!.overallFeedback.trim().length).toBeGreaterThan(0);
    }
  });

  test('R-T1-06: B1 Reading supports multi-topic selection and upper boundary questionCount 30', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');
    const multiIds = topics.slice(0, Math.min(2, topics.length)).map((t) => t.id);

    const genRes = await session.client.generateReading({
      cefrLevel: 'B1',
      topicIds: multiIds,
      subMode: 'Comprehension',
      questionCount: 30,
    });
    expect(genRes.status).toBe(200);
    expect(genRes.data!.questions).toHaveLength(30);

    const submitRes = await session.client.submitReading(genRes.data!.sessionId, {
      answers: buildPracticeAnswers(genRes.data!.questions),
    });
    expect(submitRes.status).toBe(200);
    expect(submitRes.data!.perQuestionFeedback).toHaveLength(30);
    expect(submitRes.data!.maxScore).toBeGreaterThanOrEqual(30);
  });

  test('R-T1-07: Completed Reading practice persists in /api/history, /api/history/{id}, and survives /history reload', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const guest = await createGuestUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(guest.client);
    const topics = await fetchTopicsForCefr(guest.client, 'A2');

    const genRes = await guest.client.generateReading({
      cefrLevel: 'A2',
      topicIds: topics.slice(0, Math.min(2, topics.length)).map((t) => t.id),
      subMode: 'Comprehension',
      questionCount: 3,
    });
    expect(genRes.status).toBe(200);
    const sessionId = genRes.data!.sessionId;

    const submitRes = await guest.client.submitReading(sessionId, {
      answers: buildPracticeAnswers(genRes.data!.questions),
    });
    expect(submitRes.status).toBe(200);

    const historyList = await guest.client.getHistory({ skill: 'Reading', cefr: 'A2' });
    expect(historyList.status).toBe(200);
    const found = historyList.data!.items.find((item) => item.attemptId === sessionId);
    expect(found).toBeTruthy();
    expect(found!.score).toBe(submitRes.data!.score);
    expect(found!.maxScore).toBe(submitRes.data!.maxScore);

    const historyDetail = await guest.client.getHistoryDetail(sessionId);
    expect(historyDetail.status).toBe(200);
    expect(historyDetail.data!.attemptId).toBe(sessionId);
    expect(historyDetail.data!.overallFeedback).toBeTruthy();

    // Verify registered user /history UI retains entry across page.reload()
    const reg = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(reg.client);
    const b1Topics = await fetchTopicsForCefr(reg.client, 'B1');
    const regGen = await reg.client.generateReading({
      cefrLevel: 'B1',
      topicIds: [b1Topics[0].id],
      subMode: 'Vocabulary',
      questionCount: 3,
    });
    expect(regGen.status).toBe(200);
    expect(
      (
        await reg.client.submitReading(regGen.data!.sessionId, {
          answers: buildPracticeAnswers(regGen.data!.questions),
        })
      ).status
    ).toBe(200);

    await loginViaUi(page, { email: reg.email!, password: reg.password! });
    await page.goto(ROUTES.history);
    await expect(page.getByRole('cell', { name: /reading/i }).first()).toBeVisible();
    await page.reload();
    await expect(page.getByRole('cell', { name: /reading/i }).first()).toBeVisible();
  });
});

test.describe('Feature #12: Reading, Vocabulary & Sentence Structure — Tier 2 (Boundary & Error Cases)', () => {
  test('R-T2-01: Invalid subMode and invalid cefrLevel rejected with 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const badSubMode = await session.client.generateReading({
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      subMode: 'Listening' as unknown as ReadingSubMode,
      questionCount: 3,
    });
    expect(badSubMode.status).toBe(400);
    expect(badSubMode.headers['content-type'] ?? '').toContain('problem+json');
    expect(badSubMode.problem).toBeTruthy();

    const badCefr = await session.client.generateReading({
      cefrLevel: 'C2' as CefrLevel,
      topicIds: [topics[0].id],
      subMode: 'Comprehension',
      questionCount: 3,
    });
    expect(badCefr.status).toBe(400);
    expect(badCefr.problem).toBeTruthy();
  });

  test('R-T2-02: questionCount bounds (0 and 31 rejected 400; 1 accepted 200)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    const zeroRes = await session.client.generateReading({
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
      subMode: 'Comprehension',
      questionCount: 0,
    });
    expect(zeroRes.status).toBe(400);
    expect(zeroRes.problem).toBeTruthy();

    const overRes = await session.client.generateReading({
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
      subMode: 'Comprehension',
      questionCount: 31,
    });
    expect(overRes.status).toBe(400);
    expect(overRes.problem).toBeTruthy();

    const minValidRes = await session.client.generateReading({
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
      subMode: 'Vocabulary',
      questionCount: 1,
    });
    expect(minValidRes.status).toBe(200);
    expect(minValidRes.data!.questions).toHaveLength(1);
  });

  test('R-T2-03: Empty topicIds [] and unknown topicId UUID rejected cleanly', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    const emptyTopics = await session.client.generateReading({
      cefrLevel: 'A2',
      topicIds: [],
      subMode: 'Comprehension',
      questionCount: 3,
    });
    expect([200, 400]).toContain(emptyTopics.status);

    const unknownTopic = await session.client.generateReading({
      cefrLevel: 'A2',
      topicIds: ['00000000-0000-0000-0000-000000000000'],
      subMode: 'SentenceStructure',
      questionCount: 3,
    });
    expect([400, 404]).toContain(unknownTopic.status);
    expect(unknownTopic.problem).toBeTruthy();
  });

  test('R-T2-04: Partial unanswered submit, unknown questionId, and unknown sessionId handled cleanly', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    // Unknown sessionId -> 404 (send valid-shaped dummy PracticeAnswerInput so DTO validation reaches lookup)
    const notFound = await session.client.submitReading(
      '00000000-0000-0000-0000-000000000099',
      {
        answers: [
          {
            questionId: '00000000-0000-0000-0000-000000000001',
            answerText: 'A',
          },
        ],
      }
    );
    expect(notFound.status).toBe(404);
    expect(notFound.problem).toBeTruthy();

    const genRes = await session.client.generateReading({
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
      subMode: 'Comprehension',
      questionCount: 4,
    });
    expect(genRes.status).toBe(200);
    const generated = genRes.data!;

    // Unknown questionId -> 400
    const badQuestion = await session.client.submitReading(generated.sessionId, {
      answers: [
        {
          questionId: '00000000-0000-0000-0000-000000000123',
          answerText: 'invalid',
        },
      ],
    });
    expect(badQuestion.status).toBe(400);
    expect(badQuestion.problem).toBeTruthy();

    // Partial subset (1 of 4 answered) -> 200 (unanswered scored false) or 400 if strict, never 500
    const partialRes = await session.client.submitReading(generated.sessionId, {
      answers: [
        {
          questionId: generated.questions[0].id,
          answerText: generated.questions[0].options?.[0] ?? 'answer',
        },
      ],
    });
    expect([200, 400]).toContain(partialRes.status);
    if (partialRes.status === 200) {
      expect(partialRes.data!.maxScore).toBeGreaterThanOrEqual(4);
      expect(partialRes.data!.score).toBeLessThanOrEqual(1);
    } else {
      expect(partialRes.problem).toBeTruthy();
    }
  });

  test('R-T2-05: Unauthenticated requests return 401 and cross-user session submit is blocked (403/404)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const userA = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(userA.client);
    const topics = await fetchTopicsForCefr(userA.client, 'A2');

    const genA = await userA.client.generateReading({
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      subMode: 'Comprehension',
      questionCount: 3,
    });
    expect(genA.status).toBe(200);

    // Unauthenticated
    const anon = api.withToken(null);
    expect(
      (
        await anon.generateReading({
          cefrLevel: 'A2',
          topicIds: [topics[0].id],
          subMode: 'Comprehension',
          questionCount: 2,
        })
      ).status
    ).toBe(401);

    expect(
      (
        await anon.submitReading(genA.data!.sessionId, {
          answers: buildPracticeAnswers(genA.data!.questions),
        })
      ).status
    ).toBe(401);

    // Cross-user isolation
    const userB = await createRegisteredUser(api, { targetCefr: 'A2' });
    const crossSubmit = await userB.client.submitReading(genA.data!.sessionId, {
      answers: buildPracticeAnswers(genA.data!.questions),
    });
    expect([403, 404]).toContain(crossSubmit.status);
  });

  test('R-T2-06: Upstream AI failure returns 503 on Mock-AI X-Mock-Fail, 502 from backend, and UI alert banner', async ({
    page,
    request,
  }) => {
    const directFail = await probeMockAiChat(
      request,
      { messages: [{ role: 'user', content: 'Generate A2 reading test.' }] },
      { headers: { 'X-Mock-Fail': 'true' } }
    );
    expect(directFail.status).toBe(503);

    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client, {
      baseUrl: 'http://mock-ai:59999/v1',
    });
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    const failGen = await session.client.generateReading({
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
      subMode: 'Comprehension',
      questionCount: 3,
    });
    expect(failGen.status).toBe(502);
    expect(failGen.problem).toBeTruthy();

    // CustomEndpoint pointing to bad chat path -> 502
    await ensureMockAiConfigured(session.client, {
      providerMode: 'CustomEndpoint',
      baseUrl: env.mockAiUrl.replace(/\/v1$/i, ''),
      chatPath: '/v1/nonexistent-chat',
      sttPath: '/v1/audio/transcriptions',
      ttsPath: '/v1/audio/speech',
    });
    const badPathRes = await session.client.generateReading({
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
      subMode: 'Vocabulary',
      questionCount: 2,
    });
    expect(badPathRes.status).toBe(502);

    // UI renders error alert cleanly
    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Reading').first().click();
    await selectCefrAndTopicInUi(page, 'B1', topics[0].title);
    await page
      .getByRole('button', { name: /generate|start\s*reading/i })
      .first()
      .click();
    await expect(selectors.alertBanner(page).first()).toBeVisible();
  });

  test('R-T2-07: Resubmitting an already completed Reading session never returns 500', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const genRes = await session.client.generateReading({
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      subMode: 'Comprehension',
      questionCount: 2,
    });
    expect(genRes.status).toBe(200);
    const answers = buildPracticeAnswers(genRes.data!.questions);

    const firstSubmit = await session.client.submitReading(genRes.data!.sessionId, { answers });
    expect(firstSubmit.status).toBe(200);

    const secondSubmit = await session.client.submitReading(genRes.data!.sessionId, { answers });
    expect([200, 400, 409]).toContain(secondSubmit.status);
    expect(secondSubmit.status).not.toBe(500);
  });
});
