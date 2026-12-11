import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { PracticeSetupBar } from '../../components/PracticeSetupBar';
import { CEFR_LEVELS, type CefrLevel } from '../../types/common';
import { PRACTICE_SKILLS, type Skill } from '../../types/practice';
import { useAuth } from '../auth';
import { ListeningWorkspace } from '../listening';
import { ReadingWorkspace } from '../reading';
import { SpeakingWorkspace } from '../speaking';
import { WritingWorkspace } from '../writing';

interface PracticePageProps {
  initialSkill?: Skill;
}

function parseCefrParam(raw: string | null): CefrLevel | undefined {
  if (!raw) {
    return undefined;
  }
  const upper = raw.toUpperCase();
  return CEFR_LEVELS.includes(upper as CefrLevel) ? (upper as CefrLevel) : undefined;
}

function parseTopicIdsParam(searchParams: URLSearchParams): string[] {
  const rawValues = searchParams.getAll('topicId');
  const ids: string[] = [];
  for (const raw of rawValues) {
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (trimmed.length > 0 && !ids.includes(trimmed)) {
        ids.push(trimmed);
      }
    }
  }
  return ids;
}

function areStringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

export function PracticePage({ initialSkill }: PracticePageProps) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();

  const [activeSkill, setActiveSkill] = useState<Skill>(initialSkill ?? 'Listening');
  const urlCefr = parseCefrParam(searchParams.get('cefr'));
  const cefr: CefrLevel = urlCefr ?? user?.targetCefr ?? 'A2';

  const [selectedTopicIds, setSelectedTopicIds] = useState<string[]>(() =>
    parseTopicIdsParam(searchParams)
  );

  useEffect(() => {
    setActiveSkill(initialSkill ?? 'Listening');
  }, [initialSkill]);

  useEffect(() => {
    const urlTopicIds = parseTopicIdsParam(searchParams);
    setSelectedTopicIds((prev) => (areStringArraysEqual(prev, urlTopicIds) ? prev : urlTopicIds));
  }, [searchParams]);

  const syncTopicIdsToUrl = (nextIds: string[], targetCefr: CefrLevel) => {
    const next = new URLSearchParams(searchParams);
    next.set('cefr', targetCefr);
    next.delete('topicId');
    if (nextIds.length === 1 && nextIds[0]) {
      next.set('topicId', nextIds[0]);
    } else if (nextIds.length > 1) {
      next.set('topicId', nextIds.join(','));
    }
    return next;
  };

  const handleCefrChange = (nextCefr: CefrLevel) => {
    const nextIds = nextCefr !== cefr ? [] : selectedTopicIds;
    if (nextCefr !== cefr) {
      setSelectedTopicIds([]);
    }
    const nextParams = syncTopicIdsToUrl(nextIds, nextCefr);
    setSearchParams(nextParams, { replace: true });
  };

  const handleSelectedTopicIdsChange = (nextIds: string[]) => {
    setSelectedTopicIds(nextIds);
    const nextParams = syncTopicIdsToUrl(nextIds, cefr);
    setSearchParams(nextParams, { replace: true });
  };

  const handleSkillTabClick = (skill: Skill) => {
    setActiveSkill(skill);
    const nextParams = syncTopicIdsToUrl(selectedTopicIds, cefr);
    const qs = nextParams.toString();
    navigate(`/practice/${skill.toLowerCase()}${qs ? `?${qs}` : ''}`);
  };

  return (
    <section className="form-stack" aria-labelledby="practice-heading">
      <div>
        <h1 id="practice-heading" style={{ marginTop: 0 }}>
          4-Skill Practice Hub
        </h1>
        <p className="field-hint">
          Select your CEFR level (A1–C1) and one or more StartUp 1–8 topics, then practice Listening, Speaking, Reading, or Writing.
        </p>
      </div>

      <PracticeSetupBar
        cefr={cefr}
        onCefrChange={handleCefrChange}
        selectedTopicIds={selectedTopicIds}
        onSelectedTopicIdsChange={handleSelectedTopicIdsChange}
      />

      <div role="tablist" aria-label="Practice skill tabs" className="tablist">
        {PRACTICE_SKILLS.map((skill) => (
          <button
            key={skill}
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={activeSkill === skill}
            onClick={() => handleSkillTabClick(skill)}
          >
            {skill}
          </button>
        ))}
      </div>

      <ErrorBoundary key={activeSkill}>
        {activeSkill === 'Listening' ? (
          <ListeningWorkspace cefr={cefr} topicIds={selectedTopicIds} />
        ) : null}
        {activeSkill === 'Speaking' ? (
          <SpeakingWorkspace cefr={cefr} topicIds={selectedTopicIds} userId={user?.id} />
        ) : null}
        {activeSkill === 'Reading' ? (
          <ReadingWorkspace cefr={cefr} topicIds={selectedTopicIds} />
        ) : null}
        {activeSkill === 'Writing' ? (
          <WritingWorkspace cefr={cefr} topicIds={selectedTopicIds} />
        ) : null}
      </ErrorBoundary>
    </section>
  );
}
