import { readFile } from 'node:fs/promises';
import { loadEnvironment, validateEnvironment, z } from '@repo/config/env';
import { clickhouse, clickhouseEnvironmentShape } from './clickhouse.js';

try {
  const env = validateEnvironment(z.object(clickhouseEnvironmentShape), loadEnvironment([new URL('../.env', import.meta.url)]));
  // Connect to the always-existing default database while provisioning a new target.
  clickhouse.initialize({ ...env, CLICKHOUSE_DATABASE: 'default' });
  const sql = await readFile(process.argv[2] ?? new URL('../../../infra/clickhouse/init.sql', import.meta.url), 'utf8');
  for (const query of sql.split(';').map(value => value.trim()).filter(Boolean)) await clickhouse.command(query, env.CLICKHOUSE_DATABASE);
  await clickhouse.close();
  clickhouse.initialize(env); await clickhouse.verify();
  console.info('ClickHouse analytics schema initialized; existing data preserved');
} catch {
  console.error('ClickHouse initialization failed; check configuration, SQL path, permissions and connectivity'); process.exitCode = 1;
} finally { await clickhouse.close().catch(() => { process.exitCode = 1; }); }
