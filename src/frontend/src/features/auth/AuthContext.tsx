import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { authApi } from '../../api/authApi';
import { ApiError } from '../../api/client';
import { queryKeys } from '../../api/queryKeys';
import {
  clearPersistedDialogueStorage,
  clearPersistedExamStorage,
  clearToken,
  DIALOGUE_STORAGE_KEY,
  EXAM_SESSION_STORAGE_PREFIX,
  getToken,
  notifyLogout,
  setToken,
  subscribeUnauthorized,
} from '../../api/tokenStorage';
import type {
  GuestRequest,
  LoginRequest,
  RegisterRequest,
  UpgradeGuestRequest,
  UserDto,
} from '../../types/auth';
import type { ProblemDetails } from '../../types/common';

interface AuthContextValue {
  user: UserDto | null;
  token: string | null;
  isLoading: boolean;
  error: ProblemDetails | null;
  login: (payload: LoginRequest) => Promise<UserDto>;
  register: (payload: RegisterRequest) => Promise<UserDto>;
  continueAsGuest: (payload?: GuestRequest) => Promise<UserDto>;
  upgradeGuest: (payload: UpgradeGuestRequest) => Promise<UserDto>;
  logout: () => void;
  refreshMe: () => Promise<UserDto | null>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function isAuthRoute(pathname: string): boolean {
  return pathname === '/login' || pathname === '/register';
}

function toProblem(err: unknown, fallbackTitle: string): ProblemDetails {
  if (err instanceof ApiError) {
    return err.problem;
  }
  if (err instanceof Error) {
    return { title: fallbackTitle, status: 500, detail: err.message };
  }
  return { title: fallbackTitle, status: 500 };
}

function hasMismatchedPersistedDialogue(userId: string): boolean {
  try {
    const raw = window.localStorage.getItem(DIALOGUE_STORAGE_KEY);
    if (!raw) {
      return false;
    }
    const parsed = JSON.parse(raw) as unknown;
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      'userId' in parsed &&
      typeof (parsed as { userId?: unknown }).userId === 'string' &&
      (parsed as { userId: string }).userId !== userId
    );
  } catch {
    return false;
  }
}

function hasMismatchedPersistedExam(userId: string): boolean {
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith(EXAM_SESSION_STORAGE_PREFIX)) {
        continue;
      }
      const raw = window.localStorage.getItem(key);
      if (!raw) {
        continue;
      }
      const parsed = JSON.parse(raw) as unknown;
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'userId' in parsed &&
        typeof (parsed as { userId?: unknown }).userId === 'string' &&
        (parsed as { userId: string }).userId !== userId
      ) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

type BootstrapOutcome =
  | { kind: 'me'; token: string; user: UserDto }
  | { kind: 'guest'; token: string; user: UserDto }
  | { kind: 'error'; problem: ProblemDetails }
  | { kind: 'noop' };

interface InFlightBootstrap {
  token: string | null;
  onAuthRoute: boolean;
  promise: Promise<BootstrapOutcome>;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const queryClient = useQueryClient();
  const [user, setUser] = useState<UserDto | null>(null);
  const [token, setTokenState] = useState<string | null>(() => getToken());
  const [isLoading, setIsLoading] = useState<boolean>(() => {
    const existing = getToken();
    return Boolean(existing) || !isAuthRoute(location.pathname);
  });
  const [error, setError] = useState<ProblemDetails | null>(null);
  const bootstrapInFlightRef = useRef<InFlightBootstrap | null>(null);
  const unauthorizedTriggeredRef = useRef(false);
  const currentUserIdRef = useRef<string | null>(null);

  const clearAllQueryCaches = useCallback(() => {
    void queryClient.cancelQueries();
    queryClient.removeQueries();
    queryClient.clear();
    void queryClient.resetQueries();
  }, [queryClient]);

  const applySession = useCallback(
    (nextToken: string, nextUser: UserDto, preserveCacheOnSameUser = false) => {
      unauthorizedTriggeredRef.current = false;
      setToken(nextToken);
      setTokenState(nextToken);

      const prevUserId = currentUserIdRef.current;
      const userChanged = prevUserId !== null && prevUserId !== nextUser.id;
      const hasMismatchedStorage =
        hasMismatchedPersistedDialogue(nextUser.id) || hasMismatchedPersistedExam(nextUser.id);

      if (!preserveCacheOnSameUser || userChanged) {
        clearAllQueryCaches();
      } else {
        void queryClient.invalidateQueries({ queryKey: queryKeys.auth.me() });
      }

      if (userChanged || hasMismatchedStorage) {
        clearPersistedDialogueStorage();
        clearPersistedExamStorage();
        notifyLogout();
      }

      currentUserIdRef.current = nextUser.id;
      setUser(nextUser);
      setError(null);
    },
    [clearAllQueryCaches, queryClient]
  );

  useEffect(() => {
    return subscribeUnauthorized(() => {
      unauthorizedTriggeredRef.current = true;
      currentUserIdRef.current = null;
      clearToken();
      clearPersistedDialogueStorage();
      clearPersistedExamStorage();
      notifyLogout();
      clearAllQueryCaches();
      setTokenState(null);
      setUser(null);
      setError({
        title: 'Session expired',
        status: 401,
        detail: 'Your session is no longer valid. Please log in or start a new session.',
      });
    });
  }, [clearAllQueryCaches]);

  useEffect(() => {
    const onAuthRoute = isAuthRoute(location.pathname);
    const currentToken = getToken();

    if (user && currentToken) {
      setIsLoading(false);
      return;
    }

    if (!currentToken && onAuthRoute) {
      setIsLoading(false);
      return;
    }

    if (!currentToken && unauthorizedTriggeredRef.current) {
      setIsLoading(false);
      return;
    }

    let active = true;
    setIsLoading(true);

    const existing = bootstrapInFlightRef.current;
    let pending: Promise<BootstrapOutcome>;

    if (existing && existing.token === currentToken && existing.onAuthRoute === onAuthRoute) {
      pending = existing.promise;
    } else {
      const created = (async (): Promise<BootstrapOutcome> => {
        try {
          if (currentToken) {
            try {
              const me = await authApi.getMe();
              return { kind: 'me', token: currentToken, user: me };
            } catch (err) {
              if (!(err instanceof ApiError && err.status === 401)) {
                return {
                  kind: 'error',
                  problem: toProblem(err, 'Unable to load current session'),
                };
              }
              if (onAuthRoute) {
                return { kind: 'noop' };
              }
            }
          }

          if (!onAuthRoute) {
            const guestSession = await authApi.createGuest({ targetCefr: 'A2' });
            return { kind: 'guest', token: guestSession.token, user: guestSession.user };
          }

          return { kind: 'noop' };
        } catch (err) {
          return {
            kind: 'error',
            problem: toProblem(err, 'Failed to initialize learning session'),
          };
        }
      })();

      const entry: InFlightBootstrap = {
        token: currentToken,
        onAuthRoute,
        promise: created,
      };
      bootstrapInFlightRef.current = entry;
      void created.finally(() => {
        if (bootstrapInFlightRef.current === entry) {
          bootstrapInFlightRef.current = null;
        }
      });
      pending = created;
    }

    void pending.then((outcome) => {
      if (!active) {
        return;
      }
      if (outcome.kind === 'me') {
        setTokenState(outcome.token);
        if (
          hasMismatchedPersistedDialogue(outcome.user.id) ||
          hasMismatchedPersistedExam(outcome.user.id)
        ) {
          clearPersistedDialogueStorage();
          clearPersistedExamStorage();
          notifyLogout();
        }
        currentUserIdRef.current = outcome.user.id;
        setUser(outcome.user);
        setError(null);
      } else if (outcome.kind === 'guest') {
        applySession(outcome.token, outcome.user);
      } else if (outcome.kind === 'error') {
        setError(outcome.problem);
      }
      setIsLoading(false);
    });

    return () => {
      active = false;
    };
  }, [applySession, location.pathname, user]);

  const login = useCallback(
    async (payload: LoginRequest): Promise<UserDto> => {
      const response = await authApi.login(payload);
      applySession(response.token, response.user);
      return response.user;
    },
    [applySession]
  );

  const register = useCallback(
    async (payload: RegisterRequest): Promise<UserDto> => {
      const response = await authApi.register(payload);
      applySession(response.token, response.user);
      return response.user;
    },
    [applySession]
  );

  const continueAsGuest = useCallback(
    async (payload: GuestRequest = {}): Promise<UserDto> => {
      const response = await authApi.createGuest(payload);
      applySession(response.token, response.user);
      return response.user;
    },
    [applySession]
  );

  const upgradeGuest = useCallback(
    async (payload: UpgradeGuestRequest): Promise<UserDto> => {
      const response = await authApi.upgradeGuest(payload);
      applySession(response.token, response.user, true);
      return response.user;
    },
    [applySession]
  );

  const logout = useCallback(() => {
    unauthorizedTriggeredRef.current = false;
    currentUserIdRef.current = null;
    clearToken();
    clearPersistedDialogueStorage();
    clearPersistedExamStorage();
    notifyLogout();
    setTokenState(null);
    setUser(null);
    setError(null);
    clearAllQueryCaches();
  }, [clearAllQueryCaches]);

  const refreshMe = useCallback(async (): Promise<UserDto | null> => {
    const existing = getToken();
    if (!existing) {
      return null;
    }
    const me = await authApi.getMe();
    setTokenState(existing);
    const prevUserId = currentUserIdRef.current;
    const userChanged = prevUserId !== null && prevUserId !== me.id;
    if (
      userChanged ||
      hasMismatchedPersistedDialogue(me.id) ||
      hasMismatchedPersistedExam(me.id)
    ) {
      if (userChanged) {
        clearAllQueryCaches();
      }
      clearPersistedDialogueStorage();
      clearPersistedExamStorage();
      notifyLogout();
    }
    currentUserIdRef.current = me.id;
    setUser(me);
    return me;
  }, [clearAllQueryCaches]);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token,
      isLoading,
      error,
      login,
      register,
      continueAsGuest,
      upgradeGuest,
      logout,
      refreshMe,
      clearError,
    }),
    [user, token, isLoading, error, login, register, continueAsGuest, upgradeGuest, logout, refreshMe, clearError]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}

export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext) ?? null;
}
