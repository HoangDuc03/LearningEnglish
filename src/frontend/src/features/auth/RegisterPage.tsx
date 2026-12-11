import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { ProblemAlert } from '../../components/ProblemAlert';
import { CEFR_LEVELS, type CefrLevel, type ProblemDetails } from '../../types/common';
import { useAuth } from './AuthContext';

export function RegisterPage() {
  const navigate = useNavigate();
  const { register } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [targetCefr, setTargetCefr] = useState<CefrLevel>('A2');
  const [submitting, setSubmitting] = useState(false);
  const [problem, setProblem] = useState<ProblemDetails | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setProblem(null);
    try {
      await register({
        email,
        password,
        displayName,
        targetCefr,
      });
      navigate('/curriculum');
    } catch (err) {
      if (err instanceof ApiError) {
        setProblem(err.problem);
      } else {
        setProblem({
          title: 'Registration failed',
          status: 500,
          detail: 'Unable to register account.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="app-main" style={{ maxWidth: '520px' }}>
      <div className="card form-stack">
        <h1>Create Your EnglishAI Account</h1>
        <p className="field-hint">
          Save your CEFR A1–C1 practice results, timed exams, and AI configurations permanently.
        </p>

        <ProblemAlert problem={problem} />

        <form onSubmit={handleSubmit} className="form-stack">
          <div className="form-field">
            <label htmlFor="register-email">Email</label>
            <input
              id="register-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="register-password">Password</label>
            <input
              id="register-password"
              type="password"
              autoComplete="new-password"
              minLength={8}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <span className="field-hint">At least 8 characters.</span>
          </div>

          <div className="form-field">
            <label htmlFor="register-display-name">Display Name</label>
            <input
              id="register-display-name"
              type="text"
              minLength={2}
              maxLength={100}
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="register-target-cefr">Target CEFR</label>
            <select
              id="register-target-cefr"
              value={targetCefr}
              onChange={(e) => setTargetCefr(e.target.value as CefrLevel)}
            >
              {CEFR_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
            </select>
          </div>

          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Creating Account...' : 'Register'}
          </button>
        </form>

        <p style={{ margin: 0 }}>
          Already registered? <Link to="/login">Log In</Link>
        </p>
      </div>
    </main>
  );
}
