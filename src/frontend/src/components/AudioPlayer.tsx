import { useEffect, useRef, useState } from 'react';
import { toProblem } from '../api/client';
import { practiceApi } from '../api/practiceApi';
import type { ProblemDetails } from '../types/common';
import { ProblemAlert } from './ProblemAlert';

const PLAYBACK_RATES = [0.5, 1, 1.25, 1.5, 2] as const;

interface AudioPlayerProps {
  audioUrl: string;
  maxPlays?: number | null | undefined;
  label?: string;
  playCount?: number;
  onPlayCountChange?: (nextCount: number) => void;
}

export function AudioPlayer({
  audioUrl,
  maxPlays = null,
  label = 'Listening Audio',
  playCount: controlledPlayCount,
  onPlayCountChange,
}: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const mountedRef = useRef(true);
  const audioEpochRef = useRef(0);
  const isPassInProgressRef = useRef(false);
  const baselineInProgressRef = useRef(false);
  const pendingPlayCountRef = useRef(0);
  const isControlled = typeof controlledPlayCount === 'number';
  const wasControlledRef = useRef(isControlled);
  const controlledPlayCountRef = useRef(controlledPlayCount);
  const playCountRef = useRef(controlledPlayCount ?? 0);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<ProblemDetails | null>(null);
  const [internalPlayCount, setInternalPlayCount] = useState(controlledPlayCount ?? 0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const playCount = isControlled ? controlledPlayCount : internalPlayCount;

  const hasPlayLimit = typeof maxPlays === 'number' && maxPlays > 0;
  const playsRemaining = hasPlayLimit ? Math.max(0, maxPlays - playCount) : null;
  const isLimitReached = hasPlayLimit && playCount >= maxPlays;

  const onPlayCountChangeRef = useRef(onPlayCountChange);

  const setSyncedPlayCount = (nextCount: number) => {
    playCountRef.current = nextCount;
    if (typeof controlledPlayCountRef.current !== 'number') {
      setInternalPlayCount(nextCount);
    }
    onPlayCountChangeRef.current?.(nextCount);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    onPlayCountChangeRef.current = onPlayCountChange;
  }, [onPlayCountChange]);

  useEffect(() => {
    const wasControlled = wasControlledRef.current;
    wasControlledRef.current = isControlled;
    controlledPlayCountRef.current = controlledPlayCount;

    if (typeof controlledPlayCount === 'number') {
      if (pendingPlayCountRef.current === 0) {
        playCountRef.current = controlledPlayCount;
      }
    } else if (wasControlled) {
      audioEpochRef.current += 1;
      pendingPlayCountRef.current = 0;
      isPassInProgressRef.current = false;
      baselineInProgressRef.current = false;
      playCountRef.current = internalPlayCount;
    }
  }, [controlledPlayCount, isControlled, internalPlayCount]);

  useEffect(() => {
    audioEpochRef.current += 1;
    isPassInProgressRef.current = false;
    baselineInProgressRef.current = false;
    pendingPlayCountRef.current = 0;
    const latestControlledPlayCount = controlledPlayCountRef.current;
    if (typeof latestControlledPlayCount === 'number') {
      playCountRef.current = latestControlledPlayCount;
    } else {
      playCountRef.current = 0;
      setInternalPlayCount(0);
    }
  }, [audioUrl]);

  useEffect(() => {
    const controller = new AbortController();
    let createdUrl: string | null = null;
    let active = true;

    setIsLoading(true);
    setError(null);
    setObjectUrl(null);

    practiceApi
      .fetchAudioBlob(audioUrl, controller.signal)
      .then((blob) => {
        if (!active) {
          return;
        }
        if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          createdUrl = URL.createObjectURL(blob);
          setObjectUrl(createdUrl);
        } else {
          setObjectUrl(audioUrl);
        }
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) {
          return;
        }
        setError(toProblem(err, 'Failed to load audio stream'));
        setIsLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
      if (createdUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [audioUrl]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) {
      return;
    }
    try {
      el.playbackRate = playbackRate;
      if ('preservesPitch' in el) {
        (el as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
      }
    } catch {
      // Ignore playbackRate errors in non-media test environments.
    }
  }, [playbackRate, objectUrl]);

  const handlePlaybackRateChange = (rate: number) => {
    setPlaybackRate(rate);
    const el = audioRef.current;
    if (el) {
      try {
        el.playbackRate = rate;
      } catch {
        // Ignore playbackRate errors in non-media test environments.
      }
    }
  };

  const getEffectivePlayCount = () =>
    typeof controlledPlayCountRef.current === 'number'
      ? Math.max(playCountRef.current, controlledPlayCountRef.current)
      : playCountRef.current;

  const handlePlayButtonClick = () => {
    const effectivePlayCount = getEffectivePlayCount();
    const currentLimitReached = hasPlayLimit && effectivePlayCount >= maxPlays;
    const el = audioRef.current;
    if (!objectUrl || currentLimitReached || !el) {
      return;
    }

    const targetEpoch = audioEpochRef.current;
    if (pendingPlayCountRef.current === 0) {
      baselineInProgressRef.current = isPassInProgressRef.current;
    }
    pendingPlayCountRef.current += 1;

    setSyncedPlayCount(effectivePlayCount + 1);
    isPassInProgressRef.current = true;

    try {
      el.currentTime = 0;
      el.playbackRate = playbackRate;
    } catch {
      // Ignore seek errors in non-media test environments.
    }

    const rollbackPlay = () => {
      if (!mountedRef.current || audioEpochRef.current !== targetEpoch) {
        return;
      }
      pendingPlayCountRef.current = Math.max(0, pendingPlayCountRef.current - 1);
      const latestControlled = controlledPlayCountRef.current;
      if (typeof latestControlled === 'number' && latestControlled > playCountRef.current) {
        if (pendingPlayCountRef.current === 0) {
          playCountRef.current = latestControlled;
          isPassInProgressRef.current = baselineInProgressRef.current;
        }
        return;
      }
      setSyncedPlayCount(Math.max(0, playCountRef.current - 1));
      if (pendingPlayCountRef.current === 0) {
        isPassInProgressRef.current = baselineInProgressRef.current;
      }
    };

    const markPlaySettled = () => {
      pendingPlayCountRef.current = Math.max(0, pendingPlayCountRef.current - 1);
      baselineInProgressRef.current = true;
      if (pendingPlayCountRef.current === 0 && typeof controlledPlayCountRef.current === 'number') {
        playCountRef.current = Math.max(playCountRef.current, controlledPlayCountRef.current);
      }
    };

    if (typeof el.play === 'function') {
      try {
        const maybePromise = el.play();
        if (maybePromise && typeof maybePromise.then === 'function') {
          void maybePromise.then(
            () => {
              if (!mountedRef.current || audioEpochRef.current !== targetEpoch) {
                return;
              }
              markPlaySettled();
            },
            () => {
              rollbackPlay();
            }
          );
        } else {
          markPlaySettled();
        }
      } catch {
        rollbackPlay();
      }
    } else {
      markPlaySettled();
    }
  };

  const handleNativePlay = () => {
    const el = audioRef.current;
    if (el) {
      try {
        el.playbackRate = playbackRate;
      } catch {
        // Ignore playbackRate errors in non-media test environments.
      }
    }
    if (isPassInProgressRef.current) {
      return;
    }
    const effectivePlayCount = getEffectivePlayCount();
    if (hasPlayLimit && effectivePlayCount >= maxPlays) {
      if (el && typeof el.pause === 'function') {
        el.pause();
      }
      return;
    }
    isPassInProgressRef.current = true;
    baselineInProgressRef.current = true;
    setSyncedPlayCount(effectivePlayCount + 1);
  };

  const handleNativeEnded = () => {
    isPassInProgressRef.current = false;
    baselineInProgressRef.current = false;
  };

  return (
    <div className="audio-player-box">
      <div className="audio-player-header">
        <strong>{label}</strong>
        {hasPlayLimit ? (
          <span className="tag-chip">
            Plays remaining: {playsRemaining} / {maxPlays}
          </span>
        ) : (
          <span className="field-hint">
            Played {playCount} {playCount === 1 ? 'time' : 'times'} (unlimited replays)
          </span>
        )}
      </div>

      {error ? <ProblemAlert problem={error} /> : null}

      {isLoading ? <p className="field-hint">Loading audio...</p> : null}

      {objectUrl ? (
        <div className="audio-player-controls">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={isLimitReached}
            onClick={handlePlayButtonClick}
          >
            {playCount > 0 ? 'Replay Audio' : 'Play Audio'}
          </button>

          <audio
            ref={audioRef}
            controls
            src={objectUrl}
            aria-label={label}
            onPlay={handleNativePlay}
            onEnded={handleNativeEnded}
          />

          <div
            role="group"
            aria-label="Playback speed"
            style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', flexWrap: 'wrap' }}
          >
            <span className="field-hint">Speed:</span>
            {PLAYBACK_RATES.map((rate) => (
              <button
                key={rate}
                type="button"
                className={playbackRate === rate ? 'btn btn-primary' : 'btn btn-secondary'}
                style={{ padding: '0.2rem 0.5rem', fontSize: '0.85rem' }}
                aria-pressed={playbackRate === rate}
                onClick={() => handlePlaybackRateChange(rate)}
              >
                {rate}x
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {isLimitReached ? (
        <p className="field-hint" role="status">
          Maximum play limit ({maxPlays}) reached for this audio clip.
        </p>
      ) : null}
    </div>
  );
}
