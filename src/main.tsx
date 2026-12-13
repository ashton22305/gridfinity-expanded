import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import '@mantine/core/styles.css';
import './index.css';
import { theme } from './theme';
import App from './App.tsx';

// Versions before December 2026 cached generated bins here, using up to
// 100 MB. Remove it from returning visitors' browsers.
try {
  indexedDB.deleteDatabase('gridfinity-geometry-cache');
} catch {
  // IndexedDB is unavailable, so there is nothing to remove.
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MantineProvider theme={theme} forceColorScheme="dark">
      <App />
    </MantineProvider>
  </StrictMode>,
);
