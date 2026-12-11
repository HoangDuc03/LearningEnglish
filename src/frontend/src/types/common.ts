export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1';

export const CEFR_LEVELS: readonly CefrLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1'];

export type ProviderMode = 'OpenAiCompatible' | 'Anthropic' | 'CustomEndpoint' | 'Mock';

export type TtsEngine = 'EdgeTts' | 'Provider';

export interface ProblemDetails {
  type?: string;
  title: string;
  status: number;
  detail?: string;
  traceId?: string;
  errors?: Record<string, string[]>;
}
