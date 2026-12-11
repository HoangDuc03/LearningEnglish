import { EXAM_SESSION_STORAGE_PREFIX } from '../../api/tokenStorage';
import type {
  ExamAnswerInput,
  ExamDetailResponse,
  ExamStatus,
  ExamSubmitResponse,
  PersistedExamSession,
} from '../../types/exam';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isExamStatus(value: unknown): value is ExamStatus {
  return value === 'Draft' || value === 'InProgress' || value === 'Submitted' || value === 'TimedOut';
}

function isExamDetailResponse(value: unknown): value is ExamDetailResponse {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value['examId'] === 'string' &&
    typeof value['suggestedDurationMinutes'] === 'number' &&
    typeof value['configuredDurationMinutes'] === 'number' &&
    Array.isArray(value['questions'])
  );
}

function parseAnswersMap(value: unknown): Record<string, ExamAnswerInput> {
  if (!isRecord(value)) {
    return {};
  }
  const result: Record<string, ExamAnswerInput> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!isRecord(item) || typeof item['examQuestionId'] !== 'string') {
      continue;
    }
    const answerText =
      typeof item['answerText'] === 'string'
        ? item['answerText']
        : typeof item['transcript'] === 'string'
          ? item['transcript']
          : null;
    const audioAssetId = typeof item['audioAssetId'] === 'string' ? item['audioAssetId'] : null;
    result[key] = {
      examQuestionId: item['examQuestionId'],
      answerText,
      audioAssetId,
    };
  }
  return result;
}

function parsePlayCountsMap(value: unknown): Record<string, number> {
  if (!isRecord(value)) {
    return {};
  }
  const result: Record<string, number> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'number' && Number.isFinite(item) && item >= 0) {
      result[key] = Math.floor(item);
    }
  }
  return result;
}

export function getExamSessionStorageKey(examId: string): string {
  return `${EXAM_SESSION_STORAGE_PREFIX}${examId}`;
}

export function loadExamSession(
  examId: string,
  expectedUserId?: string | null
): PersistedExamSession | null {
  try {
    const raw = window.localStorage.getItem(getExamSessionStorageKey(examId));
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) {
      return null;
    }
    if (
      typeof parsed['examId'] !== 'string' ||
      parsed['examId'] !== examId ||
      typeof parsed['userId'] !== 'string' ||
      !isExamStatus(parsed['status']) ||
      !isExamDetailResponse(parsed['exam'])
    ) {
      return null;
    }
    if (expectedUserId && parsed['userId'] !== expectedUserId) {
      return null;
    }

    return {
      examId: parsed['examId'],
      userId: parsed['userId'],
      exam: parsed['exam'],
      status: parsed['status'],
      startedAtUtc: typeof parsed['startedAtUtc'] === 'string' ? parsed['startedAtUtc'] : null,
      expiresAtUtc: typeof parsed['expiresAtUtc'] === 'string' ? parsed['expiresAtUtc'] : null,
      answers: parseAnswersMap(parsed['answers']),
      lastSavedAtUtc: typeof parsed['lastSavedAtUtc'] === 'string' ? parsed['lastSavedAtUtc'] : null,
      result: isRecord(parsed['result'])
        ? (parsed['result'] as unknown as ExamSubmitResponse)
        : null,
      playCounts: parsePlayCountsMap(parsed['playCounts']),
    };
  } catch {
    return null;
  }
}

export function saveExamSession(session: PersistedExamSession): void {
  try {
    window.localStorage.setItem(
      getExamSessionStorageKey(session.examId),
      JSON.stringify(session)
    );
  } catch {
    // Ignore storage quota or private mode errors cleanly.
  }
}

export function clearExamSession(examId: string): void {
  try {
    window.localStorage.removeItem(getExamSessionStorageKey(examId));
  } catch {
    // Ignore storage errors cleanly.
  }
}
