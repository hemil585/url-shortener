import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest, FastifyServerOptions } from 'fastify';
import type { ErrorResponse, ServiceName } from '@repo/types';

export function loggerOptions(service: ServiceName, level: string, environment: 'development' | 'test' | 'production' = 'production'): Exclude<FastifyServerOptions['logger'], boolean | undefined> {
  return {
    level,
    base: { service },
    ...(environment === 'development' ? {
      // Pino still serializes/redacts each record; the development destination displays its message.
      stream: {
        write(line: string): void {
          const record: unknown = JSON.parse(line);
          if (typeof record === 'object' && record !== null && 'msg' in record && typeof record.msg === 'string') {
            process.stdout.write(record.msg + '\n');
          }
        },
      },
    } : {}),
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'req.body', 'res.headers["set-cookie"]', 'password', 'token'],
      remove: true,
    },
    serializers: {
      req(request: FastifyRequest) {
        // Never serialize request headers, bodies, or potentially sensitive query parameters.
        return { method: request.method, url: request.url.split('?')[0] ?? '/', remoteAddress: request.ip };
      },
    },
  };
}

export const httpOptions = {
  requestIdHeader: false,
  genReqId: () => randomUUID(),
  forceCloseConnections: 'idle',
  // Keep hooks active for draining requests, including IDs and safe 503 responses.
  return503OnClosing: false,
} as const;

const clientErrors: Record<number, [string, string]> = {
  400: ['BAD_REQUEST', 'Invalid request'],
  401: ['UNAUTHORIZED', 'Authentication required'],
  403: ['FORBIDDEN', 'Access denied'],
  404: ['NOT_FOUND', 'Route not found'],
  405: ['METHOD_NOT_ALLOWED', 'Method not allowed'],
  408: ['REQUEST_TIMEOUT', 'Request timed out'],
  409: ['CONFLICT', 'Request conflicts with the current state'],
  410: ['GONE', 'Resource no longer available'],
  413: ['PAYLOAD_TOO_LARGE', 'Request body is too large'],
  415: ['UNSUPPORTED_MEDIA_TYPE', 'Unsupported media type'],
  422: ['UNPROCESSABLE_ENTITY', 'Request could not be processed'],
  429: ['TOO_MANY_REQUESTS', 'Too many requests'],
};

// Shared HTTP conventions, not a process or infrastructure lifecycle framework.
export function configureHttp(app: FastifyInstance): () => boolean {
  let ready = false;
  let closing = false;
  app.addHook('onReady', async () => { ready = true; });
  app.addHook('preClose', async () => { ready = false; closing = true; });
  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Request-ID', request.id);
    if (closing) {
      const body: ErrorResponse = { error: {
        code: 'SERVICE_UNAVAILABLE', message: 'Service is shutting down', requestId: request.id,
      } };
      return reply.code(503).send(body);
    }
  });
  app.addHook('onSend', async (request, reply, payload) => {
    // Responses already in flight must not leave idle keep-alive sockets behind.
    if (closing && request.raw.httpVersionMajor === 1) reply.header('Connection', 'close');
    return payload;
  });
  app.setErrorHandler((error, request, reply) => {
    const validation = error instanceof Error && 'validation' in error && Array.isArray(error.validation);
    const status = validation ? 400 :
      error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : undefined;
    const isClientError = status !== undefined && Number.isInteger(status) && status >= 400 && status < 500;
    const statusCode = isClientError ? status : 500;
    let code: string;
    let message: string;
    if (validation) {
      code = 'VALIDATION_ERROR';
      message = 'Request validation failed';
    } else if (isClientError) {
      [code, message] = clientErrors[statusCode] ?? ['REQUEST_ERROR', 'Request could not be completed'];
    } else {
      code = 'INTERNAL_SERVER_ERROR';
      message = 'An unexpected error occurred';
      request.log.error({ err: error }, 'Unexpected request error');
    }
    const body: ErrorResponse = { error: { code, message, requestId: request.id } };
    reply.code(statusCode).send(body);
  });
  app.setNotFoundHandler((request, reply) => {
    const body: ErrorResponse = { error: { code: 'NOT_FOUND', message: 'Route not found', requestId: request.id } };
    reply.code(404).send(body);
  });
  return () => ready;
}
