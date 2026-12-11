import type {
  AiConfigListResponse,
  TestAiConfigRequest,
  TestAiConfigResponse,
  UpsertAiConfigRequest,
  UpsertAiConfigResponse,
} from '../types/aiConfig';
import { apiFetch } from './client';

export const aiConfigApi = {
  list(): Promise<AiConfigListResponse> {
    return apiFetch<AiConfigListResponse>('/api/ai-config');
  },

  upsert(payload: UpsertAiConfigRequest): Promise<UpsertAiConfigResponse> {
    return apiFetch<UpsertAiConfigResponse>('/api/ai-config', {
      method: 'PUT',
      body: payload,
    });
  },

  test(payload: TestAiConfigRequest = {}): Promise<TestAiConfigResponse> {
    return apiFetch<TestAiConfigResponse>('/api/ai-config/test', {
      method: 'POST',
      body: payload,
    });
  },
};
