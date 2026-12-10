import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { geminiProxyPlugin } from './server/geminiProxyPlugin';

export default defineConfig({
  base: '/',
  plugins: [react(), tailwindcss(), geminiProxyPlugin()],
  server: {
    port: 5173,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          genai: ['@google/genai'],
          react: ['react', 'react-dom'],
        },
      },
    },
  },
});
