import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { ShiftCycle } from '../types';

export const SHIFT_CYCLES_QUERY_KEY = ['shift_cycles'];

export function useShiftCycles(sectorId: string | undefined) {
  return useQuery({
    queryKey: [...SHIFT_CYCLES_QUERY_KEY, sectorId],
    staleTime: 15 * 60 * 1000,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<ShiftCycle[]> => {
      if (!sectorId) return [];

      const { data, error } = await supabase
        .from('shift_cycles')
        .select('*')
        .eq('sector_id', sectorId);

      if (error) throw error;
      if (!data) return [];

      return data.map(d => ({
        id: d.id,
        sectorId: d.sector_id,
        baseDate: d.base_date,
        cycleLength: d.cycle_length,
        hasReinforcement: d.has_reinforcement,
        matrix: d.matrix,
        reinforcementMatrix: d.reinforcement_matrix,
        effectiveFrom: d.effective_from,
        effectiveUntil: d.effective_until,
        createdAt: d.created_at,
        createdBy: d.created_by,
        comment: d.comment,
        groups: d.groups,
        shiftsConfig: d.shifts_config
      }));
    },
    enabled: !!sectorId,
    placeholderData: keepPreviousData,
  });
}
