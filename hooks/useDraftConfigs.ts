import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useCallback, useState, useEffect } from 'react';
import { supabase } from '../supabase';
import { DraftConfig, DraftConfigData } from '../types';

export const DRAFT_CONFIGS_QUERY_KEY = ['draft_configs'];

export function useDraftConfigs(sectorId: string | undefined) {
  const queryClient = useQueryClient();
  const autoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      setCurrentUserId(user?.id ?? null);
    });
  }, []);

  const draftsQuery = useQuery({
    queryKey: [...DRAFT_CONFIGS_QUERY_KEY, sectorId],
    queryFn: async (): Promise<DraftConfig[]> => {
      if (!sectorId) return [];

      // RLS cuida do filtro: usuário vê os próprios, admin vê todos
      const { data, error } = await supabase
        .from('draft_configs')
        .select('*')
        .eq('sector_id', sectorId)
        .order('is_auto_save', { ascending: true })
        .order('updated_at', { ascending: false });

      if (error) throw error;

      // Buscar nomes dos autores (unique user_ids)
      const userIds = [...new Set((data || []).map(d => d.user_id))];
      const nameMap = new Map<string, string>();
      if (userIds.length > 0) {
        const { data: profiles } = await supabase
          .from('profiles')
          .select('id, name')
          .in('id', userIds);
        (profiles || []).forEach(p => nameMap.set(p.id, p.name));
      }

      return (data || []).map(d => ({
        id: d.id,
        sectorId: d.sector_id,
        userId: d.user_id,
        userName: nameMap.get(d.user_id) ?? undefined,
        name: d.name,
        data: d.data as DraftConfigData,
        isAutoSave: d.is_auto_save,
        createdAt: d.created_at,
        updatedAt: d.updated_at,
      }));
    },
    enabled: !!sectorId,
  });

  const createDraft = useMutation({
    mutationFn: async ({ name, data }: { name: string; data: DraftConfigData }) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Usuário não autenticado');

      const { data: inserted, error } = await supabase
        .from('draft_configs')
        .insert({
          sector_id: sectorId,
          user_id: user.id,
          name,
          data,
          is_auto_save: false,
        })
        .select()
        .single();

      if (error) throw error;
      return inserted;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...DRAFT_CONFIGS_QUERY_KEY, sectorId] });
    },
  });

  const updateDraft = useMutation({
    mutationFn: async ({ id, name, data }: { id: string; name?: string; data?: DraftConfigData }) => {
      const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (name !== undefined) updates.name = name;
      if (data !== undefined) updates.data = data;

      const { data: updated, error } = await supabase
        .from('draft_configs')
        .update(updates)
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return updated;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...DRAFT_CONFIGS_QUERY_KEY, sectorId] });
    },
  });

  const deleteDraft = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('draft_configs')
        .delete()
        .eq('id', id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...DRAFT_CONFIGS_QUERY_KEY, sectorId] });
    },
  });

  /** Auto-save: upsert com debounce de 3s. Não invalida a query para evitar re-renders. */
  const autoSave = useCallback((data: DraftConfigData) => {
    if (!sectorId) return;
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);

    autoSaveTimer.current = setTimeout(async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;

        // Verificar se já existe um auto-save
        const { data: existing } = await supabase
          .from('draft_configs')
          .select('id')
          .eq('sector_id', sectorId)
          .eq('user_id', user.id)
          .eq('is_auto_save', true)
          .maybeSingle();

        if (existing) {
          await supabase
            .from('draft_configs')
            .update({ data, updated_at: new Date().toISOString() })
            .eq('id', existing.id);
        } else {
          await supabase
            .from('draft_configs')
            .insert({
              sector_id: sectorId,
              user_id: user.id,
              name: 'Auto-save',
              data,
              is_auto_save: true,
            });
        }
      } catch {
        // Falha silenciosa no auto-save
      }
    }, 3000);
  }, [sectorId]);

  return {
    drafts: draftsQuery.data ?? [],
    isLoading: draftsQuery.isLoading,
    currentUserId,
    createDraft,
    updateDraft,
    deleteDraft,
    autoSave,
  };
}
