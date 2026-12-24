import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Multi-page static build. The pages load stories.js and the world atlas as
// classic <script> tags from public/, so Vite copies them as-is (no bundling).
export default defineConfig({
  test: {
    // Agent worktrees live under .claude/; don't run their copies of the tests.
    exclude: ['**/node_modules/**', '**/dist/**', '.claude/**'],
  },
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
        login: resolve(__dirname, 'login.html'),
        create: resolve(__dirname, 'create.html'),
        submit: resolve(__dirname, 'submit.html'),
        admin: resolve(__dirname, 'admin.html'),
        workspace: resolve(__dirname, 'workspace.html'),
        superadmin: resolve(__dirname, 'superadmin.html'),
        acceptInvite: resolve(__dirname, 'accept-invite.html'),
        takedown: resolve(__dirname, 'takedown.html'),
        notFound: resolve(__dirname, '404.html'),
        guidelines: resolve(__dirname, 'guidelines.html'),
        cookies: resolve(__dirname, 'cookies.html'),
        contact: resolve(__dirname, 'contact.html'),
        settings: resolve(__dirname, 'settings.html'),
      },
    },
  },
});
