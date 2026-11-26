import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { DailyAllocation, ShiftSwapRequest } from '../types';
import { mensagemDoMotivo } from '../utils/shiftSwapUtils';

/**
 * Pedidos de permuta do setor (`shift_swap_requests`).
 *
 * Leitura direta (RLS: membro ativo do setor); escrita só por RPC, que valida
 * quem pede e a transição de estado — ver `sql/archive/migration_shift_swap_requests.sql`.
 * Sem Realtime: outro cliente vê a mudança no refetch (intervalo / foco).
 */
export const SHIFT_SWAP_QUERY_KEY = ['shiftSwapRequests'];

const COLUNAS = [
    'id', 'sector_id', 'date', 'shift_id', 'station_id', 'position',
    'origem_employee_id', 'substituto_employee_id', 'status', 'motivo',
    'resposta_colega_em', 'decidido_por_nome', 'decidido_em', 'observacao_decisao', 'created_at',
].join(', ');

const mapear = (r: any): ShiftSwapRequest => ({
    id: r.id,
    sectorId: r.sector_id,
    date: r.date,
    shiftId: r.shift_id,
    stationId: r.station_id,
    position: r.position ?? 0,
    origemEmployeeId: r.origem_employee_id,
    substitutoEmployeeId: r.substituto_employee_id,
    status: r.status,
    motivo: r.motivo,
    respostaColegaEm: r.resposta_colega_em,
    decididoPorNome: r.decidido_por_nome,
    decididoEm: r.decidido_em,
    observacaoDecisao: r.observacao_decisao,
    createdAt: r.created_at,
});

/**
 * Pedidos com data a partir de `desde`. Janela limitada de propósito: o
 * histórico antigo não serve a nenhuma das duas telas, e a tabela só cresce.
 */
export function useShiftSwapRequests(sectorId: string | undefined, desde: string) {
    return useQuery({
        queryKey: [...SHIFT_SWAP_QUERY_KEY, sectorId, desde],
        queryFn: async (): Promise<ShiftSwapRequest[]> => {
            const { data, error } = await supabase
                .from('shift_swap_requests')
                .select(COLUNAS)
                .eq('sector_id', sectorId!)
                .gte('date', desde)
                .order('date', { ascending: true })
                .limit(1000);
            if (error) throw error;
            return (data || []).map(mapear);
        },
        enabled: !!sectorId,
        staleTime: 60_000,
        refetchInterval: 5 * 60_000,
    });
}

/**
 * Alocações da própria pessoa entre `desde` e `ate` — só para oferecer os
 * turnos que ela pode trocar. A janela da Escala (âncora ±15 dias) não cobre
 * necessariamente o limite de dias futuros do reforço, por isso a consulta é
 * própria, estreita (uma pessoa) e limitada nas duas pontas.
 */
export function useMinhasAlocacoesFuturas(sectorId: string | undefined, employeeId: string | undefined, desde: string, ate: string) {
    return useQuery({
        queryKey: ['minhasAlocacoesFuturas', sectorId, employeeId, desde, ate],
        queryFn: async (): Promise<DailyAllocation[]> => {
            const { data, error } = await supabase
                .from('daily_allocations')
                .select('id, sector_id, date, shift_name, station_id, employee_id, status, position')
                .eq('sector_id', sectorId!)
                .eq('employee_id', employeeId!)
                .gte('date', desde)
                .lte('date', ate)
                .order('date', { ascending: true });
            if (error) throw error;
            return (data || []).map((a: any) => ({
                id: a.id,
                sectorId: a.sector_id,
                date: String(a.date).split('T')[0],
                shiftId: a.shift_name || '',
                stationId: a.station_id,
                employeeId: a.employee_id,
                status: a.status,
                position: a.position ?? 0,
            }));
        },
        enabled: !!sectorId && !!employeeId,
        staleTime: 60_000,
    });
}

/**
 * employee_ids com conta ATIVA no setor — só quem tem conta consegue aceitar
 * um pedido. `sector_members` é legível por membro ativo (policy de SELECT).
 */
export function useEmpregadosComConta(sectorId: string | undefined) {
    return useQuery({
        queryKey: ['empregadosComConta', sectorId],
        queryFn: async (): Promise<Set<string>> => {
            const { data, error } = await supabase
                .from('sector_members')
                .select('employee_id')
                .eq('sector_id', sectorId!)
                .eq('status', 'ACTIVE')
                .not('employee_id', 'is', null);
            if (error) throw error;
            return new Set((data || []).map((m: any) => m.employee_id as string));
        },
        enabled: !!sectorId,
        staleTime: 5 * 60_000,
    });
}

/** Resposta das RPCs: `{ ok, reason?, id? }`. `ok: false` vira erro com mensagem legível. */
async function chamar(fn: string, args: Record<string, unknown>): Promise<{ id?: string }> {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) throw error;
    const r = (data || {}) as { ok?: boolean; reason?: string; id?: string };
    if (!r.ok) {
        const erro = new Error(mensagemDoMotivo(r.reason));
        (erro as any).reason = r.reason;
        throw erro;
    }
    return { id: r.id };
}

export function useShiftSwapMutations(sectorId: string | undefined) {
    const queryClient = useQueryClient();
    const invalidar = () => queryClient.invalidateQueries({ queryKey: [...SHIFT_SWAP_QUERY_KEY, sectorId] });

    const solicitar = useMutation({
        mutationFn: (p: { date: string; shiftId: string; stationId: string; substitutoEmployeeId: string; motivo?: string }) =>
            chamar('solicitar_permuta', {
                p_sector_id: sectorId,
                p_date: p.date,
                p_shift_id: p.shiftId,
                p_station_id: p.stationId,
                p_substituto_employee_id: p.substitutoEmployeeId,
                p_motivo: p.motivo || null,
            }),
        onSettled: invalidar,
    });

    const responder = useMutation({
        mutationFn: (p: { id: string; aceitar: boolean }) =>
            chamar('responder_permuta', { p_request_id: p.id, p_aceitar: p.aceitar }),
        onSettled: invalidar,
    });

    const cancelar = useMutation({
        mutationFn: (id: string) => chamar('cancelar_permuta', { p_request_id: id }),
        onSettled: invalidar,
    });

    const decidir = useMutation({
        mutationFn: (p: { id: string; aprovar: boolean; observacao?: string }) =>
            chamar('decidir_permuta', { p_request_id: p.id, p_aprovar: p.aprovar, p_observacao: p.observacao || null }),
        onSettled: invalidar,
    });

    return { solicitar, responder, cancelar, decidir };
}
