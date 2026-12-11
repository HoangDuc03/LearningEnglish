import fs from 'fs';
import path from 'path';
import { expect, Locator, Page, Response, test } from '@playwright/test';
import {
  configureAiViaUi,
  DEFAULT_MOCK_AI_CONFIG,
  ensureMockAiConfigured,
  probeMockAiChat,
  probeMockAiHealth,
  probeMockAiStt,
  probeMockAiTts,
  testAiConnectionViaUi,
} from '../../helpers/ai-config';
import {
  ApiClient,
  ApiResponse,
  CefrLevel,
  DialogueFinalEvaluation,
  ExamAnswerInput,
  PracticeAnswerInput,
  QuestionDto,
  Skill,
  TopicDto,
} from '../../helpers/api-client';
import {
  AUDIO_FIXTURE_PATHS,
  buildMinimalWebmBuffer,
  buildWavBuffer,
  installMediaRecorderMock,
  readAudioFixture,
} from '../../helpers/audio';
import {
  createGuestUser,
  createRegisteredUser,
  loginViaUi,
} from '../../helpers/auth';
import { env, uniqueEmail } from '../../helpers/env';
import { ROUTES, selectors } from '../../helpers/selectors';

const ALL_FOUR_SKILLS: Skill[] = ['Listening', 'Reading', 'Writing', 'Speaking'];
const SECTION_ORDER: Record<string, number> = {
  Listening: 0,
  Reading: 1,
  Writing: 2,
  Speaking: 3,
};
const SYLLABI_DIR = path.resolve(__dirname, '../../fixtures/syllabi');

function readSyllabusFixture(filename: string): string {
  return fs.readFileSync(path.join(SYLLABI_DIR, filename), 'utf8');
}

function attachPageErrorTracker(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => {
    errors.push(err.message);
  });
  return errors;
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
  return questions.map((q, idx) => ({
    questionId: q.id,
    answerText: q.options && q.options.length > 0 ? q.options[0] : `answer-${idx + 1}`,
  }));
}

async function ensureGuestSessionAtHome(page: Page): Promise<void> {
  await page.goto(ROUTES.home);
  await expect(async () => {
    const token = await page.evaluate(() => window.localStorage.getItem('englishai_token'));
    expect(token && token.length > 20).toBeTruthy();
  }).toPass({ timeout: 10_000 });
}

async function selectCefrAndTopicInPracticeUi(
  page: Page,
  cefr: CefrLevel,
  topicTitle?: string
): Promise<void> {
  const cefrTab = selectors.cefrTab(page, cefr);
  const cefrSelect = selectors.cefrSelect(page);
  await expect(
    cefrTab.or(cefrSelect).first(),
    `Expected CEFR tab or select for ${cefr}`
  ).toBeVisible();
  if ((await cefrTab.count()) > 0) {
    await cefrTab.first().click();
  } else {
    await expect(cefrSelect.first(), `Expected CEFR tab or select for ${cefr}`).toBeVisible();
    await cefrSelect.first().selectOption(cefr);
  }

  if (topicTitle) {
    const escaped = topicTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const topicCheckbox = page.getByRole('checkbox', { name: new RegExp(escaped, 'i') });
    const topicButton = page.getByRole('button', { name: new RegExp(escaped, 'i') });
    await expect(
      topicCheckbox.or(topicButton).first(),
      `Expected topic checkbox or button for "${topicTitle}"`
    ).toBeVisible();
    if ((await topicCheckbox.count()) > 0) {
      if (!(await topicCheckbox.first().isChecked())) {
        await topicCheckbox.first().check();
      }
      return;
    }
    await expect(
      topicButton.first(),
      `Expected topic checkbox or button for "${topicTitle}"`
    ).toBeVisible();
    await topicButton.first().click();
    return;
  }

  const firstCheckbox = page
    .getByRole('group', { name: /topics/i })
    .getByRole('checkbox')
    .first();
  await expect(firstCheckbox, 'Expected at least one topic checkbox to be visible').toBeVisible();
  if (!(await firstCheckbox.isChecked())) {
    await firstCheckbox.check();
  }
}

async function answerQuestionsInCurrentPane(page: Page, minExpected = 1): Promise<void> {
  await expect(
    page
      .getByRole('radiogroup')
      .or(page.getByRole('textbox'))
      .or(page.getByRole('radio'))
      .first(),
    'Expected question controls (radiogroup, textbox, or radio) to be visible'
  ).toBeVisible();

  const radioGroups = page.getByRole('radiogroup');
  const groupCount = await radioGroups.count();
  for (let i = 0; i < groupCount; i++) {
    const firstRadio = radioGroups.nth(i).getByRole('radio').first();
    if ((await firstRadio.count()) > 0) {
      await firstRadio.check();
    }
  }

  const textboxes = page.getByRole('textbox');
  const boxCount = await textboxes.count();
  for (let i = 0; i < boxCount; i++) {
    const box = textboxes.nth(i);
    if (await box.isEditable()) {
      await box.fill(`answer ${i + 1}`);
    }
  }

  if (groupCount === 0 && boxCount === 0) {
    const radios = page.getByRole('radio');
    const totalRadios = await radios.count();
    expect(totalRadios, 'Expected radio or textbox controls for questions').toBeGreaterThanOrEqual(
      minExpected
    );
    await radios.first().check();
  }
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
    await expect(
      cefrTab.or(cefrSelect).first(),
      `Expected CEFR tab or select for ${options.cefr}`
    ).toBeVisible();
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
      await expect(
        skillCheckbox.or(skillBtn).first(),
        `Expected checkbox or button for ${skill}`
      ).toBeVisible();
      if ((await skillCheckbox.count()) > 0) {
        if (!(await skillCheckbox.first().isChecked())) {
          await skillCheckbox.first().check();
        }
      } else {
        await expect(skillBtn.first(), `Expected checkbox or button for ${skill}`).toBeVisible();
        await skillBtn.first().click();
      }
    }
  }

  if (options.topicTitles && options.topicTitles.length > 0) {
    for (const topicTitle of options.topicTitles) {
      const escaped = topicTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const topicCheckbox = page.getByRole('checkbox', { name: new RegExp(escaped, 'i') });
      const topicButton = page.getByRole('button', { name: new RegExp(escaped, 'i') });
      await expect(
        topicCheckbox.or(topicButton).first(),
        `Expected topic checkbox or button for "${topicTitle}"`
      ).toBeVisible();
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
  const startHolder: { res: Response | null } = { res: null };
  const onResponse = (res: Response): void => {
    if (
      res.url().includes('/api/exams/') &&
      res.url().endsWith('/start') &&
      res.request().method() === 'POST' &&
      res.status() === 200
    ) {
      startHolder.res = res;
    }
  };
  page.on('response', onResponse);

  try {
    const createResponsePromise = page.waitForResponse(
      (res) => res.url().endsWith('/api/exams') && res.request().method() === 'POST'
    );

    const createBtn = page.getByRole('button', {
      name: /create\s*(&|and)?\s*start\s*exam|create\s*exam|start\s*exam|generate\s*exam/i,
    });
    await createBtn.first().click();

    const createRes = await createResponsePromise;
    expect(createRes.status()).toBe(201);
    const created = (await createRes.json()) as {
      examId: string;
      startedAtUtc?: string;
      expiresAtUtc?: string;
    };
    expect(created.examId).toBeTruthy();

    await expect(page).toHaveURL(new RegExp(`/exams/${created.examId}(?:[?#]|$)`));

    let startInfo: { startedAtUtc?: string; expiresAtUtc?: string } | null = null;
    const startBtn = selectors.startExamButton(page);
    await expect(selectors.timerDisplay(page).or(startBtn).first()).toBeVisible();
    if (!startHolder.res && (await startBtn.count()) > 0 && (await startBtn.first().isVisible())) {
      const startPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/exams/${created.examId}/start`) &&
          res.request().method() === 'POST'
      );
      await startBtn.first().click();
      const startRes = await startPromise;
      expect(startRes.status()).toBe(200);
      startInfo = (await startRes.json()) as {
        startedAtUtc?: string;
        expiresAtUtc?: string;
      };
    } else if (startHolder.res) {
      startInfo = (await startHolder.res.json()) as {
        startedAtUtc?: string;
        expiresAtUtc?: string;
      };
    } else if (!created.expiresAtUtc) {
      const lateAutoStartRes = await page
        .waitForResponse(
          (res) =>
            res.url().includes(`/api/exams/${created.examId}/start`) &&
            res.request().method() === 'POST' &&
            res.status() === 200,
          { timeout: 3_000 }
        )
        .catch(() => null);
      if (lateAutoStartRes) {
        startInfo = (await lateAutoStartRes.json()) as {
          startedAtUtc?: string;
          expiresAtUtc?: string;
        };
      }
    }

    await expect(selectors.timerDisplay(page).first()).toBeVisible();

    return {
      examId: created.examId,
      startedAtUtc: startInfo?.startedAtUtc ?? created.startedAtUtc,
      expiresAtUtc: startInfo?.expiresAtUtc ?? created.expiresAtUtc,
    };
  } finally {
    page.off('response', onResponse);
  }
}

async function buildCompletedExamAnswers(
  client: ApiClient,
  examId: string,
  questions: QuestionDto[]
): Promise<ExamAnswerInput[]> {
  const wav = readAudioFixture('sample-speech.wav');
  const answers: ExamAnswerInput[] = [];
  for (const q of questions) {
    if (q.skill === 'Speaking') {
      const up = requireData(
        await client.uploadExamSpeaking(examId, q.id, {
          name: 'sample-speech.wav',
          mimeType: 'audio/wav',
          buffer: wav,
        }),
        `uploadExamSpeaking(${q.id})`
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
          'Hi Sam, take the bus from the central station straight down High Street and turn left at the library to reach my office at nine.',
      });
    } else {
      answers.push({
        examQuestionId: q.id,
        answerText: q.options && q.options.length > 0 ? q.options[0] : 'goes',
      });
    }
  }
  return answers;
}

// ============================================================================
// Tier 3: Pairwise Cross-Feature E2E Combinations (F1–F20)
// ============================================================================
test.describe('Tier 3: Pairwise Cross-Feature E2E Combinations', () => {
  test('T3-01: F4 (Guest -> Upgrade Modal) x F5 (AI Config) x F9 (Listening TTS) retains attempt & masked key', async ({
    page,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    await ensureGuestSessionAtHome(page);

    const secretKey = 'sk-t3-guest-9876';
    await configureAiViaUi(page, {
      name: 'Guest Mock AI',
      baseUrl: env.mockAiUrl,
      apiKey: secretKey,
      providerMode: 'OpenAiCompatible',
    });
    await testAiConnectionViaUi(page);

    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Listening').first().click();
    await selectCefrAndTopicInPracticeUi(page, 'A1');

    const generateListeningBtn = page
      .getByRole('button', { name: /generate|start\s*listening/i })
      .first();
    await expect(generateListeningBtn).toBeVisible();
    const ttsToggle = selectors.synthesizeAudioToggle(page);
    if ((await ttsToggle.count()) > 0 && !(await ttsToggle.first().isChecked())) {
      await ttsToggle.first().check();
    }

    const genPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/listening/generate') && res.request().method() === 'POST'
    );
    await generateListeningBtn.click();
    const genRes = await genPromise;
    expect(genRes.status()).toBe(200);
    const generated = (await genRes.json()) as {
      sessionId: string;
      audioUrl?: string | null;
      questions: QuestionDto[];
    };
    expect(generated.audioUrl).toBeTruthy();

    // Transcript hidden pre-submit
    await expect(selectors.transcriptReveal(page)).toHaveCount(0);
    await answerQuestionsInCurrentPane(page, generated.questions.length);

    const submitPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/practice/listening/${generated.sessionId}/submit`) &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    expect((await submitPromise).status()).toBe(200);
    await expect(selectors.transcriptReveal(page).first()).toBeVisible();

    // Open UpgradeGuestModal & scope inputs inside dialog
    await selectors.upgradeGuestButton(page).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    const upgradedName = 'T3 Upgraded Learner';
    await dialog.getByLabel(/email/i).fill(uniqueEmail('t3_upgrade'));
    await dialog.getByLabel(/password/i).fill('TestPass123!');
    await dialog.getByLabel(/display\s*name|name/i).fill(upgradedName);
    await dialog.getByRole('button', { name: /save\s*account|upgrade/i }).click();
    await expect(dialog).toBeHidden();
    await expect(selectors.upgradeGuestButton(page)).toHaveCount(0);

    await page.goto(ROUTES.history);
    await page.reload();
    await expect(page.getByRole('cell', { name: /listening/i }).first()).toBeVisible();

    await page.goto(ROUTES.aiSettings);
    await expect(selectors.aiBaseUrlInput(page)).toHaveValue(env.mockAiUrl);
    await expect(page.getByText(/\*\*\*9876|\*\*\*/).first()).toBeVisible();
    expect(await page.content()).not.toContain(secretKey);
    expect(pageErrors).toEqual([]);
  });

  test('T3-02: F5 (CustomEndpoint + Secret Preservation) x F6 (Mock AI) x F10 (Speaking MP3 Upload)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const customBase = env.mockAiUrl.replace(/\/v1$/i, '');
    const customSave = requireData(
      await session.client.putAiConfig({
        name: 'Custom Endpoint Mode',
        providerMode: 'CustomEndpoint',
        baseUrl: customBase,
        apiKey: 'sk-custom-5544',
        chatModel: 'gpt-4o-mini',
        sttModel: 'whisper-1',
        ttsModel: 'tts-1',
        chatPath: '/v1/chat/completions',
        sttPath: '/v1/audio/transcriptions',
        ttsPath: '/v1/audio/speech',
        timeoutSeconds: 30,
        isActive: true,
      }),
      'putAiConfig(CustomEndpoint)'
    );
    expect(customSave.config.providerMode).toBe('CustomEndpoint');
    expect(customSave.config.maskedApiKey).toContain('***');

    // Update timeout without resending apiKey -> must preserve existing secret
    const updated = requireData(
      await session.client.putAiConfig({
        id: customSave.config.id,
        name: 'Custom Endpoint Updated',
        providerMode: 'CustomEndpoint',
        baseUrl: customBase,
        chatModel: 'gpt-4o-mini',
        sttModel: 'whisper-1',
        ttsModel: 'tts-1',
        chatPath: '/v1/chat/completions',
        sttPath: '/v1/audio/transcriptions',
        ttsPath: '/v1/audio/speech',
        timeoutSeconds: 45,
        isActive: true,
      }),
      'putAiConfig preserve secret'
    );
    expect(updated.config.maskedApiKey).toContain('5544');

    const conn = requireData(await session.client.testAiConfig({}), 'testAiConfig(CustomEndpoint)');
    expect(conn.success).toBe(true);
    expect(conn.chatOk).toBe(true);
    expect(conn.sttOk).toBe(true);
    expect(conn.ttsOk).toBe(true);

    const evalRes = requireData(
      await session.client.evaluateSpeaking(
        {
          cefrLevel: 'A2',
          topicId: topics[0].id,
          promptText: 'Describe your favorite hobby using custom STT endpoint.',
        },
        {
          name: 'sample-speech.mp3',
          mimeType: 'audio/mpeg',
          buffer: readAudioFixture('sample-speech.mp3'),
        }
      ),
      'evaluateSpeaking(CustomEndpoint)'
    );
    expect(evalRes.transcript.trim().length).toBeGreaterThan(0);
    expect(evalRes.scores.overallBand).toBeGreaterThanOrEqual(0);
    expect(evalRes.scores.overallBand).toBeLessThanOrEqual(5);

    const media = await session.client.getMediaAudio(evalRes.audioAssetId);
    expect(media.status).toBe(200);
    expect(media.buffer.byteLength).toBeGreaterThan(100);
  });

  test('T3-03: F5 (AI URL Switch / Failure Recovery) x F13 (Writing Draft Preservation)', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    await loginViaUi(page, { email: session.email!, password: session.password! });
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Writing').first().click();
    await selectCefrAndTopicInPracticeUi(page, 'B1', topics[0].title);

    const promptPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/writing/prompt') && res.request().method() === 'POST'
    );
    await page
      .getByRole('button', { name: /generate|get\s*prompt|new\s*prompt|start\s*writing/i })
      .first()
      .click();
    const promptHttp = await promptPromise;
    expect(promptHttp.status()).toBe(200);
    const promptData = (await promptHttp.json()) as { sessionId: string };

    const draftEssay = Array.from({ length: 85 }, () => 'English').join(' ');
    const editor = page
      .getByLabel(/essay|your\s*response|writing\s*area|write\s*your/i)
      .or(page.locator('textarea').last())
      .first();
    await editor.fill(draftEssay);

    // Switch AI URL to unreachable port to trigger 502 on submit
    await ensureMockAiConfigured(session.client, {
      baseUrl: 'http://mock-ai:59999/v1',
      timeoutSeconds: 5,
    });

    const failSubmitPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/practice/writing/${promptData.sessionId}/submit`) &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    expect((await failSubmitPromise).status()).toBe(502);
    await expect(selectors.alertBanner(page).first()).toBeVisible();
    await expect(editor).toHaveValue(draftEssay);

    // Restore healthy AI URL and re-submit without re-typing
    await ensureMockAiConfigured(session.client, { baseUrl: env.mockAiUrl });
    const okSubmitPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/practice/writing/${promptData.sessionId}/submit`) &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    const okRes = await okSubmitPromise;
    expect(okRes.status()).toBe(200);
    await expect(page.getByText(/organisation/i).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('T3-04: F8 (StartUp 1-8 Catalog) x F9 (Listening TTS 206 Range) x F12 (Reading Sub-Modes) x F4 (History)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    const su3 = requireData(
      await session.client.getCurriculumTopics({ startupLevel: 3 }),
      'getCurriculumTopics(startupLevel=3)'
    );
    expect(su3.topics.length).toBeGreaterThan(0);
    const topicId = su3.topics[0].id;

    // 1. Listening + TTS + 206 Range
    const listenGen = requireData(
      await session.client.generateListening({
        cefrLevel: 'A2',
        topicIds: [topicId],
        questionCount: 3,
        generateAudio: true,
      }),
      'generateListening(SU3)'
    );
    expect(listenGen.audioAssetId).toBeTruthy();
    const rangeAudio = await session.client.getMediaAudio(listenGen.audioAssetId!, 'bytes=0-511');
    expect(rangeAudio.status).toBe(206);
    expect(rangeAudio.buffer.byteLength).toBe(512);

    requireData(
      await session.client.submitListening(listenGen.sessionId, {
        answers: buildPracticeAnswers(listenGen.questions),
      }),
      'submitListening(SU3)'
    );

    // 2. Reading Vocabulary + SentenceStructure on same topic
    const vocabGen = requireData(
      await session.client.generateReading({
        cefrLevel: 'A2',
        topicIds: [topicId],
        subMode: 'Vocabulary',
        questionCount: 3,
      }),
      'generateReading(Vocabulary)'
    );
    requireData(
      await session.client.submitReading(vocabGen.sessionId, {
        answers: buildPracticeAnswers(vocabGen.questions),
      }),
      'submitReading(Vocabulary)'
    );

    const structGen = requireData(
      await session.client.generateReading({
        cefrLevel: 'A2',
        topicIds: [topicId],
        subMode: 'SentenceStructure',
        questionCount: 3,
      }),
      'generateReading(SentenceStructure)'
    );
    requireData(
      await session.client.submitReading(structGen.sessionId, {
        answers: buildPracticeAnswers(structGen.questions),
      }),
      'submitReading(SentenceStructure)'
    );

    const history = requireData(await session.client.getHistory({ cefr: 'A2' }), 'getHistory(A2)');
    const ids = new Set(history.items.map((i) => i.attemptId));
    expect(ids.has(listenGen.sessionId)).toBe(true);
    expect(ids.has(vocabGen.sessionId)).toBe(true);
    expect(ids.has(structGen.sessionId)).toBe(true);
  });

  test('T3-05: F8 (Cross-CEFR A1+B1+C1) x F15 (Multi-Topic Exam) x F14 (Suggested Duration & Expiry)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);

    const a1 = requireData(
      await session.client.getCurriculumTopics({ startupLevel: 1 }),
      'SU1'
    ).topics[0];
    const b1 = requireData(
      await session.client.getCurriculumTopics({ startupLevel: 4 }),
      'SU4'
    ).topics[0];
    const c1 = requireData(
      await session.client.getCurriculumTopics({ startupLevel: 8 }),
      'SU8'
    ).topics[0];

    const suggested = requireData(
      await session.client.getSuggestedDuration({
        cefrLevel: 'B1',
        skills: ['Reading', 'Writing'],
        questionCountBySkill: { Reading: 6, Writing: 1 },
      }),
      'getSuggestedDuration(B1 R+W)'
    );
    // B1: ceil(6*1.5 + 1*22) = 31
    expect(suggested.suggestedMinutes).toBe(31);

    const created = requireData(
      await session.client.createExam({
        title: 'Cross-CEFR A1+B1+C1 Multi-Topic Exam',
        mode: 'FourSkillExam',
        cefrLevel: 'B1',
        topicIds: [a1.id, b1.id, c1.id],
        skills: ALL_FOUR_SKILLS,
        configuredDurationMinutes: 40,
      }),
      'createExam cross-CEFR'
    );
    expect(created.questions.length).toBeGreaterThanOrEqual(4);

    const started = requireData(await session.client.startExam(created.examId), 'startExam');
    const diffSec = Math.round(
      (Date.parse(started.expiresAtUtc) - Date.parse(started.startedAtUtc)) / 1000
    );
    expect(diffSec).toBe(40 * 60);
  });

  test('T3-06: F9 (Practice Unlimited vs Exam 2-Play Limit) x F16 (4-Skill Exam) x F4 (History Breakdown)', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    // Practice Listening has unlimited replays (maxPlays null/0)
    const practiceListen = requireData(
      await session.client.generateListening({
        cefrLevel: 'A2',
        topicIds: [topics[0].id],
        questionCount: 2,
        generateAudio: true,
      }),
      'practice listening'
    );
    expect(
      practiceListen.maxPlays === null ||
        practiceListen.maxPlays === undefined ||
        practiceListen.maxPlays === 0
    ).toBe(true);

    await loginViaUi(page, { email: session.email!, password: session.password! });
    await page.goto(ROUTES.examsNew);

    await selectTopicsAndSkillsInExamBuilder(page, {
      cefr: 'A2',
      skills: ALL_FOUR_SKILLS,
      topicTitles: [topics[0].title],
      title: 'T3 4-Skill 2-Play Exam',
      durationMinutes: 35,
    });
    const { examId } = await launchExamFromBuilder(page);

    await selectors.examSkillTab(page, 'Listening').first().click();
    const badge = selectors.playsRemainingBadge(page).first();
    await expect(badge).toContainText(
      /\b2\s*\/\s*2\b|^2$|\b2\s*(?:plays?\s*)?(?:left|remaining)\b|plays?\s*remaining\s*:?\s*2\b/i
    );
    const playBtn = selectors.playAudioButton(page).first();
    await playBtn.click();
    await expect(badge).toContainText(
      /\b1\s*\/\s*2\b|^1$|\b1\s*(?:plays?\s*)?(?:left|remaining)\b|plays?\s*remaining\s*:?\s*1\b/i
    );
    await playBtn.click();
    await expect(badge).toContainText(
      /\b0\s*\/\s*2\b|^0$|\b0\s*(?:plays?\s*)?(?:left|remaining)\b|plays?\s*remaining\s*:?\s*0\b/i
    );
    await expect(playBtn).toBeDisabled();

    await selectors.examSkillTab(page, 'Reading').first().click();
    await answerQuestionsInCurrentPane(page, 1);

    await selectors.examSkillTab(page, 'Writing').first().click();
    await page
      .getByRole('textbox')
      .first()
      .fill('Hi Alex, let us meet outside the library at nine tomorrow morning.');

    await selectors.examSkillTab(page, 'Speaking').first().click();
    const uploadPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/exams/${examId}/speaking-upload`) &&
        res.request().method() === 'POST'
    );
    await selectors.audioFileInput(page).setInputFiles(AUDIO_FIXTURE_PATHS['sample-speech.wav']);
    expect((await uploadPromise).status()).toBe(200);

    const submitPromise = page.waitForResponse(
      (res) => res.url().includes(`/api/exams/${examId}/submit`) && res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    expect((await submitPromise).status()).toBe(200);

    await page.goto(ROUTES.historyDetail(examId));
    await expect(page.getByText('T3 4-Skill 2-Play Exam').first()).toBeVisible();
    await expect(page.getByText(/submitted/i).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('T3-07: F10 (Mic Denied) x F10 (File Upload Fallback) x F4 (History Persistence)', async ({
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
      const pageErrors = attachPageErrorTracker(deniedPage);
      await installMediaRecorderMock(deniedPage, { denyPermission: true });

      await loginViaUi(deniedPage, { email: session.email!, password: session.password! });
      await deniedPage.goto(ROUTES.practice);
      await selectors.skillTab(deniedPage, 'Speaking').first().click();

      const monologueToggle = selectors.speakingModeToggle(deniedPage, 'Monologue');
      await expect(
        monologueToggle.or(selectors.recordStartButton(deniedPage)).first()
      ).toBeVisible();
      if ((await monologueToggle.count()) > 0) {
        await monologueToggle.first().click();
      }
      await selectCefrAndTopicInPracticeUi(deniedPage, 'A2', topics[0].title);

      await selectors.recordStartButton(deniedPage).first().click();
      await expect(selectors.alertBanner(deniedPage).first()).toBeVisible();

      await selectors
        .audioFileInput(deniedPage)
        .setInputFiles(AUDIO_FIXTURE_PATHS['sample-speech.wav']);
      const evalPromise = deniedPage.waitForResponse(
        (res) =>
          res.url().includes('/api/practice/speaking/evaluate') &&
          res.request().method() === 'POST'
      );
      await selectors.submitButton(deniedPage).first().click();
      const evalRes = await evalPromise;
      expect(evalRes.status()).toBe(200);
      const body = (await evalRes.json()) as { sessionId: string };

      await deniedPage.goto(ROUTES.historyDetail(body.sessionId));
      await expect(deniedPage.getByText(/speaking/i).first()).toBeVisible();
      expect(pageErrors).toEqual([]);
    } finally {
      await deniedContext.close();
    }
  });

  test('T3-08: F10 (WebM MediaRecorder / Buffer) x F5 (STT) x F16 (Exam Speaking) x F7 (Media Stream)', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    await installMediaRecorderMock(page, { mimeType: 'audio/webm' });

    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    // Verify API accepts genuine minimal WebM buffer on 4-Skill Exam speaking-upload
    const exam = requireData(
      await session.client.createExam({
        title: 'WebM Exam Speaking Test',
        mode: 'FourSkillExam',
        cefrLevel: 'B1',
        topicIds: [topics[0].id],
        skills: ALL_FOUR_SKILLS,
        configuredDurationMinutes: 25,
      }),
      'createExam'
    );
    requireData(await session.client.startExam(exam.examId), 'startExam');
    const speakingQ = exam.questions.find((q) => q.skill === 'Speaking');
    expect(speakingQ).toBeTruthy();

    const webmUpload = requireData(
      await session.client.uploadExamSpeaking(exam.examId, speakingQ!.id, {
        name: 'recording.webm',
        mimeType: 'audio/webm',
        buffer: buildMinimalWebmBuffer(),
      }),
      'uploadExamSpeaking(webm)'
    );
    expect(webmUpload.audioAssetId).toBeTruthy();
    expect(webmUpload.transcript.trim().length).toBeGreaterThan(0);

    const media = await session.client.getMediaAudio(webmUpload.audioAssetId);
    expect(media.status).toBe(200);
    expect(media.buffer.byteLength).toBeGreaterThan(20);

    // Also verify browser WebM MediaRecorder capture in UI Monologue
    await loginViaUi(page, { email: session.email!, password: session.password! });
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Speaking').first().click();
    const monologueToggle = selectors.speakingModeToggle(page, 'Monologue');
    await expect(monologueToggle.or(selectors.recordStartButton(page)).first()).toBeVisible();
    if ((await monologueToggle.count()) > 0) {
      await monologueToggle.first().click();
    }
    await selectCefrAndTopicInPracticeUi(page, 'B1', topics[0].title);

    await selectors.recordStartButton(page).first().click();
    await expect(selectors.recordStopButton(page).first()).toBeVisible();
    await selectors.recordStopButton(page).first().click();

    const evalPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/speaking/evaluate') && res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    expect((await evalPromise).status()).toBe(200);
    expect(pageErrors).toEqual([]);
  });

  test('T3-09: F11 (Dialogue Turn Budgets A1/B1/C1 & Early Finish) x F8 (Topics) x F4 (History)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);

    const a1Topics = await fetchTopicsForCefr(session.client, 'A1');
    const b1Topics = await fetchTopicsForCefr(session.client, 'B1');
    const c1Topics = await fetchTopicsForCefr(session.client, 'C1');

    const a1Start = requireData(
      await session.client.startDialogue({ cefrLevel: 'A1', topicId: a1Topics[0].id }),
      'startDialogue(A1)'
    );
    const b1Start = requireData(
      await session.client.startDialogue({
        cefrLevel: 'B1',
        topicId: b1Topics[0].id,
        maxTurns: 3,
      }),
      'startDialogue(B1 override=3)'
    );
    const c1Start = requireData(
      await session.client.startDialogue({ cefrLevel: 'C1', topicId: c1Topics[0].id }),
      'startDialogue(C1)'
    );

    expect(a1Start.maxTurns).toBe(4);
    expect(b1Start.maxTurns).toBe(3);
    expect(c1Start.maxTurns).toBe(6);

    const wavFile = {
      name: 'reply.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('sample-speech.wav'),
    };

    // Complete A1 all 4 turns
    for (let t = 1; t <= 4; t++) {
      const turn = requireData(
        await session.client.submitDialogueTurn(a1Start.dialogueId, wavFile),
        `A1 turn ${t}`
      );
      if (t === 4) {
        expect(turn.isComplete).toBe(true);
        expect(turn.finalEvaluation?.improvementChecklist.length).toBeGreaterThan(0);
      }
    }

    // Early finish B1 after Turn 1
    requireData(
      await session.client.submitDialogueTurn(b1Start.dialogueId, wavFile),
      'B1 turn 1'
    );
    const b1Finish = requireData(
      await session.client.finishDialogue(b1Start.dialogueId),
      'finishDialogue(B1)'
    );
    expect(b1Finish.finalEvaluation.perTurnTips.length).toBeGreaterThanOrEqual(1);
    expect(b1Finish.finalEvaluation.improvementChecklist.length).toBeGreaterThan(0);

    const history = requireData(
      await session.client.getHistory({ skill: 'Speaking' }),
      'getHistory(Speaking)'
    );
    const ids = new Set(history.items.map((i) => i.attemptId));
    expect(ids.has(a1Start.dialogueId)).toBe(true);
    expect(ids.has(b1Start.dialogueId)).toBe(true);
  });

  test('T3-10: F11 (Speaking Dialogue Mid-Session Reload, zero GET /dialogue/*) x F4 (History Drill-Down)', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    await installMediaRecorderMock(page, { mimeType: 'audio/wav' });

    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const nonexistentGets: string[] = [];
    const onRequest = (req: { method(): string; url(): string }): void => {
      if (
        req.method() === 'GET' &&
        /\/api\/practice\/speaking\/dialogue\//i.test(req.url())
      ) {
        nonexistentGets.push(`${req.method()} ${req.url()}`);
      }
    };
    page.on('request', onRequest);

    try {
      await loginViaUi(page, { email: session.email!, password: session.password! });
      await page.goto(ROUTES.practice);
      await selectors.skillTab(page, 'Speaking').first().click();
      await selectors.speakingModeToggle(page, 'Dialogue').first().click();
      await selectCefrAndTopicInPracticeUi(page, 'A2', topics[0].title);

      const startPromise = page.waitForResponse(
        (res) =>
          res.url().includes('/api/practice/speaking/dialogue/start') &&
          res.request().method() === 'POST'
      );
      await page
        .getByRole('button', { name: /start\s*dialogue|begin\s*dialogue|start\s*conversation/i })
        .first()
        .click();
      const startHttp = await startPromise;
      expect(startHttp.status()).toBe(200);
      const started = (await startHttp.json()) as { dialogueId: string };

      // Turn 1
      await selectors.recordStartButton(page).first().click();
      const t1Promise = page.waitForResponse(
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
      const t1Http = await t1Promise;
      expect(t1Http.status()).toBe(200);
      const t1Body = (await t1Http.json()) as {
        turnIndex: number;
        isComplete: boolean;
        nextQuestion?: string | null;
      };
      expect(t1Body.turnIndex).toBe(1);
      expect(t1Body.isComplete).toBe(false);

      // Reload at Turn 2: wait for hydration, verify UI state, and assert zero nonexistent GET /dialogue/* calls
      await page.reload();
      await page.waitForLoadState('domcontentloaded');
      await expect(page).toHaveURL(/\/practice/);
      await expect(selectors.heading(page, /.+/).first()).toBeVisible();
      await expect(selectors.alertBanner(page)).toHaveCount(0);
      await expect(selectors.skillTab(page, 'Speaking').first()).toBeVisible();
      expect(nonexistentGets).toEqual([]);

      // Navigate back to Speaking -> Dialogue if reload defaulted to another tab and verify restoration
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
        Boolean(t1Body.nextQuestion) &&
        (await page.getByText(t1Body.nextQuestion!.trim().slice(0, 20)).count()) > 0;

      if (finishBtnVisible || turn2PromptVisible) {
        await expect(page.getByText(/turn\s*1\s*(\/|of)\s*4|\b1\s*\/\s*4\b/i)).toHaveCount(0);
        if (finishBtnVisible) {
          await expect(selectors.dialogueFinishButton(page).first()).toBeVisible();
        }
        await expect(selectors.recordStartButton(page).first()).toBeVisible();
        if (t1Body.nextQuestion) {
          await expect(
            page.getByText(t1Body.nextQuestion.trim().slice(0, 20)).first()
          ).toBeVisible();
        }
      }
      expect(nonexistentGets).toEqual([]);

      // Complete remaining turns via API if UI cleared active dialogue state, or UI if restored
      const wavFile = {
        name: 'turn.wav',
        mimeType: 'audio/wav',
        buffer: readAudioFixture('sample-speech.wav'),
      };
      let lastEval: DialogueFinalEvaluation | null | undefined = null;
      for (let turn = 2; turn <= 4; turn++) {
        const res = requireData(
          await session.client.submitDialogueTurn(started.dialogueId, wavFile),
          `dialogue turn ${turn}`
        );
        expect(res.turnIndex).toBe(turn);
        lastEval = res.finalEvaluation;
      }
      expect(lastEval).toBeTruthy();

      await page.goto(ROUTES.historyDetail(started.dialogueId));
      await expect(page.getByText(/speaking|dialogue/i).first()).toBeVisible();
      expect(nonexistentGets).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      page.off('request', onRequest);
    }
  });

  test('T3-11: F12 (Reading Feedback) x F13 (Writing Min-Word Soft Warning) x F4 (History Filters)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B2');

    // Reading Comprehension
    const readGen = requireData(
      await session.client.generateReading({
        cefrLevel: 'B2',
        topicIds: [topics[0].id],
        subMode: 'Comprehension',
        questionCount: 3,
      }),
      'generateReading(B2)'
    );
    const readSub = requireData(
      await session.client.submitReading(readGen.sessionId, {
        answers: buildPracticeAnswers(readGen.questions),
      }),
      'submitReading(B2)'
    );
    expect(readSub.perQuestionFeedback).toHaveLength(3);
    for (const fb of readSub.perQuestionFeedback) {
      expect(fb.feedback.trim().length).toBeGreaterThan(0);
    }

    // Writing below B2 minWords (4 words) still grades 200 with lowered score
    const writePrompt = requireData(
      await session.client.createWritingPrompt({
        cefrLevel: 'B2',
        topicIds: [topics[0].id],
        taskType: 'Essay',
      }),
      'createWritingPrompt(B2)'
    );
    expect(writePrompt.minWords).toBeGreaterThanOrEqual(140);

    const writeSub = requireData(
      await session.client.submitWriting(writePrompt.sessionId, {
        essayText: 'I study English daily.',
      }),
      'submitWriting(4 words)'
    );
    expect(writeSub.wordCount).toBe(4);
    expect(writeSub.scores.total).toBeLessThan(20);
    expect(writeSub.overallFeedback.trim().length).toBeGreaterThan(10);
    expect(Array.isArray(writeSub.improvementTips)).toBe(true);
    expect(writeSub.improvementTips.length).toBeGreaterThanOrEqual(1);
    for (const tip of writeSub.improvementTips) {
      expect(tip.trim().length).toBeGreaterThan(0);
    }

    const histReading = requireData(
      await session.client.getHistory({ skill: 'Reading', cefr: 'B2' }),
      'history(Reading,B2)'
    );
    expect(histReading.items.some((i) => i.attemptId === readGen.sessionId)).toBe(true);

    const histWriting = requireData(
      await session.client.getHistory({ skill: 'Writing', cefr: 'B2' }),
      'history(Writing,B2)'
    );
    expect(histWriting.items.some((i) => i.attemptId === writePrompt.sessionId)).toBe(true);
  });

  test('T3-12: F14 (Min 5m Duration Override) x F17 (Clock 00:00 Auto-Submit) x F18 (SyllabusExam) x F4 (History)', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    // Create 5-min SyllabusExam via API, then drive runner under Playwright virtual clock
    const exam = requireData(
      await session.client.generateExamFromSyllabus({
        format: 'Json',
        content: readSyllabusFixture('ket-sample.json'),
        shuffleQuestions: true,
        shuffleOptions: true,
        configuredDurationMinutes: 5,
      }),
      'generateExamFromSyllabus(5m)'
    );
    expect(exam.configuredDurationMinutes).toBe(5);

    await loginViaUi(page, { email: session.email!, password: session.password! });
    const clockStartMs = Date.now();
    await page.clock.install({ time: clockStartMs });

    const startHolder: { res: Response | null } = { res: null };
    const onStartRes = (res: Response): void => {
      if (
        res.url().includes(`/api/exams/${exam.examId}/start`) &&
        res.request().method() === 'POST' &&
        res.status() === 200
      ) {
        startHolder.res = res;
      }
    };
    page.on('response', onStartRes);

    try {
      const autoStartPromise = page
        .waitForResponse(
          (res) =>
            res.url().includes(`/api/exams/${exam.examId}/start`) &&
            res.request().method() === 'POST' &&
            res.status() === 200,
          { timeout: 5_000 }
        )
        .catch(() => null);

      await page.goto(ROUTES.examRunner(exam.examId));
      const startBtn = selectors.startExamButton(page);
      await expect(selectors.timerDisplay(page).or(startBtn).first()).toBeVisible();

      let expiresAtUtc: string | undefined;
      if (!startHolder.res && (await startBtn.count()) > 0 && (await startBtn.first().isVisible())) {
        const startPromise = page.waitForResponse(
          (res) =>
            res.url().includes(`/api/exams/${exam.examId}/start`) &&
            res.request().method() === 'POST'
        );
        await startBtn.first().click();
        const startRes = await startPromise;
        expect(startRes.status()).toBe(200);
        const body = (await startRes.json()) as { expiresAtUtc?: string };
        expiresAtUtc = body.expiresAtUtc;
      } else {
        const autoRes = startHolder.res ?? (await autoStartPromise);
        if (autoRes) {
          const body = (await autoRes.json()) as { expiresAtUtc?: string };
          expiresAtUtc = body.expiresAtUtc;
        }
      }
      await expect(selectors.timerDisplay(page).first()).toBeVisible();
      expect(expiresAtUtc).toBeTruthy();

      await selectors.examSkillTab(page, 'Writing').first().click();
      const writingBox = page.getByRole('textbox').first();
      await writingBox.fill('Partial syllabus writing draft before 5m expiry.');

      let capturedReason: string | null = null;
      const submitPromise = page.waitForResponse(async (res) => {
        if (
          res.url().includes(`/api/exams/${exam.examId}/submit`) &&
          res.request().method() === 'POST'
        ) {
          try {
            const payload = res.request().postDataJSON() as { submissionReason?: string };
            capturedReason = payload.submissionReason ?? null;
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

      const submitRes = await submitPromise;
      expect(submitRes.status()).toBe(200);
      expect(capturedReason).toBe('Timeout');

      const submitJson = (await submitRes.json()) as { status: string };
      expect(submitJson.status).toBe('TimedOut');
      if ((await writingBox.count()) > 0 && (await writingBox.isVisible())) {
        await expect(writingBox).toBeDisabled();
      }

      const history = requireData(
        await session.client.getHistory({ mode: 'SyllabusExam' }),
        'history(SyllabusExam)'
      );
      const entry = history.items.find((i) => i.attemptId === exam.examId);
      expect(entry).toBeTruthy();
      expect(entry?.status).toBe('TimedOut');
      expect(pageErrors).toEqual([]);
    } finally {
      page.off('response', onStartRes);
    }
  });

  test('T3-13: F16 (Exam Debounce + 15s Autosave) x F17 (Reload Draft) x F4 (Logout/Re-Login Timer Recovery)', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'B1');

    await loginViaUi(page, { email: session.email!, password: session.password! });
    await page.clock.install({ time: Date.now() });
    await page.goto(ROUTES.examsNew);

    await selectTopicsAndSkillsInExamBuilder(page, {
      cefr: 'B1',
      skills: ['Reading', 'Writing'],
      topicTitles: [topics[0].title],
      title: 'Autosave & Re-Login Recovery Exam',
      durationMinutes: 20,
    });
    const { examId } = await launchExamFromBuilder(page);

    await selectors.examSkillTab(page, 'Writing').first().click();
    const draftEssay = 'Draft essay preserved across debounce, 15s autosave, reload, and re-login.';

    const debouncePromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/exams/${examId}/draft`) &&
        res.request().method() === 'PATCH' &&
        res.status() === 200
    );
    await page.getByRole('textbox').first().fill(draftEssay);
    await page.clock.runFor(2_000);
    await debouncePromise;

    const periodicPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/exams/${examId}/draft`) &&
        res.request().method() === 'PATCH' &&
        res.status() === 200
    );
    await page.clock.runFor(16_000);
    await periodicPromise;
    await expect(selectors.autosaveStatus(page).first()).toBeVisible();

    await page.reload();
    await selectors.examSkillTab(page, 'Writing').first().click();
    await expect(page.getByRole('textbox').first()).toHaveValue(draftEssay);

    // Logout & re-login mid-exam -> timer & draft remain intact
    await selectors.logoutButton(page).first().click();
    await loginViaUi(page, { email: session.email!, password: session.password! });
    await page.goto(ROUTES.examRunner(examId));
    await expect(selectors.timerDisplay(page).first()).toBeVisible();
    await selectors.examSkillTab(page, 'Writing').first().click();
    await expect(page.getByRole('textbox').first()).toHaveValue(draftEssay);
    expect(pageErrors).toEqual([]);
  });

  test('T3-14: F17 (Post-Timeout Lock) x F16 (Exam State Machine) x F5 (AI Failure Mid-Exam)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    const exam = requireData(
      await session.client.createExam({
        title: 'AI Failure Mid-Exam & Timeout Lock',
        mode: 'FourSkillExam',
        cefrLevel: 'A2',
        topicIds: [topics[0].id],
        skills: ALL_FOUR_SKILLS,
        configuredDurationMinutes: 5,
      }),
      'createExam'
    );
    requireData(await session.client.startExam(exam.examId), 'startExam');

    // Break AI config after exam starts: speaking-upload fails 502 while DB-only PATCH /draft still succeeds
    await ensureMockAiConfigured(session.client, { baseUrl: 'http://mock-ai:59999/v1' });

    const speakingQ = exam.questions.find((q) => q.skill === 'Speaking');
    const readingQ = exam.questions.find((q) => q.skill === 'Reading');
    expect(speakingQ).toBeTruthy();
    expect(readingQ).toBeTruthy();

    const failSpeaking = await session.client.uploadExamSpeaking(exam.examId, speakingQ!.id, {
      name: 'sample-speech.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('sample-speech.wav'),
    });
    expectProblemDetails(failSpeaking, 502);

    const draftOk = await session.client.saveExamDraft(exam.examId, {
      answers: [
        {
          examQuestionId: readingQ!.id,
          answerText: readingQ!.options?.[0] ?? 'draft',
        },
      ],
    });
    expect(draftOk.status).toBe(200);

    // Restore AI and finalize with Timeout -> unanswered items score 0, subsequent draft/submit -> 409
    await ensureMockAiConfigured(session.client, { baseUrl: env.mockAiUrl });
    const timeoutSub = requireData(
      await session.client.submitExam(exam.examId, {
        submissionReason: 'Timeout',
        answers: [],
      }),
      'submitExam(Timeout)'
    );
    expect(timeoutSub.status).toBe('TimedOut');

    const postTimeoutDraft = await session.client.saveExamDraft(exam.examId, {
      answers: [{ examQuestionId: readingQ!.id, answerText: 'late' }],
    });
    expectProblemDetails(postTimeoutDraft, 409);

    const postTimeoutSubmit = await session.client.submitExam(exam.examId, {
      submissionReason: 'Manual',
      answers: [],
    });
    expectProblemDetails(postTimeoutSubmit, 409);
  });

  test('T3-15: F18 (JSON Syllabus + AudioScript TTS) x F19 (Sample Immutability) x F16 (4-Skill Exam)', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    const beforeSamples = requireData(
      await session.client.getSyllabusTemplates(),
      'getSyllabusTemplates(before)'
    );

    await loginViaUi(page, { email: session.email!, password: session.password! });
    await page.goto(ROUTES.syllabus);
    await expect(selectors.viewSampleTemplateButton(page).first()).toBeVisible();

    const allKetCandidates = page
      .locator('article, section, div')
      .filter({ hasText: /Cambridge A2 Key/i })
      .filter({ has: selectors.viewSampleTemplateButton(page) })
      .filter({ has: selectors.useSampleTemplateButton(page) });

    let ketCard: Locator | null = null;
    const candidateCount = await allKetCandidates.count();
    for (let i = 0; i < candidateCount; i++) {
      const candidate = allKetCandidates.nth(i);
      const viewCount = await candidate
        .getByRole('button', { name: /view\s*sample(\s*template)?/i })
        .count();
      if (viewCount === 1) {
        const text = await candidate.innerText();
        if (/\bjson\b|\.json/i.test(text) || !ketCard) {
          ketCard = candidate;
          if (/\bjson\b|\.json/i.test(text)) {
            break;
          }
        }
      }
    }
    expect(ketCard, 'Expected isolated Cambridge A2 Key sample card').not.toBeNull();

    await ketCard!
      .getByRole('button', { name: /view\s*sample(\s*template)?/i })
      .first()
      .click();
    await expect(
      page
        .getByRole('dialog')
        .or(page.locator('pre, code'))
        .filter({ hasText: /Cambridge A2 Key|KET/i })
        .first()
    ).toBeVisible();

    const closeBtn = page.getByRole('button', { name: /close|dismiss/i });
    if ((await closeBtn.count()) > 0 && (await closeBtn.first().isVisible())) {
      await closeBtn.first().click();
    }

    await ketCard!
      .getByRole('button', { name: /use\s*sample(\s*template)?|use\s*in\s*editor/i })
      .first()
      .click();
    expect((await selectors.syllabusTextArea(page).first().inputValue()).length).toBeGreaterThan(20);

    const genPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/syllabus-templates/generate-exam') &&
        res.request().method() === 'POST'
    );
    await selectors.generateSyllabusExamButton(page).first().click();
    const genRes = await genPromise;
    expect(genRes.status()).toBe(201);
    const exam = (await genRes.json()) as { examId: string; questions: QuestionDto[] };

    const listeningQ = exam.questions.find((q) => q.skill === 'Listening');
    expect(listeningQ?.audioUrl).toBeTruthy();
    expect(listeningQ?.maxPlays).toBe(2);

    // Complete all 4 skills via API for deterministic validation + verify sample immutability
    requireData(await session.client.startExam(exam.examId), 'startExam(KET)');
    const answers = await buildCompletedExamAnswers(session.client, exam.examId, exam.questions);
    const sub = requireData(
      await session.client.submitExam(exam.examId, { submissionReason: 'Manual', answers }),
      'submitExam(KET)'
    );
    expect(sub.status).toBe('Submitted');

    const afterSamples = requireData(
      await session.client.getSyllabusTemplates(),
      'getSyllabusTemplates(after)'
    );
    expect(afterSamples.sampleTemplates.length).toBe(beforeSamples.sampleTemplates.length);
    expect(afterSamples.sampleTemplates[0].rawSampleContent).toBe(
      beforeSamples.sampleTemplates[0].rawSampleContent
    );
    expect(pageErrors).toEqual([]);
  });

  test('T3-16: F18 (Markdown Outline-Only) x F6 (Mock AI Synthesis) x F14 (Duration) x F4 (History)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B2' });

    const mdContent = readSyllabusFixture('startup-outline.md');
    const parsed = requireData(
      await session.client.parseSyllabus({ format: 'Markdown', content: mdContent }),
      'parseSyllabus(Markdown)'
    );
    expect(parsed.valid).toBe(true);

    // Outline-only requires AI; unreachable AI must return 502
    await ensureMockAiConfigured(session.client, { baseUrl: 'http://mock-ai:59999/v1' });
    const failGen = await session.client.generateExamFromSyllabus({
      format: 'Markdown',
      content: mdContent,
      shuffleQuestions: true,
      shuffleOptions: true,
      configuredDurationMinutes: 35,
    });
    expectProblemDetails(failGen, 502);

    // Restore Mock AI -> succeeds 201 with synthesized questions and custom 35m duration
    await ensureMockAiConfigured(session.client, { baseUrl: env.mockAiUrl });
    const genRes = await session.client.generateExamFromSyllabus({
      format: 'Markdown',
      content: mdContent,
      shuffleQuestions: true,
      shuffleOptions: true,
      configuredDurationMinutes: 35,
    });
    expect(genRes.status).toBe(201);
    const exam = requireData(genRes, 'generateExamFromSyllabus(Markdown)');
    expect(exam.configuredDurationMinutes).toBe(35);
    expect(exam.questions.length).toBeGreaterThanOrEqual(3);

    requireData(await session.client.startExam(exam.examId), 'startExam(Markdown)');
    const answers = await buildCompletedExamAnswers(session.client, exam.examId, exam.questions);
    const sub = requireData(
      await session.client.submitExam(exam.examId, { submissionReason: 'Manual', answers }),
      'submitExam(Markdown)'
    );
    expect(sub.status).toBe('Submitted');

    const history = requireData(
      await session.client.getHistory({ mode: 'SyllabusExam' }),
      'getHistory(SyllabusExam)'
    );
    expect(history.items.some((i) => i.attemptId === exam.examId)).toBe(true);
  });

  test('T3-17: F18 (CSV Bank + Row Error Recovery) x F19 (Download Sample) x F14 (Suggested Duration)', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);

    // 1. Validate missing-fields.csv reports >= 3 row errors
    const badParse = await session.client.parseSyllabus({
      format: 'Csv',
      content: readSyllabusFixture('missing-fields.csv'),
    });
    expect([200, 400]).toContain(badParse.status);
    if (badParse.status === 200) {
      expect(badParse.data?.valid).toBe(false);
      expect(badParse.data?.errors.length ?? 0).toBeGreaterThanOrEqual(3);
    } else {
      expectProblemDetails(badParse, 400);
      const hasDetailOrErrors =
        (typeof badParse.problem?.detail === 'string' && badParse.problem.detail.trim().length > 0) ||
        Boolean(badParse.problem?.errors && Object.keys(badParse.problem.errors).length > 0);
      expect(hasDetailOrErrors).toBe(true);
    }

    // 2. Download Sample on /syllabus UI + upload mixed-bank.csv -> parse -> generate 4-skill exam
    await loginViaUi(page, { email: session.email!, password: session.password! });
    await page.goto(ROUTES.syllabus);

    const downloadBtn = selectors.downloadSampleTemplateButton(page).first();
    await expect(downloadBtn).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), downloadBtn.click()]);
    expect(download.suggestedFilename()).toMatch(/\.(json|md|csv)$/i);
    const downloadedPath = await download.path();
    expect(downloadedPath).toBeTruthy();
    expect(fs.readFileSync(downloadedPath!, 'utf8').trim().length).toBeGreaterThan(20);

    await selectors.syllabusFormatSelect(page).first().selectOption('Csv');
    await selectors.syllabusFileInput(page).setInputFiles(path.join(SYLLABI_DIR, 'mixed-bank.csv'));
    await expect(selectors.syllabusTextArea(page).first()).toHaveValue(
      /MB-01|StartUp 2-4 Mixed Question Bank/
    );

    const parseOkPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/syllabus-templates/parse') && res.request().method() === 'POST'
    );
    await selectors.parseSyllabusButton(page).first().click();
    const parseOkRes = await parseOkPromise;
    expect(parseOkRes.status()).toBe(200);
    const parseOkBody = (await parseOkRes.json()) as { valid: boolean };
    expect(parseOkBody.valid).toBe(true);

    const genPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/syllabus-templates/generate-exam') &&
        res.request().method() === 'POST'
    );
    await selectors.generateSyllabusExamButton(page).first().click();
    const genRes = await genPromise;
    expect(genRes.status()).toBe(201);
    const exam = (await genRes.json()) as {
      examId: string;
      suggestedDurationMinutes: number;
      questions: QuestionDto[];
    };
    expect(exam.suggestedDurationMinutes).toBeGreaterThanOrEqual(5);
    expect(exam.questions).toHaveLength(6);
    const skills = new Set(exam.questions.map((q) => q.skill));
    for (const s of ALL_FOUR_SKILLS) {
      expect(skills.has(s)).toBe(true);
    }
    expect(pageErrors).toEqual([]);
  });

  test('T3-18: F18 (Fisher-Yates Option Shuffling & Grading Invariance) x F17 (Draft) x F4 (History Breakdown)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);

    const ketContent = readSyllabusFixture('ket-sample.json');
    const canonicalMcqs = [
      {
        prompt: 'Where does a receptionist usually work?',
        correctAnswer: 'At a hotel front desk',
        canonicalIndex: 0,
      },
      {
        prompt: 'What time does the morning office meeting start?',
        correctAnswer: 'At quarter past nine',
        canonicalIndex: 0,
      },
      {
        prompt: 'Which platform does the train to Cambridge leave from?',
        correctAnswer: 'Platform 6',
        canonicalIndex: 1,
      },
    ];

    let shiftedExam: { examId: string; questions: QuestionDto[] } | null = null;
    for (let run = 0; run < 8; run++) {
      const gen = requireData(
        await session.client.generateExamFromSyllabus({
          format: 'Json',
          content: ketContent,
          shuffleQuestions: true,
          shuffleOptions: true,
        }),
        `shuffle run ${run + 1}`
      );
      // Verify section order invariant
      let prevRank = -1;
      for (const q of gen.questions) {
        const rank = SECTION_ORDER[q.skill] ?? 99;
        expect(rank).toBeGreaterThanOrEqual(prevRank);
        prevRank = rank;
      }

      const shifted = canonicalMcqs.some((c) => {
        const q = gen.questions.find((item) => item.prompt === c.prompt);
        return q?.options && q.options[c.canonicalIndex] !== c.correctAnswer;
      });
      if (shifted) {
        shiftedExam = { examId: gen.examId, questions: gen.questions };
        break;
      }
    }
    expect(shiftedExam, 'Expected at least 1 run where MCQ correct option shifted index').not.toBeNull();

    requireData(await session.client.startExam(shiftedExam!.examId), 'startExam(shifted)');

    // Save draft on first question then submit canonical answer texts
    const firstMcq = shiftedExam!.questions.find((q) => q.prompt === canonicalMcqs[0].prompt)!;
    requireData(
      await session.client.saveExamDraft(shiftedExam!.examId, {
        answers: [{ examQuestionId: firstMcq.id, answerText: canonicalMcqs[0].correctAnswer }],
      }),
      'saveExamDraft(shifted)'
    );

    const answers: ExamAnswerInput[] = [];
    for (const q of shiftedExam!.questions) {
      const match = canonicalMcqs.find((c) => c.prompt === q.prompt);
      if (match) {
        answers.push({ examQuestionId: q.id, answerText: match.correctAnswer });
      } else if (q.prompt === 'She ___ to work by bus every morning.') {
        answers.push({ examQuestionId: q.id, answerText: 'goes' });
      } else if (q.skill === 'Speaking') {
        const up = requireData(
          await session.client.uploadExamSpeaking(shiftedExam!.examId, q.id, {
            name: 'sample-speech.wav',
            mimeType: 'audio/wav',
            buffer: readAudioFixture('sample-speech.wav'),
          }),
          'uploadExamSpeaking(shifted)'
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
            'Hi Sam, take the bus from the train station down High Street and turn left at the library.',
        });
      }
    }

    const sub = requireData(
      await session.client.submitExam(shiftedExam!.examId, {
        submissionReason: 'Manual',
        answers,
      }),
      'submitExam(shifted)'
    );
    for (const c of canonicalMcqs) {
      const q = shiftedExam!.questions.find((item) => item.prompt === c.prompt)!;
      const fb = sub.perQuestionFeedback.find((f) => f.questionId === q.id);
      expect(fb?.isCorrect).toBe(true);
    }

    const detail = requireData(
      await session.client.getHistoryDetail(shiftedExam!.examId),
      'getHistoryDetail(shifted)'
    );
    expect(Object.keys(detail.breakdown ?? {}).length).toBeGreaterThanOrEqual(4);
  });

  test('T3-19: F4 (Multi-User Isolation) x F5 (API Key Masking) x F16/F7 (Exam, History & Media Privacy)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const userA = await createRegisteredUser(api, { targetCefr: 'A2' });
    const secretA = 'sk-user-a-9999';
    await ensureMockAiConfigured(userA.client, { apiKey: secretA });
    const topics = await fetchTopicsForCefr(userA.client, 'A2');

    const examA = requireData(
      await userA.client.createExam({
        title: 'User A Confidential 4-Skill Exam',
        mode: 'FourSkillExam',
        cefrLevel: 'A2',
        topicIds: [topics[0].id],
        skills: ALL_FOUR_SKILLS,
        configuredDurationMinutes: 25,
      }),
      'userA createExam'
    );
    requireData(await userA.client.startExam(examA.examId), 'userA startExam');

    const speakingQ = examA.questions.find((q) => q.skill === 'Speaking')!;
    const upA = requireData(
      await userA.client.uploadExamSpeaking(examA.examId, speakingQ.id, {
        name: 'user-a.wav',
        mimeType: 'audio/wav',
        buffer: readAudioFixture('sample-speech.wav'),
      }),
      'userA speaking upload'
    );
    const answersA = await buildCompletedExamAnswers(userA.client, examA.examId, examA.questions);
    requireData(
      await userA.client.submitExam(examA.examId, {
        submissionReason: 'Manual',
        answers: answersA,
      }),
      'userA submitExam'
    );

    // User B must see neither User A's API key, exam, history, nor audio asset
    const userB = await createRegisteredUser(api, { targetCefr: 'B2' });
    const aiB = requireData(await userB.client.getAiConfig(), 'userB getAiConfig');
    expect(JSON.stringify(aiB)).not.toContain(secretA);
    expect(JSON.stringify(aiB)).not.toContain('9999');

    const histListB = requireData(await userB.client.getHistory(), 'userB getHistory');
    expect(histListB.items.some((i) => i.attemptId === examA.examId)).toBe(false);

    expectProblemDetails(await userB.client.getHistoryDetail(examA.examId), 404);
    expectProblemDetails(await userB.client.startExam(examA.examId), 404);

    const mediaB = await userB.client.getMediaAudio(upA.audioAssetId);
    expect([403, 404]).toContain(mediaB.status);
  });

  test('T3-20: F7 (Docker/Nginx Proxy + Health) x F4 (Auth) x F1/F2/F3 (Governance & OpenAPI Sync)', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);

    const live = requireData(await api.getHealthLive(), 'getHealthLive');
    expect(live.status).toMatch(/healthy|ok/i);
    const ready = requireData(await api.getHealthReady(), 'getHealthReady');
    expect(ready.status).toMatch(/ready|healthy/i);
    expect(ready.database).toMatch(/connected/i);

    for (const docFile of [
      'PLAN.md',
      'LEARN.md',
      'SYSTEM_DESIGN.md',
      'openapi.yaml',
      'BRD_CHECKLIST.md',
    ]) {
      const fullPath = path.join(env.repoRoot, 'docs', docFile);
      expect(fs.existsSync(fullPath), `Missing docs/${docFile}`).toBe(true);
    }

    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await loginViaUi(page, { email: session.email!, password: session.password! });

    for (const route of [ROUTES.practice, ROUTES.examsNew, ROUTES.syllabus, ROUTES.history]) {
      const nav = await page.goto(route);
      expect(nav?.status() ?? 200).toBeLessThan(400);
      await page.reload();
      await expect(page.locator('#root')).not.toBeEmpty();
      const token = await page.evaluate(() => window.localStorage.getItem('englishai_token'));
      expect(token && token.length > 20).toBe(true);
    }
    expect(pageErrors).toEqual([]);
  });

  test('T3-21: F4 (Guest History Pagination & Combined Filters) x F9/F12/F13/F16 (Mixed Attempts)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const guest = await createGuestUser(api, { targetCefr: 'A1' });
    await ensureMockAiConfigured(guest.client);

    const a1Topic = (await fetchTopicsForCefr(guest.client, 'A1'))[0];
    const b2Topic = (await fetchTopicsForCefr(guest.client, 'B2'))[0];

    // 1. A1 Reading
    const rGen = requireData(
      await guest.client.generateReading({
        cefrLevel: 'A1',
        topicIds: [a1Topic.id],
        subMode: 'Comprehension',
        questionCount: 2,
      }),
      'A1 reading'
    );
    requireData(
      await guest.client.submitReading(rGen.sessionId, {
        answers: buildPracticeAnswers(rGen.questions),
      }),
      'submit A1 reading'
    );

    // 2. B2 Listening
    const lGen = requireData(
      await guest.client.generateListening({
        cefrLevel: 'B2',
        topicIds: [b2Topic.id],
        questionCount: 2,
        generateAudio: false,
      }),
      'B2 listening'
    );
    requireData(
      await guest.client.submitListening(lGen.sessionId, {
        answers: buildPracticeAnswers(lGen.questions),
      }),
      'submit B2 listening'
    );

    // 3. B2 Writing
    const wPrompt = requireData(
      await guest.client.createWritingPrompt({ cefrLevel: 'B2', topicIds: [b2Topic.id] }),
      'B2 writing'
    );
    requireData(
      await guest.client.submitWriting(wPrompt.sessionId, {
        essayText:
          'Modern remote collaboration has reshaped workplace culture across industries by expanding access to talent.',
      }),
      'submit B2 writing'
    );

    // 4. A1 FourSkillExam
    const ex4 = requireData(
      await guest.client.createExam({
        title: 'A1 Mixed History Exam',
        mode: 'FourSkillExam',
        cefrLevel: 'A1',
        topicIds: [a1Topic.id],
        skills: ALL_FOUR_SKILLS,
        configuredDurationMinutes: 20,
      }),
      'A1 4-skill exam'
    );
    requireData(await guest.client.startExam(ex4.examId), 'start A1 exam');
    requireData(
      await guest.client.submitExam(ex4.examId, { submissionReason: 'Manual', answers: [] }),
      'submit A1 exam'
    );

    // 5. A2 SyllabusExam
    const syl = requireData(
      await guest.client.generateExamFromSyllabus({
        format: 'Json',
        content: readSyllabusFixture('ket-sample.json'),
        shuffleQuestions: false,
        shuffleOptions: false,
      }),
      'A2 syllabus exam'
    );
    requireData(await guest.client.startExam(syl.examId), 'start A2 syllabus');
    requireData(
      await guest.client.submitExam(syl.examId, { submissionReason: 'Manual', answers: [] }),
      'submit A2 syllabus'
    );

    // Upgrade Guest -> Registered and verify all 5 items paginate and filter cleanly
    const upgraded = requireData(
      await guest.client.upgradeGuest({
        email: uniqueEmail('t3_hist_up'),
        password: 'TestPass123!',
        displayName: 'T3 Paginated User',
      }),
      'upgradeGuest'
    );
    const upClient = api.withToken(upgraded.token);

    const p1 = requireData(await upClient.getHistory({ page: 1, pageSize: 2 }), 'page 1');
    const p2 = requireData(await upClient.getHistory({ page: 2, pageSize: 2 }), 'page 2');
    const p3 = requireData(await upClient.getHistory({ page: 3, pageSize: 2 }), 'page 3');
    expect(p1.totalCount).toBe(5);
    expect(p1.items).toHaveLength(2);
    expect(p2.items).toHaveLength(2);
    expect(p3.items).toHaveLength(1);

    const b2Only = requireData(
      await upClient.getHistory({ cefr: 'B2', skill: 'Listening' }),
      'filter B2 Listening'
    );
    expect(b2Only.items.some((i) => i.attemptId === lGen.sessionId)).toBe(true);
    expect(b2Only.items.some((i) => i.attemptId === wPrompt.sessionId)).toBe(false);

    const sylOnly = requireData(
      await upClient.getHistory({ mode: 'SyllabusExam', cefr: 'A2' }),
      'filter SyllabusExam A2'
    );
    expect(sylOnly.items.some((i) => i.attemptId === syl.examId)).toBe(true);
    expect(sylOnly.items.some((i) => i.attemptId === ex4.examId)).toBe(false);
  });

  test('T3-22: F6 (Mock AI Direct Contract) x F5 (SSRF/Scheme Guard) x F18 (Malformed/Oversized Guard) x F20', async ({
    request,
  }) => {
    // 1. Direct Mock-AI probes + X-Mock-Fail 503
    const health = await probeMockAiHealth(request);
    expect(health.status).toBe(200);
    expect(health.data?.status).toBe('ok');

    const chatOk = await probeMockAiChat(request, {
      messages: [{ role: 'user', content: 'Generate B1 reading passage.' }],
    });
    expect(chatOk.status).toBe(200);

    const sttOk = await probeMockAiStt(request, {
      name: 'sample.wav',
      mimeType: 'audio/wav',
      buffer: buildWavBuffer({ durationSeconds: 0.2 }),
    });
    expect(sttOk.status).toBe(200);
    expect((sttOk.data?.text ?? '').trim().length).toBeGreaterThan(0);

    const ttsOk = await probeMockAiTts(request, { input: 'Hello Cambridge KET.' });
    expect(ttsOk.status).toBe(200);
    expect(ttsOk.buffer.subarray(0, 4).toString('ascii')).toBe('RIFF');

    const failChat = await probeMockAiChat(request, {}, { headers: { 'X-Mock-Fail': 'true' } });
    expect(failChat.status).toBe(503);

    // 2. Backend SSRF / scheme guard + Syllabus malformed & >2MB guard
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });

    const badScheme = await session.client.putAiConfig({
      ...DEFAULT_MOCK_AI_CONFIG,
      baseUrl: 'ftp://bad-scheme.example.test/v1',
    });
    expectProblemDetails(badScheme, [400, 422]);

    const loopbackSsrf = await session.client.putAiConfig({
      ...DEFAULT_MOCK_AI_CONFIG,
      baseUrl: 'http://127.0.0.1:59999/v1',
    });
    expect([400, 422]).toContain(loopbackSsrf.status);

    const badJsonGen = await session.client.generateExamFromSyllabus({
      format: 'Json',
      content: readSyllabusFixture('malformed.json'),
      shuffleQuestions: true,
      shuffleOptions: true,
    });
    expectProblemDetails(badJsonGen, 400);

    const oversized = JSON.stringify({
      title: 'Oversized Guard',
      cefrLevel: 'A2',
      units: [{ unitCode: 'U01', topic: 'X'.repeat(2_150_000), objectives: ['Check'], questions: [] }],
    });
    const oversizedGen = await session.client.generateExamFromSyllabus({
      format: 'Json',
      content: oversized,
      shuffleQuestions: true,
      shuffleOptions: true,
    });
    expect([400, 413]).toContain(oversizedGen.status);
  });
});
