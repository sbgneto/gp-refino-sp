import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { stopService } from '../services/StopService';
import { MaintenanceStop } from '../types';

export const STOPS_QUERY_KEY = ['stops'];

export function useStops(sectorId: string | undefined) {
  return useQuery({
    queryKey: [...STOPS_QUERY_KEY, sectorId],
    queryFn: async () => {
      if (!sectorId) return [];
      return await stopService.fetchStops(sectorId);
    },
    enabled: !!sectorId,
    // Tabelas de parada são invalidadas ativamente via Realtime — sem necessidade
    // de refetch passivo agressivo ao remontar a view.
    staleTime: 1000 * 60 * 10,
    placeholderData: keepPreviousData,
  });
}
