import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Builds into the API's public/ folder: the API serves the client same-origin.
export default defineConfig({
  plugins: [react()],
  build: { outDir: '../api/public', emptyOutDir: true, chunkSizeWarningLimit: 800 },
  server: { port: 5173, proxy: { '/api': 'http://localhost:8080' } },
});
