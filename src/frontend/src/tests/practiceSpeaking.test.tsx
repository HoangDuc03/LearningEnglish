import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setToken } from '../api/tokenStorage';
import { AuthProvider, useAuth } from '../features/auth';
import { PracticePage } from '../features/practice';
import { DIALOGUE_STORAGE_KEY } from '../features/speaking/SpeakingDialoguePanel';

function jsonResponse(body: unknown, status = 200, contentType = 'application/json'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': contentType },
  });
}

function renderSpeaking(initialEntry = '/practice/speaking?cefr=A2') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AuthProvider>
          <Routes>
            <Route path="/practice/speaking" element={<PracticePage initialSkill="Speaking" />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Speaking Practice Workspace (#10 & #11)', () => {
  const originalMediaDevices = navigator.mediaDevices;
  const originalMediaRecorder = globalThis.MediaRecorder;

  afterEach(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: originalMediaDevices,
    });
    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      writable: true,
      value: originalMediaRecorder,
    });
  });

  it('evaluates monologue upload after NotAllowedError mic failure and renders 5 rubric scores', async () => {
    const user = userEvent.setup();
    setToken('speaking-jwt');

    class StubMediaRecorder {
      static isTypeSupported(): boolean {
        return true;
      }
    }
    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      writable: true,
      value: StubMediaRecorder,
    });

    const deniedErr = new Error('Microphone blocked');
    deniedErr.name = 'NotAllowedError';
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockRejectedValue(deniedErr),
      },
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'u1',
          email: 'a@b.com',
          displayName: 'Alex',
          isGuest: false,
          targetCefr: 'A2',
        });
      }
      if (url.startsWith('/api/curriculum/topics')) {
        return jsonResponse({ topics: [] });
      }
      if (url === '/api/practice/speaking/evaluate') {
        return jsonResponse({
          sessionId: 'sess-1',
          audioAssetId: 'asset-1',
          transcript: 'Last summer I visited Da Nang with my family.',
          scores: {
            grammarAndVocabulary: 4.0,
            pronunciation: 3.5,
            discourseCoherence: 4.0,
            taskCompletion: 4.5,
            overallBand: 4.0,
          },
          estimatedCefr: 'B1',
          feedback: 'Well-structured response with clear past tense usage.',
          improvementNotes: ['Add more linking phrases like "Afterwards".'],
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderSpeaking('/practice/speaking?cefr=A2');

    // Trigger NotAllowedError -> alert shown while upload fallback remains usable
    await user.click(await screen.findByRole('button', { name: /Start Recording/i }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/NotAllowedError/i);

    const fileInput = screen.getByLabelText(/Or upload audio file/i);
    const wavFile = new File([new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0])], 'monologue.wav', {
      type: 'audio/wav',
    });
    await user.upload(fileInput, wavFile);

    await user.click(screen.getByRole('button', { name: /Submit & Evaluate/i }));

    expect(
      await screen.findByText('Last summer I visited Da Nang with my family.')
    ).toBeInTheDocument();
    expect(screen.getByText('Well-structured response with clear past tense usage.')).toBeInTheDocument();
    expect(screen.getByText('Add more linking phrases like "Afterwards".')).toBeInTheDocument();
    expect(screen.getByLabelText('CEFR Level B1')).toBeInTheDocument();
    expect(screen.getByText('4.5 / 5')).toBeInTheDocument();
  });

  it('supports Dialogue CEFR turn defaults (4/5/6), early finish (>=1 turn), and reload persistence without GET /dialogue/{id}', async () => {
    const user = userEvent.setup();
    setToken('dialogue-jwt');

    const dialogueId = '99999999-9999-9999-9999-999999999999';
    const requestedMethodsAndUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      requestedMethodsAndUrls.push(`${method} ${url}`);

      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'u1',
          email: 'a@b.com',
          displayName: 'Alex',
          isGuest: false,
          targetCefr: 'A2',
        });
      }
      if (url.startsWith('/api/curriculum/topics')) {
        return jsonResponse({ topics: [] });
      }
      if (url === '/api/practice/speaking/dialogue/start') {
        return jsonResponse({
          dialogueId,
          maxTurns: 4,
          currentTurn: 1,
          examinerQuestion: 'What do you like doing on weekends?',
          examinerAudioUrl: null,
        });
      }
      if (url === `/api/practice/speaking/dialogue/${dialogueId}/turn`) {
        return jsonResponse({
          turnIndex: 1,
          userTranscript: 'I usually play football with friends on Saturday.',
          isComplete: false,
          nextQuestion: 'How long have you played football?',
          nextAudioUrl: null,
        });
      }
      if (url === `/api/practice/speaking/dialogue/${dialogueId}/finish`) {
        return jsonResponse({
          dialogueId,
          finalEvaluation: {
            scores: {
              interactiveCommunication: 4.0,
              grammarAndVocabulary: 4.0,
              pronunciation: 3.5,
              coherence: 4.0,
              globalAchievement: 4.0,
            },
            estimatedCefr: 'A2',
            overallFeedback: 'Natural answers and solid weekend vocabulary.',
            perTurnTips: [{ turnIndex: 1, tip: 'Expand with a follow-up detail.' }],
            improvementChecklist: ['Use frequency adverbs consistently.'],
          },
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    const firstRender = renderSpeaking('/practice/speaking?cefr=A2');

    await user.click(await screen.findByRole('tab', { name: /Dialogue/i }));

    // Check CEFR defaults: A2 -> 4, B1 -> 5, C1 -> 6
    const maxTurnsSelect = screen.getByLabelText(/Max Turns/i) as HTMLSelectElement;
    expect(maxTurnsSelect.value).toBe('4');

    await user.click(screen.getByRole('tab', { name: 'B1' }));
    expect(maxTurnsSelect.value).toBe('5');

    await user.click(screen.getByRole('tab', { name: 'C1' }));
    expect(maxTurnsSelect.value).toBe('6');

    await user.click(screen.getByRole('tab', { name: 'A2' }));
    expect(maxTurnsSelect.value).toBe('4');

    await user.click(screen.getByRole('button', { name: /Start Dialogue/i }));

    expect(await screen.findByText('Turn 1 / 4')).toBeInTheDocument();
    expect(screen.getByText('What do you like doing on weekends?')).toBeInTheDocument();

    // Finish Dialogue is disabled at 0 answered turns
    expect(screen.getByRole('button', { name: /Finish Dialogue/i })).toBeDisabled();

    // Submit Turn 1
    const replyFile = new File([new Uint8Array([82, 73, 70, 70, 1, 2])], 'turn1.wav', {
      type: 'audio/wav',
    });
    await user.upload(screen.getByLabelText(/Or upload audio file/i), replyFile);
    await user.click(screen.getByRole('button', { name: /Submit Turn/i }));

    expect(await screen.findByText('Turn 2 / 4')).toBeInTheDocument();
    expect(screen.getByText('How long have you played football?')).toBeInTheDocument();
    expect(screen.getByText('I usually play football with friends on Saturday.')).toBeInTheDocument();

    // Simulate full page reload by unmounting and mounting fresh instance
    firstRender.unmount();
    expect(window.localStorage.getItem(DIALOGUE_STORAGE_KEY)).not.toBeNull();

    renderSpeaking('/practice/speaking?cefr=A2');

    // Automatically restores Dialogue mode at Turn 2 / 4 without any GET /dialogue/{id}
    expect(await screen.findByText('Turn 2 / 4')).toBeInTheDocument();
    expect(screen.getByText('How long have you played football?')).toBeInTheDocument();
    expect(screen.queryByText('Turn 1 / 4')).not.toBeInTheDocument();
    expect(
      requestedMethodsAndUrls.some((entry) =>
        /^GET \/api\/practice\/speaking\/dialogue\//i.test(entry)
      )
    ).toBe(false);

    // Finish early after >= 1 turn
    const finishBtn = screen.getByRole('button', { name: /Finish Dialogue/i });
    expect(finishBtn).toBeEnabled();
    await user.click(finishBtn);

    expect(
      await screen.findByText('Natural answers and solid weekend vocabulary.')
    ).toBeInTheDocument();
    expect(screen.getByText('Expand with a follow-up detail.')).toBeInTheDocument();
    expect(screen.getByText('Use frequency adverbs consistently.')).toBeInTheDocument();

    // Persisted active dialogue cleared on finish
    await waitFor(() => {
      expect(window.localStorage.getItem(DIALOGUE_STORAGE_KEY)).toBeNull();
    });
  });

  it('clears activeDialogue & localStorage when turn returns isComplete: true with finalEvaluation: null (both with and without /finish fallback)', async () => {
    const user = userEvent.setup();
    setToken('dialogue-jwt');

    const dialogueId = 'aaaa1111-1111-1111-1111-111111111111';
    window.localStorage.setItem(
      DIALOGUE_STORAGE_KEY,
      JSON.stringify({
        dialogueId,
        userId: 'u1',
        cefrLevel: 'A2',
        maxTurns: 4,
        currentTurn: 4,
        examinerQuestion: 'What are your future plans?',
        turns: [
          { turnIndex: 1, examinerQuestion: 'Q1', userTranscript: 'A1' },
          { turnIndex: 2, examinerQuestion: 'Q2', userTranscript: 'A2' },
          { turnIndex: 3, examinerQuestion: 'Q3', userTranscript: 'A3' },
        ],
      })
    );

    let finishShouldFail = true;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'u1',
          email: 'a@b.com',
          displayName: 'Alex',
          isGuest: false,
          targetCefr: 'A2',
        });
      }
      if (url.startsWith('/api/curriculum/topics')) {
        return jsonResponse({ topics: [] });
      }
      if (url === `/api/practice/speaking/dialogue/${dialogueId}/turn`) {
        return jsonResponse({
          turnIndex: 4,
          userTranscript: 'I want to study engineering.',
          isComplete: true,
          nextQuestion: null,
          nextAudioUrl: null,
          finalEvaluation: null,
        });
      }
      if (url === `/api/practice/speaking/dialogue/${dialogueId}/finish`) {
        if (finishShouldFail) {
          return jsonResponse(
            {
              title: 'Evaluation Unavailable',
              status: 502,
              detail: 'Final scoring service unavailable.',
            },
            502,
            'application/problem+json'
          );
        }
        return jsonResponse({
          dialogueId,
          finalEvaluation: {
            scores: {
              interactiveCommunication: 4.5,
              grammarAndVocabulary: 4.0,
              pronunciation: 4.0,
              coherence: 4.5,
              globalAchievement: 4.5,
            },
            estimatedCefr: 'B1',
            overallFeedback: 'Fallback evaluation succeeded.',
            perTurnTips: [],
            improvementChecklist: [],
          },
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    const firstMount = renderSpeaking('/practice/speaking?cefr=A2');
    expect(await screen.findByText('Turn 4 / 4')).toBeInTheDocument();

    const replyFile = new File([new Uint8Array([82, 73, 70, 70, 1, 2])], 'turn4.wav', {
      type: 'audio/wav',
    });
    await user.upload(screen.getByLabelText(/Or upload audio file/i), replyFile);
    await user.click(screen.getByRole('button', { name: /Submit Turn/i }));

    // Even when /finish fallback fails, activeDialogue and localStorage are cleared and alert is shown
    await waitFor(() => {
      expect(window.localStorage.getItem(DIALOGUE_STORAGE_KEY)).toBeNull();
    });
    expect(screen.queryByText('Turn 4 / 4')).not.toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Evaluation Unavailable/i);

    firstMount.unmount();

    // Now verify when /finish fallback succeeds
    finishShouldFail = false;
    window.localStorage.setItem(
      DIALOGUE_STORAGE_KEY,
      JSON.stringify({
        dialogueId,
        userId: 'u1',
        cefrLevel: 'A2',
        maxTurns: 4,
        currentTurn: 4,
        examinerQuestion: 'What are your future plans?',
        turns: [
          { turnIndex: 1, examinerQuestion: 'Q1', userTranscript: 'A1' },
          { turnIndex: 2, examinerQuestion: 'Q2', userTranscript: 'A2' },
          { turnIndex: 3, examinerQuestion: 'Q3', userTranscript: 'A3' },
        ],
      })
    );

    renderSpeaking('/practice/speaking?cefr=A2');
    expect(await screen.findByText('Turn 4 / 4')).toBeInTheDocument();

    await user.upload(screen.getByLabelText(/Or upload audio file/i), replyFile);
    await user.click(screen.getByRole('button', { name: /Submit Turn/i }));

    expect(await screen.findByText('Fallback evaluation succeeded.')).toBeInTheDocument();
    expect(window.localStorage.getItem(DIALOGUE_STORAGE_KEY)).toBeNull();
    expect(screen.queryByText('Turn 4 / 4')).not.toBeInTheDocument();
  });

  it('scopes persisted dialogue state to user.id and clears it on explicit logout', async () => {
    const user = userEvent.setup();
    setToken('user-a-jwt');

    const dialogueId = 'bbbb2222-2222-2222-2222-222222222222';
    let currentUserId = 'user-a';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({
          id: currentUserId,
          email: `${currentUserId}@example.com`,
          displayName: currentUserId,
          isGuest: false,
          targetCefr: 'A2',
        });
      }
      if (url.startsWith('/api/curriculum/topics')) {
        return jsonResponse({ topics: [] });
      }
      if (url === '/api/practice/speaking/dialogue/start') {
        return jsonResponse({
          dialogueId,
          maxTurns: 4,
          currentTurn: 1,
          examinerQuestion: 'Tell me about your hometown.',
          examinerAudioUrl: null,
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    function LogoutTrigger() {
      const { logout } = useAuth();
      return (
        <button type="button" onClick={logout}>
          Trigger Logout
        </button>
      );
    }

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const firstRender = render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/practice/speaking?cefr=A2']}>
          <AuthProvider>
            <LogoutTrigger />
            <Routes>
              <Route path="/practice/speaking" element={<PracticePage initialSkill="Speaking" />} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );

    await user.click(await screen.findByRole('tab', { name: /Dialogue/i }));
    await user.click(screen.getByRole('button', { name: /Start Dialogue/i }));
    expect(await screen.findByText('Turn 1 / 4')).toBeInTheDocument();

    const savedRaw = window.localStorage.getItem(DIALOGUE_STORAGE_KEY);
    expect(savedRaw).not.toBeNull();
    expect(JSON.parse(savedRaw ?? '{}')).toMatchObject({
      dialogueId,
      userId: 'user-a',
    });

    // Logout clears persisted dialogue storage and active UI
    await user.click(screen.getByRole('button', { name: 'Trigger Logout' }));
    await waitFor(() => {
      expect(window.localStorage.getItem(DIALOGUE_STORAGE_KEY)).toBeNull();
    });
    expect(screen.queryByText('Turn 1 / 4')).not.toBeInTheDocument();
    firstRender.unmount();

    // Also verify if User A's dialogue remains in storage, User B does not inherit it
    window.localStorage.setItem(
      DIALOGUE_STORAGE_KEY,
      JSON.stringify({
        dialogueId,
        userId: 'user-a',
        cefrLevel: 'A2',
        maxTurns: 4,
        currentTurn: 2,
        examinerQuestion: 'User A question',
        turns: [{ turnIndex: 1, examinerQuestion: 'Q1', userTranscript: 'A1' }],
      })
    );
    setToken('user-b-jwt');
    currentUserId = 'user-b';

    renderSpeaking('/practice/speaking?cefr=A2');
    await waitFor(() => {
      expect(window.localStorage.getItem(DIALOGUE_STORAGE_KEY)).toBeNull();
    });
    expect(screen.queryByText('User A question')).not.toBeInTheDocument();
  });

  it('clears active dialogue on direct cross-user login() without React render-phase setState warnings', async () => {
    const user = userEvent.setup();
    setToken('user-a-jwt');

    const dialogueId = 'cccc3333-3333-3333-3333-333333333333';
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-a',
          email: 'user-a@example.com',
          displayName: 'User A',
          isGuest: false,
          targetCefr: 'A2',
        });
      }
      if (url === '/api/auth/login' && method === 'POST') {
        return jsonResponse({
          token: 'user-b-jwt',
          user: {
            id: 'user-b',
            email: 'user-b@example.com',
            displayName: 'User B',
            isGuest: false,
            targetCefr: 'B1',
          },
        });
      }
      if (url.startsWith('/api/curriculum/topics')) {
        return jsonResponse({ topics: [] });
      }
      if (url === '/api/practice/speaking/dialogue/start') {
        return jsonResponse({
          dialogueId,
          maxTurns: 4,
          currentTurn: 1,
          examinerQuestion: 'User A active question?',
          examinerAudioUrl: null,
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    function DirectLoginTrigger() {
      const { login, user: authUser } = useAuth();
      return (
        <div>
          <span data-testid="current-user-id">{authUser?.id ?? 'none'}</span>
          <button
            type="button"
            onClick={() => {
              void login({ email: 'user-b@example.com', password: 'Password123!' });
            }}
          >
            Direct Switch User B
          </button>
        </div>
      );
    }

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/practice/speaking?cefr=A2']}>
          <AuthProvider>
            <DirectLoginTrigger />
            <Routes>
              <Route path="/practice/speaking" element={<PracticePage initialSkill="Speaking" />} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('current-user-id')).toHaveTextContent('user-a');
    });

    await user.click(screen.getByRole('tab', { name: /Dialogue/i }));
    await user.click(screen.getByRole('button', { name: /Start Dialogue/i }));
    expect(await screen.findByText('User A active question?')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Direct Switch User B' }));

    await waitFor(() => {
      expect(screen.getByTestId('current-user-id')).toHaveTextContent('user-b');
    });

    expect(window.localStorage.getItem(DIALOGUE_STORAGE_KEY)).toBeNull();
    expect(screen.queryByText('User A active question?')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Monologue' })).toHaveAttribute('aria-selected', 'true');

    const reactRenderWarnings = consoleErrorSpy.mock.calls.filter((args) =>
      args.some(
        (arg) =>
          typeof arg === 'string' &&
          /Cannot update a component|while rendering a different component/i.test(arg)
      )
    );
    expect(reactRenderWarnings).toHaveLength(0);
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it('does not flash or render persisted userId-scoped dialogue while GET /api/auth/me is pending', async () => {
    const user = userEvent.setup();
    setToken('user-a-jwt');

    window.localStorage.setItem(
      DIALOGUE_STORAGE_KEY,
      JSON.stringify({
        dialogueId: 'dddd4444-4444-4444-4444-444444444444',
        userId: 'user-b',
        cefrLevel: 'A2',
        maxTurns: 4,
        currentTurn: 2,
        examinerQuestion: 'User B leaked question?',
        turns: [{ turnIndex: 1, examinerQuestion: 'Q1', userTranscript: 'A1' }],
      })
    );

    let resolveMe!: (res: Response) => void;
    const pendingMePromise = new Promise<Response>((resolve) => {
      resolveMe = resolve;
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return pendingMePromise;
      }
      if (url.startsWith('/api/curriculum/topics')) {
        return jsonResponse({ topics: [] });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderSpeaking('/practice/speaking?cefr=A2');

    // While /api/auth/me is pending, Dialogue mode is not auto-activated and User B's question is never rendered
    expect(screen.getByRole('tab', { name: 'Monologue' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText('User B leaked question?')).not.toBeInTheDocument();

    // Even if the user clicks the Dialogue tab before /api/auth/me resolves, User B's dialogue must NOT render
    await user.click(screen.getByRole('tab', { name: /Dialogue/i }));
    expect(screen.queryByText('User B leaked question?')).not.toBeInTheDocument();
    expect(screen.queryByText('Turn 2 / 4')).not.toBeInTheDocument();

    // Resolve /api/auth/me as User A -> mismatched storage is cleared and User B's question stays hidden
    resolveMe(
      jsonResponse({
        id: 'user-a',
        email: 'user-a@example.com',
        displayName: 'User A',
        isGuest: false,
        targetCefr: 'A2',
      })
    );

    await waitFor(() => {
      expect(window.localStorage.getItem(DIALOGUE_STORAGE_KEY)).toBeNull();
    });
    expect(screen.queryByText('User B leaked question?')).not.toBeInTheDocument();
  });
});
