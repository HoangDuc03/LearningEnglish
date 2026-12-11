import { useCallback, useEffect, useRef, useState } from 'react';

export const MAX_AUDIO_UPLOAD_BYTES = 26_214_400; // 25 MB

export const ACCEPTED_AUDIO_EXTENSIONS = ['.webm', '.mp3', '.wav', '.m4a', '.ogg'] as const;

export const ACCEPTED_AUDIO_MIME_TYPES = [
  'audio/webm',
  'video/webm',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/ogg',
  'application/ogg',
] as const;

export const MEDIA_RECORDER_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
] as const;

export type RecorderStatus = 'idle' | 'recording' | 'recorded' | 'error';

export interface AudioRecorderResult {
  status: RecorderStatus;
  elapsedSeconds: number;
  audioBlob: Blob | null;
  filename: string | null;
  mimeType: string | null;
  previewUrl: string | null;
  errorMessage: string | null;
  isMicrophoneSupported: boolean;
  startRecording: () => Promise<void>;
  stopRecording: () => void;
  setUploadedFile: (file: File | null) => void;
  reset: () => void;
}

export function negotiateMediaRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  for (const candidate of MEDIA_RECORDER_MIME_CANDIDATES) {
    if (MediaRecorder.isTypeSupported(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function safeCreateObjectUrl(blob: Blob): string | null {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    return URL.createObjectURL(blob);
  }
  return null;
}

function safeRevokeObjectUrl(url: string | null): void {
  if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

function stopStreamTracks(stream: MediaStream | null): void {
  if (!stream) {
    return;
  }
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

function normalizeMimeType(mimeType: string): string {
  const base = mimeType.split(';')[0] ?? '';
  return base.trim().toLowerCase();
}

function isAllowedAudioFile(file: File): boolean {
  const lowerName = file.name.trim().toLowerCase();
  const hasAllowedExtension = ACCEPTED_AUDIO_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  const hasExtension = /\.[a-z0-9]+$/.test(lowerName);
  const normalizedMime = normalizeMimeType(file.type);
  const hasAllowedMime = ACCEPTED_AUDIO_MIME_TYPES.some((mime) => mime === normalizedMime);

  if (normalizedMime.length > 0 && !hasAllowedMime) {
    return false;
  }

  if (normalizedMime === 'video/webm' && hasExtension && !lowerName.endsWith('.webm')) {
    return false;
  }

  if (normalizedMime === 'application/ogg' && hasExtension && !lowerName.endsWith('.ogg')) {
    return false;
  }

  return hasAllowedExtension || hasAllowedMime;
}

function formatMicError(err: unknown): string {
  if (err && typeof err === 'object' && 'name' in err) {
    const errName = String((err as { name: unknown }).name);
    if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
      return 'Microphone permission was denied (NotAllowedError). Please allow microphone access or upload an audio file below.';
    }
    if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
      return 'No microphone device was found. Please upload an audio file below.';
    }
  }
  if (err instanceof Error && err.message.trim().length > 0) {
    return `Unable to record audio: ${err.message}. You can still upload an audio file below.`;
  }
  return 'Unable to access the microphone. You can still upload an audio file below.';
}

export function useAudioRecorder(): AudioRecorderResult {
  const isMicrophoneSupported =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined';

  const [status, setStatus] = useState<RecorderStatus>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [filename, setFilename] = useState<string | null>(null);
  const [mimeType, setMimeType] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const replacePreviewUrl = useCallback((nextUrl: string | null) => {
    if (previewUrlRef.current && previewUrlRef.current !== nextUrl) {
      safeRevokeObjectUrl(previewUrlRef.current);
    }
    previewUrlRef.current = nextUrl;
    if (mountedRef.current) {
      setPreviewUrl(nextUrl);
    }
  }, []);

  const cleanupMediaResources = useCallback(() => {
    clearTimer();
    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Ignore stop errors during teardown.
        }
      }
    }
    stopStreamTracks(streamRef.current);
    streamRef.current = null;
  }, [clearTimer]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cleanupMediaResources();
      safeRevokeObjectUrl(previewUrlRef.current);
      previewUrlRef.current = null;
    };
  }, [cleanupMediaResources]);

  const startRecording = useCallback(async (): Promise<void> => {
    setErrorMessage(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setStatus('error');
      setErrorMessage(
        'Browser microphone recording is not available in this environment. Please upload an audio file (.webm, .mp3, .wav, .m4a, .ogg).'
      );
      return;
    }

    cleanupMediaResources();
    replacePreviewUrl(null);
    setAudioBlob(null);
    setFilename(null);
    setMimeType(null);
    setElapsedSeconds(0);
    chunksRef.current = [];

    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        stopStreamTracks(stream);
        return;
      }
      streamRef.current = stream;

      const preferredMime = negotiateMediaRecorderMimeType();
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        clearTimer();
        stopStreamTracks(streamRef.current);
        streamRef.current = null;
        mediaRecorderRef.current = null;
        if (mountedRef.current) {
          setStatus('error');
          setErrorMessage(
            'Recording failed unexpectedly. You can try again or upload an audio file below.'
          );
        }
      };

      recorder.onstop = () => {
        clearTimer();
        const activeStream = streamRef.current;
        streamRef.current = null;
        stopStreamTracks(activeStream);
        mediaRecorderRef.current = null;

        const resolvedMime = recorder.mimeType || preferredMime || 'audio/webm';
        const recordedBlob = new Blob(chunksRef.current, { type: resolvedMime });
        chunksRef.current = [];

        if (!mountedRef.current) {
          return;
        }

        if (recordedBlob.size === 0) {
          setStatus('error');
          setErrorMessage('Recorded audio was empty. Please record again or upload a file.');
          return;
        }

        const nextUrl = safeCreateObjectUrl(recordedBlob);
        replacePreviewUrl(nextUrl);
        setAudioBlob(recordedBlob);
        setMimeType(resolvedMime);
        setFilename(
          resolvedMime.includes('mp4')
            ? 'recording.m4a'
            : resolvedMime.includes('wav')
              ? 'recording.wav'
              : 'recording.webm'
        );
        setStatus('recorded');
      };

      recorder.start();
      setStatus('recording');
      timerRef.current = window.setInterval(() => {
        if (mountedRef.current) {
          setElapsedSeconds((prev) => prev + 1);
        }
      }, 1000);
    } catch (err) {
      stopStreamTracks(stream);
      streamRef.current = null;
      mediaRecorderRef.current = null;
      clearTimer();
      if (mountedRef.current) {
        setStatus('error');
        setErrorMessage(formatMicError(err));
      }
    }
  }, [cleanupMediaResources, clearTimer, replacePreviewUrl]);

  const stopRecording = useCallback(() => {
    clearTimer();
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
      return;
    }
    stopStreamTracks(streamRef.current);
    streamRef.current = null;
  }, [clearTimer]);

  const setUploadedFile = useCallback(
    (file: File | null) => {
      cleanupMediaResources();
      setElapsedSeconds(0);

      if (!file) {
        replacePreviewUrl(null);
        setAudioBlob(null);
        setFilename(null);
        setMimeType(null);
        setErrorMessage(null);
        setStatus('idle');
        return;
      }

      if (file.size === 0) {
        replacePreviewUrl(null);
        setAudioBlob(null);
        setFilename(null);
        setMimeType(null);
        setStatus('error');
        setErrorMessage('Selected audio file is empty (0 bytes). Please choose a valid audio file.');
        return;
      }

      if (file.size > MAX_AUDIO_UPLOAD_BYTES) {
        replacePreviewUrl(null);
        setAudioBlob(null);
        setFilename(null);
        setMimeType(null);
        setStatus('error');
        setErrorMessage('Audio file exceeds the 25 MB maximum size limit.');
        return;
      }

      if (!isAllowedAudioFile(file)) {
        replacePreviewUrl(null);
        setAudioBlob(null);
        setFilename(null);
        setMimeType(null);
        setStatus('error');
        setErrorMessage(
          'Unsupported audio format. Accepted formats: .webm, .mp3, .wav, .m4a, .ogg.'
        );
        return;
      }

      const nextUrl = safeCreateObjectUrl(file);
      replacePreviewUrl(nextUrl);
      setAudioBlob(file);
      setFilename(file.name);
      setMimeType(file.type || 'audio/wav');
      setErrorMessage(null);
      setStatus('recorded');
    },
    [cleanupMediaResources, replacePreviewUrl]
  );

  const reset = useCallback(() => {
    cleanupMediaResources();
    replacePreviewUrl(null);
    chunksRef.current = [];
    setElapsedSeconds(0);
    setAudioBlob(null);
    setFilename(null);
    setMimeType(null);
    setErrorMessage(null);
    setStatus('idle');
  }, [cleanupMediaResources, replacePreviewUrl]);

  return {
    status,
    elapsedSeconds,
    audioBlob,
    filename,
    mimeType,
    previewUrl,
    errorMessage,
    isMicrophoneSupported,
    startRecording,
    stopRecording,
    setUploadedFile,
    reset,
  };
}
