import type { CefrLevel } from './common';
import type { QuestionFeedbackDto, QuestionItemDto, Skill } from './practice';

export type ExamMode = 'Practice' | 'FourSkillExam' | 'SyllabusExam';

export type ExamStatus = 'Draft' | 'InProgress' | 'Submitted' | 'TimedOut';

export type SubmissionReason = 'Manual' | 'Timeout';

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
  questionCountBySkill?: Partial<Record<Skill, number>>;
  syllabusTemplateId?: string | null;
}

export interface ExamAnswerInput {
  examQuestionId: string;
  answerText?: string | null;
  audioAssetId?: string | null;
  transcript?: string | null;
}

export interface ExamDetailResponse {
  examId: string;
  title?: string;
  mode?: ExamMode;
  cefrLevel?: CefrLevel;
  status?: ExamStatus;
  suggestedDurationMinutes: number;
  configuredDurationMinutes: number;
  startedAtUtc?: string | null;
  expiresAtUtc?: string | null;
  draftAnswers?: ExamAnswerInput[] | null;
  questions: QuestionItemDto[];
}

export interface ExamStartResponse {
  examId: string;
  startedAtUtc: string;
  expiresAtUtc: string;
  status: ExamStatus;
}

export interface ExamDraftRequest {
  answers: ExamAnswerInput[];
}

export interface ExamDraftResponse {
  savedAtUtc: string;
}

export interface ExamSpeakingUploadResponse {
  audioAssetId: string;
  transcript: string;
}

export interface ExamSubmitRequest {
  submissionReason: SubmissionReason;
  answers: ExamAnswerInput[];
}

export interface ExamSubmitResponse {
  examId?: string;
  status: ExamStatus;
  totalScore: number;
  maxScore: number;
  skillBreakdown: Record<string, number>;
  perQuestionFeedback: QuestionFeedbackDto[];
  overallFeedback: string;
}

export interface PersistedExamSession {
  examId: string;
  userId: string;
  exam: ExamDetailResponse;
  status: ExamStatus;
  startedAtUtc?: string | null;
  expiresAtUtc?: string | null;
  answers: Record<string, ExamAnswerInput>;
  lastSavedAtUtc?: string | null;
  result?: ExamSubmitResponse | null;
  playCounts?: Record<string, number>;
}
