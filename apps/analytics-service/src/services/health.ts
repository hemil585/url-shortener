import type { HealthResponse } from '@repo/types';
import { createHealthResponse } from '@repo/utils';

export function getHealth(): HealthResponse {
  return createHealthResponse('analytics-service');
}
