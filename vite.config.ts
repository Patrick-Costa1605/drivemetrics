import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Injeta no service worker a lista de ficheiros do build, para pré-cache offline. */
function serviceWorker(): Plugin {
  return {
    name: 'drivemetrics-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = ['./', 'manifest.json', 'icon-192.png', 'icon-512.png', ...Object.keys(bundle)];
      const source = readFileSync('src/sw.js', 'utf8');
      const version = createHash('sha256').update(source + files.join()).update(JSON.stringify(Object.values(bundle).map((f) => ('code' in f ? f.code : '')))).digest('hex').slice(0, 10);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: source.replace('__VERSION__', version).replace('__PRECACHE__', JSON.stringify([...new Set(files)])),
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), serviceWorker()],
  server: { host: true },
  preview: { host: true },
});
