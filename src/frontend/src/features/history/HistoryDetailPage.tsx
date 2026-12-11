import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { toProblem } from '../../api/client';
import { historyApi } from '../../api/historyApi';
import { queryKeys } from '../../api/queryKeys';
import { CefrBadge } from '../../components/CefrBadge';
import { FeedbackCard } from '../../components/FeedbackCard';
import { ProblemAlert } from '../../components/ProblemAlert';
import { useAuth } from '../auth';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val;
    }
  }
  return null;
}

function readBoolean(record: Record<string, unknown>, key: string): boolean | null {
  const val = record[key];
  return typeof val === 'boolean' ? val : null;
}

function readNumber(record: Record<string, unknown>, key: string): number | null {
  const val = record[key];
  return typeof val === 'number' ? val : null;
}

function statusBadgeClass(status: string): string {
  const normalized = status.toLowerCase();
  if (normalized === 'timedout') {
    return 'status-badge-warning';
  }
  if (normalized === 'submitted' || normalized === 'completed') {
    return 'status-badge-correct';
  }
  return 'status-badge-neutral';
}

export function HistoryDetailPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const { user, isLoading: authLoading } = useAuth();

  const detailQuery = useQuery({
    queryKey: queryKeys.history.detail(attemptId ?? '', user?.id ?? 'anon'),
    queryFn: () => historyApi.getHistoryDetail(attemptId ?? ''),
    enabled: Boolean(attemptId) && Boolean(user?.id),
  });

  if (!attemptId) {
    return (
      <div role="alert" className="alert-error">
        Missing attempt identifier.
      </div>
    );
  }

  if (
    authLoading ||
    detailQuery.isLoading ||
    (Boolean(user?.id) && detailQuery.isPending && !detailQuery.error)
  ) {
    return (
      <section className="card">
        <p className="field-hint">Loading attempt details...</p>
      </section>
    );
  }

  if (!user?.id) {
    return (
      <section className="card form-stack">
        <p className="field-hint" style={{ margin: 0 }}>
          Please log in to view attempt details.
        </p>
        <div>
          <Link to="/history" className="btn btn-secondary">
            Back to History
          </Link>
        </div>
      </section>
    );
  }

  if (detailQuery.error || !detailQuery.data) {
    return (
      <section className="form-stack">
        <ProblemAlert
          problem={toProblem(detailQuery.error ?? new Error('Attempt not found'), 'Attempt not found')}
        />
        <div>
          <Link to="/history" className="btn btn-secondary">
            Back to History
          </Link>
        </div>
      </section>
    );
  }

  const detail = detailQuery.data;
  const breakdownEntries = detail.breakdown ? Object.entries(detail.breakdown) : [];
  const items = detail.items ?? [];

  return (
    <section className="form-stack" aria-labelledby="attempt-detail-heading">
      <div>
        <Link to="/history" className="btn btn-secondary">
          Back to History
        </Link>
      </div>

      <header className="card workspace-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
            <h1 id="attempt-detail-heading" style={{ margin: 0 }}>
              {detail.title}
            </h1>
            <CefrBadge level={detail.cefrLevel} />
            <span className={statusBadgeClass(detail.status)}>{detail.status}</span>
          </div>
          <p className="field-hint" style={{ margin: '0.35rem 0 0' }}>
            Type: {detail.kind}
            {detail.createdAtUtc
              ? ` · Completed ${new Date(detail.createdAtUtc).toLocaleString()}`
              : ''}
          </p>
        </div>
      </header>

      {typeof detail.score === 'number' && typeof detail.maxScore === 'number' ? (
        <FeedbackCard
          score={detail.score}
          maxScore={detail.maxScore}
          overallFeedback={detail.overallFeedback ?? 'Attempt completed.'}
          heading="Score & Overall Feedback"
        />
      ) : detail.overallFeedback ? (
        <section className="card form-stack">
          <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Overall Feedback</h2>
          <p style={{ margin: 0 }}>{detail.overallFeedback}</p>
        </section>
      ) : null}

      {breakdownEntries.length > 0 ? (
        <section className="card form-stack" aria-label="Skill and rubric breakdown">
          <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Breakdown</h2>
          <div className="rubric-grid">
            {breakdownEntries.map(([label, value]) => (
              <div key={label} className="rubric-item">
                <span className="field-hint">{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {items.length > 0 ? (
        <section className="form-stack" aria-label="Itemized breakdown">
          <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Attempt Items &amp; Feedback</h2>
          {items.map((rawItem, idx) => {
            if (!isRecord(rawItem)) {
              return null;
            }
            const item = rawItem;
            const skill = readString(item, 'skill');
            const questionType = readString(item, 'questionType');
            const turnIndex = readNumber(item, 'turnIndex');
            const prompt = readString(
              item,
              'prompt',
              'promptText',
              'examinerQuestion',
              'aiQuestionText'
            );
            const userAnswer = readString(
              item,
              'userAnswer',
              'answerText',
              'userTranscript',
              'essayText'
            );
            const correctAnswer = readString(item, 'correctAnswer');
            const feedback = readString(item, 'feedback', 'tip');
            const transcript = readString(item, 'transcript');
            const isCorrect = readBoolean(item, 'isCorrect');

            return (
              <article key={idx} className="card form-stack">
                <div className="question-header">
                  <span className="tag-chip">
                    {turnIndex !== null ? `Turn ${turnIndex}` : `Item ${idx + 1}`}
                    {skill ? ` · ${skill}` : ''}
                    {questionType ? ` · ${questionType}` : ''}
                  </span>
                  {isCorrect !== null ? (
                    <span
                      className={isCorrect ? 'status-badge-correct' : 'status-badge-incorrect'}
                    >
                      {isCorrect ? 'Correct' : 'Incorrect'}
                    </span>
                  ) : null}
                </div>

                {prompt ? <p className="question-prompt">{prompt}</p> : null}

                {userAnswer ? (
                  <p style={{ margin: 0 }}>
                    <strong>Your response:</strong> {userAnswer}
                  </p>
                ) : null}

                {correctAnswer ? (
                  <p style={{ margin: 0 }}>
                    <strong>Correct answer:</strong> {correctAnswer}
                  </p>
                ) : null}

                {transcript ? (
                  <p style={{ margin: 0 }}>
                    <strong>Transcript:</strong> {transcript}
                  </p>
                ) : null}

                {feedback ? (
                  <div className={isCorrect === false ? 'alert-error' : 'alert-success'}>
                    {feedback}
                  </div>
                ) : null}
              </article>
            );
          })}
        </section>
      ) : null}
    </section>
  );
}
