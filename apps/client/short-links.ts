import type { IncomingMessage, ServerResponse } from 'node:http';

// Server-side only: public client links use the existing gateway/Redirect Service.
export function shortLinks(options: {
  gatewayUrl: string;
  renderNotFound(path: string): Promise<string>;
  request?: typeof fetch;
}) {
  const request = options.request ?? fetch;
  return async (req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> => {
    if (!req.url || !['GET', 'HEAD'].includes(req.method ?? '')) { next(); return; }
    const url = new URL(req.url, 'http://client.local');
    // NGINX invokes this path internally for its development error response.
    if (url.pathname === '/_short-link-not-found') {
      res.statusCode = 404;res.setHeader('Cache-Control', 'no-store');res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(req.method === 'HEAD' ? undefined : await options.renderNotFound(req.url));return;
    }
    // There is no public error-page route; invalid or missing short codes render it.
    if (url.pathname === '/404' || url.pathname === '/404/') {
      res.statusCode = 302;res.setHeader('Location', '/');res.setHeader('Cache-Control', 'no-store');res.end();return;
    }
    // Leave application APIs and Vite/static resources to their existing handlers.
    const internal = /^\/(?:api|assets|src|node_modules|@vite|@fs|@id)(?:\/|$)/.test(url.pathname) ||
      ['/', '/index.html', '/@react-refresh', '/__vite_ping', '/__open-in-editor', '/favicon.ico'].includes(url.pathname);
    if (internal) { next();return; }
    const invalidCode = !/^\/[A-Za-z0-9][A-Za-z0-9_-]{2,30}[A-Za-z0-9]$/.test(url.pathname);
    try {
      // These paths cannot be generated codes or valid aliases; do not fall through to the SPA homepage.
      if (invalidCode) {
        const html = await options.renderNotFound(req.url);
        res.statusCode = 404;res.setHeader('Cache-Control', 'no-store');res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(req.method === 'HEAD' ? undefined : html);return;
      }
      const headers = new Headers({ accept: 'application/json' });
      for (const name of ['user-agent', 'referer']) {
        const value = req.headers[name];if (typeof value === 'string') headers.set(name, value);
      }
      const upstream = new URL(options.gatewayUrl);
      upstream.pathname = url.pathname;upstream.search = url.search;
      const response = await request(upstream, { method: req.method ?? 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(8000) });
      res.statusCode = response.status;
      res.setHeader('Cache-Control', 'no-store');
      const requestId = response.headers.get('x-request-id');if (requestId) res.setHeader('X-Request-ID', requestId);
      const wantsHtml = req.headers.accept?.split(',').some(part => {
        const [type, ...parameters] = part.trim().toLowerCase().split(';').map(value => value.trim());
        const quality = parameters.find(value => value.startsWith('q='));
        return type === 'text/html' && (quality === undefined || Number(quality.slice(2)) > 0);
      });
      if (response.status === 404 && wantsHtml) {
        // Consume the backend response, but never copy its payload into the HTML.
        await response.arrayBuffer();
        const html = await options.renderNotFound(req.url);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');res.setHeader('Vary', 'Accept');
        res.end(req.method === 'HEAD' ? undefined : html);return;
      }
      for (const name of ['location', 'content-type', 'vary']) {
        const value = response.headers.get(name);if (value) res.setHeader(name, value);
      }
      const body = await response.arrayBuffer();res.end(req.method === 'HEAD' ? undefined : Buffer.from(body));
    } catch {
      res.statusCode = 503;res.setHeader('Cache-Control', 'no-store');res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end(req.method === 'HEAD' ? undefined : 'Short links are temporarily unavailable. Please try again.');
    }
  };
}
