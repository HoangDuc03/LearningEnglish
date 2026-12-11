import { useCallback, useEffect, useRef, useState } from 'react';
import { toProblem } from '../api/client';
import type { ProblemDetails } from '../types/common';

export interface UseAutosaveOptions<T> {
  enabled: boolean;
  isLocked: boolean;
  data: T;
  dataVersion: number;
  initialSavedAtUtc?: string | null;
  onSave: (latestData: T) => Promise<{ savedAtUtc?: string } | void>;
  onError?: (err: unknown) => boolean | void;
  debounceMs?: number;
  intervalMs?: number;
}

export interface UseAutosaveResult {
  isSaving: boolean;
  lastSavedAtUtc: string | null;
  autosaveError: ProblemDetails | null;
  clearAutosaveError: () => void;
  triggerSaveNow: () => Promise<void>;
}

export function useAutosave<T>({
  enabled,
  isLocked,
  data,
  dataVersion,
  initialSavedAtUtc = null,
  onSave,
  onError,
  debounceMs = 1000,
  intervalMs = 15000,
}: UseAutosaveOptions<T>): UseAutosaveResult {
  const [isSaving, setIsSaving] = useState(false);
  const [lastSavedAtUtc, setLastSavedAtUtc] = useState<string | null>(initialSavedAtUtc);
  const [autosaveError, setAutosaveError] = useState<ProblemDetails | null>(null);

  const latestDataRef = useRef(data);
  latestDataRef.current = data;

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const isLockedRef = useRef(isLocked);
  isLockedRef.current = isLocked;

  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const inFlightRef = useRef(false);
  const pendingResaveRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (initialSavedAtUtc) {
      setLastSavedAtUtc((prev) => prev ?? initialSavedAtUtc);
    }
  }, [initialSavedAtUtc]);

  const clearAutosaveError = useCallback(() => {
    if (mountedRef.current) {
      setAutosaveError(null);
    }
  }, []);

  const triggerSaveNow = useCallback(async () => {
    if (!enabledRef.current || isLockedRef.current) {
      return;
    }
    if (inFlightRef.current) {
      pendingResaveRef.current = true;
      return;
    }

    inFlightRef.current = true;
    if (mountedRef.current) {
      setIsSaving(true);
    }

    try {
      const response = await onSaveRef.current(latestDataRef.current);
      if (mountedRef.current) {
        setLastSavedAtUtc(response?.savedAtUtc ?? new Date().toISOString());
        setAutosaveError(null);
      }
    } catch (err: unknown) {
      const shouldSetError = onErrorRef.current?.(err);
      if (mountedRef.current && shouldSetError !== false) {
        setAutosaveError(toProblem(err, 'Failed to autosave exam draft'));
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) {
        setIsSaving(false);
      }
      if (pendingResaveRef.current && enabledRef.current && !isLockedRef.current) {
        pendingResaveRef.current = false;
        void triggerSaveNow();
      } else {
        pendingResaveRef.current = false;
      }
    }
  }, []);

  useEffect(() => {
    if (!enabled || isLocked || dataVersion === 0) {
      return;
    }
    const timeoutId = window.setTimeout(() => {
      void triggerSaveNow();
    }, debounceMs);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [enabled, isLocked, dataVersion, debounceMs, triggerSaveNow]);

  useEffect(() => {
    if (!enabled || isLocked) {
      return;
    }
    const intervalId = window.setInterval(() => {
      void triggerSaveNow();
    }, intervalMs);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [enabled, isLocked, intervalMs, triggerSaveNow]);

  return {
    isSaving,
    lastSavedAtUtc,
    autosaveError,
    clearAutosaveError,
    triggerSaveNow,
  };
}
