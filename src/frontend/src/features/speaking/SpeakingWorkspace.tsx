import { useEffect, useRef, useState } from 'react';
import { subscribeLogout } from '../../api/tokenStorage';
import type { CefrLevel } from '../../types/common';
import { readPersistedDialogue, SpeakingDialoguePanel } from './SpeakingDialoguePanel';
import { SpeakingMonologuePanel } from './SpeakingMonologuePanel';

export type SpeakingMode = 'Monologue' | 'Dialogue';

interface SpeakingWorkspaceProps {
  cefr: CefrLevel;
  topicIds: string[];
  userId?: string | null | undefined;
}

export function SpeakingWorkspace({ cefr, topicIds, userId }: SpeakingWorkspaceProps) {
  const prevUserIdRef = useRef<string | null | undefined>(userId);
  const userSelectedModeRef = useRef(false);
  const [mode, setMode] = useState<SpeakingMode>(() =>
    readPersistedDialogue(userId) ? 'Dialogue' : 'Monologue'
  );

  useEffect(() => {
    return subscribeLogout(() => {
      userSelectedModeRef.current = false;
      setMode('Monologue');
    });
  }, []);

  useEffect(() => {
    const prevUserId = prevUserIdRef.current;
    prevUserIdRef.current = userId;
    if (!prevUserId && userId) {
      if (!userSelectedModeRef.current && readPersistedDialogue(userId)) {
        setMode('Dialogue');
      }
      return;
    }
    if (prevUserId && userId && prevUserId !== userId && !readPersistedDialogue(userId)) {
      userSelectedModeRef.current = false;
      setMode('Monologue');
    }
  }, [userId]);

  const handleSelectMode = (nextMode: SpeakingMode) => {
    userSelectedModeRef.current = true;
    setMode(nextMode);
  };

  return (
    <section className="form-stack" aria-labelledby="speaking-heading">
      <div className="card form-stack">
        <div className="workspace-header">
          <div>
            <h2 id="speaking-heading" style={{ margin: 0 }}>
              Speaking Practice
            </h2>
            <p className="field-hint" style={{ margin: '0.25rem 0 0' }}>
              Practice CEFR {cefr} spoken monologues or interactive multi-turn Q&amp;A conversations with AI evaluation.
            </p>
          </div>
        </div>

        <div role="tablist" aria-label="Speaking practice mode" className="tablist">
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={mode === 'Monologue'}
            onClick={() => handleSelectMode('Monologue')}
          >
            Monologue
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={mode === 'Dialogue'}
            onClick={() => handleSelectMode('Dialogue')}
          >
            Dialogue (Q&amp;A)
          </button>
        </div>
      </div>

      {mode === 'Monologue' ? (
        <SpeakingMonologuePanel cefr={cefr} topicIds={topicIds} />
      ) : (
        <SpeakingDialoguePanel cefr={cefr} topicIds={topicIds} userId={userId} />
      )}
    </section>
  );
}
