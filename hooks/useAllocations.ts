import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { stopService } from '../services/StopService';
import { DailyAllocation } from '../types';
import { toLocalISOString } from '../utils/dateUtils';
import { todasAsPaginas } from '../utils/paginacaoPostgrest';

export const ALLOCATIONS_QUERY_KEY = ['allocations'];

export function useAllocations(sectorId: string | undefined, anchorDate: Date) {
  const bucketKey = toLocalISOString(anchorDate);

  return useQuery({
    queryKey: [...ALLOCATIONS_QUERY_KEY, sectorId, bucketKey],
    queryFn: async () => {
      if (!sectorId) return { daily: [], stop: [] };

      // Passado: 45 dias (streak olha até 40 dias atrás, margem de 5 dias)
      // Futuro: 45 dias (cobre ~6 semanas de planejamento)
      const startWindow = new Date(anchorDate);
      startWindow.setDate(anchorDate.getDate() - 45);

      const endWindow = new Date(anchorDate);
      endWindow.setDate(anchorDate.getDate() + 45);

      const startStr = toLocalISOString(startWindow);
      const endStr = toLocalISOString(endWindow);
      const anchorStr = toLocalISOString(anchorDate);

      // --- PAGINAÇÃO (TETO DE 1000 LINHAS DO POSTGREST) ---
      // O PostgREST corta cada resposta em 1000 linhas SEM erro — um `.limit(2000)`
      // é ignorado. No setor grande a janela passa disso dos dois lados (DC:
      // ~1250 linhas no passado e ~1250 no futuro), e o corte por `date` sem
      // desempate deixava o último dia carregado pela metade, com um conjunto de
      // pessoas diferente a cada busca: 7º dia, interstício e alocação automática
      // liam turnos vazios que não estavam vazios. Passado e futuro seguem em
      // paralelo, cada um paginado com ordenação total (`date`, `id`).

      // Colunas conforme sql/DATABASE_SCHEMA.md (a tabela usa shift_name; não há shift_id)
      const ALLOCATION_COLUMNS = 'id, sector_id, date, shift_name, station_id, employee_id, status, position, details, created_at';

      const buscarFaixa = (filtrar: (q: any) => any) => todasAsPaginas<any>((de, ate) =>
        filtrar(supabase
          .from('daily_allocations')
          .select(ALLOCATION_COLUMNS)
          .eq('sector_id', sectorId))
          .order('date', { ascending: true })
          .order('id', { ascending: true })
          .range(de, ate));

      // 1. Passado (até ontem) e 2. Presente/Futuro (de hoje em diante)
      const pastPromise = buscarFaixa(q => q.gte('date', startStr).lt('date', anchorStr));
      const futurePromise = buscarFaixa(q => q.gte('date', anchorStr).lte('date', endStr));

      // 3. Busca alocações de parada (paginada no próprio serviço)
      const stopPromise = stopService.fetchAllocationsBySectorInRange(sectorId, startStr, endStr);

      const [pastData, futureData, stopAllocData] = await Promise.all([pastPromise, futurePromise, stopPromise]);

      const combinedData = [...pastData, ...futureData];

      const dailyMapped: DailyAllocation[] = combinedData.map(a => ({
        id: a.id,
        sectorId: a.sector_id,
        date: a.date ? a.date.split('T')[0].split(' ')[0] : '',
        shiftId: a.shift_name || '', // a tabela não possui coluna shift_id (ver sql/DATABASE_SCHEMA.md)
        stationId: a.station_id,
        employeeId: a.employee_id,
        status: a.status,
        position: a.position,
        details: a.details,
        createdAt: a.created_at
      }));

      return {
        daily: dailyMapped,
        stop: stopAllocData || []
      };
    },
    enabled: !!sectorId,
    // Mudanças chegam via Realtime/broadcast (invalidação ou atualização cirúrgica);
    // staleTime alto evita re-baixar a janela de ±45 dias ao navegar entre views.
    staleTime: 1000 * 60 * 15,
    gcTime: 1000 * 60 * 60,
    placeholderData: keepPreviousData,
  });
}
