import { useQuery } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { DailyAllocation, Employee } from '../types';
import { getSectorSystemIds } from '../data';
import { todasAsPaginas } from '../utils/paginacaoPostgrest';
import { getTodayLocal } from '../utils/dateUtils';

// As mesmas colunas de useAllocations.ts (a tabela usa shift_name, não há shift_id).
const ALLOCATION_COLUMNS = 'id, sector_id, date, shift_name, station_id, employee_id, status, position, details, created_at';

/**
 * Raiz da chave. NÃO começa com `ALLOCATIONS_QUERY_KEY`: a escala grava a sua
 * janela por cima de todas as entradas daquela raiz com `setQueriesData`, e
 * trocaria o histórico por ±45 dias sem erro nenhum.
 */
export const TRAINING_ALLOCATIONS_QUERY_KEY = ['alocacoes-treinamento'];

/** Início do treinamento mais antigo entre os empregados (ou hoje, sem nenhum). */
export const inicioDoTreinamentoMaisAntigo = (employees: (Employee | null | undefined)[]): string => {
    let desde = getTodayLocal();
    for (const emp of employees) {
        for (const r of emp?.history?.records || []) {
            if (r.type === 'TREINAMENTO' && r.startDate && r.startDate < desde) desde = r.startDate;
        }
    }
    return desde;
};

/**
 * Alocações em TREINAMENTO e TREINAMENTO ADM desde `desde`, sem teto de data à
 * frente — o histórico inteiro que o progresso do treinamento soma.
 *
 * Existe porque a janela de `useAllocations` (±45 dias da âncora) não alcança
 * o começo de um treinamento de meses: o perfil somava só os últimos 45 dias e
 * mostrava 468h onde as Estatísticas mostravam 629h. Paginado porque o
 * PostgREST corta em 1000 linhas sem erro, e o setor grande passa disso.
 *
 * Com `employeeId`, só desse empregado (perfil, histórico); sem, o setor
 * inteiro (aba Treinamentos das Estatísticas).
 */
export function useTrainingAllocations(sectorId: string | undefined, desde: string, employeeId?: string) {
    return useQuery({
        queryKey: [...TRAINING_ALLOCATIONS_QUERY_KEY, sectorId, desde, employeeId ?? null],
        queryFn: async (): Promise<DailyAllocation[]> => {
            if (!sectorId) return [];
            const sysIds = getSectorSystemIds(sectorId);
            const linhas = await todasAsPaginas<any>((de, ate) => {
                let q = supabase
                    .from('daily_allocations')
                    .select(ALLOCATION_COLUMNS)
                    .eq('sector_id', sectorId)
                    .in('station_id', [sysIds.STATION_TRAINING, sysIds.STATION_ADM_TRAINING])
                    .gte('date', desde);
                if (employeeId) q = q.eq('employee_id', employeeId);
                return q
                    .order('date', { ascending: true })
                    .order('id', { ascending: true }) // desempate estável entre páginas
                    .range(de, ate);
            });
            return linhas.map(a => ({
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
            }));
        },
        enabled: !!sectorId && !!desde,
        staleTime: 1000 * 60 * 5,
    });
}
