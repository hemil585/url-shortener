import { z } from './env.js';
export const sessionEnvironmentShape = {
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  SESSION_ORIGIN: z.url().refine(value => {
    const url = new URL(value);
    return !url.username && !url.password && !url.search && !url.hash && url.pathname === '/' &&
      (url.protocol === 'https:' || url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  }, 'Session origin must use HTTPS, except loopback HTTP development').transform(value => new URL(value).origin).default('http://localhost:3000'),
};
