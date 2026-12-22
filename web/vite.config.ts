import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: process.env.VITE_API_TARGET ?? 'http://localhost:3100', changeOrigin: true },
      '/sdk': { target: process.env.VITE_API_TARGET ?? 'http://localhost:3100', changeOrigin: true },
      '/miniapps': { target: process.env.VITE_API_TARGET ?? 'http://localhost:3100', changeOrigin: true },
    },
  },
  build: { outDir: 'dist', sourcemap: false },
});
