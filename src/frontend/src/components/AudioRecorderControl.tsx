import { useEffect, useId, useRef, type ChangeEvent } from 'react';
import {
  ACCEPTED_AUDIO_EXTENSIONS,
  ACCEPTED_AUDIO_MIME_TYPES,
  useAudioRecorder,
} from '../hooks/useAudioRecorder';

const AUDIO_FILE_ACCEPT = [...ACCEPTED_AUDIO_EXTENSIONS, ...ACCEPTED_AUDIO_MIME_TYPES].join(',');

export interface SelectedAudioPayload {
  blob: Blob;
  filename: string;
}

interface AudioRecorderControlProps {
  onAudioChange: (audio: SelectedAudioPayload | null) => void;
  disabled?: boolean;
  resetSignal?: number;
  label?: string;
}

function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function AudioRecorderControl({
  onAudioChange,
  disabled = false,
  resetSignal = 0,
  label = 'Record or Upload Audio Response',
}: AudioRecorderControlProps) {
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recorder = useAudioRecorder();
  const prevResetSignalRef = useRef(resetSignal);

  useEffect(() => {
    if (recorder.audioBlob) {
      onAudioChange({
        blob: recorder.audioBlob,
        filename: recorder.filename ?? 'recording.webm',
      });
    } else {
      onAudioChange(null);
    }
  }, [onAudioChange, recorder.audioBlob, recorder.filename]);

  useEffect(() => {
    if (prevResetSignalRef.current !== resetSignal) {
      prevResetSignalRef.current = resetSignal;
      recorder.reset();
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }, [recorder, resetSignal]);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    recorder.setUploadedFile(file);
  };

  const handleClear = () => {
    recorder.reset();
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const isRecording = recorder.status === 'recording';

  return (
    <fieldset className="audio-recorder-box" disabled={disabled}>
      <legend style={{ fontWeight: 600 }}>{label}</legend>

      <div className="audio-recorder-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={disabled || isRecording}
          onClick={() => {
            void recorder.startRecording();
          }}
        >
          Start Recording
        </button>

        {isRecording ? (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={recorder.stopRecording}
          >
            Stop Recording
          </button>
        ) : null}

        {recorder.audioBlob ? (
          <button type="button" className="btn btn-secondary" onClick={handleClear}>
            Clear Audio
          </button>
        ) : null}

        {isRecording ? (
          <span className="recording-indicator" role="status" aria-live="polite">
            Recording: {formatDuration(recorder.elapsedSeconds)}
          </span>
        ) : null}
      </div>

      {recorder.errorMessage ? (
        <div role="alert" className="alert-error">
          {recorder.errorMessage}
        </div>
      ) : null}

      {recorder.audioBlob ? (
        <div className="audio-preview-box">
          <span className="field-hint">
            Ready: {recorder.filename ?? 'recording'} ({Math.max(1, Math.round(recorder.audioBlob.size / 1024))} KB)
          </span>
          {recorder.previewUrl ? (
            <audio
              controls
              src={recorder.previewUrl}
              aria-label="Recorded audio preview"
            />
          ) : null}
        </div>
      ) : null}

      <div className="form-field">
        <label htmlFor={fileInputId}>
          Or upload audio file (.webm, .mp3, .wav, .m4a, .ogg — max 25 MB)
        </label>
        <input
          ref={fileInputRef}
          id={fileInputId}
          type="file"
          accept={AUDIO_FILE_ACCEPT}
          onChange={handleFileChange}
        />
      </div>
    </fieldset>
  );
}
