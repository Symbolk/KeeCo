import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  define: { Prism: 'globalThis.Prism' },
  build: { outDir: 'build' },
  server: { host: '127.0.0.1' }
});
