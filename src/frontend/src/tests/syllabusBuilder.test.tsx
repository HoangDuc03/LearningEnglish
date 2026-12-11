import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setToken } from '../api/tokenStorage';
import { AuthProvider } from '../features/auth';
import { SyllabusBuilderPage } from '../features/syllabus';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

function renderSyllabus(initialEntry = '/syllabus') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AuthProvider>
          <LocationProbe />
          <Routes>
            <Route path="/syllabus" element={<SyllabusBuilderPage />} />
            <Route path="/syllabi" element={<SyllabusBuilderPage />} />
            <Route path="/exams/:examId" element={<div>Exam Runner Target</div>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('SyllabusBuilderPage & Sample Templates', () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalRevokeObjectUrl = URL.revokeObjectURL;

  afterEach(() => {
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: originalCreateObjectUrl,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: originalRevokeObjectUrl,
    });
  });

  it('renders isolated Sample Template cards with View/Use/Download, parses line errors, preserves shuffle defaults, and generates exam', async () => {
    const user = userEvent.setup();
    setToken('syllabus-jwt');

    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn().mockReturnValue('blob:sample-file'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });

    const ketTemplateId = 'aaaaaaaa-1111-1111-1111-111111111111';
    const startupTemplateId = 'bbbbbbbb-2222-2222-2222-222222222222';
    const generatedExamId = 'cccccccc-3333-3333-3333-333333333333';

    let generatePayload: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-syl',
          email: 'syl@example.com',
          displayName: 'Syllabus User',
          isGuest: false,
          targetCefr: 'A2',
        });
      }
      if (url === '/api/syllabus-templates' && method === 'GET') {
        return jsonResponse({
          sampleTemplates: [
            {
              id: ketTemplateId,
              title: 'Cambridge A2 Key (KET) Mock',
              description: 'Full A2 Key sample syllabus.',
              sourceFormat: 'Json',
              cefrMin: 'A2',
              cefrMax: 'A2',
              isSampleTemplate: true,
              suggestedDurationMinutes: 45,
              rawSampleContent: '{"title":"KET Mock","cefrLevel":"A2","units":[]}',
            },
            {
              id: startupTemplateId,
              title: 'StartUp Multi-Level Review',
              description: 'B1/B2 mixed units.',
              sourceFormat: 'Markdown',
              cefrMin: 'B1',
              cefrMax: 'B2',
              isSampleTemplate: true,
              suggestedDurationMinutes: 35,
              rawSampleContent: '# StartUp Review\n- Unit 1',
            },
          ],
          userTemplates: [],
        });
      }
      if (url === '/api/syllabus-templates/parse' && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { content: string };
        if (body.content.includes('invalid')) {
          return jsonResponse({
            valid: false,
            blueprint: null,
            errors: [
              { line: 2, field: 'cefrLevel', code: 'INVALID_CEFR', message: 'Unsupported level' },
            ],
          });
        }
        return jsonResponse({
          valid: true,
          blueprint: {
            title: 'KET Mock',
            cefrLevel: 'A2',
            mode: 'question_bank',
            units: [{ title: 'Unit 1', questions: [{ prompt: 'Q1' }] }],
          },
          errors: [],
        });
      }
      if (url === '/api/syllabus-templates/generate-exam' && method === 'POST') {
        generatePayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return jsonResponse(
          {
            examId: generatedExamId,
            title: 'KET Mock',
            mode: 'SyllabusExam',
            cefrLevel: 'A2',
            status: 'Draft',
            suggestedDurationMinutes: 45,
            configuredDurationMinutes: 45,
            questions: [],
          },
          201
        );
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderSyllabus('/syllabi');

    expect(await screen.findByText('Cambridge A2 Key (KET) Mock')).toBeInTheDocument();

    // Verify each <article> template card has exactly 1 View/Use/Download button
    const ketHeading = screen.getByRole('heading', { name: 'Cambridge A2 Key (KET) Mock' });
    const ketCard = ketHeading.closest('article')!;
    expect(within(ketCard).getAllByRole('button', { name: 'View Sample' })).toHaveLength(1);
    expect(within(ketCard).getAllByRole('button', { name: 'Use Sample' })).toHaveLength(1);
    expect(within(ketCard).getAllByRole('button', { name: 'Download Sample' })).toHaveLength(1);
    expect(ketCard).toHaveTextContent(/Json/i);

    // Default shuffle toggles must both be checked
    expect(screen.getByLabelText(/Shuffle Questions/i)).toBeChecked();
    expect(screen.getByLabelText(/Shuffle Options/i)).toBeChecked();

    // View Sample opens modal outside the article card
    await user.click(within(ketCard).getByRole('button', { name: 'View Sample' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/"KET Mock"/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Download Sample triggers anchor click cleanly
    await user.click(within(ketCard).getByRole('button', { name: 'Download Sample' }));

    // Use Sample populates editor and parses blueprint
    await user.click(within(ketCard).getByRole('button', { name: 'Use Sample' }));
    expect(await screen.findByText(/Syllabus valid — Blueprint Preview/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Syllabus Format/i)).toHaveValue('Json');

    // Parse invalid content shows line-level error alert
    const textarea = screen.getByLabelText(/Syllabus Content/i);
    await user.clear(textarea);
    await user.type(textarea, 'invalid syllabus');
    await user.click(screen.getByRole('button', { name: /Parse & Preview/i }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Line 2/i);
    expect(alert).toHaveTextContent(/Unsupported level/i);

    // Re-use valid sample and generate exam
    await user.click(within(ketCard).getByRole('button', { name: 'Use Sample' }));
    await user.click(screen.getByRole('button', { name: /Generate & Start Exam/i }));

    await waitFor(() => {
      expect(screen.getByTestId('location-probe')).toHaveTextContent(`/exams/${generatedExamId}`);
    });
    expect(generatePayload).toMatchObject({
      templateId: ketTemplateId,
      shuffleQuestions: true,
      shuffleOptions: true,
    });
  });

  it('ignores stale async parseSyllabus response when user edits content mid-parse', async () => {
    const user = userEvent.setup();
    setToken('syllabus-race-jwt');

    let resolveParse!: (res: Response) => void;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-syl-race',
          email: 'race@example.com',
          displayName: 'Race User',
          isGuest: false,
          targetCefr: 'A2',
        });
      }
      if (url === '/api/syllabus-templates' && method === 'GET') {
        return jsonResponse({
          sampleTemplates: [
            {
              id: 'tpl-race-1',
              title: 'KET Sample',
              description: 'Sample template.',
              sourceFormat: 'Json',
              cefrMin: 'A2',
              cefrMax: 'A2',
              isSampleTemplate: true,
              suggestedDurationMinutes: 30,
              rawSampleContent: '{"title":"KET Sample","cefrLevel":"A2","units":[]}',
            },
          ],
          userTemplates: [],
        });
      }
      if (url === '/api/syllabus-templates/parse' && method === 'POST') {
        return new Promise<Response>((resolve) => {
          resolveParse = resolve;
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderSyllabus('/syllabus');
    expect(await screen.findByText('KET Sample')).toBeInTheDocument();

    // Start slow parse via Use Sample
    await user.click(screen.getByRole('button', { name: 'Use Sample' }));

    // Edit textarea while parse request is in flight
    const textarea = screen.getByLabelText(/Syllabus Content/i);
    await user.clear(textarea);
    await user.type(textarea, 'broken edited syllabus');

    // Resolve stale parse response
    await act(async () => {
      resolveParse(
        jsonResponse({
          valid: true,
          blueprint: { title: 'KET Sample', cefrLevel: 'A2', mode: 'question_bank', units: [] },
          errors: [],
        })
      );
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Parse & Preview/i })).toBeEnabled();
    });
    expect(screen.queryByText(/Syllabus valid — Blueprint Preview/i)).not.toBeInTheDocument();
  });

  it('shows loading indicator instead of empty templates message while auth is still resolving', async () => {
    setToken('syllabus-auth-pending-jwt');

    let resolveAuth!: (res: Response) => void;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return new Promise<Response>((resolve) => {
          resolveAuth = resolve;
        });
      }
      if (url === '/api/syllabus-templates') {
        return jsonResponse({
          sampleTemplates: [
            {
              id: 'tpl-auth-1',
              title: 'Loaded After Auth',
              description: 'Loaded cleanly.',
              sourceFormat: 'Json',
              cefrMin: 'A2',
              cefrMax: 'A2',
              isSampleTemplate: true,
              suggestedDurationMinutes: 25,
              rawSampleContent: '{}',
            },
          ],
          userTemplates: [],
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderSyllabus('/syllabus');

    expect(screen.getByText(/Loading sample templates\.\.\./i)).toBeInTheDocument();
    expect(
      screen.queryByText(/No built-in sample templates available\./i)
    ).not.toBeInTheDocument();

    await act(async () => {
      resolveAuth(
        jsonResponse({
          id: 'user-auth-done',
          email: 'auth@example.com',
          displayName: 'Auth User',
          isGuest: false,
          targetCefr: 'A2',
        })
      );
    });

    expect(await screen.findByText('Loaded After Auth')).toBeInTheDocument();
  });
});
