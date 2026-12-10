import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

function normalizeBasePath(value?: string): string {
  const path = value?.trim();
  if (!path || path === '/') return '/';
  if (path.includes('://') || path.startsWith('.')) {
    throw new Error('VITE_BASE_PATH must be a root-relative path, such as /terminal-promises/.');
  }
  return `/${path.replace(/^\/+|\/+$/g, '')}/`;
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    base: normalizeBasePath(env.VITE_BASE_PATH),
    plugins: [react()],
    build: {
      // The lazily loaded 3D scene chunk carries three.js (~1.1 MB minified, ~330 kB gzipped).
      // It is split from the entry by the dynamic import in App.tsx, not by manual chunking:
      // forcing vendor chunks created a circular chunk dependency that failed at startup.
      chunkSizeWarningLimit: 1200,
    },
  };
});
