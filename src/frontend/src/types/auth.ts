import type { CefrLevel } from './common';

export interface UserDto {
  id: string;
  email?: string | null;
  displayName: string;
  isGuest: boolean;
  targetCefr: CefrLevel;
}

export interface AuthResponse {
  token: string;
  user: UserDto;
}

export interface RegisterRequest {
  email: string;
  password: string;
  displayName: string;
  targetCefr: CefrLevel;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface GuestRequest {
  displayName?: string;
  targetCefr?: CefrLevel;
}

export interface UpgradeGuestRequest {
  email: string;
  password: string;
  displayName: string;
}
