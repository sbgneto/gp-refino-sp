import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import {
    AmostraPictograma,
    AmostraConfig,
    AmostraRegistro,
    PictogramaSnapshot,
} from '../types';

// ─── Query Key Factories ──────────────────────────────────────────────────────

const PICTOGRAMAS_KEY = ['amostras_pictogramas', 'shared'] as const;
const CONFIG_KEY     = (sectorId: string) => ['amostras_config', sectorId] as const;
const EXTRAS_KEY     = (sectorId: string) => ['amostras_extras', sectorId] as const;

// ─── Pictogramas ──────────────────────────────────────────────────────────────

export function usePictogramas(sectorId: string) {
    return useQuery({
        queryKey: PICTOGRAMAS_KEY,
        queryFn: async (): Promise<AmostraPictograma[]> => {
            const { data, error } = await supabase
                .from('amostras_pictogramas')
                .select('*')
                .order('nome');
            if (error) throw error;
            return (data || []).map(r => ({
                id:        r.id,
                sectorId:  r.sector_id,
                nome:      r.nome,
                urlImage:  r.url_image,
                tipo:      r.tipo as 'PICTOGRAMA' | 'EMBALAGEM',
                createdAt: r.created_at,
            }));
        },
        enabled: !!sectorId,
    });
}

export function usePictogramaMutation(sectorId: string) {
    const qc = useQueryClient();
    const invalidate = () => qc.invalidateQueries({ queryKey: PICTOGRAMAS_KEY });

    const create = useMutation({
        mutationFn: async (payload: Omit<AmostraPictograma, 'id' | 'createdAt'>) => {
            const { error } = await supabase.from('amostras_pictogramas').insert({
                sector_id: sectorId,
                nome:      payload.nome,
                url_image: payload.urlImage,
                tipo:      payload.tipo,
            });
            if (error) throw error;
        },
        onSuccess: invalidate,
    });

    const update = useMutation({
        mutationFn: async (payload: AmostraPictograma) => {
            const { error } = await supabase
                .from('amostras_pictogramas')
                .update({
                    nome:       payload.nome,
                    url_image:  payload.urlImage,
                    tipo:       payload.tipo,
                    updated_at: new Date().toISOString(),
                })
                .eq('id', payload.id);
            if (error) throw error;
        },
        onSuccess: invalidate,
    });

    const remove = useMutation({
        mutationFn: async (id: string) => {
            const { error } = await supabase
                .from('amostras_pictogramas')
                .delete()
                .eq('id', id);
            if (error) throw error;
        },
        onSuccess: invalidate,
    });

    return { create, update, remove };
}

// ─── Amostras Config ──────────────────────────────────────────────────────────

export function useAmostraConfigs(sectorId: string) {
    return useQuery({
        queryKey: CONFIG_KEY(sectorId),
        queryFn: async (): Promise<AmostraConfig[]> => {
            const { data, error } = await supabase
                .from('amostras_config')
                .select('*')
                .eq('sector_id', sectorId)
                .order('posicao')
                .order('produto');
            if (error) throw error;
            return (data || []).map(r => ({
                id:                 r.id,
                sectorId:           r.sector_id,
                produto:            r.produto,
                localAmostragem:    r.local_amostragem,
                unidadeOperacional: r.unidade_operacional ?? '',
                finalidadeOpcoes:   r.finalidade_opcoes  ?? [],
                tiposAmostragem:    r.tipos_amostragem   ?? [],
                observacoes:        r.observacoes,
                pictogramasIds:     r.pictogramas_ids    ?? [],
                horarios:           r.horarios           ?? [],
                embalagensPadrao:   r.embalagens_padrao  ?? [],
                presencaBenzeno:    r.presenca_benzeno   ?? false,
                ativo:              r.ativo,
                posicao:            r.posicao            ?? 0,
                createdAt:          r.created_at,
            }));
        },
        enabled: !!sectorId,
    });
}

export function useAmostraConfigMutation(sectorId: string) {
    const qc = useQueryClient();
    const invalidate = () => qc.invalidateQueries({ queryKey: CONFIG_KEY(sectorId) });

    const create = useMutation({
        mutationFn: async (payload: Omit<AmostraConfig, 'id' | 'createdAt'>) => {
            const { error } = await supabase.from('amostras_config').insert({
                sector_id:           sectorId,
                produto:             payload.produto,
                local_amostragem:    payload.localAmostragem,
                unidade_operacional: payload.unidadeOperacional ?? null,
                finalidade_opcoes:   payload.finalidadeOpcoes,
                tipos_amostragem:    payload.tiposAmostragem,
                observacoes:         payload.observacoes ?? null,
                pictogramas_ids:     payload.pictogramasIds,
                horarios:            payload.horarios,
                embalagens_padrao:   payload.embalagensPadrao ?? [],
                presenca_benzeno:    payload.presencaBenzeno ?? false,
                ativo:               payload.ativo,
                posicao:             payload.posicao ?? 0,
            });
            if (error) throw error;
        },
        onSuccess: invalidate,
    });

    const update = useMutation({
        mutationFn: async (payload: AmostraConfig) => {
            const { error } = await supabase
                .from('amostras_config')
                .update({
                    produto:             payload.produto,
                    local_amostragem:    payload.localAmostragem,
                    unidade_operacional: payload.unidadeOperacional ?? null,
                    finalidade_opcoes:   payload.finalidadeOpcoes,
                    tipos_amostragem:    payload.tiposAmostragem,
                    observacoes:         payload.observacoes ?? null,
                    pictogramas_ids:     payload.pictogramasIds,
                    horarios:            payload.horarios,
                    embalagens_padrao:   payload.embalagensPadrao ?? [],
                    presenca_benzeno:    payload.presencaBenzeno ?? false,
                    ativo:               payload.ativo,
                    posicao:             payload.posicao,
                    updated_at:          new Date().toISOString(),
                })
                .eq('id', payload.id)
                .eq('sector_id', sectorId);
            if (error) throw error;
        },
        onSuccess: invalidate,
    });

    const remove = useMutation({
        mutationFn: async (id: string) => {
            const { error } = await supabase
                .from('amostras_config')
                .delete()
                .eq('id', id)
                .eq('sector_id', sectorId);
            if (error) throw error;
        },
        onSuccess: invalidate,
    });

    return { create, update, remove };
}

/**
 * Mutation leve para alternar `inativo` em um horário específico de uma config.
 * Atualiza apenas o campo `horarios` JSONB, acessível a qualquer membro ativo do setor (RLS).
 */
export function useToggleHorarioInativo(sectorId: string) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: async ({ configId, horarioIndex }: { configId: string; horarioIndex: number }) => {
            // Busca a config atual
            const { data, error: fetchErr } = await supabase
                .from('amostras_config')
                .select('horarios')
                .eq('id', configId)
                .eq('sector_id', sectorId)
                .single();
            if (fetchErr || !data) throw fetchErr || new Error('Config não encontrada');
            const horarios = [...(data.horarios as any[] || [])];
            if (horarioIndex < 0 || horarioIndex >= horarios.length) throw new Error('Índice de horário inválido');
            horarios[horarioIndex] = { ...horarios[horarioIndex], inativo: !horarios[horarioIndex].inativo };
            const { error } = await supabase
                .from('amostras_config')
                .update({ horarios, updated_at: new Date().toISOString() })
                .eq('id', configId)
                .eq('sector_id', sectorId);
            if (error) throw error;
        },
        onSuccess: () => qc.invalidateQueries({ queryKey: CONFIG_KEY(sectorId) }),
    });
}

// ─── Amostras Extras ─────────────────────────────────────────────────────────

export function useAmostraExtras(
    sectorId: string,
    dateFrom?: string,
    dateTo?: string,
) {
    return useQuery({
        queryKey: [...EXTRAS_KEY(sectorId), dateFrom, dateTo],
        queryFn: async (): Promise<AmostraRegistro[]> => {
            let query = supabase
                .from('amostras_extras')
                .select('*')
                .eq('sector_id', sectorId)
                .order('data_amostragem', { ascending: false })
                .order('hora_amostragem', { ascending: false });
            if (dateFrom) query = query.gte('data_amostragem', dateFrom);
            if (dateTo)   query = query.lte('data_amostragem', dateTo);
            const { data, error } = await query;
            if (error) throw error;
            return (data || []).map(r => ({
                id:                  r.id,
                sectorId:            r.sector_id,
                configId:            r.config_id,
                produto:             r.produto,
                localAmostragem:     r.local_amostragem,
                unidadeOperacional:  r.unidade_operacional,
                dataAmostragem:      r.data_amostragem,
                horaAmostragem:      r.hora_amostragem?.slice(0, 5) ?? '',
                amostradoPor:        r.amostrado_por,
                observacoes:         '', // Extras raramente tem finalidade/tipo fixo? Ou removidos da tabela
                finalidade:          '',
                tipoAmostragem:      '',
                embalagem:           r.embalagem,
                pictogramasSnapshot: (r.pictogramas_snapshot ?? []) as PictogramaSnapshot[],
                turno:               r.turno,
                impresso:            r.impresso,
                createdAt:           r.created_at,
                createdBy:           r.created_by,
            }));
        },
        enabled: !!sectorId,
    });
}

type ExtraCreate = Omit<AmostraRegistro, 'id' | 'createdAt' | 'createdBy'>;
type ExtraUpdate = Partial<AmostraRegistro> & { id: string };

export function useAmostraExtraMutation(sectorId: string) {
    const qc = useQueryClient();
    const invalidate = () => qc.invalidateQueries({ queryKey: EXTRAS_KEY(sectorId) });

    const create = useMutation({
        mutationFn: async (payload: ExtraCreate) => {
            if (!payload.configId) throw new Error("Amostra extra deve ser vinculada a um produto cadastrado.");
            const { error } = await supabase.from('amostras_extras').insert({
                sector_id:            sectorId,
                config_id:            payload.configId,
                produto:              payload.produto,
                local_amostragem:     payload.localAmostragem,
                unidade_operacional:  payload.unidadeOperacional,
                data_amostragem:      payload.dataAmostragem,
                hora_amostragem:      payload.horaAmostragem,
                amostrado_por:        payload.amostradoPor ?? null,
                embalagem:            payload.embalagem ?? null,
                pictogramas_snapshot: payload.pictogramasSnapshot,
                turno:                payload.turno ?? null,
                impresso:             payload.impresso,
            });
            if (error) throw error;
        },
        onSuccess: invalidate,
    });

    const update = useMutation({
        mutationFn: async (payload: ExtraUpdate) => {
            const patch: Record<string, unknown> = {};
            if (payload.horaAmostragem     !== undefined) patch.hora_amostragem     = payload.horaAmostragem;
            if (payload.amostradoPor       !== undefined) patch.amostrado_por       = payload.amostradoPor;
            if (payload.embalagem          !== undefined) patch.embalagem           = payload.embalagem;
            if (payload.impresso           !== undefined) patch.impresso            = payload.impresso;

            const { error } = await supabase
                .from('amostras_extras')
                .update(patch)
                .eq('id', payload.id)
                .eq('sector_id', sectorId);
            if (error) throw error;
        },
        onSuccess: invalidate,
    });

    const remove = useMutation({
        mutationFn: async (id: string) => {
            const { error } = await supabase
                .from('amostras_extras')
                .delete()
                .eq('id', id)
                .eq('sector_id', sectorId);
            if (error) throw error;
        },
        onSuccess: invalidate,
    });

    return { create, update, remove };
}
