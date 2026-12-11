import type {
  CreateExamRequest,
  ExamDetailResponse,
  ExamDraftRequest,
  ExamDraftResponse,
  ExamSpeakingUploadResponse,
  ExamStartResponse,
  ExamSubmitRequest,
  ExamSubmitResponse,
  SuggestedDurationRequest,
  SuggestedDurationResponse,
} from '../types/exam';
import { apiFetch } from './client';

function inferAudioFilename(blob: Blob, explicitName?: string): string {
  if (explicitName && explicitName.trim().length > 0) {
    return explicitName.trim();
  }
  if (blob instanceof File && blob.name.trim().length > 0) {
    return blob.name.trim();
  }
  const type = blob.type.toLowerCase();
  if (type.includes('wav')) {
    return 'speaking.wav';
  }
  if (type.includes('mp4') || type.includes('m4a')) {
    return 'speaking.m4a';
  }
  if (type.includes('mpeg') || type.includes('mp3')) {
    return 'speaking.mp3';
  }
  if (type.includes('ogg')) {
    return 'speaking.ogg';
  }
  return 'speaking.webm';
}

export const examApi = {
  getSuggestedDuration(payload: SuggestedDurationRequest): Promise<SuggestedDurationResponse> {
    return apiFetch<SuggestedDurationResponse>('/api/exams/suggested-duration', {
      method: 'POST',
      body: payload,
    });
  },

  createExam(payload: CreateExamRequest): Promise<ExamDetailResponse> {
    return apiFetch<ExamDetailResponse>('/api/exams', {
      method: 'POST',
      body: payload,
    });
  },

  getExam(examId: string): Promise<ExamDetailResponse> {
    return apiFetch<ExamDetailResponse>(`/api/exams/${encodeURIComponent(examId)}`);
  },

  startExam(examId: string): Promise<ExamStartResponse> {
    return apiFetch<ExamStartResponse>(`/api/exams/${encodeURIComponent(examId)}/start`, {
      method: 'POST',
    });
  },

  saveDraft(examId: string, payload: ExamDraftRequest): Promise<ExamDraftResponse> {
    return apiFetch<ExamDraftResponse>(`/api/exams/${encodeURIComponent(examId)}/draft`, {
      method: 'PATCH',
      body: payload,
    });
  },

  uploadSpeakingAnswer(
    examId: string,
    examQuestionId: string,
    audio: Blob,
    filename?: string
  ): Promise<ExamSpeakingUploadResponse> {
    const formData = new FormData();
    formData.append('examQuestionId', examQuestionId);
    formData.append('audio', audio, inferAudioFilename(audio, filename));

    return apiFetch<ExamSpeakingUploadResponse>(
      `/api/exams/${encodeURIComponent(examId)}/speaking-upload`,
      {
        method: 'POST',
        body: formData,
      }
    );
  },

  submitExam(examId: string, payload: ExamSubmitRequest): Promise<ExamSubmitResponse> {
    return apiFetch<ExamSubmitResponse>(`/api/exams/${encodeURIComponent(examId)}/submit`, {
      method: 'POST',
      body: payload,
    });
  },
};
