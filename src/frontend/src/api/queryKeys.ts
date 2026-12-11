import type { TopicFilters } from '../types/curriculum';
import type { HistoryFilters } from '../types/history';

export const queryKeys = {
  auth: {
    all: ['auth'] as const,
    me: () => ['auth', 'me'] as const,
  },
  aiConfig: {
    all: ['aiConfig'] as const,
    list: (userId = 'anon') => ['aiConfig', userId, 'list'] as const,
  },
  curriculum: {
    all: ['curriculum'] as const,
    topics: (filters: TopicFilters) => ['curriculum', 'topics', filters] as const,
  },
  practice: {
    all: ['practice'] as const,
  },
  exams: {
    all: ['exams'] as const,
    suggestedDuration: (
      userId: string,
      cefrLevel: string,
      skills: readonly string[],
      counts: Record<string, number | undefined>
    ) => ['exams', userId, 'suggested-duration', cefrLevel, skills, counts] as const,
    detail: (examId: string, userId = 'anon') => ['exams', userId, 'detail', examId] as const,
  },
  syllabus: {
    all: ['syllabus'] as const,
    templates: (userId = 'anon') => ['syllabus', userId, 'templates'] as const,
  },
  history: {
    all: ['history'] as const,
    list: (filters: HistoryFilters, userId = 'anon') =>
      ['history', userId, 'list', filters] as const,
    detail: (attemptId: string, userId = 'anon') =>
      ['history', userId, 'detail', attemptId] as const,
  },
  vocabulary: {
    all: ['vocabulary'] as const,
    decks: (userId = 'anon') => ['vocabulary', userId, 'decks'] as const,
    deck: (deckId: string, userId = 'anon') => ['vocabulary', userId, 'deck', deckId] as const,
  },
} as const;
