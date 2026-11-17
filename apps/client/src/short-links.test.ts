import { describe, expect, it, vi } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { shortLinks } from '../short-links.js';

function setup(response: Response, path = '/Ab123Z?src=qr', accept = 'text/html') {
  const request = vi.fn<typeof fetch>(async () => response);
  const renderNotFound = vi.fn(async () => '<html data-short-link-status="404">not found</html>');
  const headers = new Map<string, unknown>();
  const res = { statusCode: 0, setHeader: vi.fn((key: string, value: unknown) => headers.set(key.toLowerCase(), value)), end: vi.fn() };
  const req = { url: path, method: 'GET', headers: { accept, 'user-agent': 'Firefox/Linux', referer: 'https://ref.example/page' } };
  const next = vi.fn();
  const run = () => shortLinks({ gatewayUrl: 'http://localhost:8080', request, renderNotFound })(req as IncomingMessage, res as unknown as ServerResponse, next);
  return { request, renderNotFound, headers, res, req, next, run };
}
describe('client-origin short links', () => {
  it('renders the internal development error document without resolving a short code', async () => {
    const test = setup(new Response(null), '/_short-link-not-found');await test.run();
    expect(test.res.statusCode).toBe(404);expect(test.request).not.toHaveBeenCalled();
    expect(test.res.end).toHaveBeenCalledWith(expect.stringContaining('data-short-link-status="404"'));
  });
  it.each(['/a', '/ab', '/abc', '/1', '/a?src=qr'])('renders HTTP 404 for a too-short code without querying the gateway (%s)', async path => {
    const test = setup(new Response(null), path);
    await test.run();
    expect(test.res.statusCode).toBe(404); expect(test.headers.get('content-type')).toContain('text/html');
    expect(test.res.end).toHaveBeenCalledWith(expect.stringContaining('data-short-link-status="404"'));
    expect(test.request).not.toHaveBeenCalled(); expect(test.next).not.toHaveBeenCalled();
  });
  it('keeps HEAD responses empty for too-short codes', async () => {
    const test = setup(new Response(null), '/a'); test.req.method = 'HEAD'; await test.run();
    expect(test.res.statusCode).toBe(404); expect(test.res.end).toHaveBeenCalledWith(undefined);
  });
  it.each(["/aj'afdsa", '/aj%27afdsa', '/bad!', '/bad%20alias', '/-invalid', '/invalid_', '/' + 'a'.repeat(33), '/unknown/path'])('renders HTTP 404 for malformed paths without falling through to the homepage (%s)', async path => {
    const test = setup(new Response(null), path);
    await test.run();
    expect(test.res.statusCode).toBe(404);expect(test.headers.get('content-type')).toContain('text/html');
    expect(test.renderNotFound).toHaveBeenCalledWith(path);
    expect(test.request).not.toHaveBeenCalled();expect(test.next).not.toHaveBeenCalled();
  });
  it('forwards one request with original metadata and QR marker and returns the backend redirect', async () => {
    const test = setup(new Response(null, { status: 302, headers: { location: 'https://example.com/destination', 'x-request-id': 'request-id' } }));
    await test.run();
    expect(test.request).toHaveBeenCalledTimes(1); expect(String(test.request.mock.calls[0]?.[0])).toBe('http://localhost:8080/Ab123Z?src=qr');
    const headers = test.request.mock.calls[0]?.[1]?.headers as Headers;
    expect(headers.get('user-agent')).toBe('Firefox/Linux'); expect(headers.get('referer')).toBe('https://ref.example/page'); expect(headers.get('accept')).toBe('application/json');
    expect(test.request.mock.calls[0]?.[1]?.redirect).toBe('manual');
    expect(test.res.statusCode).toBe(302); expect(test.headers.get('location')).toBe('https://example.com/destination'); expect(test.headers.get('x-request-id')).toBe('request-id'); expect(test.renderNotFound).not.toHaveBeenCalled();
  });
  it('renders the page at the original missing-code path with HTTP 404 only after backend confirmation', async () => {
    const test = setup(new Response(JSON.stringify({ error: { code: 'NOT_FOUND' } }), { status: 404 }));
    await test.run(); expect(test.res.statusCode).toBe(404); expect(test.headers.get('content-type')).toContain('text/html'); expect(test.res.end).toHaveBeenCalledWith(expect.stringContaining('data-short-link-status="404"')); expect(test.renderNotFound).toHaveBeenCalledWith('/Ab123Z?src=qr');
  });
  it('preserves JSON errors and expired/dependency status instead of mislabeling them as missing', async () => {
    for (const [status, accept] of [[404, 'application/json'], [410, 'text/html'], [503, 'text/html']] as const) {
      const test = setup(new Response('{}', { status, headers: { 'content-type': 'application/json' } }), '/Ab123Z', accept);
      await test.run(); expect(test.res.statusCode).toBe(status); expect(test.renderNotFound).not.toHaveBeenCalled(); expect(test.headers.get('content-type')).toBe('application/json');
    }
  });
  it('does not expose a standalone /404 route or proxy the dashboard/assets', async () => {
    const page = setup(new Response(null), '/404'); await page.run(); expect(page.res.statusCode).toBe(302); expect(page.headers.get('location')).toBe('/'); expect(page.request).not.toHaveBeenCalled();
    for (const path of ['/', '/assets/main.js', '/src/main.tsx', '/api/v1/session', '/api/v1/urls', '/@vite/client', '/@react-refresh', '/node_modules/.vite/deps/react.js']) { const test = setup(new Response(null), path); await test.run(); expect(test.next).toHaveBeenCalled(); expect(test.request).not.toHaveBeenCalled(); }
  });
  it('reports unavailable gateway as 503, never as a missing link', async () => {
    const test = setup(new Response(null)); test.request.mockRejectedValue(new Error('private connection details'));
    await test.run(); expect(test.res.statusCode).toBe(503); expect(test.renderNotFound).not.toHaveBeenCalled(); expect(test.res.end).toHaveBeenCalledWith('Short links are temporarily unavailable. Please try again.');
  });
});
