import type { CefrLevel } from './common';

export type Skill = 'Listening' | 'Speaking' | 'Reading' | 'Writing';

export const PRACTICE_SKILLS: readonly Skill[] = [
  'Listening',
  'Speaking',
  'Reading',
  'Writing',
] as const;

export type ReadingSubMode = 'Comprehension' | 'Vocabulary' | 'SentenceStructure';

export const READING_SUB_MODES: readonly { value: ReadingSubMode; label: string }[] = [
  { value: 'Comprehension', label: 'Comprehension' },
  { value: 'Vocabulary', label: 'Vocabulary' },
  { value: 'SentenceStructure', label: 'Sentence Structure' },
] as const;

export type WritingTaskType =
  | 'GuidedEmail'
  | 'Story'
  | 'Email'
  | 'Article'
  | 'Essay'
  | 'Report'
  | 'Proposal';

export const WRITING_TASK_TYPES: readonly { value: WritingTaskType; label: string }[] = [
  { value: 'GuidedEmail', label: 'Guided Email (KET)' },
  { value: 'Story', label: 'Short Story (KET)' },
  { value: 'Email', label: 'Email / Letter' },
  { value: 'Article', label: 'Article' },
  { value: 'Essay', label: 'Essay' },
  { value: 'Report', label: 'Report' },
  { value: 'Proposal', label: 'Proposal' },
] as const;

export interface QuestionItemDto {
  id: string;
  skill: Skill;
  questionType: string;
  prompt: string;
  passage?: string | null;
  audioUrl?: string | null;
  maxPlays?: number | null;
  dialogueTurns?: number | null;
  options?: string[] | null;
}

export interface QuestionFeedbackDto {
  questionId: string;
  userAnswer?: string | null;
  correctAnswer?: string | null;
  isCorrect: boolean;
  feedback: string;
}

export interface PracticeAnswerInput {
  questionId: string;
  answerText: string;
}

export interface PracticeSubmitRequest {
  answers: PracticeAnswerInput[];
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
  questions: QuestionItemDto[];
}

export interface ListeningSubmitResponse {
  score: number;
  maxScore: number;
  transcript: string;
  perQuestionFeedback: QuestionFeedbackDto[];
  overallFeedback: string;
}

export interface SpeakingEvaluateParams {
  audio: Blob;
  filename?: string;
  cefrLevel: CefrLevel;
  topicId?: string;
  promptText: string;
}

export interface SpeakingEvaluateResponse {
  sessionId: string;
  audioAssetId: string;
  transcript: string;
  scores: Record<string, number>;
  estimatedCefr?: CefrLevel | null;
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
  turnIndex: number;
  tip: string;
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

export interface DialogueTurnHistoryItem {
  turnIndex: number;
  examinerQuestion: string;
  examinerAudioUrl?: string | null;
  userTranscript: string;
}

export interface PersistedDialogueState {
  dialogueId: string;
  userId?: string | null;
  cefrLevel: CefrLevel;
  topicId?: string | null;
  maxTurns: number;
  currentTurn: number;
  examinerQuestion: string;
  examinerAudioUrl?: string | null;
  turns: DialogueTurnHistoryItem[];
}

export interface ReadingGenerateRequest {
  cefrLevel: CefrLevel;
  topicIds: string[];
  subMode: ReadingSubMode;
  questionCount: number;
}

export interface ReadingGenerateResponse {
  sessionId: string;
  title?: string | null;
  subMode?: ReadingSubMode | null;
  passage: string;
  questions: QuestionItemDto[];
}

export interface ReadingSubmitResponse {
  score: number;
  maxScore: number;
  perQuestionFeedback: QuestionFeedbackDto[];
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
  checklistHints?: string[] | null;
}

export interface WritingSubmitRequest {
  essayText: string;
}

export interface WritingCorrectionDto {
  original?: string;
  suggestion?: string;
  reason?: string;
}

export interface WritingSubmitResponse {
  wordCount: number;
  scores: Record<string, number>;
  overallFeedback: string;
  corrections: WritingCorrectionDto[];
  improvementTips: string[];
}
