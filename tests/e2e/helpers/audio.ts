import fs from 'fs';
import path from 'path';
import { Page } from '@playwright/test';

export type AudioFixtureName =
  | 'sample-speech.wav'
  | 'sample-speech.mp3'
  | 'empty.wav'
  | 'spoofed-text.mp3';

const audioDir = path.resolve(__dirname, '..', 'fixtures', 'audio');

export const AUDIO_FIXTURE_PATHS: Record<AudioFixtureName, string> = {
  'sample-speech.wav': path.join(audioDir, 'sample-speech.wav'),
  'sample-speech.mp3': path.join(audioDir, 'sample-speech.mp3'),
  'empty.wav': path.join(audioDir, 'empty.wav'),
  'spoofed-text.mp3': path.join(audioDir, 'spoofed-text.mp3'),
};

export function readAudioFixture(name: AudioFixtureName): Buffer {
  return fs.readFileSync(AUDIO_FIXTURE_PATHS[name]);
}

function writeWavHeader(buffer: Buffer, dataBytes: number, sampleRate: number): void {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);

  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataBytes, 40);
}

export interface BuildWavOptions {
  durationSeconds?: number;
  sampleRate?: number;
  frequencyHz?: number;
  amplitude?: number;
}

/**
 * Generates a valid 16-bit mono PCM RIFF/WAVE buffer.
 * Pass `amplitude: 0` to produce a valid silent WAV file for BVA tests.
 */
export function buildWavBuffer(options: BuildWavOptions = {}): Buffer {
  const durationSeconds = options.durationSeconds ?? 0.5;
  const sampleRate = options.sampleRate ?? 16000;
  const frequencyHz = options.frequencyHz ?? 440;
  const amplitude = options.amplitude ?? 8000;

  const sampleCount = Math.max(1, Math.round(durationSeconds * sampleRate));
  const dataBytes = sampleCount * 2;
  const buffer = Buffer.alloc(44 + dataBytes);

  writeWavHeader(buffer, dataBytes, sampleRate);

  for (let i = 0; i < sampleCount; i++) {
    const raw =
      amplitude === 0
        ? 0
        : Math.round(amplitude * Math.sin((2 * Math.PI * frequencyHz * i) / sampleRate));
    const clamped = Math.max(-32768, Math.min(32767, raw));
    buffer.writeInt16LE(clamped, 44 + i * 2);
  }

  return buffer;
}

/**
 * Generates a valid MPEG-1 Layer III stream (128 kbps, 44.1 kHz, mono, 417 bytes/frame).
 */
export function buildValidMp3Buffer(frameCount = 20): Buffer {
  if (!Number.isFinite(frameCount) || frameCount < 1) {
    throw new RangeError(`frameCount must be a finite number >= 1 (got ${frameCount})`);
  }

  const frames = Math.floor(frameCount);
  const frameSize = 417;
  const buffer = Buffer.alloc(frames * frameSize);

  for (let f = 0; f < frames; f++) {
    const offset = f * frameSize;
    buffer[offset] = 0xff;
    buffer[offset + 1] = 0xfb;
    buffer[offset + 2] = 0x90;
    buffer[offset + 3] = 0xc4;
  }

  return buffer;
}

/**
 * Allocates a valid RIFF/WAVE PCM buffer of an exact total byte size
 * (e.g., 25 MB limit or >25 MB oversized upload boundary).
 */
export function buildSizedWavBuffer(totalBytes: number): Buffer {
  if (!Number.isFinite(totalBytes) || !Number.isInteger(totalBytes) || totalBytes < 44) {
    throw new RangeError(
      `totalBytes must be an integer >= 44 for a valid WAV header (got ${totalBytes})`
    );
  }

  const buffer = Buffer.alloc(totalBytes);
  writeWavHeader(buffer, totalBytes - 44, 16000);
  return buffer;
}

/**
 * Generates a minimal valid WebM/EBML container buffer (EBML header with DocType 'webm'
 * + Segment with Info, Opus audio TrackEntry, and single Cluster/SimpleBlock) so
 * magic-byte and container validators recognize it as genuine `audio/webm`.
 */
export function buildMinimalWebmBuffer(): Buffer {
  return Buffer.from([
    // EBML Header (0x1A45DFA3), size 31 (0x9F)
    0x1a, 0x45, 0xdf, 0xa3, 0x9f,
    0x42, 0x86, 0x81, 0x01, // EBMLVersion = 1
    0x42, 0xf7, 0x81, 0x01, // EBMLReadVersion = 1
    0x42, 0xf2, 0x81, 0x04, // EBMLMaxIDLength = 4
    0x42, 0xf3, 0x81, 0x08, // EBMLMaxSizeLength = 8
    0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d, // DocType = 'webm'
    0x42, 0x87, 0x81, 0x02, // DocTypeVersion = 2
    0x42, 0x85, 0x81, 0x02, // DocTypeReadVersion = 2

    // Segment (0x18538067), size 79 (0xCF)
    0x18, 0x53, 0x80, 0x67, 0xcf,

    // Info (0x1549A966), size 21 (0x95)
    0x15, 0x49, 0xa9, 0x66, 0x95,
    0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40, // TimecodeScale = 1,000,000 ns
    0x4d, 0x80, 0x84, 0x77, 0x65, 0x62, 0x6d, // MuxingApp = 'webm'
    0x57, 0x41, 0x84, 0x6d, 0x6f, 0x63, 0x6b, // WritingApp = 'mock'

    // Tracks (0x1654AE6B), size 31 (0x9F)
    0x16, 0x54, 0xae, 0x6b, 0x9f,
    // TrackEntry (0xAE), size 29 (0x9D)
    0xae, 0x9d,
    0xd7, 0x81, 0x01, // TrackNumber = 1
    0x73, 0xc5, 0x81, 0x01, // TrackUID = 1
    0x83, 0x81, 0x02, // TrackType = 2 (audio)
    0x86, 0x86, 0x41, 0x5f, 0x4f, 0x50, 0x55, 0x53, // CodecID = 'A_OPUS'
    // Audio (0xE1), size 9 (0x89)
    0xe1, 0x89,
    0xb5, 0x84, 0x47, 0x3b, 0x80, 0x00, // SamplingFrequency = 48000.0
    0x9f, 0x81, 0x01, // Channels = 1

    // Cluster (0x1F43B675), size 12 (0x8C)
    0x1f, 0x43, 0xb6, 0x75, 0x8c,
    0xe7, 0x81, 0x00, // Timecode = 0
    // SimpleBlock (0xA3), size 7 (0x87): Track 1 (0x81), Timecode 0 (0x00 0x00), Flags 0x80, Opus frame
    0xa3, 0x87, 0x81, 0x00, 0x00, 0x80, 0xf8, 0xff, 0xfe,
  ]);
}

export interface MediaRecorderMockOptions {
  denyPermission?: boolean;
  mimeType?: string;
}

/**
 * Installs an in-page MediaDevices + MediaRecorder mock via page.addInitScript()
 * for deterministic browser recording or mic-permission-denied fallback testing.
 * Defaults `mimeType` to `'audio/wav'` with matching RIFF/WAVE bytes; when an
 * `'audio/webm*'` MIME type is used, emits matching WebM/EBML container bytes.
 */
export async function installMediaRecorderMock(
  page: Page,
  options: MediaRecorderMockOptions = {}
): Promise<void> {
  const denyPermission = options.denyPermission ?? false;
  const mimeType = options.mimeType ?? 'audio/wav';
  const wavBase64 = buildWavBuffer({ durationSeconds: 0.25 }).toString('base64');
  const webmBase64 = buildMinimalWebmBuffer().toString('base64');

  await page.addInitScript(
    ({ deny, defaultMime, wavPayload, webmPayload }) => {
      const decodeBase64 = (b64: string) => {
        const binaryString = atob(b64);
        const out = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
          out[i] = binaryString.charCodeAt(i);
        }
        return out;
      };

      const wavBytes = decodeBase64(wavPayload);
      const webmBytes = decodeBase64(webmPayload);

      class MockMediaStreamTrack {
        kind = 'audio';
        enabled = true;
        readyState = 'live';
        stop(): void {
          this.readyState = 'ended';
        }
      }

      class MockMediaStream {
        private tracks = [new MockMediaStreamTrack()];
        getTracks(): MockMediaStreamTrack[] {
          return this.tracks;
        }
        getAudioTracks(): MockMediaStreamTrack[] {
          return this.tracks;
        }
      }

      const mediaDevicesMock = {
        getUserMedia: async (): Promise<MockMediaStream> => {
          if (deny) {
            throw new DOMException('Microphone permission denied by user', 'NotAllowedError');
          }
          return new MockMediaStream();
        },
      };

      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: mediaDevicesMock,
      });

      class MockMediaRecorder {
        state: 'inactive' | 'recording' | 'paused' = 'inactive';
        mimeType: string;
        ondataavailable: ((event: { data: Blob }) => void) | null = null;
        onstop: (() => void) | null = null;
        onerror: ((event: Event) => void) | null = null;
        private listeners: Record<string, Array<(event: unknown) => void>> = {};

        static isTypeSupported(type: string): boolean {
          return type.startsWith('audio/');
        }

        constructor(_stream: unknown, opts?: { mimeType?: string }) {
          this.mimeType = opts?.mimeType || defaultMime;
        }

        addEventListener(type: string, listener: (event: unknown) => void): void {
          this.listeners[type] = this.listeners[type] || [];
          this.listeners[type].push(listener);
        }

        removeEventListener(type: string, listener: (event: unknown) => void): void {
          this.listeners[type] = (this.listeners[type] || []).filter((fn) => fn !== listener);
        }

        private emit(type: string, event: unknown): void {
          for (const fn of this.listeners[type] || []) {
            fn(event);
          }
        }

        start(): void {
          this.state = 'recording';
        }

        stop(): void {
          if (this.state === 'inactive') {
            return;
          }
          this.state = 'inactive';
          const normalizedMime = this.mimeType.toLowerCase();
          const payloadBytes = normalizedMime.includes('webm') ? webmBytes : wavBytes;
          const blob = new Blob([payloadBytes], { type: this.mimeType });
          const dataEvent = { data: blob };
          if (this.ondataavailable) {
            this.ondataavailable(dataEvent);
          }
          this.emit('dataavailable', dataEvent);
          if (this.onstop) {
            this.onstop();
          }
          this.emit('stop', new Event('stop'));
        }
      }

      Object.defineProperty(window, 'MediaRecorder', {
        configurable: true,
        writable: true,
        value: MockMediaRecorder,
      });
    },
    {
      deny: denyPermission,
      defaultMime: mimeType,
      wavPayload: wavBase64,
      webmPayload: webmBase64,
    }
  );
}
