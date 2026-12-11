import type { CefrLevel } from './common';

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
}

export interface TopicListResponse {
  topics: TopicDto[];
}

export interface TopicFilters {
  cefr?: CefrLevel;
  startupLevel?: number;
  search?: string;
}
