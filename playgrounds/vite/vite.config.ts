import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { mockApi } from './mock-api.ts';

const source = (path: string) =>
  fileURLToPath(new URL(`../../packages/react/src/${path}`, import.meta.url));

export default defineConfig({
  plugins: [react(), mockApi()],
  resolve: {
    // Use the package's source, not its dist build, so edits hot-reload
    // without running `pnpm build` first.
    alias: [
      { find: /^swr-devtools-react$/, replacement: source('index.ts') },
      { find: /^swr-devtools-react\/production$/, replacement: source('production.ts') },
      { find: /^swr-devtools-react\/tanstack$/, replacement: source('tanstack.tsx') }
    ]
  },
  build: {
    // Both pages, so the production bundle check covers the TanStack plugin too.
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL('index.html', import.meta.url)),
        tanstack: fileURLToPath(new URL('tanstack.html', import.meta.url))
      }
    }
  },
  server: {
    port: 5173
  }
});
