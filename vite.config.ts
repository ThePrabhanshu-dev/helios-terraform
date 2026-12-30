import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base keeps the static build valid on GitHub Pages project sites,
// Cloudflare Workers assets and any sub-path host.
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 3001,
  },
});
