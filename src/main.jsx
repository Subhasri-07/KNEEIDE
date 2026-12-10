import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import ErrorBoundary from './components/common/ErrorBoundary.jsx';
import './styles/app.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary onRecover={() => window.location.reload()}>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
