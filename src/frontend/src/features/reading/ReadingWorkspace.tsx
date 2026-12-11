import { useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toProblem } from '../../api/client';
import { practiceApi } from '../../api/practiceApi';
import { FeedbackCard } from '../../components/FeedbackCard';
import { ProblemAlert } from '../../components/ProblemAlert';
import { QuestionCard } from '../../components/QuestionCard';
import { playCompletionSound } from '../../utils/notificationSound';
import type { CefrLevel, ProblemDetails } from '../../types/common';
import {
  READING_SUB_MODES,
  type QuestionFeedbackDto,
  type ReadingGenerateResponse,
  type ReadingSubMode,
  type ReadingSubmitResponse,
} from '../../types/practice';

interface ReadingWorkspaceProps {
  cefr: CefrLevel;
  topicIds: string[];
}

export function ReadingWorkspace({ cefr, topicIds }: ReadingWorkspaceProps) {
  const questionCountId = useId();

  const [subMode, setSubMode] = useState<ReadingSubMode>('Comprehension');
  const [questionCount, setQuestionCount] = useState(5);
  const [session, setSession] = useState<ReadingGenerateResponse | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [result, setResult] = useState<ReadingSubmitResponse | null>(null);
  const [problem, setProblem] = useState<ProblemDetails | null>(null);

  const generateMutation = useMutation({
    mutationFn: () =>
      practiceApi.generateReading({
        cefrLevel: cefr,
        topicIds,
        subMode,
        questionCount,
      }),
    onSuccess: (data) => {
      setSession(data);
      setAnswers({});
      setResult(null);
      setProblem(null);
      playCompletionSound();
    },
    onError: (err) => {
      setProblem(toProblem(err, 'Failed to generate reading test'));
    },
  });

  const submitMutation = useMutation({
    mutationFn: () => {
      if (!session) {
        throw new Error('No active reading session.');
      }
      return practiceApi.submitReading(session.sessionId, {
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
      setProblem(toProblem(err, 'Failed to submit reading answers'));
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
    setQuestionCount(Math.min(30, Math.max(1, parsed)));
  };

  return (
    <section className="form-stack" aria-labelledby="reading-heading">
      <div className="card form-stack">
        <div>
          <h2 id="reading-heading" style={{ margin: 0 }}>
            Reading, Vocabulary &amp; Sentence Structure
          </h2>
          <p className="field-hint" style={{ margin: '0.25rem 0 0' }}>
            Generate CEFR {cefr} reading comprehension, vocabulary cloze, or sentence structure drills with per-question and overall feedback.
          </p>
        </div>

        <div role="tablist" aria-label="Reading sub-mode" className="tablist">
          {READING_SUB_MODES.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              className="tab-btn"
              aria-selected={subMode === item.value}
              onClick={() => setSubMode(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="setup-filter-row">
          <div className="form-field" style={{ width: '160px' }}>
            <label htmlFor={questionCountId}>Questions (1–30)</label>
            <input
              id={questionCountId}
              type="number"
              min={1}
              max={30}
              value={questionCount}
              onChange={(e) => handleQuestionCountChange(e.target.value)}
            />
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={generateMutation.isPending}
            onClick={() => generateMutation.mutate()}
          >
            {generateMutation.isPending ? 'Generating...' : 'Generate Reading'}
          </button>
        </div>
      </div>

      <ProblemAlert problem={problem} />

      {session ? (
        <div className="form-stack">
          <article className="card form-stack" aria-label="Reading passage">
            <div className="feedback-header">
              <h3 style={{ margin: 0 }}>{session.title || 'Reading Passage'}</h3>
              {session.subMode ? <span className="tag-chip">{session.subMode}</span> : null}
            </div>
            <p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: 1.65 }}>
              {session.passage}
            </p>
          </article>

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
            <FeedbackCard
              score={result.score}
              maxScore={result.maxScore}
              overallFeedback={result.overallFeedback}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
