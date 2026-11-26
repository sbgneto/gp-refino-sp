import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { ReinforcementApplication } from '../types';
import { mensagemDoMotivoCandidatura } from '../utils/candidaturaReforco';
import { logger } from '../utils/logger';

/**
 * Candidaturas a vaga de reforço do setor (`reinforcement_applications`).
 *
 * Leitura direta (RLS: membro ativo do setor); escrita só por RPC — ver
 * `sql/archive/migration_reinforcement_applications.sql`. Sem Realtime: outro cliente
 * vê a mudança no refetch (intervalo / foco), como os pedidos de permuta.
 */
export const REINFORCEMENT_APPLICATIONS_QUERY_KEY = ['reinforcementApplications'];

const COLUNAS = [
    'id', 'sector_id', 'date', 'shift_id', 'employee_id', 'status', 'observacao',
    'decidido_por_nome', 'decidido_em', 'observacao_decisao', 'created_at',
].join(', ');

const mapear = (r: any): ReinforcementApplication => ({
    id: r.id,
    sectorId: r.sector_id,
    date: String(r.date).split('T')[0],
    shiftId: r.shift_id,
    employeeId: r.employee_id,
    status: r.status,
    observacao: r.observacao,
    decididoPorNome: r.decidido_por_nome,
    decididoEm: r.decidido_em,
    observacaoDecisao: r.observacao_decisao,
    createdAt: r.created_at,
});

/**
 * Candidaturas com data a partir de `desde`. A janela é limitada (o prazo de
 * reforço é de dias, não meses), e o teto de 1000 linhas do PostgREST está
 * longe: são poucas candidaturas por vaga.
 */
export function useReinforcementApplications(sectorId: string | undefined, desde: string) {
    return useQuery({
        queryKey: [...REINFORCEMENT_APPLICATIONS_QUERY_KEY, sectorId, desde],
        queryFn: async (): Promise<ReinforcementApplication[]> => {
            const { data, error } = await supabase
                .from('reinforcement_applications')
                .select(COLUNAS)
                .eq('sector_id', sectorId!)
                .gte('date', desde)
                // Cancelar e se candidatar de novo cria linha nova: as canceladas
                // são as únicas sem limite natural, e nenhuma tela as mostra.
                .neq('status', 'CANCELADA')
                .order('date', { ascending: true })
                .order('created_at', { ascending: true })
                .limit(1000);
            if (error) throw error;
            if ((data || []).length >= 1000) {
                logger.warn('Candidaturas a reforço cortadas no teto de 1000 linhas do PostgREST', { operation: 'useReinforcementApplications' });
            }
            return (data || []).map(mapear);
        },
        enabled: !!sectorId,
        staleTime: 60_000,
        refetchInterval: 5 * 60_000,
        // Antes da migração a tabela não existe: lista vazia, sem insistir.
        retry: false,
    });
}

/** Resposta das RPCs: `{ ok, reason?, id? }`. `ok: false` vira erro com mensagem legível. */
async function chamar(fn: string, args: Record<string, unknown>): Promise<{ id?: string }> {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) throw error;
    const r = (data || {}) as { ok?: boolean; reason?: string; id?: string };
    if (!r.ok) {
        const erro = new Error(mensagemDoMotivoCandidatura(r.reason));
        (erro as any).reason = r.reason;
        throw erro;
    }
    return { id: r.id };
}

export function useReinforcementApplicationMutations(sectorId: string | undefined) {
    const queryClient = useQueryClient();
    const invalidar = () => queryClient.invalidateQueries({ queryKey: [...REINFORCEMENT_APPLICATIONS_QUERY_KEY, sectorId] });

    const candidatar = useMutation({
        mutationFn: (p: { date: string; shiftId: string; postos: string[]; observacao?: string }) =>
            chamar('candidatar_reforco', {
                p_sector_id: sectorId,
                p_date: p.date,
                p_shift_id: p.shiftId,
                p_postos: p.postos,
                p_observacao: p.observacao || null,
            }),
        onSettled: invalidar,
    });

    const cancelar = useMutation({
        mutationFn: (id: string) => chamar('cancelar_candidatura', { p_application_id: id }),
        onSettled: invalidar,
    });

    const decidir = useMutation({
        mutationFn: (p: { id: string; aprovar: boolean; observacao?: string }) =>
            chamar('decidir_candidatura', { p_application_id: p.id, p_aprovar: p.aprovar, p_observacao: p.observacao || null }),
        onSettled: invalidar,
    });

    return { candidatar, cancelar, decidir };
}

/**
 * A Lista de Reforços não autoriza (o `handleAssignReinforcement` dela não passa
 * pelas regras trabalhistas): o 🙋🏽 do card leva à Escala Diária com o modal
 * de candidaturas aberto naquela vaga. O pedido atravessa a troca de tela por
 * `sessionStorage`; sem ele (aba privada), a Escala abre sem o modal.
 */
const CHAVE_ABRIR_CANDIDATURAS = 'gp-abrir-candidaturas';

export const pedirAberturaDasCandidaturas = (chave: string): void => {
    try { sessionStorage.setItem(CHAVE_ABRIR_CANDIDATURAS, chave); } catch { /* sem storage */ }
};

/** Lê e apaga o pedido (abre uma vez só). */
export const consumirPedidoDeAbertura = (): string | null => {
    try {
        const v = sessionStorage.getItem(CHAVE_ABRIR_CANDIDATURAS);
        if (v) sessionStorage.removeItem(CHAVE_ABRIR_CANDIDATURAS);
        return v;
    } catch {
        return null;
    }
};
