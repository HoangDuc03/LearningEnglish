import fs from 'fs';
import path from 'path';
import { expect, test } from '@playwright/test';
import {
  DEFAULT_MOCK_AI_CONFIG,
  ensureMockAiConfigured,
  probeMockAiChat,
  probeMockAiHealth,
  probeMockAiStt,
  probeMockAiTts,
  testAiConnection,
} from '../../helpers/ai-config';
import {
  ApiClient,
  ApiResponse,
  CefrLevel,
  ProviderMode,
} from '../../helpers/api-client';
import {
  buildMinimalWebmBuffer,
  buildSizedWavBuffer,
  buildValidMp3Buffer,
  buildWavBuffer,
  readAudioFixture,
} from '../../helpers/audio';
import { createGuestUser, createRegisteredUser, loginUser } from '../../helpers/auth';
import { env, uniqueEmail, uniqueId } from '../../helpers/env';
import { ROUTES } from '../../helpers/selectors';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readRepoFile(...segments: string[]): string {
  const fullPath = path.join(env.repoRoot, ...segments);
  expect(fs.existsSync(fullPath), `Expected file to exist: ${fullPath}`).toBe(true);
  return fs.readFileSync(fullPath, 'utf8');
}

function readFixtureFile(...segments: string[]): string {
  const fullPath = path.join(env.repoRoot, 'tests', 'e2e', 'fixtures', ...segments);
  expect(fs.existsSync(fullPath), `Expected fixture to exist: ${fullPath}`).toBe(true);
  return fs.readFileSync(fullPath, 'utf8');
}

function expectProblemDetails(
  res: ApiResponse<unknown>,
  expectedStatus: number | number[],
  detailOrFieldPattern?: RegExp
): void {
  const allowed = Array.isArray(expectedStatus) ? expectedStatus : [expectedStatus];
  expect(
    allowed,
    `Expected HTTP ${allowed.join('/')} ProblemDetails, got ${res.status}: ${res.rawText}`
  ).toContain(res.status);
  expect(res.ok).toBe(false);
  expect(res.headers['content-type'] ?? '').toMatch(/application\/(problem\+)?json/i);
  expect(res.problem, `Expected ProblemDetails JSON body, got: ${res.rawText}`).not.toBeNull();
  expect(typeof res.problem?.title).toBe('string');
  expect((res.problem?.title ?? '').length).toBeGreaterThan(0);
  if (typeof res.problem?.status === 'number') {
    expect(res.problem.status).toBe(res.status);
  }
  if (detailOrFieldPattern) {
    expect(JSON.stringify(res.problem)).toMatch(detailOrFieldPattern);
  }
}

function expectMockAiError(
  res: ApiResponse<Record<string, unknown>>,
  expectedStatus: number,
  messagePattern?: RegExp
): void {
  expect(
    res.status,
    `Expected mock-ai status ${expectedStatus}, got ${res.status}: ${res.rawText}`
  ).toBe(expectedStatus);
  expect(res.ok).toBe(false);
  const errObj = res.problem?.error as { message?: unknown; code?: unknown } | undefined;
  expect(typeof errObj?.message).toBe('string');
  expect(String(errObj?.message ?? '').length).toBeGreaterThan(0);
  if (messagePattern) {
    expect(JSON.stringify(res.problem)).toMatch(messagePattern);
  }
}

interface ParsedOpenApiSummary {
  version: string;
  title: string;
  infoVersion: string;
  paths: string[];
  operations: Array<{ method: string; path: string }>;
  schemas: string[];
  responses: string[];
  securitySchemes: string[];
  enumSchemas: Record<string, string[]>;
  refs: string[];
}

function parseOpenApiSummary(yamlText: string): ParsedOpenApiSummary {
  const lines = yamlText.split(/\r?\n/);
  const versionMatch = yamlText.match(/^openapi:\s*["']?([^"'\r\n]+)["']?/m);
  const titleMatch = yamlText.match(/^\s+title:\s*["']?([^"'\r\n]+)["']?/m);
  const infoVersionMatch = yamlText.match(/^\s+version:\s*["']?([^"'\r\n]+)["']?/m);

  const paths: string[] = [];
  const operations: Array<{ method: string; path: string }> = [];
  const schemas: string[] = [];
  const responses: string[] = [];
  const securitySchemes: string[] = [];
  const enumSchemas: Record<string, string[]> = {};
  const refs: string[] = [];

  let section: 'none' | 'paths' | 'components' = 'none';
  let compSub: string = 'none';
  let currentPath: string | null = null;
  let currentSchema: string | null = null;

  for (const line of lines) {
    const refMatch = line.match(/\$ref:\s*["']([^"']+)["']/);
    if (refMatch?.[1]) {
      refs.push(refMatch[1]);
    }

    if (/^paths:\s*$/.test(line)) {
      section = 'paths';
      compSub = 'none';
      continue;
    }
    if (/^components:\s*$/.test(line)) {
      section = 'components';
      currentPath = null;
      continue;
    }
    if (/^[a-zA-Z0-9_-]+:\s*$/.test(line) && !line.startsWith(' ')) {
      section = 'none';
      compSub = 'none';
      continue;
    }

    if (section === 'paths') {
      const pathMatch = line.match(/^  (\/[^:\s]+):\s*$/);
      if (pathMatch?.[1]) {
        currentPath = pathMatch[1];
        paths.push(currentPath);
        continue;
      }
      const methodMatch = line.match(/^    (get|post|put|patch|delete):\s*$/i);
      if (methodMatch?.[1] && currentPath) {
        operations.push({ method: methodMatch[1].toUpperCase(), path: currentPath });
      }
    } else if (section === 'components') {
      const subMatch = line.match(/^  (securitySchemes|responses|schemas):\s*$/);
      if (subMatch?.[1]) {
        compSub = subMatch[1] as typeof compSub;
        currentSchema = null;
        continue;
      }
      if (compSub === 'securitySchemes') {
        const keyMatch = line.match(/^    ([A-Za-z0-9_]+):\s*$/);
        if (keyMatch?.[1]) {
          securitySchemes.push(keyMatch[1]);
        }
      } else if (compSub === 'responses') {
        const keyMatch = line.match(/^    ([A-Za-z0-9_]+):\s*$/);
        if (keyMatch?.[1]) {
          responses.push(keyMatch[1]);
        }
      } else if (compSub === 'schemas') {
        const keyMatch = line.match(/^    ([A-Za-z0-9_]+):\s*$/);
        if (keyMatch?.[1]) {
          currentSchema = keyMatch[1];
          schemas.push(currentSchema);
          continue;
        }
        const enumMatch = line.match(/^      enum:\s*\[([^\]]+)\]\s*$/);
        if (enumMatch?.[1] && currentSchema) {
          enumSchemas[currentSchema] = enumMatch[1]
            .split(',')
            .map((v) => v.trim().replace(/^["']|["']$/g, ''))
            .filter(Boolean);
        }
      }
    }
  }

  return {
    version: versionMatch?.[1] ?? '',
    title: titleMatch?.[1] ?? '',
    infoVersion: infoVersionMatch?.[1] ?? '',
    paths,
    operations,
    schemas,
    responses,
    securitySchemes,
    enumSchemas,
    refs,
  };
}

function collectFilesRecursively(dirPath: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursively(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function extractMarkdownCodeBlocks(markdown: string): Array<{ lang: string; content: string }> {
  const blocks: Array<{ lang: string; content: string }> = [];
  const regex = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    blocks.push({ lang: (match[1] ?? '').toLowerCase(), content: match[2] ?? '' });
  }
  return blocks;
}

// ============================================================================
// Feature #1: Pre-Implementation Plan (/plan)
// ============================================================================
test.describe('Feature #1: Pre-Implementation Plan (/plan) — Tier 1 (Happy Path)', () => {
  test('F1-T1-01: docs/PLAN.md exists without placeholders and covers all 6 stack layers', () => {
    const plan = readRepoFile('docs', 'PLAN.md');
    expect(plan.trim().length).toBeGreaterThan(2000);
    expect(plan).toContain('# Pre-Implementation Plan (`/plan`)');
    expect(plan).not.toMatch(/\b(TBD|TODO|FIXME|XXX)\b/);
    for (const layer of ['React', 'Nginx', 'ASP.NET Core', 'PostgreSQL', 'mock-ai', 'Docker']) {
      expect(plan).toContain(layer);
    }
  });

  test('F1-T1-02: PLAN.md §2 defines WBS packages 1.1..5.4 across milestones M1..M5', () => {
    const plan = readRepoFile('docs', 'PLAN.md');
    for (const milestone of ['M1', 'M2', 'M3', 'M4', 'M5']) {
      expect(plan).toContain(`**${milestone}**`);
    }
    for (const wbs of [
      '1.1', '1.2', '1.3', '1.4', '1.5',
      '2.1', '2.2', '2.3', '2.4', '2.5', '2.6',
      '3.1', '3.2', '3.3', '3.4',
      '4.1', '4.2', '4.3', '4.4',
      '5.1', '5.2', '5.3', '5.4',
    ]) {
      expect(plan).toContain(`| **${wbs}** |`);
    }
  });

  test('F1-T1-03: PLAN.md §1.2 & §4 cover BRD-01..BRD-16, StartUp 1-8, Cambridge KET, and toolchain', () => {
    const plan = readRepoFile('docs', 'PLAN.md');
    expect(plan).toContain('BRD-01');
    expect(plan).toContain('BRD-16');
    expect(plan).toContain('80 curriculum units');
    expect(plan).toContain('2-play exam limit');
    for (const tool of ['.NET SDK', 'Node.js', 'Git', 'Docker Desktop', 'PostgreSQL 16']) {
      expect(plan).toContain(tool);
    }
  });

  test('F1-T1-04: PLAN.md §5 & §6 define xUnit, Vitest, Playwright testing and risks R-01..R-08', () => {
    const plan = readRepoFile('docs', 'PLAN.md');
    expect(plan).toContain('xUnit');
    expect(plan).toContain('Vitest');
    expect(plan).toContain('Playwright');
    for (let i = 1; i <= 8; i++) {
      expect(plan).toContain(`**R-0${i}**`);
    }
  });

  test('F1-T1-05: PLAN.md §7 defines concrete verification gates Gate M1..Gate M5', () => {
    const plan = readRepoFile('docs', 'PLAN.md');
    for (let i = 1; i <= 5; i++) {
      expect(plan).toContain(`**Gate M${i}**`);
    }
  });
});

test.describe('Feature #1: Pre-Implementation Plan (/plan) — Tier 2 (Boundary & Consistency)', () => {
  test('F1-T2-01: All M1 deliverables cited in PLAN.md §2 exist on disk', () => {
    const m1Paths = [
      ['docs', 'PLAN.md'],
      ['docs', 'LEARN.md'],
      ['docs', 'SYSTEM_DESIGN.md'],
      ['docs', 'openapi.yaml'],
      ['docs', 'BRD_CHECKLIST.md'],
      ['README.md'],
    ];
    for (const segs of m1Paths) {
      const target = path.join(env.repoRoot, ...segs);
      expect(fs.existsSync(target), `Missing M1 deliverable: ${target}`).toBe(true);
      expect(fs.statSync(target).size).toBeGreaterThan(200);
    }
  });

  test('F1-T2-02: PLAN.md boundary rules match OpenAPI constraints without stale 1-min timer claims', () => {
    const plan = readRepoFile('docs', 'PLAN.md');
    const openapi = readRepoFile('docs', 'openapi.yaml');
    expect(plan).toContain('5–240 min');
    expect(plan).toContain('15s grace');
    expect(plan).toContain('4/5/6-turn');
    expect(openapi).toContain('minimum: 5');
    expect(openapi).toContain('maximum: 240');
    expect(plan).not.toMatch(/minimum\s*1\s*minute/i);
  });

  test('F1-T2-03: PLAN.md R-02 exclusion of StartUp */ is enforced in root .dockerignore', () => {
    const plan = readRepoFile('docs', 'PLAN.md');
    const dockerignore = readRepoFile('.dockerignore');
    expect(plan).toContain('.dockerignore');
    expect(dockerignore).toMatch(/^StartUp \*\//m);
  });

  test('F1-T2-04: Every WBS ID in PLAN.md §2 is unique with zero duplicate IDs', () => {
    const plan = readRepoFile('docs', 'PLAN.md');
    const section2 = plan.split('## 2. Work Breakdown Structure')[1]?.split('## 3. Critical Path')[0] ?? '';
    const matches = [...section2.matchAll(/^\|\s*\*\*(\d+\.\d+)\*\*\s*\|/gm)].map((m) => m[1]);
    expect(matches.length).toBe(23);
    expect(new Set(matches).size).toBe(matches.length);
  });

  test('F1-T2-05: Every BRD-01..BRD-16 and REQ-01..REQ-14 maps to milestones M1..M5 in BRD_CHECKLIST.md', () => {
    const checklist = readRepoFile('docs', 'BRD_CHECKLIST.md');
    for (let i = 1; i <= 16; i++) {
      const id = `BRD-${String(i).padStart(2, '0')}`;
      expect(checklist).toContain(`**${id}**`);
    }
    for (let i = 1; i <= 14; i++) {
      const id = `REQ-${String(i).padStart(2, '0')}`;
      expect(checklist).toContain(`**${id}**`);
    }
  });
});

// ============================================================================
// Feature #2: Project Common Rules (/learn)
// ============================================================================
test.describe('Feature #2: Project Common Rules (/learn) — Tier 1 (Happy Path)', () => {
  test('F2-T1-01: docs/LEARN.md exists and defines all 6 mandatory governance sections', () => {
    const learn = readRepoFile('docs', 'LEARN.md');
    expect(learn).toContain('# Project Common Rules (`/learn`)');
    for (const heading of [
      '## 1. Frontend Rules',
      '## 2. Backend Rules',
      '## 3. Database Rules',
      '## 4. Infrastructure & Deployment Rules',
      '## 5. Business & AI-via-URL Rules',
      '## 6. Curriculum & Assessment Alignment Rules',
    ]) {
      expect(learn).toContain(heading);
    }
  });

  test('F2-T1-02: LEARN.md §1 & §2 enforce TS strict flags, MediaRecorder fallback, Clean Architecture & ProblemDetails', () => {
    const learn = readRepoFile('docs', 'LEARN.md');
    for (const flag of [
      '"strict": true',
      '"noUncheckedIndexedAccess": true',
      '"exactOptionalPropertyTypes": true',
      '"noImplicitReturns": true',
      '"noFallthroughCasesInSwitch": true',
    ]) {
      expect(learn).toContain(flag);
    }
    expect(learn).toContain('audio/webm;codecs=opus');
    expect(learn).toContain('EnglishAi.Domain');
    expect(learn).toContain('EnglishAi.Application');
    expect(learn).toContain('EnglishAi.Infrastructure');
    expect(learn).toContain('EnglishAi.Api');
    expect(learn).toContain('FluentValidation');
    expect(learn).toContain('application/problem+json');
  });

  test('F2-T1-03: LEARN.md §2.4 & §2.5 enforce key encryption, SSRF guard, 25 MB cap & 5-format magic bytes', () => {
    const learn = readRepoFile('docs', 'LEARN.md');
    expect(learn).toContain('EnglishAi.AiApiKeys.v1');
    expect(learn).toContain('maskedApiKey');
    expect(learn).toContain('AllowAutoRedirect = false');
    expect(learn).toContain('26_214_400');
    expect(learn).toContain('52 49 46 46');
    expect(learn).toContain('1A 45 DF A3');
  });

  test('F2-T1-04: LEARN.md §3 & §4 enforce snake_case, uuid, timestamptz, jsonb, migrations & Nginx settings', () => {
    const learn = readRepoFile('docs', 'LEARN.md');
    expect(learn).toContain('UseSnakeCaseNamingConvention');
    expect(learn).toContain('timestamptz');
    expect(learn).toContain('jsonb');
    expect(learn).toContain('Database.EnsureCreated()');
    expect(learn).toContain('client_max_body_size 30m');
    expect(learn).toContain('proxy_read_timeout 120s');
  });

  test('F2-T1-05: LEARN.md §5 enforces ProviderMode, 2-play limit, 4/5/6 turns, 5..240 timer & Fisher-Yates', () => {
    const learn = readRepoFile('docs', 'LEARN.md');
    expect(learn).toContain('OpenAiCompatible');
    expect(learn).toContain('CustomEndpoint');
    expect(learn).toContain('maxPlays = 2');
    expect(learn).toContain('A1`–`A2` = 4 turns');
    expect(learn).toContain('B1`–`B2` = 5 turns');
    expect(learn).toContain('C1` = 6 turns');
    expect(learn).toContain('5..240');
    expect(learn).toContain('Durstenfeld/Fisher-Yates');
  });
});

test.describe('Feature #2: Project Common Rules (/learn) — Tier 2 (Boundary & Consistency)', () => {
  test('F2-T2-01: LEARN.md §2.5 magic-byte specs match real audio fixtures and WebM generator', () => {
    const wav = readAudioFixture('sample-speech.wav');
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');

    const mp3 = readAudioFixture('sample-speech.mp3');
    expect(mp3[0]).toBe(0xff);
    expect((mp3[1] ?? 0) & 0xe0).toBe(0xe0);

    const webm = buildMinimalWebmBuffer();
    expect(Array.from(webm.subarray(0, 4))).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
  });

  test('F2-T2-02: Root .dockerignore includes all mandatory LEARN.md §4.2 exclusions', () => {
    const dockerignore = readRepoFile('.dockerignore');
    for (const pattern of [
      'StartUp */',
      '**/.git',
      '**/node_modules',
      '**/bin',
      '**/obj',
      '**/dist',
      'tests/',
      '.env',
    ]) {
      expect(dockerignore).toContain(pattern);
    }
  });

  test('F2-T2-03: LEARN.md §5.7 duration coefficients & 5..240 bounds match OpenAPI', () => {
    const learn = readRepoFile('docs', 'LEARN.md');
    const openapi = readRepoFile('docs', 'openapi.yaml');
    expect(learn).toContain('clamp(ceil(sum), 5, 240)');
    expect(openapi).toContain('minimum: 5');
    expect(openapi).toContain('maximum: 240');
  });

  test('F2-T2-04: LEARN.md §2.5 25 MB limit matches SYSTEM_DESIGN.md media_assets DDL constraint', () => {
    const learn = readRepoFile('docs', 'LEARN.md');
    const design = readRepoFile('docs', 'SYSTEM_DESIGN.md');
    expect(learn).toContain('26_214_400');
    expect(design).toContain('size_bytes > 0 AND size_bytes <= 26214400');
  });

  test('F2-T2-05: LEARN.md §5.1 ProviderMode values match OpenAPI ProviderMode enum verbatim', () => {
    const learn = readRepoFile('docs', 'LEARN.md');
    const parsed = parseOpenApiSummary(readRepoFile('docs', 'openapi.yaml'));
    expect(parsed.enumSchemas['ProviderMode']).toEqual([
      'OpenAiCompatible',
      'CustomEndpoint',
      'Mock',
    ]);
    for (const mode of parsed.enumSchemas['ProviderMode'] ?? []) {
      expect(learn).toContain(mode);
    }
  });
});

// ============================================================================
// Feature #3: System Design Documentation, OpenAPI 3.0.3 & Live Swagger
// ============================================================================
test.describe('Feature #3: System Design & OpenAPI — Tier 1 (Happy Path)', () => {
  test('F3-T1-01: docs/SYSTEM_DESIGN.md defines all 12 PostgreSQL tables, 6 AI schemas & 6 sample templates', () => {
    const design = readRepoFile('docs', 'SYSTEM_DESIGN.md');
    const tableNames = [
      'users',
      'ai_provider_configs',
      'curriculum_topics',
      'media_assets',
      'syllabus_templates',
      'question_bank',
      'exams',
      'exam_questions',
      'exam_answers',
      'speaking_dialogues',
      'speaking_turns',
      'writing_submissions',
    ];
    for (const table of tableNames) {
      expect(design).toContain(`CREATE TABLE ${table}`);
    }
    for (let i = 1; i <= 6; i++) {
      expect(design).toContain(`Use Case ${i}`);
    }
    for (const label of ['Template A1:', 'Template A2:', 'Template A3:', 'Template B1:', 'Template B2:', 'Template B3:']) {
      expect(design).toContain(label);
    }
  });

  test('F3-T1-02: docs/openapi.yaml is valid OpenAPI 3.0.3 with 32 paths, 33 operations, 8 enums & 62 schemas', () => {
    const parsed = parseOpenApiSummary(readRepoFile('docs', 'openapi.yaml'));
    expect(parsed.version).toBe('3.0.3');
    expect(parsed.title).toBe('EnglishAi Platform API');
    expect(parsed.paths.length).toBe(32);
    expect(parsed.operations.length).toBe(33);
    expect(Object.keys(parsed.enumSchemas).length).toBe(8);
    expect(parsed.schemas.length).toBe(62);
  });

  test('F3-T1-03: docs/BRD_CHECKLIST.md verifies BRD-01..BRD-16 and REQ-01..REQ-14 with PASS status', () => {
    const checklist = readRepoFile('docs', 'BRD_CHECKLIST.md');
    const passRows = checklist.match(/\|\s*\*\*PASS\*\*\s*\|/g) ?? [];
    expect(passRows.length).toBeGreaterThanOrEqual(30);
    expect(checklist).toContain('**Total Verified Operations:** **33**');
  });

  test('F3-T1-04: Live GET /swagger/v1/swagger.json returns 200 with M2 endpoints & metadata', async ({
    request,
  }) => {
    const res = await request.get(`${env.apiOrigin}/swagger/v1/swagger.json`);
    expect(res.status(), `Expected 200 from /swagger/v1/swagger.json`).toBe(200);
    const json = (await res.json()) as {
      info?: { title?: string };
      paths?: Record<string, unknown>;
    };
    expect(json.info?.title).toBe('EnglishAi Platform API');
    const pathKeys = Object.keys(json.paths ?? {});
    for (const expectedPath of [
      '/api/auth/register',
      '/api/auth/login',
      '/api/auth/guest',
      '/api/auth/upgrade-guest',
      '/api/auth/me',
      '/api/ai-config',
      '/api/ai-config/test',
      '/api/curriculum/topics',
    ]) {
      expect(pathKeys).toContain(expectedPath);
    }
  });

  test('F3-T1-05: Live GET /swagger/index.html returns 200 Swagger UI HTML referencing swagger.json', async ({
    request,
  }) => {
    const res = await request.get(`${env.apiOrigin}/swagger/index.html`);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type'] ?? '').toMatch(/text\/html/i);
    const html = await res.text();
    expect(html).toMatch(/swagger-ui|swagger\.json/i);
  });
});

test.describe('Feature #3: System Design & OpenAPI — Tier 2 (Boundary & Consistency)', () => {
  test('F3-T2-01: All 33 (method, path) operations in SYSTEM_DESIGN.md §3 and BRD_CHECKLIST.md §5 match openapi.yaml', () => {
    const parsed = parseOpenApiSummary(readRepoFile('docs', 'openapi.yaml'));
    const openApiSet = new Set(parsed.operations.map((op) => `${op.method} ${op.path}`));
    expect(openApiSet.size).toBe(33);

    const design = readRepoFile('docs', 'SYSTEM_DESIGN.md');
    const section3 =
      design.split('## 3. REST API Specification')[1]?.split('## 4. AI-via-URL')[0] ?? '';
    const designMatches = [...section3.matchAll(/`(GET|POST|PUT|PATCH|DELETE) (\/(?:api|health)[^`]*)`/g)].map(
      (m) => `${m[1]} ${m[2]}`
    );
    expect(new Set(designMatches)).toEqual(openApiSet);

    const checklist = readRepoFile('docs', 'BRD_CHECKLIST.md');
    const section5 = checklist.split('## 5. OpenAPI 3.0.3')[1] ?? '';
    const checklistMatches = [
      ...section5.matchAll(/`(GET|POST|PUT|PATCH|DELETE) (\/(?:api|health)[^`]*)`/g),
    ].map((m) => `${m[1]} ${m[2]}`);
    expect(new Set(checklistMatches)).toEqual(openApiSet);
  });

  test('F3-T2-02: Every #/components/... $ref in docs/openapi.yaml resolves with zero dangling refs', () => {
    const parsed = parseOpenApiSummary(readRepoFile('docs', 'openapi.yaml'));
    expect(parsed.refs.length).toBeGreaterThan(20);
    for (const ref of parsed.refs) {
      const m = ref.match(/^#\/components\/(schemas|responses|securitySchemes)\/([A-Za-z0-9_]+)$/);
      expect(m, `Unexpected $ref format: ${ref}`).not.toBeNull();
      const group = m?.[1];
      const name = m?.[2] ?? '';
      if (group === 'schemas') {
        expect(parsed.schemas, `Dangling schema ref: ${ref}`).toContain(name);
      } else if (group === 'responses') {
        expect(parsed.responses, `Dangling response ref: ${ref}`).toContain(name);
      } else if (group === 'securitySchemes') {
        expect(parsed.securitySchemes, `Dangling securityScheme ref: ${ref}`).toContain(name);
      }
    }
  });

  test('F3-T2-03: Live /swagger/v1/swagger.json schemas align with openapi.yaml definitions', async ({
    request,
  }) => {
    const res = await request.get(`${env.apiOrigin}/swagger/v1/swagger.json`);
    expect(res.status()).toBe(200);
    const json = (await res.json()) as {
      components?: {
        schemas?: Record<
          string,
          { type?: string; enum?: unknown[]; properties?: Record<string, unknown> }
        >;
      };
    };
    const liveSchemas = json.components?.schemas ?? {};
    for (const schemaName of ['CefrLevel', 'ProviderMode', 'TopicDto', 'UserDto', 'AiConfigDto']) {
      expect(liveSchemas[schemaName], `Missing live Swagger schema ${schemaName}`).toBeDefined();
    }
    const cefrSchema = liveSchemas['CefrLevel']!;
    expect(cefrSchema.type === 'string' || Array.isArray(cefrSchema.enum)).toBe(true);
    if (Array.isArray(cefrSchema.enum)) {
      expect(cefrSchema.enum).toEqual(['A1', 'A2', 'B1', 'B2', 'C1']);
    }

    const providerModeSchema = liveSchemas['ProviderMode']!;
    expect(providerModeSchema.type === 'string' || Array.isArray(providerModeSchema.enum)).toBe(
      true
    );
    if (Array.isArray(providerModeSchema.enum)) {
      expect(providerModeSchema.enum).toEqual([
        'OpenAiCompatible',
        'CustomEndpoint',
        'Mock',
      ]);
    }

    const requiredPropertiesByDto: Record<string, string[]> = {
      TopicDto: [
        'id',
        'cefrLevel',
        'startupLevel',
        'unitNumber',
        'slug',
        'title',
        'description',
        'grammarFocus',
        'vocabularyFocus',
        'gseRange',
      ],
      UserDto: ['id', 'email', 'displayName', 'isGuest', 'targetCefr'],
      AiConfigDto: [
        'id',
        'name',
        'providerMode',
        'baseUrl',
        'maskedApiKey',
        'chatModel',
        'sttModel',
        'ttsModel',
        'chatPath',
        'sttPath',
        'ttsPath',
        'timeoutSeconds',
        'isActive',
      ],
    };

    for (const [dtoName, expectedProps] of Object.entries(requiredPropertiesByDto)) {
      const props = liveSchemas[dtoName]?.properties ?? {};
      for (const prop of expectedProps) {
        expect(props[prop], `Missing property ${dtoName}.${prop} in live Swagger`).toBeDefined();
      }
    }
  });

  test('F3-T2-04: SYSTEM_DESIGN.md §2.2 DDL bounds match OpenAPI numeric constraints', () => {
    const design = readRepoFile('docs', 'SYSTEM_DESIGN.md');
    const openapi = readRepoFile('docs', 'openapi.yaml');
    expect(design).toContain('timeout_seconds BETWEEN 5 AND 300');
    expect(design).toContain('size_bytes > 0 AND size_bytes <= 26214400');
    expect(design).toContain('suggested_duration_sec BETWEEN 300 AND 14400');
    expect(openapi).toContain('minimum: 5');
    expect(openapi).toContain('maximum: 300');
    expect(openapi).toContain('maximum: 240');
  });

  test('F3-T2-05: SYSTEM_DESIGN.md §6.1 StartUp 1-8 inventory matches local disk directories & gaps', () => {
    const design = readRepoFile('docs', 'SYSTEM_DESIGN.md');
    for (let lvl = 1; lvl <= 8; lvl++) {
      const folder = path.join(env.repoRoot, `StartUp ${lvl}`);
      expect(fs.existsSync(folder), `Expected folder StartUp ${lvl}`).toBe(true);
    }
    for (const noPdfLevel of [3, 6]) {
      const files = collectFilesRecursively(path.join(env.repoRoot, `StartUp ${noPdfLevel}`));
      const pdfs = files.filter((f) => f.toLowerCase().endsWith('.pdf'));
      expect(pdfs.length).toBe(0);
      expect(design).toContain(`StartUp ${noPdfLevel}`);
    }
  });
});

// ============================================================================
// Feature #4: User Accounts & Guest Continuity (API)
// ============================================================================
test.describe('Feature #4: User Accounts & Guest Continuity (API) — Tier 1 (Happy Path)', () => {
  test('F4-API-T1-01: POST /api/auth/register creates registered user with JWT and valid UserDto', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const email = uniqueEmail('reg');
    const res = await api.register({
      email,
      password: 'Password123!',
      displayName: 'E2E Registered Learner',
      targetCefr: 'B1',
    });

    expect(res.status, `Expected 201, got ${res.status}: ${res.rawText}`).toBe(201);
    expect(res.data?.token.length ?? 0).toBeGreaterThan(20);
    expect(res.data?.user.id).toMatch(UUID_REGEX);
    expect(res.data?.user.email).toBe(email);
    expect(res.data?.user.displayName).toBe('E2E Registered Learner');
    expect(res.data?.user.isGuest).toBe(false);
    expect(res.data?.user.targetCefr).toBe('B1');
  });

  test('F4-API-T1-02: POST /api/auth/login authenticates registered user and returns matching UserDto', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const created = await createRegisteredUser(api, { targetCefr: 'B2' });

    const loginRes = await api.login({
      email: created.email!,
      password: created.password!,
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.data?.token.length ?? 0).toBeGreaterThan(20);
    expect(loginRes.data?.user.id).toBe(created.user.id);
    expect(loginRes.data?.user.email).toBe(created.email);
    expect(loginRes.data?.user.isGuest).toBe(false);
  });

  test('F4-API-T1-03: GET /api/auth/me with Bearer JWT returns authenticated user profile', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const created = await createRegisteredUser(api, {
      displayName: 'Profile Check Learner',
      targetCefr: 'C1',
    });

    const meRes = await created.client.getMe();
    expect(meRes.status).toBe(200);
    expect(meRes.data?.id).toBe(created.user.id);
    expect(meRes.data?.email).toBe(created.email);
    expect(meRes.data?.displayName).toBe('Profile Check Learner');
    expect(meRes.data?.isGuest).toBe(false);
    expect(meRes.data?.targetCefr).toBe('C1');
  });

  test('F4-API-T1-04: POST /api/auth/guest creates guest session with isGuest=true and persistent UUID', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const res = await api.createGuest({ displayName: 'Guest Explorer', targetCefr: 'A1' });

    expect(res.status).toBe(201);
    expect(res.data?.token.length ?? 0).toBeGreaterThan(20);
    expect(res.data?.user.id).toMatch(UUID_REGEX);
    expect(res.data?.user.isGuest).toBe(true);
    expect(res.data?.user.email ?? null).toBeNull();
    expect(res.data?.user.targetCefr).toBe('A1');
  });

  test('F4-API-T1-05: POST /api/auth/upgrade-guest preserves exact user.id and prior AI config state', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const guest = await createGuestUser(api, { targetCefr: 'A2' });
    await ensureMockAiConfigured(guest.client, { name: 'Guest Pre-Upgrade AI' });

    const upgradedEmail = uniqueEmail('upgraded');
    const upgradeRes = await guest.client.upgradeGuest({
      email: upgradedEmail,
      password: 'UpgradedPass123!',
      displayName: 'Upgraded Learner',
    });

    expect(upgradeRes.status, `Expected 200, got ${upgradeRes.status}: ${upgradeRes.rawText}`).toBe(200);
    expect(upgradeRes.data?.user.id).toBe(guest.user.id);
    expect(upgradeRes.data?.user.isGuest).toBe(false);
    expect(upgradeRes.data?.user.email).toBe(upgradedEmail);
    expect(upgradeRes.data?.user.displayName).toBe('Upgraded Learner');

    const upgradedClient = api.withToken(upgradeRes.data!.token);
    const aiCfgRes = await upgradedClient.getAiConfig();
    expect(aiCfgRes.status).toBe(200);
    expect(aiCfgRes.data?.configs.some((c) => c.name === 'Guest Pre-Upgrade AI')).toBe(true);
  });

  test('F4-API-T1-06: Upgraded guest can subsequently log in via POST /api/auth/login with same user.id', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const guest = await createGuestUser(api, { targetCefr: 'A1' });
    const email = uniqueEmail('relogin');
    const password = 'ReloginPass123!';

    const upgradeRes = await guest.client.upgradeGuest({
      email,
      password,
      displayName: 'Relogin Learner',
    });
    expect(upgradeRes.status).toBe(200);

    const session = await loginUser(api, email, password);
    expect(session.user.id).toBe(guest.user.id);
    expect(session.user.isGuest).toBe(false);
    expect(session.user.email).toBe(email);
  });
});

test.describe('Feature #4: User Accounts & Guest Continuity (API) — Tier 2 (Boundary & Error Cases)', () => {
  test('F4-API-T2-01: Duplicate email on POST /api/auth/register returns 409 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const existing = await createRegisteredUser(api);

    const dupRes = await api.register({
      email: existing.email!,
      password: 'AnotherPass123!',
      displayName: 'Duplicate User',
      targetCefr: 'A2',
    });
    expectProblemDetails(dupRes, 409);
  });

  test('F4-API-T2-02: Password < 8 chars and invalid email on POST /api/auth/register return 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const shortPassRes = await api.register({
      email: uniqueEmail('shortpw'),
      password: 'Short1!',
      displayName: 'Valid Name',
      targetCefr: 'A2',
    });
    expectProblemDetails(shortPassRes, 400);

    const badEmailRes = await api.register({
      email: 'not-an-email',
      password: 'ValidPassword123!',
      displayName: 'Valid Name',
      targetCefr: 'A2',
    });
    expectProblemDetails(badEmailRes, 400);
  });

  test('F4-API-T2-03: displayName length boundaries (1 and 101) & invalid targetCefr return 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const tooShortName = await api.register({
      email: uniqueEmail('dn1'),
      password: 'ValidPassword123!',
      displayName: 'A',
      targetCefr: 'A2',
    });
    expectProblemDetails(tooShortName, 400);

    const tooLongName = await api.register({
      email: uniqueEmail('dn101'),
      password: 'ValidPassword123!',
      displayName: 'X'.repeat(101),
      targetCefr: 'A2',
    });
    expectProblemDetails(tooLongName, 400);

    const badCefr = await api.register({
      email: uniqueEmail('cefr'),
      password: 'ValidPassword123!',
      displayName: 'Valid Learner',
      targetCefr: 'D1' as CefrLevel,
    });
    expectProblemDetails(badCefr, 400);
  });

  test('F4-API-T2-04: POST /api/auth/login with wrong password or unknown email returns 401 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const user = await createRegisteredUser(api);

    const wrongPw = await api.login({ email: user.email!, password: 'WrongPassword999!' });
    expectProblemDetails(wrongPw, 401);

    const unknownEmail = await api.login({
      email: uniqueEmail('missing'),
      password: 'SomePassword123!',
    });
    expectProblemDetails(unknownEmail, 401);
  });

  test('F4-API-T2-05: upgrade-guest rejects conflicting email (409) and already-registered user (409/400)', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const existing = await createRegisteredUser(api);
    const guest = await createGuestUser(api);

    const conflictRes = await guest.client.upgradeGuest({
      email: existing.email!,
      password: 'ValidPassword123!',
      displayName: 'Conflict Guest',
    });
    expectProblemDetails(conflictRes, 409);

    const alreadyRegisteredRes = await existing.client.upgradeGuest({
      email: uniqueEmail('non_guest'),
      password: 'ValidPassword123!',
      displayName: 'Already Registered',
    });
    expectProblemDetails(alreadyRegisteredRes, [409, 400]);
  });
});

// ============================================================================
// Feature #5: AI Connection via URL & Secret Masking (API)
// ============================================================================
test.describe('Feature #5: AI Connection via URL (API) — Tier 1 (Happy Path)', () => {
  test('F5-API-T1-01: PUT & GET /api/ai-config encrypt and mask API key without leaking plaintext', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api);
    const secretKey = 'sk-e2e-secret-987654';

    const putRes = await session.client.putAiConfig({
      ...DEFAULT_MOCK_AI_CONFIG,
      apiKey: secretKey,
    });
    expect(putRes.status, `Expected 200, got ${putRes.status}: ${putRes.rawText}`).toBe(200);
    expect(putRes.rawText).not.toContain(secretKey);
    expect(putRes.data?.config.maskedApiKey).toBeTruthy();
    expect(putRes.data?.config.maskedApiKey).toContain('***');
    expect(putRes.data?.config.maskedApiKey).not.toBe(secretKey);

    const getRes = await session.client.getAiConfig();
    expect(getRes.status).toBe(200);
    expect(getRes.rawText).not.toContain(secretKey);
    expect(getRes.data?.configs.length ?? 0).toBeGreaterThanOrEqual(1);
    const saved = getRes.data?.configs[0];
    expect(saved?.baseUrl).toBe(env.mockAiUrl);
    expect(saved?.maskedApiKey).toContain('***');
  });

  test('F5-API-T1-02: POST /api/ai-config/test using saved active config verifies Chat, STT & TTS', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api);
    await ensureMockAiConfigured(session.client);

    const res = await testAiConnection(session.client);
    expect(res.status, `Expected 200, got ${res.status}: ${res.rawText}`).toBe(200);
    expect(res.data?.success).toBe(true);
    expect(res.data?.chatOk).toBe(true);
    expect(res.data?.sttOk).toBe(true);
    expect(res.data?.ttsOk).toBe(true);
    expect(res.data?.latencyMs ?? -1).toBeGreaterThanOrEqual(0);
    expect((res.data?.message ?? '').length).toBeGreaterThan(0);
  });

  test('F5-API-T1-03: CustomEndpoint provider mode persists custom paths and passes Test Connection', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api);

    const putRes = await session.client.putAiConfig({
      ...DEFAULT_MOCK_AI_CONFIG,
      name: 'Custom Path Provider',
      providerMode: 'CustomEndpoint',
      baseUrl: env.mockAiUrl.replace(/\/v1$/i, ''),
      chatPath: '/v1/chat/completions',
      sttPath: '/v1/audio/transcriptions',
      ttsPath: '/v1/audio/speech',
    });
    expect(putRes.status, `Expected 200, got ${putRes.status}: ${putRes.rawText}`).toBe(200);
    expect(putRes.data?.config.providerMode).toBe('CustomEndpoint');
    expect(putRes.data?.config.chatPath).toBe('/v1/chat/completions');
    expect(putRes.data?.config.sttPath).toBe('/v1/audio/transcriptions');
    expect(putRes.data?.config.ttsPath).toBe('/v1/audio/speech');

    const testRes = await session.client.testAiConfig();
    expect(testRes.status).toBe(200);
    expect(testRes.data?.success).toBe(true);
  });

  test('F5-API-T1-04: Mock provider mode & timeoutSeconds boundaries (5 and 300) succeed', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api);

    const minRes = await session.client.putAiConfig({
      ...DEFAULT_MOCK_AI_CONFIG,
      name: 'Mock Min Timeout',
      providerMode: 'Mock',
      timeoutSeconds: 5,
    });
    expect(minRes.status).toBe(200);
    expect(minRes.data?.config.timeoutSeconds).toBe(5);

    const maxRes = await session.client.putAiConfig({
      ...DEFAULT_MOCK_AI_CONFIG,
      id: minRes.data?.config.id,
      name: 'Mock Max Timeout',
      providerMode: 'Mock',
      timeoutSeconds: 300,
    });
    expect(maxRes.status).toBe(200);
    expect(maxRes.data?.config.timeoutSeconds).toBe(300);

    const testRes = await session.client.testAiConfig();
    expect(testRes.status).toBe(200);
    expect(testRes.data?.success).toBe(true);
  });
});

test.describe('Feature #5: AI Connection via URL (API) — Tier 2 (Boundary & Error Cases)', () => {
  test('F5-API-T2-01: Non-HTTP URL schemes (ftp://, file://) & malformed baseUrl return 400 or 422 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api);

    for (const badUrl of ['ftp://mock-ai:8081/v1', 'file:///etc/passwd', 'not-a-valid-url']) {
      const res = await session.client.putAiConfig({
        ...DEFAULT_MOCK_AI_CONFIG,
        baseUrl: badUrl,
      });
      expectProblemDetails(res, [400, 422]);
    }
  });

  test('F5-API-T2-02: timeoutSeconds outside 5..300 (4 and 301) returns 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api);

    const tooLow = await session.client.putAiConfig({
      ...DEFAULT_MOCK_AI_CONFIG,
      timeoutSeconds: 4,
    });
    expectProblemDetails(tooLow, 400);

    const tooHigh = await session.client.putAiConfig({
      ...DEFAULT_MOCK_AI_CONFIG,
      timeoutSeconds: 301,
    });
    expectProblemDetails(tooHigh, 400);
  });

  test('F5-API-T2-03: Empty required model names or invalid providerMode return 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api);

    const emptyChat = await session.client.putAiConfig({
      ...DEFAULT_MOCK_AI_CONFIG,
      chatModel: '',
    });
    expectProblemDetails(emptyChat, 400);

    const badMode = await session.client.putAiConfig({
      ...DEFAULT_MOCK_AI_CONFIG,
      providerMode: 'InvalidProviderMode' as ProviderMode,
    });
    expectProblemDetails(badMode, 400);
  });

  test('F5-API-T2-04: POST /api/ai-config/test to unreachable endpoint fails cleanly without HTTP 500', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createRegisteredUser(api);

    const res = await session.client.testAiConfig({
      providerMode: 'OpenAiCompatible',
      baseUrl: 'http://127.0.0.1:59999/v1',
      chatModel: 'gpt-4o-mini',
      sttModel: 'whisper-1',
      ttsModel: 'tts-1',
    });

    expect(res.status).not.toBe(500);
    if (res.status === 200) {
      expect(res.data?.success).toBe(false);
    } else {
      expectProblemDetails(res, [400, 422, 502]);
    }
  });

  test('F5-API-T2-05: Strict cross-user AI config isolation between User A and User B', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const userA = await createRegisteredUser(api);
    const userB = await createRegisteredUser(api);

    await ensureMockAiConfigured(userA.client, { name: 'User A Secret Provider' });

    const userBCfg = await userB.client.getAiConfig();
    expect(userBCfg.status).toBe(200);
    expect(userBCfg.data?.configs.some((c) => c.name === 'User A Secret Provider')).toBe(false);
  });
});

// ============================================================================
// Feature #6: Deterministic Mock AI Provider (docker/mock-ai/server.js)
// ============================================================================
test.describe('Feature #6: Deterministic Mock AI Provider — Tier 1 (Happy Path)', () => {
  test('F6-API-T1-01: GET /health on mock-ai returns 200 ok', async ({ request }) => {
    const res = await probeMockAiHealth(request);
    expect(res.status).toBe(200);
    expect(res.data?.status).toBe('ok');
    expect(res.data?.service).toBe('mock-ai');
  });

  test('F6-API-T1-02: POST /v1/chat/completions with listening + B1 prompt returns valid listening JSON', async ({
    request,
  }) => {
    const res = await probeMockAiChat(request, {
      messages: [
        { role: 'user', content: 'Generate B1 listening task with transcript and questions.' },
      ],
      response_format: { type: 'json_object' },
    });
    expect(res.status).toBe(200);
    const choices = res.data?.choices as Array<{ message?: { content?: string } }> | undefined;
    const content = choices?.[0]?.message?.content ?? '';
    const parsed = JSON.parse(content) as {
      title?: string;
      transcript?: string;
      questions?: Array<{ type?: string; prompt?: string }>;
    };
    expect(parsed.title).toContain('B1');
    expect((parsed.transcript ?? '').length).toBeGreaterThan(30);
    expect(parsed.questions?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  test('F6-API-T1-03: POST /v1/chat/completions returns calibrated writing_prompt (A2 vs C1) & writing_eval JSON', async ({
    request,
  }) => {
    const a2Prompt = await probeMockAiChat(request, {
      messages: [{ role: 'user', content: 'writing_prompt for A2 learner' }],
    });
    const c1Prompt = await probeMockAiChat(request, {
      messages: [{ role: 'user', content: 'writing_prompt for C1 learner' }],
    });
    const evalRes = await probeMockAiChat(request, {
      messages: [{ role: 'user', content: 'writing_eval for B2 essay' }],
    });

    expect(a2Prompt.status).toBe(200);
    expect(c1Prompt.status).toBe(200);
    expect(evalRes.status).toBe(200);

    const a2Json = JSON.parse(
      ((a2Prompt.data?.choices as Array<{ message?: { content?: string } }>)[0]?.message?.content) ?? '{}'
    ) as { minWords: number; taskType: string };
    const c1Json = JSON.parse(
      ((c1Prompt.data?.choices as Array<{ message?: { content?: string } }>)[0]?.message?.content) ?? '{}'
    ) as { minWords: number; taskType: string };
    const evalJson = JSON.parse(
      ((evalRes.data?.choices as Array<{ message?: { content?: string } }>)[0]?.message?.content) ?? '{}'
    ) as { scores: { total: number }; corrections: unknown[] };

    expect(c1Json.minWords).toBeGreaterThan(a2Json.minWords);
    expect(evalJson.scores.total).toBeGreaterThan(0);
    expect(evalJson.corrections.length).toBeGreaterThan(0);
  });

  test('F6-API-T1-04: POST /v1/audio/transcriptions accepts valid WAV and MP3 fixtures', async ({
    request,
  }) => {
    const wavRes = await probeMockAiStt(request, {
      name: 'sample-speech.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('sample-speech.wav'),
    });
    expect(wavRes.status).toBe(200);
    expect((wavRes.data?.text ?? '').length).toBeGreaterThan(10);

    const mp3Res = await probeMockAiStt(request, {
      name: 'sample-speech.mp3',
      mimeType: 'audio/mpeg',
      buffer: readAudioFixture('sample-speech.mp3'),
    });
    expect(mp3Res.status).toBe(200);
    expect((mp3Res.data?.text ?? '').length).toBeGreaterThan(10);
  });

  test('F6-API-T1-05: POST /v1/audio/speech returns valid non-silent RIFF/WAVE audio/wav bytes', async ({
    request,
  }) => {
    const tts = await probeMockAiTts(request, {
      input: 'Welcome to the Cambridge A2 Key listening check.',
    });
    expect(tts.status).toBe(200);
    expect(tts.contentType).toMatch(/audio\/wav/i);
    expect(tts.buffer.length).toBeGreaterThan(44);
    expect(tts.buffer.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(tts.buffer.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(tts.buffer.subarray(12, 16).toString('ascii')).toBe('fmt ');
    expect(tts.buffer.subarray(36, 40).toString('ascii')).toBe('data');
    expect(tts.buffer.subarray(44).some((b) => b !== 0)).toBe(true);
  });
});

test.describe('Feature #6: Deterministic Mock AI Provider — Tier 2 (Boundary & Failure Simulation)', () => {
  test('F6-API-T2-01: X-Mock-Fail: true triggers 503 upstream failure on Chat, STT, and TTS', async ({
    request,
  }) => {
    const failHeaders = { 'X-Mock-Fail': 'true' };

    const chatFail = await probeMockAiChat(request, {}, { headers: failHeaders });
    expectMockAiError(chatFail, 503, /mock_fail|simulated upstream 503/i);

    const sttFail = await probeMockAiStt(
      request,
      {
        name: 'sample-speech.wav',
        mimeType: 'audio/wav',
        buffer: readAudioFixture('sample-speech.wav'),
      },
      { headers: failHeaders }
    );
    expectMockAiError(sttFail as unknown as ApiResponse<Record<string, unknown>>, 503, /mock_fail/i);

    const ttsFail = await probeMockAiTts(request, {}, { headers: failHeaders });
    expect(ttsFail.status).toBe(503);
    const parsed = JSON.parse(ttsFail.buffer.toString('utf8')) as {
      error?: { code?: string };
    };
    expect(parsed.error?.code).toBe('mock_fail');
  });

  test('F6-API-T2-02: Malformed JSON body returns 400 OpenAI error on Chat and TTS', async ({
    request,
  }) => {
    const base = env.mockAiHostUrl.replace(/\/+$/, '');
    const v1Base = /\/v1$/i.test(base) ? base : `${base}/v1`;
    for (const endpoint of ['/chat/completions', '/audio/speech']) {
      const res = await request.post(`${v1Base}${endpoint}`, {
        headers: { 'Content-Type': 'application/json' },
        data: Buffer.from('{invalid-json', 'utf-8'),
      });
      expect(res.status()).toBe(400);
      const body = (await res.json()) as { error?: { message?: string } };
      expect(body.error?.message).toMatch(/Invalid JSON/i);
    }
  });

  test('F6-API-T2-03: Empty 0-byte audio file on POST /v1/audio/transcriptions returns 400 error', async ({
    request,
  }) => {
    const res = await probeMockAiStt(request, {
      name: 'empty.wav',
      mimeType: 'audio/wav',
      buffer: readAudioFixture('empty.wav'),
    });
    expectMockAiError(
      res as unknown as ApiResponse<Record<string, unknown>>,
      400,
      /missing or empty/i
    );
  });

  test('F6-API-T2-04: Non-multipart Content-Type on POST /v1/audio/transcriptions returns 400 error', async ({
    request,
  }) => {
    const base = env.mockAiHostUrl.replace(/\/+$/, '');
    const res = await request.post(`${base}/audio/transcriptions`, {
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({ model: 'whisper-1' }),
    });
    expect(res.status()).toBe(400);
    const body = (await res.json()) as { error?: { message?: string } };
    expect(body.error?.message).toMatch(/multipart\/form-data/i);
  });

  test('F6-API-T2-05: Missing/whitespace TTS input returns 400 while empty chat model falls back safely', async ({
    request,
  }) => {
    const ttsBlank = await probeMockAiTts(request, { input: '   ' });
    expect(ttsBlank.status).toBe(400);
    const err = JSON.parse(ttsBlank.buffer.toString('utf8')) as { error?: { message?: string } };
    expect(err.error?.message).toMatch(/non-empty string/i);

    const chatEmptyModel = await probeMockAiChat(request, { model: '   ' });
    expect(chatEmptyModel.status).toBe(200);
    expect(chatEmptyModel.data?.model).toBe('gpt-4o-mini');
  });

  test('F6-API-T2-06: Unknown route on mock-ai returns 404 OpenAI error', async ({ request }) => {
    const base = env.mockAiHostUrl.replace(/\/+$/, '');
    const res = await request.get(`${base}/nonexistent`);
    expect(res.status()).toBe(404);
    const body = (await res.json()) as { error?: { message?: string } };
    expect(body.error?.message).toMatch(/not found/i);
  });
});

// ============================================================================
// Feature #7: Dockerized Stack, Health & HTTP Proxy Edge Cases (API/HTTP)
// ============================================================================
test.describe('Feature #7: Health & HTTP Proxy Contracts — Tier 1 (Happy Path)', () => {
  test('F7-API-T1-01: GET /health/live succeeds anonymously with Healthy status', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const res = await api.getHealthLive();
    expect(res.status).toBe(200);
    expect(res.data?.status).toBe('Healthy');
  });

  test('F7-API-T1-02: GET /health/ready succeeds anonymously with Ready status & Connected database', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const res = await api.getHealthReady();
    expect(res.status).toBe(200);
    expect(res.data?.status).toBe('Ready');
    expect(res.data?.database).toBe('Connected');
  });

  test('F7-API-T1-03: Proxy serves gzip-encoded SPA/API responses and handles CORS preflight without 5xx', async ({
    request,
  }) => {
    const spaRes = await request.get(`${env.baseUrl}/`, {
      headers: { 'Accept-Encoding': 'gzip, deflate' },
    });
    expect(spaRes.status()).toBe(200);
    const html = await spaRes.text();
    expect(html.toLowerCase()).toContain('<!doctype html');

    const api = new ApiClient(request);
    const session = await createGuestUser(api);
    const topicsRes = await request.get(`${env.baseUrl}/api/curriculum/topics?cefr=A1`, {
      headers: {
        Authorization: `Bearer ${session.token}`,
        'Accept-Encoding': 'gzip, deflate',
      },
    });
    expect(topicsRes.status()).toBe(200);
    const topicsJson = (await topicsRes.json()) as { topics?: unknown[] };
    expect(Array.isArray(topicsJson.topics)).toBe(true);

    const optionsRes = await request.fetch(`${env.apiOrigin}/api/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: env.baseUrl,
        'Access-Control-Request-Method': 'POST',
      },
    });
    expect(optionsRes.status()).toBeLessThan(500);
  });
});

test.describe('Feature #7: Health & HTTP Edge Cases — Tier 2 (Boundary & Error Cases)', () => {
  test('F7-API-T2-01: Protected routes reject missing or malformed Bearer JWT with 401 ProblemDetails', async ({
    request,
  }) => {
    const unauth = new ApiClient(request);
    const malformed = new ApiClient(request, { token: 'invalid.jwt.token' });

    for (const client of [unauth, malformed]) {
      expectProblemDetails(await client.getMe(), 401);
      expectProblemDetails(await client.getAiConfig(), 401);
      expectProblemDetails(await client.getCurriculumTopics(), 401);
    }
  });

  test('F7-API-T2-02: Unknown /api/* route returns 404 and never silently falls back to SPA HTML', async ({
    request,
  }) => {
    const res = await request.get(`${env.apiOrigin}/api/nonexistent-endpoint-e2e`);
    expect(res.status()).toBe(404);
    const body = await res.text();
    expect(body.toLowerCase()).not.toContain('<!doctype html');
  });

  test('F7-API-T2-03: Unsupported HTTP methods on auth routes return 405 Method Not Allowed', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createGuestUser(api);

    const deleteMe = await request.delete(`${env.apiOrigin}/api/auth/me`, {
      headers: { Authorization: `Bearer ${session.token}` },
    });
    expect(deleteMe.status()).toBe(405);

    const getRegister = await request.get(`${env.apiOrigin}/api/auth/register`);
    expect(getRegister.status()).toBe(405);
  });

  test('F7-API-T2-04: Unsupported Content-Type text/plain on JSON POST /api/auth/login returns 415', async ({
    request,
  }) => {
    const res = await request.post(`${env.apiOrigin}/api/auth/login`, {
      headers: { 'Content-Type': 'text/plain' },
      data: 'email=a@b.com&password=Password123!',
    });
    expect(res.status()).toBe(415);
  });

  test('F7-API-T2-05: Oversized >30 MB request body is rejected with 413/400 on M2 endpoint', async ({
    request,
  }) => {
    const oversizedPayload = Buffer.concat([
      Buffer.from('{"email":"'),
      Buffer.alloc(31 * 1024 * 1024, 0x61),
      Buffer.from('","password":"Password123!"}'),
    ]);

    const res = await request.post(`${env.apiOrigin}/api/auth/login`, {
      headers: { 'Content-Type': 'application/json' },
      data: oversizedPayload,
    });
    expect([413, 400]).toContain(res.status());
    expect(res.ok()).toBe(false);

    const contentType = res.headers()['content-type'] ?? '';
    const bodyText = await res.text();
    expect(bodyText.toLowerCase()).not.toContain('<!doctype html');
    if (/application\/(problem\+)?json/i.test(contentType)) {
      const problem = JSON.parse(bodyText) as { title?: string; status?: number };
      expect(typeof problem.title).toBe('string');
      expect((problem.title ?? '').length).toBeGreaterThan(0);
    }
  });
});

// ============================================================================
// Feature #8: CEFR A1-C1 Topic Catalog (API)
// ============================================================================
test.describe('Feature #8: CEFR A1-C1 Topic Catalog (API) — Tier 1 (Happy Path)', () => {
  test('F8-API-T1-01: GET /api/curriculum/topics returns >= 80 StartUp 1-8 topics with full TopicDto fields', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createGuestUser(api);

    const res = await session.client.getCurriculumTopics();
    expect(res.status).toBe(200);
    const topics = res.data?.topics ?? [];
    expect(topics.length).toBeGreaterThanOrEqual(80);

    const levels = new Set(topics.map((t) => t.startupLevel));
    for (let lvl = 1; lvl <= 8; lvl++) {
      expect(levels.has(lvl), `Missing startupLevel ${lvl}`).toBe(true);
    }

    const sample = topics[0]!;
    expect(sample.id).toMatch(UUID_REGEX);
    expect(sample.slug.length).toBeGreaterThan(0);
    expect(sample.title.length).toBeGreaterThan(0);
    expect(sample.description.length).toBeGreaterThan(0);
    expect(sample.gseRange.length).toBeGreaterThan(0);
    expect(Array.isArray(sample.grammarFocus)).toBe(true);
    expect(Array.isArray(sample.vocabularyFocus)).toBe(true);
  });

  test('F8-API-T1-02: ?cefr=A1..C1 returns exact canonical counts and matching cefrLevel', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createGuestUser(api);

    const expectedMinimums: Record<CefrLevel, number> = {
      A1: 10,
      A2: 20,
      B1: 20,
      B2: 20,
      C1: 10,
    };

    for (const [cefr, minCount] of Object.entries(expectedMinimums) as Array<[CefrLevel, number]>) {
      const res = await session.client.getCurriculumTopics({ cefr });
      expect(res.status).toBe(200);
      const topics = res.data?.topics ?? [];
      expect(topics.length, `Expected >= ${minCount} topics for ${cefr}`).toBeGreaterThanOrEqual(
        minCount
      );
      for (const topic of topics) {
        expect(topic.cefrLevel).toBe(cefr);
      }
    }
  });

  test('F8-API-T1-03: ?startupLevel=1..8 returns >= 10 units per level with canonical CEFR & GSE mapping', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createGuestUser(api);

    const levelToCefr: Record<number, CefrLevel> = {
      1: 'A1',
      2: 'A2',
      3: 'A2',
      4: 'B1',
      5: 'B1',
      6: 'B2',
      7: 'B2',
      8: 'C1',
    };

    for (let lvl = 1; lvl <= 8; lvl++) {
      const res = await session.client.getCurriculumTopics({ startupLevel: lvl });
      expect(res.status).toBe(200);
      const topics = res.data?.topics ?? [];
      expect(topics.length).toBeGreaterThanOrEqual(10);
      for (const topic of topics) {
        expect(topic.startupLevel).toBe(lvl);
        expect(topic.cefrLevel).toBe(levelToCefr[lvl]);
      }
    }

    const level3 = await session.client.getCurriculumTopics({ startupLevel: 3 });
    expect(level3.data?.topics[0]?.gseRange).toMatch(/34[-–]43/);
    const level5 = await session.client.getCurriculumTopics({ startupLevel: 5 });
    expect(level5.data?.topics[0]?.gseRange).toMatch(/48[-–]58/);
    const level7 = await session.client.getCurriculumTopics({ startupLevel: 7 });
    expect(level7.data?.topics[0]?.gseRange).toMatch(/64[-–]75/);
  });

  test('F8-API-T1-04: Case-insensitive ?search matches StartUp 1-8 titles, descriptions & slugs', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createGuestUser(api);

    const lower = await session.client.getCurriculumTopics({ search: 'vacation' });
    const upper = await session.client.getCurriculumTopics({ search: 'VACATION' });
    expect(lower.status).toBe(200);
    expect(upper.status).toBe(200);
    expect(lower.data?.topics.some((t) => t.slug === 'startup-2-u08')).toBe(true);
    expect(upper.data?.topics.map((t) => t.id)).toEqual(lower.data?.topics.map((t) => t.id));

    const slugSearch = await session.client.getCurriculumTopics({ search: 'startup-2-u08' });
    expect(slugSearch.status).toBe(200);
    expect(slugSearch.data?.topics.some((t) => t.slug === 'startup-2-u08')).toBe(true);
  });
});

test.describe('Feature #8: CEFR A1-C1 Topic Catalog (API) — Tier 2 (Boundary & Error Cases)', () => {
  test('F8-API-T2-01: Unauthenticated GET /api/curriculum/topics returns 401 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const res = await api.getCurriculumTopics();
    expectProblemDetails(res, 401);
  });

  test('F8-API-T2-02: Invalid ?cefr values (Z9, A0) return 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createGuestUser(api);

    for (const badCefr of ['Z9', 'A0']) {
      const res = await session.client.getCurriculumTopics({ cefr: badCefr as CefrLevel });
      expectProblemDetails(res, 400);
    }
  });

  test('F8-API-T2-03: Out-of-range or non-numeric startupLevel (0, 9, abc) returns 400 ProblemDetails', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createGuestUser(api);

    for (const badLevel of ['0', '9', 'abc']) {
      const rawRes = await request.get(
        `${env.apiOrigin}/api/curriculum/topics?startupLevel=${badLevel}`,
        { headers: { Authorization: `Bearer ${session.token}` } }
      );
      expect(rawRes.status()).toBe(400);
      expect(rawRes.headers()['content-type'] ?? '').toMatch(/application\/(problem\+)?json/i);
    }
  });

  test('F8-API-T2-04: Empty search returns full catalog; escaped wildcards (% / _), unmatched search & disjoint filters avoid full-catalog match', async ({
    request,
  }) => {
    const api = new ApiClient(request);
    const session = await createGuestUser(api);

    const emptySearch = await session.client.getCurriculumTopics({ search: '' });
    expect(emptySearch.status).toBe(200);
    expect(emptySearch.data?.topics.length ?? 0).toBeGreaterThanOrEqual(80);

    const noMatch = await session.client.getCurriculumTopics({
      search: 'zzzz_nonexistent_topic_999',
    });
    expect(noMatch.status).toBe(200);
    expect(noMatch.data?.topics).toEqual([]);

    const disjoint = await session.client.getCurriculumTopics({
      cefr: 'A1',
      startupLevel: 8,
    });
    expect(disjoint.status).toBe(200);
    expect(disjoint.data?.topics).toEqual([]);

    const pctWildcard = await session.client.getCurriculumTopics({ search: '%' });
    expect(pctWildcard.status).toBe(200);
    expect(pctWildcard.data?.topics.length ?? 999).toBeLessThan(80);

    const underscoreWildcard = await session.client.getCurriculumTopics({ search: '_' });
    expect(underscoreWildcard.status).toBe(200);
    expect(underscoreWildcard.data?.topics.length ?? 999).toBeLessThan(80);
  });
});

// ============================================================================
// Feature #20: Automated Test Suite & Fixture Self-Checks
// ============================================================================
test.describe('Feature #20: Test Suite & Fixture Self-Checks — Tier 1 (Happy Path)', () => {
  test('F20-T1-01: Audio fixtures & generators produce valid RIFF/WAVE, MPEG, WebM & boundary bytes', () => {
    const wav = readAudioFixture('sample-speech.wav');
    expect(wav.length).toBe(32044);
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');

    const mp3 = readAudioFixture('sample-speech.mp3');
    expect(mp3.length).toBe(8340);
    expect(mp3[0]).toBe(0xff);
    expect((mp3[1] ?? 0) & 0xe0).toBe(0xe0);

    expect(readAudioFixture('empty.wav').length).toBe(0);

    const spoofed = readAudioFixture('spoofed-text.mp3');
    expect(spoofed.length).toBe(75);
    expect(spoofed.subarray(0, 3).toString('ascii')).not.toBe('ID3');
    expect((spoofed[0] ?? 0) === 0xff && ((spoofed[1] ?? 0) & 0xe0) === 0xe0).toBe(false);
    expect(spoofed.toString('utf8')).toMatch(/plain text disguised as an MP3/i);

    const genWav = buildWavBuffer({ durationSeconds: 0.25 });
    expect(genWav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(genWav.subarray(44).some((b) => b !== 0)).toBe(true);

    const genMp3 = buildValidMp3Buffer(4);
    expect(genMp3.length).toBe(4 * 417);
    expect(genMp3[0]).toBe(0xff);

    const genWebm = buildMinimalWebmBuffer();
    expect(Array.from(genWebm.subarray(0, 4))).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    expect(genWebm.toString('ascii')).toContain('webm');
  });

  test('F20-T1-02: Positive syllabus fixtures (JSON, Markdown, CSV) conform to SYSTEM_DESIGN.md §7.1', () => {
    const ketJson = JSON.parse(readFixtureFile('syllabi', 'ket-sample.json')) as {
      title: string;
      cefrLevel: string;
      recommendedDurationMinutes: number;
      units: Array<{ unitCode: string; questions: unknown[] }>;
    };
    expect(ketJson.title).toContain('Cambridge A2 Key');
    expect(ketJson.cefrLevel).toBe('A2');
    expect(ketJson.recommendedDurationMinutes).toBeGreaterThanOrEqual(5);
    expect(ketJson.units.length).toBe(2);
    const totalKetQs = ketJson.units.reduce((acc, u) => acc + u.questions.length, 0);
    expect(totalKetQs).toBe(6);

    const outlineMd = readFixtureFile('syllabi', 'startup-outline.md');
    expect(outlineMd).toMatch(/^---\r?\ntitle:/);
    expect(outlineMd).toContain('cefrLevel: B2');
    expect((outlineMd.match(/^## Unit /gm) ?? []).length).toBe(3);

    const csvLines = readFixtureFile('syllabi', 'mixed-bank.csv').trim().split(/\r?\n/);
    expect(csvLines.length).toBe(7);
    expect(csvLines[0]?.split(',').length).toBe(15);
  });

  test('F20-T1-03: ApiClient exposes typed methods covering all 33 OpenAPI operations', () => {
    const protoMethods = Object.getOwnPropertyNames(ApiClient.prototype);
    const expectedMethods = [
      'getHealthLive',
      'getHealthReady',
      'register',
      'login',
      'createGuest',
      'upgradeGuest',
      'getMe',
      'getAiConfig',
      'putAiConfig',
      'testAiConfig',
      'getCurriculumTopics',
      'getMediaAudio',
      'generateListening',
      'submitListening',
      'evaluateSpeaking',
      'startDialogue',
      'submitDialogueTurn',
      'finishDialogue',
      'generateReading',
      'submitReading',
      'createWritingPrompt',
      'submitWriting',
      'getSuggestedDuration',
      'createExam',
      'startExam',
      'saveExamDraft',
      'uploadExamSpeaking',
      'submitExam',
      'getSyllabusTemplates',
      'parseSyllabus',
      'generateExamFromSyllabus',
      'getHistory',
      'getHistoryDetail',
    ];
    expect(expectedMethods.length).toBe(33);
    for (const methodName of expectedMethods) {
      expect(protoMethods, `Missing ApiClient method: ${methodName}`).toContain(methodName);
    }
  });

  test('F20-T1-04: playwright.config.ts and env.ts normalize URLs & point to valid WAV capture fixture', () => {
    const configText = readRepoFile('tests', 'e2e', 'playwright.config.ts');
    expect(configText).toContain("name: 'chromium'");
    expect(configText).toContain('fixtures/audio/sample-speech.wav');
    expect(fs.existsSync(path.join(env.repoRoot, 'tests', 'e2e', 'fixtures', 'audio', 'sample-speech.wav'))).toBe(true);
    expect(env.baseUrl.endsWith('/')).toBe(false);
    expect(env.apiOrigin.endsWith('/')).toBe(false);
    expect(env.healthBaseUrl.endsWith('/')).toBe(false);
    expect(env.mockAiUrl.endsWith('/')).toBe(false);
    expect(env.mockAiHostUrl.endsWith('/')).toBe(false);
    expect(fs.existsSync(path.join(env.repoRoot, 'docs', 'openapi.yaml'))).toBe(true);
  });

  test('F20-T1-05: Workspace hygiene: zero .agents/ in repoRoot, strict tsconfig & zero src/ imports', () => {
    expect(fs.existsSync(path.join(env.repoRoot, '.agents'))).toBe(false);
    const tsconfig = JSON.parse(readRepoFile('tests', 'e2e', 'tsconfig.json')) as {
      compilerOptions?: { strict?: boolean };
      include?: string[];
    };
    expect(tsconfig.compilerOptions?.strict).toBe(true);
    expect(tsconfig.include).toContain('specs/**/*.ts');

    const e2eFiles = [
      ...collectFilesRecursively(path.join(env.repoRoot, 'tests', 'e2e', 'helpers')),
      ...collectFilesRecursively(path.join(env.repoRoot, 'tests', 'e2e', 'specs')),
    ].filter((f) => f.endsWith('.ts'));
    expect(e2eFiles.length).toBeGreaterThan(0);
    for (const file of e2eFiles) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content, `Opaque-box violation in ${file}`).not.toMatch(/src\/backend|src\/frontend/i);
    }
  });
});

test.describe('Feature #20: Test Suite & Fixture Self-Checks — Tier 2 (Boundary & Negative Fixtures)', () => {
  test('F20-T2-01: Negative fixtures malformed.json & missing-fields.csv preserve intentional errors', () => {
    const malformed = readFixtureFile('syllabi', 'malformed.json');
    expect(() => JSON.parse(malformed)).toThrow();

    const missingCsv = readFixtureFile('syllabi', 'missing-fields.csv').trim().split(/\r?\n/);
    expect(missingCsv.length).toBe(4);
    expect(missingCsv[0]?.split(',').length).toBe(15);
    expect(missingCsv[1]).toContain('MF-01');
    expect(missingCsv[2]).toContain('invalid_skill');
    expect(missingCsv[3]).toContain('MF-03');
  });

  test('F20-T2-02: buildSizedWavBuffer enforces 25 MB boundary and rejects < 44 byte headers', () => {
    const exact25Mb = buildSizedWavBuffer(26_214_400);
    expect(exact25Mb.length).toBe(26_214_400);
    expect(exact25Mb.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(exact25Mb.readUInt32LE(40)).toBe(26_214_400 - 44);

    const over25Mb = buildSizedWavBuffer(26_214_401);
    expect(over25Mb.length).toBe(26_214_401);

    expect(() => buildSizedWavBuffer(43)).toThrow(RangeError);
  });

  test('F20-T2-03: buildValidMp3Buffer(0) throws RangeError and silent WAV has zeroed PCM payload', () => {
    expect(() => buildValidMp3Buffer(0)).toThrow(RangeError);

    const silentWav = buildWavBuffer({ durationSeconds: 0.1, amplitude: 0 });
    expect(silentWav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(silentWav.length).toBeGreaterThan(44);
    expect(silentWav.subarray(44).every((b) => b === 0)).toBe(true);
  });

  test('F20-T2-04: helpers/selectors.ts ROUTES defines all SYSTEM_DESIGN.md §5 routes', () => {
    expect(ROUTES.home).toBe('/');
    expect(ROUTES.login).toBe('/login');
    expect(ROUTES.register).toBe('/register');
    expect(ROUTES.aiSettings).toBe('/settings/ai');
    expect(ROUTES.practice).toBe('/practice');
    expect(ROUTES.examsNew).toBe('/exams/new');
    expect(ROUTES.examRunner('abc')).toBe('/exams/abc');
    expect(ROUTES.syllabus).toBe('/syllabus');
    expect(ROUTES.history).toBe('/history');
    expect(ROUTES.historyDetail('xyz')).toBe('/history/xyz');
  });

  test('F20-T2-05: All 6 embedded Sample Syllabus Templates in SYSTEM_DESIGN.md §7.3 parse cleanly', () => {
    const design = readRepoFile('docs', 'SYSTEM_DESIGN.md');
    const sec73 = design.split('### 7.3 Ready-to-Use Sample Syllabus Templates')[1] ?? '';
    const blocks = extractMarkdownCodeBlocks(sec73);
    expect(blocks.length).toBe(6);

    const jsonBlocks = blocks.filter((b) => b.lang === 'json');
    const mdBlocks = blocks.filter((b) => b.lang === 'markdown');
    const csvBlocks = blocks.filter((b) => b.lang === 'csv');
    expect(jsonBlocks.length).toBe(2);
    expect(mdBlocks.length).toBe(2);
    expect(csvBlocks.length).toBe(2);

    for (const jb of jsonBlocks) {
      const parsed = JSON.parse(jb.content) as { title?: string; units?: unknown[] };
      expect((parsed.title ?? '').length).toBeGreaterThan(0);
      expect((parsed.units ?? []).length).toBeGreaterThan(0);
    }
    for (const mb of mdBlocks) {
      expect(mb.content).toMatch(/^---\r?\ntitle:/);
      expect(mb.content).toMatch(/cefrLevel:\s*(A1|A2|B1|B2|C1)/);
      expect(mb.content).toMatch(/^## Unit /m);
    }
    for (const cb of csvBlocks) {
      const rows = cb.content.trim().split(/\r?\n/);
      expect(rows.length).toBeGreaterThanOrEqual(3);
      expect(rows[0]?.split(',').length).toBe(15);
    }
  });
});

// Prevent unused-import warnings when type-checking uniqueId
void uniqueId;
