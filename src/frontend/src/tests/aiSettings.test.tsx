import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AiSettingsPage } from '../features/ai-settings/AiSettingsPage';

function jsonResponse(body: unknown, status = 200, contentType = 'application/json'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': contentType },
  });
}

function renderAiSettings() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AiSettingsPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('AiSettingsPage', () => {
  it('loads saved config with masked key, reveals CustomEndpoint paths, saves, and runs connection test', async () => {
    const user = userEvent.setup();
    let putPayload: unknown = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/ai-config' && method === 'GET') {
        return jsonResponse({
          configs: [
            {
              id: '22222222-2222-2222-2222-222222222222',
              name: 'Primary Endpoint',
              providerMode: 'OpenAiCompatible',
              baseUrl: 'http://mock-ai:8081/v1',
              maskedApiKey: 'sk-***1234',
              chatModel: 'gpt-4o-mini',
              sttModel: 'whisper-1',
              ttsModel: 'tts-1',
              chatPath: '/v1/chat/completions',
              sttPath: '/v1/audio/transcriptions',
              ttsPath: '/v1/audio/speech',
              timeoutSeconds: 45,
              isActive: true,
            },
          ],
        });
      }

      if (url === '/api/ai-config' && method === 'PUT') {
        putPayload = init?.body ? JSON.parse(String(init.body)) : null;
        return jsonResponse({
          config: {
            id: '22222222-2222-2222-2222-222222222222',
            name: 'Primary Endpoint',
            providerMode: 'CustomEndpoint',
            baseUrl: 'http://mock-ai:8081/v1',
            maskedApiKey: 'sk-***1234',
            chatModel: 'gpt-4o-mini',
            sttModel: 'whisper-1',
            ttsModel: 'tts-1',
            chatPath: '/custom/chat',
            sttPath: '/v1/audio/transcriptions',
            ttsPath: '/v1/audio/speech',
            timeoutSeconds: 45,
            isActive: true,
          },
        });
      }

      if (url === '/api/ai-config/test' && method === 'POST') {
        return jsonResponse({
          success: true,
          chatOk: true,
          sttOk: true,
          ttsOk: true,
          latencyMs: 28,
          message: 'All AI capabilities responded cleanly.',
        });
      }

      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderAiSettings();

    expect(await screen.findByText('Saved key: sk-***1234')).toBeInTheDocument();
    expect(screen.getByLabelText(/base url/i)).toHaveValue('http://mock-ai:8081/v1');
    expect(screen.getByLabelText(/api key/i)).toHaveValue('');
    expect(screen.queryByLabelText(/chat path/i)).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/provider mode/i), 'CustomEndpoint');
    const chatPathInput = await screen.findByLabelText(/chat path/i);
    expect(chatPathInput).toBeInTheDocument();
    await user.clear(chatPathInput);
    await user.type(chatPathInput, '/custom/chat');

    await user.click(screen.getByRole('button', { name: 'Save Settings' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'AI provider settings saved successfully.'
    );
    expect(putPayload).toMatchObject({
      providerMode: 'CustomEndpoint',
      chatPath: '/custom/chat',
      timeoutSeconds: 45,
    });
    expect(putPayload).not.toHaveProperty('apiKey');

    await user.click(screen.getByRole('button', { name: 'Test Connection' }));

    await waitFor(() => {
      expect(screen.getByText(/Connection Success — Latency: 28 ms/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Chat: OK')).toBeInTheDocument();
    expect(screen.getByText('STT: OK')).toBeInTheDocument();
    expect(screen.getByText('TTS: OK')).toBeInTheDocument();
  });

  it('displays ProblemDetails alert when SSRF guard rejects private URL with 422', async () => {
    const user = userEvent.setup();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/ai-config' && method === 'GET') {
        return jsonResponse({ configs: [] });
      }

      if (url === '/api/ai-config/test' && method === 'POST') {
        return jsonResponse(
          {
            title: 'SSRF policy violation',
            status: 422,
            detail: 'Private network URL http://169.254.169.254/latest is blocked.',
          },
          422,
          'application/problem+json'
        );
      }

      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderAiSettings();

    await screen.findByLabelText(/base url/i);
    await user.type(screen.getByLabelText(/base url/i), 'http://169.254.169.254/latest');
    await user.click(screen.getByRole('button', { name: 'Test Connection' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('SSRF policy violation');
    expect(alert).toHaveTextContent('Private network URL http://169.254.169.254/latest is blocked.');
  });

  it('allows saving and testing Mock provider mode with blank Base URL', async () => {
    const user = userEvent.setup();
    let putPayload: unknown = null;
    let testPayload: unknown = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/ai-config' && method === 'GET') {
        return jsonResponse({ configs: [] });
      }

      if (url === '/api/ai-config' && method === 'PUT') {
        putPayload = init?.body ? JSON.parse(String(init.body)) : null;
        return jsonResponse({
          config: {
            id: '33333333-3333-3333-3333-333333333333',
            name: 'Default AI Provider',
            providerMode: 'Mock',
            baseUrl: 'mock://local',
            maskedApiKey: null,
            chatModel: 'gpt-4o-mini',
            sttModel: 'whisper-1',
            ttsModel: 'tts-1',
            chatPath: '/v1/chat/completions',
            sttPath: '/v1/audio/transcriptions',
            ttsPath: '/v1/audio/speech',
            timeoutSeconds: 60,
            isActive: true,
          },
        });
      }

      if (url === '/api/ai-config/test' && method === 'POST') {
        testPayload = init?.body ? JSON.parse(String(init.body)) : null;
        return jsonResponse({
          success: true,
          chatOk: true,
          sttOk: true,
          ttsOk: true,
          latencyMs: 1,
          message: 'Built-in Mock AI provider is ready.',
        });
      }

      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderAiSettings();

    const modeSelect = await screen.findByLabelText(/provider mode/i);
    await user.selectOptions(modeSelect, 'Mock');

    const baseUrlInput = screen.getByLabelText(/base url/i);
    expect(baseUrlInput).not.toBeRequired();
    expect(baseUrlInput).toHaveAttribute('type', 'text');
    expect(baseUrlInput).toHaveValue('');

    await user.click(screen.getByRole('button', { name: 'Save Settings' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'AI provider settings saved successfully.'
    );
    expect(putPayload).toMatchObject({
      providerMode: 'Mock',
      baseUrl: '',
    });

    await user.click(screen.getByRole('button', { name: 'Test Connection' }));

    await waitFor(() => {
      expect(screen.getByText(/Connection Success — Latency: 1 ms/i)).toBeInTheDocument();
    });
    expect(testPayload).toMatchObject({
      providerMode: 'Mock',
    });
  });

  it('switches across Chat, STT, and TTS tabs to configure separate URLs, secret keys, and models', async () => {
    const user = userEvent.setup();
    let putPayload: unknown = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/ai-config' && method === 'GET') {
        return jsonResponse({ configs: [] });
      }

      if (url === '/api/ai-config' && method === 'PUT') {
        putPayload = init?.body ? JSON.parse(String(init.body)) : null;
        return jsonResponse({
          config: {
            id: '44444444-4444-4444-4444-444444444444',
            name: 'Default AI Provider',
            providerMode: 'OpenAiCompatible',
            baseUrl: 'https://default.example.test/v1',
            chatBaseUrl: 'https://chat.example.test/v1',
            sttBaseUrl: 'https://stt.example.test/v1',
            ttsBaseUrl: 'https://tts.example.test/v1',
            maskedApiKey: '',
            maskedChatApiKey: 'sk-***chat',
            maskedSttApiKey: 'sk-***sttk',
            maskedTtsApiKey: 'sk-***ttsk',
            chatModel: 'gpt-4.1',
            sttModel: 'whisper-large',
            ttsModel: 'tts-1-hd',
            ttsEngine: 'Provider',
            ttsVoice: 'en-US-AriaNeural',
            timeoutSeconds: 60,
            isActive: true,
          },
        });
      }

      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderAiSettings();

    // Chat tab (active by default)
    const chatModel = await screen.findByLabelText(/chat model/i);
    await user.clear(chatModel);
    await user.type(chatModel, 'gpt-4.1');
    await user.type(screen.getByLabelText(/chat base url/i), 'https://chat.example.test/v1');
    await user.type(screen.getByLabelText(/chat api key/i), 'sk-secret-chat');

    // STT tab
    await user.click(screen.getByRole('tab', { name: 'STT' }));
    const sttModel = screen.getByLabelText(/stt model/i);
    await user.clear(sttModel);
    await user.type(sttModel, 'whisper-large');
    await user.type(screen.getByLabelText(/stt base url/i), 'https://stt.example.test/v1');
    await user.type(screen.getByLabelText(/stt api key/i), 'sk-secret-sttk');

    // TTS tab
    await user.click(screen.getByRole('tab', { name: 'TTS' }));
    await user.selectOptions(screen.getByLabelText(/tts engine/i), 'Provider');
    const ttsModel = screen.getByLabelText(/tts model/i);
    await user.clear(ttsModel);
    await user.type(ttsModel, 'tts-1-hd');
    await user.type(screen.getByLabelText(/tts base url/i), 'https://tts.example.test/v1');
    await user.type(screen.getByLabelText(/tts api key/i), 'sk-secret-ttsk');

    await user.click(screen.getByRole('button', { name: 'Save Settings' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'AI provider settings saved successfully.'
    );
    expect(putPayload).toMatchObject({
      baseUrl: 'https://chat.example.test/v1',
      chatModel: 'gpt-4.1',
      chatBaseUrl: 'https://chat.example.test/v1',
      chatApiKey: 'sk-secret-chat',
      sttModel: 'whisper-large',
      sttBaseUrl: 'https://stt.example.test/v1',
      sttApiKey: 'sk-secret-sttk',
      ttsEngine: 'Provider',
      ttsModel: 'tts-1-hd',
      ttsBaseUrl: 'https://tts.example.test/v1',
      ttsApiKey: 'sk-secret-ttsk',
    });
  });

  it('allows testing Chat, STT, and TTS connections individually', async () => {
    const user = userEvent.setup();
    const testPayloads: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/ai-config' && method === 'GET') {
        return jsonResponse({ configs: [] });
      }

      if (url === '/api/ai-config/test' && method === 'POST') {
        const body = (init?.body ? JSON.parse(String(init.body)) : {}) as Record<string, unknown>;
        testPayloads.push(body);
        const target = body.target;
        return jsonResponse({
          success: true,
          chatOk: target === 'All' || target === 'Chat',
          sttOk: target === 'All' || target === 'Stt',
          ttsOk: target === 'All' || target === 'Tts',
          latencyMs: 12,
          message: `${String(target)} endpoint responded successfully.`,
        });
      }

      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderAiSettings();

    await user.type(await screen.findByLabelText(/chat base url/i), 'https://chat.example.test/v1');
    await user.click(screen.getByRole('button', { name: 'Test Chat' }));
    expect(await screen.findByText('Chat: OK')).toBeInTheDocument();
    expect(screen.getByText('STT: Not tested')).toBeInTheDocument();
    expect(screen.getByText('TTS: Not tested')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'STT' }));
    await user.type(screen.getByLabelText(/stt base url/i), 'https://stt.example.test/v1');
    await user.click(screen.getByRole('button', { name: 'Test STT' }));
    expect(await screen.findByText('STT: OK')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/azure speech region/i), 'southeastasia');
    await user.type(screen.getByLabelText(/azure speech key/i), 'azure-secret-key');
    await user.click(screen.getByRole('button', { name: 'Test Azure Speech' }));
    expect(await screen.findByText('Azure Speech: OK')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'TTS' }));
    await user.click(screen.getByRole('button', { name: 'Test TTS' }));
    expect(await screen.findByText('TTS: OK')).toBeInTheDocument();

    expect(testPayloads.map((p) => p.target)).toEqual(['Chat', 'Stt', 'AzureSpeech', 'Tts']);
  });
});
