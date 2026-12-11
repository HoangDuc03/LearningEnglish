import type { CefrLevel } from './common';
import type { Skill } from './practice';

export interface HistoryFilters {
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
  items?: (Record<string, unknown> | null)[] | null;
  overallFeedback?: string | null;
  createdAtUtc?: string;
}
