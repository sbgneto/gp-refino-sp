import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { ChecklistTemplate, ChecklistAsset, ChecklistInspection } from '../types';

export const CHECKLISTS_QUERY_KEY = ['checklists'];

/**
 * Hook para gerenciar dados do módulo Checklist Refino.
 */
export function useChecklists(sectorId: string | undefined) {
  const queryClient = useQueryClient();

  // Consulta para buscar modelos de checklist do setor
  const templatesQuery = useQuery({
    queryKey: [...CHECKLISTS_QUERY_KEY, sectorId, 'templates'],
    queryFn: async () => {
      if (!sectorId) return [];
      const { data, error } = await supabase
        .from('checklists')
        .select('id, sector_id, workstation_id, tipo, descricao, checks, config, created_at')
        .eq('sector_id', sectorId)
        .order('tipo', { ascending: true });

      if (error) throw error;

      return (data || []).map(d => ({
        id: d.id,
        sectorId: d.sector_id,
        workstationId: d.workstation_id,
        tipo: d.tipo,
        descricao: d.descricao,
        detalhes: [],
        checks: d.checks,
        config: d.config,
        createdAt: d.created_at
      })) as ChecklistTemplate[];
    },
    enabled: !!sectorId,
    // Invalidado ativamente via Realtime e nas mutações — evita refetch por navegação.
    staleTime: 10 * 60 * 1000,
  });

  // Consulta para buscar ativos do setor
  const assetsQuery = useQuery({
    queryKey: [...CHECKLISTS_QUERY_KEY, sectorId, 'assets'],
    queryFn: async () => {
      if (!sectorId) return [];
      const { data, error } = await supabase
        .from('checklist_assets')
        .select('id, checklist_id, sector_id, workstation_id, tag, tipo, descricao, localizacao, observacao, detalhes_valores, tag_nfc, longitude, latitude, gps_accuracy, cota, acesso, ativo, route_id, created_at')
        .eq('sector_id', sectorId)
        .order('tag', { ascending: true });

      if (error) throw error;

      return (data || []).map(d => ({
        id: d.id,
        checklistId: d.checklist_id,
        sectorId: d.sector_id,
        workstationId: d.workstation_id,
        tag: d.tag,
        tipo: d.tipo,
        descricao: d.descricao,
        localizacao: d.localizacao,
        observacao: d.observacao,
        detalhesValores: d.detalhes_valores,
        tagNfc: d.tag_nfc,
        longitude: d.longitude ? Number(d.longitude) : undefined,
        latitude: d.latitude ? Number(d.latitude) : undefined,
        gpsAccuracy: d.gps_accuracy ? Number(d.gps_accuracy) : undefined,
        cota: d.cota,
        acesso: d.acesso,
        ativo: d.ativo ?? true,
        routeId: d.route_id ?? undefined,
        createdAt: d.created_at
      })) as ChecklistAsset[];
    },
    enabled: !!sectorId,
    // Invalidado ativamente via Realtime e nas mutações — evita refetch por navegação.
    staleTime: 10 * 60 * 1000,
  });

  // Consulta para buscar últimas inspeções de cada ativo do setor
  const lastInspectionsQuery = useQuery({
    queryKey: [...CHECKLISTS_QUERY_KEY, sectorId, 'last-inspections'],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      if (!sectorId) return {};

      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - 180);
      const cutoffStr = cutoff.toISOString().split('T')[0];

      const { data, error } = await supabase
        .from('checklist_inspections')
        .select('id, asset_id, sector_id, user_id, data_inspecao, status_geral, checks_respostas, outro_defeito, comment, resolvido, abrir_nota, nm_numero, nm_data_abertura, nm_usuario_id, nm_status, latitude, longitude, nfc_validated, nfc_problem')
        .eq('sector_id', sectorId)
        .gte('data_inspecao', cutoffStr)
        .order('data_inspecao', { ascending: false })
        .limit(1000);

      if (error) throw error;

      // Group by asset_id and take only the latest
      const latestMap: Record<string, ChecklistInspection> = {};
      (data || []).forEach(d => {
        if (!latestMap[d.asset_id]) {
          latestMap[d.asset_id] = {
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
          };
        }
      });

      return latestMap;
    },
    enabled: !!sectorId,
  });

  // Mutação para salvar uma nova inspeção
  const saveInspectionMutation = useMutation({
    mutationFn: async (inspection: Omit<ChecklistInspection, 'id' | 'dataInspecao'>) => {
      const { data, error } = await supabase
        .from('checklist_inspections')
        .insert([{
          asset_id: inspection.assetId,
          sector_id: inspection.sectorId,
          user_id: inspection.userId,
          status_geral: inspection.statusGeral,
          checks_respostas: inspection.checksRespostas,
          outro_defeito: inspection.outroDefeito,
          comment: inspection.comment,
          resolvido: inspection.resolvido,
          abrir_nota: inspection.abrirNota,
          nm_numero: inspection.nmNumero,
          latitude: inspection.latitude,
          longitude: inspection.longitude,
          nfc_validated: inspection.nfc_validated,
          nfc_problem: inspection.nfc_problem
        }])
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: (_, variables) => {
      // Invalida cache para atualizar listas relacionadas usando a chave base [KEY, sectorId]
      queryClient.invalidateQueries({ queryKey: [...CHECKLISTS_QUERY_KEY, variables.sectorId] });
    }
  });

  // Mutação para atualizar uma inspeção (ex: adicionar número da NM)
  const updateInspectionMutation = useMutation({
    mutationFn: async ({ id, ...inspection }: Partial<ChecklistInspection> & { id: string }) => {
      const { data, error } = await supabase
        .from('checklist_inspections')
        .update({
          nm_numero: inspection.nmNumero,
          nm_data_abertura: inspection.nmDataAbertura,
          nm_usuario_id: inspection.nmUsuarioId,
          nm_status: inspection.nmStatus,
          abrir_nota: inspection.abrirNota,
          status_geral: inspection.statusGeral,
          resolvido: inspection.resolvido
        })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: [...CHECKLISTS_QUERY_KEY, data.sector_id] });
    }
  });

  // Mutação para criar um novo modelo de checklist
  const saveTemplateMutation = useMutation({
    mutationFn: async (template: Omit<ChecklistTemplate, 'id' | 'createdAt'>) => {
      const { data, error } = await supabase
        .from('checklists')
        .insert([{
          sector_id: template.sectorId,
          workstation_id: template.workstationId,
          tipo: template.tipo,
          descricao: template.descricao,
          checks: template.checks,
          config: template.config
        }])
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: [...CHECKLISTS_QUERY_KEY, data.sector_id, 'templates'] });
    }
  });

  // Mutação para atualizar um modelo
  const updateTemplateMutation = useMutation({
    mutationFn: async ({ id, ...template }: Partial<ChecklistTemplate> & { id: string }) => {
      const { data, error } = await supabase
        .from('checklists')
        .update({
          tipo: template.tipo,
          descricao: template.descricao,
          checks: template.checks,
          config: template.config
        })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: [...CHECKLISTS_QUERY_KEY, data.sector_id, 'templates'] });
    }
  });

  // Mutação para remover um modelo
  const deleteTemplateMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('checklists')
        .delete()
        .eq('id', id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...CHECKLISTS_QUERY_KEY, sectorId] });
    }
  });

  // Mutação para criar um novo ativo
  const saveAssetMutation = useMutation({
    mutationFn: async (asset: Omit<ChecklistAsset, 'id' | 'createdAt'>) => {
      const { data, error } = await supabase
        .from('checklist_assets')
        .insert([{
          checklist_id: asset.checklistId,
          sector_id: asset.sectorId,
          workstation_id: asset.workstationId,
          tag: asset.tag,
          tipo: asset.tipo,
          descricao: asset.descricao,
          localizacao: asset.localizacao,
          observacao: asset.observacao,
          detalhes_valores: asset.detalhesValores,
          tag_nfc: asset.tagNfc,
          longitude: asset.longitude,
          latitude: asset.latitude,
          gps_accuracy: asset.gpsAccuracy,
          cota: asset.cota,
          acesso: asset.acesso,
          ativo: asset.ativo ?? true
        }])
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: [...CHECKLISTS_QUERY_KEY, data.sector_id, 'assets'] });
    }
  });

  // Mutação para atualizar um ativo
  const updateAssetMutation = useMutation({
    mutationFn: async ({ id, ...asset }: Partial<ChecklistAsset> & { id: string }) => {
      const { data, error } = await supabase
        .from('checklist_assets')
        .update({
          checklist_id: asset.checklistId,
          tag: asset.tag,
          workstation_id: asset.workstationId,
          tipo: asset.tipo,
          descricao: asset.descricao,
          localizacao: asset.localizacao,
          observacao: asset.observacao,
          detalhes_valores: asset.detalhesValores,
          tag_nfc: asset.tagNfc,
          longitude: asset.longitude,
          latitude: asset.latitude,
          gps_accuracy: asset.gpsAccuracy,
          cota: asset.cota,
          acesso: asset.acesso,
          ativo: asset.ativo
        })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: [...CHECKLISTS_QUERY_KEY, data.sector_id, 'assets'] });
    }
  });

  // Mutação para remover um ativo
  const deleteAssetMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('checklist_assets')
        .delete()
        .eq('id', id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...CHECKLISTS_QUERY_KEY, sectorId] });
    }
  });

  // Mutação para remover uma inspeção
  const deleteInspectionMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('checklist_inspections')
        .delete()
        .eq('id', id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...CHECKLISTS_QUERY_KEY, sectorId] });
    }
  });

  return {
    templates: templatesQuery.data || [],
    assets: assetsQuery.data || [],
    lastInspections: lastInspectionsQuery.data || {},
    isLoading: templatesQuery.isLoading || assetsQuery.isLoading || lastInspectionsQuery.isLoading,
    isError: templatesQuery.isError || assetsQuery.isError || lastInspectionsQuery.isError,
    saveInspection: saveInspectionMutation.mutateAsync,
    isSaving: saveInspectionMutation.isPending,
    saveTemplate: saveTemplateMutation.mutateAsync,
    isSavingTemplate: saveTemplateMutation.isPending,
    updateTemplate: updateTemplateMutation.mutateAsync,
    isUpdatingTemplate: updateTemplateMutation.isPending,
    deleteTemplate: deleteTemplateMutation.mutateAsync,
    isDeletingTemplate: deleteTemplateMutation.isPending,
    saveAsset: saveAssetMutation.mutateAsync,
    isSavingAsset: saveAssetMutation.isPending,
    updateAsset: updateAssetMutation.mutateAsync,
    isUpdatingAsset: updateAssetMutation.isPending,
    deleteAsset: deleteAssetMutation.mutateAsync,
    updateInspection: updateInspectionMutation.mutateAsync,
    deleteInspection: deleteInspectionMutation.mutateAsync,
    isDeletingInspection: deleteInspectionMutation.isPending,
    isUpdatingInspection: updateInspectionMutation.isPending,
    refetch: () => {
      templatesQuery.refetch();
      assetsQuery.refetch();
      lastInspectionsQuery.refetch();
    }
  };
}

/**
 * Hook para buscar o histórico de inspeções de um ativo específico
 */
export function useAssetInspections(assetId: string | undefined, sectorId: string | undefined) {
  return useQuery({
    queryKey: [...CHECKLISTS_QUERY_KEY, sectorId, 'asset-history', assetId],
    queryFn: async () => {
      if (!assetId) return [];

      const { data, error } = await supabase
        .from('checklist_inspections')
        .select('id, asset_id, sector_id, user_id, data_inspecao, status_geral, checks_respostas, outro_defeito, comment, resolvido, abrir_nota, nm_numero, nm_data_abertura, nm_usuario_id, nm_status, latitude, longitude, nfc_validated, nfc_problem')
        .eq('asset_id', assetId)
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
        latitude: d.latitude,
        longitude: d.longitude,
        nfc_validated: d.nfc_validated,
        nfc_problem: d.nfc_problem
      })) as ChecklistInspection[];
    },
    enabled: !!assetId,
  });
}
