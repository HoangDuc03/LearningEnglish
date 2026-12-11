import { useCallback, useEffect, useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ApiError, toProblem } from '../../api/client';
import { practiceApi } from '../../api/practiceApi';
import {
  clearPersistedDialogueStorage,
  DIALOGUE_STORAGE_KEY,
  subscribeLogout,
  subscribeUnauthorized,
} from '../../api/tokenStorage';
import { AudioPlayer } from '../../components/AudioPlayer';
import { playCompletionSound } from '../../utils/notificationSound';
import {
  AudioRecorderControl,
  type SelectedAudioPayload,
} from '../../components/AudioRecorderControl';
import { CefrBadge } from '../../components/CefrBadge';
import { ProblemAlert } from '../../components/ProblemAlert';
import { CEFR_LEVELS, type CefrLevel, type ProblemDetails } from '../../types/common';
import type {
  DialogueFinalEvaluation,
  DialogueTurnHistoryItem,
  DialogueTurnResponse,
  PersistedDialogueState,
} from '../../types/practice';

export { DIALOGUE_STORAGE_KEY };

const DIALOGUE_SCORE_LABELS: readonly { key: string; label: string }[] = [
  { key: 'interactiveCommunication', label: 'Interactive Communication' },
  { key: 'grammarAndVocabulary', label: 'Grammar & Vocabulary' },
  { key: 'pronunciation', label: 'Pronunciation' },
  { key: 'coherence', label: 'Coherence' },
  { key: 'globalAchievement', label: 'Global Achievement' },
];

export function getDefaultDialogueMaxTurns(cefr: CefrLevel): number {
  if (cefr === 'A1' || cefr === 'A2') {
    return 4;
  }
  if (cefr === 'B1' || cefr === 'B2') {
    return 5;
  }
  return 6;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCefrLevel(value: unknown): value is CefrLevel {
  return typeof value === 'string' && CEFR_LEVELS.includes(value as CefrLevel);
}

function isValidTurnHistoryItem(value: unknown): value is DialogueTurnHistoryItem {
  if (!isRecord(value)) {
    return false;
  }
  if (
    typeof value['turnIndex'] !== 'number' ||
    !Number.isInteger(value['turnIndex']) ||
    value['turnIndex'] < 1
  ) {
    return false;
  }
  if (typeof value['examinerQuestion'] !== 'string' || typeof value['userTranscript'] !== 'string') {
    return false;
  }
  const audioUrl = value['examinerAudioUrl'];
  if (audioUrl !== undefined && audioUrl !== null && typeof audioUrl !== 'string') {
    return false;
  }
  return true;
}

export function parsePersistedDialogue(raw: string | null): PersistedDialogueState | null {
  if (!raw) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (!isRecord(parsed)) {
    return null;
  }

  const dialogueId = parsed['dialogueId'];
  const userId = parsed['userId'];
  const cefrLevel = parsed['cefrLevel'];
  const topicId = parsed['topicId'];
  const maxTurns = parsed['maxTurns'];
  const currentTurn = parsed['currentTurn'];
  const examinerQuestion = parsed['examinerQuestion'];
  const examinerAudioUrl = parsed['examinerAudioUrl'];
  const turns = parsed['turns'];

  if (typeof dialogueId !== 'string' || dialogueId.trim().length === 0) {
    return null;
  }
  if (userId !== undefined && userId !== null && typeof userId !== 'string') {
    return null;
  }
  if (!isCefrLevel(cefrLevel)) {
    return null;
  }
  if (topicId !== undefined && topicId !== null && typeof topicId !== 'string') {
    return null;
  }
  if (typeof maxTurns !== 'number' || !Number.isInteger(maxTurns) || maxTurns < 3 || maxTurns > 6) {
    return null;
  }
  if (
    typeof currentTurn !== 'number' ||
    !Number.isInteger(currentTurn) ||
    currentTurn < 1 ||
    currentTurn > maxTurns
  ) {
    return null;
  }
  if (typeof examinerQuestion !== 'string' || examinerQuestion.trim().length === 0) {
    return null;
  }
  if (
    examinerAudioUrl !== undefined &&
    examinerAudioUrl !== null &&
    typeof examinerAudioUrl !== 'string'
  ) {
    return null;
  }
  if (!Array.isArray(turns) || !turns.every(isValidTurnHistoryItem)) {
    return null;
  }

  return {
    dialogueId,
    ...(typeof userId === 'string' && userId.trim().length > 0 ? { userId } : {}),
    cefrLevel,
    ...(typeof topicId === 'string' ? { topicId } : {}),
    maxTurns,
    currentTurn,
    examinerQuestion,
    ...(typeof examinerAudioUrl === 'string' ? { examinerAudioUrl } : {}),
    turns,
  };
}

export function readPersistedDialogue(currentUserId?: string | null): PersistedDialogueState | null {
  try {
    const parsed = parsePersistedDialogue(window.localStorage.getItem(DIALOGUE_STORAGE_KEY));
    if (!parsed) {
      return null;
    }
    if (parsed.userId) {
      if (!currentUserId) {
        return null;
      }
      if (parsed.userId !== currentUserId) {
        clearPersistedDialogueStorage();
        return null;
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

function savePersistedDialogue(state: PersistedDialogueState): void {
  try {
    window.localStorage.setItem(DIALOGUE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors cleanly.
  }
}

export function clearPersistedDialogue(): void {
  clearPersistedDialogueStorage();
}

interface CompletedDialogueView {
  turns: DialogueTurnHistoryItem[];
  evaluation: DialogueFinalEvaluation;
}

interface TurnMutationResult {
  turnResponse: DialogueTurnResponse;
  fallbackEvaluation?: DialogueFinalEvaluation;
  fallbackError?: ProblemDetails;
}

interface SpeakingDialoguePanelProps {
  cefr: CefrLevel;
  topicIds: string[];
  userId?: string | null | undefined;
  onActiveStateChange?: (hasActiveDialogue: boolean) => void;
}

export function SpeakingDialoguePanel({
  cefr,
  topicIds,
  userId,
  onActiveStateChange,
}: SpeakingDialoguePanelProps) {
  const maxTurnsSelectId = useId();
  const [maxTurns, setMaxTurns] = useState<number>(() => getDefaultDialogueMaxTurns(cefr));
  const [hasCustomMaxTurns, setHasCustomMaxTurns] = useState(false);

  const [activeDialogue, setActiveDialogue] = useState<PersistedDialogueState | null>(() =>
    readPersistedDialogue(userId)
  );
  const [completed, setCompleted] = useState<CompletedDialogueView | null>(null);
  const [selectedAudio, setSelectedAudio] = useState<SelectedAudioPayload | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [problem, setProblem] = useState<ProblemDetails | null>(null);

  useEffect(() => {
    if (!hasCustomMaxTurns) {
      setMaxTurns(getDefaultDialogueMaxTurns(cefr));
    }
  }, [cefr, hasCustomMaxTurns]);

  useEffect(() => {
    onActiveStateChange?.(Boolean(activeDialogue));
  }, [activeDialogue, onActiveStateChange]);

  const clearActiveSession = useCallback(() => {
    clearPersistedDialogue();
    setActiveDialogue(null);
    setSelectedAudio(null);
    setResetSignal((prev) => prev + 1);
  }, []);

  useEffect(() => {
    return subscribeUnauthorized(() => {
      clearActiveSession();
    });
  }, [clearActiveSession]);

  useEffect(() => {
    return subscribeLogout(() => {
      clearActiveSession();
      setCompleted(null);
      setProblem(null);
    });
  }, [clearActiveSession]);

  useEffect(() => {
    if (!userId) {
      return;
    }
    if (activeDialogue) {
      if (activeDialogue.userId && activeDialogue.userId !== userId) {
        clearActiveSession();
        setCompleted(null);
        setProblem(null);
      }
      return;
    }
    const restored = readPersistedDialogue(userId);
    if (restored && !completed) {
      setActiveDialogue(restored);
    }
  }, [activeDialogue, clearActiveSession, completed, userId]);

  const startMutation = useMutation({
    mutationFn: () => {
      const primaryTopicId = topicIds[0];
      return practiceApi.startDialogue({
        cefrLevel: cefr,
        ...(primaryTopicId ? { topicId: primaryTopicId } : {}),
        maxTurns,
      });
    },
    onSuccess: (data) => {
      const primaryTopicId = topicIds[0];
      const nextState: PersistedDialogueState = {
        dialogueId: data.dialogueId,
        ...(userId ? { userId } : {}),
        cefrLevel: cefr,
        ...(primaryTopicId ? { topicId: primaryTopicId } : {}),
        maxTurns: data.maxTurns,
        currentTurn: data.currentTurn,
        examinerQuestion: data.examinerQuestion,
        ...(data.examinerAudioUrl ? { examinerAudioUrl: data.examinerAudioUrl } : {}),
        turns: [],
      };
      savePersistedDialogue(nextState);
      setActiveDialogue(nextState);
      setCompleted(null);
      setSelectedAudio(null);
      setResetSignal((prev) => prev + 1);
      setProblem(null);
      playCompletionSound();
    },
    onError: (err) => {
      setProblem(toProblem(err, 'Failed to start speaking dialogue'));
    },
  });

  const turnMutation = useMutation({
    mutationFn: async (payload: {
      dialogueId: string;
      audio: SelectedAudioPayload;
    }): Promise<TurnMutationResult> => {
      const turnResponse = await practiceApi.submitDialogueTurn(
        payload.dialogueId,
        payload.audio.blob,
        payload.audio.filename
      );
      if (turnResponse.isComplete && !turnResponse.finalEvaluation) {
        try {
          const finishResponse = await practiceApi.finishDialogue(payload.dialogueId);
          if (finishResponse.finalEvaluation) {
            return {
              turnResponse,
              fallbackEvaluation: finishResponse.finalEvaluation,
            };
          }
          return {
            turnResponse,
            fallbackError: {
              title: 'Dialogue completed',
              status: 500,
              detail: 'Final evaluation was not returned by the server.',
            },
          };
        } catch (finishErr) {
          return {
            turnResponse,
            fallbackError: toProblem(
              finishErr,
              'Dialogue completed, but the final evaluation could not be loaded.'
            ),
          };
        }
      }
      return { turnResponse };
    },
    onSuccess: (result) => {
      if (!activeDialogue) {
        return;
      }

      const data = result.turnResponse;
      const completedTurn: DialogueTurnHistoryItem = {
        turnIndex: data.turnIndex,
        examinerQuestion: activeDialogue.examinerQuestion,
        ...(activeDialogue.examinerAudioUrl
          ? { examinerAudioUrl: activeDialogue.examinerAudioUrl }
          : {}),
        userTranscript: data.userTranscript,
      };
      const updatedTurns = [...activeDialogue.turns, completedTurn];
      setSelectedAudio(null);
      setResetSignal((prev) => prev + 1);
      setProblem(null);

      if (data.isComplete) {
        clearActiveSession();
        const evaluation = data.finalEvaluation ?? result.fallbackEvaluation;
        if (evaluation) {
          setCompleted({
            turns: updatedTurns,
            evaluation,
          });
          setProblem(null);
        } else {
          setProblem(
            result.fallbackError ?? {
              title: 'Dialogue completed',
              status: 500,
              detail: 'Final evaluation is currently unavailable.',
            }
          );
        }
        return;
      }

      const nextTurnNumber = Math.min(activeDialogue.maxTurns, data.turnIndex + 1);
      const nextQuestionText =
        data.nextQuestion && data.nextQuestion.trim().length > 0
          ? data.nextQuestion
          : activeDialogue.examinerQuestion;

      const updatedState: PersistedDialogueState = {
        ...activeDialogue,
        currentTurn: nextTurnNumber,
        examinerQuestion: nextQuestionText,
        ...(data.nextAudioUrl ? { examinerAudioUrl: data.nextAudioUrl } : {}),
        turns: updatedTurns,
      };
      if (!data.nextAudioUrl) {
        delete updatedState.examinerAudioUrl;
      }
      savePersistedDialogue(updatedState);
      setActiveDialogue(updatedState);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 404) {
        clearActiveSession();
      }
      setProblem(toProblem(err, 'Failed to submit dialogue turn'));
    },
  });

  const finishMutation = useMutation({
    mutationFn: (dialogueId: string) => practiceApi.finishDialogue(dialogueId),
    onSuccess: (data) => {
      const priorTurns = activeDialogue?.turns ?? [];
      clearActiveSession();
      setCompleted({
        turns: priorTurns,
        evaluation: data.finalEvaluation,
      });
      setProblem(null);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 404) {
        clearActiveSession();
      }
      setProblem(toProblem(err, 'Failed to finish speaking dialogue'));
    },
  });

  const handleSubmitTurn = () => {
    if (!activeDialogue) {
      return;
    }
    if (!selectedAudio) {
      setProblem({
        title: 'Audio reply required',
        status: 400,
        detail: 'Please record or upload your spoken answer for the current turn.',
      });
      return;
    }
    setProblem(null);
    turnMutation.mutate({
      dialogueId: activeDialogue.dialogueId,
      audio: selectedAudio,
    });
  };

  const handleReset = () => {
    clearActiveSession();
    setCompleted(null);
    setProblem(null);
  };

  const isBusy = startMutation.isPending || turnMutation.isPending || finishMutation.isPending;

  return (
    <div className="form-stack">
      {!activeDialogue && !completed ? (
        <div className="card form-stack">
          <div>
            <h3 style={{ margin: 0 }}>Conversational Q&amp;A Dialogue</h3>
            <p className="field-hint" style={{ margin: '0.25rem 0 0' }}>
              Practice interactive examiner Q&amp;A ({getDefaultDialogueMaxTurns(cefr)} default turns for{' '}
              {cefr}, adjustable 3–6 turns).
            </p>
          </div>

          <div className="setup-filter-row">
            <div className="form-field" style={{ width: '180px' }}>
              <label htmlFor={maxTurnsSelectId}>Max Turns (3–6)</label>
              <select
                id={maxTurnsSelectId}
                value={maxTurns}
                onChange={(e) => {
                  const val = Number.parseInt(e.target.value, 10);
                  if (val >= 3 && val <= 6) {
                    setMaxTurns(val);
                    setHasCustomMaxTurns(true);
                  }
                }}
              >
                <option value={3}>3 turns</option>
                <option value={4}>4 turns (A1–A2 default)</option>
                <option value={5}>5 turns (B1–B2 default)</option>
                <option value={6}>6 turns (C1 default)</option>
              </select>
            </div>

            <button
              type="button"
              className="btn btn-primary"
              disabled={isBusy}
              onClick={() => startMutation.mutate()}
            >
              {startMutation.isPending ? 'Starting...' : 'Start Dialogue'}
            </button>
          </div>
        </div>
      ) : null}

      <ProblemAlert problem={problem} />

      {activeDialogue ? (
        <div className="form-stack">
          <div className="card form-stack">
            <div className="feedback-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                <strong>
                  Turn {activeDialogue.currentTurn} / {activeDialogue.maxTurns}
                </strong>
                <CefrBadge level={activeDialogue.cefrLevel} />
              </div>

              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={activeDialogue.turns.length < 1 || isBusy}
                  onClick={() => finishMutation.mutate(activeDialogue.dialogueId)}
                >
                  {finishMutation.isPending ? 'Finishing...' : 'Finish Dialogue'}
                </button>

                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={isBusy}
                  onClick={handleReset}
                >
                  Reset Dialogue
                </button>
              </div>
            </div>

            {activeDialogue.turns.length > 0 ? (
              <div className="dialogue-history" aria-label="Completed dialogue turns">
                {activeDialogue.turns.map((turn) => (
                  <div key={turn.turnIndex} className="dialogue-turn-entry">
                    <div className="field-hint" style={{ fontWeight: 600 }}>
                      Completed reply #{turn.turnIndex}
                    </div>
                    <p style={{ margin: '0.2rem 0' }}>
                      <strong>Examiner:</strong> {turn.examinerQuestion}
                    </p>
                    <p style={{ margin: 0 }}>
                      <strong>You:</strong> {turn.userTranscript}
                    </p>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="examiner-prompt-card">
              <div className="field-hint" style={{ fontWeight: 600 }}>
                Examiner Question
              </div>
              <p style={{ margin: '0.35rem 0 0', fontSize: '1.05rem', fontWeight: 500 }}>
                {activeDialogue.examinerQuestion}
              </p>
            </div>

            {activeDialogue.examinerAudioUrl ? (
              <AudioPlayer
                audioUrl={activeDialogue.examinerAudioUrl}
                maxPlays={null}
                label="Examiner Question Audio"
              />
            ) : null}

            <AudioRecorderControl
              onAudioChange={setSelectedAudio}
              disabled={isBusy}
              resetSignal={resetSignal}
              label={`Record or Upload Reply for Turn ${activeDialogue.currentTurn}`}
            />

            <div>
              <button
                type="button"
                className="btn btn-primary"
                disabled={isBusy}
                onClick={handleSubmitTurn}
              >
                {turnMutation.isPending ? 'Sending Reply...' : 'Submit Turn'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {completed ? (
        <section className="card form-stack" aria-label="Dialogue final evaluation">
          <div className="feedback-header">
            <h3 style={{ margin: 0 }}>Dialogue Complete — Comprehensive Evaluation</h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span className="field-hint">Estimated CEFR:</span>
              <CefrBadge level={completed.evaluation.estimatedCefr} />
            </div>
          </div>

          {completed.turns.length > 0 ? (
            <div className="dialogue-history" aria-label="Dialogue transcript summary">
              {completed.turns.map((turn) => (
                <div key={turn.turnIndex} className="dialogue-turn-entry">
                  <div className="field-hint" style={{ fontWeight: 600 }}>
                    Exchange #{turn.turnIndex}
                  </div>
                  <p style={{ margin: '0.2rem 0' }}>
                    <strong>Examiner:</strong> {turn.examinerQuestion}
                  </p>
                  <p style={{ margin: 0 }}>
                    <strong>You:</strong> {turn.userTranscript}
                  </p>
                </div>
              ))}
            </div>
          ) : null}

          <div>
            <h4 style={{ margin: '0 0 0.5rem' }}>Rubric Scores (0–5)</h4>
            <div className="rubric-grid">
              {DIALOGUE_SCORE_LABELS.map((item) => {
                const val = completed.evaluation.scores[item.key];
                if (typeof val !== 'number') {
                  return null;
                }
                return (
                  <div key={item.key} className="rubric-item">
                    <span className="field-hint">{item.label}</span>
                    <strong>{val.toFixed(1)} / 5</strong>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <h4 style={{ margin: '0 0 0.35rem' }}>Overall Feedback</h4>
            <p style={{ margin: 0 }}>{completed.evaluation.overallFeedback}</p>
          </div>

          {completed.evaluation.perTurnTips.length > 0 ? (
            <div>
              <h4 style={{ margin: '0 0 0.35rem' }}>Per-Turn Tips</h4>
              <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                {completed.evaluation.perTurnTips.map((tipItem, idx) => (
                  <li key={`${tipItem.turnIndex}-${idx}`}>
                    <strong>Turn {tipItem.turnIndex}:</strong> {tipItem.tip}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {completed.evaluation.improvementChecklist.length > 0 ? (
            <div>
              <h4 style={{ margin: '0 0 0.35rem' }}>Improvement Checklist</h4>
              <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                {completed.evaluation.improvementChecklist.map((item, idx) => (
                  <li key={`${idx}-${item.slice(0, 16)}`}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <div>
            <button type="button" className="btn btn-primary" onClick={handleReset}>
              Start New Dialogue
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
