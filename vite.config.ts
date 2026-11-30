import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// GitHub Pages serves the app from /<repo>/; CI passes the path from actions/configure-pages.
// Locally and on root-hosted deployments it stays '/'.
const base = process.env.DRISHTI_BASE_PATH ?? '/';

export default defineConfig({
  base: base.endsWith('/') ? base : `${base}/`,
  plugins: [react(), tailwindcss()],
  server: { host: true },
  build: {
    // TF.js + COCO-SSD (~1.4 MB) load lazily in their own chunks after first paint;
    // the limit is raised so genuine regressions in the app bundle still stand out.
    chunkSizeWarningLimit: 1000,
  },
});
