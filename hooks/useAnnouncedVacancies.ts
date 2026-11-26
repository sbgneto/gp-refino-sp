import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { MY_OPPORTUNITIES_QUERY_KEY } from './useReinforcementOpportunity';

/** Chave-base de 1 elemento: a invalidação por Realtime em App.tsx:1111 usa KEY[0]. */
export const ANNOUNCED_VACANCIES_QUERY_KEY = ['announced_vacancies'];

/** Uma vaga com anúncio ativo, na visão de quem gerencia a escala. */
export interface AnnouncedVacancy {
    tag: string;
    date: string;
    shiftId: string;
    stationId: string | null;
    messageId: string;
    sentAt: string | null;
    createdByName: string | null;
    /** Pessoas distintas avisadas — republicar não infla este número. */
    avisados: number;
    abriram: number;
    /** Nome de quem assumiu, ou null. */
    assumidoPor: string | null;
}

/**
 * Vagas com anúncio ativo no setor.
 *
 * Passa por RPC e não por select direto: `push_messages` exige
 * VIEW_PUSH_NOTIFICATIONS para leitura, permissão que um supervisor com
 * MANAGE_SCHEDULE pode não ter — e a consulta falharia em silêncio.
 */
export function useAnnouncedVacancies(sectorId: string | undefined, canManage: boolean) {
    return useQuery({
        queryKey: [...ANNOUNCED_VACANCIES_QUERY_KEY, sectorId],
        queryFn: async (): Promise<AnnouncedVacancy[]> => {
            if (!sectorId) return [];

            const { data, error } = await supabase.rpc('list_sector_announced_vacancies', {
                p_sector_id: sectorId,
            });
            if (error) throw error;

            return (data as any[] || []).map(v => ({
                tag: v.tag,
                date: v.vaga_date,
                shiftId: v.shift_id,
                stationId: v.station_id,
                messageId: v.message_id,
                sentAt: v.sent_at,
                createdByName: v.created_by_name,
                avisados: Number(v.avisados) || 0,
                abriram: Number(v.abriram) || 0,
                assumidoPor: v.assumido_por,
            }));
        },
        enabled: !!sectorId && canManage,
        staleTime: 1000 * 30,
    });
}

export interface WithdrawResult {
    ok: boolean;
    reason?: string;
    retiradas?: number;
    /** Alguém já tinha assumido — o reforço permanece, só o anúncio sai. */
    jaAssumida?: boolean;
}

/**
 * Remove o anúncio de uma vaga: ela deixa de aparecer para os convidados e o
 * aceite passa a ser recusado no servidor.
 *
 * A unidade é a `tag`, então republicações da mesma vaga saem juntas.
 */
export function useWithdrawAnnouncement(sectorId: string | undefined) {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (tag: string): Promise<WithdrawResult> => {
            if (!sectorId) throw new Error('Setor não informado.');

            const { data, error } = await supabase.rpc('withdraw_reinforcement_opportunity', {
                p_sector_id: sectorId,
                p_tag: tag,
            });
            if (error) throw error;

            const d = (data || {}) as any;
            return {
                ok: d.ok === true,
                reason: d.reason,
                retiradas: d.retiradas,
                jaAssumida: d.ja_assumida === true,
            };
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: [...ANNOUNCED_VACANCIES_QUERY_KEY, sectorId] });
            // A vaga some da lista de quem foi convidado.
            queryClient.invalidateQueries({ queryKey: [...MY_OPPORTUNITIES_QUERY_KEY, sectorId] });
        },
    });
}
