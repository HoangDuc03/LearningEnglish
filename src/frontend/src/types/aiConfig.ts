import type { ProviderMode, TtsEngine } from './common';

export interface AiConfigDto {
  id: string;
  name: string;
  providerMode: ProviderMode;
  baseUrl: string;
  chatBaseUrl?: string | null;
  sttBaseUrl?: string | null;
  ttsBaseUrl?: string | null;
  maskedApiKey?: string | null;
  maskedChatApiKey?: string | null;
  maskedSttApiKey?: string | null;
  maskedTtsApiKey?: string | null;
  azureSpeechRegion?: string | null;
  maskedAzureSpeechKey?: string | null;
  chatModel: string;
  sttModel: string;
  ttsModel: string;
  chatPath?: string;
  sttPath?: string;
  ttsPath?: string;
  ttsEngine?: TtsEngine;
  ttsVoice?: string;
  timeoutSeconds: number;
  isActive: boolean;
}

export interface AiConfigListResponse {
  configs: AiConfigDto[];
}

export interface UpsertAiConfigRequest {
  id?: string | null;
  name: string;
  providerMode: ProviderMode;
  baseUrl: string;
  chatBaseUrl?: string | null;
  sttBaseUrl?: string | null;
  ttsBaseUrl?: string | null;
  apiKey?: string | null;
  chatApiKey?: string | null;
  sttApiKey?: string | null;
  ttsApiKey?: string | null;
  azureSpeechRegion?: string | null;
  azureSpeechKey?: string | null;
  chatModel: string;
  sttModel: string;
  ttsModel: string;
  chatPath?: string;
  sttPath?: string;
  ttsPath?: string;
  ttsEngine?: TtsEngine;
  ttsVoice?: string;
  timeoutSeconds: number;
  isActive: boolean;
}

export interface UpsertAiConfigResponse {
  config: AiConfigDto;
}

export type AiTestTarget = 'All' | 'Chat' | 'Stt' | 'Tts' | 'AzureSpeech';

export interface TestAiConfigRequest {
  baseUrl?: string;
  chatBaseUrl?: string | null;
  sttBaseUrl?: string | null;
  ttsBaseUrl?: string | null;
  apiKey?: string;
  chatApiKey?: string;
  sttApiKey?: string;
  ttsApiKey?: string;
  azureSpeechRegion?: string | null;
  azureSpeechKey?: string;
  providerMode?: ProviderMode;
  chatModel?: string;
  sttModel?: string;
  ttsModel?: string;
  ttsEngine?: TtsEngine;
  ttsVoice?: string;
  target?: AiTestTarget;
}

export interface TestAiConfigResponse {
  success: boolean;
  chatOk: boolean;
  sttOk: boolean;
  ttsOk: boolean;
  latencyMs: number;
  message: string;
}
