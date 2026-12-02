import { defineConfig } from 'vite';

export default defineConfig({
  // GitHub Pages project site: https://inescz-cyber.github.io/ariieswap/
  base: '/ariieswap/',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
});
