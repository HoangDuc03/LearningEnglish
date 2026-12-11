import { useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toProblem } from '../../api/client';
import { practiceApi } from '../../api/practiceApi';
import {
  AudioRecorderControl,
  type SelectedAudioPayload,
} from '../../components/AudioRecorderControl';
import { CefrBadge } from '../../components/CefrBadge';
import { ProblemAlert } from '../../components/ProblemAlert';
import type { CefrLevel, ProblemDetails } from '../../types/common';
import type { SpeakingEvaluateResponse } from '../../types/practice';

interface SpeakingMonologuePanelProps {
  cefr: CefrLevel;
  topicIds: string[];
}

const MONOLOGUE_SCORE_LABELS: readonly { key: string; label: string }[] = [
  { key: 'grammarAndVocabulary', label: 'Grammar & Vocabulary' },
  { key: 'pronunciation', label: 'Pronunciation' },
  { key: 'discourseCoherence', label: 'Discourse Coherence' },
  { key: 'taskCompletion', label: 'Task Completion' },
  { key: 'overallBand', label: 'Overall Band' },
];

export function SpeakingMonologuePanel({ cefr, topicIds }: SpeakingMonologuePanelProps) {
  const promptInputId = useId();
  const [promptText, setPromptText] = useState(
    'Describe a memorable experience or daily routine and explain why it matters to you.'
  );
  const [selectedAudio, setSelectedAudio] = useState<SelectedAudioPayload | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [result, setResult] = useState<SpeakingEvaluateResponse | null>(null);
  const [problem, setProblem] = useState<ProblemDetails | null>(null);

  const evaluateMutation = useMutation({
    mutationFn: (payload: { audio: SelectedAudioPayload; prompt: string }) => {
      const primaryTopicId = topicIds[0];
      return practiceApi.evaluateSpeaking({
        audio: payload.audio.blob,
        filename: payload.audio.filename,
        cefrLevel: cefr,
        ...(primaryTopicId ? { topicId: primaryTopicId } : {}),
        promptText: payload.prompt,
      });
    },
    onSuccess: (data) => {
      setResult(data);
      setProblem(null);
    },
    onError: (err) => {
      setProblem(toProblem(err, 'Failed to evaluate speaking response'));
    },
  });

  const handleEvaluate = () => {
    const trimmedPrompt = promptText.trim();
    if (!trimmedPrompt) {
      setProblem({
        title: 'Speaking prompt required',
        status: 400,
        detail: 'Please enter a speaking prompt before submitting.',
      });
      return;
    }
    if (!selectedAudio) {
      setProblem({
        title: 'Audio recording required',
        status: 400,
        detail: 'Please record your response or upload a valid audio file before submitting.',
      });
      return;
    }
    setProblem(null);
    evaluateMutation.mutate({ audio: selectedAudio, prompt: trimmedPrompt });
  };

  const handleReset = () => {
    setResult(null);
    setProblem(null);
    setResetSignal((prev) => prev + 1);
  };

  return (
    <div className="form-stack">
      <div className="card form-stack">
        <div className="form-field">
          <label htmlFor={promptInputId}>Speaking Prompt</label>
          <textarea
            id={promptInputId}
            rows={3}
            value={promptText}
            onChange={(e) => setPromptText(e.target.value)}
            placeholder="Enter or customize your speaking topic prompt..."
          />
        </div>

        <AudioRecorderControl
          onAudioChange={setSelectedAudio}
          disabled={evaluateMutation.isPending}
          resetSignal={resetSignal}
          label="Record or Upload Speaking Response"
        />

        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={evaluateMutation.isPending}
            onClick={handleEvaluate}
          >
            {evaluateMutation.isPending ? 'Evaluating...' : 'Submit & Evaluate'}
          </button>

          {result ? (
            <button type="button" className="btn btn-secondary" onClick={handleReset}>
              New Attempt
            </button>
          ) : null}
        </div>
      </div>

      <ProblemAlert problem={problem} />

      {result ? (
        <section className="card form-stack" aria-label="Speaking evaluation results">
          <div className="feedback-header">
            <h3 style={{ margin: 0 }}>Speaking Evaluation</h3>
            {result.estimatedCefr ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <span className="field-hint">Estimated CEFR:</span>
                <CefrBadge level={result.estimatedCefr} />
              </div>
            ) : null}
          </div>

          <div>
            <h4 style={{ margin: '0 0 0.35rem' }}>Transcript</h4>
            <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{result.transcript}</p>
          </div>

          <div>
            <h4 style={{ margin: '0 0 0.5rem' }}>Rubric Scores (0–5)</h4>
            <div className="rubric-grid">
              {MONOLOGUE_SCORE_LABELS.map((item) => {
                const scoreVal = result.scores[item.key];
                if (typeof scoreVal !== 'number') {
                  return null;
                }
                return (
                  <div key={item.key} className="rubric-item">
                    <span className="field-hint">{item.label}</span>
                    <strong>{scoreVal.toFixed(1)} / 5</strong>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <h4 style={{ margin: '0 0 0.35rem' }}>Feedback</h4>
            <p style={{ margin: 0 }}>{result.feedback}</p>
          </div>

          {result.improvementNotes.length > 0 ? (
            <div>
              <h4 style={{ margin: '0 0 0.35rem' }}>Improvement Notes</h4>
              <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                {result.improvementNotes.map((note, idx) => (
                  <li key={`${idx}-${note.slice(0, 16)}`}>{note}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
