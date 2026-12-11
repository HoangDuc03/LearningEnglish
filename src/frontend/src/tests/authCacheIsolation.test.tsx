import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { EXAM_SESSION_STORAGE_PREFIX, notifyUnauthorized, setToken } from '../api/tokenStorage';
import { AuthProvider, useAuth } from '../features/auth';
import { HistoryPage } from '../features/history';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderWithQueryClient(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...utils, queryClient };
}

describe('Auth & TanStack Query cache isolation', () => {
  it('clears User A cached history and exam storage when logging in directly as User B', async () => {
    const user = userEvent.setup();
    const userAId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const userBId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

    let activeUser: 'A' | 'B' = 'A';
    setToken('jwt-user-a');
    window.localStorage.setItem(
      `${EXAM_SESSION_STORAGE_PREFIX}exam-a`,
      JSON.stringify({ examId: 'exam-a', userId: userAId, status: 'InProgress' })
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/auth/me') {
        return jsonResponse({
          id: activeUser === 'A' ? userAId : userBId,
          email: activeUser === 'A' ? 'a@example.com' : 'b@example.com',
          displayName: activeUser === 'A' ? 'User A' : 'User B',
          isGuest: false,
          targetCefr: 'A2',
        });
      }

      if (url === '/api/auth/login' && method === 'POST') {
        activeUser = 'B';
        return jsonResponse({
          token: 'jwt-user-b',
          user: {
            id: userBId,
            email: 'b@example.com',
            displayName: 'User B',
            isGuest: false,
            targetCefr: 'B1',
          },
        });
      }

      if (url.startsWith('/api/history')) {
        if (activeUser === 'A') {
          return jsonResponse({
            items: [
              {
                attemptId: 'att-a1',
                kind: 'FourSkillExam',
                title: 'User A Private Exam',
                cefrLevel: 'A2',
                status: 'Submitted',
                score: 80,
                maxScore: 100,
                createdAtUtc: '2026-12-06T01:00:00Z',
              },
            ],
            totalCount: 1,
            page: 1,
            pageSize: 20,
          });
        }
        return jsonResponse({
          items: [
            {
              attemptId: 'att-b1',
              kind: 'Practice',
              title: 'User B Reading Drill',
              cefrLevel: 'B1',
              status: 'Completed',
              score: 9,
              maxScore: 10,
              createdAtUtc: '2026-12-06T02:00:00Z',
            },
          ],
          totalCount: 1,
          page: 1,
          pageSize: 20,
        });
      }

      if (url.startsWith('/api/curriculum/topics')) {
        return jsonResponse({ topics: [] });
      }

      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    const { queryClient } = renderWithQueryClient('/history');

    expect(await screen.findByText('User A Private Exam')).toBeInTheDocument();
    expect(queryClient.getQueryCache().getAll().length).toBeGreaterThan(0);

    // Navigate directly to /login without clicking Logout
    await user.click(screen.getByRole('button', { name: 'Log Out' }));
    expect(await screen.findByRole('button', { name: 'Log In' })).toBeInTheDocument();

    // Even if User A had cached queries or persisted exam storage, verify cleared
    expect(window.localStorage.getItem(`${EXAM_SESSION_STORAGE_PREFIX}exam-a`)).toBeNull();

    await user.type(screen.getByLabelText(/email/i), 'b@example.com');
    await user.type(screen.getByLabelText(/password/i), 'StrongPass123!');
    await user.click(screen.getByRole('button', { name: 'Log In' }));

    await screen.findByRole('link', { name: 'History' });
    await user.click(screen.getByRole('link', { name: 'History' }));

    expect(await screen.findByText('User B Reading Drill')).toBeInTheDocument();
    expect(screen.queryByText('User A Private Exam')).not.toBeInTheDocument();
  });

  it('clears queryClient and exam storage on 401 unauthorized while preserving cache on guest upgrade', async () => {
    const user = userEvent.setup();
    const guestId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

    setToken('guest-token-1');
    window.localStorage.setItem(
      `${EXAM_SESSION_STORAGE_PREFIX}exam-guest`,
      JSON.stringify({ examId: 'exam-guest', userId: guestId, status: 'InProgress' })
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/auth/me') {
        return jsonResponse({
          id: guestId,
          email: null,
          displayName: 'Guest Learner',
          isGuest: true,
          targetCefr: 'A2',
        });
      }
      if (url.startsWith('/api/history')) {
        return jsonResponse({
          items: [
            {
              attemptId: 'att-g1',
              kind: 'Practice',
              title: 'Guest Listening Practice',
              cefrLevel: 'A2',
              status: 'Completed',
              score: 5,
              maxScore: 5,
              createdAtUtc: '2026-12-06T03:00:00Z',
            },
          ],
          totalCount: 1,
          page: 1,
          pageSize: 20,
        });
      }
      if (url === '/api/auth/upgrade-guest' && method === 'POST') {
        return jsonResponse({
          token: 'upgraded-token-1',
          user: {
            id: guestId,
            email: 'saved@example.com',
            displayName: 'Saved User',
            isGuest: false,
            targetCefr: 'A2',
          },
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/history']}>
          <AppRoutes />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('Guest Listening Practice')).toBeInTheDocument();

    // Upgrade guest preserves same-userId cache
    await user.click(screen.getByRole('button', { name: 'Save Progress / Upgrade Account' }));
    await user.type(screen.getByLabelText(/email/i), 'saved@example.com');
    await user.type(screen.getByLabelText(/password/i), 'StrongPass123!');
    await user.click(screen.getByRole('button', { name: 'Save Account' }));

    await waitFor(() => {
      expect(screen.getByText('Saved User')).toBeInTheDocument();
    });
    expect(screen.getByText('Guest Listening Practice')).toBeInTheDocument();
    expect(window.localStorage.getItem(`${EXAM_SESSION_STORAGE_PREFIX}exam-guest`)).not.toBeNull();

    // Triggering 401 unauthorized clears queryClient and exam storage
    act(() => {
      notifyUnauthorized();
    });

    await waitFor(() => {
      const populatedQueries = queryClient
        .getQueryCache()
        .getAll()
        .filter((q) => q.state.data !== undefined);
      expect(populatedQueries).toHaveLength(0);
      expect(queryClient.getQueryCache().findAll({ queryKey: ['history', guestId] })).toHaveLength(
        0
      );
      expect(window.localStorage.getItem(`${EXAM_SESSION_STORAGE_PREFIX}exam-guest`)).toBeNull();
      expect(screen.queryByText('Guest Listening Practice')).not.toBeInTheDocument();
    });
  });

  it('evicts mounted HistoryPage User A data on direct login() as User B and on 401 -> login() as User B without unmounting', async () => {
    const user = userEvent.setup();
    const userAId = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
    const userBId = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';

    const userCId = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
    let activeUser: 'A' | 'B' | 'C' = 'A';
    setToken('jwt-mounted-a');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/auth/me') {
        return jsonResponse({
          id: activeUser === 'A' ? userAId : activeUser === 'B' ? userBId : userCId,
          email: `${activeUser.toLowerCase()}@example.com`,
          displayName: `User ${activeUser}`,
          isGuest: false,
          targetCefr: 'A2',
        });
      }
      if (url === '/api/auth/login' && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { email?: string };
        activeUser = body.email === 'c@example.com' ? 'C' : 'B';
        return jsonResponse({
          token: `jwt-mounted-${activeUser.toLowerCase()}`,
          user: {
            id: activeUser === 'C' ? userCId : userBId,
            email: `${activeUser.toLowerCase()}@example.com`,
            displayName: `User ${activeUser}`,
            isGuest: false,
            targetCefr: 'B1',
          },
        });
      }
      if (url.startsWith('/api/history')) {
        if (activeUser === 'A') {
          return jsonResponse({
            items: [
              {
                attemptId: 'att-secret-a',
                kind: 'FourSkillExam',
                title: 'User A Secret Attempt',
                cefrLevel: 'A2',
                status: 'Submitted',
                score: 90,
                maxScore: 100,
                createdAtUtc: '2026-12-06T01:00:00Z',
              },
            ],
            totalCount: 1,
            page: 1,
            pageSize: 20,
          });
        }
        if (activeUser === 'B') {
          return jsonResponse({
            items: [
              {
                attemptId: 'att-fresh-b',
                kind: 'Practice',
                title: 'User B Fresh Attempt',
                cefrLevel: 'B1',
                status: 'Completed',
                score: 10,
                maxScore: 10,
                createdAtUtc: '2026-12-06T02:00:00Z',
              },
            ],
            totalCount: 1,
            page: 1,
            pageSize: 20,
          });
        }
        return jsonResponse({
          items: [],
          totalCount: 0,
          page: 1,
          pageSize: 20,
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    function MountedAuthProbe() {
      const auth = useAuth();
      return (
        <div>
          <span data-testid="active-user">{auth.user?.displayName ?? 'none'}</span>
          <button
            type="button"
            onClick={() => void auth.login({ email: 'b@example.com', password: 'Password123!' })}
          >
            Direct Switch To B
          </button>
          <button
            type="button"
            onClick={() => void auth.login({ email: 'c@example.com', password: 'Password123!' })}
          >
            Direct Switch To C
          </button>
        </div>
      );
    }

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/history']}>
          <AuthProvider>
            <MountedAuthProbe />
            <HistoryPage />
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByText('User A Secret Attempt')).toBeInTheDocument();

    // 1. Direct login() as User B without Logout / unmount
    await user.click(screen.getByRole('button', { name: 'Direct Switch To B' }));

    expect(await screen.findByText('User B Fresh Attempt')).toBeInTheDocument();
    expect(screen.queryByText('User A Secret Attempt')).not.toBeInTheDocument();

    // 2. 401 unauthorized -> login() as User C (empty history) while mounted
    act(() => {
      notifyUnauthorized();
    });
    await waitFor(() => {
      expect(screen.getByTestId('active-user')).toHaveTextContent('none');
      expect(screen.queryByText('User B Fresh Attempt')).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Direct Switch To C' }));
    expect(await screen.findByText(/No attempts found/i)).toBeInTheDocument();
    expect(screen.queryByText('User B Fresh Attempt')).not.toBeInTheDocument();
    expect(screen.queryByText('User A Secret Attempt')).not.toBeInTheDocument();
  });
});
