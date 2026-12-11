import type { CefrLevel } from './common';

export type SyllabusFormat = 'Json' | 'Markdown' | 'Csv';

export const SYLLABUS_FORMATS: readonly SyllabusFormat[] = ['Json', 'Markdown', 'Csv'] as const;

export interface SyllabusTemplateDto {
  id: string;
  title: string;
  description?: string | null;
  sourceFormat: SyllabusFormat;
  cefrMin: CefrLevel;
  cefrMax: CefrLevel;
  isSampleTemplate: boolean;
  suggestedDurationMinutes: number;
  rawSampleContent?: string | null;
}

export interface SyllabusTemplateListResponse {
  sampleTemplates: SyllabusTemplateDto[];
  userTemplates: SyllabusTemplateDto[];
}

export interface ParseSyllabusRequest {
  format: SyllabusFormat;
  content: string;
}

export interface SyllabusParseErrorDto {
  line?: number | null;
  field?: string;
  code?: string;
  message?: string;
}

export interface ParseSyllabusResponse {
  valid: boolean;
  blueprint?: Record<string, unknown> | null;
  errors: SyllabusParseErrorDto[];
}

export interface GenerateFromSyllabusRequest {
  templateId?: string | null;
  format?: SyllabusFormat;
  content?: string | null;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  configuredDurationMinutes?: number | null;
}
