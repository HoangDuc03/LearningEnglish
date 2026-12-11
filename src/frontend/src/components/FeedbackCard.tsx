interface FeedbackCardProps {
  score: number;
  maxScore: number;
  overallFeedback: string;
  heading?: string;
}

export function FeedbackCard({
  score,
  maxScore,
  overallFeedback,
  heading = 'Results & Overall Feedback',
}: FeedbackCardProps) {
  const percentage = maxScore > 0 ? Math.round((score / maxScore) * 100) : 0;

  return (
    <section className="card feedback-card" aria-label={heading}>
      <div className="feedback-header">
        <h3 style={{ margin: 0 }}>{heading}</h3>
        <span className="score-pill">
          Score: {score} / {maxScore} ({percentage}%)
        </span>
      </div>
      <p style={{ margin: 0 }}>{overallFeedback}</p>
    </section>
  );
}
