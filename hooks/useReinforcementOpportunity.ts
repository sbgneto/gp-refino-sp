import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { ALLOCATIONS_QUERY_KEY } from './useAllocations';
import { EMPLOYEES_QUERY_KEY } from './useEmployees';

export const REINFORCEMENT_OPPORTUNITY_QUERY_KEY = ['reinforcement_opportunity'];
/** Chave-base de 1 elemento: a invalidação por Realtime em App.tsx:1111 usa KEY[0]. */
export const MY_OPPORTUNITIES_QUERY_KEY = ['my_reinforcement_opportunities'];

export interface ReinforcementOpportunity {
    messageId: string;
    sectorId: string;
    title: string;
    body: string | null;
    sentAt: string | null;
    date: string;
    shiftId: string;
    stationId: string;
    /** A vaga já foi preenchida por alguém. */
    ocupada: boolean;
    /** Divulgada sem `group`/`duration` — o registro sairia torto. */
    desatualizada: boolean;
    /** A supervisão retirou o anúncio: a vaga não está mais no ar. */
    anuncioRemovido: boolean;
    shiftName: string | null;
    duration: number | null;
    /** Fui eu quem assumiu. */
    assumidaPorMim: boolean;
}

/** Motivos de recusa devolvidos pela RPC, em texto para o usuário. */
export const ACCEPT_REASON_LABEL: Record<string, string> = {
    nao_autenticado: 'Sua sessão expirou. Entre novamente.',
    oportunidade_invalida: 'Esta oportunidade não existe mais.',
    oportunidade_sem_vaga: 'Esta oportunidade está sem os dados da vaga.',
    nao_convidado: 'Esta oportunidade não foi divulgada para você.',
    sem_vinculo_ativo: 'Seu acesso a este setor não está ativo.',
    data_passada: 'Esta data já passou.',
    vaga_ocupada: 'Alguém assumiu esta vaga antes de você.',
    ja_tem_reforco: 'Você já tem um reforço registrado nesta data.',
    ausente_na_data: 'Você está de férias ou ausente nesta data.',
    ja_escalado_no_turno: 'Você já está escalado neste turno.',
    oportunidade_desatualizada: 'Este aviso é anterior a uma correção do sistema. Peça à supervisão para divulgar a vaga novamente.',
    vaga_ocupada_por_mim: 'Você já assumiu este reforço.',
    anuncio_removido: 'Este anúncio foi removido pela supervisão e a vaga não está mais disponível.',
};

/**
 * Dados de uma oportunidade de reforço, para o empregado que a recebeu.
 *
 * Passa por RPC porque `push_messages` exige VIEW_PUSH_NOTIFICATIONS para
 * leitura direta — permissão que um empregado não tem. A RPC devolve só a vaga,
 * e só para quem consta como destinatário daquele envio.
 */
export function useReinforcementOpportunity(messageId: string | null) {
    return useQuery({
        queryKey: [...REINFORCEMENT_OPPORTUNITY_QUERY_KEY, messageId],
        queryFn: async (): Promise<ReinforcementOpportunity | null> => {
            if (!messageId) return null;

            const { data, error } = await supabase.rpc('get_reinforcement_opportunity', {
                p_message_id: messageId,
            });
            if (error) throw error;
            if (!data) return null;

            const d = data as any;
            return {
                messageId: d.message_id,
                sectorId: d.sector_id,
                title: d.title,
                body: d.body,
                sentAt: d.sent_at,
                date: d.date,
                shiftId: d.shift_id,
                stationId: d.station_id,
                ocupada: d.ocupada === true,
                desatualizada: d.desatualizada === true,
                anuncioRemovido: d.anuncio_removido === true,
                shiftName: d.shift_name ?? null,
                duration: d.duration ?? null,
                assumidaPorMim: d.assumida_por_mim === true,
            };
        },
        enabled: !!messageId,
        // Curto: a vaga pode ser preenchida por outra pessoa a qualquer momento.
        staleTime: 1000 * 5,
        retry: false,
    });
}

export interface AcceptResult {
    ok: boolean;
    reason?: string;
    /** Posição na fila de prioridade no instante do aceite (auditoria). */
    posicaoFila?: number;
    /** Empregado que divulgou a vaga, para avisá-lo do aceite. */
    divulgadoPorEmployeeId?: string | null;
    shiftName?: string | null;
    date?: string | null;
}

/**
 * Assume a vaga de reforço.
 *
 * Toda a validação e a trava de concorrência estão na RPC — o cliente não
 * decide nada. Duas pessoas tocando ao mesmo tempo: uma recebe `ok`, a outra
 * recebe `vaga_ocupada`.
 */
export function useAcceptReinforcementOpportunity(sectorId: string | undefined) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (messageId: string): Promise<AcceptResult> => {
            const { data, error } = await supabase.rpc('accept_reinforcement_opportunity', {
                p_message_id: messageId,
            });
            if (error) throw error;

            const d = (data || {}) as any;
            return {
                ok: d.ok === true,
                reason: d.reason,
                posicaoFila: d.posicao_fila,
                divulgadoPorEmployeeId: d.divulgado_por_employee_id ?? null,
                shiftName: d.shift_name ?? null,
                date: d.date ?? null,
            };
        },
        onSuccess: (_result, messageId) => {
            queryClient.invalidateQueries({ queryKey: [...REINFORCEMENT_OPPORTUNITY_QUERY_KEY, messageId] });
            // A escala e o histórico do empregado mudaram — o Realtime também
            // vai propagar, mas quem acabou de assumir precisa ver na hora.
            queryClient.invalidateQueries({ queryKey: [ALLOCATIONS_QUERY_KEY[0], sectorId] });
            queryClient.invalidateQueries({ queryKey: [EMPLOYEES_QUERY_KEY[0], sectorId] });
        },
    });
}

/** Uma oportunidade divulgada para o usuário atual, vista na Lista de Reforços. */
export interface MyOpportunity {
    messageId: string;
    date: string;
    shiftId: string;
    shiftName: string;
    stationId: string | null;
    group: string | null;
    duration: number | null;
    sentAt: string | null;
    assumidaPorMim: boolean;
    desatualizada: boolean;
}

/**
 * Oportunidades divulgadas para o usuário atual, ainda acionáveis.
 *
 * Traz as abertas e as que ele mesmo assumiu; some quando outra pessoa assume ou
 * a data passa. Passa por RPC porque `push_messages` exige VIEW_PUSH_NOTIFICATIONS
 * para leitura direta — permissão que um empregado não tem.
 */
export function useMyReinforcementOpportunities(sectorId: string | undefined) {
    return useQuery({
        queryKey: [...MY_OPPORTUNITIES_QUERY_KEY, sectorId],
        queryFn: async (): Promise<MyOpportunity[]> => {
            if (!sectorId) return [];

            const { data, error } = await supabase.rpc('list_my_reinforcement_opportunities', {
                p_sector_id: sectorId,
            });
            if (error) throw error;

            return (data as any[] || []).map(o => ({
                messageId: o.message_id,
                date: o.vaga_date,
                shiftId: o.shift_id,
                shiftName: o.shift_name,
                stationId: o.station_id,
                group: o.vaga_group,
                duration: o.duration,
                sentAt: o.sent_at,
                assumidaPorMim: o.assumida_por_mim === true,
                desatualizada: o.desatualizada === true,
            }));
        },
        enabled: !!sectorId,
        staleTime: 1000 * 30,
    });
}
