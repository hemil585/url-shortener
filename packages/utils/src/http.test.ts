import { Writable } from 'node:stream';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { configureHttp, loggerOptions, httpOptions, HttpError } from './http.js';
import type { ErrorResponse } from '@repo/types';

function buildApp() {
  const app = Fastify({ logger: false, ...httpOptions });
  const isReady = configureHttp(app);
  return { app, isReady };
}

describe('shared HTTP conventions', () => {
  it('returns explicit application errors while keeping untrusted dependency messages private', async () => {
    const { app } = buildApp();
    app.get('/alias', () => { throw new HttpError(409, 'ALIAS_ALREADY_EXISTS', 'This custom alias is already taken'); });
    app.get('/offline', () => { throw new HttpError(503, 'SERVICE_UNAVAILABLE', 'URL storage is temporarily unavailable'); });
    app.get('/untrusted', () => { throw Object.assign(new Error('private connection URI'), { statusCode: 503, code: 'PRIVATE' }); });
    try {
      const alias = await app.inject('/alias');
      expect(alias.statusCode).toBe(409);
      expect(alias.json()).toEqual({ error: { code: 'ALIAS_ALREADY_EXISTS', message: 'This custom alias is already taken', requestId: alias.headers['x-request-id'] } });
      const offline = await app.inject('/offline');
      expect(offline.statusCode).toBe(503);
      expect(offline.json().error.code).toBe('SERVICE_UNAVAILABLE');
      const untrusted = await app.inject('/untrusted');
      expect(untrusted.statusCode).toBe(500);
      expect(untrusted.body).not.toContain('private connection URI');
    } finally { await app.close(); }
  });
  it('generates unique request IDs rather than trusting client headers', async () => {
    const { app } = buildApp();
    try {
      const first = await app.inject({ url: '/missing', headers: { 'x-request-id': 'untrusted-id' } });
      const second = await app.inject('/missing');
      expect(first.statusCode).toBe(404);
      const body = first.json<ErrorResponse>();
      expect(body.error.code).toBe('NOT_FOUND');
      expect(body.error.requestId).toBe(first.headers['x-request-id']);
      expect(body.error.requestId).not.toBe('untrusted-id');
      expect(body.error.requestId).not.toBe(second.headers['x-request-id']);
    } finally { await app.close(); }
  });

  it('sanitizes unexpected errors and handles validation and known client errors', async () => {
    const { app } = buildApp();
    app.get('/unexpected', () => { throw new Error('database-password-secret'); });
    app.get('/known', () => { throw Object.assign(new Error('internal-conflict-details'), { statusCode: 409 }); });
    app.post('/validated', {
      schema: { body: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } } },
    }, () => ({ ok: true }));
    try {
      const unexpected = await app.inject('/unexpected');
      expect(unexpected.statusCode).toBe(500);
      expect(unexpected.json()).toEqual({ error: {
        code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred', requestId: unexpected.headers['x-request-id'],
      } });
      expect(unexpected.body).not.toContain('database-password-secret');
      expect(unexpected.body).not.toContain('stack');
      const known = await app.inject('/known');
      expect(known.statusCode).toBe(409);
      expect(known.json<ErrorResponse>().error.code).toBe('CONFLICT');
      expect(known.body).not.toContain('internal-conflict-details');
      const validation = await app.inject({ method: 'POST', url: '/validated', payload: {} });
      expect(validation.statusCode).toBe(400);
      expect(validation.json<ErrorResponse>().error.code).toBe('VALIDATION_ERROR');
      expect(validation.json<ErrorResponse>().error.requestId).toBe(validation.headers['x-request-id']);
      const malformed = await app.inject({ method: 'POST', url: '/validated', headers: { 'content-type': 'application/json' }, payload: '{bad-json' });
      expect(malformed.statusCode).toBe(400);
      expect(malformed.body).not.toContain('bad-json');
    } finally { await app.close(); }
  });

  it('updates readiness and closes an in-flight response without retaining keep-alive', async () => {
    const { app, isReady } = buildApp();
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    let started!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });
    app.get('/slow', async () => { started(); await waiting; return { ok: true }; });
    expect(isReady()).toBe(false);
    await app.ready();
    expect(isReady()).toBe(true);
    const response = app.inject('/slow').then(result => result);
    await entered;
    const closing = app.close();
    try {
      await new Promise(resolve => setImmediate(resolve));
      expect(isReady()).toBe(false);
    } finally {
      release();
      await closing;
    }
    const result = await response;
    expect(result.statusCode).toBe(200);
    expect(result.headers.connection).toBe('close');
    await expect(app.inject('/ready')).rejects.toThrow('already been closed');
  });

  it('logs service and request context without request secrets', async () => {
    let output = '';
    const stream = new Writable({ write(chunk, _encoding, done) { output += String(chunk); done(); } });
    const app = Fastify({ logger: { ...loggerOptions('redirect-service', 'info'), stream }, ...httpOptions });
    configureHttp(app);
    app.post('/submit', () => ({ ok: true }));
    app.get('/failure', () => { throw new Error('test failure'); });
    try {
      await app.inject({ method: 'POST', url: '/submit?token=query-secret', headers: { authorization: 'Bearer auth-secret', cookie: 'session=cookie-secret' }, payload: { password: 'body-secret' } });
      const failure = await app.inject('/failure');
      const logs = output.trim().split('\n').map(line => JSON.parse(line));
      expect(logs.every(log => log.service === 'redirect-service')).toBe(true);
      expect(logs.every(log => Number.isFinite(log.time) && log.time > 0 && typeof log.level === 'number')).toBe(true);
      const requestLogs = logs.filter(log => log.reqId === failure.headers['x-request-id']);
      expect(requestLogs.find(log => log.msg === 'incoming request')?.req).toMatchObject({ method: 'GET', url: '/failure' });
      expect(requestLogs.find(log => log.msg === 'Unexpected request error')?.err).toMatchObject({ message: 'test failure', stack: expect.any(String) });
      expect(requestLogs.find(log => log.msg === 'request completed')).toMatchObject({ res: { statusCode: 500 }, responseTime: expect.any(Number) });
      for (const secret of ['query-secret', 'auth-secret', 'cookie-secret', 'body-secret', '127.0.0.1']) expect(output).not.toContain(secret);
    } finally { await app.close(); }
  });
});
