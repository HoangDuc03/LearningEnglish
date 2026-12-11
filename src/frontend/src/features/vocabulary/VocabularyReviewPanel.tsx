import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toProblem } from '../../api/client';
import { queryKeys } from '../../api/queryKeys';
import { vocabularyApi } from '../../api/vocabularyApi';
import { CefrBadge } from '../../components/CefrBadge';
import { ProblemAlert } from '../../components/ProblemAlert';
import type { ProblemDetails } from '../../types/common';
import type {
  GenerateVocabularyReviewResponse,
  SubmitVocabularyReviewResponse,
  VocabularyAnswerMode,
  VocabularyDeckSummaryDto,
  VocabularyExerciseType,
} from '../../types/vocabulary';
import { playCompletionSound } from '../../utils/notificationSound';

interface VocabularyReviewPanelProps {
  decks: VocabularyDeckSummaryDto[];
  userId: string;
}

export function VocabularyReviewPanel({ decks, userId }: VocabularyReviewPanelProps) {
  const queryClient = useQueryClient();
  const nonEmptyDecks = decks.filter((d) => d.totalCards > 0);
  const [selectedDeckIds, setSelectedDeckIds] = useState<string[]>(() =>
    nonEmptyDecks.length > 0 ? [nonEmptyDecks[0]!.id] : []
  );
  const [answerMode, setAnswerMode] = useState<VocabularyAnswerMode>('Both');
  const [exerciseType, setExerciseType] = useState<VocabularyExerciseType>('Both');
  const [questionCount, setQuestionCount] = useState<number>(8);
  const [review, setReview] = useState<GenerateVocabularyReviewResponse | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [result, setResult] = useState<SubmitVocabularyReviewResponse | null>(null);
  const [problem, setProblem] = useState<ProblemDetails | null>(null);

  const toggleDeck = (deckId: string) => {
    setSelectedDeckIds((prev) =>
      prev.includes(deckId) ? prev.filter((id) => id !== deckId) : [...prev, deckId]
    );
  };

  const generateMutation = useMutation({
    mutationFn: () =>
      vocabularyApi.generateReview({
        deckIds: selectedDeckIds,
        answerMode,
        exerciseType,
        questionCount,
      }),
    onSuccess: (data) => {
      setReview(data);
      setAnswers({});
      setResult(null);
      setProblem(null);
      playCompletionSound();
    },
    onError: (err) => setProblem(toProblem(err, 'Failed to generate vocabulary review')),
  });

  const submitMutation = useMutation({
    mutationFn: () => {
      if (!review) {
        throw new Error('No active review session.');
      }
      return vocabularyApi.submitReview({
        answers: review.questions.map((q) => ({
          questionId: q.questionId,
          cardId: q.cardId,
          correctAnswer: q.correctAnswer,
          userAnswer: answers[q.questionId] ?? '',
          explanation: q.explanation,
        })),
      });
    },
    onSuccess: (data) => {
      setResult(data);
      setProblem(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.vocabulary.decks(userId) });
    },
    onError: (err) => setProblem(toProblem(err, 'Failed to submit vocabulary review')),
  });

  const handleGenerate = (e: FormEvent) => {
    e.preventDefault();
    if (selectedDeckIds.length === 0) {
      setProblem({
        title: 'Chưa chọn chủ đề',
        status: 400,
        detail: 'Hãy chọn ít nhất 1 chủ đề từ vựng trong kho để tạo bài ôn tập.',
      });
      return;
    }
    setProblem(null);
    generateMutation.mutate();
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    submitMutation.mutate();
  };

  const feedbackByQuestion = new Map(
    (result?.results ?? []).map((r) => [r.questionId, r])
  );

  return (
    <div className="form-stack">
      <form className="card form-stack" onSubmit={handleGenerate}>
        <h2 style={{ margin: 0 }}>Cấu hình bài Ôn tập Vocabulary (AI)</h2>

        {nonEmptyDecks.length === 0 ? (
          <p className="field-hint">
            Kho từ vựng của bạn chưa có chủ đề nào có từ. Hãy thêm chủ đề từ StartUp 1→8 hoặc tạo chủ đề riêng ở tab Kho từ vựng.
          </p>
        ) : (
          <div className="form-field">
            <label>Chọn các chủ đề muốn ôn tập</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
              {nonEmptyDecks.map((d) => {
                const checked = selectedDeckIds.includes(d.id);
                return (
                  <label
                    key={d.id}
                    className="tag-chip"
                    style={{
                      cursor: 'pointer',
                      border: checked ? '2px solid var(--primary, #2563eb)' : '1px solid var(--border)',
                      padding: '0.35rem 0.65rem',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleDeck(d.id)}
                      style={{ marginRight: '0.4rem' }}
                    />
                    {d.title} ({d.totalCards} từ · {d.cefrLevel})
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem' }}>
          <div className="form-field">
            <label htmlFor="vocab-review-answer-mode">Chế độ trả lời</label>
            <select
              id="vocab-review-answer-mode"
              value={answerMode}
              onChange={(e) => setAnswerMode(e.target.value as VocabularyAnswerMode)}
            >
              <option value="Mcq">Chọn đáp án (MCQ)</option>
              <option value="Typing">Viết từ (Typing)</option>
              <option value="Both">Cả hai (Chọn + Viết)</option>
            </select>
          </div>

          <div className="form-field">
            <label htmlFor="vocab-review-exercise-type">Dạng bài tập</label>
            <select
              id="vocab-review-exercise-type"
              value={exerciseType}
              onChange={(e) => setExerciseType(e.target.value as VocabularyExerciseType)}
            >
              <option value="EnglishMeaning">Dịch nghĩa Anh–Anh (trộn theo CEFR)</option>
              <option value="ContextFill">Điền từ vào ngữ cảnh (Context)</option>
              <option value="Both">Cả hai dạng</option>
            </select>
          </div>

          <div className="form-field">
            <label htmlFor="vocab-review-count">Số câu hỏi</label>
            <input
              id="vocab-review-count"
              type="number"
              min={1}
              max={30}
              value={questionCount}
              onChange={(e) => setQuestionCount(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
            />
          </div>
        </div>

        <div>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={generateMutation.isPending || nonEmptyDecks.length === 0}
          >
            {generateMutation.isPending ? 'AI đang tạo bài ôn tập...' : 'Tạo bài ôn tập bằng AI'}
          </button>
        </div>
      </form>

      <ProblemAlert problem={problem} />

      {review ? (
        <form className="form-stack" onSubmit={handleSubmit}>
          <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <strong>Bài ôn tập ({review.questions.length} câu)</strong>
              <CefrBadge level={review.cefrLevel} />
            </div>
            {result ? (
              <div className="alert-success" role="status" style={{ padding: '0.35rem 0.75rem', margin: 0 }}>
                Kết quả: <strong>{result.correctCount}/{result.totalQuestions}</strong> ({result.scorePercent}%)
              </div>
            ) : null}
          </div>

          {review.questions.map((q, index) => {
            const fb = feedbackByQuestion.get(q.questionId);
            const currentVal = answers[q.questionId] ?? '';
            return (
              <article key={q.questionId} className="card form-stack">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <strong>
                    Câu {index + 1}.{' '}
                    {q.exerciseType === 'ContextFill' ? 'Điền vào ngữ cảnh' : 'Dịch nghĩa Anh–Anh'}
                  </strong>
                  <span className="tag-chip">
                    {q.answerMode === 'Mcq' ? 'Chọn' : 'Viết'} · {q.deckTitle}
                  </span>
                </div>

                <p style={{ margin: 0 }}>{q.prompt}</p>

                {q.contextSentence ? (
                  <p
                    style={{
                      margin: 0,
                      padding: '0.65rem 0.85rem',
                      background: 'var(--surface-muted, #f8fafc)',
                      borderRadius: 'var(--radius)',
                      fontWeight: 500,
                    }}
                  >
                    {q.contextSentence}
                  </p>
                ) : null}

                {q.answerMode === 'Mcq' && q.options.length > 0 ? (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.5rem' }}>
                    {q.options.map((opt) => {
                      const selected = currentVal === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          disabled={Boolean(result)}
                          className={selected ? 'btn btn-primary' : 'btn btn-secondary'}
                          aria-pressed={selected}
                          onClick={() =>
                            setAnswers((prev) => ({ ...prev, [q.questionId]: opt }))
                          }
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="form-field">
                    <label htmlFor={`vocab-q-${q.questionId}`}>Nhập từ tiếng Anh</label>
                    <input
                      id={`vocab-q-${q.questionId}`}
                      type="text"
                      autoComplete="off"
                      disabled={Boolean(result)}
                      placeholder="Type the English word..."
                      value={currentVal}
                      onChange={(e) =>
                        setAnswers((prev) => ({ ...prev, [q.questionId]: e.target.value }))
                      }
                    />
                  </div>
                )}

                {fb ? (
                  <div className={fb.isCorrect ? 'alert-success' : 'alert-error'}>
                    <strong>{fb.isCorrect ? 'Chính xác!' : `Chưa đúng — Đáp án: ${fb.correctAnswer}`}</strong>
                    <div style={{ marginTop: '0.25rem' }}>{fb.explanation}</div>
                  </div>
                ) : null}
              </article>
            );
          })}

          {!result ? (
            <div>
              <button type="submit" className="btn btn-primary" disabled={submitMutation.isPending}>
                {submitMutation.isPending ? 'Đang chấm bài...' : 'Nộp bài & Chấm điểm'}
              </button>
            </div>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
