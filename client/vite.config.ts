import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const serverPort = process.env.PORT || '8080';

export default defineConfig({
  root,
  envDir: fileURLToPath(new URL('..', import.meta.url)),
  build: { outDir: '../dist/client', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
  server: {
    port: 5173,
    host: true,
    proxy: { '/ws': { target: `ws://localhost:${serverPort}`, ws: true } },
  },
});
