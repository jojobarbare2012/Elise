import { defineConfig } from 'vite';

export default defineConfig({
  // Chemins relatifs : le jeu se lance aussi bien en local que publié.
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
  },
  server: { host: true },
});
