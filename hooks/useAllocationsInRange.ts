import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { toLocalISOString } from '../utils/dateUtils';
import { DailyAllocation, StopAllocation } from '../types';
import { todasAsPaginas } from '../utils/paginacaoPostgrest';

// As mesmas colunas de useAllocations.ts (conferidas no banco em 2026-09-24; a tabela usa shift_name, não há shift_id).
const ALLOCATION_COLUMNS = 'id, sector_id, date, shift_name, station_id, employee_id, status, position, details, created_at';

/**
 * Alocações de um intervalo fechado de datas, para relatório (tela Conformidade
 * Trabalhista). Não substitui `useAllocations`, que é a janela da escala.
 *
 * Paginado porque um mês do setor grande passa de 1000 linhas (um ano, ~10 mil),
 * e o PostgREST corta no teto sem avisar — o relatório sairia pela metade.
 *
 * A chave NÃO começa com `ALLOCATIONS_QUERY_KEY`: a escala grava a sua janela
 * (±45 dias da âncora) por cima de todas as entradas daquela raiz com
 * `setQueriesData`, e substituiria o mês por outra faixa sem erro nenhum.
 * Quem remove pela própria tela invalida esta chave (`App.tsx`); o resto
 * aparece no refetch (5 min / foco).
 */
export const ALLOCATIONS_RANGE_QUERY_KEY = ['allocations-faixa'];

/** Fatias de até um mês, para buscar um ano em paralelo em vez de ~10 páginas em série. */
const fatiasMensais = (inicio: string, fim: string): [string, string][] => {
  const out: [string, string][] = [];
  let atual = inicio;
  while (atual <= fim) {
    const d = new Date(atual + 'T00:00:00');
    const ultimo = toLocalISOString(new Date(d.getFullYear(), d.getMonth() + 1, 0));
    const ate = ultimo < fim ? ultimo : fim;
    out.push([atual, ate]);
    const prox = new Date(ate + 'T00:00:00');
    prox.setDate(prox.getDate() + 1);
    atual = toLocalISOString(prox);
  }
  return out;
};

const diaSeguinte = (iso: string): string => {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + 1);
  return toLocalISOString(d);
};

/**
 * Alocações de parada do setor no intervalo, PAGINADAS (o PostgREST corta em
 * 1000 sem erro — num ano de parada grande, o 7º dia e a HE sairiam menores do
 * que são). Diferente de `stopService.fetchAllocationsBySectorInRange`, que
 * também pagina, esta propaga o erro em vez de devolver vazio, e não traz as
 * colunas de transporte.
 */
async function buscarParadas(sectorId: string, inicio: string, fim: string): Promise<StopAllocation[]> {
  const { data: paradas, error } = await supabase.from('maintenance_stops').select('id').eq('sector_id', sectorId);
  if (error) throw error;
  const stopIds = (paradas || []).map(p => p.id);
  if (stopIds.length === 0) return [];

  const linhas = await todasAsPaginas<any>((de, ate) => supabase
    .from('stop_allocations')
    .select('id, stop_id, sector_id, stage_id, date, shift_id, station_id, employee_id, status, position')
    .in('stop_id', stopIds)
    .gte('date', inicio)
    .lt('date', diaSeguinte(fim)) // `date` pode vir com hora
    .order('date', { ascending: true })
    .order('id', { ascending: true })
    .range(de, ate));

  return linhas.map(a => ({
    id: a.id,
    stopId: a.stop_id,
    sectorId: a.sector_id,
    stageId: a.stage_id,
    // Data sem hora: o índice de `getWorkPeriodsOnDate` casa por `YYYY-MM-DD`.
    date: a.date ? a.date.split('T')[0].split(' ')[0] : '',
    shiftId: a.shift_id,
    stationId: a.station_id,
    employeeId: a.employee_id,
    status: a.status,
    position: a.position,
  }));
}

/**
 * A busca do `useAllocationsInRange`, fora do hook, para quem precisa da faixa
 * uma vez só e sem cache (a inicialização mensal automática).
 */
export async function buscarAlocacoesNaFaixa(sectorId: string, inicio: string, fim: string): Promise<{ daily: DailyAllocation[]; stop: StopAllocation[] }> {
  const [fatias, stop] = await Promise.all([
    Promise.all(fatiasMensais(inicio, fim).map(([de, ate]) => todasAsPaginas<any>((i, j) => supabase
      .from('daily_allocations')
      .select(ALLOCATION_COLUMNS)
      .eq('sector_id', sectorId)
      .gte('date', de)
      .lte('date', ate)
      .order('date', { ascending: true })
      .order('id', { ascending: true }) // desempate estável entre páginas
      .range(i, j)))),
    buscarParadas(sectorId, inicio, fim),
  ]);

  return {
    daily: fatias.flat().map(a => ({
      id: a.id,
      sectorId: a.sector_id,
      date: a.date ? a.date.split('T')[0].split(' ')[0] : '',
      shiftId: a.shift_name || '',
      stationId: a.station_id,
      employeeId: a.employee_id,
      status: a.status,
      position: a.position,
      details: a.details,
      createdAt: a.created_at,
    })),
    stop,
  };
}

export function useAllocationsInRange(sectorId: string | undefined, inicio: string, fim: string) {
  return useQuery({
    queryKey: [...ALLOCATIONS_RANGE_QUERY_KEY, sectorId, inicio, fim],
    queryFn: async (): Promise<{ daily: DailyAllocation[]; stop: StopAllocation[] }> => {
      if (!sectorId) return { daily: [], stop: [] };
      return buscarAlocacoesNaFaixa(sectorId, inicio, fim);
    },
    enabled: !!sectorId && !!inicio && !!fim,
    staleTime: 1000 * 60 * 5,
    placeholderData: keepPreviousData,
  });
}
