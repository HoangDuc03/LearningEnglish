import { APIRequestContext, APIResponse } from '@playwright/test';
import { env } from './env';

// Synced with docs/SYSTEM_DESIGN.md & docs/openapi.yaml (E2E-M1b)

export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1';
export type Skill = 'Listening' | 'Speaking' | 'Reading' | 'Writing';
export type ReadingSubMode = 'Comprehension' | 'Vocabulary' | 'SentenceStructure';
export type ProviderMode = 'OpenAiCompatible' | 'CustomEndpoint' | 'Mock';
export type ExamMode = 'Practice' | 'FourSkillExam' | 'SyllabusExam';
export type ExamStatus = 'Draft' | 'InProgress' | 'Submitted' | 'TimedOut';
export type SubmissionReason = 'Manual' | 'Timeout';
export type SyllabusFormat = 'Json' | 'Markdown' | 'Csv';

export interface ProblemDetails {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  traceId?: string;
  errors?: Record<string, string[]>;
  [key: string]: unknown;
}

export interface ApiResponse<T> {
  status: number;
  ok: boolean;
  data: T | null;
  problem: ProblemDetails | null;
  rawText: string;
  headers: Record<string, string>;
}

export interface BinaryApiResponse {
  status: number;
  ok: boolean;
  buffer: Buffer;
  contentType: string;
  headers: Record<string, string>;
}

export interface MultipartFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export interface UserDto {
  id: string;
  email?: string | null;
  displayName: string;
  isGuest: boolean;
  targetCefr: CefrLevel;
}

export interface AuthResponse {
  token: string;
  user: UserDto;
}

export interface RegisterRequest {
  email: string;
  password: string;
  displayName: string;
  targetCefr: CefrLevel;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface GuestRequest {
  displayName?: string;
  targetCefr?: CefrLevel;
}

export interface UpgradeGuestRequest {
  email: string;
  password: string;
  displayName: string;
}

export interface AiConfigDto {
  id: string;
  name: string;
  providerMode: ProviderMode;
  baseUrl: string;
  chatBaseUrl?: string | null;
  sttBaseUrl?: string | null;
  ttsBaseUrl?: string | null;
  maskedApiKey?: string | null;
  maskedChatApiKey?: string | null;
  maskedSttApiKey?: string | null;
  maskedTtsApiKey?: string | null;
  chatModel: string;
  sttModel: string;
  ttsModel: string;
  chatPath?: string | null;
  sttPath?: string | null;
  ttsPath?: string | null;
  ttsEngine?: 'EdgeTts' | 'Provider';
  ttsVoice?: string;
  timeoutSeconds: number;
  isActive: boolean;
}

export interface AiConfigListResponse {
  configs: AiConfigDto[];
}

export interface AiConfigUpdateRequest {
  id?: string | null;
  name: string;
  providerMode: ProviderMode;
  baseUrl: string;
  chatBaseUrl?: string | null;
  sttBaseUrl?: string | null;
  ttsBaseUrl?: string | null;
  apiKey?: string | null;
  chatApiKey?: string | null;
  sttApiKey?: string | null;
  ttsApiKey?: string | null;
  chatModel: string;
  sttModel: string;
  ttsModel: string;
  chatPath?: string | null;
  sttPath?: string | null;
  ttsPath?: string | null;
  ttsEngine?: 'EdgeTts' | 'Provider';
  ttsVoice?: string;
  timeoutSeconds: number;
  isActive: boolean;
}

export type UpsertAiConfigRequest = AiConfigUpdateRequest;

export interface AiConfigUpdateResponse {
  config: AiConfigDto;
}

export interface AiConfigTestRequest {
  baseUrl?: string;
  chatBaseUrl?: string | null;
  sttBaseUrl?: string | null;
  ttsBaseUrl?: string | null;
  apiKey?: string;
  chatApiKey?: string;
  sttApiKey?: string;
  ttsApiKey?: string;
  providerMode?: ProviderMode;
  chatModel?: string;
  sttModel?: string;
  ttsModel?: string;
}

export interface AiConfigTestResponse {
  success: boolean;
  chatOk: boolean;
  sttOk: boolean;
  ttsOk: boolean;
  latencyMs: number;
  message: string;
}

export interface TopicDto {
  id: string;
  cefrLevel: CefrLevel;
  startupLevel: number;
  unitNumber: number;
  slug: string;
  title: string;
  description: string;
  grammarFocus: string[];
  vocabularyFocus: string[];
  gseRange: string;
  [key: string]: unknown;
}

export interface TopicsResponse {
  topics: TopicDto[];
}

export interface QuestionDto {
  id: string;
  skill: Skill | string;
  questionType: string;
  prompt: string;
  passage?: string | null;
  audioUrl?: string | null;
  maxPlays?: number | null;
  dialogueTurns?: number | null;
  options?: string[];
  [key: string]: unknown;
}

export interface PracticeAnswerInput {
  questionId: string;
  answerText: string;
}

export interface PracticeSubmitRequest {
  answers: PracticeAnswerInput[];
}

export interface ExamAnswerInput {
  examQuestionId: string;
  answerText?: string | null;
  audioAssetId?: string | null;
}

export interface ExamDraftRequest {
  answers: ExamAnswerInput[];
}

export interface QuestionFeedback {
  questionId: string;
  userAnswer?: string | null;
  correctAnswer?: string | null;
  isCorrect: boolean;
  feedback: string;
  [key: string]: unknown;
}

export interface ListeningGenerateRequest {
  cefrLevel: CefrLevel;
  topicIds: string[];
  questionCount: number;
  generateAudio: boolean;
}

export interface ListeningGenerateResponse {
  sessionId: string;
  title: string;
  audioAssetId?: string | null;
  audioUrl?: string | null;
  maxPlays?: number | null;
  questions: QuestionDto[];
}

export interface ListeningSubmitResponse {
  score: number;
  maxScore: number;
  transcript: string;
  perQuestionFeedback: QuestionFeedback[];
  overallFeedback: string;
}

export interface SpeakingEvaluateFields {
  cefrLevel: CefrLevel;
  topicId?: string | null;
  promptText: string;
}

export interface SpeakingEvaluateResponse {
  sessionId: string;
  audioAssetId: string;
  transcript: string;
  scores: Record<string, number>;
  feedback: string;
  improvementNotes: string[];
}

export interface DialogueStartRequest {
  cefrLevel: CefrLevel;
  topicId?: string | null;
  maxTurns?: number | null;
}

export interface DialogueStartResponse {
  dialogueId: string;
  maxTurns: number;
  currentTurn: number;
  examinerQuestion: string;
  examinerAudioUrl?: string | null;
}

export interface DialoguePerTurnTip {
  turnIndex?: number;
  tip?: string;
}

export interface DialogueFinalEvaluation {
  scores: Record<string, number>;
  estimatedCefr: CefrLevel;
  overallFeedback: string;
  perTurnTips: DialoguePerTurnTip[];
  improvementChecklist: string[];
}

export interface DialogueTurnResponse {
  turnIndex: number;
  userTranscript: string;
  isComplete: boolean;
  nextQuestion?: string | null;
  nextAudioUrl?: string | null;
  finalEvaluation?: DialogueFinalEvaluation | null;
}

export interface DialogueFinishResponse {
  dialogueId: string;
  finalEvaluation: DialogueFinalEvaluation;
}

export interface ReadingGenerateRequest {
  cefrLevel: CefrLevel;
  topicIds: string[];
  subMode: ReadingSubMode;
  questionCount: number;
}

export interface ReadingGenerateResponse {
  sessionId: string;
  title?: string;
  subMode?: ReadingSubMode;
  passage: string;
  questions: QuestionDto[];
}

export interface ReadingSubmitResponse {
  score: number;
  maxScore: number;
  perQuestionFeedback: QuestionFeedback[];
  overallFeedback: string;
}

export interface WritingPromptRequest {
  cefrLevel: CefrLevel;
  topicIds: string[];
  taskType?: string | null;
}

export interface WritingPromptResponse {
  sessionId: string;
  promptText: string;
  taskType: string;
  minWords: number;
  maxWords: number;
  checklistHints?: string[];
}

export interface WritingCorrection {
  original?: string;
  suggestion?: string;
  reason?: string;
}

export interface WritingSubmitResponse {
  wordCount: number;
  scores: Record<string, number>;
  overallFeedback: string;
  corrections: WritingCorrection[];
  improvementTips: string[];
}

export interface SuggestedDurationRequest {
  cefrLevel: CefrLevel;
  skills: Skill[];
  questionCountBySkill: Partial<Record<Skill, number>>;
}

export interface SuggestedDurationResponse {
  suggestedMinutes: number;
  breakdown: Record<string, number>;
}

export interface CreateExamRequest {
  title: string;
  mode: ExamMode;
  cefrLevel: CefrLevel;
  topicIds: string[];
  skills: Skill[];
  configuredDurationMinutes: number;
  syllabusTemplateId?: string | null;
}

export interface ExamDetailResponse {
  examId: string;
  title?: string;
  mode?: ExamMode;
  cefrLevel?: CefrLevel;
  status?: ExamStatus;
  suggestedDurationMinutes: number;
  configuredDurationMinutes: number;
  questions: QuestionDto[];
}

export type CreateExamResponse = ExamDetailResponse;

export interface StartExamResponse {
  examId: string;
  startedAtUtc: string;
  expiresAtUtc: string;
  status: ExamStatus;
}

export interface SaveExamDraftResponse {
  savedAtUtc: string;
}

export interface ExamSpeakingUploadResponse {
  audioAssetId: string;
  transcript: string;
}

export interface SubmitExamRequest {
  submissionReason: SubmissionReason;
  answers: ExamAnswerInput[];
}

export interface SubmitExamResponse {
  examId?: string;
  status: ExamStatus;
  totalScore: number;
  maxScore: number;
  skillBreakdown: Record<string, number>;
  perQuestionFeedback: QuestionFeedback[];
  overallFeedback: string;
}

export interface SyllabusTemplateDto {
  id: string;
  title: string;
  description?: string | null;
  sourceFormat: SyllabusFormat;
  cefrMin: CefrLevel;
  cefrMax: CefrLevel;
  isSampleTemplate: boolean;
  suggestedDurationMinutes: number;
  rawSampleContent?: string | null;
}

export interface SyllabusTemplatesResponse {
  sampleTemplates: SyllabusTemplateDto[];
  userTemplates: SyllabusTemplateDto[];
}

export interface ParseSyllabusRequest {
  format: SyllabusFormat;
  content: string;
}

export interface ParseSyllabusErrorItem {
  line?: number | null;
  field?: string;
  code?: string;
  message?: string;
}

export interface ParseSyllabusResponse {
  valid: boolean;
  blueprint?: Record<string, unknown> | null;
  errors: ParseSyllabusErrorItem[];
}

export interface GenerateFromSyllabusRequest {
  templateId?: string | null;
  format?: SyllabusFormat;
  content?: string | null;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  configuredDurationMinutes?: number | null;
}

export type GenerateExamFromSyllabusRequest = GenerateFromSyllabusRequest;

export interface HistoryQuery {
  mode?: string;
  skill?: Skill;
  cefr?: CefrLevel;
  page?: number;
  pageSize?: number;
}

export interface HistoryItemSummary {
  attemptId: string;
  kind: string;
  title: string;
  cefrLevel: CefrLevel;
  status: string;
  score?: number | null;
  maxScore?: number | null;
  createdAtUtc: string;
}

export interface HistoryListResponse {
  items: HistoryItemSummary[];
  totalCount: number;
  page: number;
  pageSize: number;
}

export interface HistoryDetailResponse {
  attemptId: string;
  kind: string;
  title: string;
  cefrLevel: CefrLevel;
  status: string;
  score?: number | null;
  maxScore?: number | null;
  breakdown?: Record<string, number>;
  items?: Array<Record<string, unknown>>;
  overallFeedback?: string | null;
  createdAtUtc?: string;
}

export interface ApiClientOptions {
  baseUrl?: string;
  healthBaseUrl?: string;
  token?: string | null;
}

export class ApiClient {
  private readonly request: APIRequestContext;
  private readonly baseUrl: string;
  private readonly healthBaseUrl: string;
  private token: string | null;

  constructor(request: APIRequestContext, options: ApiClientOptions = {}) {
    this.request = request;
    this.baseUrl = (options.baseUrl ?? env.apiOrigin).replace(/\/+$/, '');
    this.healthBaseUrl = (options.healthBaseUrl ?? env.healthBaseUrl).replace(/\/+$/, '');
    this.token = options.token ?? null;
  }

  setToken(token: string | null): void {
    this.token = token;
  }

  getToken(): string | null {
    return this.token;
  }

  withToken(token: string | null): ApiClient {
    return new ApiClient(this.request, {
      baseUrl: this.baseUrl,
      healthBaseUrl: this.healthBaseUrl,
      token,
    });
  }

  private buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = { ...(extra ?? {}) };
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }
    return headers;
  }

  private buildUrl(pathOrEndpoint: string, useHealthBase = false): string {
    const root = useHealthBase ? this.healthBaseUrl : this.baseUrl;
    const normalizedPath = pathOrEndpoint.startsWith('/') ? pathOrEndpoint : `/${pathOrEndpoint}`;
    return `${root}${normalizedPath}`;
  }

  private async parseResponse<T>(res: APIResponse): Promise<ApiResponse<T>> {
    const rawText = await res.text();
    const headers = res.headers();
    let parsed: unknown = null;

    if (rawText.trim().length > 0) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }

    const isObject = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
    const problem: ProblemDetails | null =
      !res.ok() && isObject ? (parsed as ProblemDetails) : null;

    return {
      status: res.status(),
      ok: res.ok(),
      data: res.ok() ? (parsed as T | null) : null,
      problem,
      rawText,
      headers,
    };
  }

  private async requestJson<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    endpoint: string,
    body?: unknown,
    options?: { useHealthBase?: boolean; headers?: Record<string, string> }
  ): Promise<ApiResponse<T>> {
    const url = this.buildUrl(endpoint, options?.useHealthBase ?? false);
    const headers = this.buildAuthHeaders(options?.headers);
    const res = await this.request.fetch(url, {
      method,
      headers,
      ...(body !== undefined ? { data: body } : {}),
    });
    return this.parseResponse<T>(res);
  }

  private async requestMultipart<T>(
    endpoint: string,
    multipart: Record<string, string | number | boolean | MultipartFile>
  ): Promise<ApiResponse<T>> {
    const url = this.buildUrl(endpoint);
    const headers = this.buildAuthHeaders();
    const res = await this.request.post(url, {
      headers,
      multipart,
    });
    return this.parseResponse<T>(res);
  }

  // Health (2 endpoints)
  getHealthLive(): Promise<ApiResponse<{ status: string }>> {
    return this.requestJson('GET', '/health/live', undefined, { useHealthBase: true });
  }

  getHealthReady(): Promise<ApiResponse<{ status: string; database: string }>> {
    return this.requestJson('GET', '/health/ready', undefined, { useHealthBase: true });
  }

  // Auth (5 endpoints)
  register(payload: RegisterRequest): Promise<ApiResponse<AuthResponse>> {
    return this.requestJson('POST', '/api/auth/register', payload);
  }

  login(payload: LoginRequest): Promise<ApiResponse<AuthResponse>> {
    return this.requestJson('POST', '/api/auth/login', payload);
  }

  createGuest(payload: GuestRequest = {}): Promise<ApiResponse<AuthResponse>> {
    return this.requestJson('POST', '/api/auth/guest', payload);
  }

  upgradeGuest(payload: UpgradeGuestRequest): Promise<ApiResponse<AuthResponse>> {
    return this.requestJson('POST', '/api/auth/upgrade-guest', payload);
  }

  getMe(): Promise<ApiResponse<UserDto>> {
    return this.requestJson('GET', '/api/auth/me');
  }

  // AI Provider Config (3 endpoints)
  getAiConfig(): Promise<ApiResponse<AiConfigListResponse>> {
    return this.requestJson('GET', '/api/ai-config');
  }

  putAiConfig(payload: AiConfigUpdateRequest): Promise<ApiResponse<AiConfigUpdateResponse>> {
    return this.requestJson('PUT', '/api/ai-config', payload);
  }

  testAiConfig(payload: AiConfigTestRequest = {}): Promise<ApiResponse<AiConfigTestResponse>> {
    return this.requestJson('POST', '/api/ai-config/test', payload);
  }

  // Curriculum & Media (2 endpoints)
  getCurriculumTopics(query?: {
    cefr?: CefrLevel;
    startupLevel?: number;
    search?: string;
  }): Promise<ApiResponse<TopicsResponse>> {
    const params = new URLSearchParams();
    if (query?.cefr) {
      params.set('cefr', query.cefr);
    }
    if (query?.startupLevel !== undefined) {
      params.set('startupLevel', String(query.startupLevel));
    }
    if (query?.search !== undefined) {
      params.set('search', query.search);
    }
    const qs = params.toString();
    return this.requestJson('GET', `/api/curriculum/topics${qs ? `?${qs}` : ''}`);
  }

  async getMediaAudio(assetId: string, rangeHeader?: string): Promise<BinaryApiResponse> {
    const url = this.buildUrl(`/api/media/audio/${encodeURIComponent(assetId)}`);
    const headers = this.buildAuthHeaders(rangeHeader ? { Range: rangeHeader } : undefined);
    const res = await this.request.get(url, { headers });
    const resHeaders = res.headers();
    return {
      status: res.status(),
      ok: res.ok(),
      buffer: await res.body(),
      contentType: resHeaders['content-type'] ?? '',
      headers: resHeaders,
    };
  }

  // Listening Practice (2 endpoints)
  generateListening(
    payload: ListeningGenerateRequest
  ): Promise<ApiResponse<ListeningGenerateResponse>> {
    return this.requestJson('POST', '/api/practice/listening/generate', payload);
  }

  submitListening(
    sessionId: string,
    payload: PracticeSubmitRequest
  ): Promise<ApiResponse<ListeningSubmitResponse>> {
    return this.requestJson(
      'POST',
      `/api/practice/listening/${encodeURIComponent(sessionId)}/submit`,
      payload
    );
  }

  // Speaking Practice & Conversational Dialogue (4 endpoints)
  evaluateSpeaking(
    fields: SpeakingEvaluateFields,
    audioFile: MultipartFile
  ): Promise<ApiResponse<SpeakingEvaluateResponse>> {
    const multipart: Record<string, string | number | boolean | MultipartFile> = {
      audio: audioFile,
      cefrLevel: fields.cefrLevel,
      promptText: fields.promptText,
    };
    if (fields.topicId !== undefined && fields.topicId !== null) {
      multipart.topicId = fields.topicId;
    }
    return this.requestMultipart('/api/practice/speaking/evaluate', multipart);
  }

  startDialogue(payload: DialogueStartRequest): Promise<ApiResponse<DialogueStartResponse>> {
    return this.requestJson('POST', '/api/practice/speaking/dialogue/start', payload);
  }

  submitDialogueTurn(
    dialogueId: string,
    audioFile: MultipartFile
  ): Promise<ApiResponse<DialogueTurnResponse>> {
    return this.requestMultipart(
      `/api/practice/speaking/dialogue/${encodeURIComponent(dialogueId)}/turn`,
      { audio: audioFile }
    );
  }

  finishDialogue(dialogueId: string): Promise<ApiResponse<DialogueFinishResponse>> {
    return this.requestJson(
      'POST',
      `/api/practice/speaking/dialogue/${encodeURIComponent(dialogueId)}/finish`
    );
  }

  // Reading Practice (2 endpoints)
  generateReading(payload: ReadingGenerateRequest): Promise<ApiResponse<ReadingGenerateResponse>> {
    return this.requestJson('POST', '/api/practice/reading/generate', payload);
  }

  submitReading(
    sessionId: string,
    payload: PracticeSubmitRequest
  ): Promise<ApiResponse<ReadingSubmitResponse>> {
    return this.requestJson(
      'POST',
      `/api/practice/reading/${encodeURIComponent(sessionId)}/submit`,
      payload
    );
  }

  // Writing Practice (2 endpoints)
  createWritingPrompt(
    payload: WritingPromptRequest
  ): Promise<ApiResponse<WritingPromptResponse>> {
    return this.requestJson('POST', '/api/practice/writing/prompt', payload);
  }

  submitWriting(
    sessionId: string,
    payload: { essayText: string }
  ): Promise<ApiResponse<WritingSubmitResponse>> {
    return this.requestJson(
      'POST',
      `/api/practice/writing/${encodeURIComponent(sessionId)}/submit`,
      payload
    );
  }

  // Exams (6 endpoints)
  getSuggestedDuration(
    payload: SuggestedDurationRequest
  ): Promise<ApiResponse<SuggestedDurationResponse>> {
    return this.requestJson('POST', '/api/exams/suggested-duration', payload);
  }

  createExam(payload: CreateExamRequest): Promise<ApiResponse<ExamDetailResponse>> {
    return this.requestJson('POST', '/api/exams', payload);
  }

  startExam(examId: string): Promise<ApiResponse<StartExamResponse>> {
    return this.requestJson('POST', `/api/exams/${encodeURIComponent(examId)}/start`);
  }

  saveExamDraft(
    examId: string,
    payload: ExamDraftRequest
  ): Promise<ApiResponse<SaveExamDraftResponse>> {
    return this.requestJson(
      'PATCH',
      `/api/exams/${encodeURIComponent(examId)}/draft`,
      payload
    );
  }

  uploadExamSpeaking(
    examId: string,
    examQuestionId: string,
    audioFile: MultipartFile
  ): Promise<ApiResponse<ExamSpeakingUploadResponse>> {
    return this.requestMultipart(
      `/api/exams/${encodeURIComponent(examId)}/speaking-upload`,
      {
        examQuestionId,
        audio: audioFile,
      }
    );
  }

  submitExam(
    examId: string,
    payload: SubmitExamRequest
  ): Promise<ApiResponse<SubmitExamResponse>> {
    return this.requestJson(
      'POST',
      `/api/exams/${encodeURIComponent(examId)}/submit`,
      payload
    );
  }

  // Syllabi (3 endpoints)
  getSyllabusTemplates(): Promise<ApiResponse<SyllabusTemplatesResponse>> {
    return this.requestJson('GET', '/api/syllabus-templates');
  }

  parseSyllabus(payload: ParseSyllabusRequest): Promise<ApiResponse<ParseSyllabusResponse>> {
    return this.requestJson('POST', '/api/syllabus-templates/parse', payload);
  }

  generateExamFromSyllabus(
    payload: GenerateFromSyllabusRequest
  ): Promise<ApiResponse<ExamDetailResponse>> {
    return this.requestJson('POST', '/api/syllabus-templates/generate-exam', payload);
  }

  // History (2 endpoints)
  getHistory(query?: HistoryQuery): Promise<ApiResponse<HistoryListResponse>> {
    const params = new URLSearchParams();
    if (query?.mode !== undefined) {
      params.set('mode', query.mode);
    }
    if (query?.skill !== undefined) {
      params.set('skill', query.skill);
    }
    if (query?.cefr !== undefined) {
      params.set('cefr', query.cefr);
    }
    if (query?.page !== undefined) {
      params.set('page', String(query.page));
    }
    if (query?.pageSize !== undefined) {
      params.set('pageSize', String(query.pageSize));
    }
    const qs = params.toString();
    return this.requestJson('GET', `/api/history${qs ? `?${qs}` : ''}`);
  }

  getHistoryDetail(attemptId: string): Promise<ApiResponse<HistoryDetailResponse>> {
    return this.requestJson('GET', `/api/history/${encodeURIComponent(attemptId)}`);
  }
}
