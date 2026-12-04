import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { arenaConfigPlugin, resolveProxyTarget } from '@poppy/arena-web/vite';
import { defineConfig } from 'vite';
import { arenaConfig } from './arena.config.ts';

const manifest = JSON.parse(
  readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8'),
) as { name: string };

export default defineConfig({
  plugins: [arenaConfigPlugin(arenaConfig, manifest.name), react(), tailwindcss()],
  build: { outDir: 'dist' },
  // Dev server only. A build never reads this block.
  server: {
    proxy: {
      '/v1': { target: resolveProxyTarget(process.env.API_PROXY_TARGET), changeOrigin: true },
    },
  },
});
