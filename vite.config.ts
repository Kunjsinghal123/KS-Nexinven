
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),

    // Copies src/assets into dist for production builds.
    // Do not remove this plugin.
    {
      name: 'copy-unbundled-src-assets',
      apply: 'build',

      closeBundle(error?: Error): void {
        if (error) {
          return;
        }

        const distDir = path.resolve(rootDir, 'dist');
        const srcAssets = path.resolve(rootDir, 'src/assets');
        const distAssets = path.resolve(distDir, 'src/assets');

        if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
          fs.cpSync(srcAssets, distAssets, {
            recursive: true,
            force: true
          });
        }
      }
    }
  ],

  resolve: {
    alias: {
      '@': rootDir
    }
  },

  server: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true,

    // Forward frontend API & WebSocket requests to Express backend on port 5001.
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5001',
        changeOrigin: true
      },
      '/ws': {
        target: 'ws://127.0.0.1:5001',
        ws: true
      }
    },

    // Preserve existing HMR and file-watching behavior.
    hmr: process.env.DISABLE_HMR !== 'true',

    watch: process.env.DISABLE_HMR === 'true'
      ? null
      : {}
  },

  preview: {
    host: '0.0.0.0',
    port: 3000,
    strictPort: true
  }
});
