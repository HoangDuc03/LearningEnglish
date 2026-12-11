import { useEffect, useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setToken } from '../api/tokenStorage';
import { AudioPlayer } from '../components/AudioPlayer';

function installAudioEnvironmentMock() {
  setToken('test-jwt');

  let blobCounter = 0;
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(() => `blob:audio-${++blobCounter}`),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(() => undefined),
  });

  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.startsWith('/api/media/audio/')) {
      return new Response(new Uint8Array([82, 73, 70, 70]), {
        status: 200,
        headers: { 'Content-Type': 'audio/wav' },
      });
    }
    return new Response(JSON.stringify({ title: 'Not Found', status: 404 }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

function ControlledAudioWrapper({
  audioUrl,
  maxPlays = 2,
  forcedPlayCount,
  onCountChange,
}: {
  audioUrl: string;
  maxPlays?: number;
  forcedPlayCount?: number;
  onCountChange?: (nextCount: number) => void;
}) {
  const [count, setCount] = useState(forcedPlayCount ?? 0);

  useEffect(() => {
    if (typeof forcedPlayCount === 'number') {
      setCount(forcedPlayCount);
    }
  }, [forcedPlayCount]);

  return (
    <AudioPlayer
      audioUrl={audioUrl}
      maxPlays={maxPlays}
      label="Audio"
      playCount={count}
      onPlayCountChange={(nextCount) => {
        setCount(nextCount);
        onCountChange?.(nextCount);
      }}
    />
  );
}

describe('AudioPlayer', () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalRevokeObjectUrl = URL.revokeObjectURL;

  afterEach(() => {
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: originalCreateObjectUrl,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: originalRevokeObjectUrl,
    });
  });

  it('resets internal play count and single-pass state when uncontrolled audioUrl changes', async () => {
    const user = userEvent.setup();
    installAudioEnvironmentMock();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);

    const { rerender } = render(
      <AudioPlayer audioUrl="/api/media/audio/clip-a" maxPlays={2} label="Audio" />
    );

    const playBtnA = await screen.findByRole('button', { name: /Play Audio/i });
    await user.click(playBtnA);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Replay Audio/i }));
    expect(screen.getByText(/Plays remaining: 0 \/ 2/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Replay Audio/i })).toBeDisabled();

    rerender(<AudioPlayer audioUrl="/api/media/audio/clip-b" maxPlays={2} label="Audio" />);

    const audioElB = await screen.findByLabelText('Audio');
    expect(screen.getByText(/Plays remaining: 2 \/ 2/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Play Audio/i })).toBeEnabled();

    fireEvent.play(audioElB);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();
  });

  it('ignores stale async el.play() rejection after uncontrolled audioUrl switches', async () => {
    const user = userEvent.setup();
    installAudioEnvironmentMock();

    let rejectClipA!: (reason?: unknown) => void;
    const clipAPromise = new Promise<void>((_, reject) => {
      rejectClipA = reject;
    });

    vi.spyOn(HTMLMediaElement.prototype, 'play')
      .mockReturnValueOnce(clipAPromise)
      .mockResolvedValue(undefined);

    const { rerender } = render(
      <AudioPlayer audioUrl="/api/media/audio/clip-a" maxPlays={2} label="Audio" />
    );

    const playBtnA = await screen.findByRole('button', { name: /Play Audio/i });
    await user.click(playBtnA);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();

    rerender(<AudioPlayer audioUrl="/api/media/audio/clip-b" maxPlays={2} label="Audio" />);

    const playBtnB = await screen.findByRole('button', { name: /Play Audio/i });
    expect(screen.getByText(/Plays remaining: 2 \/ 2/i)).toBeInTheDocument();

    await user.click(playBtnB);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();

    await act(async () => {
      rejectClipA(new Error('NotAllowedError'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();
  });

  it('honors controlled initial non-zero playCount and enforces maxPlays limit', async () => {
    const user = userEvent.setup();
    installAudioEnvironmentMock();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const pauseSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => undefined);
    const onChange = vi.fn();

    const { unmount } = render(
      <AudioPlayer
        audioUrl="/api/media/audio/clip-c"
        maxPlays={2}
        label="Audio"
        playCount={1}
        onPlayCountChange={onChange}
      />
    );

    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();
    const replayBtn = await screen.findByRole('button', { name: /Replay Audio/i });
    await user.click(replayBtn);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(2);

    unmount();
    onChange.mockClear();
    render(
      <AudioPlayer
        audioUrl="/api/media/audio/clip-c"
        maxPlays={2}
        label="Audio"
        playCount={2}
        onPlayCountChange={onChange}
      />
    );

    const audioEl = await screen.findByLabelText('Audio');
    expect(screen.getByRole('button', { name: /Replay Audio/i })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(/Maximum play limit \(2\) reached/i);

    fireEvent.play(audioEl);
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps single-pass tracking across controlled playCount updates and syncs external prop updates', async () => {
    const user = userEvent.setup();
    installAudioEnvironmentMock();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const pauseSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => undefined);
    const onCountChange = vi.fn();

    const { rerender } = render(
      <ControlledAudioWrapper
        audioUrl="/api/media/audio/clip-d"
        forcedPlayCount={0}
        onCountChange={onCountChange}
      />
    );

    const audioEl = await screen.findByLabelText('Audio');
    await user.click(screen.getByRole('button', { name: /Play Audio/i }));

    expect(onCountChange).toHaveBeenCalledTimes(1);
    expect(onCountChange).toHaveBeenCalledWith(1);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();

    // Pause + resume mid-pass must not double-count even after parent updated playCount 0 -> 1
    onCountChange.mockClear();
    fireEvent.pause(audioEl);
    fireEvent.play(audioEl);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();
    expect(onCountChange).not.toHaveBeenCalled();
    expect(pauseSpy).not.toHaveBeenCalled();

    // Finish pass 1, then external prop update when pendingPlayCountRef.current === 0 syncs playCountRef to 2
    fireEvent.ended(audioEl);
    rerender(
      <ControlledAudioWrapper
        audioUrl="/api/media/audio/clip-d"
        forcedPlayCount={2}
        onCountChange={onCountChange}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/Plays remaining: 0 \/ 2/i)).toBeInTheDocument();
    });
    fireEvent.play(audioEl);
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(onCountChange).not.toHaveBeenCalled();
  });

  it('updates controlled AudioPlayer cleanly when both audioUrl and playCount change', async () => {
    const user = userEvent.setup();
    installAudioEnvironmentMock();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const onChange = vi.fn();

    const { rerender } = render(
      <AudioPlayer
        audioUrl="/api/media/audio/clip-a"
        maxPlays={2}
        label="Audio"
        playCount={2}
        onPlayCountChange={onChange}
      />
    );

    expect(await screen.findByRole('button', { name: /Replay Audio/i })).toBeDisabled();
    expect(screen.getByText(/Plays remaining: 0 \/ 2/i)).toBeInTheDocument();

    rerender(
      <AudioPlayer
        audioUrl="/api/media/audio/clip-b"
        maxPlays={2}
        label="Audio"
        playCount={0}
        onPlayCountChange={onChange}
      />
    );

    const playBtnB = await screen.findByRole('button', { name: /Play Audio/i });
    expect(playBtnB).toBeEnabled();
    expect(screen.getByText(/Plays remaining: 2 \/ 2/i)).toBeInTheDocument();

    await user.click(playBtnB);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(1);
  });

  it('resets single-pass tracking when controlled audioUrl changes while playCount stays equal', async () => {
    const user = userEvent.setup();
    installAudioEnvironmentMock();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const onChange = vi.fn();

    const { rerender } = render(
      <ControlledAudioWrapper
        audioUrl="/api/media/audio/clip-a"
        forcedPlayCount={0}
        onCountChange={onChange}
      />
    );

    const playBtnA = await screen.findByRole('button', { name: /Play Audio/i });
    await user.click(playBtnA);
    expect(onChange).toHaveBeenCalledWith(1);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();

    onChange.mockClear();

    // Switch to clip-b with playCount remaining at 1 (no prop change on playCount)
    rerender(
      <ControlledAudioWrapper
        audioUrl="/api/media/audio/clip-b"
        onCountChange={onChange}
      />
    );

    const audioElB = await screen.findByLabelText('Audio');
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();

    fireEvent.play(audioElB);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(2);
    expect(screen.getByText(/Plays remaining: 0 \/ 2/i)).toBeInTheDocument();
  });

  it('ignores stale el.play() rejection across rapid A -> B -> A audioUrl swap', async () => {
    const user = userEvent.setup();
    installAudioEnvironmentMock();

    let rejectFirstA!: (reason?: unknown) => void;
    const firstAPromise = new Promise<void>((_, reject) => {
      rejectFirstA = reject;
    });

    vi.spyOn(HTMLMediaElement.prototype, 'play')
      .mockReturnValueOnce(firstAPromise)
      .mockResolvedValue(undefined);

    const { rerender } = render(
      <AudioPlayer audioUrl="/api/media/audio/clip-a" maxPlays={2} label="Audio" />
    );

    const playBtnA1 = await screen.findByRole('button', { name: /Play Audio/i });
    await user.click(playBtnA1);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();

    rerender(<AudioPlayer audioUrl="/api/media/audio/clip-b" maxPlays={2} label="Audio" />);
    await screen.findByRole('button', { name: /Play Audio/i });

    rerender(<AudioPlayer audioUrl="/api/media/audio/clip-a" maxPlays={2} label="Audio" />);
    const playBtnA2 = await screen.findByRole('button', { name: /Play Audio/i });
    expect(screen.getByText(/Plays remaining: 2 \/ 2/i)).toBeInTheDocument();

    await user.click(playBtnA2);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();

    await act(async () => {
      rejectFirstA(new Error('StaleNotAllowedError'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();
  });

  it('enforces maxPlays when async playCount hydration arrives while el.play() is pending', async () => {
    const user = userEvent.setup();
    installAudioEnvironmentMock();

    let resolvePlay!: () => void;
    const pendingPlayPromise = new Promise<void>((resolve) => {
      resolvePlay = resolve;
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockReturnValueOnce(pendingPlayPromise);
    const pauseSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => undefined);
    const onChange = vi.fn();

    const { rerender } = render(
      <AudioPlayer
        audioUrl="/api/media/audio/clip-hydrated"
        maxPlays={2}
        label="Audio"
        playCount={0}
        onPlayCountChange={onChange}
      />
    );

    const audioEl = await screen.findByLabelText('Audio');
    await user.click(screen.getByRole('button', { name: /Play Audio/i }));
    expect(onChange).toHaveBeenCalledTimes(1);
    onChange.mockClear();

    // Hydrated playCount=2 arrives while el.play() is still pending
    rerender(
      <AudioPlayer
        audioUrl="/api/media/audio/clip-hydrated"
        maxPlays={2}
        label="Audio"
        playCount={2}
        onPlayCountChange={onChange}
      />
    );

    await act(async () => {
      resolvePlay();
      await Promise.resolve();
      await Promise.resolve();
    });

    fireEvent.ended(audioEl);
    fireEvent.play(audioEl);
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('reconciles playCountRef when transitioning from controlled to uncontrolled mode', async () => {
    const user = userEvent.setup();
    installAudioEnvironmentMock();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);

    const { rerender } = render(
      <AudioPlayer audioUrl="/api/media/audio/clip-mode" maxPlays={2} label="Audio" playCount={0} />
    );
    await screen.findByRole('button', { name: /Play Audio/i });

    rerender(
      <AudioPlayer audioUrl="/api/media/audio/clip-mode" maxPlays={2} label="Audio" playCount={2} />
    );
    expect(screen.getByText(/Plays remaining: 0 \/ 2/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Replay Audio/i })).toBeDisabled();

    // Drop playCount prop -> transitions to uncontrolled (internalPlayCount=0)
    rerender(<AudioPlayer audioUrl="/api/media/audio/clip-mode" maxPlays={2} label="Audio" />);
    expect(screen.getByText(/Plays remaining: 2 \/ 2/i)).toBeInTheDocument();

    const playBtn = screen.getByRole('button', { name: /Play Audio/i });
    expect(playBtn).toBeEnabled();
    await user.click(playBtn);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();
  });

  it('ignores stale pending el.play() rejection after controlled-to-uncontrolled transition', async () => {
    const user = userEvent.setup();
    installAudioEnvironmentMock();

    let rejectFirstPlay!: (reason?: unknown) => void;
    const firstPlayPromise = new Promise<void>((_, reject) => {
      rejectFirstPlay = reject;
    });

    vi.spyOn(HTMLMediaElement.prototype, 'play')
      .mockReturnValueOnce(firstPlayPromise)
      .mockResolvedValue(undefined);

    const onChange = vi.fn();
    const { rerender } = render(
      <AudioPlayer
        audioUrl="/api/media/audio/clip-transition-reject"
        maxPlays={2}
        label="Audio"
        playCount={0}
        onPlayCountChange={onChange}
      />
    );

    await user.click(await screen.findByRole('button', { name: /Play Audio/i }));
    expect(onChange).toHaveBeenCalledWith(1);

    // Transition controlled -> uncontrolled while P1 is still pending
    rerender(
      <AudioPlayer
        audioUrl="/api/media/audio/clip-transition-reject"
        maxPlays={2}
        label="Audio"
      />
    );

    const uncontrolledPlayBtn = screen.getByRole('button', { name: /Play Audio/i });
    expect(screen.getByText(/Plays remaining: 2 \/ 2/i)).toBeInTheDocument();
    await user.click(uncontrolledPlayBtn);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();

    await act(async () => {
      rejectFirstPlay(new Error('StaleControlledAbort'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();
  });

  it('ignores stale pending el.play() resolution after controlled-to-uncontrolled transition without corrupting native play', async () => {
    const user = userEvent.setup();
    installAudioEnvironmentMock();

    let resolveFirstPlay!: () => void;
    const firstPlayPromise = new Promise<void>((resolve) => {
      resolveFirstPlay = resolve;
    });

    let rejectSecondPlay!: (reason?: unknown) => void;
    const secondPlayPromise = new Promise<void>((_, reject) => {
      rejectSecondPlay = reject;
    });

    vi.spyOn(HTMLMediaElement.prototype, 'play')
      .mockReturnValueOnce(firstPlayPromise)
      .mockReturnValueOnce(secondPlayPromise);

    const onChange = vi.fn();
    const { rerender } = render(
      <AudioPlayer
        audioUrl="/api/media/audio/clip-transition-resolve"
        maxPlays={2}
        label="Audio"
        playCount={0}
        onPlayCountChange={onChange}
      />
    );

    await user.click(await screen.findByRole('button', { name: /Play Audio/i }));

    // Transition controlled -> uncontrolled while P1 is pending
    rerender(
      <AudioPlayer
        audioUrl="/api/media/audio/clip-transition-resolve"
        maxPlays={2}
        label="Audio"
      />
    );

    const audioEl = screen.getByLabelText('Audio');
    await user.click(screen.getByRole('button', { name: /Play Audio/i }));
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();

    // Stale P1 resolves while P2 is pending -> must be ignored
    await act(async () => {
      resolveFirstPlay();
      await Promise.resolve();
      await Promise.resolve();
    });

    // P2 rejects -> rolls back uncontrolled count and restores isPassInProgressRef=false
    await act(async () => {
      rejectSecondPlay(new Error('SecondPlayBlocked'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText(/Plays remaining: 2 \/ 2/i)).toBeInTheDocument();

    // Subsequent native play must still count cleanly
    fireEvent.play(audioEl);
    expect(screen.getByText(/Plays remaining: 1 \/ 2/i)).toBeInTheDocument();
  });

  it('allows changing playback speed across 0.5x, 1x, 1.25x, 1.5x, and 2x', async () => {
    const user = userEvent.setup();
    installAudioEnvironmentMock();

    render(<AudioPlayer audioUrl="/api/media/audio/clip-speed" label="Speed Audio" />);

    const audioEl = (await screen.findByLabelText('Speed Audio')) as HTMLAudioElement;
    expect(audioEl.playbackRate).toBe(1);

    for (const rate of [0.5, 1.25, 1.5, 2, 1]) {
      const btn = screen.getByRole('button', { name: `${rate}x` });
      await user.click(btn);
      expect(btn).toHaveAttribute('aria-pressed', 'true');
      expect(audioEl.playbackRate).toBe(rate);
    }
  });
});
