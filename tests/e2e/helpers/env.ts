import path from 'path';

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

function stripApiSuffix(value: string): string {
  return value.replace(/\/api$/i, '');
}

function isLocalhostUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '::1';
  } catch {
    return false;
  }
}

const baseUrl = stripTrailingSlash(process.env.E2E_BASE_URL?.trim() || 'http://localhost:3000');
const apiOrigin = stripApiSuffix(stripTrailingSlash(process.env.E2E_API_URL?.trim() || baseUrl));
const healthBaseUrl = stripTrailingSlash(process.env.E2E_HEALTH_URL?.trim() || apiOrigin);
const mockAiUrl = stripTrailingSlash(process.env.E2E_MOCK_AI_URL?.trim() || 'http://mock-ai:8081/v1');
const mockAiHostUrl = stripTrailingSlash(
  process.env.E2E_MOCK_AI_HOST_URL?.trim() ||
    (isLocalhostUrl(mockAiUrl) ? mockAiUrl : 'http://localhost:8081/v1')
);
const repoRoot = path.resolve(
  process.env.E2E_REPO_ROOT?.trim() || path.resolve(__dirname, '..', '..', '..')
);
const browserChannel = process.env.E2E_BROWSER_CHANNEL?.trim() || undefined;

export const env = {
  baseUrl,
  apiOrigin,
  healthBaseUrl,
  mockAiUrl,
  mockAiHostUrl,
  repoRoot,
  browserChannel,
} as const;

export function uniqueId(prefix = 'e2e'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function uniqueEmail(prefix = 'e2e'): string {
  return `${uniqueId(prefix)}@example.test`;
}
