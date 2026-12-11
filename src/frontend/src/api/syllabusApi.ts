import type {
  GenerateFromSyllabusRequest,
  ParseSyllabusRequest,
  ParseSyllabusResponse,
  SyllabusTemplateListResponse,
} from '../types/syllabus';
import type { ExamDetailResponse } from '../types/exam';
import { apiFetch } from './client';

export const syllabusApi = {
  listTemplates(): Promise<SyllabusTemplateListResponse> {
    return apiFetch<SyllabusTemplateListResponse>('/api/syllabus-templates');
  },

  parseSyllabus(payload: ParseSyllabusRequest): Promise<ParseSyllabusResponse> {
    return apiFetch<ParseSyllabusResponse>('/api/syllabus-templates/parse', {
      method: 'POST',
      body: payload,
    });
  },

  generateExam(payload: GenerateFromSyllabusRequest): Promise<ExamDetailResponse> {
    return apiFetch<ExamDetailResponse>('/api/syllabus-templates/generate-exam', {
      method: 'POST',
      body: payload,
    });
  },
};
