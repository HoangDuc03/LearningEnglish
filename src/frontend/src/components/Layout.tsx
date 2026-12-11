import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { UpgradeGuestModal, useAuth } from '../features/auth';
import { CefrBadge } from './CefrBadge';
import { ErrorBoundary } from './ErrorBoundary';
import { ProblemAlert } from './ProblemAlert';

export function Layout() {
  const navigate = useNavigate();
  const { user, isLoading, error, logout } = useAuth();
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-inner">
          <Link to="/curriculum" className="brand-link">
            EnglishAI
          </Link>

          <nav aria-label="Primary navigation" className="primary-nav">
            <NavLink to="/curriculum" className="nav-link">
              Curriculum
            </NavLink>
            <NavLink to="/vocabulary" className="nav-link">
              Vocabulary
            </NavLink>
            <NavLink to="/practice" className="nav-link">
              Practice
            </NavLink>
            <NavLink to="/exams" className="nav-link">
              Timed Exam
            </NavLink>
            <NavLink to="/syllabi" className="nav-link">
              Syllabus Builder
            </NavLink>
            <NavLink to="/history" className="nav-link">
              History
            </NavLink>
            <NavLink to="/settings/ai" className="nav-link">
              AI Settings
            </NavLink>
          </nav>

          <div className="auth-status">
            {isLoading ? (
              <span className="field-hint">Loading session...</span>
            ) : user ? (
              <>
                <span>{user.displayName}</span>
                <CefrBadge level={user.targetCefr} />
                <button type="button" className="btn btn-secondary" onClick={handleLogout}>
                  Log Out
                </button>
              </>
            ) : (
              <Link to="/login" className="btn btn-primary">
                Log In
              </Link>
            )}
          </div>
        </div>
      </header>

      {user?.isGuest ? (
        <div className="guest-banner" role="region" aria-label="Session status">
          <div className="guest-banner-inner">
            <span>
              You are currently using a temporary guest session. Save your progress to keep your
              learning history across devices.
            </span>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setUpgradeModalOpen(true)}
            >
              Save Progress / Upgrade Account
            </button>
          </div>
        </div>
      ) : null}

      <main className="app-main">
        {error && !user ? (
          <div style={{ marginBottom: '1rem' }}>
            <ProblemAlert problem={error} />
          </div>
        ) : null}

        <ErrorBoundary>
          {isLoading && !user ? (
            <div className="card">
              <p className="field-hint">Initializing learning session...</p>
            </div>
          ) : (
            <Outlet />
          )}
        </ErrorBoundary>
      </main>

      {upgradeModalOpen && user ? (
        <UpgradeGuestModal
          initialDisplayName={user.displayName}
          onClose={() => setUpgradeModalOpen(false)}
          onSuccess={() => setUpgradeModalOpen(false)}
        />
      ) : null}
    </div>
  );
}
