import type { CefrLevel } from './common';

export type VocabularyAnswerMode = 'Mcq' | 'Typing' | 'Both';
export type VocabularyExerciseType = 'EnglishMeaning' | 'ContextFill' | 'Both';

export interface VocabularyCardDto {
  id: string;
  deckId: string;
  word: string;
  partOfSpeech: string;
  ipa: string;
  englishMeaning: string;
  vietnameseMeaning: string;
  exampleSentence: string;
  isMastered: boolean;
  reviewCount: number;
  correctCount: number;
  lastReviewedAtUtc: string | null;
  createdAtUtc: string;
}

export interface VocabularyDeckSummaryDto {
  id: string;
  curriculumTopicId: string | null;
  title: string;
  description: string;
  cefrLevel: CefrLevel;
  startupLevel: number | null;
  unitNumber: number | null;
  isCustom: boolean;
  totalCards: number;
  masteredCards: number;
  masteryPercent: number;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface VocabularyDeckDetailDto extends VocabularyDeckSummaryDto {
  cards: VocabularyCardDto[];
}

export interface VocabularyDeckListResponse {
  decks: VocabularyDeckSummaryDto[];
}

export interface ImportCurriculumTopicRequest {
  curriculumTopicId: string;
  wordCount?: number;
}

export interface CreateCustomDeckRequest {
  title: string;
  description?: string;
  cefrLevel: CefrLevel;
  generateWithAi: boolean;
  seedWords?: string;
  wordCount?: number;
}

export interface GenerateMoreCardsRequest {
  wordCount?: number;
  seedWords?: string;
}

export interface UpsertVocabularyCardRequest {
  word: string;
  partOfSpeech?: string;
  ipa?: string;
  englishMeaning?: string;
  vietnameseMeaning?: string;
  exampleSentence?: string;
  autoEnrich?: boolean;
}

export interface GenerateVocabularyReviewRequest {
  deckIds: string[];
  answerMode: VocabularyAnswerMode;
  exerciseType: VocabularyExerciseType;
  questionCount: number;
  cefrLevel?: CefrLevel;
}

export interface VocabularyReviewQuestionDto {
  questionId: string;
  cardId: string;
  deckTitle: string;
  word: string;
  exerciseType: VocabularyExerciseType;
  answerMode: VocabularyAnswerMode;
  prompt: string;
  contextSentence: string | null;
  options: string[];
  correctAnswer: string;
  explanation: string;
}

export interface GenerateVocabularyReviewResponse {
  cefrLevel: CefrLevel;
  answerMode: VocabularyAnswerMode;
  exerciseType: VocabularyExerciseType;
  questions: VocabularyReviewQuestionDto[];
}

export interface SubmitVocabularyReviewRequest {
  answers: Array<{
    questionId: string;
    cardId: string;
    correctAnswer: string;
    userAnswer: string;
    explanation?: string;
  }>;
}

export interface VocabularyReviewQuestionFeedbackDto {
  questionId: string;
  cardId: string;
  userAnswer: string;
  correctAnswer: string;
  isCorrect: boolean;
  explanation: string;
}

export interface SubmitVocabularyReviewResponse {
  correctCount: number;
  totalQuestions: number;
  scorePercent: number;
  results: VocabularyReviewQuestionFeedbackDto[];
}
