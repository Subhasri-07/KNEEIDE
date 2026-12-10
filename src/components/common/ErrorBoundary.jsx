import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      message: error?.message || 'Unexpected interface error occurred.',
    };
  }

  componentDidCatch(error, info) {
    console.error('React ErrorBoundary caught:', error, info);
  }

  handleRecover = () => {
    this.setState({ hasError: false, message: '' });
    this.props.onRecover?.();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        style={{
          height: '100dvh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '18px',
          gap: '12px',
          background: '#0f172a',
          color: '#f8fafc',
          textAlign: 'center',
        }}
      >
        <AlertTriangle size={32} color="#f59e0b" aria-hidden="true" />
        <h1 style={{ fontSize: '18px', fontWeight: 800 }}>Something Went Wrong</h1>
        <p style={{ fontSize: '13px', color: '#cbd5e1', maxWidth: '380px' }}>
          {this.state.message}
        </p>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button type="button" className="btn btn-primary" onClick={this.handleRecover}>
            <RotateCcw size={16} aria-hidden="true" />
            Reload Screen
          </button>
        </div>
      </div>
    );
  }
}
