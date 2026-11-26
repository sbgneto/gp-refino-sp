import { useQuery } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { ChecklistInspection } from '../types';
import { CHECKLISTS_QUERY_KEY } from './useChecklists';

/**
 * Hook para buscar TODAS as inspeções de um setor para fins de estatísticas.
 * Diferente do useChecklists que busca apenas a última inspeção por ativo.
 */
export function useChecklistAnalytics(sectorId: string | undefined) {
    return useQuery({
        queryKey: [...CHECKLISTS_QUERY_KEY, sectorId, 'analytics'],
        queryFn: async (): Promise<ChecklistInspection[]> => {
            if (!sectorId) return [];

            const { data, error } = await supabase
                .from('checklist_inspections')
                .select('*')
                .eq('sector_id', sectorId)
                .order('data_inspecao', { ascending: false });

            if (error) throw error;

            return (data || []).map(d => ({
                id: d.id,
                assetId: d.asset_id,
                sectorId: d.sector_id,
                userId: d.user_id,
                dataInspecao: d.data_inspecao,
                statusGeral: d.status_geral,
                checksRespostas: d.checks_respostas,
                outroDefeito: d.outro_defeito,
                comment: d.comment,
                resolvido: d.resolvido,
                abrirNota: d.abrir_nota,
                nmNumero: d.nm_numero,
                nmDataAbertura: d.nm_data_abertura,
                nmUsuarioId: d.nm_usuario_id,
                nmStatus: d.nm_status,
                latitude: d.latitude ? Number(d.latitude) : undefined,
                longitude: d.longitude ? Number(d.longitude) : undefined,
                nfc_validated: d.nfc_validated,
                nfc_problem: d.nfc_problem
            })) as ChecklistInspection[];
        },
        enabled: !!sectorId,
        staleTime: 60_000, // 1 minuto de cache — dados analíticos não precisam ser ultra-frescos
    });
}
