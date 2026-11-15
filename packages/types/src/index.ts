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

export interface CreateUrlResponse {
  id: string;
  shortCode: string;
  shortUrl: string;
  longUrl: string;
  createdAt: string;
  expiresAt: string | null;
  isCustomAlias: boolean;
}

export interface UrlMapping {
  longUrl: string;
  expiresAt: string | null;
  isActive: boolean;
}
