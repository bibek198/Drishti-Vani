import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { host: true },
  build: {
    // TF.js + COCO-SSD (~1.4 MB) load lazily in their own chunks after first paint;
    // the limit is raised so genuine regressions in the app bundle still stand out.
    chunkSizeWarningLimit: 1000,
  },
});
