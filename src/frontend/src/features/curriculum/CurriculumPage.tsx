import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ApiError } from '../../api/client';
import { curriculumApi } from '../../api/curriculumApi';
import { queryKeys } from '../../api/queryKeys';
import { CefrBadge } from '../../components/CefrBadge';
import { ProblemAlert } from '../../components/ProblemAlert';
import { CEFR_LEVELS, type CefrLevel, type ProblemDetails } from '../../types/common';
import type { TopicFilters } from '../../types/curriculum';

const STARTUP_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

function parseCefrParam(raw: string | null): CefrLevel | undefined {
  if (!raw) {
    return undefined;
  }
  return CEFR_LEVELS.includes(raw as CefrLevel) ? (raw as CefrLevel) : undefined;
}

function parseStartupLevelParam(raw: string | null): number | undefined {
  if (!raw) {
    return undefined;
  }
  const parsed = Number.parseInt(raw, 10);
  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 8) {
    return parsed;
  }
  return undefined;
}

function toProblem(err: unknown): ProblemDetails {
  if (err instanceof ApiError) {
    return err.problem;
  }
  if (err instanceof Error) {
    return { title: 'Failed to load curriculum topics', status: 500, detail: err.message };
  }
  return { title: 'Failed to load curriculum topics', status: 500 };
}

export function CurriculumPage() {
  const [searchParams, setSearchParams] = useSearchParams();

  const cefr = parseCefrParam(searchParams.get('cefr'));
  const startupLevel = parseStartupLevelParam(searchParams.get('startupLevel'));
  const search = searchParams.get('search') ?? '';

  const filters = useMemo<TopicFilters>(() => {
    const trimmedSearch = search.trim();
    return {
      ...(cefr ? { cefr } : {}),
      ...(startupLevel !== undefined ? { startupLevel } : {}),
      ...(trimmedSearch.length > 0 ? { search: trimmedSearch } : {}),
    };
  }, [cefr, startupLevel, search]);

  const topicsQuery = useQuery({
    queryKey: queryKeys.curriculum.topics(filters),
    queryFn: () => curriculumApi.getTopics(filters),
  });

  const updateParam = (key: 'cefr' | 'startupLevel' | 'search', value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value.length === 0) {
      next.delete(key);
    } else {
      next.set(key, value);
    }
    setSearchParams(next, { replace: true });
  };

  const topics = topicsQuery.data?.topics ?? [];

  return (
    <section className="form-stack" aria-labelledby="curriculum-heading">
      <div>
        <h1 id="curriculum-heading" style={{ marginTop: 0 }}>
          CEFR A1–C1 Curriculum Browser
        </h1>
        <p className="field-hint">
          Explore all 80 StartUp 1–8 units aligned with CEFR A1–C1 and Cambridge KET benchmarks, then launch 4-skill practice or a timed exam.
        </p>
      </div>

      <div className="card form-stack">
        <div role="tablist" aria-label="CEFR level filter" className="tablist">
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={cefr === undefined}
            onClick={() => updateParam('cefr', '')}
          >
            All
          </button>
          {CEFR_LEVELS.map((level) => (
            <button
              key={level}
              type="button"
              role="tab"
              className="tab-btn"
              aria-selected={cefr === level}
              onClick={() => updateParam('cefr', level)}
            >
              {level}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'flex-end' }}>
          <div className="form-field" style={{ minWidth: '180px' }}>
            <label htmlFor="startup-level-filter">StartUp Level</label>
            <select
              id="startup-level-filter"
              aria-label="StartUp Level"
              value={startupLevel !== undefined ? String(startupLevel) : ''}
              onChange={(e) => updateParam('startupLevel', e.target.value)}
            >
              <option value="">All Levels</option>
              {STARTUP_LEVELS.map((lvl) => (
                <option key={lvl} value={String(lvl)}>
                  StartUp {lvl}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field" style={{ flex: 1, minWidth: '240px' }}>
            <label htmlFor="topic-search-input">Search Topics</label>
            <input
              id="topic-search-input"
              type="search"
              aria-label="Search topics"
              placeholder="Search titles, grammar, or vocabulary..."
              value={search}
              onChange={(e) => updateParam('search', e.target.value)}
            />
          </div>
        </div>
      </div>

      {topicsQuery.error ? <ProblemAlert problem={toProblem(topicsQuery.error)} /> : null}

      {topicsQuery.isLoading ? (
        <p>Loading curriculum topics...</p>
      ) : topics.length === 0 ? (
        <div className="card">
          <p style={{ margin: 0 }}>No topics match the current filters.</p>
        </div>
      ) : (
        <div className="topic-grid">
          {topics.map((topic) => {
            const unitLabel = topic.unitNumber === 0 ? 'Welcome' : `Unit ${topic.unitNumber}`;
            const query = `?topicId=${encodeURIComponent(topic.id)}&cefr=${encodeURIComponent(topic.cefrLevel)}`;

            return (
              <article key={topic.id} className="card form-stack">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.5rem',
                    flexWrap: 'wrap',
                  }}
                >
                  <span className="field-hint" style={{ fontWeight: 600 }}>
                    StartUp {topic.startupLevel} · {unitLabel}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <CefrBadge level={topic.cefrLevel} />
                    <span className="tag-chip">GSE {topic.gseRange}</span>
                  </div>
                </div>

                <div>
                  <h2 style={{ margin: '0 0 0.35rem', fontSize: '1.1rem' }}>{topic.title}</h2>
                  <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.93rem' }}>
                    {topic.description}
                  </p>
                </div>

                {topic.grammarFocus.length > 0 ? (
                  <div>
                    <div className="field-hint" style={{ fontWeight: 600, marginBottom: '0.25rem' }}>
                      Grammar Focus
                    </div>
                    <div className="tag-list">
                      {topic.grammarFocus.map((item) => (
                        <span key={item} className="tag-chip">
                          {item}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}

                {topic.vocabularyFocus.length > 0 ? (
                  <div>
                    <div className="field-hint" style={{ fontWeight: 600, marginBottom: '0.25rem' }}>
                      Vocabulary Focus
                    </div>
                    <div className="tag-list">
                      {topic.vocabularyFocus.map((item) => (
                        <span key={item} className="tag-chip">
                          {item}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '0.45rem',
                    marginTop: 'auto',
                    paddingTop: '0.5rem',
                    borderTop: '1px solid var(--border)',
                  }}
                >
                  <Link
                    to={`/vocabulary?importTopicId=${encodeURIComponent(topic.id)}`}
                    className="btn btn-secondary"
                  >
                    Vocabulary
                  </Link>
                  <Link to={`/practice/listening${query}`} className="btn btn-secondary">
                    Listening
                  </Link>
                  <Link to={`/practice/speaking${query}`} className="btn btn-secondary">
                    Speaking
                  </Link>
                  <Link to={`/practice/reading${query}`} className="btn btn-secondary">
                    Reading
                  </Link>
                  <Link to={`/practice/writing${query}`} className="btn btn-secondary">
                    Writing
                  </Link>
                  <Link to={`/exams${query}`} className="btn btn-primary">
                    Timed Exam
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
