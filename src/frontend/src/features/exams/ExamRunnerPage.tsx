import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ApiError, toProblem } from '../../api/client';
import { examApi } from '../../api/examApi';
import { queryKeys } from '../../api/queryKeys';
import { AudioPlayer } from '../../components/AudioPlayer';
import { AudioRecorderControl, type SelectedAudioPayload } from '../../components/AudioRecorderControl';
import { CefrBadge } from '../../components/CefrBadge';
import { FeedbackCard } from '../../components/FeedbackCard';
import { ProblemAlert } from '../../components/ProblemAlert';
import { QuestionCard } from '../../components/QuestionCard';
import { TimerBanner } from '../../components/TimerBanner';
import { useAutosave } from '../../hooks/useAutosave';
import { useExamTimer } from '../../hooks/useExamTimer';
import type { ProblemDetails } from '../../types/common';
import type {
  ExamAnswerInput,
  ExamDetailResponse,
  ExamStatus,
  ExamSubmitResponse,
  SubmissionReason,
} from '../../types/exam';
import type { QuestionFeedbackDto, QuestionItemDto, Skill } from '../../types/practice';
import { countWords } from '../../utils/wordCount';
import { useAuth } from '../auth';
import { loadExamSession, saveExamSession } from './examSessionStorage';

const CANONICAL_SKILL_ORDER: readonly Skill[] = [
  'Listening',
  'Reading',
  'Writing',
  'Speaking',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractLocationExam(state: unknown, expectedExamId: string | undefined): ExamDetailResponse | null {
  if (!expectedExamId || !isRecord(state) || !isRecord(state['exam'])) {
    return null;
  }
  const exam = state['exam'];
  if (
    typeof exam['examId'] === 'string' &&
    exam['examId'] === expectedExamId &&
    Array.isArray(exam['questions'])
  ) {
    return exam as unknown as ExamDetailResponse;
  }
  return null;
}

function answersArrayToRecord(list: ExamAnswerInput[] | null | undefined): Record<string, ExamAnswerInput> {
  const map: Record<string, ExamAnswerInput> = {};
  if (!list) {
    return map;
  }
  for (const entry of list) {
    map[entry.examQuestionId] = {
      examQuestionId: entry.examQuestionId,
      answerText: entry.answerText ?? entry.transcript ?? null,
      audioAssetId: entry.audioAssetId ?? null,
    };
  }
  return map;
}

interface ListeningGroup {
  key: string;
  audioUrl: string | null;
  maxPlays: number;
  questions: { question: QuestionItemDto; number: number }[];
}

interface SpeakingQuestionItemProps {
  question: QuestionItemDto;
  index: number;
  answer: ExamAnswerInput | undefined;
  disabled: boolean;
  isUploading: boolean;
  onUpload: (questionId: string, payload: SelectedAudioPayload) => void;
}

function SpeakingQuestionItem({
  question,
  index,
  answer,
  disabled,
  isUploading,
  onUpload,
}: SpeakingQuestionItemProps) {
  const lastUploadedBlobRef = useRef<Blob | null>(null);

  const handleAudioChange = useCallback(
    (payload: SelectedAudioPayload | null) => {
      if (!payload) {
        return;
      }
      if (lastUploadedBlobRef.current === payload.blob) {
        return;
      }
      lastUploadedBlobRef.current = payload.blob;
      onUpload(question.id, payload);
    },
    [onUpload, question.id]
  );

  return (
    <article className="card form-stack" aria-label={`Speaking Question ${index + 1}`}>
      <div className="question-header">
        <span className="tag-chip">
          Q{index + 1} · {question.questionType}
        </span>
        {answer?.audioAssetId ? (
          <span className="status-badge-correct">Audio uploaded</span>
        ) : null}
      </div>

      <p className="question-prompt">{question.prompt}</p>

      <AudioRecorderControl
        label={`Speaking Response Q${index + 1}`}
        disabled={disabled || isUploading}
        onAudioChange={handleAudioChange}
      />

      {isUploading ? (
        <p className="field-hint" role="status">
          Uploading and transcribing speaking response...
        </p>
      ) : null}

      {answer?.answerText ? (
        <div className="alert-success">
          <strong>Transcript:</strong> {answer.answerText}
        </div>
      ) : null}
    </article>
  );
}

interface WritingQuestionItemProps {
  question: QuestionItemDto;
  index: number;
  value: string;
  disabled: boolean;
  onChange: (questionId: string, answerText: string) => void;
}

function WritingQuestionItem({
  question,
  index,
  value,
  disabled,
  onChange,
}: WritingQuestionItemProps) {
  const textareaId = useId();
  const words = useMemo(() => countWords(value), [value]);

  return (
    <article className="card form-stack" aria-label={`Writing Question ${index + 1}`}>
      <div className="question-header">
        <span className="tag-chip">
          Q{index + 1} · {question.questionType}
        </span>
        <span className="tag-chip" aria-live="polite">
          {words} {words === 1 ? 'word' : 'words'}
        </span>
      </div>

      <p className="question-prompt">{question.prompt}</p>

      {question.passage ? (
        <blockquote className="question-snippet">{question.passage}</blockquote>
      ) : null}

      <div className="form-field">
        <label htmlFor={textareaId}>Writing response for Question {index + 1}</label>
        <textarea
          id={textareaId}
          rows={8}
          disabled={disabled}
          value={value}
          placeholder="Write your response here..."
          onChange={(e) => onChange(question.id, e.target.value)}
        />
      </div>
    </article>
  );
}

export function ExamRunnerPage() {
  const { examId } = useParams<{ examId: string }>();
  const location = useLocation();
  const { user, isLoading: authLoading } = useAuth();

  const locationExam = useMemo(
    () => extractLocationExam(location.state, examId),
    [location.state, examId]
  );

  const persistedSession = useMemo(
    () => (examId && user?.id ? loadExamSession(examId, user.id) : null),
    [examId, user?.id]
  );

  const examQuery = useQuery({
    queryKey: queryKeys.exams.detail(examId ?? '', user?.id ?? 'anon'),
    queryFn: () => examApi.getExam(examId ?? ''),
    enabled: Boolean(examId) && Boolean(user?.id) && !locationExam,
  });

  const [exam, setExam] = useState<ExamDetailResponse | null>(
    () => persistedSession?.exam ?? locationExam ?? null
  );
  const [status, setStatus] = useState<ExamStatus>(
    () => persistedSession?.status ?? locationExam?.status ?? 'Draft'
  );
  const [startedAtUtc, setStartedAtUtc] = useState<string | null>(
    () => persistedSession?.startedAtUtc ?? locationExam?.startedAtUtc ?? null
  );
  const [expiresAtUtc, setExpiresAtUtc] = useState<string | null>(
    () => persistedSession?.expiresAtUtc ?? locationExam?.expiresAtUtc ?? null
  );
  const [answers, setAnswers] = useState<Record<string, ExamAnswerInput>>(
    () => persistedSession?.answers ?? answersArrayToRecord(locationExam?.draftAnswers)
  );
  const [answersVersion, setAnswersVersion] = useState(0);
  const [result, setResult] = useState<ExamSubmitResponse | null>(
    () => persistedSession?.result ?? null
  );
  const [playCounts, setPlayCounts] = useState<Record<string, number>>(
    () => persistedSession?.playCounts ?? {}
  );
  const [hydratedLastSavedAtUtc, setHydratedLastSavedAtUtc] = useState<string | null>(
    () => persistedSession?.lastSavedAtUtc ?? null
  );
  const [hydratedSessionKey, setHydratedSessionKey] = useState<string | null>(null);
  const [activeSkill, setActiveSkill] = useState<Skill>('Listening');
  const [runnerError, setRunnerError] = useState<ProblemDetails | null>(null);
  const [conflictLocked, setConflictLocked] = useState(false);
  const [uploadingQuestionIds, setUploadingQuestionIds] = useState<Record<string, boolean>>({});
  const [isExpiredLocked, setIsExpiredLocked] = useState(false);

  const answersRef = useRef(answers);
  answersRef.current = answers;

  const statusRef = useRef(status);
  statusRef.current = status;

  const submitInFlightRef = useRef(false);

  // Hydrate user-scoped persisted session once auth resolves (prevents async /api/auth/me reload wipe)
  useEffect(() => {
    if (!examId || !user?.id) {
      return;
    }
    const sessionKey = `${user.id}:${examId}`;
    if (hydratedSessionKey === sessionKey) {
      return;
    }
    const persisted = loadExamSession(examId, user.id);
    if (persisted) {
      setExam((prev) => prev ?? persisted.exam);
      setStatus((prev) => {
        if (prev === 'Submitted' || prev === 'TimedOut') {
          return prev;
        }
        if (persisted.status === 'Submitted' || persisted.status === 'TimedOut') {
          return persisted.status;
        }
        return prev === 'Draft' ? persisted.status : prev;
      });
      setStartedAtUtc((prev) => prev ?? persisted.startedAtUtc ?? null);
      setExpiresAtUtc((prev) => prev ?? persisted.expiresAtUtc ?? null);
      setAnswers((prev) => (Object.keys(prev).length > 0 ? prev : persisted.answers));
      setResult((prev) => prev ?? persisted.result ?? null);
      setPlayCounts((prev) =>
        Object.keys(prev).length > 0 ? prev : (persisted.playCounts ?? {})
      );
      if (persisted.lastSavedAtUtc) {
        setHydratedLastSavedAtUtc((prev) => prev ?? persisted.lastSavedAtUtc ?? null);
      }
      setHydratedSessionKey(sessionKey);
      return;
    }
    if (locationExam || examQuery.data || examQuery.isError) {
      setHydratedSessionKey(sessionKey);
    }
  }, [examId, user?.id, locationExam, examQuery.data, examQuery.isError, hydratedSessionKey]);

  // Sync from server GET /api/exams/{examId} when loaded
  useEffect(() => {
    const fetched = examQuery.data;
    if (!fetched) {
      return;
    }
    setExam(fetched);
    if (fetched.status) {
      setStatus((prev) => {
        if (prev === 'Submitted' || prev === 'TimedOut') {
          return prev;
        }
        return fetched.status ?? prev;
      });
    }
    if (fetched.startedAtUtc) {
      setStartedAtUtc((prev) => prev ?? fetched.startedAtUtc ?? null);
    }
    if (fetched.expiresAtUtc) {
      setExpiresAtUtc((prev) => prev ?? fetched.expiresAtUtc ?? null);
    }
    if (fetched.draftAnswers && fetched.draftAnswers.length > 0) {
      setAnswers((prev) =>
        Object.keys(prev).length > 0 ? prev : answersArrayToRecord(fetched.draftAnswers)
      );
    }
  }, [examQuery.data]);

  const activeSkills = useMemo<Skill[]>(() => {
    if (!exam) {
      return [];
    }
    const present = new Set(exam.questions.map((q) => q.skill));
    return CANONICAL_SKILL_ORDER.filter((skill) => present.has(skill));
  }, [exam]);

  useEffect(() => {
    if (activeSkills.length > 0 && !activeSkills.includes(activeSkill)) {
      const first = activeSkills[0];
      if (first) {
        setActiveSkill(first);
      }
    }
  }, [activeSkills, activeSkill]);

  const buildAnswersPayload = useCallback(
    (map: Record<string, ExamAnswerInput>): ExamAnswerInput[] => {
      if (!exam) {
        return Object.values(map);
      }
      const list: ExamAnswerInput[] = [];
      for (const q of exam.questions) {
        const existing = map[q.id];
        if (existing) {
          list.push(existing);
        }
      }
      return list;
    },
    [exam]
  );

  const submitMutation = useMutation({
    mutationFn: async (reason: SubmissionReason) => {
      if (!examId) {
        throw new Error('Missing exam ID.');
      }
      return examApi.submitExam(examId, {
        submissionReason: reason,
        answers: buildAnswersPayload(answersRef.current),
      });
    },
    onSuccess: (data) => {
      submitInFlightRef.current = false;
      statusRef.current = data.status;
      setResult(data);
      setStatus(data.status);
      setRunnerError(null);
    },
    onError: (err) => {
      submitInFlightRef.current = false;
      if (err instanceof ApiError && err.status === 409) {
        setConflictLocked(true);
      }
      setRunnerError(toProblem(err, 'Failed to submit exam'));
    },
  });

  const handleTriggerSubmit = useCallback(
    (reason: SubmissionReason) => {
      if (
        submitInFlightRef.current ||
        status === 'Submitted' ||
        status === 'TimedOut' ||
        statusRef.current === 'Submitted' ||
        statusRef.current === 'TimedOut' ||
        conflictLocked
      ) {
        return;
      }
      submitInFlightRef.current = true;
      if (reason === 'Timeout') {
        setIsExpiredLocked(true);
      }
      submitMutation.mutate(reason);
    },
    [conflictLocked, status, submitMutation]
  );

  const handleTimerExpire = useCallback(() => {
    setIsExpiredLocked(true);
    handleTriggerSubmit('Timeout');
  }, [handleTriggerSubmit]);

  const isInProgress = status === 'InProgress';

  const timer = useExamTimer({
    expiresAtUtc,
    enabled: isInProgress,
    onExpire: handleTimerExpire,
  });

  const isLocked =
    !isInProgress ||
    isExpiredLocked ||
    timer.isExpired ||
    conflictLocked ||
    submitMutation.isPending;

  const isSubmitDisabled =
    !isInProgress || conflictLocked || submitMutation.isPending;

  const autosave = useAutosave({
    enabled: isInProgress && Boolean(examId),
    isLocked,
    data: answers,
    dataVersion: answersVersion,
    initialSavedAtUtc: hydratedLastSavedAtUtc,
    onSave: async (latestAnswers) => {
      if (!examId) {
        return;
      }
      return examApi.saveDraft(examId, {
        answers: buildAnswersPayload(latestAnswers),
      });
    },
    onError: (err) => {
      if (
        statusRef.current === 'Submitted' ||
        statusRef.current === 'TimedOut' ||
        submitInFlightRef.current
      ) {
        return false;
      }
      if (err instanceof ApiError && err.status === 409) {
        setConflictLocked(true);
        setRunnerError(toProblem(err, 'Exam is already finalized'));
        return false;
      }
      return true;
    },
  });

  const { clearAutosaveError } = autosave;
  useEffect(() => {
    if (submitMutation.isPending) {
      clearAutosaveError();
    }
  }, [submitMutation.isPending, clearAutosaveError]);

  // Persist user-scoped exam session state only after auth + persisted hydration completes
  useEffect(() => {
    if (!examId || !user?.id || !exam) {
      return;
    }
    const sessionKey = `${user.id}:${examId}`;
    if (hydratedSessionKey !== sessionKey) {
      return;
    }
    saveExamSession({
      examId,
      userId: user.id,
      exam,
      status,
      startedAtUtc,
      expiresAtUtc,
      answers,
      lastSavedAtUtc: autosave.lastSavedAtUtc ?? hydratedLastSavedAtUtc,
      result,
      playCounts,
    });
  }, [
    examId,
    user?.id,
    exam,
    status,
    startedAtUtc,
    expiresAtUtc,
    answers,
    autosave.lastSavedAtUtc,
    hydratedLastSavedAtUtc,
    result,
    playCounts,
    hydratedSessionKey,
  ]);

  const startMutation = useMutation({
    mutationFn: () => {
      if (!examId) {
        throw new Error('Missing exam ID.');
      }
      return examApi.startExam(examId);
    },
    onSuccess: (data) => {
      setStartedAtUtc(data.startedAtUtc);
      setExpiresAtUtc(data.expiresAtUtc);
      setStatus(data.status);
      setRunnerError(null);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        setConflictLocked(true);
      }
      setRunnerError(toProblem(err, 'Failed to start exam'));
    },
  });

  const handleTextOrChoiceChange = useCallback((questionId: string, answerText: string) => {
    setAnswers((prev) => ({
      ...prev,
      [questionId]: {
        examQuestionId: questionId,
        answerText,
        audioAssetId: prev[questionId]?.audioAssetId ?? null,
      },
    }));
    setAnswersVersion((v) => v + 1);
  }, []);

  const handleSpeakingUpload = useCallback(
    (questionId: string, payload: SelectedAudioPayload) => {
      if (
        !examId ||
        statusRef.current === 'Submitted' ||
        statusRef.current === 'TimedOut'
      ) {
        return;
      }
      setUploadingQuestionIds((prev) => ({ ...prev, [questionId]: true }));
      setRunnerError(null);

      void examApi
        .uploadSpeakingAnswer(examId, questionId, payload.blob, payload.filename)
        .then((res) => {
          if (
            statusRef.current === 'Submitted' ||
            statusRef.current === 'TimedOut'
          ) {
            return;
          }
          setAnswers((prev) => ({
            ...prev,
            [questionId]: {
              examQuestionId: questionId,
              audioAssetId: res.audioAssetId,
              answerText: res.transcript,
            },
          }));
          setAnswersVersion((v) => v + 1);
        })
        .catch((err: unknown) => {
          if (
            statusRef.current === 'Submitted' ||
            statusRef.current === 'TimedOut'
          ) {
            return;
          }
          if (err instanceof ApiError && err.status === 409) {
            setConflictLocked(true);
          }
          setRunnerError(toProblem(err, 'Failed to upload speaking response'));
        })
        .finally(() => {
          setUploadingQuestionIds((prev) => {
            if (!prev[questionId]) {
              return prev;
            }
            const next = { ...prev };
            delete next[questionId];
            return next;
          });
        });
    },
    [examId]
  );

  const handleAudioPlayCountChange = useCallback((audioUrl: string, nextCount: number) => {
    setPlayCounts((prev) => (prev[audioUrl] === nextCount ? prev : { ...prev, [audioUrl]: nextCount }));
  }, []);

  const feedbackByQuestionId = useMemo(() => {
    const map: Record<string, QuestionFeedbackDto> = {};
    if (result) {
      for (const fb of result.perQuestionFeedback) {
        map[fb.questionId] = fb;
      }
    }
    return map;
  }, [result]);

  const listeningGroups = useMemo<ListeningGroup[]>(() => {
    if (!exam) {
      return [];
    }
    const listeningQs = exam.questions
      .filter((question) => question.skill === 'Listening')
      .map((question, idx) => ({ question, number: idx + 1 }));

    const groups: ListeningGroup[] = [];
    for (const item of listeningQs) {
      const audioUrl = item.question.audioUrl ?? null;
      const key = audioUrl ?? item.question.id;
      const last = groups[groups.length - 1];
      if (last && audioUrl && last.audioUrl === audioUrl) {
        last.questions.push(item);
      } else {
        groups.push({
          key,
          audioUrl,
          maxPlays: item.question.maxPlays ?? 2,
          questions: [item],
        });
      }
    }
    return groups;
  }, [exam]);

  if (!examId) {
    return (
      <div role="alert" className="alert-error">
        Missing exam identifier.
      </div>
    );
  }

  if (
    !exam &&
    (authLoading ||
      examQuery.isLoading ||
      (Boolean(user?.id) && !locationExam && !examQuery.isError && examQuery.isPending))
  ) {
    return (
      <section className="card">
        <p className="field-hint">Loading exam session...</p>
      </section>
    );
  }

  if (!exam && examQuery.error) {
    return (
      <section className="form-stack">
        <ProblemAlert problem={toProblem(examQuery.error, 'Unable to load exam')} />
        <div>
          <Link to="/exams/new" className="btn btn-secondary">
            Configure New Exam
          </Link>
        </div>
      </section>
    );
  }

  if (!exam) {
    return (
      <section className="card form-stack">
        <p className="field-hint">Exam session not found.</p>
        <div>
          <Link to="/exams/new" className="btn btn-primary">
            Create New Exam
          </Link>
        </div>
      </section>
    );
  }

  const readingQuestions = exam.questions.filter((q) => q.skill === 'Reading');
  const writingQuestions = exam.questions.filter((q) => q.skill === 'Writing');
  const speakingQuestions = exam.questions.filter((q) => q.skill === 'Speaking');

  // Deduplicate identical long reading passage across consecutive items
  const readingSharedPassage =
    readingQuestions.length > 1
      ? (() => {
          const firstPassage = readingQuestions[0]?.passage ?? null;
          if (!firstPassage) {
            return null;
          }
          const allMatch = readingQuestions.every((q) => q.passage === firstPassage);
          return allMatch ? firstPassage : null;
        })()
      : null;

  return (
    <section className="form-stack" aria-labelledby="exam-runner-title">
      <header className="card workspace-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
            <h1 id="exam-runner-title" style={{ margin: 0 }}>
              {exam.title ?? 'Timed Exam'}
            </h1>
            {exam.cefrLevel ? <CefrBadge level={exam.cefrLevel} /> : null}
            <span
              className={
                status === 'TimedOut'
                  ? 'status-badge-warning'
                  : status === 'Submitted'
                    ? 'status-badge-correct'
                    : 'status-badge-neutral'
              }
            >
              {status}
            </span>
          </div>
          <p className="field-hint" style={{ margin: '0.35rem 0 0' }}>
            Configured duration: {exam.configuredDurationMinutes} minutes ·{' '}
            {exam.questions.length} {exam.questions.length === 1 ? 'question' : 'questions'}
          </p>
        </div>
      </header>

      <ProblemAlert problem={runnerError} />
      {status === 'InProgress' &&
      !submitMutation.isPending &&
      !conflictLocked &&
      autosave.autosaveError ? (
        <ProblemAlert problem={autosave.autosaveError} />
      ) : null}

      {conflictLocked && status !== 'Submitted' && status !== 'TimedOut' ? (
        <div className="alert-warning" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>This exam is already finalized or locked on the server.</span>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <Link to={`/history/${examId}`} className="btn btn-primary">
              View Attempt in History
            </Link>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void examQuery.refetch()}
            >
              Refresh Exam State
            </button>
          </div>
        </div>
      ) : null}

      {status === 'Draft' && !conflictLocked ? (
        <section className="card form-stack" aria-label="Ready to start exam">
          <h2 style={{ margin: 0 }}>Ready to Begin</h2>
          <p style={{ margin: 0 }}>
            Once you click <strong>Start Exam</strong>, the server starts your{' '}
            <strong>{exam.configuredDurationMinutes}-minute</strong> countdown. Answers autosave
            every 15 seconds and on change. At 00:00, remaining answers lock and submit
            automatically.
          </p>
          <div className="tag-list">
            {activeSkills.map((skill) => (
              <span key={skill} className="tag-chip">
                {skill}
              </span>
            ))}
          </div>
          <div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={startMutation.isPending}
              onClick={() => startMutation.mutate()}
            >
              {startMutation.isPending ? 'Starting Exam...' : 'Start Exam'}
            </button>
          </div>
        </section>
      ) : null}

      {status === 'InProgress' ? (
        <>
          <TimerBanner
            formattedTime={timer.formattedTime}
            urgency={timer.urgency}
            announcement={timer.announcement}
            isSaving={autosave.isSaving}
            lastSavedAtUtc={autosave.lastSavedAtUtc}
            isLocked={isLocked}
            isSubmitDisabled={isSubmitDisabled}
            isSubmitting={submitMutation.isPending}
            onSubmitClick={() =>
              handleTriggerSubmit(isExpiredLocked || timer.isExpired ? 'Timeout' : 'Manual')
            }
          />

          <div role="tablist" aria-label="Exam skill sections" className="exam-skill-tabs">
            {activeSkills.map((skill) => (
              <button
                key={skill}
                id={`exam-tab-${skill.toLowerCase()}`}
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={activeSkill === skill}
                aria-controls={`exam-panel-${skill.toLowerCase()}`}
                onClick={() => setActiveSkill(skill)}
              >
                {skill}
              </button>
            ))}
          </div>

          {activeSkills.includes('Listening') ? (
            <div
              id="exam-panel-listening"
              role="tabpanel"
              aria-labelledby="exam-tab-listening"
              aria-label="Listening section"
              hidden={activeSkill !== 'Listening'}
              className="form-stack"
            >
              {listeningGroups.map((group, groupIdx) => {
                const groupAudioUrl = group.audioUrl;
                return (
                  <div key={group.key} className="form-stack">
                    {groupAudioUrl ? (
                      <AudioPlayer
                        audioUrl={groupAudioUrl}
                        maxPlays={group.maxPlays}
                        label={`Listening Audio ${groupIdx + 1}`}
                        playCount={playCounts[groupAudioUrl] ?? 0}
                        onPlayCountChange={(nextCount) =>
                          handleAudioPlayCountChange(groupAudioUrl, nextCount)
                        }
                      />
                    ) : null}
                    {group.questions.map((item) => (
                      <QuestionCard
                        key={item.question.id}
                        question={item.question}
                        index={item.number - 1}
                        value={answers[item.question.id]?.answerText ?? ''}
                        disabled={isLocked}
                        onChange={handleTextOrChoiceChange}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          ) : null}

          {activeSkills.includes('Reading') ? (
            <div
              id="exam-panel-reading"
              role="tabpanel"
              aria-labelledby="exam-tab-reading"
              aria-label="Reading section"
              hidden={activeSkill !== 'Reading'}
              className="form-stack"
            >
              {readingSharedPassage ? (
                <article className="card">
                  <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>Reading Passage</h2>
                  <blockquote className="question-snippet">{readingSharedPassage}</blockquote>
                </article>
              ) : null}
              {readingQuestions.map((question, idx) => (
                <QuestionCard
                  key={question.id}
                  question={readingSharedPassage ? { ...question, passage: null } : question}
                  index={idx}
                  value={answers[question.id]?.answerText ?? ''}
                  disabled={isLocked}
                  onChange={handleTextOrChoiceChange}
                />
              ))}
            </div>
          ) : null}

          {activeSkills.includes('Writing') ? (
            <div
              id="exam-panel-writing"
              role="tabpanel"
              aria-labelledby="exam-tab-writing"
              aria-label="Writing section"
              hidden={activeSkill !== 'Writing'}
              className="form-stack"
            >
              {writingQuestions.map((question, idx) => (
                <WritingQuestionItem
                  key={question.id}
                  question={question}
                  index={idx}
                  value={answers[question.id]?.answerText ?? ''}
                  disabled={isLocked}
                  onChange={handleTextOrChoiceChange}
                />
              ))}
            </div>
          ) : null}

          {activeSkills.includes('Speaking') ? (
            <div
              id="exam-panel-speaking"
              role="tabpanel"
              aria-labelledby="exam-tab-speaking"
              aria-label="Speaking section"
              hidden={activeSkill !== 'Speaking'}
              className="form-stack"
            >
              {speakingQuestions.map((question, idx) => (
                <SpeakingQuestionItem
                  key={question.id}
                  question={question}
                  index={idx}
                  answer={answers[question.id]}
                  disabled={isLocked}
                  isUploading={Boolean(uploadingQuestionIds[question.id])}
                  onUpload={handleSpeakingUpload}
                />
              ))}
            </div>
          ) : null}
        </>
      ) : null}

      {(status === 'Submitted' || status === 'TimedOut') && !result ? (
        <section className="card form-stack" aria-label="Exam finalized">
          <div className="question-header">
            <h2 style={{ margin: 0 }}>
              {status === 'TimedOut' ? 'Exam Timed Out & Finalized' : 'Exam Submitted & Finalized'}
            </h2>
            <span
              className={status === 'TimedOut' ? 'status-badge-warning' : 'status-badge-correct'}
            >
              {status}
            </span>
          </div>
          <p style={{ margin: 0 }}>
            {status === 'TimedOut'
              ? 'This exam reached its time limit and was finalized on the server. View your scores and per-question feedback in Attempt History.'
              : 'This exam has been submitted and finalized. View your scores and per-question feedback in Attempt History.'}
          </p>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            <Link to={`/history/${examId}`} className="btn btn-primary">
              View Attempt in History
            </Link>
            <Link to="/exams/new" className="btn btn-secondary">
              Configure Another Exam
            </Link>
          </div>
        </section>
      ) : null}

      {(status === 'Submitted' || status === 'TimedOut') && result ? (
        <section className="form-stack" aria-label="Exam results">
          <FeedbackCard
            score={result.totalScore}
            maxScore={result.maxScore}
            overallFeedback={result.overallFeedback}
            heading={
              result.status === 'TimedOut'
                ? 'Exam Results (Timed Out — Auto-Submitted)'
                : 'Exam Results'
            }
          />

          {Object.keys(result.skillBreakdown).length > 0 ? (
            <section className="card form-stack" aria-label="Skill breakdown">
              <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Skill Breakdown</h2>
              <div className="rubric-grid">
                {Object.entries(result.skillBreakdown).map(([skillName, skillScore]) => (
                  <div key={skillName} className="rubric-item">
                    <span className="field-hint">{skillName}</span>
                    <strong>{skillScore}</strong>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {exam.questions.length > 0 ? (
            <section className="form-stack" aria-label="Per-question feedback">
              <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Per-Question Feedback</h2>
              {exam.questions.map((q, idx) => {
                const fb = feedbackByQuestionId[q.id];
                return (
                  <article key={q.id} className="card form-stack">
                    <div className="question-header">
                      <span className="tag-chip">
                        Q{idx + 1} · {q.skill} · {q.questionType}
                      </span>
                      {fb ? (
                        <span
                          className={
                            fb.isCorrect ? 'status-badge-correct' : 'status-badge-incorrect'
                          }
                        >
                          {fb.isCorrect ? 'Correct' : 'Needs Review'}
                        </span>
                      ) : null}
                    </div>
                    <p className="question-prompt">{q.prompt}</p>
                    {fb ? (
                      <div className={fb.isCorrect ? 'alert-success' : 'alert-error'}>
                        {fb.userAnswer ? (
                          <p style={{ margin: '0 0 0.25rem' }}>
                            <strong>Your answer:</strong> {fb.userAnswer}
                          </p>
                        ) : null}
                        {fb.correctAnswer ? (
                          <p style={{ margin: '0 0 0.25rem' }}>
                            <strong>Correct answer:</strong> {fb.correctAnswer}
                          </p>
                        ) : null}
                        <p style={{ margin: 0 }}>{fb.feedback}</p>
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </section>
          ) : null}

          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            <Link to={`/history/${result.examId ?? examId}`} className="btn btn-primary">
              View in Attempt History
            </Link>
            <Link to="/exams/new" className="btn btn-secondary">
              Configure Another Exam
            </Link>
          </div>
        </section>
      ) : null}
    </section>
  );
}
