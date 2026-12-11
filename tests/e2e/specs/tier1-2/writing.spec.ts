import { expect, Page, test } from '@playwright/test';
import {
  ensureMockAiConfigured,
  probeMockAiChat,
} from '../../helpers/ai-config';
import {
  ApiClient,
  CefrLevel,
  TopicDto,
  WritingSubmitResponse,
} from '../../helpers/api-client';
import {
  createGuestUser,
  createRegisteredUser,
  loginViaUi,
} from '../../helpers/auth';
import { env } from '../../helpers/env';
import { ROUTES, selectors } from '../../helpers/selectors';

const WRITING_SUBSCALES = [
  'content',
  'communicativeAchievement',
  'organisation',
  'language',
] as const;

function buildWordsEssay(targetWordCount: number): string {
  const sentences = [
    'Learning English helps people communicate across cultures and build meaningful professional relationships.',
    'Daily practice with authentic reading materials and structured writing tasks steadily improves fluency.',
    'Furthermore, organizing ideas into clear paragraphs with supporting examples makes arguments persuasive.',
    'Finally, reviewing grammar and vocabulary feedback ensures continuous progress toward advanced proficiency.',
  ];
  const words: string[] = [];
  let idx = 0;
  while (words.length < targetWordCount) {
    const tokens = sentences[idx % sentences.length].split(' ');
    for (const token of tokens) {
      if (words.length < targetWordCount) {
        words.push(token);
      }
    }
    idx++;
  }
  return words.join(' ');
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

function getEssayEditor(page: Page) {
  return page
    .getByLabel(/essay|your\s*response|writing\s*area|write\s*your/i)
    .or(page.locator('textarea').last())
    .first();
}

function assertValidWritingEvaluation(result: WritingSubmitResponse, expectedMinWords?: number): void {
  expect(typeof result.wordCount).toBe('number');
  if (expectedMinWords !== undefined) {
    expect(result.wordCount).toBeGreaterThanOrEqual(expectedMinWords);
  }
  for (const key of WRITING_SUBSCALES) {
    expect(typeof result.scores[key]).toBe('number');
    expect(result.scores[key]).toBeGreaterThanOrEqual(0);
    expect(result.scores[key]).toBeLessThanOrEqual(5);
  }
  expect(typeof result.scores.total).toBe('number');
  expect(result.scores.total).toBeGreaterThanOrEqual(0);
  expect(result.scores.total).toBeLessThanOrEqual(20);
  expect(result.overallFeedback.trim().length).toBeGreaterThan(0);
  expect(Array.isArray(result.corrections)).toBeTruthy();
  expect(Array.isArray(result.improvementTips)).toBeTruthy();
  expect(result.improvementTips.length).toBeGreaterThan(0);
}

test.describe('Feature #13: Writing Topic Generation & Evaluation — Tier 1 (Happy Path)', () => {
  test('W-T1-01: A1 Writing UI flow generates prompt, updates live word counter, and renders 4-subscale rubric + corrections', async ({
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
    await selectors.skillTab(page, 'Writing').first().click();
    await selectCefrAndTopicInUi(page, 'A1', topics[0].title);

    const promptPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/writing/prompt') &&
        res.request().method() === 'POST'
    );
    await page
      .getByRole('button', { name: /generate|get\s*prompt|new\s*prompt|start\s*writing/i })
      .first()
      .click();
    const promptHttp = await promptPromise;
    expect(promptHttp.status()).toBe(200);
    const promptData = (await promptHttp.json()) as {
      sessionId: string;
      promptText: string;
      taskType: string;
      minWords: number;
      maxWords: number;
    };

    expect(promptData.promptText.trim().length).toBeGreaterThan(10);
    expect(promptData.minWords).toBeGreaterThanOrEqual(15);
    await expect(page.getByText(promptData.promptText.trim().slice(0, 20))).toBeVisible();

    const essay = buildWordsEssay(20);
    const editor = getEssayEditor(page);
    await editor.fill(essay);

    // Live word counter updates
    await expect(selectors.wordCounter(page).first()).toContainText(/\b20\b/);

    const submitPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/practice/writing/${promptData.sessionId}/submit`) &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    const submitHttp = await submitPromise;
    expect(submitHttp.status()).toBe(200);
    const evaluated = (await submitHttp.json()) as WritingSubmitResponse;

    assertValidWritingEvaluation(evaluated, 20);
    await expect(page.getByText(evaluated.overallFeedback.trim().slice(0, 20))).toBeVisible();
    await expect(page.getByText(/organisation/i).first()).toBeVisible();
  });

  test('W-T1-02: A2 KET GuidedEmail (>=25w) and Story (>=35w) enforce word targets and British organisation rubric key', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const emailPrompt = await session.client.createWritingPrompt({
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      taskType: 'GuidedEmail',
    });
    expect(emailPrompt.status).toBe(200);
    expect(emailPrompt.data!.minWords).toBeGreaterThanOrEqual(25);
    expect(emailPrompt.data!.maxWords).toBeGreaterThanOrEqual(emailPrompt.data!.minWords);

    const storyPrompt = await session.client.createWritingPrompt({
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      taskType: 'Story',
    });
    expect(storyPrompt.status).toBe(200);
    expect(storyPrompt.data!.minWords).toBeGreaterThanOrEqual(35);

    const storyEssay = buildWordsEssay(42);
    const evalRes = await session.client.submitWriting(storyPrompt.data!.sessionId, {
      essayText: storyEssay,
    });
    expect(evalRes.status).toBe(200);
    assertValidWritingEvaluation(evalRes.data!, 40);
    expect('organisation' in evalRes.data!.scores).toBeTruthy();
  });

  test('W-T1-03: B1 Writing prompt and >=80-word essay evaluation via API', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    const promptRes = await session.client.createWritingPrompt({
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
      taskType: 'Article',
    });
    expect(promptRes.status).toBe(200);
    expect(promptRes.data!.minWords).toBeGreaterThanOrEqual(80);

    const essay = buildWordsEssay(95);
    const submitRes = await session.client.submitWriting(promptRes.data!.sessionId, {
      essayText: essay,
    });
    expect(submitRes.status).toBe(200);
    assertValidWritingEvaluation(submitRes.data!, 90);
  });

  test('W-T1-04: B2 Writing UI flow evaluates >=140-word essay with live counter and corrections list', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B2');

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Writing').first().click();
    await selectCefrAndTopicInUi(page, 'B2', topics[0].title);

    const taskSelect = page.getByLabel(/task\s*type/i);
    if ((await taskSelect.count()) > 0) {
      const options = await taskSelect.first().locator('option').allTextContents();
      const essayOpt = options.find((o) => /essay|report/i.test(o));
      if (essayOpt) {
        await taskSelect.first().selectOption({ label: essayOpt });
      }
    }

    const promptPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/writing/prompt') &&
        res.request().method() === 'POST'
    );
    await page
      .getByRole('button', { name: /generate|get\s*prompt|new\s*prompt|start\s*writing/i })
      .first()
      .click();
    const promptHttp = await promptPromise;
    expect(promptHttp.status()).toBe(200);
    const promptData = (await promptHttp.json()) as {
      sessionId: string;
      minWords: number;
    };
    expect(promptData.minWords).toBeGreaterThanOrEqual(140);

    const essay = buildWordsEssay(150);
    await getEssayEditor(page).fill(essay);
    await expect(selectors.wordCounter(page).first()).toContainText(/\b150\b/);

    const submitPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/practice/writing/${promptData.sessionId}/submit`) &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    const submitHttp = await submitPromise;
    expect(submitHttp.status()).toBe(200);
    const evaluated = (await submitHttp.json()) as WritingSubmitResponse;
    assertValidWritingEvaluation(evaluated, 145);

    await expect(page.getByText(evaluated.overallFeedback.trim().slice(0, 20))).toBeVisible();
    await expect(page.getByText(evaluated.improvementTips[0].trim().slice(0, 20))).toBeVisible();
  });

  test('W-T1-05: C1 Writing prompt (StartUp 8) and >=220-word essay rubric evaluation', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'C1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'C1');

    const promptRes = await session.client.createWritingPrompt({
      cefrLevel: 'C1',
      topicIds: [topics[0].id],
      taskType: 'Essay',
    });
    expect(promptRes.status).toBe(200);
    expect(promptRes.data!.minWords).toBeGreaterThanOrEqual(220);

    const essay = buildWordsEssay(235);
    const submitRes = await session.client.submitWriting(promptRes.data!.sessionId, {
      essayText: essay,
    });
    expect(submitRes.status).toBe(200);
    assertValidWritingEvaluation(submitRes.data!, 220);
  });

  test('W-T1-06: Writing prompt without optional taskType auto-selects taskType and supports multi-topic prompts', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');
    const selectedIds = topics.slice(0, Math.min(2, topics.length)).map((t) => t.id);

    const promptRes = await session.client.createWritingPrompt({
      cefrLevel: 'B1',
      topicIds: selectedIds,
    });
    expect(promptRes.status).toBe(200);
    const data = promptRes.data!;
    expect(data.sessionId).toBeTruthy();
    expect(data.taskType.trim().length).toBeGreaterThan(0);
    expect(data.promptText.trim().length).toBeGreaterThan(10);
    expect(data.minWords).toBeGreaterThan(0);
    expect(data.maxWords).toBeGreaterThanOrEqual(data.minWords);
    if (data.checklistHints) {
      expect(Array.isArray(data.checklistHints)).toBeTruthy();
    }
  });

  test('W-T1-07: Completed Writing evaluation persists in /api/history, /api/history/{id}, and /history UI reload', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const guest = await createGuestUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(guest.client);
    const topics = await fetchTopicsForCefr(guest.client, 'A2');

    const promptRes = await guest.client.createWritingPrompt({
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      taskType: 'GuidedEmail',
    });
    expect(promptRes.status).toBe(200);
    const sessionId = promptRes.data!.sessionId;

    const submitRes = await guest.client.submitWriting(sessionId, {
      essayText: buildWordsEssay(32),
    });
    expect(submitRes.status).toBe(200);

    const histList = await guest.client.getHistory({ skill: 'Writing', cefr: 'A2' });
    expect(histList.status).toBe(200);
    const found = histList.data!.items.find((item) => item.attemptId === sessionId);
    expect(found).toBeTruthy();
    expect(found!.cefrLevel).toBe('A2');

    const histDetail = await guest.client.getHistoryDetail(sessionId);
    expect(histDetail.status).toBe(200);
    expect(histDetail.data!.attemptId).toBe(sessionId);
    expect(histDetail.data!.overallFeedback).toBeTruthy();

    // Verify /history UI persistence across reload for registered user
    const reg = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(reg.client);
    const b1Topics = await fetchTopicsForCefr(reg.client, 'B1');
    const regPrompt = await reg.client.createWritingPrompt({
      cefrLevel: 'B1',
      topicIds: [b1Topics[0].id],
    });
    expect(regPrompt.status).toBe(200);
    expect(
      (
        await reg.client.submitWriting(regPrompt.data!.sessionId, {
          essayText: buildWordsEssay(85),
        })
      ).status
    ).toBe(200);

    await loginViaUi(page, { email: reg.email!, password: reg.password! });
    await page.goto(ROUTES.history);
    await expect(page.getByText(/writing/i).first()).toBeVisible();
    await page.reload();
    await expect(page.getByText(/writing/i).first()).toBeVisible();
  });
});

test.describe('Feature #13: Writing Topic Generation & Evaluation — Tier 2 (Boundary & Error Cases)', () => {
  test('W-T2-01: Empty and whitespace-only essayText rejected with 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const promptRes = await session.client.createWritingPrompt({
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
    });
    expect(promptRes.status).toBe(200);
    const sessionId = promptRes.data!.sessionId;

    const emptyRes = await session.client.submitWriting(sessionId, { essayText: '' });
    expect(emptyRes.status).toBe(400);
    expect(emptyRes.headers['content-type'] ?? '').toContain('problem+json');
    expect(emptyRes.problem).toBeTruthy();

    const whitespaceRes = await session.client.submitWriting(sessionId, {
      essayText: '   \n\t   ',
    });
    expect(whitespaceRes.status).toBe(400);
    expect(whitespaceRes.problem).toBeTruthy();
  });

  test('W-T2-02: Short (<5 words / below CEFR target) essay is still graded cleanly with rubric feedback', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B2');

    const promptRes = await session.client.createWritingPrompt({
      cefrLevel: 'B2',
      topicIds: [topics[0].id],
      taskType: 'Essay',
    });
    expect(promptRes.status).toBe(200);
    expect(promptRes.data!.minWords).toBeGreaterThanOrEqual(140);

    const shortRes = await session.client.submitWriting(promptRes.data!.sessionId, {
      essayText: 'I like music.',
    });
    expect(shortRes.status).toBe(200);
    const evaluation = shortRes.data!;
    expect(evaluation.wordCount).toBe(3);
    assertValidWritingEvaluation(evaluation);
    expect(evaluation.scores.total).toBeLessThan(20);
    expect(evaluation.overallFeedback.trim().length).toBeGreaterThan(0);
    expect(evaluation.improvementTips.length).toBeGreaterThan(0);
    for (const tip of evaluation.improvementTips) {
      expect(tip.trim().length).toBeGreaterThan(0);
    }
    const combinedGuidance = [evaluation.overallFeedback, ...evaluation.improvementTips].join(' ');
    expect(combinedGuidance.trim().length).toBeGreaterThan(10);
  });

  test('W-T2-03: Oversized (>5000 words) essayText boundary handled cleanly without 500 error', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'C1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'C1');

    const promptRes = await session.client.createWritingPrompt({
      cefrLevel: 'C1',
      topicIds: [topics[0].id],
    });
    expect(promptRes.status).toBe(200);

    const oversizedEssay = buildWordsEssay(5010);
    const res = await session.client.submitWriting(promptRes.data!.sessionId, {
      essayText: oversizedEssay,
    });
    expect(res.status).not.toBe(500);
    expect([400, 413, 422]).toContain(res.status);
    expect(res.problem).toBeTruthy();
  });

  test('W-T2-04: Unknown sessionId returns 404 and cross-user submitWriting is rejected (403/404)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const userA = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(userA.client);
    const topics = await fetchTopicsForCefr(userA.client, 'A2');

    const notFound = await userA.client.submitWriting(
      '00000000-0000-0000-0000-000000000099',
      { essayText: buildWordsEssay(25) }
    );
    expect(notFound.status).toBe(404);
    expect(notFound.problem).toBeTruthy();

    const promptA = await userA.client.createWritingPrompt({
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
    });
    expect(promptA.status).toBe(200);

    const userB = await createRegisteredUser(api, { targetCefr: 'A2' });
    const crossSubmit = await userB.client.submitWriting(promptA.data!.sessionId, {
      essayText: buildWordsEssay(25),
    });
    expect([403, 404]).toContain(crossSubmit.status);
  });

  test('W-T2-05: Invalid cefrLevel, empty topicIds [], unknown topicId, and unauthenticated calls rejected properly', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    const badCefr = await session.client.createWritingPrompt({
      cefrLevel: 'C2' as CefrLevel,
      topicIds: [topics[0].id],
    });
    expect(badCefr.status).toBe(400);
    expect(badCefr.problem).toBeTruthy();

    const emptyTopics = await session.client.createWritingPrompt({
      cefrLevel: 'B1',
      topicIds: [],
    });
    expect([200, 400]).toContain(emptyTopics.status);

    const unknownTopic = await session.client.createWritingPrompt({
      cefrLevel: 'B1',
      topicIds: ['00000000-0000-0000-0000-000000000000'],
    });
    expect([400, 404]).toContain(unknownTopic.status);
    expect(unknownTopic.problem).toBeTruthy();

    const anon = api.withToken(null);
    expect(
      (
        await anon.createWritingPrompt({
          cefrLevel: 'B1',
          topicIds: [topics[0].id],
        })
      ).status
    ).toBe(401);

    expect(
      (
        await anon.submitWriting('00000000-0000-0000-0000-000000000099', {
          essayText: 'Unauthorized essay.',
        })
      ).status
    ).toBe(401);
  });

  test('W-T2-06: Upstream AI failure returns 502 on both prompt and submit, and UI alert preserves typed draft', async ({
    page,
    request,
  }) => {
    const directFail = await probeMockAiChat(
      request,
      { messages: [{ role: 'user', content: 'Generate writing prompt' }] },
      { headers: { 'X-Mock-Fail': 'true' } }
    );
    expect(directFail.status).toBe(503);

    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    // Generate valid prompt first while AI is healthy
    const validPrompt = await session.client.createWritingPrompt({
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
    });
    expect(validPrompt.status).toBe(200);

    // Break AI config via unreachable port on mock-ai
    await ensureMockAiConfigured(session.client, {
      baseUrl: 'http://mock-ai:59999/v1',
    });

    const failPrompt = await session.client.createWritingPrompt({
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
    });
    expect(failPrompt.status).toBe(502);
    expect(failPrompt.problem).toBeTruthy();

    const failSubmit = await session.client.submitWriting(validPrompt.data!.sessionId, {
      essayText: buildWordsEssay(85),
    });
    expect(failSubmit.status).toBe(502);
    expect(failSubmit.problem).toBeTruthy();

    // Restore healthy AI -> generate in UI -> break AI -> submit in UI -> alert shown & draft preserved
    await ensureMockAiConfigured(session.client);
    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Writing').first().click();
    await selectCefrAndTopicInUi(page, 'B1', topics[0].title);

    const genPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/writing/prompt') &&
        res.request().method() === 'POST'
    );
    await page
      .getByRole('button', { name: /generate|get\s*prompt|new\s*prompt|start\s*writing/i })
      .first()
      .click();
    expect((await genPromise).status()).toBe(200);

    const draftText = buildWordsEssay(82);
    const editor = getEssayEditor(page);
    await editor.fill(draftText);

    await ensureMockAiConfigured(session.client, {
      providerMode: 'CustomEndpoint',
      baseUrl: env.mockAiUrl.replace(/\/v1$/i, ''),
      chatPath: '/v1/nonexistent-chat',
      sttPath: '/v1/audio/transcriptions',
      ttsPath: '/v1/audio/speech',
    });

    await selectors.submitButton(page).first().click();
    await expect(selectors.alertBanner(page).first()).toBeVisible();
    await expect(editor).toHaveValue(draftText);
  });

  test('W-T2-07: Special characters, quotes, Unicode, and HTML meta-characters in essayText evaluate safely without XSS or 500', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    const promptRes = await session.client.createWritingPrompt({
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
    });
    expect(promptRes.status).toBe(200);

    const adversarialEssay =
      'In modern cafés, "quotes" & <script>window.__xssTriggered=true;</script> symbols appear in essays. ' +
      'Line breaks:\n\tTab-indented résumé and naïve ideas with \\backslashes\\ should grade cleanly. ' +
      buildWordsEssay(70);

    const evalRes = await session.client.submitWriting(promptRes.data!.sessionId, {
      essayText: adversarialEssay,
    });
    expect(evalRes.status).toBe(200);
    assertValidWritingEvaluation(evalRes.data!);

    // Verify viewing attempt in /history UI never executes injected script
    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.historyDetail(promptRes.data!.sessionId));
    const xssFlag = await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__xssTriggered === true
    );
    expect(xssFlag).toBe(false);
  });
});
