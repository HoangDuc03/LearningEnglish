import { expect, Page, test } from '@playwright/test';
import {
  ensureMockAiConfigured,
  probeMockAiStt,
} from '../../helpers/ai-config';
import {
  ApiClient,
  CefrLevel,
  DialogueFinalEvaluation,
  TopicDto,
} from '../../helpers/api-client';
import {
  AUDIO_FIXTURE_PATHS,
  buildSizedWavBuffer,
  buildValidMp3Buffer,
  buildWavBuffer,
  installMediaRecorderMock,
  readAudioFixture,
} from '../../helpers/audio';
import {
  createGuestUser,
  createRegisteredUser,
  loginViaUi,
} from '../../helpers/auth';
import { env } from '../../helpers/env';
import { ROUTES, selectors } from '../../helpers/selectors';

const MONOLOGUE_SCORE_KEYS = [
  'grammarAndVocabulary',
  'pronunciation',
  'discourseCoherence',
  'taskCompletion',
  'overallBand',
] as const;

const DIALOGUE_SCORE_KEYS = [
  'interactiveCommunication',
  'grammarAndVocabulary',
  'pronunciation',
  'coherence',
  'globalAchievement',
] as const;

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

function assertBoundedRubricScores(
  scores: Record<string, number>,
  expectedKeys: readonly string[]
): void {
  const keys = Object.keys(scores);
  expect(keys.length).toBeGreaterThanOrEqual(expectedKeys.length);
  for (const key of expectedKeys) {
    expect(key in scores, `Missing canonical rubric key "${key}"`).toBeTruthy();
    expect(typeof scores[key]).toBe('number');
    expect(scores[key]).toBeGreaterThanOrEqual(0);
    expect(scores[key]).toBeLessThanOrEqual(5);
  }
  for (const [, val] of Object.entries(scores)) {
    expect(typeof val).toBe('number');
    expect(val).toBeGreaterThanOrEqual(0);
    expect(val).toBeLessThanOrEqual(5);
  }
}

function assertValidDialogueEvaluation(
  evaluation: DialogueFinalEvaluation,
  expectedTurnCount: number
): void {
  assertBoundedRubricScores(evaluation.scores, DIALOGUE_SCORE_KEYS);
  expect(['A1', 'A2', 'B1', 'B2', 'C1']).toContain(evaluation.estimatedCefr);
  expect(evaluation.overallFeedback.trim().length).toBeGreaterThan(0);
  expect(Array.isArray(evaluation.perTurnTips)).toBeTruthy();
  expect(evaluation.perTurnTips.length).toBeGreaterThanOrEqual(1);
  expect(evaluation.perTurnTips.length).toBeLessThanOrEqual(expectedTurnCount);
  for (const tip of evaluation.perTurnTips) {
    expect((tip.tip ?? '').trim().length).toBeGreaterThan(0);
  }
  expect(Array.isArray(evaluation.improvementChecklist)).toBeTruthy();
  expect(evaluation.improvementChecklist.length).toBeGreaterThan(0);
}

// ============================================================================
// Feature #10: Speaking Recording & Audio Upload (Monologue)
// ============================================================================

test.describe('Feature #10: Speaking Recording & Audio Upload — Tier 1 (Happy Path)', () => {
  test('SM-T1-01: A1 Monologue UI file upload (.wav) displays transcript, 0-5 rubric scores, feedback, and improvement notes', async ({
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
    await selectors.skillTab(page, 'Speaking').first().click();

    const monologueToggle = selectors.speakingModeToggle(page, 'Monologue');
    if ((await monologueToggle.count()) > 0) {
      await monologueToggle.first().click();
    }
    await selectCefrAndTopicInUi(page, 'A1', topics[0].title);

    const promptInput = page.getByLabel(/prompt|topic\s*prompt|speaking\s*prompt/i);
    if ((await promptInput.count()) > 0 && (await promptInput.first().isEditable())) {
      await promptInput.first().fill('Introduce yourself and describe your home.');
    }

    await selectors.audioFileInput(page).setInputFiles(AUDIO_FIXTURE_PATHS['sample-speech.wav']);

    const evalPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/speaking/evaluate') &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    const evalRes = await evalPromise;
    expect(evalRes.status()).toBe(200);

    const body = (await evalRes.json()) as {
      sessionId: string;
      audioAssetId: string;
      transcript: string;
      scores: Record<string, number>;
      feedback: string;
      improvementNotes: string[];
    };

    expect(body.sessionId).toBeTruthy();
    expect(body.audioAssetId).toBeTruthy();
    expect(body.transcript.trim().length).toBeGreaterThan(0);
    expect(body.feedback.trim().length).toBeGreaterThan(0);
    expect(body.improvementNotes.length).toBeGreaterThan(0);
    assertBoundedRubricScores(body.scores, MONOLOGUE_SCORE_KEYS);

    // Assert rendered evaluation in DOM
    await expect(page.getByText(body.transcript.trim().slice(0, 20))).toBeVisible();
    await expect(page.getByText(body.feedback.trim().slice(0, 20))).toBeVisible();
    await expect(page.getByText(body.improvementNotes[0].trim().slice(0, 20))).toBeVisible();
  });

  test('SM-T1-02: A2 Monologue UI file upload (.mp3) evaluates audio and stores streamable media asset', async ({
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
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Speaking').first().click();

    const monologueToggle = selectors.speakingModeToggle(page, 'Monologue');
    if ((await monologueToggle.count()) > 0) {
      await monologueToggle.first().click();
    }
    await selectCefrAndTopicInUi(page, 'A2', topics[0].title);

    await selectors.audioFileInput(page).setInputFiles(AUDIO_FIXTURE_PATHS['sample-speech.mp3']);

    const evalPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/speaking/evaluate') &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    const evalRes = await evalPromise;
    expect(evalRes.status()).toBe(200);
    const body = (await evalRes.json()) as {
      audioAssetId: string;
      transcript: string;
      scores: Record<string, number>;
      feedback: string;
      improvementNotes: string[];
    };

    expect(body.audioAssetId).toBeTruthy();
    expect(body.improvementNotes.length).toBeGreaterThan(0);
    assertBoundedRubricScores(body.scores, MONOLOGUE_SCORE_KEYS);

    const mediaRes = await session.client.getMediaAudio(body.audioAssetId);
    expect(mediaRes.status).toBe(200);
    expect(mediaRes.buffer.byteLength).toBeGreaterThan(100);
  });

  test('SM-T1-03: B1 Monologue browser MediaRecorder capture (audio/webm;codecs=opus) records and evaluates cleanly', async ({
    page,
    request,
  }) => {
    await installMediaRecorderMock(page, { mimeType: 'audio/webm;codecs=opus' });

    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Speaking').first().click();

    const monologueToggle = selectors.speakingModeToggle(page, 'Monologue');
    if ((await monologueToggle.count()) > 0) {
      await monologueToggle.first().click();
    }
    await selectCefrAndTopicInUi(page, 'B1', topics[0].title);

    await selectors.recordStartButton(page).first().click();
    await expect(selectors.recordStopButton(page).first()).toBeVisible();
    await selectors.recordStopButton(page).first().click();

    const evalPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/speaking/evaluate') &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    const evalRes = await evalPromise;
    expect(evalRes.status()).toBe(200);

    const body = (await evalRes.json()) as {
      audioAssetId: string;
      transcript: string;
      scores: Record<string, number>;
      feedback: string;
    };
    expect(body.audioAssetId).toBeTruthy();
    expect(body.transcript.trim().length).toBeGreaterThan(0);
    assertBoundedRubricScores(body.scores, MONOLOGUE_SCORE_KEYS);
  });

  test('SM-T1-04: B2 Monologue browser MediaRecorder capture (audio/wav) produces all 5 rubric subscales in 0..5', async ({
    page,
    request,
  }) => {
    await installMediaRecorderMock(page, { mimeType: 'audio/wav' });

    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B2');

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Speaking').first().click();

    const monologueToggle = selectors.speakingModeToggle(page, 'Monologue');
    if ((await monologueToggle.count()) > 0) {
      await monologueToggle.first().click();
    }
    await selectCefrAndTopicInUi(page, 'B2', topics[0].title);

    await selectors.recordStartButton(page).first().click();
    await expect(selectors.recordStopButton(page).first()).toBeVisible();
    await selectors.recordStopButton(page).first().click();

    const evalPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/speaking/evaluate') &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    const evalRes = await evalPromise;
    expect(evalRes.status()).toBe(200);
    const body = (await evalRes.json()) as {
      transcript: string;
      scores: Record<string, number>;
      feedback: string;
      improvementNotes: string[];
    };

    for (const key of MONOLOGUE_SCORE_KEYS) {
      expect(typeof body.scores[key]).toBe('number');
      expect(body.scores[key]).toBeGreaterThanOrEqual(0);
      expect(body.scores[key]).toBeLessThanOrEqual(5);
    }
    expect(body.improvementNotes.length).toBeGreaterThan(0);
  });

  test('SM-T1-05: C1 Monologue API succeeds when optional topicId is omitted', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'C1' });
    await ensureMockAiConfigured(session.client);

    const res = await session.client.evaluateSpeaking(
      {
        cefrLevel: 'C1',
        promptText: 'Evaluate the ethical implications of artificial intelligence in creative industries.',
      },
      {
        name: 'c1-monologue.wav',
        mimeType: 'audio/wav',
        buffer: readAudioFixture('sample-speech.wav'),
      }
    );
    expect(res.status).toBe(200);
    expect(res.data).toBeTruthy();
    expect(res.data!.sessionId).toBeTruthy();
    expect(res.data!.audioAssetId).toBeTruthy();
    expect(res.data!.transcript.trim().length).toBeGreaterThan(0);
    expect(res.data!.feedback.trim().length).toBeGreaterThan(0);
    expect(res.data!.improvementNotes.length).toBeGreaterThan(0);
    assertBoundedRubricScores(res.data!.scores, MONOLOGUE_SCORE_KEYS);
  });

  test('SM-T1-06: Speaking Monologue with valid topicId persists attempt in /api/history and /api/history/{id}', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const guest = await createGuestUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(guest.client);
    const topics = await fetchTopicsForCefr(guest.client, 'A2');

    const evalRes = await guest.client.evaluateSpeaking(
      {
        cefrLevel: 'A2',
        topicId: topics[0].id,
        promptText: `Talk for 30 seconds about ${topics[0].title}.`,
      },
      {
        name: 'a2-topic-speech.wav',
        mimeType: 'audio/wav',
        buffer: buildWavBuffer({ durationSeconds: 0.5 }),
      }
    );
    expect(evalRes.status).toBe(200);
    const sessionId = evalRes.data!.sessionId;

    const listRes = await guest.client.getHistory({ skill: 'Speaking', cefr: 'A2' });
    expect(listRes.status).toBe(200);
    const found = listRes.data!.items.find((item) => item.attemptId === sessionId);
    expect(found).toBeTruthy();
    expect(found!.cefrLevel).toBe('A2');

    const detailRes = await guest.client.getHistoryDetail(sessionId);
    expect(detailRes.status).toBe(200);
    expect(detailRes.data!.attemptId).toBe(sessionId);
    expect(detailRes.data!.overallFeedback).toBeTruthy();
  });

  test('SM-T1-07: Synthetic MP3 generated by buildValidMp3Buffer passes magic-byte sniffing and evaluates', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    const mp3Buffer = buildValidMp3Buffer(24);
    expect(mp3Buffer[0]).toBe(0xff);
    expect((mp3Buffer[1] & 0xe0) === 0xe0).toBeTruthy();

    const evalRes = await session.client.evaluateSpeaking(
      {
        cefrLevel: 'B1',
        topicId: topics[0].id,
        promptText: 'Describe a memorable journey you took recently.',
      },
      {
        name: 'generated-valid.mp3',
        mimeType: 'audio/mpeg',
        buffer: mp3Buffer,
      }
    );
    expect(evalRes.status).toBe(200);
    expect(evalRes.data!.audioAssetId).toBeTruthy();
    expect(evalRes.data!.transcript.trim().length).toBeGreaterThan(0);

    const mediaRes = await session.client.getMediaAudio(evalRes.data!.audioAssetId);
    expect(mediaRes.status).toBe(200);
    expect(mediaRes.buffer.byteLength).toBe(mp3Buffer.byteLength);
  });
});

test.describe('Feature #10: Speaking Recording & Audio Upload — Tier 2 (Boundary & Error Cases)', () => {
  test('SM-T2-01: 0-byte empty.wav is rejected with 400 ProblemDetails and renders UI alert without crashing', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    const emptyBuf = readAudioFixture('empty.wav');
    expect(emptyBuf.byteLength).toBe(0);

    const apiRes = await session.client.evaluateSpeaking(
      {
        cefrLevel: 'A2',
        promptText: 'Describe your favorite meal.',
      },
      {
        name: 'empty.wav',
        mimeType: 'audio/wav',
        buffer: emptyBuf,
      }
    );
    expect(apiRes.status).toBe(400);
    expect(apiRes.problem).toBeTruthy();
    expect(apiRes.problem?.status).toBe(400);

    // UI upload of 0-byte file
    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Speaking').first().click();
    const monologueToggle = selectors.speakingModeToggle(page, 'Monologue');
    if ((await monologueToggle.count()) > 0) {
      await monologueToggle.first().click();
    }

    await selectors.audioFileInput(page).setInputFiles(AUDIO_FIXTURE_PATHS['empty.wav']);
    const submitBtn = selectors.submitButton(page).first();
    if (await submitBtn.isEnabled()) {
      await submitBtn.click();
    }
    await expect(selectors.alertBanner(page).first()).toBeVisible();
  });

  test('SM-T2-02: Magic-byte spoofed file (spoofed-text.mp3) is rejected with 400 ProblemDetails', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);

    const spoofedBuf = readAudioFixture('spoofed-text.mp3');
    expect(spoofedBuf.subarray(0, 4).toString('ascii')).toBe('This');

    const apiRes = await session.client.evaluateSpeaking(
      {
        cefrLevel: 'B1',
        promptText: 'Discuss your daily work routine.',
      },
      {
        name: 'spoofed-text.mp3',
        mimeType: 'audio/mpeg',
        buffer: spoofedBuf,
      }
    );
    expect(apiRes.status).toBe(400);
    expect(apiRes.problem).toBeTruthy();
    expect(apiRes.problem?.status).toBe(400);

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Speaking').first().click();
    const monologueToggle = selectors.speakingModeToggle(page, 'Monologue');
    if ((await monologueToggle.count()) > 0) {
      await monologueToggle.first().click();
    }
    await selectors.audioFileInput(page).setInputFiles(AUDIO_FIXTURE_PATHS['spoofed-text.mp3']);
    const submitBtn = selectors.submitButton(page).first();
    if (await submitBtn.isEnabled()) {
      await submitBtn.click();
    }
    await expect(selectors.alertBanner(page).first()).toBeVisible();
  });

  test('SM-T2-03: 25 MB boundary (26,214,400 bytes allowed; 26,214,401 bytes rejected with 413)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    const maxValidSize = 26_214_400; // 25 * 1024 * 1024
    const exactBoundaryBuf = buildSizedWavBuffer(maxValidSize);
    const okRes = await session.client.evaluateSpeaking(
      {
        cefrLevel: 'A2',
        promptText: 'Exact 25 MB boundary check.',
      },
      {
        name: 'exact-25mb.wav',
        mimeType: 'audio/wav',
        buffer: exactBoundaryBuf,
      }
    );
    expect(okRes.status).toBe(200);

    const oversizedBuf = buildSizedWavBuffer(maxValidSize + 1);
    const tooLargeRes = await session.client.evaluateSpeaking(
      {
        cefrLevel: 'A2',
        promptText: 'Oversized >25 MB boundary check.',
      },
      {
        name: 'oversized-25mb.wav',
        mimeType: 'audio/wav',
        buffer: oversizedBuf,
      }
    );
    expect(tooLargeRes.status).toBe(413);
    expect(tooLargeRes.problem).toBeTruthy();
  });

  test('SM-T2-04: Microphone permission denied (NotAllowedError) keeps file upload fallback operational', async ({
    browser,
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const deniedContext = await browser.newContext({ permissions: [] });
    try {
      const deniedPage = await deniedContext.newPage();
      await installMediaRecorderMock(deniedPage, { denyPermission: true });

      await loginViaUi(deniedPage, {
        email: session.email!,
        password: session.password!,
      });
      await deniedPage.goto(ROUTES.practice);
      await selectors.skillTab(deniedPage, 'Speaking').first().click();

      const monologueToggle = selectors.speakingModeToggle(deniedPage, 'Monologue');
      if ((await monologueToggle.count()) > 0) {
        await monologueToggle.first().click();
      }
      await selectCefrAndTopicInUi(deniedPage, 'A2', topics[0].title);

      const promptInput = deniedPage.getByLabel(/prompt|topic\s*prompt|speaking\s*prompt/i);
      if ((await promptInput.count()) > 0 && (await promptInput.first().isEditable())) {
        await promptInput.first().fill('Describe your daily routine.');
      }

      await selectors.recordStartButton(deniedPage).first().click();
      await expect(selectors.alertBanner(deniedPage).first()).toBeVisible();

      // File upload fallback remains visible and succeeds
      const fileInput = selectors.audioFileInput(deniedPage);
      await expect(fileInput).toBeAttached();
      await fileInput.setInputFiles(AUDIO_FIXTURE_PATHS['sample-speech.wav']);

      const evalPromise = deniedPage.waitForResponse(
        (res) =>
          res.url().includes('/api/practice/speaking/evaluate') &&
          res.request().method() === 'POST'
      );
      await selectors.submitButton(deniedPage).first().click();
      const evalRes = await evalPromise;
      expect(evalRes.status()).toBe(200);
    } finally {
      await deniedContext.close();
    }
  });

  test('SM-T2-05: Missing audio file or empty promptText returns 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    // Missing audio field in multipart form
    const missingAudioRes = await request.post(
      `${env.apiOrigin}/api/practice/speaking/evaluate`,
      {
        headers: {
          Authorization: `Bearer ${session.token}`,
        },
        multipart: {
          cefrLevel: 'A2',
          promptText: 'Describe your weekend.',
        },
      }
    );
    expect(missingAudioRes.status()).toBe(400);

    // Empty promptText
    const emptyPromptRes = await session.client.evaluateSpeaking(
      {
        cefrLevel: 'A2',
        promptText: '',
      },
      {
        name: 'sample.wav',
        mimeType: 'audio/wav',
        buffer: readAudioFixture('sample-speech.wav'),
      }
    );
    expect(emptyPromptRes.status).toBe(400);
    expect(emptyPromptRes.problem).toBeTruthy();
  });

  test('SM-T2-06: Invalid cefrLevel returns 400 and unauthenticated evaluateSpeaking returns 401', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);

    const wavFile = {
      name: 'sample.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('sample-speech.wav'),
    };

    const badCefr = await session.client.evaluateSpeaking(
      {
        cefrLevel: 'C2' as CefrLevel,
        promptText: 'Invalid CEFR check.',
      },
      wavFile
    );
    expect(badCefr.status).toBe(400);
    expect(badCefr.problem).toBeTruthy();

    const unauthRes = await api.withToken(null).evaluateSpeaking(
      {
        cefrLevel: 'B1',
        promptText: 'Unauthenticated check.',
      },
      wavFile
    );
    expect(unauthRes.status).toBe(401);
  });

  test('SM-T2-07: Upstream STT / AI failure returns 503 on Mock-AI probe, 502 from API, and UI alert banner', async ({
    page,
    request,
  }) => {
    const wavFile = {
      name: 'sample.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('sample-speech.wav'),
    };

    const mockFail = await probeMockAiStt(request, wavFile, {
      headers: { 'X-Mock-Fail': 'true' },
    });
    expect(mockFail.status).toBe(503);

    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    const topics = await fetchTopicsForCefr(session.client, 'B1');
    await ensureMockAiConfigured(session.client, {
      baseUrl: 'http://mock-ai:59999/v1',
    });

    const apiFail = await session.client.evaluateSpeaking(
      {
        cefrLevel: 'B1',
        promptText: 'Describe a festival in your country.',
      },
      wavFile
    );
    expect(apiFail.status).toBe(502);
    expect(apiFail.problem).toBeTruthy();

    // CustomEndpoint pointing to nonexistent STT path also returns 502
    await ensureMockAiConfigured(session.client, {
      providerMode: 'CustomEndpoint',
      baseUrl: env.mockAiUrl.replace(/\/v1$/i, ''),
      chatPath: '/v1/chat/completions',
      sttPath: '/v1/audio/nonexistent-stt',
      ttsPath: '/v1/audio/speech',
    });

    const badSttPathRes = await session.client.evaluateSpeaking(
      {
        cefrLevel: 'B1',
        promptText: 'Bad STT path check.',
      },
      wavFile
    );
    expect(badSttPathRes.status).toBe(502);

    // UI renders accessible error banner
    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Speaking').first().click();
    const monologueToggle = selectors.speakingModeToggle(page, 'Monologue');
    if ((await monologueToggle.count()) > 0) {
      await monologueToggle.first().click();
    }
    await selectCefrAndTopicInUi(page, 'B1', topics[0].title);

    const promptInput = page.getByLabel(/prompt|topic\s*prompt|speaking\s*prompt/i);
    if ((await promptInput.count()) > 0 && (await promptInput.first().isEditable())) {
      await promptInput.first().fill('Describe a festival in your country.');
    }

    await selectors.audioFileInput(page).setInputFiles(AUDIO_FIXTURE_PATHS['sample-speech.wav']);
    const uiFailPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/speaking/evaluate') &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    expect((await uiFailPromise).status()).toBe(502);

    await expect(selectors.alertBanner(page).first()).toBeVisible();
  });
});

// ============================================================================
// Feature #11: Conversational Speaking Q&A Dialogue (4/5/6 turns & 3-6 override)
// ============================================================================

test.describe('Feature #11: Conversational Speaking Q&A Dialogue — Tier 1 (Happy Path)', () => {
  test('SD-T1-01: A1 full 4-turn dialogue lifecycle via API returns turn questions and final evaluation on Turn 4', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A1');

    const startRes = await session.client.startDialogue({
      cefrLevel: 'A1',
      topicId: topics[0].id,
    });
    expect(startRes.status).toBe(200);
    const started = startRes.data!;
    expect(started.dialogueId).toBeTruthy();
    expect(started.maxTurns).toBe(4);
    expect(started.currentTurn).toBe(1);
    expect(started.examinerQuestion.trim().length).toBeGreaterThan(0);

    const wavFile = {
      name: 'reply.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('sample-speech.wav'),
    };

    for (let turn = 1; turn <= 4; turn++) {
      const turnRes = await session.client.submitDialogueTurn(started.dialogueId, wavFile);
      expect(turnRes.status).toBe(200);
      const data = turnRes.data!;
      expect(data.turnIndex).toBe(turn);
      expect(data.userTranscript.trim().length).toBeGreaterThan(0);

      if (turn < 4) {
        expect(data.isComplete).toBe(false);
        expect((data.nextQuestion ?? '').trim().length).toBeGreaterThan(0);
        expect(data.finalEvaluation ?? null).toBeNull();
      } else {
        expect(data.isComplete).toBe(true);
        expect(data.finalEvaluation).toBeTruthy();
        assertValidDialogueEvaluation(data.finalEvaluation!, 4);
      }
    }
  });

  test('SD-T1-02: A2 full 4-turn interactive dialogue via browser UI MediaRecorder renders turn progress and final review', async ({
    page,
    request,
  }) => {
    await installMediaRecorderMock(page, { mimeType: 'audio/wav' });

    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Speaking').first().click();
    await selectors.speakingModeToggle(page, 'Dialogue').first().click();
    await selectCefrAndTopicInUi(page, 'A2', topics[0].title);

    const startPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/speaking/dialogue/start') &&
        res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: /start\s*dialogue|begin\s*dialogue|start\s*conversation/i }).first().click();
    const startHttp = await startPromise;
    expect(startHttp.status()).toBe(200);
    const started = (await startHttp.json()) as {
      dialogueId: string;
      maxTurns: number;
      examinerQuestion: string;
    };
    expect(started.maxTurns).toBe(4);
    await expect(page.getByText(started.examinerQuestion.trim().slice(0, 20))).toBeVisible();

    for (let turn = 1; turn <= 4; turn++) {
      const turnCounter = page.getByText(new RegExp(`turn\\s*${turn}\\s*(/|of)\\s*4|${turn}\\s*/\\s*4`, 'i'));
      if ((await turnCounter.count()) > 0) {
        await expect(turnCounter.first()).toBeVisible();
      }

      await selectors.recordStartButton(page).first().click();
      await expect(selectors.recordStopButton(page).first()).toBeVisible();

      const turnPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/practice/speaking/dialogue/${started.dialogueId}/turn`) &&
          res.request().method() === 'POST'
      );
      await selectors.recordStopButton(page).first().click();

      const sendBtn = page.getByRole('button', {
        name: /send\s*reply|submit\s*turn|submit\s*answer|next\s*turn|submit/i,
      });
      if ((await sendBtn.count()) > 0 && (await sendBtn.first().isEnabled())) {
        await sendBtn.first().click();
      }
      const turnHttp = await turnPromise;
      expect(turnHttp.status()).toBe(200);
      const turnBody = (await turnHttp.json()) as {
        isComplete: boolean;
        nextQuestion?: string | null;
        finalEvaluation?: DialogueFinalEvaluation | null;
      };

      if (turn < 4) {
        expect(turnBody.isComplete).toBe(false);
        if (turnBody.nextQuestion) {
          await expect(page.getByText(turnBody.nextQuestion.trim().slice(0, 20))).toBeVisible();
        }
      } else {
        expect(turnBody.isComplete).toBe(true);
        expect(turnBody.finalEvaluation).toBeTruthy();
        await expect(
          page.getByText(turnBody.finalEvaluation!.overallFeedback.trim().slice(0, 20))
        ).toBeVisible();
      }
    }
  });

  test('SD-T1-03: B1 default dialogue sets maxTurns to 5 and completes on Turn 5', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    const startRes = await session.client.startDialogue({
      cefrLevel: 'B1',
      topicId: topics[0].id,
    });
    expect(startRes.status).toBe(200);
    const started = startRes.data!;
    expect(started.maxTurns).toBe(5);
    expect(started.currentTurn).toBe(1);

    const wavFile = {
      name: 'b1-turn.wav',
      mimeType: 'audio/wav',
      buffer: buildWavBuffer({ durationSeconds: 0.4 }),
    };

    for (let turn = 1; turn <= 5; turn++) {
      const turnRes = await session.client.submitDialogueTurn(started.dialogueId, wavFile);
      expect(turnRes.status).toBe(200);
      expect(turnRes.data!.turnIndex).toBe(turn);
      if (turn < 5) {
        expect(turnRes.data!.isComplete).toBe(false);
      } else {
        expect(turnRes.data!.isComplete).toBe(true);
        assertValidDialogueEvaluation(turnRes.data!.finalEvaluation!, 5);
      }
    }
  });

  test('SD-T1-04: B2 dialogue honors custom maxTurns: 3 override and accepts MP3 turn replies', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B2' });
    await ensureMockAiConfigured(session.client);

    const startRes = await session.client.startDialogue({
      cefrLevel: 'B2',
      maxTurns: 3,
    });
    expect(startRes.status).toBe(200);
    const started = startRes.data!;
    expect(started.maxTurns).toBe(3);

    const mp3File = {
      name: 'b2-turn.mp3',
      mimeType: 'audio/mpeg',
      buffer: readAudioFixture('sample-speech.mp3'),
    };

    for (let turn = 1; turn <= 3; turn++) {
      const turnRes = await session.client.submitDialogueTurn(started.dialogueId, mp3File);
      expect(turnRes.status).toBe(200);
      expect(turnRes.data!.turnIndex).toBe(turn);
      if (turn < 3) {
        expect(turnRes.data!.isComplete).toBe(false);
      } else {
        expect(turnRes.data!.isComplete).toBe(true);
        assertValidDialogueEvaluation(turnRes.data!.finalEvaluation!, 3);
      }
    }
  });

  test('SD-T1-05: C1 default dialogue sets maxTurns to 6 using StartUp 8 topic and finishes on Turn 6', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'C1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'C1');

    const startRes = await session.client.startDialogue({
      cefrLevel: 'C1',
      topicId: topics[0].id,
    });
    expect(startRes.status).toBe(200);
    const started = startRes.data!;
    expect(started.maxTurns).toBe(6);

    const wavFile = {
      name: 'c1-turn.wav',
      mimeType: 'audio/wav',
      buffer: buildWavBuffer({ durationSeconds: 0.3 }),
    };

    for (let turn = 1; turn <= 6; turn++) {
      const turnRes = await session.client.submitDialogueTurn(started.dialogueId, wavFile);
      expect(turnRes.status).toBe(200);
      expect(turnRes.data!.turnIndex).toBe(turn);
      if (turn < 6) {
        expect(turnRes.data!.isComplete).toBe(false);
      } else {
        expect(turnRes.data!.isComplete).toBe(true);
        assertValidDialogueEvaluation(turnRes.data!.finalEvaluation!, 6);
      }
    }
  });

  test('SD-T1-06: Early dialogue finish after >= 1 turn generates finalEvaluation and persists to history', async ({
    page,
    request,
  }) => {
    await installMediaRecorderMock(page, { mimeType: 'audio/wav' });

    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    // API early finish after 2 turns
    const startRes = await session.client.startDialogue({
      cefrLevel: 'A2',
      topicId: topics[0].id,
      maxTurns: 4,
    });
    expect(startRes.status).toBe(200);
    const dialogueId = startRes.data!.dialogueId;

    const wavFile = {
      name: 'turn.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('sample-speech.wav'),
    };
    expect((await session.client.submitDialogueTurn(dialogueId, wavFile)).status).toBe(200);
    expect((await session.client.submitDialogueTurn(dialogueId, wavFile)).status).toBe(200);

    const finishRes = await session.client.finishDialogue(dialogueId);
    expect(finishRes.status).toBe(200);
    expect(finishRes.data!.dialogueId).toBe(dialogueId);
    assertValidDialogueEvaluation(finishRes.data!.finalEvaluation, 2);

    const histDetail = await session.client.getHistoryDetail(dialogueId);
    expect(histDetail.status).toBe(200);
    expect(histDetail.data!.attemptId).toBe(dialogueId);

    // UI early finish button flow after 1 turn
    await loginViaUi(page, {
      email: session.email!,
      password: session.password!,
    });
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Speaking').first().click();
    await selectors.speakingModeToggle(page, 'Dialogue').first().click();
    await selectCefrAndTopicInUi(page, 'A2', topics[0].title);

    const uiStartPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/speaking/dialogue/start') &&
        res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: /start\s*dialogue|begin\s*dialogue|start\s*conversation/i }).first().click();
    const uiStartHttp = await uiStartPromise;
    expect(uiStartHttp.status()).toBe(200);
    const uiStarted = (await uiStartHttp.json()) as { dialogueId: string };

    await selectors.recordStartButton(page).first().click();
    await expect(selectors.recordStopButton(page).first()).toBeVisible();

    const turn1Promise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/practice/speaking/dialogue/${uiStarted.dialogueId}/turn`) &&
        res.request().method() === 'POST'
    );
    await selectors.recordStopButton(page).first().click();

    const sendBtn = page.getByRole('button', {
      name: /send\s*reply|submit\s*turn|submit\s*answer|next\s*turn|submit/i,
    });
    if ((await sendBtn.count()) > 0 && (await sendBtn.first().isEnabled())) {
      await sendBtn.first().click();
    }
    expect((await turn1Promise).status()).toBe(200);

    const finishPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/practice/speaking/dialogue/${uiStarted.dialogueId}/finish`) &&
        res.request().method() === 'POST'
    );
    await selectors.dialogueFinishButton(page).first().click();
    const finishHttp = await finishPromise;
    expect(finishHttp.status()).toBe(200);
  });

  test('SD-T1-07: Mid-dialogue state persists across stateless HTTP clients and handles UI page reload at Turn 2', async ({
    page,
    request,
  }) => {
    await installMediaRecorderMock(page, { mimeType: 'audio/wav' });

    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    // 1) Stateless server persistence across independent ApiClient instances
    const startRes = await session.client.startDialogue({
      cefrLevel: 'A2',
      maxTurns: 4,
    });
    expect(startRes.status).toBe(200);
    const dialogueId = startRes.data!.dialogueId;

    const wavFile = {
      name: 'turn.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('sample-speech.wav'),
    };

    const t1 = await session.client.submitDialogueTurn(dialogueId, wavFile);
    expect(t1.status).toBe(200);
    expect(t1.data!.turnIndex).toBe(1);

    const t2 = await session.client.submitDialogueTurn(dialogueId, wavFile);
    expect(t2.status).toBe(200);
    expect(t2.data!.turnIndex).toBe(2);

    // Simulate reload with a fresh ApiClient holding only the JWT
    const resumedClient = new ApiClient(request, { token: session.token });
    const t3 = await resumedClient.submitDialogueTurn(dialogueId, wavFile);
    expect(t3.status).toBe(200);
    expect(t3.data!.turnIndex).toBe(3);
    expect(t3.data!.isComplete).toBe(false);

    const t4 = await resumedClient.submitDialogueTurn(dialogueId, wavFile);
    expect(t4.status).toBe(200);
    expect(t4.data!.turnIndex).toBe(4);
    expect(t4.data!.isComplete).toBe(true);
    expect(t4.data!.finalEvaluation).toBeTruthy();

    const historyDetail = await resumedClient.getHistoryDetail(dialogueId);
    expect(historyDetail.status).toBe(200);
    expect(historyDetail.data!.attemptId).toBe(dialogueId);

    // 2) UI reload resilience check mid-dialogue (Turn 2) & zero nonexistent GET /dialogue/{id}
    const nonexistentDialogueGetRequests: string[] = [];
    const onRequest = (req: { method(): string; url(): string }): void => {
      if (
        req.method() === 'GET' &&
        /\/api\/practice\/speaking\/dialogue\//i.test(req.url())
      ) {
        nonexistentDialogueGetRequests.push(`${req.method()} ${req.url()}`);
      }
    };
    page.on('request', onRequest);
    try {
      await loginViaUi(page, {
        email: session.email!,
        password: session.password!,
      });
      await page.goto(ROUTES.practice);
      await selectors.skillTab(page, 'Speaking').first().click();
      await selectors.speakingModeToggle(page, 'Dialogue').first().click();

      const uiStartPromise = page.waitForResponse(
        (res) =>
          res.url().includes('/api/practice/speaking/dialogue/start') &&
          res.request().method() === 'POST'
      );
      await page.getByRole('button', { name: /start\s*dialogue|begin\s*dialogue|start\s*conversation/i }).first().click();
      const uiStart = await uiStartPromise;
      expect(uiStart.status()).toBe(200);
      const uiDialogue = (await uiStart.json()) as { dialogueId: string };

      await selectors.recordStartButton(page).first().click();
      await expect(selectors.recordStopButton(page).first()).toBeVisible();

      const uiT1Promise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/practice/speaking/dialogue/${uiDialogue.dialogueId}/turn`) &&
          res.request().method() === 'POST'
      );
      await selectors.recordStopButton(page).first().click();

      const sendBtn = page.getByRole('button', {
        name: /send\s*reply|submit\s*turn|submit\s*answer|next\s*turn|submit/i,
      });
      if ((await sendBtn.count()) > 0 && (await sendBtn.first().isEnabled())) {
        await sendBtn.first().click();
      }
      const uiT1Http = await uiT1Promise;
      expect(uiT1Http.status()).toBe(200);
      const uiT1Body = (await uiT1Http.json()) as {
        turnIndex: number;
        isComplete: boolean;
        nextQuestion?: string | null;
      };
      expect(uiT1Body.turnIndex).toBe(1);
      expect(uiT1Body.isComplete).toBe(false);

      await page.reload();
      await expect(page).toHaveURL(/\/practice/);
      await expect(selectors.alertBanner(page)).toHaveCount(0);
      await expect(selectors.skillTab(page, 'Speaking').first()).toBeVisible();
      expect(nonexistentDialogueGetRequests).toEqual([]);

      // Navigate back to Speaking -> Dialogue if reload defaulted to another tab and check restoration
      if ((await selectors.dialogueFinishButton(page).count()) === 0) {
        const dialogueToggle = selectors.speakingModeToggle(page, 'Dialogue');
        if ((await dialogueToggle.count()) === 0) {
          await selectors.skillTab(page, 'Speaking').first().click();
        }
        if ((await dialogueToggle.count()) > 0 && (await selectors.dialogueFinishButton(page).count()) === 0) {
          await dialogueToggle.first().click();
        }
      }

      const finishBtnVisible = (await selectors.dialogueFinishButton(page).count()) > 0;
      const turn2PromptVisible =
        Boolean(uiT1Body.nextQuestion) &&
        (await page.getByText(uiT1Body.nextQuestion!.trim().slice(0, 20)).count()) > 0;

      if (finishBtnVisible || turn2PromptVisible) {
        // Active dialogue restored at Turn 2 (must not reset to Turn 1)
        await expect(page.getByText(/turn\s*1\s*(\/|of)\s*4|\b1\s*\/\s*4\b/i)).toHaveCount(0);
        const turn2Counter = page.getByText(/turn\s*2\s*(\/|of)\s*4|\b2\s*\/\s*4\b/i);
        if ((await turn2Counter.count()) > 0) {
          await expect(turn2Counter.first()).toBeVisible();
        }
        if (uiT1Body.nextQuestion) {
          await expect(page.getByText(uiT1Body.nextQuestion.trim().slice(0, 20))).toBeVisible();
        }

        // Continue Turn 2 directly in the restored UI
        await selectors.recordStartButton(page).first().click();
        await expect(selectors.recordStopButton(page).first()).toBeVisible();
        const uiT2Promise = page.waitForResponse(
          (res) =>
            res.url().includes(`/api/practice/speaking/dialogue/${uiDialogue.dialogueId}/turn`) &&
            res.request().method() === 'POST'
        );
        await selectors.recordStopButton(page).first().click();
        if ((await sendBtn.count()) > 0 && (await sendBtn.first().isEnabled())) {
          await sendBtn.first().click();
        }
        const uiT2Http = await uiT2Promise;
        expect(uiT2Http.status()).toBe(200);
        const uiT2Body = (await uiT2Http.json()) as { turnIndex: number; isComplete: boolean };
        expect(uiT2Body.turnIndex).toBe(2);
        expect(uiT2Body.isComplete).toBe(false);
      } else {
        // History-backed stateless persistence: verify server preserves Turn 2 without Turn 1 reset
        const histRes = await session.client.getHistoryDetail(uiDialogue.dialogueId);
        expect([200, 404]).toContain(histRes.status);
        if (histRes.status === 200) {
          expect(histRes.data!.attemptId).toBe(uiDialogue.dialogueId);
        }
        const apiT2 = await session.client.submitDialogueTurn(uiDialogue.dialogueId, wavFile);
        expect(apiT2.status).toBe(200);
        expect(apiT2.data!.turnIndex).toBe(2);
        expect(apiT2.data!.isComplete).toBe(false);
      }
      expect(nonexistentDialogueGetRequests).toEqual([]);
    } finally {
      page.off('request', onRequest);
    }
  });
});

test.describe('Feature #11: Conversational Speaking Q&A Dialogue — Tier 2 (Boundary & Error Cases)', () => {
  test('SD-T2-01: Out-of-range maxTurns (2 and 7) rejected with 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);

    const tooLow = await session.client.startDialogue({
      cefrLevel: 'B1',
      maxTurns: 2,
    });
    expect(tooLow.status).toBe(400);
    expect(tooLow.problem).toBeTruthy();

    const tooHigh = await session.client.startDialogue({
      cefrLevel: 'B1',
      maxTurns: 7,
    });
    expect(tooHigh.status).toBe(400);
    expect(tooHigh.problem).toBeTruthy();
  });

  test('SD-T2-02: Early finishDialogue at 0 answered turns is rejected with 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    const startRes = await session.client.startDialogue({
      cefrLevel: 'A2',
      maxTurns: 4,
    });
    expect(startRes.status).toBe(200);

    const finishRes = await session.client.finishDialogue(startRes.data!.dialogueId);
    expect(finishRes.status).toBe(400);
    expect(finishRes.problem).toBeTruthy();
  });

  test('SD-T2-03: Empty or spoofed turn audio returns 400 without corrupting turn state, allowing valid Turn 1 retry', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    const startRes = await session.client.startDialogue({
      cefrLevel: 'A2',
      maxTurns: 4,
    });
    expect(startRes.status).toBe(200);
    const dialogueId = startRes.data!.dialogueId;

    const emptyTurn = await session.client.submitDialogueTurn(dialogueId, {
      name: 'empty.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('empty.wav'),
    });
    expect(emptyTurn.status).toBe(400);
    expect(emptyTurn.problem).toBeTruthy();

    const spoofedTurn = await session.client.submitDialogueTurn(dialogueId, {
      name: 'spoofed.mp3',
      mimeType: 'audio/mpeg',
      buffer: readAudioFixture('spoofed-text.mp3'),
    });
    expect(spoofedTurn.status).toBe(400);
    expect(spoofedTurn.problem).toBeTruthy();

    // Dialogue state remains at Turn 1 and succeeds on valid WAV retry
    const validTurn = await session.client.submitDialogueTurn(dialogueId, {
      name: 'valid-retry.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('sample-speech.wav'),
    });
    expect(validTurn.status).toBe(200);
    expect(validTurn.data!.turnIndex).toBe(1);
    expect(validTurn.data!.isComplete).toBe(false);
  });

  test('SD-T2-04: Valid silent WAV (amplitude: 0) turn passes header validation without server 500 error', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    const startRes = await session.client.startDialogue({
      cefrLevel: 'A2',
      maxTurns: 3,
    });
    expect(startRes.status).toBe(200);
    const dialogueId = startRes.data!.dialogueId;

    const silentWav = buildWavBuffer({ durationSeconds: 0.5, amplitude: 0 });
    const turnRes = await session.client.submitDialogueTurn(dialogueId, {
      name: 'silent.wav',
      mimeType: 'audio/wav',
      buffer: silentWav,
    });
    expect([200, 400]).toContain(turnRes.status);
    if (turnRes.status === 200) {
      expect(turnRes.data!.turnIndex).toBe(1);
    } else {
      expect(turnRes.problem).toBeTruthy();
    }
  });

  test('SD-T2-05: Oversized (>25 MB) turn audio returns 413 and unknown dialogueId returns 404', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);

    const startRes = await session.client.startDialogue({
      cefrLevel: 'B1',
      maxTurns: 4,
    });
    expect(startRes.status).toBe(200);
    const dialogueId = startRes.data!.dialogueId;

    const oversizedRes = await session.client.submitDialogueTurn(dialogueId, {
      name: 'oversized-turn.wav',
      mimeType: 'audio/wav',
      buffer: buildSizedWavBuffer(26_214_401),
    });
    expect(oversizedRes.status).toBe(413);
    expect(oversizedRes.problem).toBeTruthy();

    const missingId = '00000000-0000-0000-0000-000000000099';
    const unknownTurn = await session.client.submitDialogueTurn(missingId, {
      name: 'reply.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('sample-speech.wav'),
    });
    expect(unknownTurn.status).toBe(404);

    const unknownFinish = await session.client.finishDialogue(missingId);
    expect(unknownFinish.status).toBe(404);
  });

  test('SD-T2-06: Extra turn or second finish after dialogue completion is rejected cleanly (400/409)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    const startRes = await session.client.startDialogue({
      cefrLevel: 'A2',
      maxTurns: 3,
    });
    expect(startRes.status).toBe(200);
    const dialogueId = startRes.data!.dialogueId;

    const wavFile = {
      name: 'reply.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('sample-speech.wav'),
    };
    for (let i = 1; i <= 3; i++) {
      expect((await session.client.submitDialogueTurn(dialogueId, wavFile)).status).toBe(200);
    }

    const extraTurn = await session.client.submitDialogueTurn(dialogueId, wavFile);
    expect([400, 409]).toContain(extraTurn.status);
    expect(extraTurn.problem).toBeTruthy();

    const extraFinish = await session.client.finishDialogue(dialogueId);
    expect([400, 409]).toContain(extraFinish.status);
    expect(extraFinish.problem).toBeTruthy();
  });

  test('SD-T2-07: Cross-user dialogue isolation (403/404), unauthenticated (401), and upstream AI failure (502 + UI alert)', async ({
    page,
    request,
  }) => {
    const api = new ApiClient(request);
    const userA = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(userA.client);

    const startA = await userA.client.startDialogue({
      cefrLevel: 'A2',
      maxTurns: 4,
    });
    expect(startA.status).toBe(200);
    const dialogueIdA = startA.data!.dialogueId;

    // Cross-user isolation
    const userB = await createRegisteredUser(api, { targetCefr: 'A2' });
    const crossTurn = await userB.client.submitDialogueTurn(dialogueIdA, {
      name: 'reply.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('sample-speech.wav'),
    });
    expect([403, 404]).toContain(crossTurn.status);

    const crossFinish = await userB.client.finishDialogue(dialogueIdA);
    expect([403, 404]).toContain(crossFinish.status);

    // Unauthenticated check
    const unauthStart = await api.withToken(null).startDialogue({
      cefrLevel: 'A2',
      maxTurns: 4,
    });
    expect(unauthStart.status).toBe(401);

    // Upstream AI failure -> 502 + UI alert
    await ensureMockAiConfigured(userA.client, {
      baseUrl: 'http://mock-ai:59999/v1',
    });
    const aiFailStart = await userA.client.startDialogue({
      cefrLevel: 'A2',
      maxTurns: 4,
    });
    expect(aiFailStart.status).toBe(502);
    expect(aiFailStart.problem).toBeTruthy();

    await loginViaUi(page, {
      email: userA.email!,
      password: userA.password!,
    });
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Speaking').first().click();
    await selectors.speakingModeToggle(page, 'Dialogue').first().click();
    await page
      .getByRole('button', { name: /start\s*dialogue|begin\s*dialogue|start\s*conversation/i })
      .first()
      .click();
    await expect(selectors.alertBanner(page).first()).toBeVisible();
  });
});
