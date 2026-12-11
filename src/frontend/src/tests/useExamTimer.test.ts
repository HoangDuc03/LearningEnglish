import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatRemainingTime, useExamTimer } from '../hooks/useExamTimer';

describe('useExamTimer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts down from expiresAtUtc, transitions normal -> warning (<5m) -> critical (<1m) -> expired (00:00), and calls onExpire once', () => {
    vi.useFakeTimers();
    const baseMs = Date.parse('2026-12-06T10:00:00.000Z');
    vi.setSystemTime(baseMs);

    const expiresAtUtc = new Date(baseMs + 310_000).toISOString(); // 05:10
    const onExpire = vi.fn();

    const { result } = renderHook(() =>
      useExamTimer({
        expiresAtUtc,
        enabled: true,
        onExpire,
      })
    );

    expect(result.current.remainingSeconds).toBe(310);
    expect(result.current.formattedTime).toBe('05:10');
    expect(result.current.urgency).toBe('normal');
    expect(result.current.isExpired).toBe(false);
    expect(onExpire).not.toHaveBeenCalled();

    // Advance 15 seconds -> 04:55 (< 300s => warning)
    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    expect(result.current.remainingSeconds).toBe(295);
    expect(result.current.formattedTime).toBe('04:55');
    expect(result.current.urgency).toBe('warning');
    expect(result.current.announcement).toMatch(/5 minutes/i);
    expect(onExpire).not.toHaveBeenCalled();

    // Advance 240 seconds -> 00:55 (< 60s => critical)
    act(() => {
      vi.advanceTimersByTime(240_000);
    });
    expect(result.current.remainingSeconds).toBe(55);
    expect(result.current.formattedTime).toBe('00:55');
    expect(result.current.urgency).toBe('critical');
    expect(result.current.announcement).toMatch(/1 minute/i);
    expect(onExpire).not.toHaveBeenCalled();

    // Advance 55 seconds -> 00:00 (expired)
    act(() => {
      vi.advanceTimersByTime(55_000);
    });
    expect(result.current.remainingSeconds).toBe(0);
    expect(result.current.formattedTime).toBe('00:00');
    expect(result.current.urgency).toBe('expired');
    expect(result.current.isExpired).toBe(true);
    expect(onExpire).toHaveBeenCalledTimes(1);

    // Extra ticks must NOT fire onExpire again
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('expires immediately when enabled with an already-past expiresAtUtc and formats >=1h as HH:MM:SS', () => {
    vi.useFakeTimers();
    const baseMs = Date.parse('2026-12-06T12:00:00.000Z');
    vi.setSystemTime(baseMs);

    expect(formatRemainingTime(3665)).toBe('01:01:05');

    const onExpire = vi.fn();
    const pastExpires = new Date(baseMs - 5_000).toISOString();

    const { result } = renderHook(() =>
      useExamTimer({
        expiresAtUtc: pastExpires,
        enabled: true,
        onExpire,
      })
    );

    expect(result.current.remainingSeconds).toBe(0);
    expect(result.current.formattedTime).toBe('00:00');
    expect(result.current.isExpired).toBe(true);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('never emits a transient 00:00 or isExpired: true render flash when transitioning enabled false -> true', () => {
    vi.useFakeTimers();
    const baseMs = Date.parse('2026-12-06T12:00:00.000Z');
    vi.setSystemTime(baseMs);

    const onExpire = vi.fn();
    const snapshots: Array<{ formattedTime: string; isExpired: boolean; urgency: string }> = [];

    const { rerender } = renderHook(
      ({ enabled, expiresAtUtc }: { enabled: boolean; expiresAtUtc: string | null }) => {
        const res = useExamTimer({ enabled, expiresAtUtc, onExpire });
        snapshots.push({
          formattedTime: res.formattedTime,
          isExpired: res.isExpired,
          urgency: res.urgency,
        });
        return res;
      },
      {
        initialProps: { enabled: false, expiresAtUtc: null as string | null },
      }
    );

    const futureIso = new Date(baseMs + 600_000).toISOString(); // 10:00
    const preRerenderCount = snapshots.length;
    rerender({ enabled: true, expiresAtUtc: futureIso });

    const postEnableSnapshots = snapshots.slice(preRerenderCount);
    expect(postEnableSnapshots.length).toBeGreaterThanOrEqual(1);
    for (const snap of postEnableSnapshots) {
      expect(snap.isExpired).toBe(false);
      expect(snap.urgency).not.toBe('expired');
      expect(snap.formattedTime).toBe('10:00');
    }
    expect(onExpire).not.toHaveBeenCalled();
  });
});
