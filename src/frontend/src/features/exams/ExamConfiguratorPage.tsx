import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toProblem } from '../../api/client';
import { examApi } from '../../api/examApi';
import { queryKeys } from '../../api/queryKeys';
import { ProblemAlert } from '../../components/ProblemAlert';
import { TopicMultiPicker } from '../../components/TopicMultiPicker';
import { CEFR_LEVELS, type CefrLevel, type ProblemDetails } from '../../types/common';
import type { Skill } from '../../types/practice';
import { useAuth } from '../auth';
import { saveExamSession } from './examSessionStorage';
import { playCompletionSound } from '../../utils/notificationSound';

const EXAM_SKILLS: readonly Skill[] = ['Listening', 'Reading', 'Writing', 'Speaking'] as const;

const DEFAULT_COUNTS: Record<Skill, number> = {
  Listening: 3,
  Reading: 4,
  Writing: 1,
  Speaking: 1,
};

function isCefrLevel(value: string | null): value is CefrLevel {
  return CEFR_LEVELS.some((level) => level === value);
}

export function ExamConfiguratorPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();

  const titleInputId = useId();
  const cefrSelectId = useId();
  const durationInputId = useId();

  const initialCefrParam = searchParams.get('cefr');
  const initialCefr: CefrLevel = isCefrLevel(initialCefrParam) ? initialCefrParam : 'A2';
  const initialTopicIds = useMemo(() => {
    const raw = searchParams.getAll('topicId').filter((id) => id.trim().length > 0);
    return Array.from(new Set(raw));
  }, [searchParams]);

  const [cefrLevel, setCefrLevel] = useState<CefrLevel>(initialCefr);
  const [title, setTitle] = useState(() => `4-Skill Timed Exam (${initialCefr})`);
  const [hasEditedTitle, setHasEditedTitle] = useState(false);
  const [selectedTopicIds, setSelectedTopicIds] = useState<string[]>(initialTopicIds);
  const [selectedSkills, setSelectedSkills] = useState<Skill[]>([...EXAM_SKILLS]);
  const [countsBySkill, setCountsBySkill] = useState<Record<Skill, number>>({ ...DEFAULT_COUNTS });
  const [durationInput, setDurationInput] = useState('45');
  const [hasCustomDuration, setHasCustomDuration] = useState(false);
  const [validationError, setValidationError] = useState<ProblemDetails | null>(null);

  useEffect(() => {
    if (!hasEditedTitle) {
      setTitle(`4-Skill Timed Exam (${cefrLevel})`);
    }
  }, [cefrLevel, hasEditedTitle]);

  useEffect(() => {
    if (initialTopicIds.length > 0) {
      setSelectedTopicIds((prev) => (prev.length === 0 ? initialTopicIds : prev));
    }
  }, [initialTopicIds]);

  const activeCounts = useMemo<Partial<Record<Skill, number>>>(() => {
    const result: Partial<Record<Skill, number>> = {};
    for (const skill of selectedSkills) {
      result[skill] = countsBySkill[skill];
    }
    return result;
  }, [selectedSkills, countsBySkill]);

  const suggestedDurationQuery = useQuery({
    queryKey: queryKeys.exams.suggestedDuration(
      user?.id ?? 'anon',
      cefrLevel,
      selectedSkills,
      activeCounts
    ),
    queryFn: () =>
      examApi.getSuggestedDuration({
        cefrLevel,
        skills: selectedSkills,
        questionCountBySkill: activeCounts,
      }),
    enabled: selectedSkills.length > 0,
  });

  useEffect(() => {
    if (!hasCustomDuration && suggestedDurationQuery.data) {
      setDurationInput(String(suggestedDurationQuery.data.suggestedMinutes));
    }
  }, [hasCustomDuration, suggestedDurationQuery.data]);

  const createExamMutation = useMutation({
    mutationFn: (configuredDurationMinutes: number) =>
      examApi.createExam({
        title: title.trim() || `4-Skill Timed Exam (${cefrLevel})`,
        mode: 'FourSkillExam',
        cefrLevel,
        topicIds: selectedTopicIds,
        skills: selectedSkills,
        configuredDurationMinutes,
        questionCountBySkill: activeCounts,
      }),
    onSuccess: (exam) => {
      if (user?.id) {
        saveExamSession({
          examId: exam.examId,
          userId: user.id,
          exam,
          status: exam.status ?? 'Draft',
          startedAtUtc: exam.startedAtUtc ?? null,
          expiresAtUtc: exam.expiresAtUtc ?? null,
          answers: {},
          lastSavedAtUtc: null,
          result: null,
        });
      }
      playCompletionSound();
      navigate(`/exams/${exam.examId}`, { state: { exam } });
    },
  });

  const toggleSkill = (skill: Skill) => {
    setSelectedSkills((prev) => {
      if (prev.includes(skill)) {
        return prev.filter((s) => s !== skill);
      }
      return EXAM_SKILLS.filter((s) => s === skill || prev.includes(s));
    });
    setValidationError(null);
  };

  const handleCountChange = (skill: Skill, rawValue: string) => {
    const parsed = Number.parseInt(rawValue, 10);
    const clamped = Number.isInteger(parsed) ? Math.max(1, Math.min(20, parsed)) : 1;
    setCountsBySkill((prev) => ({ ...prev, [skill]: clamped }));
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (selectedSkills.length === 0) {
      setValidationError({
        title: 'Skill selection required',
        status: 400,
        detail: 'Select at least one skill (Listening, Reading, Writing, or Speaking).',
      });
      return;
    }

    if (selectedTopicIds.length === 0) {
      setValidationError({
        title: 'Topic selection required',
        status: 400,
        detail: 'Select at least one curriculum topic before creating an exam.',
      });
      return;
    }

    const parsedDuration = Number(durationInput);
    if (
      !Number.isInteger(parsedDuration) ||
      parsedDuration < 5 ||
      parsedDuration > 240
    ) {
      setValidationError({
        title: 'Invalid duration',
        status: 400,
        detail: 'Exam duration must be an integer between 5 and 240 minutes.',
      });
      return;
    }

    setValidationError(null);
    createExamMutation.mutate(parsedDuration);
  };

  const suggested = suggestedDurationQuery.data;

  return (
    <section className="form-stack" aria-labelledby="exam-config-heading">
      <div className="card">
        <h1 id="exam-config-heading" style={{ marginTop: 0 }}>
          Timed 4-Skill Exam Configurator
        </h1>
        <p className="field-hint" style={{ marginBottom: 0 }}>
          Combine multiple StartUp 1–8 topics (A1–C1) and up to all 4 English skills in a single
          server-timed exam with suggested duration and automatic timeout protection.
        </p>
      </div>

      <form className="form-stack" onSubmit={handleSubmit}>
        <section className="card form-stack" aria-label="Exam settings">
          <div className="setup-filter-row">
            <div className="form-field" style={{ flex: 2, minWidth: '240px' }}>
              <label htmlFor={titleInputId}>Exam Title</label>
              <input
                id={titleInputId}
                type="text"
                required
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setHasEditedTitle(true);
                }}
              />
            </div>

            <div className="form-field" style={{ minWidth: '160px' }}>
              <label htmlFor={cefrSelectId}>CEFR Level</label>
              <select
                id={cefrSelectId}
                value={cefrLevel}
                onChange={(e) => setCefrLevel(e.target.value as CefrLevel)}
              >
                {CEFR_LEVELS.map((level) => (
                  <option key={level} value={level}>
                    {level}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-stack">
            <h2 style={{ margin: 0, fontSize: '1.05rem' }}>
              Skills &amp; Question Counts
            </h2>
            <div className="skill-config-grid" role="group" aria-label="Exam skills">
              {EXAM_SKILLS.map((skill) => {
                const isSelected = selectedSkills.includes(skill);
                const countId = `exam-count-${skill.toLowerCase()}`;
                return (
                  <div
                    key={skill}
                    className={`skill-config-card ${isSelected ? 'is-active' : ''}`}
                  >
                    <label className="checkbox-inline" style={{ padding: 0 }}>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSkill(skill)}
                      />
                      <span>{skill}</span>
                    </label>

                    <div className="form-field">
                      <label htmlFor={countId}>{skill} items</label>
                      <input
                        id={countId}
                        type="number"
                        min={1}
                        max={20}
                        disabled={!isSelected}
                        value={countsBySkill[skill]}
                        onChange={(e) => handleCountChange(skill, e.target.value)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="card form-stack" aria-label="Multi-topic selection">
          <h2 style={{ margin: 0, fontSize: '1.05rem' }}>
            Select Topics (Multi-Topic &amp; Cross-Level)
          </h2>
          <TopicMultiPicker
            selectedTopicIds={selectedTopicIds}
            onSelectedTopicIdsChange={(nextIds) => {
              setSelectedTopicIds(nextIds);
              if (nextIds.length > 0) {
                setValidationError(null);
              }
            }}
            initialCefrFilter={initialCefrParam && isCefrLevel(initialCefrParam) ? initialCefrParam : 'All'}
          />
        </section>

        <section className="card form-stack">
          <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Time Limit</h2>

          {suggested ? (
            <div className="alert-success" style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
              <div>
                <strong>Suggested Duration: {suggested.suggestedMinutes} minutes</strong>
              </div>
              <div className="tag-list">
                {Object.entries(suggested.breakdown).map(([skillName, minutes]) => (
                  <span key={skillName} className="tag-chip">
                    {skillName}: {minutes} min
                  </span>
                ))}
              </div>
            </div>
          ) : suggestedDurationQuery.isLoading ? (
            <p className="field-hint">Calculating suggested duration...</p>
          ) : null}

          {suggestedDurationQuery.error ? (
            <ProblemAlert
              problem={toProblem(
                suggestedDurationQuery.error,
                'Could not calculate suggested duration'
              )}
            />
          ) : null}

          <div className="setup-filter-row">
            <div className="form-field" style={{ minWidth: '220px' }}>
              <label htmlFor={durationInputId}>Exam Duration (minutes)</label>
              <input
                id={durationInputId}
                type="number"
                min={5}
                max={240}
                required
                value={durationInput}
                onChange={(e) => {
                  setDurationInput(e.target.value);
                  setHasCustomDuration(true);
                  setValidationError(null);
                }}
              />
              <span className="field-hint">Allowed range: 5 to 240 minutes</span>
            </div>

            {hasCustomDuration && suggested ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setDurationInput(String(suggested.suggestedMinutes));
                  setHasCustomDuration(false);
                  setValidationError(null);
                }}
              >
                Use Suggested ({suggested.suggestedMinutes} min)
              </button>
            ) : null}
          </div>
        </section>

        <ProblemAlert problem={validationError} />
        {createExamMutation.error ? (
          <ProblemAlert
            problem={toProblem(createExamMutation.error, 'Failed to create exam')}
          />
        ) : null}

        <div>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={createExamMutation.isPending}
          >
            {createExamMutation.isPending ? 'Creating Exam...' : 'Create & Start Exam'}
          </button>
        </div>
      </form>
    </section>
  );
}
