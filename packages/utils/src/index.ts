import type { HealthResponse, ServiceName } from '@repo/types';

export function createHealthResponse(service: ServiceName): HealthResponse {
  return { status: 'ok', service, timestamp: new Date().toISOString() };
}
