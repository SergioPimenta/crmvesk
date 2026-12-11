import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.tsx';
import { AuthProvider } from './contexts/AuthContext.tsx';
import { CrmDataProvider } from './contexts/CrmDataContext.tsx';
import { registerServiceWorker } from './utils/push';
import { initPwaInstall } from './utils/pwaInstall';
import { applyTheme, getStoredTheme } from './utils/theme';
import { installGlobalErrorReporting } from './utils/reportError';
import ErrorBoundary from './components/ErrorBoundary';
import './styles/icons.generated.css';
import './index.css';

applyTheme(getStoredTheme());
installGlobalErrorReporting();
initPwaInstall();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void registerServiceWorker().catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      {/* Troca de página em transição: enquanto a próxima página carrega, a atual continua na tela. */}
      <BrowserRouter basename={import.meta.env.BASE_URL} future={{ v7_startTransition: true }}>
        <AuthProvider>
          <CrmDataProvider>
            <App />
          </CrmDataProvider>
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>,
);
