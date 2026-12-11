import { useId, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { toProblem } from '../../api/client';
import { historyApi } from '../../api/historyApi';
import { queryKeys } from '../../api/queryKeys';
import { CefrBadge } from '../../components/CefrBadge';
import { ProblemAlert } from '../../components/ProblemAlert';
import { CEFR_LEVELS, type CefrLevel } from '../../types/common';
import type { HistoryFilters } from '../../types/history';
import { PRACTICE_SKILLS, type Skill } from '../../types/practice';
import { useAuth } from '../auth';

const MODE_OPTIONS = [
  { value: '', label: 'All Modes' },
  { value: 'Practice', label: 'Practice' },
  { value: 'FourSkillExam', label: '4-Skill Exam' },
  { value: 'SyllabusExam', label: 'Syllabus Exam' },
] as const;

const PAGE_SIZE = 20;

function isSkill(value: string | null): value is Skill {
  return PRACTICE_SKILLS.some((s) => s === value);
}

function isCefrLevel(value: string | null): value is CefrLevel {
  return CEFR_LEVELS.some((l) => l === value);
}

function formatTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return parsed.toLocaleString();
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

export function HistoryPage() {
  const { user, isLoading: authLoading } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const modeSelectId = useId();
  const skillSelectId = useId();
  const cefrSelectId = useId();

  const mode = searchParams.get('mode') ?? '';
  const rawSkill = searchParams.get('skill');
  const skill = isSkill(rawSkill) ? rawSkill : undefined;
  const rawCefr = searchParams.get('cefr');
  const cefr = isCefrLevel(rawCefr) ? rawCefr : undefined;
  const parsedPage = Number.parseInt(searchParams.get('page') ?? '1', 10);
  const page = Number.isInteger(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

  const filters = useMemo<HistoryFilters>(
    () => ({
      ...(mode.trim().length > 0 ? { mode: mode.trim() } : {}),
      ...(skill ? { skill } : {}),
      ...(cefr ? { cefr } : {}),
      page,
      pageSize: PAGE_SIZE,
    }),
    [mode, skill, cefr, page]
  );

  const historyQuery = useQuery({
    queryKey: queryKeys.history.list(filters, user?.id ?? 'anon'),
    queryFn: () => historyApi.listHistory(filters),
    enabled: Boolean(user?.id),
  });

  const updateParams = (updates: {
    mode?: string;
    skill?: string;
    cefr?: string;
    page?: number;
  }) => {
    const next = new URLSearchParams(searchParams);

    if (updates.mode !== undefined) {
      if (updates.mode) {
        next.set('mode', updates.mode);
      } else {
        next.delete('mode');
      }
      next.set('page', '1');
    }

    if (updates.skill !== undefined) {
      if (updates.skill) {
        next.set('skill', updates.skill);
      } else {
        next.delete('skill');
      }
      next.set('page', '1');
    }

    if (updates.cefr !== undefined) {
      if (updates.cefr) {
        next.set('cefr', updates.cefr);
      } else {
        next.delete('cefr');
      }
      next.set('page', '1');
    }

    if (updates.page !== undefined) {
      next.set('page', String(Math.max(1, updates.page)));
    }

    setSearchParams(next, { replace: true });
  };

  const items = historyQuery.data?.items ?? [];
  const totalCount = historyQuery.data?.totalCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <section className="form-stack" aria-labelledby="history-heading">
      <div className="card">
        <h1 id="history-heading" style={{ marginTop: 0 }}>
          Learning &amp; Attempt History
        </h1>
        <p className="field-hint" style={{ marginBottom: 0 }}>
          Review your completed practice sessions, speaking dialogues, writing rubrics, and timed
          exams.
        </p>
      </div>

      <section className="card setup-filter-row" aria-label="History filters">
        <div className="form-field" style={{ minWidth: '180px' }}>
          <label htmlFor={modeSelectId}>Mode</label>
          <select
            id={modeSelectId}
            value={mode}
            onChange={(e) => updateParams({ mode: e.target.value })}
          >
            {MODE_OPTIONS.map((opt) => (
              <option key={opt.value || 'all'} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="form-field" style={{ minWidth: '160px' }}>
          <label htmlFor={skillSelectId}>Skill</label>
          <select
            id={skillSelectId}
            value={skill ?? ''}
            onChange={(e) => updateParams({ skill: e.target.value })}
          >
            <option value="">All Skills</option>
            {PRACTICE_SKILLS.map((sk) => (
              <option key={sk} value={sk}>
                {sk}
              </option>
            ))}
          </select>
        </div>

        <div className="form-field" style={{ minWidth: '150px' }}>
          <label htmlFor={cefrSelectId}>CEFR Level</label>
          <select
            id={cefrSelectId}
            value={cefr ?? ''}
            onChange={(e) => updateParams({ cefr: e.target.value })}
          >
            <option value="">All Levels</option>
            {CEFR_LEVELS.map((lvl) => (
              <option key={lvl} value={lvl}>
                {lvl}
              </option>
            ))}
          </select>
        </div>

        {mode || skill || cefr ? (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setSearchParams(new URLSearchParams(), { replace: true })}
          >
            Clear Filters
          </button>
        ) : null}
      </section>

      {historyQuery.error ? (
        <ProblemAlert problem={toProblem(historyQuery.error, 'Failed to load attempt history')} />
      ) : null}

      {authLoading || historyQuery.isLoading ? (
        <section className="card">
          <p className="field-hint">Loading attempt history...</p>
        </section>
      ) : !user?.id ? (
        <section className="card" aria-label="Session required">
          <p className="field-hint" style={{ margin: 0 }}>
            Please log in to view your attempt history.
          </p>
        </section>
      ) : !historyQuery.error && items.length === 0 ? (
        <section className="card" aria-label="Empty history">
          <p style={{ margin: 0 }}>
            No attempts found. Complete a practice session or timed exam to see your results here.
          </p>
        </section>
      ) : items.length > 0 ? (
        <section className="card form-stack" aria-label="Attempts list">
          <div className="history-table-wrap">
            <table className="history-table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Mode / Kind</th>
                  <th>CEFR</th>
                  <th>Status</th>
                  <th>Score</th>
                  <th>Date</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.attemptId}>
                    <td>
                      <Link to={`/history/${item.attemptId}`} style={{ fontWeight: 600 }}>
                        {item.title}
                      </Link>
                    </td>
                    <td>{item.kind}</td>
                    <td>
                      <CefrBadge level={item.cefrLevel} />
                    </td>
                    <td>
                      <span className={statusBadgeClass(item.status)}>{item.status}</span>
                    </td>
                    <td>
                      {typeof item.score === 'number' && typeof item.maxScore === 'number'
                        ? `${item.score} / ${item.maxScore}`
                        : typeof item.score === 'number'
                          ? String(item.score)
                          : '—'}
                    </td>
                    <td>{formatTimestamp(item.createdAtUtc)}</td>
                    <td>
                      <Link to={`/history/${item.attemptId}`} className="btn btn-secondary">
                        View Detail
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '0.75rem',
            }}
          >
            <span className="field-hint">
              Showing page {page} of {totalPages} ({totalCount}{' '}
              {totalCount === 1 ? 'attempt' : 'attempts'})
            </span>

            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={page <= 1}
                onClick={() => updateParams({ page: page - 1 })}
              >
                Previous
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={page >= totalPages}
                onClick={() => updateParams({ page: page + 1 })}
              >
                Next
              </button>
            </div>
          </div>
        </section>
      ) : null}
    </section>
  );
}
