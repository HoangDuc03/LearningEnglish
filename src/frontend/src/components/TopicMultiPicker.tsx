import { useEffect, useId, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toProblem } from '../api/client';
import { curriculumApi } from '../api/curriculumApi';
import { queryKeys } from '../api/queryKeys';
import { CEFR_LEVELS, type CefrLevel } from '../types/common';
import type { TopicDto, TopicFilters } from '../types/curriculum';
import { ProblemAlert } from './ProblemAlert';

const STARTUP_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

interface TopicMultiPickerProps {
  selectedTopicIds: string[];
  onSelectedTopicIdsChange: (nextIds: string[]) => void;
  initialCefrFilter?: CefrLevel | 'All';
}

export function TopicMultiPicker({
  selectedTopicIds,
  onSelectedTopicIdsChange,
  initialCefrFilter = 'All',
}: TopicMultiPickerProps) {
  const startupSelectId = useId();
  const searchInputId = useId();
  const [cefrFilter, setCefrFilter] = useState<CefrLevel | 'All'>(initialCefrFilter);
  const [startupLevel, setStartupLevel] = useState<number | undefined>(undefined);
  const [searchText, setSearchText] = useState('');
  const [knownTopics, setKnownTopics] = useState<Record<string, TopicDto>>({});

  useEffect(() => {
    setCefrFilter(initialCefrFilter);
  }, [initialCefrFilter]);

  const filters = useMemo<TopicFilters>(() => {
    const trimmed = searchText.trim();
    return {
      ...(cefrFilter !== 'All' ? { cefr: cefrFilter } : {}),
      ...(startupLevel !== undefined ? { startupLevel } : {}),
      ...(trimmed.length > 0 ? { search: trimmed } : {}),
    };
  }, [cefrFilter, startupLevel, searchText]);

  const topicsQuery = useQuery({
    queryKey: queryKeys.curriculum.topics(filters),
    queryFn: () => curriculumApi.getTopics(filters),
  });

  const topics = topicsQuery.data?.topics ?? [];

  useEffect(() => {
    if (topics.length === 0) {
      return;
    }
    setKnownTopics((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const topic of topics) {
        if (!next[topic.id]) {
          next[topic.id] = topic;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [topics]);

  const toggleTopic = (topicId: string) => {
    if (selectedTopicIds.includes(topicId)) {
      onSelectedTopicIdsChange(selectedTopicIds.filter((id) => id !== topicId));
    } else {
      onSelectedTopicIdsChange([...selectedTopicIds, topicId]);
    }
  };

  return (
    <div className="form-stack">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.75rem',
        }}
      >
        <div role="tablist" aria-label="Filter topics by CEFR" className="tablist">
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={cefrFilter === 'All'}
            onClick={() => setCefrFilter('All')}
          >
            All
          </button>
          {CEFR_LEVELS.map((level) => (
            <button
              key={level}
              type="button"
              role="tab"
              className="tab-btn"
              aria-selected={cefrFilter === level}
              onClick={() => setCefrFilter(level)}
            >
              {level}
            </button>
          ))}
        </div>

        <span className="field-hint">
          {selectedTopicIds.length === 0
            ? 'Select at least 1 topic'
            : `${selectedTopicIds.length} ${selectedTopicIds.length === 1 ? 'topic' : 'topics'} selected`}
        </span>
      </div>

      <div className="setup-filter-row">
        <div className="form-field" style={{ minWidth: '170px' }}>
          <label htmlFor={startupSelectId}>Filter by StartUp Level</label>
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
            placeholder="Search across StartUp 1–8..."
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

      {selectedTopicIds.length > 0 ? (
        <div className="tag-list" aria-label="Selected topics">
          {selectedTopicIds.map((id) => {
            const topic = knownTopics[id];
            const label = topic ? `${topic.title} (${topic.cefrLevel})` : id;
            return (
              <span key={id} className="tag-chip">
                {label}{' '}
                <button
                  type="button"
                  aria-label={`Remove ${topic ? topic.title : id}`}
                  onClick={() => toggleTopic(id)}
                  style={{
                    border: 0,
                    background: 'transparent',
                    cursor: 'pointer',
                    padding: '0 0.15rem',
                    fontWeight: 700,
                  }}
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
      ) : null}

      {topicsQuery.error ? (
        <ProblemAlert problem={toProblem(topicsQuery.error, 'Failed to load topics')} />
      ) : null}

      {topicsQuery.isLoading ? (
        <p className="field-hint">Loading topics...</p>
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
    </div>
  );
}
