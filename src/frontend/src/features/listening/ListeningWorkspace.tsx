import { useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toProblem } from '../../api/client';
import { practiceApi } from '../../api/practiceApi';
import { AudioPlayer } from '../../components/AudioPlayer';
import { FeedbackCard } from '../../components/FeedbackCard';
import { ProblemAlert } from '../../components/ProblemAlert';
import { QuestionCard } from '../../components/QuestionCard';
import { playCompletionSound } from '../../utils/notificationSound';
import type { CefrLevel, ProblemDetails } from '../../types/common';
import type {
  ListeningGenerateResponse,
  ListeningSubmitResponse,
  QuestionFeedbackDto,
} from '../../types/practice';

interface ListeningWorkspaceProps {
  cefr: CefrLevel;
  topicIds: string[];
}

export function ListeningWorkspace({ cefr, topicIds }: ListeningWorkspaceProps) {
  const questionCountId = useId();
  const ttsToggleId = useId();

  const [questionCount, setQuestionCount] = useState(5);
  const [generateAudio, setGenerateAudio] = useState(true);
  const [session, setSession] = useState<ListeningGenerateResponse | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [result, setResult] = useState<ListeningSubmitResponse | null>(null);
  const [problem, setProblem] = useState<ProblemDetails | null>(null);

  const generateMutation = useMutation({
    mutationFn: () =>
      practiceApi.generateListening({
        cefrLevel: cefr,
        topicIds,
        questionCount,
        generateAudio,
      }),
    onSuccess: (data) => {
      setSession(data);
      setAnswers({});
      setResult(null);
      setProblem(null);
      playCompletionSound();
    },
    onError: (err) => {
      setProblem(toProblem(err, 'Failed to generate listening exercise'));
    },
  });

  const submitMutation = useMutation({
    mutationFn: () => {
      if (!session) {
        throw new Error('No active listening session.');
      }
      return practiceApi.submitListening(session.sessionId, {
        answers: session.questions.map((q) => ({
          questionId: q.id,
          answerText: answers[q.id] ?? '',
        })),
      });
    },
    onSuccess: (data) => {
      setResult(data);
      setProblem(null);
    },
    onError: (err) => {
      setProblem(toProblem(err, 'Failed to submit listening answers'));
    },
  });

  const feedbackByQuestionId = new Map<string, QuestionFeedbackDto>();
  if (result) {
    for (const item of result.perQuestionFeedback) {
      feedbackByQuestionId.set(item.questionId, item);
    }
  }

  const handleQuestionCountChange = (raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isNaN(parsed)) {
      return;
    }
    setQuestionCount(Math.min(25, Math.max(1, parsed)));
  };

  return (
    <section className="form-stack" aria-labelledby="listening-heading">
      <div className="card form-stack">
        <div className="workspace-header">
          <div>
            <h2 id="listening-heading" style={{ margin: 0 }}>
              Listening Practice
            </h2>
            <p className="field-hint" style={{ margin: '0.25rem 0 0' }}>
              Generate CEFR {cefr} listening tasks with optional AI TTS audio and post-submission script review.
            </p>
          </div>
        </div>

        <div className="setup-filter-row">
          <div className="form-field" style={{ width: '160px' }}>
            <label htmlFor={questionCountId}>Questions (1–25)</label>
            <input
              id={questionCountId}
              type="number"
              min={1}
              max={25}
              value={questionCount}
              onChange={(e) => handleQuestionCountChange(e.target.value)}
            />
          </div>

          <label htmlFor={ttsToggleId} className="checkbox-inline">
            <input
              id={ttsToggleId}
              type="checkbox"
              checked={generateAudio}
              onChange={(e) => setGenerateAudio(e.target.checked)}
            />
            <span>Synthesize AI Audio (TTS)</span>
          </label>

          <button
            type="button"
            className="btn btn-primary"
            disabled={generateMutation.isPending}
            onClick={() => generateMutation.mutate()}
          >
            {generateMutation.isPending ? 'Generating...' : 'Generate Listening'}
          </button>
        </div>
      </div>

      <ProblemAlert problem={problem} />

      {session ? (
        <div className="form-stack">
          <div className="card form-stack">
            <h3 style={{ margin: 0 }}>{session.title}</h3>

            {session.audioUrl ? (
              <AudioPlayer
                audioUrl={session.audioUrl}
                maxPlays={session.maxPlays ?? null}
                label="Listening Audio"
              />
            ) : (
              <p className="field-hint" style={{ margin: 0 }}>
                Audio synthesis was disabled for this session.
              </p>
            )}
          </div>

          <div className="form-stack">
            {session.questions.map((question, idx) => (
              <QuestionCard
                key={question.id}
                question={question}
                index={idx}
                value={answers[question.id] ?? ''}
                disabled={Boolean(result) || submitMutation.isPending}
                feedback={feedbackByQuestionId.get(question.id)}
                onChange={(questionId, answerText) =>
                  setAnswers((prev) => ({ ...prev, [questionId]: answerText }))
                }
              />
            ))}
          </div>

          {!result ? (
            <div>
              <button
                type="button"
                className="btn btn-primary"
                disabled={submitMutation.isPending}
                onClick={() => submitMutation.mutate()}
              >
                {submitMutation.isPending ? 'Submitting...' : 'Submit Answers'}
              </button>
            </div>
          ) : null}

          {result ? (
            <div className="form-stack">
              <FeedbackCard
                score={result.score}
                maxScore={result.maxScore}
                overallFeedback={result.overallFeedback}
              />

              <section className="card form-stack" aria-label="Listening transcript">
                <h3 style={{ margin: 0 }}>Transcript</h3>
                <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{result.transcript}</p>
              </section>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
