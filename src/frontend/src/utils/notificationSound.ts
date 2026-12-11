let sharedAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }

  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    return null;
  }

  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    sharedAudioContext = new AudioCtx();
  }

  return sharedAudioContext;
}

/**
 * Plays a gentle two-tone Web Audio chime when an AI-generated practice session or exam is ready.
 * Fails silently in non-browser/test environments or if autoplay policy blocks audio.
 */
export function playCompletionSound(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) {
      return;
    }

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const notes: Array<{ frequency: number; startOffset: number; duration: number }> = [
      { frequency: 523.25, startOffset: 0, duration: 0.12 },
      { frequency: 659.25, startOffset: 0.1, duration: 0.22 },
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + note.startOffset;
      const end = start + note.duration;

      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.frequency, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.15, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(start);
      osc.stop(end);
    }
  } catch {
    // Ignore audio playback errors in restricted/headless environments.
  }
}

export function __resetNotificationAudioContextForTests(): void {
  sharedAudioContext = null;
}
