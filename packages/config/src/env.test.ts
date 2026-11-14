import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { httpEnvironmentShape, loadEnvironment, validateEnvironment, z } from './env.js';

const schema = z.object(httpEnvironmentShape(3001));

describe('environment configuration', () => {
  it('supplies defaults and parses numeric ports', () => {
    expect(validateEnvironment(schema, {})).toEqual({
      NODE_ENV: 'development', PORT: 3001, HOST: '0.0.0.0', LOG_LEVEL: 'info',
    });
    expect(validateEnvironment(schema, { PORT: '65535', NODE_ENV: 'production', LOG_LEVEL: 'silent' }).PORT).toBe(65535);
  });

  it('rejects invalid enum, host, and port values without disclosing input', () => {
    for (const values of [
      { PORT: '0' }, { PORT: '-1' }, { PORT: '65536' }, { PORT: '1.5' }, { PORT: '' },
      { PORT: 'Infinity' }, { PORT: 'secret-port' }, { NODE_ENV: 'secret-environment' },
      { LOG_LEVEL: 'secret-level' }, { HOST: ' ' },
    ]) {
      expect(() => validateEnvironment(schema, values)).toThrow('Invalid environment configuration');
      try {
        validateEnvironment(schema, values);
      } catch (error) {
        expect((error as Error).message).not.toContain('secret-');
      }
    }
  });

  it('loads absolute file URLs with local-file and process override precedence', () => {
    const dir = mkdtempSync(join(tmpdir(), 'url-env-'));
    try {
      const root = pathToFileURL(join(dir, 'root.env'));
      const local = pathToFileURL(join(dir, 'local.env'));
      writeFileSync(root, 'PORT=3001\nLOG_LEVEL=info\n');
      writeFileSync(local, 'PORT=4321\nHOST=127.0.0.1\n');
      const values = loadEnvironment([root, local, pathToFileURL(join(dir, 'missing.env'))], { LOG_LEVEL: 'debug' });
      expect(values).toEqual({ PORT: '4321', HOST: '127.0.0.1', LOG_LEVEL: 'debug' });
      expect(loadEnvironment([root, local], { PORT: '5432' }).PORT).toBe('5432');
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
