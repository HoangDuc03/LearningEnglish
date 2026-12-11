import { useEffect, useMemo, useRef, useState } from 'react';

export type TimerUrgency = 'normal' | 'warning' | 'critical' | 'expired';

export interface UseExamTimerOptions {
  expiresAtUtc: string | null | undefined;
  enabled: boolean;
  onExpire: () => void;
}

export interface UseExamTimerResult {
  remainingSeconds: number;
  formattedTime: string;
  urgency: TimerUrgency;
  isExpired: boolean;
  announcement: string;
}

function computeRemainingSeconds(expiresAtUtc: string | null | undefined): number {
  if (!expiresAtUtc) {
    return 0;
  }
  const expiresMs = Date.parse(expiresAtUtc);
  if (Number.isNaN(expiresMs)) {
    return 0;
  }
  const diffMs = expiresMs - Date.now();
  if (diffMs <= 0) {
    return 0;
  }
  return Math.ceil(diffMs / 1000);
}

export function formatRemainingTime(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;

  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function useExamTimer({
  expiresAtUtc,
  enabled,
  onExpire,
}: UseExamTimerOptions): UseExamTimerResult {
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  const hasExpiredRef = useRef(false);
  const lastExpiresAtRef = useRef<string | null | undefined>(expiresAtUtc);
  const lastEnabledRef = useRef<boolean>(enabled);

  const [syncedState, setSyncedState] = useState<{
    enabled: boolean;
    expiresAtUtc: string | null | undefined;
    seconds: number;
  }>(() => ({
    enabled,
    expiresAtUtc,
    seconds: enabled ? computeRemainingSeconds(expiresAtUtc) : 0,
  }));

  if (lastExpiresAtRef.current !== expiresAtUtc || lastEnabledRef.current !== enabled) {
    lastExpiresAtRef.current = expiresAtUtc;
    lastEnabledRef.current = enabled;
    hasExpiredRef.current = false;
  }

  const isSynced =
    syncedState.enabled === enabled && syncedState.expiresAtUtc === expiresAtUtc;
  const remainingSeconds = isSynced
    ? syncedState.seconds
    : enabled
      ? computeRemainingSeconds(expiresAtUtc)
      : 0;

  useEffect(() => {
    if (!enabled || !expiresAtUtc) {
      hasExpiredRef.current = false;
      setSyncedState({ enabled, expiresAtUtc, seconds: 0 });
      return;
    }

    const expiresMs = Date.parse(expiresAtUtc);
    if (Number.isNaN(expiresMs)) {
      setSyncedState({ enabled, expiresAtUtc, seconds: 0 });
      return;
    }

    const tick = (): boolean => {
      const next = computeRemainingSeconds(expiresAtUtc);
      setSyncedState({ enabled, expiresAtUtc, seconds: next });
      if (next <= 0) {
        if (!hasExpiredRef.current) {
          hasExpiredRef.current = true;
          onExpireRef.current();
        }
        return true;
      }
      return false;
    };

    const alreadyExpired = tick();
    if (alreadyExpired) {
      return;
    }

    const intervalId = window.setInterval(() => {
      const done = tick();
      if (done) {
        window.clearInterval(intervalId);
      }
    }, 1000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [enabled, expiresAtUtc]);

  const hasValidExpiry = Boolean(expiresAtUtc) && !Number.isNaN(Date.parse(expiresAtUtc ?? ''));

  const urgency: TimerUrgency = useMemo(() => {
    if (!enabled || !hasValidExpiry) {
      return 'normal';
    }
    if (remainingSeconds <= 0) {
      return 'expired';
    }
    if (remainingSeconds < 60) {
      return 'critical';
    }
    if (remainingSeconds < 300) {
      return 'warning';
    }
    return 'normal';
  }, [enabled, hasValidExpiry, remainingSeconds]);

  const formattedTime = useMemo(
    () => (enabled && hasValidExpiry ? formatRemainingTime(remainingSeconds) : '00:00'),
    [enabled, hasValidExpiry, remainingSeconds]
  );

  const announcement = useMemo(() => {
    if (!enabled) {
      return '';
    }
    if (urgency === 'expired') {
      return 'Time expired. Locking answers and submitting exam.';
    }
    if (urgency === 'critical') {
      return 'Less than 1 minute remaining.';
    }
    if (urgency === 'warning') {
      return 'Less than 5 minutes remaining.';
    }
    return '';
  }, [enabled, urgency]);

  return {
    remainingSeconds,
    formattedTime,
    urgency,
    isExpired: enabled && hasValidExpiry && remainingSeconds <= 0,
    announcement,
  };
}
