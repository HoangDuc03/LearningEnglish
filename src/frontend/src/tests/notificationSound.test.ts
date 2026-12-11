import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  __resetNotificationAudioContextForTests,
  playCompletionSound,
} from '../utils/notificationSound';

describe('playCompletionSound', () => {
  afterEach(() => {
    __resetNotificationAudioContextForTests();
    vi.restoreAllMocks();
    delete (window as unknown as { AudioContext?: unknown }).AudioContext;
  });

  it('no-ops cleanly when AudioContext is unavailable', () => {
    delete (window as unknown as { AudioContext?: unknown }).AudioContext;
    expect(() => playCompletionSound()).not.toThrow();
  });

  it('plays a two-tone chime via Web Audio API when AudioContext is available', () => {
    const startMock = vi.fn();
    const stopMock = vi.fn();
    const oscConnectMock = vi.fn();
    const gainConnectMock = vi.fn();

    const mockContext = {
      state: 'running',
      currentTime: 1,
      destination: {},
      resume: vi.fn().mockResolvedValue(undefined),
      createOscillator: vi.fn(() => ({
        type: 'sine',
        frequency: { setValueAtTime: vi.fn() },
        connect: oscConnectMock,
        start: startMock,
        stop: stopMock,
      })),
      createGain: vi.fn(() => ({
        gain: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: gainConnectMock,
      })),
    };

    (window as unknown as { AudioContext: unknown }).AudioContext = vi.fn(() => mockContext);

    playCompletionSound();

    expect(mockContext.createOscillator).toHaveBeenCalledTimes(2);
    expect(mockContext.createGain).toHaveBeenCalledTimes(2);
    expect(startMock).toHaveBeenCalledTimes(2);
    expect(stopMock).toHaveBeenCalledTimes(2);
  });
});
