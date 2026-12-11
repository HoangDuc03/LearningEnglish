import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { setToken } from '../api/tokenStorage';
import { AuthProvider } from '../features/auth';
import { HistoryDetailPage, HistoryPage } from '../features/history';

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

function renderHistory(initialEntry = '/history') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AuthProvider>
          <LocationProbe />
          <Routes>
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/history/:attemptId" element={<HistoryDetailPage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('HistoryPage & HistoryDetailPage', () => {
  it('renders empty state with zero role="alert" banners, syncs filters to URL, and opens attempt detail', async () => {
    const user = userEvent.setup();
    setToken('history-jwt');

    const attemptId = '12121212-1212-1212-1212-121212121212';
    const requestedUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-hist',
          email: 'hist@example.com',
          displayName: 'History Learner',
          isGuest: false,
          targetCefr: 'B1',
        });
      }
      if (url.startsWith('/api/history?')) {
        if (url.includes('mode=FourSkillExam')) {
          return jsonResponse({
            items: [
              {
                attemptId,
                kind: 'FourSkillExam',
                title: 'Timed B1 Mock',
                cefrLevel: 'B1',
                status: 'TimedOut',
                score: 68,
                maxScore: 100,
                createdAtUtc: '2026-12-06T05:00:00Z',
              },
            ],
            totalCount: 1,
            page: 1,
            pageSize: 20,
          });
        }
        return jsonResponse({ items: [], totalCount: 0, page: 1, pageSize: 20 });
      }
      if (url === `/api/history/${attemptId}`) {
        return jsonResponse({
          attemptId,
          kind: 'FourSkillExam',
          title: 'Timed B1 Mock',
          cefrLevel: 'B1',
          status: 'TimedOut',
          score: 68,
          maxScore: 100,
          breakdown: { Listening: 75, Reading: 80, Writing: 60, Speaking: 57 },
          items: [
            {
              skill: 'Reading',
              questionType: 'Mcq',
              prompt: 'Main idea of passage?',
              userAnswer: 'City growth',
              correctAnswer: 'City growth',
              isCorrect: true,
              feedback: 'Well identified.',
            },
          ],
          overallFeedback: 'Strong reading and listening.',
          createdAtUtc: '2026-12-06T05:00:00Z',
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderHistory('/history');

    expect(await screen.findByText(/No attempts found/i)).toBeInTheDocument();
    // Critical contract: empty history MUST NOT render any role="alert"
    expect(screen.queryAllByRole('alert')).toHaveLength(0);

    await user.selectOptions(screen.getByRole('combobox', { name: /Mode/i }), 'FourSkillExam');
    await user.selectOptions(screen.getByRole('combobox', { name: /CEFR Level/i }), 'B1');

    await waitFor(() => {
      const loc = screen.getByTestId('location-probe').textContent ?? '';
      expect(loc).toContain('mode=FourSkillExam');
      expect(loc).toContain('cefr=B1');
    });

    expect(await screen.findByText('Timed B1 Mock')).toBeInTheDocument();
    expect(screen.getByText('TimedOut')).toBeInTheDocument();
    expect(screen.getByText('68 / 100')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Timed B1 Mock' }));

    expect(await screen.findByRole('heading', { name: 'Timed B1 Mock' })).toBeInTheDocument();
    expect(screen.getByText(/Score: 68 \/ 100/i)).toBeInTheDocument();
    expect(screen.getByText('Strong reading and listening.')).toBeInTheDocument();
    expect(screen.getByText('Well identified.')).toBeInTheDocument();
  });

  it('renders ProblemAlert on 404 missing attempt detail', async () => {
    setToken('history-jwt');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-hist',
          email: 'hist@example.com',
          displayName: 'History Learner',
          isGuest: false,
          targetCefr: 'B1',
        });
      }
      return jsonResponse(
        { title: 'Attempt not found', status: 404, detail: 'No matching attempt.' },
        404,
        'application/problem+json'
      );
    });

    renderHistory('/history/missing-id');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Attempt not found/i);
    expect(screen.getByRole('link', { name: /Back to History/i })).toHaveAttribute(
      'href',
      '/history'
    );
  });

  it('guards against null entries in items[] and renders Speaking Dialogue aiQuestionText', async () => {
    setToken('history-jwt');
    const attemptId = '34343434-3434-3434-3434-343434343434';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'user-hist',
          email: 'hist@example.com',
          displayName: 'History Learner',
          isGuest: false,
          targetCefr: 'B1',
        });
      }
      if (url === `/api/history/${attemptId}`) {
        return jsonResponse({
          attemptId,
          kind: 'Practice',
          title: 'Speaking Dialogue Session',
          cefrLevel: 'B1',
          status: 'Completed',
          score: 8,
          maxScore: 10,
          items: [
            null,
            {
              turnIndex: 1,
              aiQuestionText: 'Tell me about your hobbies.',
              userTranscript: 'I like painting and hiking.',
              feedback: 'Natural phrasing.',
            },
          ],
          overallFeedback: 'Great conversation.',
          createdAtUtc: '2026-12-06T05:00:00Z',
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderHistory(`/history/${attemptId}`);

    expect(await screen.findByRole('heading', { name: 'Speaking Dialogue Session' })).toBeInTheDocument();
    expect(screen.getByText('Tell me about your hobbies.')).toBeInTheDocument();
    expect(screen.getByText('I like painting and hiking.')).toBeInTheDocument();
    expect(screen.getByText('Natural phrasing.')).toBeInTheDocument();
  });
});
