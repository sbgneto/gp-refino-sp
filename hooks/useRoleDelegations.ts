import { useQuery } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { RoleDelegation } from '../types';

export const ROLE_DELEGATIONS_QUERY_KEY = ['role_delegations'];

export function useRoleDelegations(sectorId: string | undefined) {
  return useQuery({
    queryKey: [...ROLE_DELEGATIONS_QUERY_KEY, sectorId],
    queryFn: async (): Promise<RoleDelegation[]> => {
      if (!sectorId) return [];

      const { data, error } = await supabase
        .from('role_delegations')
        .select(`
          id,
          sector_id,
          delegator_id,
          delegate_id,
          role,
          starts_at,
          ends_at,
          created_at,
          created_by,
          delegator:profiles!role_delegations_delegator_id_fkey(name),
          delegate:profiles!role_delegations_delegate_id_fkey(name)
        `)
        .eq('sector_id', sectorId)
        .order('starts_at', { ascending: false });

      if (error) {
        console.error('Error fetching role delegations:', error);
        // Fallback: Tenta buscar sem os joins de nome se o erro for de relacionamento
        if (error.code === 'PGRST200' || error.message.includes('relationship')) {
          const { data: simpleData, error: simpleError } = await supabase
            .from('role_delegations')
            .select('*')
            .eq('sector_id', sectorId)
            .order('starts_at', { ascending: false });
          
          if (simpleError) throw simpleError;
          return (simpleData || []).map((d: any) => ({
            id: d.id,
            sectorId: d.sector_id,
            delegatorId: d.delegator_id,
            delegateId: d.delegate_id,
            role: d.role,
            startsAt: d.starts_at,
            endsAt: d.ends_at,
            createdAt: d.created_at,
            createdBy: d.created_by,
            delegatorName: 'N/A',
            delegateName: 'N/A',
          }));
        }
        throw error;
      }

      return data.map((d: any) => ({
        id: d.id,
        sectorId: d.sector_id,
        delegatorId: d.delegator_id,
        delegateId: d.delegate_id,
        role: d.role,
        startsAt: d.starts_at,
        endsAt: d.ends_at,
        createdAt: d.created_at,
        createdBy: d.created_by,
        delegatorName: d.delegator?.name,
        delegateName: d.delegate?.name,
      }));
    },
    enabled: !!sectorId,
  });
}
