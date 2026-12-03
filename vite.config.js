import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Multi-page static build. The pages load stories.js and the world atlas as
// classic <script> tags from public/, so Vite copies them as-is (no bundling).
// D3 and topojson-client still come from jsDelivr (see README "Next steps").
export default defineConfig({
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'index.html'),
        board: resolve(__dirname, 'board.html'),
        guide: resolve(__dirname, 'guide.html'),
        map: resolve(__dirname, 'map.html'),
        privacy: resolve(__dirname, 'privacy.html'),
        terms: resolve(__dirname, 'terms.html'),
      },
    },
  },
});
