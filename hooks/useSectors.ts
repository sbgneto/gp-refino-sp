import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { Sector } from '../types';
import { normalizeRole } from '../utils/userUtils';

export const SECTORS_QUERY_KEY = ['sectors'];

export interface SectorWithMeta extends Sector {
  ownerName?: string;
}

export function useSectors(userId: string | undefined) {
  return useQuery({
    queryKey: [...SECTORS_QUERY_KEY, userId],
    queryFn: async () => {
      if (!userId) return [];

      // Atenção: NÃO incluir aqui colunas que não existam na tabela sectors —
      // coluna inexistente em select explícito derruba a query inteira (400).
      // creation_role não existe no schema (nenhuma escrita/migration a referencia).
      const { data: sectorsData, error } = await supabase
        .from('sectors')
        .select('id, name, description, owner_id, is_private, extra_holidays, profiles!sectors_owner_id_fkey(name), sector_members(user_id, role, status, employee_id)');

      if (error) throw error;

      return (sectorsData || []).map((s: any) => {
        const membersList = s.sector_members?.map((m: any) => ({
          userId: m.user_id,
          role: normalizeRole(m.role),
          status: m.status,
          employeeId: m.employee_id
        })) || [];

        return {
          id: s.id,
          name: s.name,
          description: s.description,
          ownerId: s.owner_id,
          ownerName: s.profiles?.name || 'Desconhecido',
          isPrivate: s.is_private,
          creationRole: undefined as any, // coluna creation_role não existe em sectors

          members: membersList,
          extra_holidays: s.extra_holidays
        } as SectorWithMeta;
      });
    },
    enabled: !!userId,
    staleTime: 1000 * 60 * 5, // 5 minutes
    placeholderData: keepPreviousData,
  });
}

export function useSector(sectorId: string | undefined) {
  return useQuery({
    queryKey: ['sector', sectorId],
    queryFn: async () => {
      if (!sectorId) return null;
      const { data, error } = await supabase
        .from('sectors')
        .select('*')
        .eq('id', sectorId)
        .single();
      if (error) throw error;
      return data as Sector;
    },
    enabled: !!sectorId,
    staleTime: 1000 * 60 * 10,
  });
}
