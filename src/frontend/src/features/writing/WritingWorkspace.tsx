import { useEffect, useId, useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toProblem } from '../../api/client';
import { practiceApi } from '../../api/practiceApi';
import { ProblemAlert } from '../../components/ProblemAlert';
import { countWords } from '../../utils/wordCount';
import { playCompletionSound } from '../../utils/notificationSound';
import type { CefrLevel, ProblemDetails } from '../../types/common';
import {
  WRITING_TASK_TYPES,
  type WritingPromptResponse,
  type WritingSubmitResponse,
  type WritingTaskType,
} from '../../types/practice';

const WRITING_SUBSCALES: readonly { key: string; label: string }[] = [
  { key: 'content', label: 'Content' },
  { key: 'communicativeAchievement', label: 'Communicative Achievement' },
  { key: 'organisation', label: 'Organisation' },
  { key: 'language', label: 'Language' },
];

function getDefaultTaskTypeForCefr(cefr: CefrLevel): WritingTaskType {
  if (cefr === 'A1' || cefr === 'A2') {
    return 'GuidedEmail';
  }
  if (cefr === 'B1') {
    return 'Email';
  }
  return 'Essay';
}

export { countWords };

interface WritingWorkspaceProps {
  cefr: CefrLevel;
  topicIds: string[];
}

export function WritingWorkspace({ cefr, topicIds }: WritingWorkspaceProps) {
  const taskTypeSelectId = useId();
  const essayInputId = useId();

  const [taskType, setTaskType] = useState<WritingTaskType>(() =>
    getDefaultTaskTypeForCefr(cefr)
  );
  const [hasCustomTaskType, setHasCustomTaskType] = useState(false);
  const [prompt, setPrompt] = useState<WritingPromptResponse | null>(null);
  const [essayText, setEssayText] = useState('');
  const [result, setResult] = useState<WritingSubmitResponse | null>(null);
  const [problem, setProblem] = useState<ProblemDetails | null>(null);

  useEffect(() => {
    if (!hasCustomTaskType) {
      setTaskType(getDefaultTaskTypeForCefr(cefr));
    }
  }, [cefr, hasCustomTaskType]);

  const wordCount = useMemo(() => countWords(essayText), [essayText]);

  const promptMutation = useMutation({
    mutationFn: () =>
      practiceApi.createWritingPrompt({
        cefrLevel: cefr,
        topicIds,
        taskType,
      }),
    onSuccess: (data) => {
      setPrompt(data);
      setEssayText('');
      setResult(null);
      setProblem(null);
      playCompletionSound();
    },
    onError: (err) => {
      setProblem(toProblem(err, 'Failed to generate writing prompt'));
    },
  });

  const submitMutation = useMutation({
    mutationFn: (text: string) => {
      if (!prompt) {
        throw new Error('No active writing prompt.');
      }
      return practiceApi.submitWriting(prompt.sessionId, { essayText: text });
    },
    onSuccess: (data) => {
      setResult(data);
      setProblem(null);
    },
    onError: (err) => {
      setProblem(toProblem(err, 'Failed to evaluate writing submission'));
    },
  });

  const handleSubmit = () => {
    if (!prompt) {
      return;
    }
    if (essayText.trim().length === 0) {
      setProblem({
        title: 'Essay text is required',
        status: 400,
        detail: 'Please write at least one word before submitting your response.',
      });
      return;
    }
    setProblem(null);
    submitMutation.mutate(essayText);
  };

  const isBelowMinWords = Boolean(
    prompt && essayText.trim().length > 0 && wordCount < prompt.minWords
  );
  const isAboveMaxWords = Boolean(prompt && wordCount > prompt.maxWords);

  return (
    <section className="form-stack" aria-labelledby="writing-heading">
      <div className="card form-stack">
        <div>
          <h2 id="writing-heading" style={{ margin: 0 }}>
            Writing Practice
          </h2>
          <p className="field-hint" style={{ margin: '0.25rem 0 0' }}>
            Generate CEFR {cefr} writing tasks and receive a 4-subscale rubric score (0–20) with inline corrections.
          </p>
        </div>

        <div className="setup-filter-row">
          <div className="form-field" style={{ minWidth: '210px' }}>
            <label htmlFor={taskTypeSelectId}>Task Type</label>
            <select
              id={taskTypeSelectId}
              value={taskType}
              onChange={(e) => {
                setTaskType(e.target.value as WritingTaskType);
                setHasCustomTaskType(true);
              }}
            >
              {WRITING_TASK_TYPES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={promptMutation.isPending}
            onClick={() => promptMutation.mutate()}
          >
            {promptMutation.isPending ? 'Generating...' : 'Generate Prompt'}
          </button>
        </div>
      </div>

      <ProblemAlert problem={problem} />

      {prompt ? (
        <div className="form-stack">
          <article className="card form-stack" aria-label="Writing prompt">
            <div className="feedback-header">
              <h3 style={{ margin: 0 }}>Writing Prompt</h3>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <span className="tag-chip">{prompt.taskType}</span>
                <span className="tag-chip">
                  Target: {prompt.minWords}–{prompt.maxWords} words
                </span>
              </div>
            </div>

            <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{prompt.promptText}</p>

            {prompt.checklistHints && prompt.checklistHints.length > 0 ? (
              <div>
                <div className="field-hint" style={{ fontWeight: 600, marginBottom: '0.25rem' }}>
                  Checklist Hints
                </div>
                <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                  {prompt.checklistHints.map((hint, idx) => (
                    <li key={`${idx}-${hint.slice(0, 16)}`}>{hint}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </article>

          <div className="card form-stack">
            <div className="form-field">
              <div className="feedback-header">
                <label htmlFor={essayInputId}>Your Essay Response</label>
                <span className="tag-chip" aria-live="polite">
                  {wordCount} {wordCount === 1 ? 'word' : 'words'}
                </span>
              </div>

              <textarea
                id={essayInputId}
                rows={9}
                value={essayText}
                placeholder="Write your response here..."
                onChange={(e) => {
                  setEssayText(e.target.value);
                  if (problem && e.target.value.trim().length > 0) {
                    setProblem(null);
                  }
                }}
              />
            </div>

            {isBelowMinWords ? (
              <div role="status" className="alert-warning">
                Your draft has {wordCount} {wordCount === 1 ? 'word' : 'words'}, which is below the recommended minimum of {prompt.minWords} words. You can still submit, or write more for stronger rubric coverage.
              </div>
            ) : null}

            {isAboveMaxWords ? (
              <div role="status" className="alert-warning">
                Your draft ({wordCount} words) exceeds the suggested maximum of {prompt.maxWords} words.
              </div>
            ) : null}

            <div>
              <button
                type="button"
                className="btn btn-primary"
                disabled={submitMutation.isPending}
                onClick={handleSubmit}
              >
                {submitMutation.isPending ? 'Evaluating...' : 'Submit Essay'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {result ? (
        <section className="card form-stack" aria-label="Writing evaluation results">
          <div className="feedback-header">
            <h3 style={{ margin: 0 }}>Writing Evaluation</h3>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <span className="tag-chip">Word Count: {result.wordCount}</span>
              {typeof result.scores['total'] === 'number' ? (
                <span className="score-pill">Total: {result.scores['total']} / 20</span>
              ) : null}
            </div>
          </div>

          <div>
            <h4 style={{ margin: '0 0 0.5rem' }}>Rubric Breakdown (0–5 each)</h4>
            <div className="rubric-grid">
              {WRITING_SUBSCALES.map((subscale) => {
                const val = result.scores[subscale.key];
                if (typeof val !== 'number') {
                  return null;
                }
                return (
                  <div key={subscale.key} className="rubric-item">
                    <span className="field-hint">{subscale.label}</span>
                    <strong>{val} / 5</strong>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <h4 style={{ margin: '0 0 0.35rem' }}>Overall Feedback</h4>
            <p style={{ margin: 0 }}>{result.overallFeedback}</p>
          </div>

          {result.corrections.length > 0 ? (
            <div>
              <h4 style={{ margin: '0 0 0.35rem' }}>Corrections</h4>
              <ul className="correction-list">
                {result.corrections.map((item, idx) => (
                  <li key={`${idx}-${item.original ?? ''}`} className="correction-item">
                    {item.original ? (
                      <div>
                        <strong>Original:</strong> <span className="correction-old">{item.original}</span>
                      </div>
                    ) : null}
                    {item.suggestion ? (
                      <div>
                        <strong>Suggestion:</strong> <span className="correction-new">{item.suggestion}</span>
                      </div>
                    ) : null}
                    {item.reason ? (
                      <div className="field-hint">Reason: {item.reason}</div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {result.improvementTips.length > 0 ? (
            <div>
              <h4 style={{ margin: '0 0 0.35rem' }}>Improvement Tips</h4>
              <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                {result.improvementTips.map((tip, idx) => (
                  <li key={`${idx}-${tip.slice(0, 16)}`}>{tip}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}
    </section>
  );
}
