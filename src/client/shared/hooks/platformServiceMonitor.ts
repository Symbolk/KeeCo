import { useQuery } from '@tanstack/react-query';
import { apiQuery, type ApiError } from '../api';

interface ServiceMonitor {
  node: { name: string };
  generatedAt: string;
  services: {
    id: string;
    name: string;
    type: string;
    status: string;
    fields: Record<string, string | number>;
  }[];
  monitoring: { available: boolean; reason: string };
}

export function usePlatformServiceMonitor(options?: { refetchInterval?: number }) {
  return useQuery<ServiceMonitor, ApiError>({
    queryKey: ['platform', 'service-monitor'],
    queryFn: () => apiQuery<ServiceMonitor>('/api/center/v1/ops/service-monitor'),
    retry: false,
    ...options
  });
}
