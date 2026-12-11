import type { ProblemDetails } from '../types/common';
import { clearToken, getToken, notifyUnauthorized } from './tokenStorage';

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  skipUnauthorizedHandler?: boolean;
}

export class ApiError extends Error {
  readonly status: number;
  readonly problem: ProblemDetails;

  constructor(status: number, problem: ProblemDetails) {
    super(problem.detail || problem.title || `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.problem = problem;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseErrorsMap(value: unknown): Record<string, string[]> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const result: Record<string, string[]> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (Array.isArray(entry)) {
      const messages = entry.filter((item): item is string => typeof item === 'string');
      if (messages.length > 0) {
        result[key] = messages;
      }
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

export function isProblemDetails(value: unknown): value is ProblemDetails {
  if (!isRecord(value)) {
    return false;
  }
  return typeof value['title'] === 'string' && typeof value['status'] === 'number';
}

function toProblemDetails(
  parsed: unknown,
  status: number,
  statusText: string,
  rawText: string
): ProblemDetails {
  if (isProblemDetails(parsed)) {
    const errors = parseErrorsMap(parsed.errors);
    return {
      title: parsed.title,
      status: parsed.status,
      ...(typeof parsed.type === 'string' ? { type: parsed.type } : {}),
      ...(typeof parsed.detail === 'string' ? { detail: parsed.detail } : {}),
      ...(typeof parsed.traceId === 'string' ? { traceId: parsed.traceId } : {}),
      ...(errors ? { errors } : {}),
    };
  }

  if (isRecord(parsed)) {
    const title = typeof parsed['title'] === 'string' ? parsed['title'] : statusText || 'Request failed';
    const detail = typeof parsed['detail'] === 'string' ? parsed['detail'] : undefined;
    const type = typeof parsed['type'] === 'string' ? parsed['type'] : undefined;
    const traceId = typeof parsed['traceId'] === 'string' ? parsed['traceId'] : undefined;
    const errors = parseErrorsMap(parsed['errors']);
    return {
      title,
      status: typeof parsed['status'] === 'number' ? parsed['status'] : status,
      ...(type ? { type } : {}),
      ...(detail ? { detail } : {}),
      ...(traceId ? { traceId } : {}),
      ...(errors ? { errors } : {}),
    };
  }

  const trimmed = rawText.trim();
  return {
    title: statusText || 'Request failed',
    status,
    ...(trimmed.length > 0 ? { detail: trimmed } : {}),
  };
}

export function resolveApiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const rawBase = typeof import.meta.env.VITE_API_BASE_URL === 'string'
    ? import.meta.env.VITE_API_BASE_URL.trim().replace(/\/+$/, '')
    : '';

  if (!rawBase || rawBase === '/api') {
    return normalizedPath;
  }

  if (normalizedPath.startsWith('/api/') && rawBase.endsWith('/api')) {
    return `${rawBase}${normalizedPath.slice(4)}`;
  }

  return `${rawBase}${normalizedPath}`;
}

export function toProblem(err: unknown, fallbackTitle: string): ProblemDetails {
  if (err instanceof ApiError) {
    return err.problem;
  }
  if (err instanceof Error) {
    return { title: fallbackTitle, status: 500, detail: err.message };
  }
  return { title: fallbackTitle, status: 500 };
}

export async function apiFetch<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json, application/problem+json',
    ...(options.headers ?? {}),
  };

  const token = getToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  let requestBody: BodyInit | undefined;
  if (options.body !== undefined) {
    if (options.body instanceof FormData) {
      requestBody = options.body;
    } else {
      if (!headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }
      requestBody = JSON.stringify(options.body);
    }
  }

  const init: RequestInit = {
    method: options.method ?? 'GET',
    headers,
    ...(requestBody !== undefined ? { body: requestBody } : {}),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  };

  const res = await fetch(resolveApiUrl(path), init);
  const rawText = await res.text();

  let parsed: unknown = null;
  if (rawText.trim().length > 0) {
    try {
      parsed = JSON.parse(rawText) as unknown;
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const problem = toProblemDetails(parsed, res.status, res.statusText, rawText);
    if (res.status === 401 && !options.skipUnauthorizedHandler && Boolean(token)) {
      clearToken();
      notifyUnauthorized();
    }
    throw new ApiError(res.status, problem);
  }

  return parsed as T;
}

export async function apiFetchBlob(path: string, options: ApiRequestOptions = {}): Promise<Blob> {
  const headers: Record<string, string> = {
    Accept: 'audio/*, application/problem+json, */*',
    ...(options.headers ?? {}),
  };

  const token = getToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const init: RequestInit = {
    method: options.method ?? 'GET',
    headers,
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  };

  const res = await fetch(resolveApiUrl(path), init);

  if (!res.ok) {
    const rawText = await res.text();
    let parsed: unknown = null;
    if (rawText.trim().length > 0) {
      try {
        parsed = JSON.parse(rawText) as unknown;
      } catch {
        parsed = null;
      }
    }
    const problem = toProblemDetails(parsed, res.status, res.statusText, rawText);
    if (res.status === 401 && !options.skipUnauthorizedHandler && Boolean(token)) {
      clearToken();
      notifyUnauthorized();
    }
    throw new ApiError(res.status, problem);
  }

  return res.blob();
}
