import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { AuthProvider } from './context/AuthContext';
import { TypographyProvider } from './context/TypographyContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { registerServiceWorker } from './lib/offline';
import './index.css';

registerServiceWorker();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <AuthProvider>
        <TypographyProvider>
          <App />
        </TypographyProvider>
      </AuthProvider>
    </ErrorBoundary>
  </React.StrictMode>
);
