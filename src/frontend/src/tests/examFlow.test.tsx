import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setToken } from '../api/tokenStorage';
import { AuthProvider } from '../features/auth';
import { ExamConfiguratorPage, ExamRunnerPage } from '../features/exams';
import { saveExamSession, loadExamSession } from '../features/exams/examSessionStorage';

function jsonResponse(body: unknown, status = 200, contentType = 'application/json'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': contentType },
  });
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

function renderExamApp(initialEntry: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AuthProvider>
          <LocationProbe />
          <Routes>
            <Route path="/exams" element={<ExamConfiguratorPage />} />
            <Route path="/exams/new" element={<ExamConfiguratorPage />} />
            <Route path="/exams/:examId" element={<ExamRunnerPage />} />
            <Route path="/history/:attemptId" element={<div>History Detail View</div>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Exam Configurator & Timed 4-Skill Exam Runner', () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalRevokeObjectUrl = URL.revokeObjectURL;

  afterEach(() => {
    vi.useRealTimers();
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

  it('configures multi-topic 4-skill exam, validates duration, shows suggested duration, and launches runner', async () => {
    const user = userEvent.setup();
    setToken('exam-jwt');

    const topic1Id = '11111111-1111-1111-1111-111111111111';
    const topic2Id = '22222222-2222-2222-2222-222222222222';
    const createdExamId = '99999999-9999-9999-9999-999999999999';

    let capturedCreateBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-1',
          email: 'exam@example.com',
          displayName: 'Exam Tester',
          isGuest: false,
          targetCefr: 'A2',
        });
      }
      if (url.startsWith('/api/curriculum/topics')) {
        return jsonResponse({
          topics: [
            {
              id: topic1Id,
              cefrLevel: 'A1',
              startupLevel: 1,
              unitNumber: 2,
              slug: 'l1-u02-daily-life',
              title: 'Daily Routines',
              description: 'Everyday activities',
              grammarFocus: ['Present simple'],
              vocabularyFocus: ['Time'],
              gseRange: '24-30',
            },
            {
              id: topic2Id,
              cefrLevel: 'A2',
              startupLevel: 3,
              unitNumber: 4,
              slug: 'l3-u04-travel',
              title: 'Travel Plans',
              description: 'Future trips',
              grammarFocus: ['Going to'],
              vocabularyFocus: ['Airports'],
              gseRange: '36-42',
            },
          ],
        });
      }
      if (url === '/api/exams/suggested-duration' && method === 'POST') {
        return jsonResponse({
          suggestedMinutes: 33,
          breakdown: { Listening: 5, Reading: 5, Writing: 15, Speaking: 8 },
        });
      }
      if (url === '/api/exams' && method === 'POST') {
        capturedCreateBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return jsonResponse(
          {
            examId: createdExamId,
            title: 'My Custom 4-Skill Exam',
            mode: 'FourSkillExam',
            cefrLevel: 'A2',
            status: 'Draft',
            suggestedDurationMinutes: 33,
            configuredDurationMinutes: 40,
            questions: [
              {
                id: 'q-l1',
                skill: 'Listening',
                questionType: 'Mcq',
                prompt: 'Where are they going?',
                audioUrl: '/api/media/audio/clip-1',
                maxPlays: 2,
                options: ['London', 'Paris'],
              },
            ],
          },
          201
        );
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderExamApp('/exams/new');

    expect(await screen.findByText(/Suggested Duration: 33 minutes/i)).toBeInTheDocument();

    // Select 2 topics across A1 and A2
    await user.click(await screen.findByRole('checkbox', { name: /Daily Routines/i }));
    await user.click(screen.getByRole('checkbox', { name: /Travel Plans/i }));

    // Test invalid duration (4 min) stays on /exams/new
    const durationInput = screen.getByLabelText(/Exam Duration/i);
    await user.clear(durationInput);
    await user.type(durationInput, '4');
    fireEvent.submit(durationInput.closest('form')!);
    expect(await screen.findByRole('alert')).toHaveTextContent(/5 and 240 minutes/i);
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/exams/new');

    // Valid duration + submit
    await user.clear(durationInput);
    await user.type(durationInput, '40');
    const titleInput = screen.getByLabelText(/Exam Title/i);
    await user.clear(titleInput);
    await user.type(titleInput, 'My Custom 4-Skill Exam');

    await user.click(screen.getByRole('button', { name: /Create & Start Exam/i }));

    expect(await screen.findByRole('button', { name: /Start Exam/i })).toBeInTheDocument();
    expect(screen.getByTestId('location-probe')).toHaveTextContent(`/exams/${createdExamId}`);
    expect(capturedCreateBody).toMatchObject({
      title: 'My Custom 4-Skill Exam',
      mode: 'FourSkillExam',
      configuredDurationMinutes: 40,
      topicIds: [topic1Id, topic2Id],
      skills: ['Listening', 'Reading', 'Writing', 'Speaking'],
    });
  });

  it('runs 4-skill exam: Start Exam, 2-play limit, speaking upload, 15s autosave, and 00:00 lock + Timeout submit', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const baseMs = Date.parse('2026-12-06T14:00:00.000Z');
    vi.setSystemTime(baseMs);

    setToken('runner-jwt');
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn().mockReturnValue('blob:exam-audio'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });

    const examId = '77777777-7777-7777-7777-777777777777';
    let draftCalls = 0;
    let submittedReason: string | null = null;
    let speakingUploaded = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-runner',
          email: 'runner@example.com',
          displayName: 'Runner',
          isGuest: false,
          targetCefr: 'A2',
        });
      }
      if (url === `/api/exams/${examId}` && method === 'GET') {
        return jsonResponse({
          examId,
          title: 'Full 4-Skill Mock',
          mode: 'FourSkillExam',
          cefrLevel: 'A2',
          status: 'Draft',
          suggestedDurationMinutes: 20,
          configuredDurationMinutes: 20,
          questions: [
            {
              id: 'q-l1',
              skill: 'Listening',
              questionType: 'Mcq',
              prompt: 'What time does the bus arrive?',
              audioUrl: '/api/media/audio/bus-clip',
              maxPlays: 2,
              options: ['09:00', '09:30'],
            },
            {
              id: 'q-r1',
              skill: 'Reading',
              questionType: 'Mcq',
              prompt: 'What is the notice about?',
              passage: 'Library closes at 5 PM on Friday.',
              options: ['Closing time', 'New books'],
            },
            {
              id: 'q-w1',
              skill: 'Writing',
              questionType: 'WritingPrompt',
              prompt: 'Write a short note to your friend.',
            },
            {
              id: 'q-s1',
              skill: 'Speaking',
              questionType: 'SpeakingPrompt',
              prompt: 'Describe your favourite hobby.',
            },
          ],
        });
      }
      if (url === '/api/media/audio/bus-clip') {
        return new Response(new Uint8Array([82, 73, 70, 70]), {
          status: 200,
          headers: { 'Content-Type': 'audio/wav' },
        });
      }
      if (url === `/api/exams/${examId}/start` && method === 'POST') {
        return jsonResponse({
          examId,
          startedAtUtc: new Date(baseMs).toISOString(),
          expiresAtUtc: new Date(baseMs + 30_000).toISOString(),
          status: 'InProgress',
        });
      }
      if (url === `/api/exams/${examId}/draft` && method === 'PATCH') {
        draftCalls += 1;
        return jsonResponse({ savedAtUtc: new Date(Date.now()).toISOString() });
      }
      if (url === `/api/exams/${examId}/speaking-upload` && method === 'POST') {
        speakingUploaded = true;
        return jsonResponse({
          audioAssetId: 'audio-asset-55',
          transcript: 'I enjoy reading mystery novels.',
        });
      }
      if (url === `/api/exams/${examId}/submit` && method === 'POST') {
        const payload = JSON.parse(String(init?.body ?? '{}')) as { submissionReason?: string };
        submittedReason = payload.submissionReason ?? null;
        return jsonResponse({
          examId,
          status: 'TimedOut',
          totalScore: 72,
          maxScore: 100,
          skillBreakdown: { Listening: 100, Reading: 100, Writing: 50, Speaking: 40 },
          perQuestionFeedback: [
            {
              questionId: 'q-l1',
              userAnswer: '09:30',
              correctAnswer: '09:30',
              isCorrect: true,
              feedback: 'Correct.',
            },
          ],
          overallFeedback: 'Submitted automatically on timeout.',
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderExamApp(`/exams/${examId}`);

    const startBtn = await screen.findByRole('button', { name: /Start Exam/i });
    fireEvent.click(startBtn);

    expect(await screen.findByRole('timer')).toHaveTextContent('00:30');

    // Listening 2-play limit
    expect(await screen.findByText(/Plays remaining: 2 \/ 2/i)).toBeInTheDocument();
    const playBtn = await screen.findByRole('button', { name: /Play Audio/i });
    fireEvent.click(playBtn);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Replay Audio/i }));
    expect(screen.getByText(/Plays remaining: 0 \/ 2/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Replay Audio/i })).toBeDisabled();

    fireEvent.click(screen.getByRole('radio', { name: '09:30' }));

    // Reading tab
    fireEvent.click(screen.getByRole('tab', { name: 'Reading' }));
    expect(screen.getByText('Library closes at 5 PM on Friday.')).toBeInTheDocument();

    // Writing tab + live word count
    fireEvent.click(screen.getByRole('tab', { name: 'Writing' }));
    const essayBox = screen.getByLabelText(/Writing response for Question 1/i);
    fireEvent.change(essayBox, { target: { value: 'Hi Alex, let us meet tomorrow!' } });
    expect(screen.getByText('6 words')).toBeInTheDocument();

    // Speaking tab + immediate upload
    fireEvent.click(screen.getByRole('tab', { name: 'Speaking' }));
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const wavFile = new File([new Uint8Array([82, 73, 70, 70])], 'answer.wav', {
      type: 'audio/wav',
    });
    fireEvent.change(fileInput, { target: { files: [wavFile] } });

    await waitFor(() => {
      expect(speakingUploaded).toBe(true);
    });
    expect(await screen.findByText(/I enjoy reading mystery novels\./i)).toBeInTheDocument();

    // 15s autosave fires PATCH /draft
    await act(async () => {
      vi.advanceTimersByTime(15_500);
    });
    await waitFor(() => {
      expect(draftCalls).toBeGreaterThanOrEqual(1);
    });

    // Advance past 30s expiry -> 00:00 lock & Timeout auto-submit
    await act(async () => {
      vi.advanceTimersByTime(16_000);
    });
    await waitFor(() => {
      expect(submittedReason).toBe('Timeout');
    });
    expect(await screen.findByText(/Score: 72 \/ 100/i)).toBeInTheDocument();
  });

  it('handles 409 Conflict gracefully by locking and offering History link', async () => {
    const user = userEvent.setup();
    setToken('conflict-jwt');
    const examId = '88888888-8888-8888-8888-888888888888';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-conflict',
          email: 'c@example.com',
          displayName: 'Conflict User',
          isGuest: false,
          targetCefr: 'B1',
        });
      }
      if (url === `/api/exams/${examId}` && method === 'GET') {
        return jsonResponse({
          examId,
          title: 'Already Submitted Exam',
          mode: 'FourSkillExam',
          cefrLevel: 'B1',
          status: 'InProgress',
          suggestedDurationMinutes: 20,
          configuredDurationMinutes: 20,
          startedAtUtc: '2026-12-06T10:00:00.000Z',
          expiresAtUtc: new Date(Date.now() + 600_000).toISOString(),
          questions: [
            {
              id: 'q-r1',
              skill: 'Reading',
              questionType: 'Mcq',
              prompt: 'Sample question?',
              options: ['Yes', 'No'],
            },
          ],
        });
      }
      if (url === `/api/exams/${examId}/submit` && method === 'POST') {
        return jsonResponse(
          {
            title: 'Exam already finalized',
            status: 409,
            detail: 'This exam was already finalized on timeout.',
          },
          409,
          'application/problem+json'
        );
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderExamApp(`/exams/${examId}`);

    const submitBtn = await screen.findByRole('button', { name: /Submit Exam/i });
    await user.click(submitBtn);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Exam already finalized/i);
    expect(screen.getByRole('link', { name: /View Attempt in History/i })).toHaveAttribute(
      'href',
      `/history/${examId}`
    );
  });

  it('preserves Listening 2-play limit across skill tab switches and uses continuous QuestionCard numbering', async () => {
    const user = userEvent.setup();
    setToken('tabs-jwt');
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn().mockReturnValue('blob:tab-audio'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });

    const examId = '66666666-6666-6666-6666-666666666661';
    let audioFetchCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-tabs',
          email: 'tabs@example.com',
          displayName: 'Tab Tester',
          isGuest: false,
          targetCefr: 'A2',
        });
      }
      if (url === `/api/exams/${examId}`) {
        return jsonResponse({
          examId,
          title: 'Tab Limit Exam',
          mode: 'FourSkillExam',
          cefrLevel: 'A2',
          status: 'InProgress',
          suggestedDurationMinutes: 20,
          configuredDurationMinutes: 20,
          startedAtUtc: '2026-12-06T10:00:00.000Z',
          expiresAtUtc: new Date(Date.now() + 600_000).toISOString(),
          questions: [
            {
              id: 'q-l1',
              skill: 'Listening',
              questionType: 'Mcq',
              prompt: 'Clip 1 Q1?',
              audioUrl: '/api/media/audio/clip-a',
              maxPlays: 2,
              options: ['A', 'B'],
            },
            {
              id: 'q-l2',
              skill: 'Listening',
              questionType: 'Mcq',
              prompt: 'Clip 2 Q2?',
              audioUrl: '/api/media/audio/clip-b',
              maxPlays: 2,
              options: ['C', 'D'],
            },
            {
              id: 'q-r1',
              skill: 'Reading',
              questionType: 'Mcq',
              prompt: 'Reading Q1?',
              options: ['Yes', 'No'],
            },
          ],
        });
      }
      if (url.startsWith('/api/media/audio/')) {
        audioFetchCount += 1;
        return new Response(new Uint8Array([82, 73, 70, 70]), {
          status: 200,
          headers: { 'Content-Type': 'audio/wav' },
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderExamApp(`/exams/${examId}`);

    const listeningPanel = await screen.findByRole('tabpanel', { name: 'Listening' });
    expect(within(listeningPanel).getByText('Q1 · Mcq')).toBeInTheDocument();
    expect(within(listeningPanel).getByText('Q2 · Mcq')).toBeInTheDocument();

    const playButtons = await screen.findAllByRole('button', { name: /Play Audio/i });
    expect(playButtons).toHaveLength(2);
    await user.click(playButtons[0]!);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();
    const initialFetchCount = audioFetchCount;

    // Switch to Reading and back to Listening
    await user.click(screen.getByRole('tab', { name: 'Reading' }));
    expect(screen.getByText('Reading Q1?')).toBeVisible();
    await user.click(screen.getByRole('tab', { name: 'Listening' }));

    // Play count must remain 1 / 2 and audio must NOT re-fetch on tab switch
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();
    expect(audioFetchCount).toBe(initialFetchCount);
  });

  it('preserves localStorage result across async /api/auth/me reload and renders finalized fallback when result is null', async () => {
    setToken('reload-jwt');
    const examId = '55555555-5555-5555-5555-555555555551';
    const directExamId = '55555555-5555-5555-5555-555555555552';

    const seededExam = {
      examId,
      title: 'Reloaded Submitted Exam',
      mode: 'FourSkillExam' as const,
      cefrLevel: 'A2' as const,
      status: 'Submitted' as const,
      suggestedDurationMinutes: 20,
      configuredDurationMinutes: 20,
      questions: [],
    };

    saveExamSession({
      examId,
      userId: 'user-reload',
      exam: seededExam,
      status: 'Submitted',
      startedAtUtc: '2026-12-06T09:00:00Z',
      expiresAtUtc: '2026-12-06T09:20:00Z',
      answers: {},
      lastSavedAtUtc: '2026-12-06T09:10:00Z',
      result: {
        examId,
        status: 'Submitted',
        totalScore: 88,
        maxScore: 100,
        skillBreakdown: { Reading: 88 },
        perQuestionFeedback: [],
        overallFeedback: 'Well done.',
      },
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        await new Promise((r) => setTimeout(r, 25));
        return jsonResponse({
          id: 'user-reload',
          email: 'reload@example.com',
          displayName: 'Reload User',
          isGuest: false,
          targetCefr: 'A2',
        });
      }
      if (url === `/api/exams/${examId}`) {
        return jsonResponse(seededExam);
      }
      if (url === `/api/exams/${directExamId}`) {
        return jsonResponse({
          examId: directExamId,
          title: 'Server TimedOut Exam',
          mode: 'FourSkillExam',
          cefrLevel: 'B1',
          status: 'TimedOut',
          suggestedDurationMinutes: 20,
          configuredDurationMinutes: 20,
          questions: [],
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    const firstRender = renderExamApp(`/exams/${examId}`);
    expect(await screen.findByText(/Score: 88 \/ 100/i)).toBeInTheDocument();
    expect(screen.getByText('Well done.')).toBeInTheDocument();
    expect(loadExamSession(examId, 'user-reload')?.result?.totalScore).toBe(88);
    firstRender.unmount();

    // Direct navigation to server-finalized TimedOut exam with result === null
    renderExamApp(`/exams/${directExamId}`);
    expect(await screen.findByText(/Exam Timed Out & Finalized/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View Attempt in History/i })).toHaveAttribute(
      'href',
      `/history/${directExamId}`
    );
  });

  it('ignores late PATCH /draft 409 conflict after finalized Timeout submit without showing error banner', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const baseMs = Date.parse('2026-12-06T15:00:00.000Z');
    vi.setSystemTime(baseMs);
    setToken('race-jwt');

    const examId = '44444444-4444-4444-4444-444444444441';
    let rejectDraft!: () => void;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-race',
          email: 'race@example.com',
          displayName: 'Race Tester',
          isGuest: false,
          targetCefr: 'A2',
        });
      }
      if (url === `/api/exams/${examId}` && method === 'GET') {
        return jsonResponse({
          examId,
          title: 'Autosave Race Exam',
          mode: 'FourSkillExam',
          cefrLevel: 'A2',
          status: 'InProgress',
          suggestedDurationMinutes: 10,
          configuredDurationMinutes: 10,
          startedAtUtc: new Date(baseMs).toISOString(),
          expiresAtUtc: new Date(baseMs + 5_000).toISOString(),
          draftAnswers: [
            {
              examQuestionId: 'q-s1',
              answerText: null,
              audioAssetId: 'asset-1',
              transcript: 'Hydrated speaking transcript',
            },
          ],
          questions: [
            {
              id: 'q-w1',
              skill: 'Writing',
              questionType: 'WritingPrompt',
              prompt: 'Write something.',
            },
            {
              id: 'q-s1',
              skill: 'Speaking',
              questionType: 'SpeakingPrompt',
              prompt: 'Speak something.',
            },
          ],
        });
      }
      if (url === `/api/exams/${examId}/draft` && method === 'PATCH') {
        return new Promise<Response>((resolve) => {
          rejectDraft = () =>
            resolve(
              jsonResponse(
                { title: 'Exam already finalized', status: 409, detail: 'Already finalized.' },
                409,
                'application/problem+json'
              )
            );
        });
      }
      if (url === `/api/exams/${examId}/submit` && method === 'POST') {
        return jsonResponse({
          examId,
          status: 'TimedOut',
          totalScore: 70,
          maxScore: 100,
          skillBreakdown: { Writing: 70 },
          perQuestionFeedback: [],
          overallFeedback: 'Finalized cleanly.',
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderExamApp(`/exams/${examId}`);

    const essayBox = await screen.findByLabelText(/Writing response for Question 1/i);
    // Verify transcript hydrated on Speaking tab
    expect(screen.getByText(/Hydrated speaking transcript/i)).toBeInTheDocument();

    // Trigger 1s debounced PATCH /draft in-flight
    fireEvent.change(essayBox, { target: { value: 'Draft sentence' } });
    await act(async () => {
      vi.advanceTimersByTime(1_100);
    });

    // Advance past 5s expiry -> Timeout submit succeeds while PATCH /draft is still in flight
    await act(async () => {
      vi.advanceTimersByTime(4_500);
    });
    expect(await screen.findByText(/Score: 70 \/ 100/i)).toBeInTheDocument();

    // Now late PATCH /draft returns 409
    await act(async () => {
      rejectDraft();
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(/already finalized or locked/i)).not.toBeInTheDocument();
  });

  it('keeps Submit Exam enabled for retry after transient Timeout auto-submit failure while keeping inputs locked', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const baseMs = Date.parse('2026-12-06T15:30:00.000Z');
    vi.setSystemTime(baseMs);
    setToken('retry-jwt');

    const examId = '33333333-3333-3333-3333-333333333331';
    let submitAttempts = 0;
    const submitReasons: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-retry',
          email: 'retry@example.com',
          displayName: 'Retry Tester',
          isGuest: false,
          targetCefr: 'B1',
        });
      }
      if (url === `/api/exams/${examId}` && method === 'GET') {
        return jsonResponse({
          examId,
          title: 'Timeout Retry Exam',
          mode: 'FourSkillExam',
          cefrLevel: 'B1',
          status: 'InProgress',
          suggestedDurationMinutes: 10,
          configuredDurationMinutes: 10,
          startedAtUtc: new Date(baseMs).toISOString(),
          expiresAtUtc: new Date(baseMs + 5_000).toISOString(),
          questions: [
            {
              id: 'q-r1',
              skill: 'Reading',
              questionType: 'Mcq',
              prompt: 'Pick one option.',
              options: ['Alpha', 'Beta'],
            },
          ],
        });
      }
      if (url === `/api/exams/${examId}/submit` && method === 'POST') {
        submitAttempts += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as { submissionReason?: string };
        if (body.submissionReason) {
          submitReasons.push(body.submissionReason);
        }
        if (submitAttempts === 1) {
          return jsonResponse(
            { title: 'Upstream timeout', status: 503, detail: 'Temporary outage.' },
            503,
            'application/problem+json'
          );
        }
        return jsonResponse({
          examId,
          status: 'TimedOut',
          totalScore: 80,
          maxScore: 100,
          skillBreakdown: { Reading: 80 },
          perQuestionFeedback: [],
          overallFeedback: 'Submitted on retry.',
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderExamApp(`/exams/${examId}`);

    expect(await screen.findByRole('radio', { name: 'Alpha' })).toBeEnabled();

    // Advance past 5s expiry -> Timeout auto-submit fires and fails with 503
    await act(async () => {
      vi.advanceTimersByTime(6_000);
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(/Temporary outage/i);
    expect(screen.getByRole('radio', { name: 'Alpha' })).toBeDisabled();

    const submitBtn = screen.getByRole('button', { name: /Submit Exam/i });
    expect(submitBtn).toBeEnabled();

    fireEvent.click(submitBtn);

    expect(await screen.findByText(/Score: 80 \/ 100/i)).toBeInTheDocument();
    expect(submitAttempts).toBe(2);
    expect(submitReasons).toEqual(['Timeout', 'Timeout']);
  });

  it('tracks concurrent Speaking uploads per question and ignores post-submission upload resolution', async () => {
    setToken('speaking-concurrent-jwt');
    const examId = '22222222-2222-2222-2222-222222222221';

    const pendingUploads: Record<
      string,
      { resolve: (res: Response) => void }
    > = {};

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-speak',
          email: 'speak@example.com',
          displayName: 'Speak Tester',
          isGuest: false,
          targetCefr: 'B1',
        });
      }
      if (url === `/api/exams/${examId}` && method === 'GET') {
        return jsonResponse({
          examId,
          title: 'Multi-Speaking Exam',
          mode: 'FourSkillExam',
          cefrLevel: 'B1',
          status: 'InProgress',
          suggestedDurationMinutes: 20,
          configuredDurationMinutes: 20,
          startedAtUtc: '2026-12-06T10:00:00.000Z',
          expiresAtUtc: new Date(Date.now() + 600_000).toISOString(),
          questions: [
            {
              id: 'sq-1',
              skill: 'Speaking',
              questionType: 'SpeakingPrompt',
              prompt: 'Speaking Question 1 prompt.',
            },
            {
              id: 'sq-2',
              skill: 'Speaking',
              questionType: 'SpeakingPrompt',
              prompt: 'Speaking Question 2 prompt.',
            },
          ],
        });
      }
      if (url === `/api/exams/${examId}/speaking-upload` && method === 'POST') {
        const form = init?.body as FormData;
        const qId = String(form.get('examQuestionId') ?? '');
        return new Promise<Response>((resolve) => {
          pendingUploads[qId] = { resolve };
        });
      }
      if (url === `/api/exams/${examId}/submit` && method === 'POST') {
        return jsonResponse({
          examId,
          status: 'Submitted',
          totalScore: 85,
          maxScore: 100,
          skillBreakdown: { Speaking: 85 },
          perQuestionFeedback: [],
          overallFeedback: 'Submitted cleanly.',
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderExamApp(`/exams/${examId}`);

    expect(await screen.findByText('Speaking Question 1 prompt.')).toBeInTheDocument();
    const fileInputs = document.querySelectorAll('input[type="file"]');
    expect(fileInputs).toHaveLength(2);

    const wav1 = new File([new Uint8Array([82, 73, 70, 70])], 'one.wav', { type: 'audio/wav' });
    const wav2 = new File([new Uint8Array([82, 73, 70, 70])], 'two.wav', { type: 'audio/wav' });

    fireEvent.change(fileInputs[0]!, { target: { files: [wav1] } });
    fireEvent.change(fileInputs[1]!, { target: { files: [wav2] } });

    await waitFor(() => {
      expect(screen.getAllByText(/Uploading and transcribing speaking response/i)).toHaveLength(2);
    });

    // Resolve sq-1 while sq-2 stays pending
    await act(async () => {
      pendingUploads['sq-1']!.resolve(
        jsonResponse({ audioAssetId: 'asset-1', transcript: 'First answer transcript' })
      );
    });

    expect(await screen.findByText(/First answer transcript/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Uploading and transcribing speaking response/i)).toHaveLength(1);

    // Submit exam while sq-2 upload is still in flight
    fireEvent.click(screen.getByRole('button', { name: /Submit Exam/i }));
    expect(await screen.findByText(/Score: 85 \/ 100/i)).toBeInTheDocument();

    // Late sq-2 resolution must not resurrect errors or mutate finalized UI
    await act(async () => {
      pendingUploads['sq-2']!.resolve(
        jsonResponse({ audioAssetId: 'asset-2', transcript: 'Late transcript' })
      );
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(/Late transcript/i)).not.toBeInTheDocument();
  });

  it('suppresses stale 409 autosave error when PATCH /draft fails during in-flight submit that subsequently fails with 503', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const baseMs = Date.parse('2026-12-06T16:00:00.000Z');
    vi.setSystemTime(baseMs);
    setToken('autosave-submit-race-jwt');

    const examId = '11111111-2222-3333-4444-555555555551';
    let resolveDraftConflict!: () => void;
    let resolveSubmit503!: () => void;
    let submitCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-autosave-race',
          email: 'autosaverace@example.com',
          displayName: 'Autosave Race',
          isGuest: false,
          targetCefr: 'B1',
        });
      }
      if (url === `/api/exams/${examId}` && method === 'GET') {
        return jsonResponse({
          examId,
          title: 'Autosave Submit Overlap Exam',
          mode: 'FourSkillExam',
          cefrLevel: 'B1',
          status: 'InProgress',
          suggestedDurationMinutes: 20,
          configuredDurationMinutes: 20,
          startedAtUtc: new Date(baseMs).toISOString(),
          expiresAtUtc: new Date(baseMs + 300_000).toISOString(),
          questions: [
            {
              id: 'q-w1',
              skill: 'Writing',
              questionType: 'WritingPrompt',
              prompt: 'Write a paragraph.',
            },
          ],
        });
      }
      if (url === `/api/exams/${examId}/draft` && method === 'PATCH') {
        return new Promise<Response>((resolve) => {
          resolveDraftConflict = () =>
            resolve(
              jsonResponse(
                {
                  title: 'Exam already finalized',
                  status: 409,
                  detail: 'Stale draft 409 conflict.',
                },
                409,
                'application/problem+json'
              )
            );
        });
      }
      if (url === `/api/exams/${examId}/submit` && method === 'POST') {
        submitCount += 1;
        if (submitCount === 1) {
          return new Promise<Response>((resolve) => {
            resolveSubmit503 = () =>
              resolve(
                jsonResponse(
                  {
                    title: 'Service unavailable',
                    status: 503,
                    detail: 'Transient submit outage.',
                  },
                  503,
                  'application/problem+json'
                )
              );
          });
        }
        return jsonResponse({
          examId,
          status: 'Submitted',
          totalScore: 90,
          maxScore: 100,
          skillBreakdown: { Writing: 90 },
          perQuestionFeedback: [],
          overallFeedback: 'Recovered cleanly.',
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderExamApp(`/exams/${examId}`);

    const essayBox = await screen.findByLabelText(/Writing response for Question 1/i);
    fireEvent.change(essayBox, { target: { value: 'My updated answer' } });

    // Trigger 1s debounced PATCH /draft in-flight
    await act(async () => {
      vi.advanceTimersByTime(1_100);
    });

    // Click Submit Exam while PATCH /draft is still pending
    fireEvent.click(screen.getByRole('button', { name: /Submit Exam/i }));
    expect(await screen.findByRole('button', { name: /Submitting\.\.\./i })).toBeDisabled();

    // PATCH /draft returns 409 while POST /submit is still in-flight
    await act(async () => {
      resolveDraftConflict();
      await Promise.resolve();
      await Promise.resolve();
    });

    // POST /submit then fails transiently with 503
    await act(async () => {
      resolveSubmit503();
      await Promise.resolve();
      await Promise.resolve();
    });

    const alerts = await screen.findAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent(/Transient submit outage/i);
    expect(screen.queryByText(/Stale draft 409 conflict/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/already finalized or locked/i)).not.toBeInTheDocument();

    // Retry submit succeeds cleanly
    const retryBtn = screen.getByRole('button', { name: /Submit Exam/i });
    expect(retryBtn).toBeEnabled();
    fireEvent.click(retryBtn);
    expect(await screen.findByText(/Score: 90 \/ 100/i)).toBeInTheDocument();
  });
});
