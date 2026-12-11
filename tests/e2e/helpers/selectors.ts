import { Locator, Page } from '@playwright/test';

// Synced with docs/SYSTEM_DESIGN.md & docs/openapi.yaml (E2E-M1b)
export const ROUTES = {
  home: '/',
  login: '/login',
  register: '/register',
  aiSettings: '/settings/ai',
  practice: '/practice',
  examsNew: '/exams/new',
  examRunner: (examId: string): string => `/exams/${examId}`,
  syllabus: '/syllabus',
  history: '/history',
  historyDetail: (attemptId: string): string => `/history/${attemptId}`,
} as const;

export const selectors = {
  // Navigation & global feedback
  navLink: (page: Page, name: RegExp | string): Locator =>
    page.getByRole('link', { name }),
  heading: (page: Page, name: RegExp | string): Locator =>
    page.getByRole('heading', { name }),
  alertBanner: (page: Page): Locator =>
    page.getByRole('alert'),

  // Auth & Guest continuity
  emailInput: (page: Page): Locator =>
    page.getByLabel(/email/i),
  passwordInput: (page: Page): Locator =>
    page.getByLabel(/password/i),
  displayNameInput: (page: Page): Locator =>
    page.getByLabel(/display\s*name|name/i),
  targetCefrSelect: (page: Page): Locator =>
    page.getByLabel(/target\s*cefr|cefr\s*level|level/i),
  registerSubmitButton: (page: Page): Locator =>
    page.getByRole('button', { name: /register|create account|sign up/i }),
  loginSubmitButton: (page: Page): Locator =>
    page.getByRole('button', { name: /log\s*in|sign\s*in/i }),
  guestContinueButton: (page: Page): Locator =>
    page.getByRole('button', { name: /continue as guest|guest/i }),
  upgradeGuestButton: (page: Page): Locator =>
    page.getByRole('button', {
      name: /upgrade|save\s*progress|save\s*account|convert\s*guest/i,
    }),
  logoutButton: (page: Page): Locator =>
    page.getByRole('button', { name: /log\s*out|sign\s*out/i }),

  // AI Provider Settings (/settings/ai)
  aiNameInput: (page: Page): Locator =>
    page.getByLabel(/config\s*name|provider\s*name|\bname\b/i),
  aiBaseUrlInput: (page: Page): Locator =>
    page.getByLabel(/base\s*url|endpoint\s*url|ai\s*url/i),
  aiApiKeyInput: (page: Page): Locator =>
    page.getByLabel(/api\s*key/i),
  aiProviderModeSelect: (page: Page): Locator =>
    page.getByLabel(/provider\s*mode|protocol/i),
  aiChatModelInput: (page: Page): Locator =>
    page.getByLabel(/chat\s*model|llm\s*model/i),
  aiSttModelInput: (page: Page): Locator =>
    page.getByLabel(/stt\s*model|speech.?to.?text|transcription\s*model/i),
  aiTtsModelInput: (page: Page): Locator =>
    page.getByLabel(/tts\s*model|text.?to.?speech\s*model/i),
  aiChatPathInput: (page: Page): Locator =>
    page.getByLabel(/chat\s*path/i),
  aiSttPathInput: (page: Page): Locator =>
    page.getByLabel(/stt\s*path/i),
  aiTtsPathInput: (page: Page): Locator =>
    page.getByLabel(/tts\s*path/i),
  aiTimeoutInput: (page: Page): Locator =>
    page.getByLabel(/timeout/i),
  aiSaveButton: (page: Page): Locator =>
    page.getByRole('button', { name: /save\s*(settings|config)/i }),
  aiTestConnectionButton: (page: Page): Locator =>
    page.getByRole('button', { name: /test\s*connection/i }),
  aiConnectionStatus: (page: Page): Locator =>
    page.getByText(/connected|connection\s*(ok|success|failed|error)|latency/i),
  aiChatStatusBadge: (page: Page): Locator =>
    page.getByText(/chat\s*(:|-)?\s*(ok|ready|pass|connected|fail|error)/i),
  aiSttStatusBadge: (page: Page): Locator =>
    page.getByText(/stt\s*(:|-)?\s*(ok|ready|pass|connected|fail|error)/i),
  aiTtsStatusBadge: (page: Page): Locator =>
    page.getByText(/tts\s*(:|-)?\s*(ok|ready|pass|connected|fail|error)/i),

  // 4-Skill Practice Hub (/practice)
  cefrSelect: (page: Page): Locator =>
    page.getByLabel(/cefr|level/i),
  skillTab: (
    page: Page,
    skill: 'Listening' | 'Speaking' | 'Reading' | 'Writing'
  ): Locator =>
    page
      .getByRole('tab', { name: new RegExp(skill, 'i') })
      .or(page.getByRole('button', { name: new RegExp(`^${skill}$`, 'i') })),
  cefrTab: (page: Page, cefr: 'A1' | 'A2' | 'B1' | 'B2' | 'C1'): Locator =>
    page
      .getByRole('tab', { name: new RegExp(`^${cefr}$`, 'i') })
      .or(page.getByRole('button', { name: new RegExp(`^${cefr}$`, 'i') })),
  topicSearchInput: (page: Page): Locator =>
    page
      .getByRole('searchbox')
      .or(page.getByLabel(/search\s*topics|search/i))
      .or(page.getByPlaceholder(/search/i)),
  synthesizeAudioToggle: (page: Page): Locator =>
    page.getByLabel(/synthesize\s*(ai\s*)?audio|generate\s*audio/i),
  playAudioButton: (page: Page): Locator =>
    page.getByRole('button', { name: /\bplay\b|play\s*audio/i }),
  transcriptReveal: (page: Page): Locator =>
    page.getByText(/transcript/i),
  readingSubModeTab: (
    page: Page,
    subMode: 'Comprehension' | 'Vocabulary' | 'SentenceStructure'
  ): Locator => {
    const pattern =
      subMode === 'SentenceStructure'
        ? /sentence\s*structure/i
        : new RegExp(subMode, 'i');
    return page
      .getByRole('tab', { name: pattern })
      .or(page.getByRole('button', { name: pattern }));
  },
  speakingModeToggle: (
    page: Page,
    mode: 'Monologue' | 'Dialogue'
  ): Locator =>
    page
      .getByRole('tab', { name: new RegExp(mode, 'i') })
      .or(page.getByRole('button', { name: new RegExp(mode, 'i') })),
  wordCounter: (page: Page): Locator =>
    page.getByText(/^\d+\s+words?$/i),
  submitButton: (page: Page): Locator =>
    page.getByRole('button', { name: /submit|finish|evaluate/i }),

  // Timed Exam Setup & Runner (/exams/new, /exams/:examId)
  startExamButton: (page: Page): Locator =>
    page.getByRole('button', { name: /start\s*exam|begin/i }),
  timerDisplay: (page: Page): Locator =>
    page.getByRole('timer'),
  suggestedDurationText: (page: Page): Locator =>
    page.getByText(/suggested\s*duration/i),
  examDurationInput: (page: Page): Locator =>
    page.getByLabel(/duration|minutes/i),
  playsRemainingBadge: (page: Page): Locator =>
    page.getByText(/plays\s*remaining/i),
  autosaveStatus: (page: Page): Locator =>
    page.getByText(/saved\s*at|saving\s*draft|autosave/i),
  examSkillTab: (
    page: Page,
    skill: 'Listening' | 'Reading' | 'Writing' | 'Speaking'
  ): Locator =>
    page
      .getByRole('tab', { name: new RegExp(skill, 'i') })
      .or(page.getByRole('button', { name: new RegExp(skill, 'i') })),

  // Speaking & Audio controls
  recordStartButton: (page: Page): Locator =>
    page.getByRole('button', { name: /start\s*recording|record/i }),
  recordStopButton: (page: Page): Locator =>
    page.getByRole('button', { name: /stop\s*recording|stop/i }),
  audioFileInput: (page: Page): Locator =>
    page.locator('input[type="file"][accept*="audio"], input[type="file"]').first(),
  dialogueFinishButton: (page: Page): Locator =>
    page.getByRole('button', { name: /finish\s*dialogue|end\s*dialogue/i }),

  // Syllabus Builder (/syllabus)
  syllabusTextArea: (page: Page): Locator =>
    page.getByRole('textbox', { name: /syllabus|paste\s*syllabus/i }),
  syllabusFileInput: (page: Page): Locator =>
    page.locator('input[type="file"][accept*=".json"], input[type="file"]').first(),
  syllabusFormatSelect: (page: Page): Locator =>
    page.getByLabel(/format|syllabus\s*format/i),
  shuffleQuestionsToggle: (page: Page): Locator =>
    page.getByLabel(/shuffle\s*questions/i),
  shuffleOptionsToggle: (page: Page): Locator =>
    page.getByLabel(/shuffle\s*options/i),
  parseSyllabusButton: (page: Page): Locator =>
    page.getByRole('button', { name: /parse|validate|preview/i }),
  generateSyllabusExamButton: (page: Page): Locator =>
    page.getByRole('button', { name: /generate\s*(&|and)?\s*start\s*exam|generate\s*exam/i }),
  viewSampleTemplateButton: (page: Page): Locator =>
    page.getByRole('button', { name: /view\s*sample(\s*template)?/i }),
  useSampleTemplateButton: (page: Page): Locator =>
    page.getByRole('button', { name: /use\s*sample(\s*template)?|use\s*in\s*editor/i }),
  downloadSampleTemplateButton: (page: Page): Locator =>
    page.getByRole('button', { name: /download\s*sample/i }).or(
      page.getByRole('link', { name: /download\s*sample/i })
    ),

  // Attempt History (/history)
  historyModeFilter: (page: Page): Locator =>
    page.getByLabel(/mode|attempt\s*type/i),
  historySkillFilter: (page: Page): Locator =>
    page.getByLabel(/skill/i),
  historyCefrFilter: (page: Page): Locator =>
    page.getByRole('combobox', { name: /cefr|level/i }),
} as const;
