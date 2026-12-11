import type { TopicFilters, TopicListResponse } from '../types/curriculum';
import { apiFetch } from './client';

export const curriculumApi = {
  getTopics(filters: TopicFilters = {}): Promise<TopicListResponse> {
    const params = new URLSearchParams();
    if (filters.cefr) {
      params.set('cefr', filters.cefr);
    }
    if (filters.startupLevel !== undefined) {
      params.set('startupLevel', String(filters.startupLevel));
    }
    if (filters.search && filters.search.trim().length > 0) {
      params.set('search', filters.search.trim());
    }
    const qs = params.toString();
    return apiFetch<TopicListResponse>(`/api/curriculum/topics${qs ? `?${qs}` : ''}`);
  },
};
