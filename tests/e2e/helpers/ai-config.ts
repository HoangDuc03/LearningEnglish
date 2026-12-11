import { APIRequestContext, expect, Page } from '@playwright/test';
import {
  AiConfigDto,
  AiConfigTestRequest,
  AiConfigTestResponse,
  AiConfigUpdateRequest,
  ApiClient,
  ApiResponse,
  BinaryApiResponse,
  MultipartFile,
  ProblemDetails,
} from './api-client';
import { env } from './env';
import { ROUTES, selectors } from './selectors';

export const DEFAULT_MOCK_AI_CONFIG: AiConfigUpdateRequest = {
  name: 'E2E Mock AI',
  providerMode: 'OpenAiCompatible',
  baseUrl: env.mockAiUrl,
  apiKey: 'mock-e2e-api-key',
  chatModel: 'gpt-4o-mini',
  sttModel: 'whisper-1',
  ttsModel: 'tts-1',
  timeoutSeconds: 30,
  isActive: true,
};

export async function ensureMockAiConfigured(
  api: ApiClient,
  overrides: Partial<AiConfigUpdateRequest> = {}
): Promise<AiConfigDto> {
  const payload: AiConfigUpdateRequest = {
    ...DEFAULT_MOCK_AI_CONFIG,
    ...overrides,
    name: overrides.name ?? DEFAULT_MOCK_AI_CONFIG.name,
    isActive: overrides.isActive ?? DEFAULT_MOCK_AI_CONFIG.isActive,
  };

  const res = await api.putAiConfig(payload);
  if (!res.ok || !res.data?.config) {
    throw new Error(
      `Failed to configure Mock AI (${res.status}): ${res.rawText || 'empty body'}`
    );
  }

  return res.data.config;
}

export async function testAiConnection(
  api: ApiClient,
  overrides: AiConfigTestRequest = {}
): Promise<ApiResponse<AiConfigTestResponse>> {
  return api.testAiConfig(overrides);
}

export async function configureAiViaUi(
  page: Page,
  config: Partial<AiConfigUpdateRequest> = {}
): Promise<void> {
  const merged: AiConfigUpdateRequest = {
    ...DEFAULT_MOCK_AI_CONFIG,
    ...config,
    name: config.name ?? DEFAULT_MOCK_AI_CONFIG.name,
    isActive: config.isActive ?? DEFAULT_MOCK_AI_CONFIG.isActive,
  };

  await page.goto(ROUTES.aiSettings);

  const nameInput = selectors.aiNameInput(page);
  if (merged.name && (await nameInput.count()) > 0) {
    await nameInput.first().fill(merged.name);
  }

  const modeSelect = selectors.aiProviderModeSelect(page);
  if ((await modeSelect.count()) > 0) {
    await modeSelect.first().selectOption(merged.providerMode);
  }

  await selectors.aiBaseUrlInput(page).fill(merged.baseUrl);

  const apiKeyInput = selectors.aiApiKeyInput(page);
  if (merged.apiKey && (await apiKeyInput.count()) > 0) {
    await apiKeyInput.first().fill(merged.apiKey);
  }

  const chatInput = selectors.aiChatModelInput(page);
  if ((await chatInput.count()) > 0) {
    await chatInput.first().fill(merged.chatModel);
  }

  const sttInput = selectors.aiSttModelInput(page);
  if ((await sttInput.count()) > 0) {
    await sttInput.first().fill(merged.sttModel);
  }

  const ttsInput = selectors.aiTtsModelInput(page);
  if ((await ttsInput.count()) > 0) {
    await ttsInput.first().fill(merged.ttsModel);
  }

  const chatPathInput = selectors.aiChatPathInput(page);
  if (merged.chatPath && (await chatPathInput.count()) > 0) {
    await chatPathInput.first().fill(merged.chatPath);
  }

  const sttPathInput = selectors.aiSttPathInput(page);
  if (merged.sttPath && (await sttPathInput.count()) > 0) {
    await sttPathInput.first().fill(merged.sttPath);
  }

  const ttsPathInput = selectors.aiTtsPathInput(page);
  if (merged.ttsPath && (await ttsPathInput.count()) > 0) {
    await ttsPathInput.first().fill(merged.ttsPath);
  }

  const timeoutInput = selectors.aiTimeoutInput(page);
  if ((await timeoutInput.count()) > 0) {
    await timeoutInput.first().fill(String(merged.timeoutSeconds));
  }

  await selectors.aiSaveButton(page).click();
}

export async function testAiConnectionViaUi(page: Page): Promise<void> {
  await selectors.aiTestConnectionButton(page).click();
  await expect(selectors.aiConnectionStatus(page).first()).toBeVisible({ timeout: 20_000 });
}

function buildMockAiOriginUrl(subpath: string): string {
  const trimmed = env.mockAiHostUrl.replace(/\/+$/, '').replace(/\/v1$/i, '');
  const normalizedSubpath = subpath.startsWith('/') ? subpath : `/${subpath}`;
  return `${trimmed}${normalizedSubpath}`;
}

function buildMockAiV1Endpoint(subpath: string): string {
  const trimmed = env.mockAiHostUrl.replace(/\/+$/, '');
  const withV1 = /\/v1$/i.test(trimmed) ? trimmed : `${trimmed}/v1`;
  const normalizedSubpath = subpath.startsWith('/') ? subpath : `/${subpath}`;
  return `${withV1}${normalizedSubpath}`;
}

export async function probeMockAiHealth(
  request: APIRequestContext,
  options?: { headers?: Record<string, string> }
): Promise<ApiResponse<{ status: string; [key: string]: unknown }>> {
  const url = buildMockAiOriginUrl('/health');
  const res = await request.get(url, {
    ...(options?.headers ? { headers: options.headers } : {}),
  });
  const rawText = await res.text();
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
  } catch {
    parsed = null;
  }
  return {
    status: res.status(),
    ok: res.ok(),
    data: res.ok() ? (parsed as { status: string; [key: string]: unknown } | null) : null,
    problem: !res.ok() && parsed ? (parsed as ProblemDetails) : null,
    rawText,
    headers: res.headers(),
  };
}

export async function probeMockAiChat(
  request: APIRequestContext,
  payload: {
    model?: string;
    messages?: Array<{ role: string; content: string }>;
    response_format?: Record<string, unknown>;
    headers?: Record<string, string>;
  } = {},
  options?: { headers?: Record<string, string> }
): Promise<ApiResponse<Record<string, unknown>>> {
  const url = buildMockAiV1Endpoint('/chat/completions');
  const mergedHeaders = { ...(payload.headers ?? {}), ...(options?.headers ?? {}) };
  const res = await request.post(url, {
    ...(Object.keys(mergedHeaders).length > 0 ? { headers: mergedHeaders } : {}),
    data: {
      model: payload.model ?? 'gpt-4o-mini',
      messages: payload.messages ?? [
        { role: 'user', content: 'Generate an A2 reading question.' },
      ],
      ...(payload.response_format ? { response_format: payload.response_format } : {}),
    },
  });
  const rawText = await res.text();
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
  } catch {
    parsed = null;
  }
  return {
    status: res.status(),
    ok: res.ok(),
    data: res.ok() ? parsed : null,
    problem: !res.ok() && parsed ? parsed : null,
    rawText,
    headers: res.headers(),
  };
}

export async function probeMockAiStt(
  request: APIRequestContext,
  file: MultipartFile,
  modelOrOptions:
    | string
    | {
        model?: string;
        language?: string;
        headers?: Record<string, string>;
      } = 'whisper-1'
): Promise<ApiResponse<{ text: string; [key: string]: unknown }>> {
  const opts = typeof modelOrOptions === 'string' ? { model: modelOrOptions } : modelOrOptions;
  const model = opts.model ?? 'whisper-1';
  const url = buildMockAiV1Endpoint('/audio/transcriptions');
  const multipart: Record<string, string | MultipartFile> = {
    file,
    model,
    ...(opts.language !== undefined ? { language: opts.language } : {}),
  };
  const res = await request.post(url, {
    ...(opts.headers ? { headers: opts.headers } : {}),
    multipart,
  });
  const rawText = await res.text();
  let parsed: { text: string; [key: string]: unknown } | null = null;
  try {
    parsed = rawText ? (JSON.parse(rawText) as { text: string; [key: string]: unknown }) : null;
  } catch {
    parsed = null;
  }
  return {
    status: res.status(),
    ok: res.ok(),
    data: res.ok() ? parsed : null,
    problem: !res.ok() && parsed ? parsed : null,
    rawText,
    headers: res.headers(),
  };
}

export async function probeMockAiTts(
  request: APIRequestContext,
  payload: {
    model?: string;
    input?: string;
    voice?: string;
    response_format?: string;
    headers?: Record<string, string>;
  } = {},
  options?: { headers?: Record<string, string> }
): Promise<BinaryApiResponse> {
  const url = buildMockAiV1Endpoint('/audio/speech');
  const mergedHeaders = { ...(payload.headers ?? {}), ...(options?.headers ?? {}) };
  const res = await request.post(url, {
    ...(Object.keys(mergedHeaders).length > 0 ? { headers: mergedHeaders } : {}),
    data: {
      model: payload.model ?? 'tts-1',
      input: payload.input ?? 'Hello, welcome to your Cambridge A2 listening test.',
      voice: payload.voice ?? 'alloy',
      response_format: payload.response_format ?? 'wav',
    },
  });
  const headers = res.headers();
  return {
    status: res.status(),
    ok: res.ok(),
    buffer: await res.body(),
    contentType: headers['content-type'] ?? '',
    headers,
  };
}
