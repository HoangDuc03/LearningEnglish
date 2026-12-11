import type { ProblemDetails } from '../types/common';

interface ProblemAlertProps {
  problem: ProblemDetails | null | undefined;
}

export function ProblemAlert({ problem }: ProblemAlertProps) {
  if (!problem) {
    return null;
  }

  const fieldErrors = problem.errors
    ? Object.entries(problem.errors).flatMap(([field, messages]) =>
        messages.map((message, index) => ({
          key: `${field}-${index}`,
          field,
          message,
        }))
      )
    : [];

  return (
    <div role="alert" className="alert-error">
      <strong>{problem.title}</strong>
      {problem.detail ? <p style={{ margin: '0.35rem 0 0' }}>{problem.detail}</p> : null}
      {fieldErrors.length > 0 ? (
        <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.25rem' }}>
          {fieldErrors.map((item) => (
            <li key={item.key}>
              <span>{item.field}: </span>
              <span>{item.message}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
