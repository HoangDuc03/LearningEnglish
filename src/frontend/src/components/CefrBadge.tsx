import type { CefrLevel } from '../types/common';

interface CefrBadgeProps {
  level: CefrLevel;
}

export function CefrBadge({ level }: CefrBadgeProps) {
  return (
    <span className={`cefr-badge cefr-${level}`} aria-label={`CEFR Level ${level}`}>
      {level}
    </span>
  );
}
