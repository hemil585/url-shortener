import { readFile } from 'node:fs/promises';
import { shortLinks } from './short-links.js';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const clientRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) => {
  // Vite merges the client-local files with existing process environment overrides.
  const env = loadEnv(mode, clientRoot, ['PORT', 'HOST', 'VITE_API_BASE_URL', 'VITE_ALLOWED_HOSTS']);
  const port = Number(env.PORT ?? 3000);
  const host = (env.HOST ?? '0.0.0.0').trim();
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Client PORT must be an integer between 1 and 65535');
  }
  if (!host) throw new Error('Client HOST must not be empty');

  const gatewayUrl = env.VITE_API_BASE_URL?.trim() || 'http://localhost:8080';
  const gateway = new URL(gatewayUrl);
  if (!['http:', 'https:'].includes(gateway.protocol) || gateway.username || gateway.password || gateway.search || gateway.hash || gateway.pathname !== '/') throw new Error('VITE_API_BASE_URL must be an HTTP(S) gateway origin');
  const notFoundHtml = (html: string) => html.replace('<html ', '<html data-short-link-status="404" ');
  return {
    root: clientRoot,
    envDir: clientRoot,
    plugins: [react(), tailwindcss(), {
      name: 'client-short-links',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          void shortLinks({ gatewayUrl, renderNotFound: async path => {
            const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
            return server.transformIndexHtml(path, notFoundHtml(html));
          } })(req, res, next);
        });
      },
      configurePreviewServer(server) {
        server.middlewares.use((req, res, next) => {
          void shortLinks({ gatewayUrl, renderNotFound: async () => notFoundHtml(await readFile(new URL('./dist/index.html', import.meta.url), 'utf8')) })(req, res, next);
        });
      },
    }],
    server: {
      host,
      hmr: { path: "/__vite_hmr", clientPort: 8080 },
      port,
      strictPort: true,
      proxy: { '/api': { target: gatewayUrl, changeOrigin: false } },
      allowedHosts: (env.VITE_ALLOWED_HOSTS ?? '').split(',').map(value => value.trim()).filter(Boolean),
    },
    preview: { host, port, strictPort: true, proxy: { '/api': { target: gatewayUrl, changeOrigin: false } } },
  };
});
