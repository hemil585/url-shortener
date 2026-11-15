import { loadEnvironment, validateEnvironment, z } from '@repo/config/env';
import { mongoDBEnvironmentShape, validMongoDBPool } from '@repo/config/mongodb';
import { mongodb } from './mongodb.js';
import { initializeIndexes } from './indexes.js';
import { initializeCounter } from './models/counter.js';

try {
  const schema = z.object({
    // Explicit environment selection is required for this one-off command.
    NODE_ENV: z.enum(['development', 'test', 'production']),
    ...mongoDBEnvironmentShape,
  }).refine(validMongoDBPool, { path: ['MONGODB_MIN_POOL_SIZE'], message: 'Invalid pool sizes' });
  const env = validateEnvironment(schema, loadEnvironment([new URL('../.env', import.meta.url)]));
  mongodb.initialize(env);
  await mongodb.connect();
  await initializeIndexes(mongodb.getConnection());
  await initializeCounter(mongodb.getConnection());
  console.info(JSON.stringify({ message: 'MongoDB indexes and URL counter initialized', environment: env.NODE_ENV }));
} catch (error) {
  // Driver and index errors may include connection details or application data.
  console.error(JSON.stringify({ message: error instanceof Error && error.message.startsWith('Invalid environment configuration:') ? error.message : 'MongoDB initialization failed; check configuration, connectivity, permissions, and existing index data' }));
  process.exitCode = 1;
} finally {
  try {
    await mongodb.disconnect();
  } catch {
    console.error(JSON.stringify({ message: 'MongoDB disconnect failed' }));
    process.exitCode = 1;
  }
}
