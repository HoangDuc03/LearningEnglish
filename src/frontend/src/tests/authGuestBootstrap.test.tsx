import { StrictMode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { setToken, TOKEN_STORAGE_KEY } from '../api/tokenStorage';
import { AuthProvider, useAuth } from '../features/auth';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderAppAt(initialEntry: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Guest auto-bootstrap and upgrade flow', () => {
  it('auto-bootstraps guest session on non-auth route, persists token, and upgrades guest cleanly', async () => {
    const user = userEvent.setup();
    const guestId = '11111111-1111-1111-1111-111111111111';

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/auth/guest' && method === 'POST') {
        return jsonResponse(
          {
            token: 'guest-jwt-1',
            user: {
              id: guestId,
              email: null,
              displayName: 'Guest Learner',
              isGuest: true,
              targetCefr: 'A2',
            },
          },
          201
        );
      }

      if (url.startsWith('/api/curriculum/topics') && method === 'GET') {
        return jsonResponse({ topics: [] }, 200);
      }

      if (url === '/api/auth/upgrade-guest' && method === 'POST') {
        return jsonResponse(
          {
            token: 'registered-jwt-2',
            user: {
              id: guestId,
              email: 'learner@example.com',
              displayName: 'Saved Learner',
              isGuest: false,
              targetCefr: 'A2',
            },
          },
          200
        );
      }

      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    renderAppAt('/curriculum');

    const upgradeButton = await screen.findByRole('button', {
      name: 'Save Progress / Upgrade Account',
    });
    expect(upgradeButton).toBeInTheDocument();
    expect(window.localStorage.getItem(TOKEN_STORAGE_KEY)).toBe('guest-jwt-1');

    // E2E selector contract: no button on non-login pages may match /continue as guest|guest/i
    const guestButtons = screen.queryAllByRole('button', {
      name: /continue as guest|guest/i,
    });
    expect(guestButtons).toHaveLength(0);

    await user.click(upgradeButton);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeInTheDocument();

    await user.type(screen.getByLabelText(/email/i), 'learner@example.com');
    await user.type(screen.getByLabelText(/password/i), 'StrongPass123!');
    const nameInput = screen.getByLabelText(/display name/i);
    await user.clear(nameInput);
    await user.type(nameInput, 'Saved Learner');

    await user.click(screen.getByRole('button', { name: 'Save Account' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    expect(window.localStorage.getItem(TOKEN_STORAGE_KEY)).toBe('registered-jwt-2');
    expect(
      screen.queryByRole('button', { name: 'Save Progress / Upgrade Account' })
    ).not.toBeInTheDocument();
    expect(screen.getByText('Saved Learner')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/upgrade-guest',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('does not auto-bootstrap guest session when visiting /login', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    renderAppAt('/login');

    expect(await screen.findByRole('button', { name: 'Log In' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue as Guest' })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('resolves AuthProvider bootstrap cleanly under React.StrictMode for both existing token and guest bootstrap', async () => {
    function AuthStatusProbe() {
      const { user, isLoading } = useAuth();
      if (isLoading) {
        return <div data-testid="strict-auth">loading</div>;
      }
      return <div data-testid="strict-auth">{user ? user.id : 'anonymous'}</div>;
    }

    // 1. Existing token -> GET /api/auth/me resolves cleanly under StrictMode
    setToken('strict-jwt');
    const meFetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return jsonResponse({
          id: 'strict-user-1',
          email: 'strict@example.com',
          displayName: 'Strict User',
          isGuest: false,
          targetCefr: 'B1',
        });
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    const client1 = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const firstRender = render(
      <StrictMode>
        <QueryClientProvider client={client1}>
          <MemoryRouter initialEntries={['/curriculum']}>
            <AuthProvider>
              <AuthStatusProbe />
            </AuthProvider>
          </MemoryRouter>
        </QueryClientProvider>
      </StrictMode>
    );

    await waitFor(() => {
      expect(screen.getByTestId('strict-auth')).toHaveTextContent('strict-user-1');
    });
    expect(meFetchSpy).toHaveBeenCalledTimes(1);
    firstRender.unmount();

    // 2. No token -> POST /api/auth/guest resolves cleanly once under StrictMode
    window.localStorage.clear();
    const guestFetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/guest' && init?.method === 'POST') {
        return jsonResponse(
          {
            token: 'strict-guest-jwt',
            user: {
              id: 'strict-guest-1',
              email: null,
              displayName: 'Guest',
              isGuest: true,
              targetCefr: 'A2',
            },
          },
          201
        );
      }
      return jsonResponse({ title: 'Not Found', status: 404 }, 404);
    });

    const client2 = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <StrictMode>
        <QueryClientProvider client={client2}>
          <MemoryRouter initialEntries={['/curriculum']}>
            <AuthProvider>
              <AuthStatusProbe />
            </AuthProvider>
          </MemoryRouter>
        </QueryClientProvider>
      </StrictMode>
    );

    await waitFor(() => {
      expect(screen.getByTestId('strict-auth')).toHaveTextContent('strict-guest-1');
    });
    expect(guestFetchSpy).toHaveBeenCalledTimes(1);
  });
});
