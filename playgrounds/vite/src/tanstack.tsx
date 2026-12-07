import { App } from '@swr-devtools-react/playground-shared/app';
import { fetcher } from '@swr-devtools-react/playground-shared/fetcher';
import '@swr-devtools-react/playground-shared/styles.css';
import { TanStackDevtools } from '@tanstack/react-devtools';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SWRConfig } from 'swr';
import { swrDevtoolsPlugin } from 'swr-devtools-react/tanstack';
import { Nav } from './nav.tsx';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <SWRConfig value={{ fetcher }}>
      <App nav={<Nav current="tanstack" />} />
      <TanStackDevtools plugins={[swrDevtoolsPlugin()]} />
    </SWRConfig>
  </StrictMode>
);
