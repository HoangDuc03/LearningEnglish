import { useId, useRef, useState, type ChangeEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toProblem } from '../../api/client';
import { queryKeys } from '../../api/queryKeys';
import { syllabusApi } from '../../api/syllabusApi';
import { CefrBadge } from '../../components/CefrBadge';
import { ProblemAlert } from '../../components/ProblemAlert';
import { EXAM_SESSION_STORAGE_PREFIX } from '../../api/tokenStorage';
import { playCompletionSound } from '../../utils/notificationSound';
import type { ProblemDetails } from '../../types/common';
import type { PersistedExamSession } from '../../types/exam';
import {
  SYLLABUS_FORMATS,
  type GenerateFromSyllabusRequest,
  type ParseSyllabusResponse,
  type SyllabusFormat,
  type SyllabusTemplateDto,
} from '../../types/syllabus';
import { useAuth } from '../auth';
import { SampleTemplateModal } from './SampleTemplateModal';

const MAX_SYLLABUS_BYTES = 2 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getExtensionForFormat(format: SyllabusFormat): string {
  switch (format) {
    case 'Json':
      return 'json';
    case 'Markdown':
      return 'md';
    case 'Csv':
      return 'csv';
  }
}

function getMimeForFormat(format: SyllabusFormat): string {
  switch (format) {
    case 'Json':
      return 'application/json;charset=utf-8';
    case 'Markdown':
      return 'text/markdown;charset=utf-8';
    case 'Csv':
      return 'text/csv;charset=utf-8';
  }
}

function detectFormatFromFilename(filename: string): SyllabusFormat | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.json')) {
    return 'Json';
  }
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
    return 'Markdown';
  }
  if (lower.endsWith('.csv')) {
    return 'Csv';
  }
  return null;
}

function toSafeSlug(title: string): string {
  const cleaned = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.length > 0 ? cleaned : 'syllabus-template';
}

function saveInitialExamToStorage(userId: string, exam: PersistedExamSession['exam']): void {
  try {
    const session: PersistedExamSession = {
      examId: exam.examId,
      userId,
      exam,
      status: exam.status ?? 'Draft',
      startedAtUtc: exam.startedAtUtc ?? null,
      expiresAtUtc: exam.expiresAtUtc ?? null,
      answers: {},
      lastSavedAtUtc: null,
      result: null,
    };
    window.localStorage.setItem(
      `${EXAM_SESSION_STORAGE_PREFIX}${exam.examId}`,
      JSON.stringify(session)
    );
  } catch {
    // Ignore storage errors cleanly.
  }
}

function renderBlueprintSummary(blueprint: Record<string, unknown>): {
  title: string | null;
  cefrLevel: string | null;
  mode: string | null;
  unitCount: number | null;
  questionCount: number | null;
} {
  const title = typeof blueprint['title'] === 'string' ? blueprint['title'] : null;
  const cefrLevel =
    typeof blueprint['cefrLevel'] === 'string'
      ? blueprint['cefrLevel']
      : typeof blueprint['cefr'] === 'string'
        ? blueprint['cefr']
        : null;
  const mode = typeof blueprint['mode'] === 'string' ? blueprint['mode'] : null;

  let unitCount: number | null = null;
  let questionCount: number | null = null;

  if (Array.isArray(blueprint['units'])) {
    unitCount = blueprint['units'].length;
  } else if (Array.isArray(blueprint['sections'])) {
    unitCount = blueprint['sections'].length;
  }

  if (Array.isArray(blueprint['questions'])) {
    questionCount = blueprint['questions'].length;
  } else if (Array.isArray(blueprint['units'])) {
    let total = 0;
    for (const unit of blueprint['units']) {
      if (isRecord(unit) && Array.isArray(unit['questions'])) {
        total += unit['questions'].length;
      }
    }
    if (total > 0) {
      questionCount = total;
    }
  } else if (Array.isArray(blueprint['sections'])) {
    let total = 0;
    for (const section of blueprint['sections']) {
      if (isRecord(section) && Array.isArray(section['questions'])) {
        total += section['questions'].length;
      }
    }
    if (total > 0) {
      questionCount = total;
    }
  }

  return { title, cefrLevel, mode, unitCount, questionCount };
}

export function SyllabusBuilderPage() {
  const navigate = useNavigate();
  const { user, isLoading: authLoading } = useAuth();
  const parseRequestIdRef = useRef(0);

  const formatSelectId = useId();
  const fileInputId = useId();
  const contentTextareaId = useId();
  const durationInputId = useId();

  const [format, setFormat] = useState<SyllabusFormat>('Json');
  const [content, setContent] = useState('');
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
  const [activeTemplateRaw, setActiveTemplateRaw] = useState<string | null>(null);
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [customDurationInput, setCustomDurationInput] = useState('');
  const [modalTemplate, setModalTemplate] = useState<SyllabusTemplateDto | null>(null);
  const [parseResult, setParseResult] = useState<ParseSyllabusResponse | null>(null);
  const [localError, setLocalError] = useState<ProblemDetails | null>(null);

  const templatesQuery = useQuery({
    queryKey: queryKeys.syllabus.templates(user?.id ?? 'anon'),
    queryFn: () => syllabusApi.listTemplates(),
    enabled: Boolean(user?.id),
  });

  const parseMutation = useMutation({
    mutationFn: async (payload: { format: SyllabusFormat; content: string; requestId: number }) => {
      const response = await syllabusApi.parseSyllabus({
        format: payload.format,
        content: payload.content,
      });
      return { response, requestId: payload.requestId };
    },
    onSuccess: ({ response, requestId }) => {
      if (parseRequestIdRef.current !== requestId) {
        return;
      }
      setParseResult(response);
      setLocalError(null);
    },
    onError: (err, variables) => {
      if (parseRequestIdRef.current !== variables.requestId) {
        return;
      }
      setParseResult(null);
      setLocalError(toProblem(err, 'Failed to parse syllabus'));
    },
  });

  const generateMutation = useMutation({
    mutationFn: (payload: GenerateFromSyllabusRequest) => syllabusApi.generateExam(payload),
    onSuccess: (exam) => {
      if (user?.id) {
        saveInitialExamToStorage(user.id, exam);
      }
      playCompletionSound();
      navigate(`/exams/${exam.examId}`, { state: { exam } });
    },
    onError: (err) => {
      setLocalError(toProblem(err, 'Failed to generate exam from syllabus'));
    },
  });

  const handleUseSample = (template: SyllabusTemplateDto) => {
    const sampleText = template.rawSampleContent ?? '';
    const nextRequestId = parseRequestIdRef.current + 1;
    parseRequestIdRef.current = nextRequestId;
    setFormat(template.sourceFormat);
    setContent(sampleText);
    setActiveTemplateId(template.id);
    setActiveTemplateRaw(sampleText);
    setLocalError(null);
    if (sampleText.trim().length > 0) {
      parseMutation.mutate({
        format: template.sourceFormat,
        content: sampleText,
        requestId: nextRequestId,
      });
    } else {
      setParseResult(null);
    }
  };

  const handleDownloadSample = (template: SyllabusTemplateDto) => {
    const sampleText = template.rawSampleContent ?? '';
    const ext = getExtensionForFormat(template.sourceFormat);
    const filename = `${toSafeSlug(template.title)}.${ext}`;
    const blob = new Blob([sampleText], { type: getMimeForFormat(template.sourceFormat) });

    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.setTimeout(() => {
        if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
      }, 1000);
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    if (file.size > MAX_SYLLABUS_BYTES) {
      setLocalError({
        title: 'Syllabus file too large',
        status: 413,
        detail: 'Syllabus files must be 2 MB or smaller.',
      });
      return;
    }
    parseRequestIdRef.current += 1;
    const detected = detectFormatFromFilename(file.name);
    if (detected) {
      setFormat(detected);
    }
    void file.text().then((text) => {
      parseRequestIdRef.current += 1;
      setContent(text);
      setActiveTemplateId(null);
      setActiveTemplateRaw(null);
      setParseResult(null);
      setLocalError(null);
    });
  };

  const handleParse = () => {
    if (content.trim().length === 0) {
      setLocalError({
        title: 'Syllabus content is required',
        status: 400,
        detail: 'Paste syllabus content, upload a file, or select a sample template first.',
      });
      return;
    }
    if (new Blob([content]).size > MAX_SYLLABUS_BYTES) {
      setLocalError({
        title: 'Syllabus content too large',
        status: 413,
        detail: 'Syllabus content must not exceed 2 MB.',
      });
      return;
    }
    const nextRequestId = parseRequestIdRef.current + 1;
    parseRequestIdRef.current = nextRequestId;
    setLocalError(null);
    parseMutation.mutate({ format, content, requestId: nextRequestId });
  };

  const handleGenerate = () => {
    let configuredDurationMinutes: number | null = null;
    if (customDurationInput.trim().length > 0) {
      const parsed = Number(customDurationInput);
      if (!Number.isInteger(parsed) || parsed < 5 || parsed > 240) {
        setLocalError({
          title: 'Invalid duration',
          status: 400,
          detail: 'Custom duration must be between 5 and 240 minutes.',
        });
        return;
      }
      configuredDurationMinutes = parsed;
    }

    const usingUnmodifiedTemplate =
      activeTemplateId !== null && activeTemplateRaw !== null && content === activeTemplateRaw;

    if (!usingUnmodifiedTemplate && content.trim().length === 0) {
      setLocalError({
        title: 'Syllabus content is required',
        status: 400,
        detail: 'Enter syllabus content or choose a sample template before generating an exam.',
      });
      return;
    }

    setLocalError(null);

    const payload: GenerateFromSyllabusRequest = usingUnmodifiedTemplate
      ? {
          templateId: activeTemplateId,
          shuffleQuestions,
          shuffleOptions,
          ...(configuredDurationMinutes !== null ? { configuredDurationMinutes } : {}),
        }
      : {
          format,
          content,
          shuffleQuestions,
          shuffleOptions,
          ...(configuredDurationMinutes !== null ? { configuredDurationMinutes } : {}),
        };

    generateMutation.mutate(payload);
  };

  const sampleTemplates = templatesQuery.data?.sampleTemplates ?? [];
  const userTemplates = templatesQuery.data?.userTemplates ?? [];
  const blueprintSummary =
    parseResult?.valid && parseResult.blueprint
      ? renderBlueprintSummary(parseResult.blueprint)
      : null;

  return (
    <section className="form-stack">
      <div className="card">
        <h1 id="syllabus-builder-heading" style={{ marginTop: 0 }}>
          Syllabus Exam Builder &amp; Sample Templates
        </h1>
        <p className="field-hint" style={{ marginBottom: 0 }}>
          Inspect and load built-in Cambridge A2 Key (KET) and StartUp sample templates, or upload
          your own JSON, Markdown, or CSV syllabus with automatic question &amp; option shuffling.
        </p>
      </div>

      <section className="card form-stack">
        <div>
          <h2 id="sample-templates-heading" style={{ margin: 0 }}>
            Sample Syllabus Templates
          </h2>
          <p className="field-hint" style={{ margin: '0.25rem 0 0' }}>
            View the structure, load directly into the editor, or download a sample file to customize.
          </p>
        </div>

        {templatesQuery.error ? (
          <ProblemAlert
            problem={toProblem(templatesQuery.error, 'Failed to load sample templates')}
          />
        ) : null}

        {authLoading || templatesQuery.isLoading ? (
          <p className="field-hint">Loading sample templates...</p>
        ) : sampleTemplates.length === 0 ? (
          <p className="field-hint">No built-in sample templates available.</p>
        ) : (
          <div className="template-gallery">
            {sampleTemplates.map((tpl) => (
              <article key={tpl.id} className="card template-card">
                <div className="form-stack" style={{ gap: '0.5rem' }}>
                  <div className="feedback-header">
                    <h3 style={{ margin: 0, fontSize: '1.02rem' }}>{tpl.title}</h3>
                    <span className="tag-chip">{tpl.sourceFormat}</span>
                  </div>

                  <div className="tag-list">
                    <CefrBadge level={tpl.cefrMin} />
                    {tpl.cefrMax !== tpl.cefrMin ? <CefrBadge level={tpl.cefrMax} /> : null}
                    <span className="tag-chip">{tpl.suggestedDurationMinutes} min</span>
                  </div>

                  {tpl.description ? (
                    <p className="field-hint" style={{ margin: 0 }}>
                      {tpl.description}
                    </p>
                  ) : null}
                </div>

                <div className="template-actions">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setModalTemplate(tpl)}
                  >
                    View Sample
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => handleUseSample(tpl)}
                  >
                    Use Sample
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => handleDownloadSample(tpl)}
                  >
                    Download Sample
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}

        {userTemplates.length > 0 ? (
          <div className="form-stack">
            <h3 style={{ margin: 0, fontSize: '1rem' }}>Saved Templates</h3>
            <div className="template-gallery">
              {userTemplates.map((tpl) => (
                <article key={tpl.id} className="card template-card">
                  <div className="feedback-header">
                    <strong>{tpl.title}</strong>
                    <span className="tag-chip">{tpl.sourceFormat}</span>
                  </div>
                  <div className="template-actions">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => handleUseSample(tpl)}
                    >
                      Use Saved Template
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      <section className="card form-stack">
        <h2 style={{ margin: 0 }}>Syllabus Editor &amp; Shuffle Options</h2>

        <div className="setup-filter-row">
          <div className="form-field" style={{ minWidth: '180px' }}>
            <label htmlFor={formatSelectId}>Syllabus Format</label>
            <select
              id={formatSelectId}
              value={format}
              onChange={(e) => {
                parseRequestIdRef.current += 1;
                setFormat(e.target.value as SyllabusFormat);
                setActiveTemplateId(null);
                setParseResult(null);
                setLocalError(null);
              }}
            >
              {SYLLABUS_FORMATS.map((fmt) => (
                <option key={fmt} value={fmt}>
                  {fmt}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field" style={{ flex: 1, minWidth: '240px' }}>
            <label htmlFor={fileInputId}>Upload Syllabus File (.json, .md, .csv)</label>
            <input
              id={fileInputId}
              type="file"
              accept=".json,.md,.csv,text/plain,application/json,text/csv,text/markdown"
              onChange={handleFileChange}
            />
          </div>

          <div className="form-field" style={{ minWidth: '200px' }}>
            <label htmlFor={durationInputId}>Custom Duration (minutes, optional)</label>
            <input
              id={durationInputId}
              type="number"
              min={5}
              max={240}
              placeholder="Auto from syllabus"
              value={customDurationInput}
              onChange={(e) => setCustomDurationInput(e.target.value)}
            />
          </div>
        </div>

        <div className="form-field">
          <label htmlFor={contentTextareaId}>Syllabus Content</label>
          <textarea
            id={contentTextareaId}
            rows={12}
            placeholder="Paste JSON, Markdown, or CSV syllabus content here, or click Use Sample above..."
            value={content}
            onChange={(e) => {
              const nextVal = e.target.value;
              parseRequestIdRef.current += 1;
              setContent(nextVal);
              setParseResult(null);
              if (activeTemplateRaw !== nextVal) {
                setActiveTemplateId(null);
              }
            }}
          />
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1.5rem' }}>
          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={shuffleQuestions}
              onChange={(e) => setShuffleQuestions(e.target.checked)}
            />
            <span>Shuffle Questions</span>
          </label>

          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={shuffleOptions}
              onChange={(e) => setShuffleOptions(e.target.checked)}
            />
            <span>Shuffle Options</span>
          </label>
        </div>

        <ProblemAlert problem={localError} />

        {parseResult && !parseResult.valid ? (
          <div role="alert" className="alert-error">
            <strong>Syllabus validation failed</strong>
            {parseResult.errors.length > 0 ? (
              <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.25rem' }}>
                {parseResult.errors.map((err, idx) => (
                  <li key={`${idx}-${err.code ?? ''}-${err.line ?? ''}`}>
                    {typeof err.line === 'number' ? `Line ${err.line}: ` : ''}
                    {err.field ? `[${err.field}] ` : ''}
                    {err.message ?? err.code ?? 'Invalid syllabus entry'}
                  </li>
                ))}
              </ul>
            ) : (
              <p style={{ margin: '0.35rem 0 0' }}>
                Please check the syllabus format and required fields.
              </p>
            )}
          </div>
        ) : null}

        {parseResult?.valid ? (
          <div className="alert-success form-stack" style={{ gap: '0.45rem' }}>
            <strong>Syllabus valid — Blueprint Preview</strong>
            <div className="tag-list">
              {blueprintSummary?.title ? (
                <span className="tag-chip">Title: {blueprintSummary.title}</span>
              ) : null}
              {blueprintSummary?.cefrLevel ? (
                <span className="tag-chip">CEFR: {blueprintSummary.cefrLevel}</span>
              ) : null}
              {blueprintSummary?.mode ? (
                <span className="tag-chip">Mode: {blueprintSummary.mode}</span>
              ) : null}
              {blueprintSummary?.unitCount !== null && blueprintSummary?.unitCount !== undefined ? (
                <span className="tag-chip">Units/Sections: {blueprintSummary.unitCount}</span>
              ) : null}
              {blueprintSummary?.questionCount !== null &&
              blueprintSummary?.questionCount !== undefined ? (
                <span className="tag-chip">Questions: {blueprintSummary.questionCount}</span>
              ) : null}
            </div>
            {parseResult.blueprint ? (
              <pre className="code-preview">
                <code>{JSON.stringify(parseResult.blueprint, null, 2)}</code>
              </pre>
            ) : null}
          </div>
        ) : null}

        <div className="template-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={parseMutation.isPending}
            onClick={handleParse}
          >
            {parseMutation.isPending ? 'Parsing...' : 'Parse & Preview'}
          </button>

          <button
            type="button"
            className="btn btn-primary"
            disabled={generateMutation.isPending}
            onClick={handleGenerate}
          >
            {generateMutation.isPending ? 'Generating Exam...' : 'Generate & Start Exam'}
          </button>
        </div>
      </section>

      <SampleTemplateModal
        template={modalTemplate}
        onClose={() => setModalTemplate(null)}
        onUseTemplate={handleUseSample}
        onDownloadTemplate={handleDownloadSample}
      />
    </section>
  );
}
