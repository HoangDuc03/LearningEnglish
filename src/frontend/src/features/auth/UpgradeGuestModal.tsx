import { useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { ProblemAlert } from '../../components/ProblemAlert';
import type { ProblemDetails } from '../../types/common';
import { useAuth } from './AuthContext';

interface UpgradeGuestModalProps {
  initialDisplayName: string;
  onClose: () => void;
  onSuccess: () => void;
}

export function UpgradeGuestModal({
  initialDisplayName,
  onClose,
  onSuccess,
}: UpgradeGuestModalProps) {
  const { upgradeGuest } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState(initialDisplayName);
  const [submitting, setSubmitting] = useState(false);
  const [problem, setProblem] = useState<ProblemDetails | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setProblem(null);
    try {
      await upgradeGuest({
        email,
        password,
        displayName,
      });
      onSuccess();
    } catch (err) {
      if (err instanceof ApiError) {
        setProblem(err.problem);
      } else {
        setProblem({
          title: 'Upgrade failed',
          status: 500,
          detail: 'Unable to save account.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="upgrade-account-title"
        className="modal-panel form-stack"
      >
        <h2 id="upgrade-account-title" style={{ margin: 0 }}>
          Save Progress & Create Account
        </h2>
        <p className="field-hint" style={{ margin: 0 }}>
          Convert your current temporary session into a permanent account while keeping all prior history.
        </p>

        <ProblemAlert problem={problem} />

        <form onSubmit={handleSubmit} className="form-stack">
          <div className="form-field">
            <label htmlFor="upgrade-email">Email</label>
            <input
              id="upgrade-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="upgrade-password">Password</label>
            <input
              id="upgrade-password"
              type="password"
              autoComplete="new-password"
              minLength={8}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="upgrade-display-name">Display Name</label>
            <input
              id="upgrade-display-name"
              type="text"
              minLength={2}
              maxLength={100}
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Saving...' : 'Save Account'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
