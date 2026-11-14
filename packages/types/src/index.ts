export type ServiceName =
  'redirect-service' | 'code-generation-service' | 'analytics-service';

export interface HealthResponse {
  status: 'ok';
  service: ServiceName;
  timestamp: string;
}

export interface ErrorResponse {
  error: { code: string; message: string; requestId: string };
}
