import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { WorkStationWithConfig, WorkStationConfig } from '../types';
import { getSectorSystemIds } from '../data';
import { toLocalISOString } from '../utils/dateUtils';

export const WORKSTATIONS_QUERY_KEY = ['workstations'];

export function useWorkStations(sectorId: string | undefined) {
  return useQuery({
    queryKey: [...WORKSTATIONS_QUERY_KEY, sectorId],
    queryFn: async () => {
      if (!sectorId) return { shift: [], admin: [], configs: [] };

      const [resStations, resConfigs] = await Promise.all([
        // A view work_stations_with_current_config não está versionada em sql/ —
        // manter '*' para não depender de colunas que podem variar entre ambientes.
        supabase.from('work_stations_with_current_config').select('*').eq('sector_id', sectorId).order('position', { ascending: true }),
        // Colunas conforme sql/DATABASE_SCHEMA.md
        supabase.from('work_station_configs')
          .select('id, work_station_id, sector_id, effective_from, effective_until, min_operators, required_experience_years, training_duration_hours, created_at, created_by, comment')
          .eq('sector_id', sectorId)
      ]);

      if (resStations.error) throw resStations.error;
      if (resConfigs.error) throw resConfigs.error;

      const sectorSystemIds = getSectorSystemIds(sectorId);
      const allSystemIds = Object.values(sectorSystemIds);
      const today = toLocalISOString(new Date());

      const allStations: WorkStationWithConfig[] = (resStations.data || []).map(d => {
        let trainingHours = d.training_duration_hours;
        if (trainingHours === undefined || trainingHours === null) {
          const currentConfig = (resConfigs.data || []).find(c =>
            c.work_station_id === d.id &&
            c.effective_from <= today &&
            (!c.effective_until || c.effective_until >= today)
          );
          if (currentConfig) {
            trainingHours = currentConfig.training_duration_hours;
          }
        }

        return {
          id: d.id,
          sectorId: d.sector_id,
          name: d.name,
          type: d.type,
          position: d.position,
          startDate: d.start_date ?? undefined,
          endDate: d.end_date ?? undefined,
          minOperators: d.min_operators,
          requiredExperienceYears: d.required_experience_years,
          trainingDurationHours: trainingHours
        };
      });

      const configs: WorkStationConfig[] = (resConfigs.data || []).map(d => ({
        id: d.id,
        workStationId: d.work_station_id,
        sectorId: d.sector_id,
        effectiveFrom: d.effective_from,
        effectiveUntil: d.effective_until,
        minOperators: d.min_operators,
        requiredExperienceYears: d.required_experience_years,
        trainingDurationHours: d.training_duration_hours,
        createdAt: d.created_at,
        createdBy: d.created_by,
        comment: d.comment
      }));

      return {
        shift: allStations.filter(s => s.type === 'SHIFT' && !allSystemIds.includes(s.id)).sort((a, b) => (a.position || 0) - (b.position || 0)),
        admin: allStations.filter(s => s.type === 'ADMIN' && !allSystemIds.includes(s.id)).sort((a, b) => (a.position || 0) - (b.position || 0)),
        configs
      };
    },
    enabled: !!sectorId,
    // work_stations/work_station_configs são invalidados via Realtime;
    // staleTime alto evita refetch a cada troca de view.
    staleTime: 1000 * 60 * 15,
    placeholderData: keepPreviousData,
  });
}
