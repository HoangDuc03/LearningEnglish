import type {
  DialogueFinishResponse,
  DialogueStartRequest,
  DialogueStartResponse,
  DialogueTurnResponse,
  ListeningGenerateRequest,
  ListeningGenerateResponse,
  ListeningSubmitResponse,
  PracticeSubmitRequest,
  ReadingGenerateRequest,
  ReadingGenerateResponse,
  ReadingSubmitResponse,
  SpeakingEvaluateParams,
  SpeakingEvaluateResponse,
  WritingPromptRequest,
  WritingPromptResponse,
  WritingSubmitRequest,
  WritingSubmitResponse,
} from '../types/practice';
import { apiFetch, apiFetchBlob } from './client';

function inferAudioFilename(blob: Blob, explicitName?: string): string {
  if (explicitName && explicitName.trim().length > 0) {
    return explicitName.trim();
  }
  if (blob instanceof File && blob.name.trim().length > 0) {
    return blob.name.trim();
  }
  const type = blob.type.toLowerCase();
  if (type.includes('wav')) {
    return 'recording.wav';
  }
  if (type.includes('mp4') || type.includes('m4a')) {
    return 'recording.m4a';
  }
  if (type.includes('mpeg') || type.includes('mp3')) {
    return 'recording.mp3';
  }
  if (type.includes('ogg')) {
    return 'recording.ogg';
  }
  return 'recording.webm';
}

export function normalizeMediaAudioPath(audioUrlOrAssetId: string): string {
  const trimmed = audioUrlOrAssetId.trim();
  if (trimmed.startsWith('/')) {
    return trimmed;
  }
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      return `${parsed.pathname}${parsed.search}`;
    } catch {
      return trimmed;
    }
  }
  return `/api/media/audio/${encodeURIComponent(trimmed)}`;
}

export const practiceApi = {
  generateListening(payload: ListeningGenerateRequest): Promise<ListeningGenerateResponse> {
    return apiFetch<ListeningGenerateResponse>('/api/practice/listening/generate', {
      method: 'POST',
      body: payload,
    });
  },

  submitListening(
    sessionId: string,
    payload: PracticeSubmitRequest
  ): Promise<ListeningSubmitResponse> {
    return apiFetch<ListeningSubmitResponse>(
      `/api/practice/listening/${encodeURIComponent(sessionId)}/submit`,
      {
        method: 'POST',
        body: payload,
      }
    );
  },

  evaluateSpeaking(params: SpeakingEvaluateParams): Promise<SpeakingEvaluateResponse> {
    const formData = new FormData();
    formData.append('audio', params.audio, inferAudioFilename(params.audio, params.filename));
    formData.append('cefrLevel', params.cefrLevel);
    if (params.topicId && params.topicId.trim().length > 0) {
      formData.append('topicId', params.topicId.trim());
    }
    formData.append('promptText', params.promptText);

    return apiFetch<SpeakingEvaluateResponse>('/api/practice/speaking/evaluate', {
      method: 'POST',
      body: formData,
    });
  },

  startDialogue(payload: DialogueStartRequest): Promise<DialogueStartResponse> {
    const body: DialogueStartRequest = {
      cefrLevel: payload.cefrLevel,
      ...(payload.topicId ? { topicId: payload.topicId } : {}),
      ...(payload.maxTurns !== undefined && payload.maxTurns !== null
        ? { maxTurns: payload.maxTurns }
        : {}),
    };
    return apiFetch<DialogueStartResponse>('/api/practice/speaking/dialogue/start', {
      method: 'POST',
      body,
    });
  },

  submitDialogueTurn(
    dialogueId: string,
    audio: Blob,
    filename?: string
  ): Promise<DialogueTurnResponse> {
    const formData = new FormData();
    formData.append('audio', audio, inferAudioFilename(audio, filename));
    return apiFetch<DialogueTurnResponse>(
      `/api/practice/speaking/dialogue/${encodeURIComponent(dialogueId)}/turn`,
      {
        method: 'POST',
        body: formData,
      }
    );
  },

  finishDialogue(dialogueId: string): Promise<DialogueFinishResponse> {
    return apiFetch<DialogueFinishResponse>(
      `/api/practice/speaking/dialogue/${encodeURIComponent(dialogueId)}/finish`,
      {
        method: 'POST',
      }
    );
  },

  generateReading(payload: ReadingGenerateRequest): Promise<ReadingGenerateResponse> {
    return apiFetch<ReadingGenerateResponse>('/api/practice/reading/generate', {
      method: 'POST',
      body: payload,
    });
  },

  submitReading(
    sessionId: string,
    payload: PracticeSubmitRequest
  ): Promise<ReadingSubmitResponse> {
    return apiFetch<ReadingSubmitResponse>(
      `/api/practice/reading/${encodeURIComponent(sessionId)}/submit`,
      {
        method: 'POST',
        body: payload,
      }
    );
  },

  createWritingPrompt(payload: WritingPromptRequest): Promise<WritingPromptResponse> {
    const body: WritingPromptRequest = {
      cefrLevel: payload.cefrLevel,
      topicIds: payload.topicIds,
      ...(payload.taskType ? { taskType: payload.taskType } : {}),
    };
    return apiFetch<WritingPromptResponse>('/api/practice/writing/prompt', {
      method: 'POST',
      body,
    });
  },

  submitWriting(
    sessionId: string,
    payload: WritingSubmitRequest
  ): Promise<WritingSubmitResponse> {
    return apiFetch<WritingSubmitResponse>(
      `/api/practice/writing/${encodeURIComponent(sessionId)}/submit`,
      {
        method: 'POST',
        body: payload,
      }
    );
  },

  fetchAudioBlob(audioUrlOrAssetId: string, signal?: AbortSignal): Promise<Blob> {
    const path = normalizeMediaAudioPath(audioUrlOrAssetId);
    return apiFetchBlob(path, signal ? { signal } : {});
  },
};
