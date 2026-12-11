import { describe, expect, it, vi } from 'vitest';
import { ApiError, apiFetch, apiFetchBlob } from '../api/client';
import { practiceApi } from '../api/practiceApi';
import {
  TOKEN_STORAGE_KEY,
  clearToken,
  getToken,
  setToken,
  subscribeUnauthorized,
} from '../api/tokenStorage';

function jsonResponse(body: unknown, status = 200, contentType = 'application/json'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': contentType },
  });
}

describe('apiFetch & tokenStorage', () => {
  it('injects Authorization Bearer header when englishai_token is present', async () => {
    setToken('jwt-test-token');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ ok: true }, 200));

    const result = await apiFetch<{ ok: boolean }>('/api/auth/me');

    expect(result).toEqual({ ok: true });
    expect(window.localStorage.getItem(TOKEN_STORAGE_KEY)).toBe('jwt-test-token');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const callArgs = fetchSpy.mock.calls[0];
    expect(callArgs?.[0]).toBe('/api/auth/me');
    const init = callArgs?.[1];
    const headers = init?.headers as Record<string, string> | undefined;
    expect(headers?.['Authorization']).toBe('Bearer jwt-test-token');
  });

  it('parses RFC 7807 ProblemDetails on 400 and 422 responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(
        {
          type: 'https://englishai.local/errors/ssrf-blocked',
          title: 'URL validation failed',
          status: 422,
          detail: 'Loopback IP addresses are not allowed when private URLs are disabled.',
          errors: {
            baseUrl: ['Must resolve to a public IP address.'],
          },
        },
        422,
        'application/problem+json'
      )
    );

    await expect(apiFetch('/api/ai-config', { method: 'PUT', body: {} })).rejects.toMatchObject({
      name: 'ApiError',
      status: 422,
      problem: {
        title: 'URL validation failed',
        status: 422,
        detail: 'Loopback IP addresses are not allowed when private URLs are disabled.',
        errors: {
          baseUrl: ['Must resolve to a public IP address.'],
        },
      },
    });
  });

  it('clears token and notifies unauthorized subscribers on 401', async () => {
    setToken('expired-jwt');
    const onUnauthorized = vi.fn();
    const unsubscribe = subscribeUnauthorized(onUnauthorized);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(
        {
          title: 'Unauthorized',
          status: 401,
          detail: 'Token expired.',
        },
        401,
        'application/problem+json'
      )
    );

    let caught: unknown;
    try {
      await apiFetch('/api/auth/me');
    } catch (err) {
      caught = err;
    } finally {
      unsubscribe();
    }

    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).status).toBe(401);
    expect(getToken()).toBeNull();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('respects skipUnauthorizedHandler on login 401 failure', async () => {
    setToken('existing-token');
    const onUnauthorized = vi.fn();
    const unsubscribe = subscribeUnauthorized(onUnauthorized);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ title: 'Invalid credentials', status: 401 }, 401, 'application/problem+json')
    );

    await expect(
      apiFetch('/api/auth/login', {
        method: 'POST',
        body: { email: 'a@b.com', password: 'wrong' },
        skipUnauthorizedHandler: true,
      })
    ).rejects.toBeInstanceOf(ApiError);

    unsubscribe();
    expect(getToken()).toBe('existing-token');
    expect(onUnauthorized).not.toHaveBeenCalled();
    clearToken();
  });

  it('apiFetchBlob injects Bearer token, returns Blob, and handles ProblemDetails / 401', async () => {
    setToken('media-jwt');
    const audioBytes = new Uint8Array([82, 73, 70, 70]);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(audioBytes, {
        status: 200,
        headers: { 'Content-Type': 'audio/wav' },
      })
    );

    const blob = await apiFetchBlob('/api/media/audio/1234');
    expect(blob.size).toBe(4);
    expect(blob.type).toBe('audio/wav');
    expect(typeof blob.arrayBuffer).toBe('function');
    const headers = fetchSpy.mock.calls[0]?.[1]?.headers as Record<string, string> | undefined;
    expect(headers?.['Authorization']).toBe('Bearer media-jwt');

    const onUnauthorized = vi.fn();
    const unsubscribe = subscribeUnauthorized(onUnauthorized);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ title: 'Unauthorized', status: 401, detail: 'Missing JWT' }, 401, 'application/problem+json')
    );

    await expect(apiFetchBlob('/api/media/audio/1234')).rejects.toBeInstanceOf(ApiError);
    unsubscribe();
    expect(getToken()).toBeNull();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('uploads FormData without overriding Content-Type in practiceApi.evaluateSpeaking', async () => {
    setToken('speaking-jwt');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({
        sessionId: '11111111-1111-1111-1111-111111111111',
        audioAssetId: '22222222-2222-2222-2222-222222222222',
        transcript: 'Hello world',
        scores: {
          grammarAndVocabulary: 4,
          pronunciation: 4,
          discourseCoherence: 4,
          taskCompletion: 4,
          overallBand: 4,
        },
        feedback: 'Clear speech.',
        improvementNotes: ['Vary sentence openings.'],
      })
    );

    const audio = new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'audio/wav' });
    await practiceApi.evaluateSpeaking({
      audio,
      filename: 'reply.wav',
      cefrLevel: 'A2',
      topicId: '33333333-3333-3333-3333-333333333333',
      promptText: 'Describe your weekend.',
    });

    const callInit = fetchSpy.mock.calls[0]?.[1];
    const headers = callInit?.headers as Record<string, string> | undefined;
    expect(headers?.['Authorization']).toBe('Bearer speaking-jwt');
    expect(headers?.['Content-Type']).toBeUndefined();
    expect(callInit?.body).toBeInstanceOf(FormData);
    const formData = callInit?.body as FormData;
    expect(formData.get('cefrLevel')).toBe('A2');
    expect(formData.get('topicId')).toBe('33333333-3333-3333-3333-333333333333');
    expect(formData.get('promptText')).toBe('Describe your weekend.');
    expect(formData.get('audio')).toBeInstanceOf(File);
    clearToken();
  });
});
