import type { HistoryDetailResponse, HistoryFilters, HistoryListResponse } from '../types/history';
import { apiFetch } from './client';

export const historyApi = {
  listHistory(filters: HistoryFilters = {}): Promise<HistoryListResponse> {
    const params = new URLSearchParams();
    if (filters.mode && filters.mode.trim().length > 0) {
      params.set('mode', filters.mode.trim());
    }
    if (filters.skill) {
      params.set('skill', filters.skill);
    }
    if (filters.cefr) {
      params.set('cefr', filters.cefr);
    }
    if (filters.page !== undefined) {
      params.set('page', String(filters.page));
    }
    if (filters.pageSize !== undefined) {
      params.set('pageSize', String(filters.pageSize));
    }
    const qs = params.toString();
    return apiFetch<HistoryListResponse>(`/api/history${qs ? `?${qs}` : ''}`);
  },

  getHistoryDetail(attemptId: string): Promise<HistoryDetailResponse> {
    return apiFetch<HistoryDetailResponse>(`/api/history/${encodeURIComponent(attemptId)}`);
  },
};
