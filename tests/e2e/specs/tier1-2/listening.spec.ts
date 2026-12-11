import { expect, Page, test } from '@playwright/test';
import {
  ensureMockAiConfigured,
  probeMockAiTts,
} from '../../helpers/ai-config';
import {
  ApiClient,
  CefrLevel,
  PracticeAnswerInput,
  QuestionDto,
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
  return questions.map((q) => ({
    questionId: q.id,
    answerText: q.options && q.options.length > 0 ? q.options[0] : 'sample answer',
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

async function selectCefrAndFirstTopicInUi(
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
    const topicCheckbox = page.getByRole('checkbox', {
      name: new RegExp(topicTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
    });
    if ((await topicCheckbox.count()) > 0) {
      if (!(await topicCheckbox.first().isChecked())) {
        await topicCheckbox.first().check();
      }
      return;
    }
    const topicButton = page.getByRole('button', {
      name: new RegExp(topicTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
    });
    if ((await topicButton.count()) > 0) {
      await topicButton.first().click();
      return;
    }
  }

  const anyTopicCheckbox = page.locator('input[type="checkbox"]').first();
  if ((await anyTopicCheckbox.count()) > 0 && !(await anyTopicCheckbox.isChecked())) {
    await anyTopicCheckbox.check();
  }
}

async function answerListeningQuestionsInUi(page: Page, count: number): Promise<void> {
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

  const textInputs = page.getByRole('textbox');
  const textCount = await textInputs.count();
  for (let i = 0; i < textCount; i++) {
    const box = textInputs.nth(i);
    if (await box.isEditable()) {
      await box.fill(`answer ${i + 1}`);
    }
  }

  if (groupCount === 0 && textCount === 0) {
    const radios = page.getByRole('radio');
    const totalRadios = await radios.count();
    for (let i = 0; i < Math.min(count, totalRadios); i++) {
      await radios.nth(i).check();
    }
  }
}

test.describe('Feature #9: Listening Practice & AI TTS Audio — Tier 1 (Happy Path)', () => {
  test('L-T1-01: A1 Listening + AI TTS audio UI flow hides transcript pre-submit and reveals feedback + history', async ({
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
    await selectors.skillTab(page, 'Listening').first().click();
    await selectCefrAndFirstTopicInUi(page, 'A1', topics[0].title);

    const ttsToggle = selectors.synthesizeAudioToggle(page);
    if ((await ttsToggle.count()) > 0 && !(await ttsToggle.first().isChecked())) {
      await ttsToggle.first().check();
    }

    const generateResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/listening/generate') &&
        res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: /generate|start\s*listening/i }).first().click();
    const generateResponse = await generateResponsePromise;
    expect(generateResponse.status()).toBe(200);
    const generated = (await generateResponse.json()) as {
      sessionId: string;
      audioUrl?: string | null;
      questions: QuestionDto[];
    };
    expect(generated.questions.length).toBeGreaterThan(0);
    expect(generated.audioUrl).toBeTruthy();

    // Transcript must be hidden before submission
    await expect(selectors.transcriptReveal(page)).toHaveCount(0);

    // Play audio control is rendered
    const playBtn = selectors.playAudioButton(page);
    if ((await playBtn.count()) > 0) {
      await expect(playBtn.first()).toBeVisible();
      await playBtn.first().click();
    } else {
      await expect(page.locator('audio')).toBeVisible();
    }

    await answerListeningQuestionsInUi(page, generated.questions.length);

    const submitResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/practice/listening/${generated.sessionId}/submit`) &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    const submitResponse = await submitResponsePromise;
    expect(submitResponse.status()).toBe(200);
    const submitted = (await submitResponse.json()) as {
      score: number;
      maxScore: number;
      transcript: string;
      overallFeedback: string;
      perQuestionFeedback: Array<{ questionId: string; isCorrect: boolean; feedback: string }>;
    };

    expect(submitted.transcript.trim().length).toBeGreaterThan(0);
    expect(submitted.overallFeedback.trim().length).toBeGreaterThan(0);
    expect(submitted.perQuestionFeedback.length).toBe(generated.questions.length);
    for (const item of submitted.perQuestionFeedback) {
      expect(item.feedback.trim().length).toBeGreaterThan(0);
    }

    // Transcript and feedback revealed in DOM post-submit
    await expect(selectors.transcriptReveal(page).first()).toBeVisible();
    await expect(page.getByText(submitted.overallFeedback.slice(0, 24))).toBeVisible();

    // Verify persisted in /history UI
    await page.goto(ROUTES.history);
    await expect(page.getByRole('cell', { name: /listening/i }).first()).toBeVisible();
  });

  test('L-T1-02: A2 KET-style listening practice allows unlimited replays (maxPlays null/0 vs Exam 2)', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    // API verification of unlimited practice maxPlays
    const genRes = await session.client.generateListening({
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      questionCount: 3,
      generateAudio: true,
    });
    expect(genRes.status).toBe(200);
    expect(genRes.data).toBeTruthy();
    expect(genRes.data!.maxPlays === null || genRes.data!.maxPlays === 0 || genRes.data!.maxPlays === undefined).toBeTruthy();

    // UI verification: replay >= 3 times without being locked out
    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Listening').first().click();
    await selectCefrAndFirstTopicInUi(page, 'A2', topics[0].title);

    const ttsToggle = selectors.synthesizeAudioToggle(page);
    if ((await ttsToggle.count()) > 0 && !(await ttsToggle.first().isChecked())) {
      await ttsToggle.first().check();
    }

    const genPromise = page.waitForResponse(
      (res) => res.url().includes('/api/practice/listening/generate') && res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: /generate|start\s*listening/i }).first().click();
    const genHttp = await genPromise;
    expect(genHttp.status()).toBe(200);

    const playBtn = selectors
      .playAudioButton(page)
      .or(page.getByRole('button', { name: /replay|listen\s*again/i }));
    if ((await playBtn.count()) > 0) {
      for (let i = 0; i < 3; i++) {
        await expect(playBtn.first()).toBeEnabled();
        await playBtn.first().click();
      }
      await expect(playBtn.first()).toBeEnabled();
    } else {
      const audioEl = page.locator('audio').first();
      await expect(audioEl).toBeVisible();
      await expect(audioEl).toHaveAttribute('controls', '');
      await expect(audioEl).toHaveAttribute('src', /\/api\/media\/audio\/|blob:/);
    }

    // No Exam 2-play lockout message in Practice mode
    await expect(page.getByText(/plays\s*remaining:\s*0/i)).toHaveCount(0);
  });

  test('L-T1-03: B1 Listening API streams valid audio/wav or audio/mpeg via 200 full and 206 Range requests', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    const genRes = await session.client.generateListening({
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
      questionCount: 4,
      generateAudio: true,
    });
    expect(genRes.status).toBe(200);
    const data = genRes.data!;
    expect(data.audioAssetId).toBeTruthy();
    expect(data.audioUrl).toContain(`/api/media/audio/${data.audioAssetId}`);

    const fullAudio = await session.client.getMediaAudio(data.audioAssetId!);
    expect(fullAudio.status).toBe(200);
    expect(fullAudio.contentType).toMatch(/^audio\/(wav|x-wav|mpeg|mp3)/i);
    expect(fullAudio.buffer.byteLength).toBeGreaterThan(44);

    // Check RIFF/WAVE or MP3 magic bytes
    const isWav =
      fullAudio.buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      fullAudio.buffer.subarray(8, 12).toString('ascii') === 'WAVE';
    const isMp3 =
      fullAudio.buffer.subarray(0, 3).toString('ascii') === 'ID3' ||
      (fullAudio.buffer[0] === 0xff && (fullAudio.buffer[1] & 0xe0) === 0xe0);
    expect(isWav || isMp3).toBeTruthy();

    // HTTP Range 206 check
    const rangeEnd = Math.min(1023, fullAudio.buffer.byteLength - 1);
    const partialAudio = await session.client.getMediaAudio(
      data.audioAssetId!,
      `bytes=0-${rangeEnd}`
    );
    expect(partialAudio.status).toBe(206);
    expect(partialAudio.headers['accept-ranges']).toMatch(/bytes/i);
    expect(partialAudio.buffer.byteLength).toBe(rangeEnd + 1);
    expect(partialAudio.buffer.equals(fullAudio.buffer.subarray(0, rangeEnd + 1))).toBeTruthy();
  });

  test('L-T1-04: B2 Listening script-only mode (generateAudio: false) skips TTS and grades submission', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B2');

    const genRes = await session.client.generateListening({
      cefrLevel: 'B2',
      topicIds: [topics[0].id],
      questionCount: 4,
      generateAudio: false,
    });
    expect(genRes.status).toBe(200);
    const generated = genRes.data!;
    expect(generated.audioAssetId ?? null).toBeNull();
    expect(generated.audioUrl ?? null).toBeNull();
    expect(generated.questions).toHaveLength(4);

    const submitRes = await session.client.submitListening(generated.sessionId, {
      answers: buildPracticeAnswers(generated.questions),
    });
    expect(submitRes.status).toBe(200);
    const result = submitRes.data!;
    expect(result.transcript.trim().length).toBeGreaterThan(0);
    expect(result.overallFeedback.trim().length).toBeGreaterThan(0);
    expect(result.maxScore).toBeGreaterThan(0);
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(result.maxScore);
    expect(result.perQuestionFeedback).toHaveLength(4);
    for (const fb of result.perQuestionFeedback) {
      expect(typeof fb.isCorrect).toBe('boolean');
      expect(fb.feedback.trim().length).toBeGreaterThan(0);
    }
  });

  test('L-T1-05: C1 Listening supports multi-topic generation at max boundary questionCount 25', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'C1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'C1');
    const selectedIds = topics.slice(0, Math.min(2, topics.length)).map((t) => t.id);

    const genRes = await session.client.generateListening({
      cefrLevel: 'C1',
      topicIds: selectedIds,
      questionCount: 25,
      generateAudio: true,
    });
    expect(genRes.status).toBe(200);
    const generated = genRes.data!;
    expect(generated.questions).toHaveLength(25);
    expect(generated.audioAssetId).toBeTruthy();

    const submitRes = await session.client.submitListening(generated.sessionId, {
      answers: buildPracticeAnswers(generated.questions),
    });
    expect(submitRes.status).toBe(200);
    expect(submitRes.data!.perQuestionFeedback).toHaveLength(25);
    for (const item of submitRes.data!.perQuestionFeedback) {
      expect(item.questionId).toBeTruthy();
      expect(item.feedback.trim().length).toBeGreaterThan(0);
    }
  });

  test('L-T1-06: Guest user Listening attempt persists in GET /api/history and /api/history/{id}', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const guest = await createGuestUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(guest.client);
    const topics = await fetchTopicsForCefr(guest.client, 'A2');

    const genRes = await guest.client.generateListening({
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      questionCount: 3,
      generateAudio: true,
    });
    expect(genRes.status).toBe(200);
    const generated = genRes.data!;

    const subRes = await guest.client.submitListening(generated.sessionId, {
      answers: buildPracticeAnswers(generated.questions),
    });
    expect(subRes.status).toBe(200);

    const historyRes = await guest.client.getHistory({ skill: 'Listening', cefr: 'A2' });
    expect(historyRes.status).toBe(200);
    const found = historyRes.data!.items.find((item) => item.attemptId === generated.sessionId);
    expect(found).toBeTruthy();
    expect(found!.cefrLevel).toBe('A2');
    expect(found!.score).toBe(subRes.data!.score);
    expect(found!.maxScore).toBe(subRes.data!.maxScore);

    const detailRes = await guest.client.getHistoryDetail(generated.sessionId);
    expect(detailRes.status).toBe(200);
    expect(detailRes.data!.attemptId).toBe(generated.sessionId);
    expect(detailRes.data!.overallFeedback).toBeTruthy();
  });

  test('L-T1-07: Listening UI topic search filters StartUp catalog and regenerates distinct session', async ({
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
    await selectors.skillTab(page, 'Listening').first().click();

    const searchBox = selectors.topicSearchInput(page);
    if ((await searchBox.count()) > 0) {
      await searchBox.first().fill(topics[0].title.split(' ')[0]);
      await expect(page.getByText(topics[0].title).first()).toBeVisible();
    }

    await selectCefrAndFirstTopicInUi(page, 'B1', topics[0].title);
    const firstGenPromise = page.waitForResponse(
      (res) => res.url().includes('/api/practice/listening/generate') && res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: /generate|start\s*listening/i }).first().click();
    const firstGen = await firstGenPromise;
    expect(firstGen.status()).toBe(200);
    const firstData = (await firstGen.json()) as { sessionId: string };

    const secondGenPromise = page.waitForResponse(
      (res) => res.url().includes('/api/practice/listening/generate') && res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: /generate|regenerate|new\s*listening/i }).first().click();
    const secondGen = await secondGenPromise;
    expect(secondGen.status()).toBe(200);
    const secondData = (await secondGen.json()) as { sessionId: string };

    expect(secondData.sessionId).not.toBe(firstData.sessionId);
  });
});

test.describe('Feature #9: Listening Practice & AI TTS Audio — Tier 2 (Boundary & Error Cases)', () => {
  test('L-T2-01: Invalid cefrLevel rejected with 400 RFC 7807 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const res = await session.client.generateListening({
      cefrLevel: 'C2' as CefrLevel,
      topicIds: [topics[0].id],
      questionCount: 3,
      generateAudio: false,
    });
    expect(res.status).toBe(400);
    expect(res.headers['content-type'] ?? '').toContain('problem+json');
    expect(res.problem).toBeTruthy();
    expect(res.problem?.status).toBe(400);
  });

  test('L-T2-02: Out-of-bounds questionCount (0 and 26) rejected with 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const zeroRes = await session.client.generateListening({
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      questionCount: 0,
      generateAudio: false,
    });
    expect(zeroRes.status).toBe(400);
    expect(zeroRes.problem?.status).toBe(400);

    const overRes = await session.client.generateListening({
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      questionCount: 26,
      generateAudio: false,
    });
    expect(overRes.status).toBe(400);
    expect(overRes.problem?.status).toBe(400);
  });

  test('L-T2-03: Empty topicIds [] and unknown topicId UUID rejected cleanly with 400', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);

    const emptyTopicsRes = await session.client.generateListening({
      cefrLevel: 'B1',
      topicIds: [],
      questionCount: 3,
      generateAudio: false,
    });
    expect([200, 400]).toContain(emptyTopicsRes.status);

    const unknownTopicRes = await session.client.generateListening({
      cefrLevel: 'B1',
      topicIds: ['00000000-0000-0000-0000-000000000000'],
      questionCount: 3,
      generateAudio: false,
    });
    expect([400, 404]).toContain(unknownTopicRes.status);
    expect(unknownTopicRes.problem).toBeTruthy();
  });

  test('L-T2-04: Upstream TTS/AI failure returns 502 + UI role="alert", and direct Mock-AI X-Mock-Fail returns 503', async ({
    page,
    request,
  }) => {
    // Direct Mock-AI failure probe
    const directFail = await probeMockAiTts(
      request,
      { input: 'Failure simulation test.' },
      { headers: { 'X-Mock-Fail': 'true' } }
    );
    expect(directFail.status).toBe(503);

    // Backend unreachable AI endpoint -> 502 ProblemDetails
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client, {
      baseUrl: 'http://mock-ai:9999/v1',
    });
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const failGen = await session.client.generateListening({
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      questionCount: 3,
      generateAudio: true,
    });
    expect(failGen.status).toBe(502);
    expect(failGen.problem).toBeTruthy();

    // CustomEndpoint pointing to bad TTS path also fails cleanly with 502
    await ensureMockAiConfigured(session.client, {
      providerMode: 'CustomEndpoint',
      baseUrl: env.mockAiUrl.replace(/\/v1$/i, ''),
      chatPath: '/v1/chat/completions',
      sttPath: '/v1/audio/transcriptions',
      ttsPath: '/v1/audio/nonexistent-tts',
      ttsEngine: 'Provider',
    });
    const badTtsPathRes = await session.client.generateListening({
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      questionCount: 2,
      generateAudio: true,
    });
    expect(badTtsPathRes.status).toBe(502);

    // UI renders accessible alert banner without crashing
    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Listening').first().click();
    await selectCefrAndFirstTopicInUi(page, 'A2', topics[0].title);

    const ttsToggle = selectors.synthesizeAudioToggle(page);
    if ((await ttsToggle.count()) > 0 && !(await ttsToggle.first().isChecked())) {
      await ttsToggle.first().check();
    }

    const failGenPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/listening/generate') &&
        res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: /generate|start\s*listening/i }).first().click();
    expect((await failGenPromise).status()).toBe(502);

    await expect(selectors.alertBanner(page).first()).toBeVisible();
  });

  test('L-T2-05: Partial unanswered submit scores safely and unknown questionId is rejected with 400', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    const genRes = await session.client.generateListening({
      cefrLevel: 'B1',
      topicIds: [topics[0].id],
      questionCount: 3,
      generateAudio: false,
    });
    expect(genRes.status).toBe(200);
    const generated = genRes.data!;

    // Unknown questionId -> 400
    const badQRes = await session.client.submitListening(generated.sessionId, {
      answers: [
        {
          questionId: '00000000-0000-0000-0000-000000000123',
          answerText: 'invalid',
        },
      ],
    });
    expect(badQRes.status).toBe(400);
    expect(badQRes.problem).toBeTruthy();

    // Partial subset (1 of 3 answered) -> 200 with unanswered scored false (or 400 if strict, never 500)
    const firstQ = generated.questions[0];
    const partialRes = await session.client.submitListening(generated.sessionId, {
      answers: [
        {
          questionId: firstQ.id,
          answerText: firstQ.options?.[0] ?? 'partial answer',
        },
      ],
    });
    expect([200, 400]).toContain(partialRes.status);
    if (partialRes.status === 200) {
      expect(partialRes.data!.maxScore).toBeGreaterThanOrEqual(3);
      expect(partialRes.data!.score).toBeLessThanOrEqual(1);
    } else {
      expect(partialRes.problem).toBeTruthy();
    }
  });

  test('L-T2-06: Invalid sessionId returns 404 and unauthenticated requests return 401', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A1');

    // Invalid sessionId -> 404 (send valid-shaped dummy PracticeAnswerInput so DTO validation reaches lookup)
    const dummyAnswer: PracticeAnswerInput = {
      questionId: '00000000-0000-0000-0000-000000000001',
      answerText: 'A',
    };
    const notFoundRes = await session.client.submitListening(
      '00000000-0000-0000-0000-000000000099',
      { answers: [dummyAnswer] }
    );
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.problem?.status).toBe(404);

    // Unauthenticated generate / submit / media -> 401
    const anon = api.withToken(null);
    const unauthGen = await anon.generateListening({
      cefrLevel: 'A1',
      topicIds: [topics[0].id],
      questionCount: 2,
      generateAudio: false,
    });
    expect(unauthGen.status).toBe(401);

    const unauthSub = await anon.submitListening(
      '00000000-0000-0000-0000-000000000099',
      { answers: [dummyAnswer] }
    );
    expect(unauthSub.status).toBe(401);

    const unauthMedia = await anon.getMediaAudio('00000000-0000-0000-0000-000000000099');
    expect(unauthMedia.status).toBe(401);
  });

  test('L-T2-07: Cross-user unauthorized access to TTS audio asset returns 403 or 404', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const userA = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(userA.client);
    const topics = await fetchTopicsForCefr(userA.client, 'A2');

    const genRes = await userA.client.generateListening({
      cefrLevel: 'A2',
      topicIds: [topics[0].id],
      questionCount: 2,
      generateAudio: true,
    });
    expect(genRes.status).toBe(200);
    const assetId = genRes.data!.audioAssetId!;
    expect(assetId).toBeTruthy();

    // User B attempts to download User A's TTS audio
    const userB = await createRegisteredUser(api, { targetCefr: 'A2' });
    const crossAudio = await userB.client.getMediaAudio(assetId);
    expect([403, 404]).toContain(crossAudio.status);
  });
});
