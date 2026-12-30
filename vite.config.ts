import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { rollupOptions: { input: { main: 'index.html', firma: 'firma.html' } } },
  // En las pruebas (Node) mammoth necesita su versión de navegador, la misma que usa Vite al compilar.
  test: { alias: { mammoth: 'mammoth/mammoth.browser.js' } },
});
