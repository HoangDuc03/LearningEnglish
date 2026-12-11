import { createElement } from 'react';
import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioRecorderControl } from '../components/AudioRecorderControl';
import {
  MAX_AUDIO_UPLOAD_BYTES,
  negotiateMediaRecorderMimeType,
  useAudioRecorder,
} from '../hooks/useAudioRecorder';

interface MockMediaRecorderInstance {
  state: RecordingState;
  mimeType: string;
  ondataavailable: ((event: BlobEvent) => void) | null;
  onstop: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}

describe('useAudioRecorder', () => {
  const originalMediaDevices = navigator.mediaDevices;
  const originalMediaRecorder = globalThis.MediaRecorder;
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalRevokeObjectUrl = URL.revokeObjectURL;

  afterEach(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: originalMediaDevices,
    });
    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      writable: true,
      value: originalMediaRecorder,
    });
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

  it('negotiates MediaRecorder MIME types in strict priority order', () => {
    const checked: string[] = [];
    class StubRecorder {
      static isTypeSupported(mime: string): boolean {
        checked.push(mime);
        return mime === 'audio/mp4';
      }
    }
    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      writable: true,
      value: StubRecorder,
    });

    expect(negotiateMediaRecorderMimeType()).toBe('audio/mp4');
    expect(checked).toEqual(['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']);

    class NoMimeSupportedRecorder {
      static isTypeSupported(): boolean {
        return false;
      }
    }
    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      writable: true,
      value: NoMimeSupportedRecorder,
    });
    expect(negotiateMediaRecorderMimeType()).toBeUndefined();
  });

  it('stops all MediaStream tracks on stop and on unmount and revokes preview URL', async () => {
    const stopTrack = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopTrack } as unknown as MediaStreamTrack],
    } as MediaStream;

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(fakeStream),
      },
    });

    const createUrlSpy = vi.fn().mockReturnValue('blob:mock-audio-1');
    const revokeUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createUrlSpy,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeUrlSpy,
    });

    const constructorOptions: Array<MediaRecorderOptions | undefined> = [];
    let activeRecorder: MockMediaRecorderInstance | null = null;

    class FakeMediaRecorder implements MockMediaRecorderInstance {
      static isTypeSupported(mime: string): boolean {
        return mime === 'audio/webm;codecs=opus';
      }
      state: RecordingState = 'inactive';
      mimeType: string;
      ondataavailable: ((event: BlobEvent) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;

      constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
        constructorOptions.push(options);
        this.mimeType = options?.mimeType ?? 'audio/webm';
        activeRecorder = this;
      }

      start(): void {
        this.state = 'recording';
      }

      stop(): void {
        this.state = 'inactive';
        const chunk = new Blob([new Uint8Array([1, 2, 3, 4])], { type: this.mimeType });
        this.ondataavailable?.({ data: chunk } as BlobEvent);
        this.onstop?.();
      }
    }

    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      writable: true,
      value: FakeMediaRecorder,
    });

    const { result, unmount } = renderHook(() => useAudioRecorder());

    await act(async () => {
      await result.current.startRecording();
    });

    expect(result.current.status).toBe('recording');
    expect(constructorOptions[0]).toEqual({ mimeType: 'audio/webm;codecs=opus' });
    expect(activeRecorder).not.toBeNull();

    act(() => {
      result.current.stopRecording();
    });

    expect(result.current.status).toBe('recorded');
    expect(result.current.audioBlob?.size).toBe(4);
    expect(result.current.previewUrl).toBe('blob:mock-audio-1');
    expect(stopTrack).toHaveBeenCalledTimes(1);

    unmount();
    expect(revokeUrlSpy).toHaveBeenCalledWith('blob:mock-audio-1');
  });

  it('stops active stream tracks on unmount while still recording', async () => {
    const stopTrack = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopTrack } as unknown as MediaStreamTrack],
    } as MediaStream;

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(fakeStream),
      },
    });

    class ActiveMediaRecorder {
      static isTypeSupported(): boolean {
        return false;
      }
      state: RecordingState = 'inactive';
      mimeType = 'audio/webm';
      ondataavailable: ((event: BlobEvent) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;
      start(): void {
        this.state = 'recording';
      }
      stop(): void {
        this.state = 'inactive';
      }
    }

    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      writable: true,
      value: ActiveMediaRecorder,
    });

    const { result, unmount } = renderHook(() => useAudioRecorder());

    await act(async () => {
      await result.current.startRecording();
    });

    expect(result.current.status).toBe('recording');
    unmount();
    expect(stopTrack).toHaveBeenCalledTimes(1);
  });

  it('handles NotAllowedError gracefully and keeps file upload fallback working', async () => {
    const deniedError = new Error('Permission denied');
    deniedError.name = 'NotAllowedError';

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockRejectedValue(deniedError),
      },
    });

    class StubRecorder {
      static isTypeSupported(): boolean {
        return true;
      }
    }
    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      writable: true,
      value: StubRecorder,
    });

    const { result } = renderHook(() => useAudioRecorder());

    await act(async () => {
      await result.current.startRecording();
    });

    expect(result.current.status).toBe('error');
    expect(result.current.errorMessage).toMatch(/NotAllowedError/i);

    // Empty file rejected cleanly
    const emptyFile = new File([], 'empty.wav', { type: 'audio/wav' });
    act(() => {
      result.current.setUploadedFile(emptyFile);
    });
    expect(result.current.status).toBe('error');
    expect(result.current.audioBlob).toBeNull();

    // Oversized (>25 MB) file rejected cleanly
    const oversizedFile = new File([new Uint8Array([1])], 'big.wav', { type: 'audio/wav' });
    Object.defineProperty(oversizedFile, 'size', { value: MAX_AUDIO_UPLOAD_BYTES + 1 });
    act(() => {
      result.current.setUploadedFile(oversizedFile);
    });
    expect(result.current.status).toBe('error');
    expect(result.current.errorMessage).toMatch(/25 MB/i);

    // Valid WAV file accepted as fallback
    const validFile = new File([new Uint8Array([82, 73, 70, 70])], 'sample.wav', {
      type: 'audio/wav',
    });
    act(() => {
      result.current.setUploadedFile(validFile);
    });
    expect(result.current.status).toBe('recorded');
    expect(result.current.audioBlob).toBe(validFile);
    expect(result.current.errorMessage).toBeNull();
  });

  it('rejects unsupported .flac (audio/flac) and accepts .webm/.mp3/.wav/.m4a/.ogg within 25 MB', () => {
    const createUrlSpy = vi.fn().mockReturnValue('blob:mock-upload');
    const revokeUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createUrlSpy,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeUrlSpy,
    });

    const { result } = renderHook(() => useAudioRecorder());

    const flacWithMime = new File([new Uint8Array([102, 76, 97, 67])], 'clip.flac', {
      type: 'audio/flac',
    });
    act(() => {
      result.current.setUploadedFile(flacWithMime);
    });
    expect(result.current.status).toBe('error');
    expect(result.current.audioBlob).toBeNull();
    expect(result.current.errorMessage).toMatch(/Unsupported audio format/i);

    const flacNoMime = new File([new Uint8Array([102, 76, 97, 67])], 'clip.flac', {
      type: '',
    });
    act(() => {
      result.current.setUploadedFile(flacNoMime);
    });
    expect(result.current.status).toBe('error');
    expect(result.current.audioBlob).toBeNull();

    const acceptedCases: Array<{ name: string; type: string; size?: number }> = [
      { name: 'reply.webm', type: 'audio/webm;codecs=opus' },
      { name: 'reply.mp3', type: 'audio/mpeg' },
      { name: 'reply.wav', type: 'audio/wav', size: MAX_AUDIO_UPLOAD_BYTES },
      { name: 'reply.m4a', type: 'audio/x-m4a' },
      { name: 'reply.ogg', type: 'audio/ogg;codecs=opus' },
    ];

    for (const item of acceptedCases) {
      const file = new File([new Uint8Array([1, 2, 3, 4])], item.name, { type: item.type });
      if (item.size !== undefined) {
        Object.defineProperty(file, 'size', { value: item.size });
      }
      act(() => {
        result.current.setUploadedFile(file);
      });
      expect(result.current.status).toBe('recorded');
      expect(result.current.audioBlob).toBe(file);
      expect(result.current.errorMessage).toBeNull();
    }
  });

  it('accepts video/webm and application/ogg audio uploads while rejecting .flac even with spoofed MIME types', () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-mime-edge');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const { result } = renderHook(() => useAudioRecorder());

    const edgeAcceptedCases: Array<{ name: string; type: string }> = [
      { name: 'recording.webm', type: 'video/webm' },
      { name: 'recording-opus.webm', type: 'video/webm;codecs=opus' },
      { name: 'clip.ogg', type: 'application/ogg' },
      { name: 'clip-opus.ogg', type: 'application/ogg;codecs=opus' },
    ];

    for (const item of edgeAcceptedCases) {
      const file = new File([new Uint8Array([1, 2, 3, 4])], item.name, { type: item.type });
      act(() => {
        result.current.setUploadedFile(file);
      });
      expect(result.current.status).toBe('recorded');
      expect(result.current.audioBlob).toBe(file);
      expect(result.current.errorMessage).toBeNull();
    }

    const rejectedSpoofCases: Array<{ name: string; type: string }> = [
      { name: 'clip.flac', type: 'audio/flac' },
      { name: 'clip.flac', type: 'video/webm' },
      { name: 'clip.flac', type: 'application/ogg' },
      { name: 'movie.mp4', type: 'video/mp4' },
    ];

    for (const item of rejectedSpoofCases) {
      const file = new File([new Uint8Array([1, 2, 3, 4])], item.name, { type: item.type });
      act(() => {
        result.current.setUploadedFile(file);
      });
      expect(result.current.status).toBe('error');
      expect(result.current.audioBlob).toBeNull();
      expect(result.current.errorMessage).toMatch(/Unsupported audio format/i);
    }

    render(createElement(AudioRecorderControl, { onAudioChange: vi.fn() }));
    const fileInput = screen.getByLabelText(/Or upload audio file/i);
    const acceptAttr = fileInput.getAttribute('accept') ?? '';
    expect(acceptAttr).toContain('video/webm');
    expect(acceptAttr).toContain('application/ogg');
    expect(acceptAttr).toContain('audio/');
    expect(acceptAttr).not.toContain('audio/*');
  });
});
