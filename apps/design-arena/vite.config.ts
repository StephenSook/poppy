import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { arenaConfigPlugin } from '@poppy/arena-web/vite';
import { defineConfig } from 'vite';
import { arenaConfig } from './arena.config.ts';

const manifest = JSON.parse(
  readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8'),
) as { name: string };

export default defineConfig({
  plugins: [arenaConfigPlugin(arenaConfig, manifest.name), react(), tailwindcss()],
  build: { outDir: 'dist' },
});
