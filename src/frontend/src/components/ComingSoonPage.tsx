import { Link, useLocation } from 'react-router-dom';

interface ComingSoonPageProps {
  title: string;
  milestone: string;
  description: string;
}

export function ComingSoonPage({ title, milestone, description }: ComingSoonPageProps) {
  const location = useLocation();

  return (
    <section className="card" aria-labelledby="coming-soon-heading">
      <h1 id="coming-soon-heading">{title}</h1>
      <p>{description}</p>
      <p className="field-hint">
        Scheduled for {milestone}. Route: <code>{location.pathname}{location.search}</code>
      </p>
      <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1rem', flexWrap: 'wrap' }}>
        <Link to="/curriculum" className="btn btn-primary">
          Back to Curriculum
        </Link>
        <Link to="/settings/ai" className="btn btn-secondary">
          Configure AI Provider
        </Link>
      </div>
    </section>
  );
}
