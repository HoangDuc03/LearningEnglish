import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setToken } from '../api/tokenStorage';
import { AudioPlayer } from '../components/AudioPlayer';
import { AuthProvider } from '../features/auth';
import { PracticePage } from '../features/practice';

function jsonResponse(body: unknown, status = 200, contentType = 'application/json'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': contentType },
  });
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{`${location.pathname}${location.search}`}</div>;
}

function renderPractice(initialEntry: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AuthProvider>
          <LocationProbe />
          <Routes>
            <Route path="/practice" element={<PracticePage />} />
            <Route path="/practice/listening" element={<PracticePage initialSkill="Listening" />} />
            <Route path="/practice/speaking" element={<PracticePage initialSkill="Speaking" />} />
            <Route path="/practice/reading" element={<PracticePage initialSkill="Reading" />} />
            <Route path="/practice/writing" element={<PracticePage initialSkill="Writing" />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Listening Practice Workspace (#9)', () => {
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

  it('deep-links topicId+cefr, fetches Bearer audio Blob, hides transcript pre-submit, reveals post-submit, and allows unlimited replays', async () => {
    const user = userEvent.setup();
    setToken('test-jwt');
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);

    const createUrlSpy = vi.fn().mockReturnValue('blob:listening-audio-1');
    const revokeUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createUrlSpy,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeUrlSpy,
    });

    const topicId = '33333333-3333-3333-3333-333333333333';
    const sessionId = '44444444-4444-4444-4444-444444444444';
    const q1Id = '55555555-5555-5555-5555-555555555551';
    const q2Id = '55555555-5555-5555-5555-555555555552';

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-1',
          email: 'learner@example.com',
          displayName: 'Learner',
          isGuest: false,
          targetCefr: 'A2',
        });
      }
      if (url.startsWith('/api/curriculum/topics')) {
        return jsonResponse({
          topics: [
            {
              id: topicId,
              cefrLevel: 'A2',
              startupLevel: 2,
              unitNumber: 5,
              slug: 'l2-u05-city-life',
              title: 'City Life',
              description: 'Getting around town.',
              grammarFocus: ['Past simple'],
              vocabularyFocus: ['Directions'],
              gseRange: '34-40',
            },
          ],
        });
      }
      if (url === '/api/practice/listening/generate') {
        return jsonResponse({
          sessionId,
          title: 'At the Train Station',
          audioAssetId: '66666666-6666-6666-6666-666666666666',
          audioUrl: '/api/media/audio/66666666-6666-6666-6666-666666666666',
          maxPlays: null,
          questions: [
            {
              id: q1Id,
              skill: 'Listening',
              questionType: 'Mcq',
              prompt: 'Which platform does the train leave from?',
              options: ['Platform 2', 'Platform 4'],
            },
            {
              id: q2Id,
              skill: 'Listening',
              questionType: 'GapFill',
              prompt: 'The ticket costs ____ pounds.',
            },
          ],
        });
      }
      if (url === '/api/media/audio/66666666-6666-6666-6666-666666666666') {
        return new Response(new Uint8Array([82, 73, 70, 70]), {
          status: 200,
          headers: { 'Content-Type': 'audio/wav' },
        });
      }
      if (url === `/api/practice/listening/${sessionId}/submit`) {
        return jsonResponse({
          score: 2,
          maxScore: 2,
          transcript: 'Passenger: Which platform? Clerk: Platform 4, and the ticket costs 12 pounds.',
          perQuestionFeedback: [
            {
              questionId: q1Id,
              userAnswer: 'Platform 4',
              correctAnswer: 'Platform 4',
              isCorrect: true,
              feedback: 'Correct! The clerk explicitly mentions Platform 4.',
            },
            {
              questionId: q2Id,
              userAnswer: '12',
              correctAnswer: '12',
              isCorrect: true,
              feedback: 'Exact amount matched.',
            },
          ],
          overallFeedback: 'Great listening comprehension!',
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderPractice(`/practice/listening?topicId=${topicId}&cefr=A2`);

    const topicCheckbox = await screen.findByRole('checkbox', { name: /City Life/i });
    expect(topicCheckbox).toBeChecked();

    await user.click(screen.getByRole('button', { name: /Generate Listening/i }));

    expect(await screen.findByText('At the Train Station')).toBeInTheDocument();

    // Transcript MUST NOT be in DOM before submission
    expect(screen.queryByText(/transcript/i)).not.toBeInTheDocument();

    // Audio blob fetched with Bearer header & Object URL created
    await waitFor(() => {
      const audioCall = fetchSpy.mock.calls.find(
        ([callUrl]) => callUrl === '/api/media/audio/66666666-6666-6666-6666-666666666666'
      );
      expect(audioCall).toBeDefined();
      const hdrs = audioCall?.[1]?.headers as Record<string, string> | undefined;
      expect(hdrs?.['Authorization']).toBe('Bearer test-jwt');
    });

    const playBtn = await screen.findByRole('button', { name: /Play Audio/i });
    expect(screen.queryByText(/plays remaining:\s*0/i)).not.toBeInTheDocument();
    await user.click(playBtn);
    await user.click(screen.getByRole('button', { name: /Replay Audio/i }));
    await user.click(screen.getByRole('button', { name: /Replay Audio/i }));
    expect(screen.getByText(/Played 3 times/i)).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Platform 4' }));
    await user.type(screen.getByLabelText(/Answer for Question 2/i), '12');

    await user.click(screen.getByRole('button', { name: /Submit Answers/i }));

    expect(await screen.findByText(/Score: 2 \/ 2/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Transcript' })).toBeInTheDocument();
    expect(
      screen.getByText(/Passenger: Which platform\? Clerk: Platform 4/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText('Correct! The clerk explicitly mentions Platform 4.')
    ).toBeInTheDocument();
    expect(screen.getByText('Great listening comprehension!')).toBeInTheDocument();

    // Switching tabs preserves ?cefr=A2 and ?topicId=...
    await user.click(screen.getByRole('tab', { name: 'Reading' }));
    const nextLocation = screen.getByTestId('location-probe').textContent ?? '';
    const [nextPath, nextSearch = ''] = nextLocation.split('?');
    const nextParams = new URLSearchParams(nextSearch);
    expect(nextPath).toBe('/practice/reading');
    expect(nextParams.get('cefr')).toBe('A2');
    expect(nextParams.get('topicId')).toBe(topicId);
  });

  it('enforces maxPlays limit when positive and renders ProblemAlert on 502 error', async () => {
    const user = userEvent.setup();
    setToken('test-jwt');
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);

    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:limited-audio');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const sessionId = '77777777-7777-7777-7777-777777777777';
    const q1Id = '88888888-8888-8888-8888-888888888881';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-1',
          email: 'learner@example.com',
          displayName: 'Learner',
          isGuest: false,
          targetCefr: 'B1',
        });
      }
      if (url.startsWith('/api/curriculum/topics')) {
        return jsonResponse({ topics: [] });
      }
      if (url === '/api/practice/listening/generate') {
        return jsonResponse({
          sessionId,
          title: 'Weather Forecast',
          audioUrl: '/api/media/audio/asset-99',
          maxPlays: 2,
          questions: [
            {
              id: q1Id,
              skill: 'Listening',
              questionType: 'Mcq',
              prompt: 'What will the weather be like tomorrow?',
              options: ['Sunny', 'Rainy'],
            },
          ],
        });
      }
      if (url === '/api/media/audio/asset-99') {
        return new Response(new Uint8Array([82, 73, 70, 70]), {
          status: 200,
          headers: { 'Content-Type': 'audio/wav' },
        });
      }
      if (url === `/api/practice/listening/${sessionId}/submit`) {
        return jsonResponse(
          {
            title: 'AI Gateway Error',
            status: 502,
            detail: 'Upstream AI endpoint timed out.',
          },
          502,
          'application/problem+json'
        );
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderPractice('/practice/listening?cefr=B1');

    await user.click(screen.getByRole('button', { name: /Generate Listening/i }));
    expect(await screen.findByText('Weather Forecast')).toBeInTheDocument();
    expect(screen.getByText(/Plays remaining: 2 \/ 2/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Play Audio/i }));
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Replay Audio/i }));
    expect(screen.getByText(/Plays remaining: 0 \/ 2/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Replay Audio/i })).toBeDisabled();

    const sunnyRadio = screen.getByRole('radio', { name: 'Sunny' });
    await user.click(sunnyRadio);
    await user.click(screen.getByRole('button', { name: /Submit Answers/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/AI Gateway Error/i);
    expect(alert).toHaveTextContent(/Upstream AI endpoint timed out/i);
    expect(sunnyRadio).toBeChecked();
  });

  it('AudioPlayer allows pause+resume without double-counting, rolls back failed el.play(), and uniquely labels <audio>', async () => {
    const user = userEvent.setup();
    setToken('test-jwt');

    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:audio-regression');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(new Error('NotAllowedError'))
      .mockResolvedValue(undefined);
    const pauseSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => undefined);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/media/audio/reg-clip') {
        return new Response(new Uint8Array([82, 73, 70, 70]), {
          status: 200,
          headers: { 'Content-Type': 'audio/wav' },
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    render(<AudioPlayer audioUrl="/api/media/audio/reg-clip" maxPlays={2} label="Listening Audio" />);

    const audioEl = await screen.findByLabelText('Listening Audio');
    expect(audioEl.tagName).toBe('AUDIO');
    expect(screen.getByText(/Plays remaining: 2 \/ 2/i)).toBeInTheDocument();

    // 1. Custom button click where el.play() rejects -> rolls back and does NOT swallow next native play
    await user.click(screen.getByRole('button', { name: /Play Audio/i }));
    await waitFor(() => {
      expect(screen.getByText(/Plays remaining: 2 \/ 2/i)).toBeInTheDocument();
    });
    expect(playSpy).toHaveBeenCalledTimes(1);

    // 2. Native play starts pass 1 -> pause + resume mid-track must NOT double-count
    fireEvent.play(audioEl);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();

    fireEvent.pause(audioEl);
    fireEvent.play(audioEl);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();
    expect(pauseSpy).not.toHaveBeenCalled();

    // 3. Track ends -> native play starts final pass 2 -> pause + resume allowed on final pass
    fireEvent.ended(audioEl);
    fireEvent.play(audioEl);
    expect(screen.getByText(/Plays remaining: 0 \/ 2/i)).toBeInTheDocument();

    fireEvent.pause(audioEl);
    fireEvent.play(audioEl);
    expect(pauseSpy).not.toHaveBeenCalled();
    expect(screen.getByText(/Plays remaining: 0 \/ 2/i)).toBeInTheDocument();

    // 4. Track ends -> attempting pass 3 beyond maxPlays pauses immediately
    fireEvent.ended(audioEl);
    fireEvent.play(audioEl);
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Plays remaining: 0 \/ 2/i)).toBeInTheDocument();
  });

  it('PracticePage clears selectedTopicIds when ?topicId= is removed and resets activeSkill on /practice navigation', async () => {
    const user = userEvent.setup();
    setToken('test-jwt');

    const topicId = 't1111111-1111-1111-1111-111111111111';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-1',
          email: 'learner@example.com',
          displayName: 'Learner',
          isGuest: false,
          targetCefr: 'B2',
        });
      }
      if (url.startsWith('/api/curriculum/topics')) {
        return jsonResponse({
          topics: [
            {
              id: topicId,
              cefrLevel: 'B2',
              startupLevel: 6,
              unitNumber: 1,
              slug: 'l6-u01-global-trends',
              title: 'Global Trends',
              description: 'Discussing modern society.',
              grammarFocus: ['Present perfect continuous'],
              vocabularyFocus: ['Globalisation'],
              gseRange: '59-66',
            },
          ],
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    function NavControls() {
      const navigate = useNavigate();
      return (
        <div>
          <button
            type="button"
            onClick={() => navigate('/practice/listening?cefr=B2')}
          >
            Drop Topic Param
          </button>
          <button type="button" onClick={() => navigate('/practice/speaking?cefr=B2')}>
            Go Speaking
          </button>
          <button type="button" onClick={() => navigate('/practice')}>
            Go Practice Root
          </button>
        </div>
      );
    }

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/practice/listening?topicId=${topicId}&cefr=B2`]}>
          <AuthProvider>
            <NavControls />
            <Routes>
              <Route path="/practice" element={<PracticePage />} />
              <Route path="/practice/listening" element={<PracticePage initialSkill="Listening" />} />
              <Route path="/practice/speaking" element={<PracticePage initialSkill="Speaking" />} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const checkbox = await screen.findByRole('checkbox', { name: /Global Trends/i });
    expect(checkbox).toBeChecked();

    await user.click(screen.getByRole('button', { name: 'Drop Topic Param' }));
    await waitFor(() => {
      expect(checkbox).not.toBeChecked();
    });

    await user.click(screen.getByRole('button', { name: 'Go Speaking' }));
    expect(screen.getByRole('tab', { name: 'Speaking' })).toHaveAttribute('aria-selected', 'true');

    await user.click(screen.getByRole('button', { name: 'Go Practice Root' }));
    expect(screen.getByRole('tab', { name: 'Listening' })).toHaveAttribute('aria-selected', 'true');
  });

  it('AudioPlayer recovers cleanly from rapid double-click async el.play() rejections without stranding isPassInProgressRef', async () => {
    setToken('test-jwt');

    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:audio-double-click');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    let rejectFirst!: (reason?: unknown) => void;
    let rejectSecond!: (reason?: unknown) => void;
    const firstPromise = new Promise<void>((_, reject) => {
      rejectFirst = reject;
    });
    const secondPromise = new Promise<void>((_, reject) => {
      rejectSecond = reject;
    });

    let resolveThird!: () => void;
    let rejectFourth!: (reason?: unknown) => void;
    const thirdPromise = new Promise<void>((resolve) => {
      resolveThird = resolve;
    });
    const fourthPromise = new Promise<void>((_, reject) => {
      rejectFourth = reject;
    });

    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockReturnValueOnce(firstPromise)
      .mockReturnValueOnce(secondPromise)
      .mockReturnValueOnce(thirdPromise)
      .mockReturnValueOnce(fourthPromise);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/media/audio/double-click') {
        return new Response(new Uint8Array([82, 73, 70, 70]), {
          status: 200,
          headers: { 'Content-Type': 'audio/wav' },
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    const firstPlayer = render(
      <AudioPlayer audioUrl="/api/media/audio/double-click" maxPlays={2} label="Listening Audio" />
    );

    const audioEl = await screen.findByLabelText('Listening Audio');
    const playBtn = screen.getByRole('button', { name: /Play Audio/i });
    expect(screen.getByText(/Plays remaining: 2 \/ 2/i)).toBeInTheDocument();

    // Rapid double-click before either el.play() promise settles
    fireEvent.click(playBtn);
    fireEvent.click(playBtn);
    expect(playSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/Plays remaining: 0 \/ 2/i)).toBeInTheDocument();

    // Reject both pending promises
    rejectFirst(new Error('NotAllowedError 1'));
    rejectSecond(new Error('NotAllowedError 2'));

    await waitFor(() => {
      expect(screen.getByText(/Plays remaining: 2 \/ 2/i)).toBeInTheDocument();
    });

    // Subsequent native <audio> play MUST count cleanly (isPassInProgressRef was not stranded as true)
    fireEvent.play(audioEl);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();
    firstPlayer.unmount();

    // Verify partial failure on rapid double-click (attempt 1 resolves, attempt 2 rejects)
    render(
      <AudioPlayer audioUrl="/api/media/audio/double-click" maxPlays={2} label="Listening Audio" />
    );
    const audioEl2 = await screen.findByLabelText('Listening Audio');
    const playBtn2 = screen.getByRole('button', { name: /Play Audio/i });
    fireEvent.click(playBtn2);
    fireEvent.click(playBtn2);
    resolveThird();
    rejectFourth(new Error('NotAllowedError 4'));
    await waitFor(() => {
      expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();
    });
    // Mid-pass pause+resume remains protected because attempt 1 succeeded
    fireEvent.pause(audioEl2);
    fireEvent.play(audioEl2);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();
  });
});
