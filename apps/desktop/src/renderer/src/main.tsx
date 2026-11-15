import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Outfit: modern geometric sans-serif font
import '@fontsource/outfit/400.css';
import '@fontsource/outfit/500.css';
import '@fontsource/outfit/700.css';
import '@fontsource/outfit/900.css';

import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { TextInputMenuHost } from './components/TextInputMenuHost';
import './theme.css';
import './styles.css';
import './lib/logForward';
import './lib/clipTranscode';
import './lib/appearance';
import './lib/hostedServerSync';
import './lib/focusModality';

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root not found');

// A drop that misses a USERS row must never navigate the window (Electron's
// default opens the dropped file); main's will-navigate guard is the backstop.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
      <TextInputMenuHost />
    </ErrorBoundary>
  </StrictMode>,
);
