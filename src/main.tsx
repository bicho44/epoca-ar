import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { AuthProvider } from './context/AuthContext';
import { TypographyProvider } from './context/TypographyContext';
import { registerServiceWorker } from './lib/offline';
import './index.css';

registerServiceWorker();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AuthProvider>
      <TypographyProvider>
        <App />
      </TypographyProvider>
    </AuthProvider>
  </React.StrictMode>
);
