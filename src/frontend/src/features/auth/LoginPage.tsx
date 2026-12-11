import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { ProblemAlert } from '../../components/ProblemAlert';
import { CEFR_LEVELS, type CefrLevel, type ProblemDetails } from '../../types/common';
import { useAuth } from './AuthContext';

export function LoginPage() {
  const navigate = useNavigate();
  const { login, continueAsGuest } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [guestDisplayName, setGuestDisplayName] = useState('');
  const [guestTargetCefr, setGuestTargetCefr] = useState<CefrLevel>('A2');
  const [submitting, setSubmitting] = useState(false);
  const [problem, setProblem] = useState<ProblemDetails | null>(null);

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setProblem(null);
    try {
      await login({ email, password });
      navigate('/curriculum');
    } catch (err) {
      if (err instanceof ApiError) {
        setProblem(err.problem);
      } else {
        setProblem({ title: 'Login failed', status: 500, detail: 'Unable to log in.' });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGuestContinue = async () => {
    setSubmitting(true);
    setProblem(null);
    try {
      const trimmedName = guestDisplayName.trim();
      await continueAsGuest({
        ...(trimmedName.length > 0 ? { displayName: trimmedName } : {}),
        targetCefr: guestTargetCefr,
      });
      navigate('/curriculum');
    } catch (err) {
      if (err instanceof ApiError) {
        setProblem(err.problem);
      } else {
        setProblem({
          title: 'Guest session failed',
          status: 500,
          detail: 'Unable to start guest session.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="app-main" style={{ maxWidth: '520px' }}>
      <div className="card form-stack">
        <h1>Log In to EnglishAI</h1>
        <p className="field-hint">
          Sign in to access your saved practice history, exams, and AI endpoint settings.
        </p>

        <ProblemAlert problem={problem} />

        <form onSubmit={handleLogin} className="form-stack">
          <div className="form-field">
            <label htmlFor="login-email">Email</label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="login-password">Password</label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Logging In...' : 'Log In'}
          </button>
        </form>

        <hr style={{ width: '100%', border: 0, borderTop: '1px solid var(--border)' }} />

        <section aria-label="Instant learning session" className="form-stack">
          <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Try Immediately</h2>

          <div className="form-field">
            <label htmlFor="guest-display-name">Display Name (optional)</label>
            <input
              id="guest-display-name"
              type="text"
              placeholder="Guest Learner"
              value={guestDisplayName}
              onChange={(e) => setGuestDisplayName(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="guest-target-cefr">Target CEFR</label>
            <select
              id="guest-target-cefr"
              value={guestTargetCefr}
              onChange={(e) => setGuestTargetCefr(e.target.value as CefrLevel)}
            >
              {CEFR_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            className="btn btn-secondary"
            disabled={submitting}
            onClick={() => void handleGuestContinue()}
          >
            Continue as Guest
          </button>
        </section>

        <p style={{ margin: 0 }}>
          New learner? <Link to="/register">Create an account</Link>
        </p>
      </div>
    </main>
  );
}
