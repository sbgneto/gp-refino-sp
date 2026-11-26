import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { ChecklistRoute } from '../types';
import { CHECKLISTS_QUERY_KEY } from './useChecklists';

export function useChecklistRoutes(sectorId: string | undefined) {
  const queryClient = useQueryClient();

  const routesQuery = useQuery({
    queryKey: [...CHECKLISTS_QUERY_KEY, sectorId, 'routes'],
    queryFn: async (): Promise<ChecklistRoute[]> => {
      if (!sectorId) return [];
      // select('*') de propósito: a tabela ganha colunas com frequência (posto,
      // agendamento do alerta) e uma lista explícita desatualizada derruba a
      // query inteira com 400.
      const { data, error } = await supabase
        .from('checklist_routes')
        .select('*')
        .eq('sector_id', sectorId)
        .order('name', { ascending: true });

      if (error) throw error;

      return (data || []).map(d => ({
        id: d.id,
        sectorId: d.sector_id,
        checklistId: d.checklist_id,
        name: d.name,
        description: d.description ?? undefined,
        group: d.group_assignment,
        workstationId: d.workstation_id ?? undefined,
        notifyEnabled: d.notify_enabled ?? false,
        notifyDaysOfWeek: (d.notify_days_of_week ?? []) as number[],
        notifyShiftIds: (d.notify_shift_ids ?? []) as string[],
        createdAt: d.created_at,
      })) as ChecklistRoute[];
    },
    enabled: !!sectorId,
    // Tabela pequena e invalidada nas mutações. O alerta de rota mantém este
    // gancho montado em qualquer tela do setor — sem staleTime ele refaria a
    // consulta a cada navegação.
    staleTime: 10 * 60 * 1000,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: [...CHECKLISTS_QUERY_KEY, sectorId, 'routes'] });
    // Invalidar ativos também pois route_id pode ter mudado
    queryClient.invalidateQueries({ queryKey: [...CHECKLISTS_QUERY_KEY, sectorId, 'assets'] });
    // O alerta de rota é calculado a partir do agendamento — mudou a rota,
    // muda o que está vencendo agora.
    queryClient.invalidateQueries({ queryKey: [...CHECKLISTS_QUERY_KEY, sectorId, 'route-alerts'] });
  };

  const saveRouteMutation = useMutation({
    mutationFn: async (payload: Omit<ChecklistRoute, 'id' | 'createdAt'>) => {
      const { error } = await supabase.from('checklist_routes').insert({
        sector_id: payload.sectorId,
        checklist_id: payload.checklistId,
        name: payload.name,
        description: payload.description ?? null,
        group_assignment: payload.group,
        workstation_id: payload.workstationId || null,
        notify_enabled: payload.notifyEnabled ?? false,
        notify_days_of_week: payload.notifyDaysOfWeek ?? [],
        notify_shift_ids: payload.notifyShiftIds ?? [],
      });
      if (error) throw error;
    },
    onSuccess: invalidate,
  });

  const updateRouteMutation = useMutation({
    mutationFn: async ({ id, ...payload }: Partial<ChecklistRoute> & { id: string }) => {
      const update: Record<string, unknown> = {};
      if (payload.name !== undefined) update.name = payload.name;
      if (payload.description !== undefined) update.description = payload.description;
      if (payload.group !== undefined) update.group_assignment = payload.group;
      if (payload.checklistId !== undefined) update.checklist_id = payload.checklistId;
      // `|| null`: o <select> devolve string vazia para "sem posto", e '' não é UUID.
      if (payload.workstationId !== undefined) update.workstation_id = payload.workstationId || null;
      if (payload.notifyEnabled !== undefined) update.notify_enabled = payload.notifyEnabled;
      if (payload.notifyDaysOfWeek !== undefined) update.notify_days_of_week = payload.notifyDaysOfWeek;
      if (payload.notifyShiftIds !== undefined) update.notify_shift_ids = payload.notifyShiftIds;

      const { error } = await supabase
        .from('checklist_routes')
        .update(update)
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: invalidate,
  });

  const deleteRouteMutation = useMutation({
    mutationFn: async (routeId: string) => {
      const { error } = await supabase
        .from('checklist_routes')
        .delete()
        .eq('id', routeId);
      if (error) throw error;
    },
    onSuccess: invalidate,
  });

  // Atribuir/remover um ou mais ativos de uma rota
  const assignAssetsMutation = useMutation({
    mutationFn: async ({
      assetIds,
      routeId,
    }: {
      assetIds: string[];
      routeId: string | null;
    }) => {
      const { error } = await supabase
        .from('checklist_assets')
        .update({ route_id: routeId })
        .in('id', assetIds);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...CHECKLISTS_QUERY_KEY, sectorId, 'assets'] });
    },
  });

  return {
    routes: routesQuery.data || [],
    isLoading: routesQuery.isLoading,
    saveRoute: saveRouteMutation.mutateAsync,
    isSavingRoute: saveRouteMutation.isPending,
    updateRoute: updateRouteMutation.mutateAsync,
    isUpdatingRoute: updateRouteMutation.isPending,
    deleteRoute: deleteRouteMutation.mutateAsync,
    isDeletingRoute: deleteRouteMutation.isPending,
    assignAssets: assignAssetsMutation.mutateAsync,
    isAssigningAssets: assignAssetsMutation.isPending,
  };
}
