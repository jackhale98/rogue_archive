// The site's faces (IBM Plex Mono and Sans, and Fraunces for the wordmark) are declared in fonts.css.
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App.tsx';
import { ErrorBoundary } from './app/ErrorBoundary.tsx';
import { watchInstallPrompt } from './app/install.ts';
import { registerServiceWorker } from './app/service-worker.ts';
import { SettingsProvider } from './app/settings.tsx';

watchInstallPrompt();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <SettingsProvider>
        <App />
      </SettingsProvider>
    </ErrorBoundary>
  </StrictMode>,
);
registerServiceWorker();
