import type { TimerUrgency } from '../hooks/useExamTimer';

interface TimerBannerProps {
  formattedTime: string;
  urgency: TimerUrgency;
  announcement: string;
  isSaving: boolean;
  lastSavedAtUtc: string | null;
  isLocked: boolean;
  isSubmitDisabled?: boolean;
  isSubmitting: boolean;
  onSubmitClick: () => void;
}

function formatSavedTime(isoString: string): string {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return isoString;
  }
  return parsed.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function TimerBanner({
  formattedTime,
  urgency,
  announcement,
  isSaving,
  lastSavedAtUtc,
  isLocked,
  isSubmitDisabled,
  isSubmitting,
  onSubmitClick,
}: TimerBannerProps) {
  const submitDisabled = (isSubmitDisabled ?? isLocked) || isSubmitting;
  const urgencyClass =
    urgency === 'expired'
      ? 'is-expired'
      : urgency === 'critical'
        ? 'is-critical'
        : urgency === 'warning'
          ? 'is-warning'
          : '';

  return (
    <section
      className={`timer-banner ${urgencyClass}`.trim()}
      aria-label="Exam timer and submission controls"
    >
      <div className="timer-banner-left">
        <div className="timer-clock-group">
          <span className="field-hint">
            {urgency === 'expired' ? 'Time Expired' : 'Time Remaining'}
          </span>
          <strong role="timer" aria-label="Time remaining" className="timer-clock">
            {formattedTime}
          </strong>
        </div>

        <span className="tag-chip" aria-live="polite">
          {isSaving
            ? 'Saving draft...'
            : lastSavedAtUtc
              ? `Saved at ${formatSavedTime(lastSavedAtUtc)}`
              : 'Autosave ready'}
        </span>

        {announcement ? (
          <span className="timer-announcement" aria-live="polite">
            {announcement}
          </span>
        ) : null}
      </div>

      <button
        type="button"
        className="btn btn-primary"
        disabled={submitDisabled}
        onClick={onSubmitClick}
      >
        {isSubmitting ? 'Submitting...' : 'Submit Exam'}
      </button>
    </section>
  );
}
