import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { aiConfigApi } from '../../api/aiConfigApi';
import { ApiError } from '../../api/client';
import { queryKeys } from '../../api/queryKeys';
import { ProblemAlert } from '../../components/ProblemAlert';
import type {
  AiConfigDto,
  AiTestTarget,
  TestAiConfigRequest,
  TestAiConfigResponse,
  UpsertAiConfigRequest,
} from '../../types/aiConfig';
import type { ProblemDetails, ProviderMode, TtsEngine } from '../../types/common';
import { useOptionalAuth } from '../auth';

interface AiFormState {
  id: string | null;
  name: string;
  providerMode: ProviderMode;
  baseUrl: string;
  chatBaseUrl: string;
  sttBaseUrl: string;
  ttsBaseUrl: string;
  apiKey: string;
  chatApiKey: string;
  sttApiKey: string;
  ttsApiKey: string;
  maskedApiKey: string | null;
  maskedChatApiKey: string | null;
  maskedSttApiKey: string | null;
  maskedTtsApiKey: string | null;
  azureSpeechRegion: string;
  azureSpeechKey: string;
  maskedAzureSpeechKey: string | null;
  chatModel: string;
  sttModel: string;
  ttsModel: string;
  chatPath: string;
  sttPath: string;
  ttsPath: string;
  ttsEngine: TtsEngine;
  ttsVoice: string;
  timeoutSeconds: number;
  isActive: boolean;
}

const DEFAULT_FORM: AiFormState = {
  id: null,
  name: 'Default AI Provider',
  providerMode: 'OpenAiCompatible',
  baseUrl: '',
  chatBaseUrl: '',
  sttBaseUrl: '',
  ttsBaseUrl: '',
  apiKey: '',
  chatApiKey: '',
  sttApiKey: '',
  ttsApiKey: '',
  maskedApiKey: null,
  maskedChatApiKey: null,
  maskedSttApiKey: null,
  maskedTtsApiKey: null,
  azureSpeechRegion: '',
  azureSpeechKey: '',
  maskedAzureSpeechKey: null,
  chatModel: 'gpt-4o-mini',
  sttModel: 'whisper-1',
  ttsModel: 'tts-1',
  chatPath: '/v1/chat/completions',
  sttPath: '/v1/audio/transcriptions',
  ttsPath: '/v1/audio/speech',
  ttsEngine: 'EdgeTts',
  ttsVoice: 'en-US-AriaNeural',
  timeoutSeconds: 60,
  isActive: true,
};

function dtoToFormState(cfg: AiConfigDto): AiFormState {
  return {
    id: cfg.id,
    name: cfg.name,
    providerMode: cfg.providerMode,
    baseUrl: cfg.baseUrl,
    chatBaseUrl: cfg.chatBaseUrl || cfg.baseUrl || '',
    sttBaseUrl: cfg.sttBaseUrl ?? '',
    ttsBaseUrl: cfg.ttsBaseUrl ?? '',
    apiKey: '',
    chatApiKey: '',
    sttApiKey: '',
    ttsApiKey: '',
    maskedApiKey: cfg.maskedApiKey ?? null,
    maskedChatApiKey: cfg.maskedChatApiKey || cfg.maskedApiKey || null,
    maskedSttApiKey: cfg.maskedSttApiKey ?? null,
    maskedTtsApiKey: cfg.maskedTtsApiKey ?? null,
    azureSpeechRegion: cfg.azureSpeechRegion ?? '',
    azureSpeechKey: '',
    maskedAzureSpeechKey: cfg.maskedAzureSpeechKey ?? null,
    chatModel: cfg.chatModel,
    sttModel: cfg.sttModel,
    ttsModel: cfg.ttsModel,
    chatPath: cfg.chatPath ?? '/v1/chat/completions',
    sttPath: cfg.sttPath ?? '/v1/audio/transcriptions',
    ttsPath: cfg.ttsPath ?? '/v1/audio/speech',
    ttsEngine: cfg.ttsEngine ?? 'EdgeTts',
    ttsVoice: cfg.ttsVoice ?? 'en-US-AriaNeural',
    timeoutSeconds: cfg.timeoutSeconds,
    isActive: cfg.isActive,
  };
}

function toProblem(err: unknown, fallbackTitle: string): ProblemDetails {
  if (err instanceof ApiError) {
    return err.problem;
  }
  if (err instanceof Error) {
    return { title: fallbackTitle, status: 500, detail: err.message };
  }
  return { title: fallbackTitle, status: 500 };
}

type CapabilityTab = 'Chat' | 'STT' | 'TTS';

export function AiSettingsPage() {
  const queryClient = useQueryClient();
  const authCtx = useOptionalAuth();
  const userId = authCtx ? (authCtx.user?.id ?? 'anon') : 'anon';
  const queryEnabled = authCtx ? Boolean(authCtx.user?.id) : true;

  const [activeTab, setActiveTab] = useState<CapabilityTab>('Chat');
  const [form, setForm] = useState<AiFormState>(DEFAULT_FORM);
  const [hydrated, setHydrated] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<TestAiConfigResponse | null>(null);
  const [lastTestTarget, setLastTestTarget] = useState<AiTestTarget>('All');
  const [problem, setProblem] = useState<ProblemDetails | null>(null);

  useEffect(() => {
    setForm(DEFAULT_FORM);
    setHydrated(false);
    setSaveMessage(null);
    setTestResult(null);
    setProblem(null);
  }, [userId]);

  const configQuery = useQuery({
    queryKey: queryKeys.aiConfig.list(userId),
    queryFn: aiConfigApi.list,
    enabled: queryEnabled,
  });

  useEffect(() => {
    if (!configQuery.data || hydrated) {
      return;
    }
    const activeConfig =
      configQuery.data.configs.find((c) => c.isActive) ?? configQuery.data.configs[0];
    if (activeConfig) {
      setForm(dtoToFormState(activeConfig));
    }
    setHydrated(true);
  }, [configQuery.data, hydrated]);

  const saveMutation = useMutation({
    mutationFn: (payload: UpsertAiConfigRequest) => aiConfigApi.upsert(payload),
    onSuccess: (response) => {
      setForm(dtoToFormState(response.config));
      setSaveMessage('AI provider settings saved successfully.');
      setProblem(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.aiConfig.list(userId) });
    },
    onError: (err) => {
      setSaveMessage(null);
      setProblem(toProblem(err, 'Failed to save AI configuration'));
    },
  });

  const testMutation = useMutation({
    mutationFn: (payload: TestAiConfigRequest) => aiConfigApi.test(payload),
    onSuccess: (response) => {
      setTestResult(response);
      setProblem(null);
    },
    onError: (err) => {
      setTestResult(null);
      setProblem(toProblem(err, 'AI connection test failed'));
    },
  });

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaveMessage(null);
    setProblem(null);

    const effectiveBaseUrl = form.chatBaseUrl.trim() || form.baseUrl.trim();
    const trimmedChatKey = form.chatApiKey.trim();
    const trimmedSttKey = form.sttApiKey.trim();
    const trimmedTtsKey = form.ttsApiKey.trim();
    const trimmedAzureKey = form.azureSpeechKey.trim();
    const payload: UpsertAiConfigRequest = {
      ...(form.id ? { id: form.id } : {}),
      name: form.name.trim() || 'Default AI Provider',
      providerMode: form.providerMode,
      baseUrl: effectiveBaseUrl,
      chatBaseUrl: form.chatBaseUrl.trim() || null,
      sttBaseUrl: form.sttBaseUrl.trim() || null,
      ttsBaseUrl: form.ttsBaseUrl.trim() || null,
      azureSpeechRegion: form.azureSpeechRegion.trim() || null,
      ...(trimmedChatKey.length > 0 ? { chatApiKey: trimmedChatKey } : {}),
      ...(trimmedSttKey.length > 0 ? { sttApiKey: trimmedSttKey } : {}),
      ...(trimmedTtsKey.length > 0 ? { ttsApiKey: trimmedTtsKey } : {}),
      ...(trimmedAzureKey.length > 0 ? { azureSpeechKey: trimmedAzureKey } : {}),
      chatModel: form.chatModel.trim(),
      sttModel: form.sttModel.trim(),
      ttsModel: form.ttsModel.trim(),
      ttsEngine: form.ttsEngine,
      ...(form.ttsVoice.trim().length > 0 ? { ttsVoice: form.ttsVoice.trim() } : {}),
      ...(form.providerMode === 'CustomEndpoint'
        ? {
            chatPath: form.chatPath.trim(),
            sttPath: form.sttPath.trim(),
            ttsPath: form.ttsPath.trim(),
          }
        : {}),
      timeoutSeconds: form.timeoutSeconds,
      isActive: form.isActive,
    };

    saveMutation.mutate(payload);
  };

  const handleTestConnection = (target: AiTestTarget = 'All') => {
    setProblem(null);
    setTestResult(null);
    setLastTestTarget(target);

    const trimmedBaseUrl = form.chatBaseUrl.trim() || form.baseUrl.trim();
    const trimmedChatKey = form.chatApiKey.trim();
    const trimmedSttKey = form.sttApiKey.trim();
    const trimmedTtsKey = form.ttsApiKey.trim();
    const trimmedAzureKey = form.azureSpeechKey.trim();
    const payload: TestAiConfigRequest = {
      providerMode: form.providerMode,
      target,
      ...(trimmedBaseUrl.length > 0 ? { baseUrl: trimmedBaseUrl } : {}),
      ...(form.chatBaseUrl.trim().length > 0 ? { chatBaseUrl: form.chatBaseUrl.trim() } : {}),
      ...(form.sttBaseUrl.trim().length > 0 ? { sttBaseUrl: form.sttBaseUrl.trim() } : {}),
      ...(form.ttsBaseUrl.trim().length > 0 ? { ttsBaseUrl: form.ttsBaseUrl.trim() } : {}),
      ...(form.azureSpeechRegion.trim().length > 0
        ? { azureSpeechRegion: form.azureSpeechRegion.trim() }
        : {}),
      ...(trimmedChatKey.length > 0 ? { chatApiKey: trimmedChatKey } : {}),
      ...(trimmedSttKey.length > 0 ? { sttApiKey: trimmedSttKey } : {}),
      ...(trimmedTtsKey.length > 0 ? { ttsApiKey: trimmedTtsKey } : {}),
      ...(trimmedAzureKey.length > 0 ? { azureSpeechKey: trimmedAzureKey } : {}),
      ...(form.chatModel.trim().length > 0 ? { chatModel: form.chatModel.trim() } : {}),
      ...(form.sttModel.trim().length > 0 ? { sttModel: form.sttModel.trim() } : {}),
      ...(form.ttsModel.trim().length > 0 ? { ttsModel: form.ttsModel.trim() } : {}),
      ttsEngine: form.ttsEngine,
      ...(form.ttsVoice.trim().length > 0 ? { ttsVoice: form.ttsVoice.trim() } : {}),
    };

    testMutation.mutate(payload);
  };

  const handleTimeoutChange = (raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isNaN(parsed)) {
      return;
    }
    const clamped = Math.min(300, Math.max(5, parsed));
    setForm((prev) => ({ ...prev, timeoutSeconds: clamped }));
  };

  return (
    <section className="form-stack" aria-labelledby="ai-settings-heading">
      <div>
        <h1 id="ai-settings-heading" style={{ marginTop: 0 }}>
          AI Provider Settings
        </h1>
        <p className="field-hint">
          Connect any OpenAI-compatible, custom URL, or local mock AI endpoint for Chat, Speech-to-Text, and Text-to-Speech.
        </p>
      </div>

      {configQuery.isLoading ? <p>Loading saved AI configuration...</p> : null}

      {configQuery.error ? (
        <ProblemAlert problem={toProblem(configQuery.error, 'Failed to load AI configuration')} />
      ) : null}

      <ProblemAlert problem={problem} />

      {saveMessage ? (
        <div role="status" className="alert-success">
          {saveMessage}
        </div>
      ) : null}

      <form onSubmit={handleSave} autoComplete="off" className="card form-stack">
        <div className="form-field">
          <label htmlFor="ai-config-name">Configuration Name</label>
          <input
            id="ai-config-name"
            type="text"
            required
            value={form.name}
            onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
          />
        </div>

        <div className="form-field">
          <label htmlFor="ai-provider-mode">Provider Mode</label>
          <select
            id="ai-provider-mode"
            value={form.providerMode}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, providerMode: e.target.value as ProviderMode }))
            }
          >
            <option value="OpenAiCompatible">OpenAI-Compatible (/v1/chat/completions)</option>
            <option value="Anthropic">Anthropic (/v1/messages)</option>
            <option value="CustomEndpoint">Custom Endpoint</option>
            <option value="Mock">Mock</option>
          </select>
          {form.providerMode === 'Anthropic' ? (
            <span className="field-hint">
              Chat uses Anthropic Messages API (<code>/v1/messages</code> with <code>x-api-key</code>). Configure STT separately (e.g. Groq) and keep Edge-TTS for speech.
            </span>
          ) : null}
        </div>

        <div className="form-stack" style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: '1rem' }}>
          <div role="tablist" aria-label="AI Capability Settings" className="tab-row">
            {(['Chat', 'STT', 'TTS'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={activeTab === tab}
                className={activeTab === tab ? 'btn btn-primary' : 'btn btn-secondary'}
                onClick={() => setActiveTab(tab)}
              >
                {tab}
              </button>
            ))}
          </div>

          {activeTab === 'Chat' ? (
            <div role="tabpanel" aria-label="Chat settings" className="form-stack">
              <div className="form-field">
                <label htmlFor="ai-chat-model">Chat Model</label>
                <input
                  id="ai-chat-model"
                  type="text"
                  required
                  value={form.chatModel}
                  onChange={(e) => setForm((prev) => ({ ...prev, chatModel: e.target.value }))}
                />
              </div>

              <div className="form-field">
                <label htmlFor="ai-chat-base-url">Chat Base URL</label>
                <input
                  id="ai-chat-base-url"
                  type={form.providerMode === 'Mock' ? 'text' : 'url'}
                  autoComplete="off"
                  required={form.providerMode !== 'Mock'}
                  placeholder={
                    form.providerMode === 'Mock'
                      ? 'Optional in Mock mode (defaults to mock://local)'
                      : form.providerMode === 'Anthropic'
                        ? 'https://api.anthropic.com or https://your-anthropic-proxy.example'
                        : 'https://api.openai.com/v1 or http://mock-ai:8081/v1'
                  }
                  value={form.chatBaseUrl}
                  onChange={(e) => setForm((prev) => ({ ...prev, chatBaseUrl: e.target.value }))}
                />
              </div>

              <div className="form-field">
                <label htmlFor="ai-chat-api-key">Chat API Key</label>
                <input
                  id="ai-chat-api-key"
                  type="password"
                  autoComplete="new-password"
                  placeholder={
                    form.maskedChatApiKey
                      ? 'Leave blank to keep existing encrypted key'
                      : 'Enter Chat API key'
                  }
                  value={form.chatApiKey}
                  onChange={(e) => setForm((prev) => ({ ...prev, chatApiKey: e.target.value }))}
                />
                {form.maskedChatApiKey ? (
                  <span className="field-hint">Saved key: {form.maskedChatApiKey}</span>
                ) : (
                  <span className="field-hint">
                    Stored encrypted on the server via Data Protection; never returned in plaintext.
                  </span>
                )}
              </div>

              {form.providerMode === 'CustomEndpoint' ? (
                <div className="form-field">
                  <label htmlFor="ai-chat-path">Chat Path</label>
                  <input
                    id="ai-chat-path"
                    type="text"
                    required
                    value={form.chatPath}
                    onChange={(e) => setForm((prev) => ({ ...prev, chatPath: e.target.value }))}
                  />
                </div>
              ) : null}

              <div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={saveMutation.isPending || testMutation.isPending}
                  onClick={() => handleTestConnection('Chat')}
                >
                  {testMutation.isPending && testMutation.variables?.target === 'Chat'
                    ? 'Testing Chat...'
                    : 'Test Chat'}
                </button>
              </div>
            </div>
          ) : null}

          {activeTab === 'STT' ? (
            <div role="tabpanel" aria-label="STT settings" className="form-stack">
              <div className="form-field">
                <label htmlFor="ai-stt-model">STT Model</label>
                <input
                  id="ai-stt-model"
                  type="text"
                  required
                  value={form.sttModel}
                  onChange={(e) => setForm((prev) => ({ ...prev, sttModel: e.target.value }))}
                />
              </div>

              <div className="form-field">
                <label htmlFor="ai-stt-base-url">STT Base URL</label>
                <input
                  id="ai-stt-base-url"
                  type="url"
                  autoComplete="off"
                  placeholder="https://api.openai.com/v1 (or leave blank to fall back to Chat Base URL)"
                  value={form.sttBaseUrl}
                  onChange={(e) => setForm((prev) => ({ ...prev, sttBaseUrl: e.target.value }))}
                />
              </div>

              <div className="form-field">
                <label htmlFor="ai-stt-api-key">STT API Key</label>
                <input
                  id="ai-stt-api-key"
                  type="password"
                  autoComplete="new-password"
                  placeholder={
                    form.maskedSttApiKey
                      ? 'Leave blank to keep existing STT key'
                      : 'Enter STT API key (or leave blank to fall back to Chat key)'
                  }
                  value={form.sttApiKey}
                  onChange={(e) => setForm((prev) => ({ ...prev, sttApiKey: e.target.value }))}
                />
                {form.maskedSttApiKey ? (
                  <span className="field-hint">Saved key: {form.maskedSttApiKey}</span>
                ) : null}
              </div>

              <div
                className="form-stack"
                style={{
                  borderTop: '1px solid var(--border)',
                  paddingTop: '0.85rem',
                  marginTop: '0.25rem',
                }}
              >
                <strong style={{ fontSize: '0.95rem' }}>
                  Azure Speech Pronunciation Assessment (Optional)
                </strong>
                <span className="field-hint">
                  When configured, speaking pronunciation is scored at phoneme level by Azure AI Speech and automatically falls back to Whisper acoustic analysis if quota is exhausted or unavailable.
                </span>

                <div className="form-field">
                  <label htmlFor="ai-azure-speech-region">Azure Speech Region</label>
                  <input
                    id="ai-azure-speech-region"
                    type="text"
                    autoComplete="off"
                    placeholder="e.g. southeastasia, eastus (leave blank to use Whisper acoustic analysis)"
                    value={form.azureSpeechRegion}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, azureSpeechRegion: e.target.value }))
                    }
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="ai-azure-speech-key">Azure Speech Key</label>
                  <input
                    id="ai-azure-speech-key"
                    type="password"
                    autoComplete="new-password"
                    placeholder={
                      form.maskedAzureSpeechKey
                        ? 'Leave blank to keep existing Azure Speech key'
                        : 'Enter Azure Speech subscription key'
                    }
                    value={form.azureSpeechKey}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, azureSpeechKey: e.target.value }))
                    }
                  />
                  {form.maskedAzureSpeechKey ? (
                    <span className="field-hint">Saved key: {form.maskedAzureSpeechKey}</span>
                  ) : null}
                </div>

                <div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={saveMutation.isPending || testMutation.isPending}
                    onClick={() => handleTestConnection('AzureSpeech')}
                  >
                    {testMutation.isPending && testMutation.variables?.target === 'AzureSpeech'
                      ? 'Testing Azure Speech...'
                      : 'Test Azure Speech'}
                  </button>
                </div>
              </div>

              {form.providerMode === 'CustomEndpoint' ? (
                <div className="form-field">
                  <label htmlFor="ai-stt-path">STT Path</label>
                  <input
                    id="ai-stt-path"
                    type="text"
                    required
                    value={form.sttPath}
                    onChange={(e) => setForm((prev) => ({ ...prev, sttPath: e.target.value }))}
                  />
                </div>
              ) : null}

              <div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={saveMutation.isPending || testMutation.isPending}
                  onClick={() => handleTestConnection('Stt')}
                >
                  {testMutation.isPending && testMutation.variables?.target === 'Stt'
                    ? 'Testing STT...'
                    : 'Test STT'}
                </button>
              </div>
            </div>
          ) : null}

          {activeTab === 'TTS' ? (
            <div role="tabpanel" aria-label="TTS settings" className="form-stack">
              <div className="form-field">
                <label htmlFor="ai-tts-engine">TTS Engine</label>
                <select
                  id="ai-tts-engine"
                  value={form.ttsEngine}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, ttsEngine: e.target.value as TtsEngine }))
                  }
                >
                  <option value="EdgeTts">Edge-TTS (Default, Free)</option>
                  <option value="Provider">AI Provider Endpoint (/v1/audio/speech)</option>
                </select>
                <span className="field-hint">
                  Edge-TTS synthesizes natural neural speech by default and falls back to the AI provider if unavailable.
                </span>
              </div>

              {form.ttsEngine === 'EdgeTts' ? (
                <div className="form-field">
                  <label htmlFor="ai-tts-voice">Edge-TTS Voice</label>
                  <select
                    id="ai-tts-voice"
                    value={form.ttsVoice}
                    onChange={(e) => setForm((prev) => ({ ...prev, ttsVoice: e.target.value }))}
                  >
                    <option value="en-US-AriaNeural">en-US-AriaNeural (US Female)</option>
                    <option value="en-US-GuyNeural">en-US-GuyNeural (US Male)</option>
                    <option value="en-GB-SoniaNeural">en-GB-SoniaNeural (UK Female)</option>
                    <option value="en-GB-RyanNeural">en-GB-RyanNeural (UK Male)</option>
                    <option value="en-AU-NatashaNeural">en-AU-NatashaNeural (AU Female)</option>
                  </select>
                </div>
              ) : null}

              <div className="form-field">
                <label htmlFor="ai-tts-model">TTS Model</label>
                <input
                  id="ai-tts-model"
                  type="text"
                  required
                  value={form.ttsModel}
                  onChange={(e) => setForm((prev) => ({ ...prev, ttsModel: e.target.value }))}
                />
              </div>

              <div className="form-field">
                <label htmlFor="ai-tts-base-url">TTS Base URL</label>
                <input
                  id="ai-tts-base-url"
                  type="url"
                  autoComplete="off"
                  placeholder="https://api.openai.com/v1 (or leave blank for Edge-TTS / Chat Base URL)"
                  value={form.ttsBaseUrl}
                  onChange={(e) => setForm((prev) => ({ ...prev, ttsBaseUrl: e.target.value }))}
                />
              </div>

              <div className="form-field">
                <label htmlFor="ai-tts-api-key">TTS API Key</label>
                <input
                  id="ai-tts-api-key"
                  type="password"
                  autoComplete="new-password"
                  placeholder={
                    form.maskedTtsApiKey
                      ? 'Leave blank to keep existing TTS key'
                      : 'Enter TTS API key (or leave blank to fall back to Chat key)'
                  }
                  value={form.ttsApiKey}
                  onChange={(e) => setForm((prev) => ({ ...prev, ttsApiKey: e.target.value }))}
                />
                {form.maskedTtsApiKey ? (
                  <span className="field-hint">Saved key: {form.maskedTtsApiKey}</span>
                ) : null}
              </div>

              {form.providerMode === 'CustomEndpoint' ? (
                <div className="form-field">
                  <label htmlFor="ai-tts-path">TTS Path</label>
                  <input
                    id="ai-tts-path"
                    type="text"
                    required
                    value={form.ttsPath}
                    onChange={(e) => setForm((prev) => ({ ...prev, ttsPath: e.target.value }))}
                  />
                </div>
              ) : null}

              <div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={saveMutation.isPending || testMutation.isPending}
                  onClick={() => handleTestConnection('Tts')}
                >
                  {testMutation.isPending && testMutation.variables?.target === 'Tts'
                    ? 'Testing TTS...'
                    : 'Test TTS'}
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <div className="form-field">
          <label htmlFor="ai-timeout-seconds">Timeout (seconds)</label>
          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
            <input
              id="ai-timeout-seconds"
              type="number"
              min={5}
              max={300}
              required
              value={form.timeoutSeconds}
              onChange={(e) => handleTimeoutChange(e.target.value)}
              style={{ width: '110px' }}
            />
            <input
              type="range"
              min={5}
              max={300}
              aria-label="Timeout slider"
              value={form.timeoutSeconds}
              onChange={(e) => handleTimeoutChange(e.target.value)}
              style={{ flex: 1, minWidth: '180px' }}
            />
          </div>
          <span className="field-hint">Allowed range: 5–300 seconds.</span>
        </div>

        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={saveMutation.isPending || testMutation.isPending}
          >
            {saveMutation.isPending ? 'Saving...' : 'Save Settings'}
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            disabled={saveMutation.isPending || testMutation.isPending}
            onClick={() => handleTestConnection('All')}
          >
            {testMutation.isPending && testMutation.variables?.target === 'All'
              ? 'Testing...'
              : 'Test Connection'}
          </button>
        </div>
      </form>

      {testResult ? (
        <section
          aria-live="polite"
          className={testResult.success ? 'alert-success' : 'alert-error'}
        >
          <p style={{ margin: 0, fontWeight: 700 }}>
            {testResult.success ? 'Connection Success' : 'Connection Failed'} — Latency:{' '}
            {testResult.latencyMs} ms
          </p>
          <p style={{ margin: '0.35rem 0' }}>{testResult.message}</p>
          <div className="tag-list">
            {lastTestTarget === 'AzureSpeech' ? (
              <span className="tag-chip">
                Azure Speech: {testResult.success ? 'OK' : 'Failed'}
              </span>
            ) : (
              <>
                <span className="tag-chip">
                  Chat:{' '}
                  {lastTestTarget === 'All' || lastTestTarget === 'Chat'
                    ? testResult.chatOk
                      ? 'OK'
                      : 'Failed'
                    : 'Not tested'}
                </span>
                <span className="tag-chip">
                  STT:{' '}
                  {lastTestTarget === 'All' || lastTestTarget === 'Stt'
                    ? testResult.sttOk
                      ? 'OK'
                      : 'Failed'
                    : 'Not tested'}
                </span>
                <span className="tag-chip">
                  TTS:{' '}
                  {lastTestTarget === 'All' || lastTestTarget === 'Tts'
                    ? testResult.ttsOk
                      ? 'OK'
                      : 'Failed'
                    : 'Not tested'}
                </span>
              </>
            )}
          </div>
        </section>
      ) : null}
    </section>
  );
}
