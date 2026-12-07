import { App } from '@swr-devtools-react/playground-shared/app';
import { fetcher } from '@swr-devtools-react/playground-shared/fetcher';
import '@swr-devtools-react/playground-shared/styles.css';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { SWRConfig } from 'swr';
import { swrDevtoolsPlugin } from 'swr-devtools-react/tanstack';
import { Nav } from './nav.tsx';

// <TanStackDevtools /> has no production check of its own. The import() has
// to sit inside the check for a production build to drop it.
const TanStackDevtools =
  process.env.NODE_ENV === 'development'
    ? lazy(() =>
        import('@tanstack/react-devtools').then((module) => ({
          default: module.TanStackDevtools
        }))
      )
    : null;

const plugins = [swrDevtoolsPlugin()];

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <SWRConfig value={{ fetcher }}>
      <App nav={<Nav current="tanstack" />} />
      {TanStackDevtools && (
        <Suspense fallback={null}>
          <TanStackDevtools plugins={plugins} />
        </Suspense>
      )}
    </SWRConfig>
  </StrictMode>
);
