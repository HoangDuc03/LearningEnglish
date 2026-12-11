import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      message: '',
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected rendering error occurred.',
    };
  }

  override componentDidCatch(_error: Error, _errorInfo: ErrorInfo): void {
    // Error details are captured in state for user recovery UI.
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  private handleGoHome = (): void => {
    this.setState({ hasError: false, message: '' });
    window.location.assign('/curriculum');
  };

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div role="alert" className="alert-error">
          <h2>Something went wrong</h2>
          <p>{this.state.message}</p>
          <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.75rem' }}>
            <button type="button" className="btn btn-primary" onClick={this.handleReset}>
              Try Again
            </button>
            <button type="button" className="btn btn-secondary" onClick={this.handleGoHome}>
              Go Home
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
