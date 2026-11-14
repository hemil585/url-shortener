import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { z } from 'zod';

export { z };
export type Environment = Record<string, string | undefined>;

export function httpEnvironmentShape(defaultPort: number) {
  return {
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(defaultPort),
    HOST: z.string().trim().min(1).default('0.0.0.0'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  };
}

// Files are applied in order; process settings always take precedence.
// Callers provide URLs relative to import.meta.url, never process.cwd().
export function loadEnvironment(files: URL[], overrides: Environment = process.env): Environment {
  const values: Environment = {};
  for (const file of files) {
    try {
      Object.assign(values, parseEnv(readFileSync(file, 'utf8')));
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue;
      // Do not include file contents or credentials in startup errors.
      throw new Error('Unable to load an environment file');
    }
  }
  return { ...values, ...overrides };
}

export function validateEnvironment<T extends z.ZodType>(schema: T, values: Environment): z.output<T> {
  const result = schema.safeParse(values);
  if (!result.success) {
    // Zod messages and input values can contain secrets; report field names and reasons only.
    const issues = result.error.issues.map(issue =>
      `${issue.path.join('.') || 'environment'} (${issue.code.replaceAll('_', ' ')})`,
    );
    throw new Error(`Invalid environment configuration: ${issues.join(', ')}`);
  }
  return result.data;
}
