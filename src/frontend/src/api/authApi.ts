import type {
  AuthResponse,
  GuestRequest,
  LoginRequest,
  RegisterRequest,
  UpgradeGuestRequest,
  UserDto,
} from '../types/auth';
import { apiFetch } from './client';

export const authApi = {
  register(payload: RegisterRequest): Promise<AuthResponse> {
    return apiFetch<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: payload,
      skipUnauthorizedHandler: true,
    });
  },

  login(payload: LoginRequest): Promise<AuthResponse> {
    return apiFetch<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: payload,
      skipUnauthorizedHandler: true,
    });
  },

  createGuest(payload: GuestRequest = {}): Promise<AuthResponse> {
    return apiFetch<AuthResponse>('/api/auth/guest', {
      method: 'POST',
      body: payload,
      skipUnauthorizedHandler: true,
    });
  },

  upgradeGuest(payload: UpgradeGuestRequest): Promise<AuthResponse> {
    return apiFetch<AuthResponse>('/api/auth/upgrade-guest', {
      method: 'POST',
      body: payload,
    });
  },

  getMe(): Promise<UserDto> {
    return apiFetch<UserDto>('/api/auth/me');
  },
};
