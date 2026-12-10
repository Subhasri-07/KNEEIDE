import React from 'react';
import { createRoot } from 'react-dom/client';
import ErrorBoundary from '../components/common/ErrorBoundary.jsx';
import PortalApp from './PortalApp.jsx';
import '../styles/portal.css';

createRoot(document.getElementById('portal-root')).render(
  <React.StrictMode>
    <ErrorBoundary onRecover={() => window.location.reload()}>
      <PortalApp />
    </ErrorBoundary>
  </React.StrictMode>
);
