import fs from 'fs';
import path from 'path';
import { expect, Locator, Page, Response, test } from '@playwright/test';
import {
  configureAiViaUi,
  ensureMockAiConfigured,
  testAiConnectionViaUi,
} from '../../helpers/ai-config';
import {
  ApiClient,
  ApiResponse,
  CefrLevel,
  DialogueFinalEvaluation,
  QuestionDto,
  Skill,
  TopicDto,
  WritingSubmitResponse,
} from '../../helpers/api-client';
import {
  AUDIO_FIXTURE_PATHS,
  installMediaRecorderMock,
  readAudioFixture,
} from '../../helpers/audio';
import {
  createRegisteredUser,
  loginViaUi,
  registerViaUi,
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

async function fetchTopicsForStartupLevel(
  client: ApiClient,
  startupLevel: number
): Promise<TopicDto[]> {
  const res = await client.getCurriculumTopics({ startupLevel });
  const data = requireData(res, `getCurriculumTopics(startupLevel=${startupLevel})`);
  expect(data.topics.length).toBeGreaterThan(0);
  return data.topics;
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
      await box.fill(`goes`);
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

async function completeExamInRunnerUi(
  page: Page,
  examId: string,
  options: {
    expectedSkills?: Skill[];
    minSkillsRendered?: number;
    writingText?: string;
    playListeningTwice?: boolean;
  } = {}
): Promise<{ status: string; totalScore: number; skillBreakdown: Record<string, number> }> {
  const startBtn = selectors.startExamButton(page);
  await expect(selectors.timerDisplay(page).or(startBtn).first()).toBeVisible();
  if ((await startBtn.count()) > 0 && (await startBtn.first().isVisible())) {
    const startPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/exams/${examId}/start`) && res.request().method() === 'POST'
    );
    await startBtn.first().click();
    expect((await startPromise).status()).toBe(200);
  }
  await expect(selectors.timerDisplay(page).first()).toBeVisible();

  const expectedSkills = options.expectedSkills ?? [];
  const expectedSet = new Set<Skill>(expectedSkills);
  const minSkills = options.minSkillsRendered ?? (expectedSkills.length > 0 ? expectedSkills.length : 1);

  for (const skill of expectedSkills) {
    await expect(
      selectors.examSkillTab(page, skill).first(),
      `Expected ${skill} tab to be visible in Exam Runner UI`
    ).toBeVisible();
  }

  const visitedSkills: Skill[] = [];

  // Listening
  const listeningTab = selectors.examSkillTab(page, 'Listening');
  if (
    expectedSet.has('Listening') ||
    (expectedSet.size === 0 && (await listeningTab.first().isVisible().catch(() => false)))
  ) {
    await expect(listeningTab.first()).toBeVisible();
    await listeningTab.first().click();
    if (options.playListeningTwice) {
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
    }
    await answerQuestionsInCurrentPane(page, 1);
    visitedSkills.push('Listening');
  }

  // Reading
  const readingTab = selectors.examSkillTab(page, 'Reading');
  if (
    expectedSet.has('Reading') ||
    (expectedSet.size === 0 && (await readingTab.first().isVisible().catch(() => false)))
  ) {
    await expect(readingTab.first()).toBeVisible();
    await readingTab.first().click();
    await answerQuestionsInCurrentPane(page, 1);
    visitedSkills.push('Reading');
  }

  // Writing
  const writingTab = selectors.examSkillTab(page, 'Writing');
  if (
    expectedSet.has('Writing') ||
    (expectedSet.size === 0 && (await writingTab.first().isVisible().catch(() => false)))
  ) {
    await expect(writingTab.first()).toBeVisible();
    await writingTab.first().click();
    const writingBox = page.getByRole('textbox').first();
    await expect(writingBox).toBeVisible();
    await writingBox.fill(
      options.writingText ??
        'Hi Sam, thanks for your email. Take the number twelve bus from the central train station to High Street and walk past the library to reach my office.'
    );
    visitedSkills.push('Writing');
  }

  // Speaking
  const speakingTab = selectors.examSkillTab(page, 'Speaking');
  if (
    expectedSet.has('Speaking') ||
    (expectedSet.size === 0 && (await speakingTab.first().isVisible().catch(() => false)))
  ) {
    await expect(speakingTab.first()).toBeVisible();
    await speakingTab.first().click();
    const uploadPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/exams/${examId}/speaking-upload`) &&
        res.request().method() === 'POST'
    );
    await selectors.audioFileInput(page).setInputFiles(AUDIO_FIXTURE_PATHS['sample-speech.wav']);
    expect((await uploadPromise).status()).toBe(200);
    visitedSkills.push('Speaking');
  }

  expect(
    visitedSkills.length,
    `Expected at least ${minSkills} skill tab(s) exercised in Exam Runner UI, visited: [${visitedSkills.join(', ')}]`
  ).toBeGreaterThanOrEqual(minSkills);

  const submitPromise = page.waitForResponse(
    (res) => res.url().includes(`/api/exams/${examId}/submit`) && res.request().method() === 'POST'
  );
  await selectors.submitButton(page).first().click();
  const submitRes = await submitPromise;
  expect(submitRes.status()).toBe(200);
  return (await submitRes.json()) as {
    status: string;
    totalScore: number;
    skillBreakdown: Record<string, number>;
  };
}

// ============================================================================
// Tier 4: Real-World Learner Journeys (StartUp 1–8 A1–C1 & Cambridge KET)
// ============================================================================
test.describe('Tier 4: Real-World End-to-End Learner Journeys', () => {
  test('T4-J01: A1 Beginner Onboarding (StartUp 1) — Guest -> AI Setup -> Listening TTS + Reading -> Upgrade -> Retained History', async ({
    page,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    await page.goto(ROUTES.home);
    await expect(async () => {
      const token = await page.evaluate(() => window.localStorage.getItem('englishai_token'));
      expect(token && token.length > 20).toBeTruthy();
    }).toPass({ timeout: 10_000 });

    // Browse StartUp 1 topics on home catalog
    await expect(page.getByText(/How's it going\?/i).first()).toBeVisible();
    await expect(page.getByText(/What a beautiful home!/i).first()).toBeVisible();

    // Configure & test Mock AI
    await configureAiViaUi(page, {
      name: 'A1 Onboarding AI',
      baseUrl: env.mockAiUrl,
      apiKey: 'sk-a1-guest-1234',
    });
    await testAiConnectionViaUi(page);

    // 1. A1 Listening + AI TTS
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Listening').first().click();
    await selectCefrAndTopicInPracticeUi(page, 'A1', "How's it going?");

    const generateListeningBtn = page
      .getByRole('button', { name: /generate|start\s*listening/i })
      .first();
    await expect(generateListeningBtn).toBeVisible();
    const ttsToggle = selectors.synthesizeAudioToggle(page);
    if ((await ttsToggle.count()) > 0 && !(await ttsToggle.first().isChecked())) {
      await ttsToggle.first().check();
    }

    const listenGenPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/listening/generate') && res.request().method() === 'POST'
    );
    await generateListeningBtn.click();
    const listenGenRes = await listenGenPromise;
    expect(listenGenRes.status()).toBe(200);
    const listenGen = (await listenGenRes.json()) as {
      sessionId: string;
      audioUrl?: string | null;
      questions: QuestionDto[];
    };
    expect(listenGen.audioUrl).toBeTruthy();
    await expect(selectors.transcriptReveal(page)).toHaveCount(0);

    await answerQuestionsInCurrentPane(page, listenGen.questions.length);
    const listenSubPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/practice/listening/${listenGen.sessionId}/submit`) &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    expect((await listenSubPromise).status()).toBe(200);
    await expect(selectors.transcriptReveal(page).first()).toBeVisible();

    // 2. A1 Reading Vocabulary & SentenceStructure
    await selectors.skillTab(page, 'Reading').first().click();
    for (const subMode of ['Vocabulary', 'SentenceStructure'] as const) {
      await selectCefrAndTopicInPracticeUi(page, 'A1', 'What a beautiful home!');
      await selectors.readingSubModeTab(page, subMode).first().click();
      const rGenPromise = page.waitForResponse(
        (res) =>
          res.url().includes('/api/practice/reading/generate') && res.request().method() === 'POST'
      );
      await page.getByRole('button', { name: /generate|start\s*reading/i }).first().click();
      const rGenRes = await rGenPromise;
      expect(rGenRes.status()).toBe(200);
      const rGen = (await rGenRes.json()) as { sessionId: string; questions: QuestionDto[] };

      await answerQuestionsInCurrentPane(page, rGen.questions.length);
      const rSubPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/practice/reading/${rGen.sessionId}/submit`) &&
          res.request().method() === 'POST'
      );
      await selectors.submitButton(page).first().click();
      expect((await rSubPromise).status()).toBe(200);
    }

    // 3. Upgrade Guest via UpgradeGuestModal
    await selectors.upgradeGuestButton(page).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const displayName = 'A1 StartUp Graduate';
    await dialog.getByLabel(/email/i).fill(uniqueEmail('t4_j01'));
    await dialog.getByLabel(/password/i).fill('TestPass123!');
    await dialog.getByLabel(/display\s*name|name/i).fill(displayName);
    await dialog.getByRole('button', { name: /save\s*account|upgrade/i }).click();
    await expect(dialog).toBeHidden();

    await page.goto(ROUTES.history);
    await page.reload();
    await expect(page.getByText(displayName).first()).toBeVisible();
    await expect(page.getByRole('cell', { name: /listening/i }).first()).toBeVisible();
    await expect(page.getByRole('cell', { name: /reading/i }).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('T4-J02: Cambridge A2 Key (KET) Full 4-Skill Mock Exam (StartUp 2)', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const creds = await registerViaUi(page, {
      targetCefr: 'A2',
      displayName: 'KET Candidate',
    });
    const loginSession = await api.login({ email: creds.email, password: creds.password });
    const client = api.withToken(requireData(loginSession, 'login').token);
    await ensureMockAiConfigured(client);
    const su2Topics = await fetchTopicsForStartupLevel(client, 2);

    // Verify deterministic suggested duration formula via API before UI exam creation
    const formulaRes = requireData(
      await client.getSuggestedDuration({
        cefrLevel: 'A2',
        skills: ALL_FOUR_SKILLS,
        questionCountBySkill: { Reading: 10, Listening: 5, Writing: 1, Speaking: 1 },
      }),
      'getSuggestedDuration(KET)'
    );
    expect(formulaRes.suggestedMinutes).toBe(43);

    await page.goto(ROUTES.examsNew);
    const suggestedPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/exams/suggested-duration') && res.request().method() === 'POST'
    );
    await selectTopicsAndSkillsInExamBuilder(page, {
      cefr: 'A2',
      skills: ALL_FOUR_SKILLS,
      topicTitles: su2Topics.slice(0, 2).map((t) => t.title),
      title: 'Cambridge A2 Key (KET) Mock Exam',
    });
    await suggestedPromise;
    await expect(selectors.suggestedDurationText(page).first()).toBeVisible();

    const { examId } = await launchExamFromBuilder(page);
    const result = await completeExamInRunnerUi(page, examId, {
      expectedSkills: ALL_FOUR_SKILLS,
      playListeningTwice: true,
      writingText:
        'Hi Pat, I can meet you at the Cambridge train station cafe at half past three on Saturday afternoon. Please bring your camera and walking shoes!',
    });
    expect(result.status).toBe('Submitted');
    for (const s of ALL_FOUR_SKILLS) {
      expect(
        Object.keys(result.skillBreakdown).some((k) => k.toLowerCase() === s.toLowerCase())
      ).toBe(true);
    }

    await page.goto(ROUTES.historyDetail(examId));
    await expect(page.getByText('Cambridge A2 Key (KET) Mock Exam').first()).toBeVisible();
    await expect(page.getByText(/submitted/i).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('T4-J03: A2+ Upper-Elementary Speaking Coach (StartUp 3) — Monologue + 4-Turn Dialogue w/ Reload Recovery', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    await installMediaRecorderMock(page, { mimeType: 'audio/wav' });

    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(session.client);
    const su3Topics = await fetchTopicsForStartupLevel(session.client, 3);

    const nonexistentDialogueGets: string[] = [];
    const onReq = (req: { method(): string; url(): string }): void => {
      if (
        req.method() === 'GET' &&
        /\/api\/practice\/speaking\/dialogue\//i.test(req.url())
      ) {
        nonexistentDialogueGets.push(`${req.method()} ${req.url()}`);
      }
    };
    page.on('request', onReq);

    try {
      await loginViaUi(page, { email: session.email!, password: session.password! });
      await page.goto(ROUTES.practice);
      await selectors.skillTab(page, 'Speaking').first().click();

      // 1. Monologue upload
      const monologueToggle = selectors.speakingModeToggle(page, 'Monologue');
      await expect(monologueToggle.or(selectors.recordStartButton(page)).first()).toBeVisible();
      if ((await monologueToggle.count()) > 0) {
        await monologueToggle.first().click();
      }
      await selectCefrAndTopicInPracticeUi(page, 'A2', su3Topics[0].title);
      await selectors.audioFileInput(page).setInputFiles(AUDIO_FIXTURE_PATHS['sample-speech.wav']);

      const monoPromise = page.waitForResponse(
        (res) =>
          res.url().includes('/api/practice/speaking/evaluate') && res.request().method() === 'POST'
      );
      await selectors.submitButton(page).first().click();
      const monoRes = await monoPromise;
      expect(monoRes.status()).toBe(200);
      const monoBody = (await monoRes.json()) as {
        sessionId: string;
        transcript: string;
        scores: Record<string, number>;
        improvementNotes: string[];
      };
      expect(monoBody.scores.overallBand).toBeGreaterThanOrEqual(0);
      expect(monoBody.improvementNotes.length).toBeGreaterThan(0);

      // 2. 4-turn Dialogue with Turn 2 reload recovery
      await selectors.speakingModeToggle(page, 'Dialogue').first().click();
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
      const started = (await startHttp.json()) as { dialogueId: string; maxTurns: number };
      expect(started.maxTurns).toBe(4);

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
      const t1Res = await t1Promise;
      expect(t1Res.status()).toBe(200);
      const t1Body = (await t1Res.json()) as {
        turnIndex: number;
        isComplete: boolean;
        nextQuestion?: string | null;
      };
      expect(t1Body.turnIndex).toBe(1);
      expect(t1Body.isComplete).toBe(false);

      await page.reload();
      await page.waitForLoadState('domcontentloaded');
      await expect(page).toHaveURL(/\/practice/);
      await expect(selectors.heading(page, /.+/).first()).toBeVisible();
      await expect(selectors.alertBanner(page)).toHaveCount(0);
      await expect(selectors.skillTab(page, 'Speaking').first()).toBeVisible();
      expect(nonexistentDialogueGets).toEqual([]);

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
      expect(nonexistentDialogueGets).toEqual([]);

      const wav = {
        name: 'turn.wav',
        mimeType: 'audio/wav',
        buffer: readAudioFixture('sample-speech.wav'),
      };
      let finalEval: DialogueFinalEvaluation | null | undefined = null;
      for (let t = 2; t <= 4; t++) {
        const res = requireData(
          await session.client.submitDialogueTurn(started.dialogueId, wav),
          `StartUp3 turn ${t}`
        );
        expect(res.turnIndex).toBe(t);
        finalEval = res.finalEvaluation;
      }
      expect(finalEval?.perTurnTips.length).toBeGreaterThanOrEqual(1);
      expect(finalEval?.improvementChecklist.length).toBeGreaterThan(0);

      await page.goto(ROUTES.history);
      await expect(page.getByText(/speaking/i).first()).toBeVisible();
      expect(nonexistentDialogueGets).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      page.off('request', onReq);
    }
  });

  test('T4-J04: B1 Threshold Workplace Readiness (StartUp 4) — Multi-Topic, 5m Override & Clock 00:00 Auto-Submit', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const su4Topics = await fetchTopicsForStartupLevel(session.client, 4);

    await loginViaUi(page, { email: session.email!, password: session.password! });
    const clockStartMs = Date.now();
    await page.clock.install({ time: clockStartMs });
    await page.goto(ROUTES.examsNew);

    await selectTopicsAndSkillsInExamBuilder(page, {
      cefr: 'B1',
      skills: ALL_FOUR_SKILLS,
      topicTitles: su4Topics.slice(0, Math.min(3, su4Topics.length)).map((t) => t.title),
      title: 'StartUp 4 B1 Workplace Readiness Exam',
      durationMinutes: 5,
    });
    const { examId, expiresAtUtc } = await launchExamFromBuilder(page);
    expect(expiresAtUtc).toBeTruthy();

    await selectors.examSkillTab(page, 'Reading').first().click();
    await answerQuestionsInCurrentPane(page, 1);

    let capturedReason: string | null = null;
    const timeoutPromise = page.waitForResponse(async (res) => {
      if (
        res.url().includes(`/api/exams/${examId}/submit`) &&
        res.request().method() === 'POST'
      ) {
        try {
          const json = res.request().postDataJSON() as { submissionReason?: string };
          capturedReason = json.submissionReason ?? null;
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

    const timeoutRes = await timeoutPromise;
    expect(timeoutRes.status()).toBe(200);
    expect(capturedReason).toBe('Timeout');
    const timeoutJson = (await timeoutRes.json()) as {
      status: string;
      totalScore: number;
      maxScore: number;
    };
    expect(timeoutJson.status).toBe('TimedOut');
    expect(timeoutJson.totalScore).toBeLessThanOrEqual(timeoutJson.maxScore);

    await page.goto(ROUTES.historyDetail(examId));
    await expect(page.getByText('StartUp 4 B1 Workplace Readiness Exam').first()).toBeVisible();
    await expect(page.getByText(/timed\s*out/i).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('T4-J05: B1+ Multi-Skill Reading & Writing Intensive (StartUp 5)', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);
    const su5Topics = await fetchTopicsForStartupLevel(session.client, 5);

    await loginViaUi(page, { email: session.email!, password: session.password! });
    await page.goto(ROUTES.practice);

    // 1. Reading Comprehension, Vocabulary & SentenceStructure
    await selectors.skillTab(page, 'Reading').first().click();
    for (const subMode of ['Comprehension', 'Vocabulary', 'SentenceStructure'] as const) {
      await selectCefrAndTopicInPracticeUi(page, 'B1', su5Topics[0].title);
      await selectors.readingSubModeTab(page, subMode).first().click();

      const genPromise = page.waitForResponse(
        (res) =>
          res.url().includes('/api/practice/reading/generate') && res.request().method() === 'POST'
      );
      await page.getByRole('button', { name: /generate|start\s*reading/i }).first().click();
      const genRes = await genPromise;
      expect(genRes.status()).toBe(200);
      const gen = (await genRes.json()) as { sessionId: string; questions: QuestionDto[] };

      await answerQuestionsInCurrentPane(page, gen.questions.length);
      const subPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/practice/reading/${gen.sessionId}/submit`) &&
          res.request().method() === 'POST'
      );
      await selectors.submitButton(page).first().click();
      const subRes = await subPromise;
      expect(subRes.status()).toBe(200);
      const sub = (await subRes.json()) as {
        overallFeedback: string;
        perQuestionFeedback: Array<{ feedback: string }>;
      };
      expect(sub.overallFeedback.trim().length).toBeGreaterThan(0);
      expect(sub.perQuestionFeedback[0].feedback.trim().length).toBeGreaterThan(0);
    }

    // 2. Writing >= 80w with live word counter & 4-subscale rubric
    await selectors.skillTab(page, 'Writing').first().click();
    await selectCefrAndTopicInPracticeUi(page, 'B1', su5Topics[0].title);

    const promptPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/writing/prompt') && res.request().method() === 'POST'
    );
    await page
      .getByRole('button', { name: /generate|get\s*prompt|new\s*prompt|start\s*writing/i })
      .first()
      .click();
    const promptRes = await promptPromise;
    expect(promptRes.status()).toBe(200);
    const prompt = (await promptRes.json()) as { sessionId: string; minWords: number };
    expect(prompt.minWords).toBeGreaterThanOrEqual(80);

    const essay = buildWordsEssay(90);
    const editor = page
      .getByLabel(/essay|your\s*response|writing\s*area|write\s*your/i)
      .or(page.locator('textarea').last())
      .first();
    await editor.fill(essay);
    await expect(selectors.wordCounter(page).first()).toContainText(/\b90\b/);

    const writeSubPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/practice/writing/${prompt.sessionId}/submit`) &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    const writeSubRes = await writeSubPromise;
    expect(writeSubRes.status()).toBe(200);
    const evaluated = (await writeSubRes.json()) as WritingSubmitResponse;
    expect(evaluated.scores.organisation).toBeGreaterThanOrEqual(0);
    expect(evaluated.scores.total).toBeGreaterThanOrEqual(0);
    expect(evaluated.improvementTips.length).toBeGreaterThan(0);

    await page.goto(ROUTES.history);
    await expect(page.getByRole('cell', { name: /writing/i }).first()).toBeVisible();
    await expect(page.getByRole('cell', { name: /reading/i }).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('T4-J06: B2 Upper-Intermediate Syllabus Workshop (StartUp 6) — 6 Sample Templates, Custom JSON & 2 Shuffled Runs', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B2' });
    await ensureMockAiConfigured(session.client);

    await loginViaUi(page, { email: session.email!, password: session.password! });
    await page.goto(ROUTES.syllabus);
    await expect(selectors.viewSampleTemplateButton(page).first()).toBeVisible();

    // Verify >= 6 Sample Templates and View/Use/Download on scoped card
    const templatesRes = requireData(
      await session.client.getSyllabusTemplates(),
      'getSyllabusTemplates'
    );
    expect(templatesRes.sampleTemplates.length).toBeGreaterThanOrEqual(6);

    const allCards = page
      .locator('article, section, div')
      .filter({ has: selectors.viewSampleTemplateButton(page) })
      .filter({ has: selectors.useSampleTemplateButton(page) });
    let singleCard: Locator | null = null;
    const count = await allCards.count();
    for (let i = 0; i < count; i++) {
      const candidate = allCards.nth(i);
      if (
        (await candidate.getByRole('button', { name: /view\s*sample(\s*template)?/i }).count()) ===
        1
      ) {
        singleCard = candidate;
        break;
      }
    }
    expect(singleCard).not.toBeNull();
    await singleCard!
      .getByRole('button', { name: /view\s*sample(\s*template)?/i })
      .first()
      .click();
    await expect(page.getByRole('dialog').or(page.locator('pre, code')).first()).toBeVisible();
    const closeBtn = page.getByRole('button', { name: /close|dismiss/i });
    if ((await closeBtn.count()) > 0 && (await closeBtn.first().isVisible())) {
      await closeBtn.first().click();
    }

    const cardDownloadBtn = singleCard!
      .getByRole('button', { name: /download\s*sample/i })
      .or(singleCard!.getByRole('link', { name: /download\s*sample/i }));
    const downloadBtn =
      (await cardDownloadBtn.count()) > 0
        ? cardDownloadBtn.first()
        : selectors.downloadSampleTemplateButton(page).first();
    await expect(downloadBtn).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), downloadBtn.click()]);
    expect(download.suggestedFilename()).toMatch(/\.(json|md|csv)$/i);
    const downloadedPath = await download.path();
    expect(downloadedPath).toBeTruthy();
    expect(fs.readFileSync(downloadedPath!, 'utf8').trim().length).toBeGreaterThan(20);

    await singleCard!
      .getByRole('button', { name: /use\s*sample(\s*template)?|use\s*in\s*editor/i })
      .first()
      .click();
    await expect(selectors.syllabusTextArea(page).first()).toHaveValue(/\S+/);

    // Author custom B2 StartUp 6 JSON question bank & generate 2 shuffled instances
    const customB2Json = JSON.stringify({
      title: 'StartUp 6 B2 Media & Travel Workshop',
      cefrLevel: 'B2',
      recommendedDurationMinutes: 45,
      units: [
        {
          unitCode: 'SU6-U01',
          topic: 'Media Analysis and Streaming Trends',
          objectives: ['Critique series structure and media ethics'],
          questions: [
            {
              questionId: 'SU6-L1',
              skill: 'listening',
              type: 'mcq',
              audioScript:
                'Critic: Although the documentary had stunning cinematography, its pacing dragged noticeably in the second act.',
              prompt: 'What criticism does the reviewer make about the documentary?',
              options: [
                'The pacing slowed down in the middle',
                'The camera work lacked clarity',
                'The soundtrack overwhelmed the narration',
              ],
              correctOptionIndex: 0,
            },
            {
              questionId: 'SU6-R1',
              skill: 'reading',
              type: 'mcq',
              prompt: 'Which discourse marker introduces an unexpected contrast?',
              options: ['Nevertheless', 'Consequently', 'Furthermore'],
              correctOptionIndex: 0,
            },
            {
              questionId: 'SU6-R2',
              skill: 'reading',
              type: 'mcq',
              prompt: 'What does "binge-watching" mean in modern media usage?',
              options: [
                'Watching multiple episodes in one sitting',
                'Canceling a paid streaming subscription',
                'Reviewing films before theatrical release',
              ],
              correctOptionIndex: 0,
            },
          ],
        },
        {
          unitCode: 'SU6-U07',
          topic: 'Ecotourism and Global Air Travel',
          objectives: ['Evaluate sustainable tourism practices'],
          questions: [
            {
              questionId: 'SU6-W1',
              skill: 'writing',
              type: 'essay',
              prompt: 'Write an essay (140-190 words) evaluating the benefits and trade-offs of ecotourism.',
              minWords: 140,
            },
            {
              questionId: 'SU6-S1',
              skill: 'speaking',
              type: 'monologue',
              prompt: 'Discuss how airlines and travelers can reduce their environmental footprint.',
            },
          ],
        },
      ],
    });

    const signatures = new Set<string>();
    let targetExamId = '';
    for (let run = 0; run < 4; run++) {
      const gen = requireData(
        await session.client.generateExamFromSyllabus({
          format: 'Json',
          content: customB2Json,
          shuffleQuestions: true,
          shuffleOptions: true,
        }),
        `B2 workshop run ${run + 1}`
      );
      let prevRank = -1;
      for (const q of gen.questions) {
        const rank = SECTION_ORDER[q.skill] ?? 99;
        expect(rank).toBeGreaterThanOrEqual(prevRank);
        prevRank = rank;
      }
      signatures.add(
        gen.questions.map((q) => `${q.prompt}:${(q.options ?? []).join('|')}`).join('||')
      );
      targetExamId = gen.examId;
    }
    expect(signatures.size).toBeGreaterThanOrEqual(2);

    await page.goto(ROUTES.examRunner(targetExamId));
    const sub = await completeExamInRunnerUi(page, targetExamId, {
      expectedSkills: ALL_FOUR_SKILLS,
      writingText: buildWordsEssay(150),
    });
    expect(sub.status).toBe('Submitted');

    await page.goto(ROUTES.history);
    await expect(page.getByText('StartUp 6 B2 Media & Travel Workshop').first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('T4-J07: B2+ Outline-Only Markdown Syllabus Exam (StartUp 7)', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B2' });
    await ensureMockAiConfigured(session.client);

    const mdContent = readSyllabusFixture('startup-outline.md');
    await loginViaUi(page, { email: session.email!, password: session.password! });
    await page.goto(ROUTES.syllabus);

    await selectors.syllabusFormatSelect(page).first().selectOption('Markdown');
    await selectors.syllabusTextArea(page).first().fill(mdContent);

    const parsePromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/syllabus-templates/parse') && res.request().method() === 'POST'
    );
    await selectors.parseSyllabusButton(page).first().click();
    const parseRes = await parsePromise;
    expect(parseRes.status()).toBe(200);
    const parseBody = (await parseRes.json()) as { valid: boolean };
    expect(parseBody.valid).toBe(true);

    const genPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/syllabus-templates/generate-exam') &&
        res.request().method() === 'POST'
    );
    await selectors.generateSyllabusExamButton(page).first().click();
    const genRes = await genPromise;
    expect(genRes.status()).toBe(201);
    const exam = (await genRes.json()) as { examId: string; questions: QuestionDto[] };
    expect(exam.questions.length).toBeGreaterThanOrEqual(3);
    const generatedSkills = Array.from(new Set(exam.questions.map((q) => q.skill))) as Skill[];
    expect(generatedSkills.length).toBeGreaterThanOrEqual(1);

    await expect(page).toHaveURL(new RegExp(`/exams/${exam.examId}(?:[?#]|$)`));
    const result = await completeExamInRunnerUi(page, exam.examId, {
      expectedSkills: generatedSkills,
      minSkillsRendered: 1,
      writingText: buildWordsEssay(145),
    });
    expect(result.status).toBe('Submitted');

    await page.goto(ROUTES.historyDetail(exam.examId));
    await expect(page.getByText(/StartUp 7|submitted/i).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('T4-J08: C1 Advanced Academic Mastery (StartUp 8) — 6-Turn Dialogue, >=220w Essay, Reading & Listening TTS', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'C1' });
    await ensureMockAiConfigured(session.client);
    const su8Topics = await fetchTopicsForStartupLevel(session.client, 8);
    expect(su8Topics.every((t) => t.cefrLevel === 'C1')).toBe(true);

    // 1. 6-Turn Speaking Dialogue
    const dlg = requireData(
      await session.client.startDialogue({ cefrLevel: 'C1', topicId: su8Topics[0].id }),
      'startDialogue(C1)'
    );
    expect(dlg.maxTurns).toBe(6);
    const wav = {
      name: 'c1-reply.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('sample-speech.wav'),
    };
    let finalEval: DialogueFinalEvaluation | null | undefined = null;
    for (let t = 1; t <= 6; t++) {
      const turn = requireData(
        await session.client.submitDialogueTurn(dlg.dialogueId, wav),
        `C1 turn ${t}`
      );
      expect(turn.turnIndex).toBe(t);
      if (t === 6) {
        expect(turn.isComplete).toBe(true);
        finalEval = turn.finalEvaluation;
      }
    }
    expect(finalEval?.improvementChecklist.length).toBeGreaterThan(0);

    // 2. >=220-word C1 Writing Essay
    const wPrompt = requireData(
      await session.client.createWritingPrompt({
        cefrLevel: 'C1',
        topicIds: [su8Topics[0].id],
        taskType: 'Essay',
      }),
      'createWritingPrompt(C1)'
    );
    expect(wPrompt.minWords).toBeGreaterThanOrEqual(220);
    const wSub = requireData(
      await session.client.submitWriting(wPrompt.sessionId, {
        essayText: buildWordsEssay(230),
      }),
      'submitWriting(C1)'
    );
    expect(wSub.wordCount).toBeGreaterThanOrEqual(220);
    expect(wSub.scores.total).toBeGreaterThanOrEqual(0);

    // 3. C1 Reading Comprehension
    const rGen = requireData(
      await session.client.generateReading({
        cefrLevel: 'C1',
        topicIds: [su8Topics[0].id],
        subMode: 'Comprehension',
        questionCount: 4,
      }),
      'generateReading(C1)'
    );
    requireData(
      await session.client.submitReading(rGen.sessionId, {
        answers: rGen.questions.map((q) => ({
          questionId: q.id,
          answerText: q.options?.[0] ?? 'analytical answer',
        })),
      }),
      'submitReading(C1)'
    );

    // 4. C1 Listening + AI TTS stream
    const lGen = requireData(
      await session.client.generateListening({
        cefrLevel: 'C1',
        topicIds: [su8Topics[0].id],
        questionCount: 3,
        generateAudio: true,
      }),
      'generateListening(C1)'
    );
    expect(lGen.audioAssetId).toBeTruthy();
    const audioStream = await session.client.getMediaAudio(lGen.audioAssetId!);
    expect(audioStream.status).toBe(200);
    requireData(
      await session.client.submitListening(lGen.sessionId, {
        answers: lGen.questions.map((q) => ({
          questionId: q.id,
          answerText: q.options?.[0] ?? 'answer',
        })),
      }),
      'submitListening(C1)'
    );

    const history = requireData(await session.client.getHistory({ cefr: 'C1' }), 'getHistory(C1)');
    const ids = new Set(history.items.map((i) => i.attemptId));
    expect(ids.has(dlg.dialogueId)).toBe(true);
    expect(ids.has(wPrompt.sessionId)).toBe(true);
    expect(ids.has(rGen.sessionId)).toBe(true);
    expect(ids.has(lGen.sessionId)).toBe(true);
  });

  test('T4-J09: Mixed-CEFR Cross-Level Diagnostic (A1 + B1 + C1) w/ 15s Autosave & Reload Recovery', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);

    const a1Topic = (await fetchTopicsForCefr(session.client, 'A1'))[0];
    const b1Topic = (await fetchTopicsForCefr(session.client, 'B1'))[0];
    const c1Topic = (await fetchTopicsForCefr(session.client, 'C1'))[0];

    const created = requireData(
      await session.client.createExam({
        title: 'Mixed-CEFR A1+B1+C1 Diagnostic Exam',
        mode: 'FourSkillExam',
        cefrLevel: 'B1',
        topicIds: [a1Topic.id, b1Topic.id, c1Topic.id],
        skills: ALL_FOUR_SKILLS,
        configuredDurationMinutes: 45,
      }),
      'createExam mixed-CEFR'
    );

    await loginViaUi(page, { email: session.email!, password: session.password! });
    await page.clock.install({ time: Date.now() });
    await page.goto(ROUTES.examRunner(created.examId));

    const startBtn = selectors.startExamButton(page);
    await expect(selectors.timerDisplay(page).or(startBtn).first()).toBeVisible();
    if ((await startBtn.count()) > 0 && (await startBtn.first().isVisible())) {
      const startPromise = page.waitForResponse(
        (res) =>
          res.url().includes(`/api/exams/${created.examId}/start`) &&
          res.request().method() === 'POST'
      );
      await startBtn.first().click();
      expect((await startPromise).status()).toBe(200);
    }
    await expect(selectors.timerDisplay(page).first()).toBeVisible();

    const diagDraft =
      'Cross-level diagnostic writing draft combining A1 clarity, B1 cohesion, and C1 precision.';
    await selectors.examSkillTab(page, 'Writing').first().click();
    const debouncePromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/exams/${created.examId}/draft`) &&
        res.request().method() === 'PATCH' &&
        res.status() === 200
    );
    await page.getByRole('textbox').first().fill(diagDraft);
    await page.clock.runFor(2_000);
    await debouncePromise;

    const periodicPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/exams/${created.examId}/draft`) &&
        res.request().method() === 'PATCH' &&
        res.status() === 200
    );
    await page.clock.runFor(16_000);
    await periodicPromise;
    await expect(selectors.autosaveStatus(page).first()).toBeVisible();

    await page.reload();
    await selectors.examSkillTab(page, 'Writing').first().click();
    await expect(page.getByRole('textbox').first()).toHaveValue(diagDraft);

    await selectors.examSkillTab(page, 'Speaking').first().click();
    const upPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/exams/${created.examId}/speaking-upload`) &&
        res.request().method() === 'POST'
    );
    await selectors.audioFileInput(page).setInputFiles(AUDIO_FIXTURE_PATHS['sample-speech.wav']);
    expect((await upPromise).status()).toBe(200);

    const submitPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/exams/${created.examId}/submit`) &&
        res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    const submitRes = await submitPromise;
    expect(submitRes.status()).toBe(200);
    const result = (await submitRes.json()) as { status: string; skillBreakdown: Record<string, number> };
    expect(result.status).toBe('Submitted');
    expect(Object.keys(result.skillBreakdown).length).toBeGreaterThanOrEqual(4);
    expect(pageErrors).toEqual([]);
  });

  test('T4-J10: CSV Syllabus Import & Reshuffle Replay (StartUp 2–4)', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'B1' });
    await ensureMockAiConfigured(session.client);

    await loginViaUi(page, { email: session.email!, password: session.password! });
    await page.goto(ROUTES.syllabus);

    // 1. Recover from missing-fields.csv row errors
    await selectors.syllabusFormatSelect(page).first().selectOption('Csv');
    await selectors
      .syllabusFileInput(page)
      .setInputFiles(path.join(SYLLABI_DIR, 'missing-fields.csv'));
    await expect(selectors.syllabusTextArea(page).first()).toHaveValue(/MF-01/);
    const badParsePromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/syllabus-templates/parse') && res.request().method() === 'POST'
    );
    await selectors.parseSyllabusButton(page).first().click();
    const badParseRes = await badParsePromise;
    expect([200, 400]).toContain(badParseRes.status());
    if (badParseRes.status() === 200) {
      const badBody = (await badParseRes.json()) as { valid: boolean; errors: unknown[] };
      expect(badBody.valid).toBe(false);
      expect(badBody.errors.length).toBeGreaterThanOrEqual(3);
    }
    await expect(
      selectors
        .alertBanner(page)
        .or(page.getByText(/MF-01|invalid|error/i))
        .first()
    ).toBeVisible();

    // 2. Upload valid mixed-bank.csv, parse, generate & complete Attempt 1
    await selectors.syllabusFileInput(page).setInputFiles(path.join(SYLLABI_DIR, 'mixed-bank.csv'));
    await expect(selectors.syllabusTextArea(page).first()).toHaveValue(
      /MB-01|StartUp 2-4 Mixed Question Bank/
    );
    const parse1Promise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/syllabus-templates/parse') && res.request().method() === 'POST'
    );
    await selectors.parseSyllabusButton(page).first().click();
    const parse1Res = await parse1Promise;
    expect(parse1Res.status()).toBe(200);
    expect(((await parse1Res.json()) as { valid: boolean }).valid).toBe(true);

    const gen1Promise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/syllabus-templates/generate-exam') &&
        res.request().method() === 'POST'
    );
    await selectors.generateSyllabusExamButton(page).first().click();
    const gen1Res = await gen1Promise;
    expect(gen1Res.status()).toBe(201);
    const exam1 = (await gen1Res.json()) as { examId: string };
    const sub1 = await completeExamInRunnerUi(page, exam1.examId, {
      expectedSkills: ALL_FOUR_SKILLS,
    });
    expect(sub1.status).toBe('Submitted');

    // 3. Return to /syllabus, replay shuffled Attempt 2
    await page.goto(ROUTES.syllabus);
    await selectors.syllabusFormatSelect(page).first().selectOption('Csv');
    await selectors.syllabusFileInput(page).setInputFiles(path.join(SYLLABI_DIR, 'mixed-bank.csv'));
    await expect(selectors.syllabusTextArea(page).first()).toHaveValue(
      /MB-01|StartUp 2-4 Mixed Question Bank/
    );
    const parse2Promise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/syllabus-templates/parse') && res.request().method() === 'POST'
    );
    await selectors.parseSyllabusButton(page).first().click();
    const parse2Res = await parse2Promise;
    expect(parse2Res.status()).toBe(200);
    expect(((await parse2Res.json()) as { valid: boolean }).valid).toBe(true);

    const gen2Promise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/syllabus-templates/generate-exam') &&
        res.request().method() === 'POST'
    );
    await selectors.generateSyllabusExamButton(page).first().click();
    const gen2Res = await gen2Promise;
    expect(gen2Res.status()).toBe(201);
    const exam2 = (await gen2Res.json()) as { examId: string };
    expect(exam2.examId).not.toBe(exam1.examId);

    const sub2 = await completeExamInRunnerUi(page, exam2.examId, {
      expectedSkills: ALL_FOUR_SKILLS,
    });
    expect(sub2.status).toBe('Submitted');

    const history = requireData(
      await session.client.getHistory({ mode: 'SyllabusExam' }),
      'getHistory(SyllabusExam replay)'
    );
    const ids = new Set(history.items.map((i) => i.attemptId));
    expect(ids.has(exam1.examId)).toBe(true);
    expect(ids.has(exam2.examId)).toBe(true);
    expect(pageErrors).toEqual([]);
  });

  test('T4-J11: AI Endpoint Switching & Resilience Journey (Unreachable 502 -> Healthy Mock AI -> TTS & STT)', async ({
    page,
    request,
  }) => {
    const pageErrors = attachPageErrorTracker(page);
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api, { targetCefr: 'A2' });
    const topics = await fetchTopicsForCefr(session.client, 'A2');

    await loginViaUi(page, { email: session.email!, password: session.password! });

    // 1. Configure unreachable internal AI URL -> Test Connection fails gracefully
    await configureAiViaUi(page, {
      name: 'Broken AI URL',
      baseUrl: 'http://mock-ai:59999/v1',
      apiKey: 'sk-broken-0001',
      timeoutSeconds: 5,
    });
    const failTestPromise = page.waitForResponse(
      (res) => res.url().includes('/api/ai-config/test') && res.request().method() === 'POST'
    );
    await selectors.aiTestConnectionButton(page).click();
    const failTestRes = await failTestPromise;
    if (failTestRes.status() === 200) {
      const failBody = (await failTestRes.json()) as { success?: boolean };
      expect(failBody.success).toBe(false);
    } else {
      expect(failTestRes.status()).toBe(502);
    }
    await expect(
      selectors
        .alertBanner(page)
        .or(page.getByText(/failed|unreachable|error|502/i))
        .first()
    ).toBeVisible({ timeout: 15_000 });

    // 2. Attempt Listening generate -> clean 502 alert without crash
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Listening').first().click();
    await selectCefrAndTopicInPracticeUi(page, 'A2', topics[0].title);
    const failListenPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/listening/generate') && res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: /generate|start\s*listening/i }).first().click();
    expect((await failListenPromise).status()).toBe(502);
    await expect(selectors.alertBanner(page).first()).toBeVisible();

    // 3. Switch to working Mock AI URL -> verify chatOk/sttOk/ttsOk & masked key -> run Listening TTS + Speaking MP3
    const workingSecret = 'sk-healthy-7788';
    await configureAiViaUi(page, {
      name: 'Healthy Mock AI',
      baseUrl: env.mockAiUrl,
      apiKey: workingSecret,
      timeoutSeconds: 30,
    });
    await testAiConnectionViaUi(page);
    await expect(selectors.aiChatStatusBadge(page).first()).toHaveText(/\bok\b/i);
    await expect(selectors.aiSttStatusBadge(page).first()).toHaveText(/\bok\b/i);
    await expect(selectors.aiTtsStatusBadge(page).first()).toHaveText(/\bok\b/i);
    expect(await page.content()).not.toContain(workingSecret);

    // Complete Listening TTS
    await page.goto(ROUTES.practice);
    await selectors.skillTab(page, 'Listening').first().click();
    await selectCefrAndTopicInPracticeUi(page, 'A2', topics[0].title);
    const okListenPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/listening/generate') && res.request().method() === 'POST'
    );
    await page.getByRole('button', { name: /generate|start\s*listening/i }).first().click();
    expect((await okListenPromise).status()).toBe(200);

    // Complete Speaking MP3
    await selectors.skillTab(page, 'Speaking').first().click();
    const monologueToggle = selectors.speakingModeToggle(page, 'Monologue');
    await expect(monologueToggle.or(selectors.recordStartButton(page)).first()).toBeVisible();
    if ((await monologueToggle.count()) > 0) {
      await monologueToggle.first().click();
    }
    await selectCefrAndTopicInPracticeUi(page, 'A2', topics[0].title);
    await selectors.audioFileInput(page).setInputFiles(AUDIO_FIXTURE_PATHS['sample-speech.mp3']);
    const speakPromise = page.waitForResponse(
      (res) =>
        res.url().includes('/api/practice/speaking/evaluate') && res.request().method() === 'POST'
    );
    await selectors.submitButton(page).first().click();
    expect((await speakPromise).status()).toBe(200);
    expect(pageErrors).toEqual([]);
  });

  test('T4-J12: Multi-User Isolation & Docker Stack Persistence (Learner A A2 vs Learner B B2)', async ({
    browser,
    request,
  }) => {
    const api = new ApiClient(request);
    const ready = requireData(await api.getHealthReady(), 'getHealthReady');
    expect(ready.database).toMatch(/connected/i);

    const userA = await createRegisteredUser(api, {
      targetCefr: 'A2',
      displayName: 'Learner A Isolated',
    });
    const userB = await createRegisteredUser(api, {
      targetCefr: 'B2',
      displayName: 'Learner B Isolated',
    });

    const keyA = 'sk-learner-a-1111';
    const keyB = 'sk-learner-b-2222';
    await ensureMockAiConfigured(userA.client, { apiKey: keyA });
    await ensureMockAiConfigured(userB.client, { apiKey: keyB });

    const a2Topic = (await fetchTopicsForCefr(userA.client, 'A2'))[0];
    const b2Topic = (await fetchTopicsForCefr(userB.client, 'B2'))[0];

    const examA = requireData(
      await userA.client.createExam({
        title: 'Learner A Confidential A2 Exam',
        mode: 'FourSkillExam',
        cefrLevel: 'A2',
        topicIds: [a2Topic.id],
        skills: ALL_FOUR_SKILLS,
        configuredDurationMinutes: 25,
      }),
      'createExam A'
    );
    requireData(await userA.client.startExam(examA.examId), 'startExam A');
    requireData(
      await userA.client.submitExam(examA.examId, { submissionReason: 'Manual', answers: [] }),
      'submitExam A'
    );

    const examB = requireData(
      await userB.client.createExam({
        title: 'Learner B Confidential B2 Exam',
        mode: 'FourSkillExam',
        cefrLevel: 'B2',
        topicIds: [b2Topic.id],
        skills: ALL_FOUR_SKILLS,
        configuredDurationMinutes: 30,
      }),
      'createExam B'
    );
    requireData(await userB.client.startExam(examB.examId), 'startExam B');
    requireData(
      await userB.client.submitExam(examB.examId, { submissionReason: 'Manual', answers: [] }),
      'submitExam B'
    );

    // Cross-user API isolation check
    const crossDetail = await userB.client.getHistoryDetail(examA.examId);
    expect(crossDetail.status).toBe(404);

    // Dual isolated browser contexts verify UI history & masked key isolation across reload
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    try {
      const pageA = await contextA.newPage();
      const pageB = await contextB.newPage();
      const errorsA = attachPageErrorTracker(pageA);
      const errorsB = attachPageErrorTracker(pageB);

      await loginViaUi(pageA, { email: userA.email!, password: userA.password! });
      await loginViaUi(pageB, { email: userB.email!, password: userB.password! });

      await pageA.goto(ROUTES.history);
      await pageA.reload();
      await expect(pageA.getByText('Learner A Confidential A2 Exam').first()).toBeVisible();
      await expect(pageA.getByText('Learner B Confidential B2 Exam')).toHaveCount(0);

      await pageB.goto(ROUTES.history);
      await pageB.reload();
      await expect(pageB.getByText('Learner B Confidential B2 Exam').first()).toBeVisible();
      await expect(pageB.getByText('Learner A Confidential A2 Exam')).toHaveCount(0);

      await pageA.goto(ROUTES.aiSettings);
      await expect(pageA.getByText(/\*\*\*1111|\*\*\*/).first()).toBeVisible();
      expect(await pageA.content()).not.toContain(keyB);
      expect(await pageA.content()).not.toContain(keyA);

      await pageB.goto(ROUTES.aiSettings);
      await expect(pageB.getByText(/\*\*\*2222|\*\*\*/).first()).toBeVisible();
      expect(await pageB.content()).not.toContain(keyA);
      expect(await pageB.content()).not.toContain(keyB);

      expect(errorsA).toEqual([]);
      expect(errorsB).toEqual([]);
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });
});
