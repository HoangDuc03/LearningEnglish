import { useId } from 'react';
import type { QuestionFeedbackDto, QuestionItemDto } from '../types/practice';

interface QuestionCardProps {
  question: QuestionItemDto;
  index: number;
  value: string;
  onChange: (questionId: string, answerText: string) => void;
  feedback?: QuestionFeedbackDto | undefined;
  disabled?: boolean;
}

export function QuestionCard({
  question,
  index,
  value,
  onChange,
  feedback,
  disabled = false,
}: QuestionCardProps) {
  const inputId = useId();
  const options = question.options ?? [];
  const hasOptions = options.length > 0;

  return (
    <article className="card question-card">
      <div className="question-header">
        <span className="tag-chip">
          Q{index + 1} · {question.questionType}
        </span>
        {feedback ? (
          <span className={feedback.isCorrect ? 'status-badge-correct' : 'status-badge-incorrect'}>
            {feedback.isCorrect ? 'Correct' : 'Incorrect'}
          </span>
        ) : null}
      </div>

      <p className="question-prompt">{question.prompt}</p>

      {question.passage ? (
        <blockquote className="question-snippet">{question.passage}</blockquote>
      ) : null}

      {hasOptions ? (
        <fieldset
          className="question-options"
          role="radiogroup"
          aria-label={`Question ${index + 1}: ${question.prompt}`}
          disabled={disabled}
        >
          {options.map((option, optIndex) => {
            const optionId = `${inputId}-opt-${optIndex}`;
            return (
              <label key={optionId} htmlFor={optionId} className="option-label">
                <input
                  id={optionId}
                  type="radio"
                  name={`question-${question.id}`}
                  value={option}
                  checked={value === option}
                  onChange={() => onChange(question.id, option)}
                />
                <span>{option}</span>
              </label>
            );
          })}
        </fieldset>
      ) : (
        <div className="form-field">
          <label htmlFor={inputId}>Answer for Question {index + 1}</label>
          <input
            id={inputId}
            type="text"
            value={value}
            disabled={disabled}
            placeholder="Type your answer..."
            onChange={(e) => onChange(question.id, e.target.value)}
          />
        </div>
      )}

      {feedback ? (
        <div
          className={feedback.isCorrect ? 'alert-success' : 'alert-error'}
          style={{ marginTop: '0.5rem' }}
        >
          <p style={{ margin: 0, fontWeight: 600 }}>{feedback.feedback}</p>
          {feedback.correctAnswer ? (
            <p style={{ margin: '0.25rem 0 0', fontSize: '0.9rem' }}>
              Correct answer: <strong>{feedback.correctAnswer}</strong>
            </p>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
