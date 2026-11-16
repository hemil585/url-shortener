import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const clientRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) => {
  // Vite merges the client-local files with existing process environment overrides.
  const env = loadEnv(mode, clientRoot, ['PORT', 'HOST']);
  const port = Number(env.PORT ?? 3000);
  const host = (env.HOST ?? '0.0.0.0').trim();
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Client PORT must be an integer between 1 and 65535');
  }
  if (!host) throw new Error('Client HOST must not be empty');

  return {
    root: clientRoot,
    envDir: clientRoot,
    plugins: [react(), tailwindcss()],
    server: {
      host: true,
      port,
      strictPort: true,
      allowedHosts: ['gig-pray-began-temple.trycloudflare.com'], // Specific allowed origins
    },
    preview: { host, port, strictPort: true },
  };
});
