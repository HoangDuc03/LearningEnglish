import { useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toProblem } from '../api/client';
import { curriculumApi } from '../api/curriculumApi';
import { queryKeys } from '../api/queryKeys';
import { CEFR_LEVELS, type CefrLevel } from '../types/common';
import type { TopicFilters } from '../types/curriculum';
import { ProblemAlert } from './ProblemAlert';

const STARTUP_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

interface PracticeSetupBarProps {
  cefr: CefrLevel;
  onCefrChange: (nextCefr: CefrLevel) => void;
  selectedTopicIds: string[];
  onSelectedTopicIdsChange: (nextIds: string[]) => void;
}

export function PracticeSetupBar({
  cefr,
  onCefrChange,
  selectedTopicIds,
  onSelectedTopicIdsChange,
}: PracticeSetupBarProps) {
  const startupSelectId = useId();
  const searchInputId = useId();
  const [startupLevel, setStartupLevel] = useState<number | undefined>(undefined);
  const [searchText, setSearchText] = useState('');

  const filters = useMemo<TopicFilters>(() => {
    const trimmed = searchText.trim();
    return {
      cefr,
      ...(startupLevel !== undefined ? { startupLevel } : {}),
      ...(trimmed.length > 0 ? { search: trimmed } : {}),
    };
  }, [cefr, startupLevel, searchText]);

  const topicsQuery = useQuery({
    queryKey: queryKeys.curriculum.topics(filters),
    queryFn: () => curriculumApi.getTopics(filters),
  });

  const topics = topicsQuery.data?.topics ?? [];

  const toggleTopic = (topicId: string) => {
    if (selectedTopicIds.includes(topicId)) {
      onSelectedTopicIdsChange(selectedTopicIds.filter((id) => id !== topicId));
    } else {
      onSelectedTopicIdsChange([...selectedTopicIds, topicId]);
    }
  };

  return (
    <section className="card form-stack" aria-label="Practice level and topic setup">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div role="tablist" aria-label="CEFR level" className="tablist">
          {CEFR_LEVELS.map((level) => (
            <button
              key={level}
              type="button"
              role="tab"
              className="tab-btn"
              aria-selected={cefr === level}
              onClick={() => onCefrChange(level)}
            >
              {level}
            </button>
          ))}
        </div>

        <span className="field-hint">
          {selectedTopicIds.length === 0
            ? 'No topic selected (general CEFR practice)'
            : `${selectedTopicIds.length} ${selectedTopicIds.length === 1 ? 'topic' : 'topics'} selected`}
        </span>
      </div>

      <div className="setup-filter-row">
        <div className="form-field" style={{ minWidth: '160px' }}>
          <label htmlFor={startupSelectId}>StartUp Level</label>
          <select
            id={startupSelectId}
            value={startupLevel !== undefined ? String(startupLevel) : ''}
            onChange={(e) => {
              const parsed = Number.parseInt(e.target.value, 10);
              setStartupLevel(Number.isInteger(parsed) ? parsed : undefined);
            }}
          >
            <option value="">All StartUp Levels</option>
            {STARTUP_LEVELS.map((lvl) => (
              <option key={lvl} value={String(lvl)}>
                StartUp {lvl}
              </option>
            ))}
          </select>
        </div>

        <div className="form-field" style={{ flex: 1, minWidth: '220px' }}>
          <label htmlFor={searchInputId}>Search Topics</label>
          <input
            id={searchInputId}
            type="search"
            aria-label="Search topics"
            placeholder="Search StartUp 1–8 topics..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
        </div>

        {selectedTopicIds.length > 0 ? (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onSelectedTopicIdsChange([])}
          >
            Clear Topics
          </button>
        ) : null}
      </div>

      {topicsQuery.error ? (
        <ProblemAlert problem={toProblem(topicsQuery.error, 'Failed to load topics')} />
      ) : null}

      {topicsQuery.isLoading ? (
        <p className="field-hint">Loading topics for {cefr}...</p>
      ) : topics.length === 0 ? (
        <p className="field-hint">No topics match the current filter.</p>
      ) : (
        <div className="topic-picker-grid" role="group" aria-label="Curriculum topics">
          {topics.map((topic) => {
            const isChecked = selectedTopicIds.includes(topic.id);
            const unitLabel = topic.unitNumber === 0 ? 'Welcome' : `Unit ${topic.unitNumber}`;
            return (
              <label key={topic.id} className={`topic-check-item ${isChecked ? 'is-selected' : ''}`}>
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() => toggleTopic(topic.id)}
                />
                <span>
                  <strong>{topic.title}</strong>
                  <span className="field-hint" style={{ display: 'block' }}>
                    StartUp {topic.startupLevel} · {unitLabel} ({topic.cefrLevel})
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      )}
    </section>
  );
}
