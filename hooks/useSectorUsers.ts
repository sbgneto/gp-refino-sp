import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { SectorUser, UserRole } from '../types';
import { normalizeRole } from '../utils/userUtils';

export const SECTOR_USERS_QUERY_KEY = ['sector_users'];

export function useSectorUsers(sectorId: string | undefined) {
  return useQuery({
    queryKey: [...SECTOR_USERS_QUERY_KEY, sectorId],
    queryFn: async (): Promise<SectorUser[]> => {
      if (!sectorId) return [];

      const { data, error } = await supabase
        .from('sector_members')
        .select('*, profiles(*), employees(short_name)')
        .eq('sector_id', sectorId);

      if (error) throw error;
      if (!data) return [];

      // Buscar último acesso de cada usuário nos logs de auditoria
      const userIds = data.map((m: any) => m.profiles?.id || m.user_id).filter(Boolean);
      let lastAccessMap: Record<string, string> = {};

      if (userIds.length > 0) {
        // Buscamos apenas os logs de LOGIN e NAVIGATE que são os que indicam atividade real
        // Janela de 90 dias + limite de linhas: audit_logs tem alto volume (NAVIGATE é logado
        // a cada troca de tela) e sem esses limites a ordenação por created_at estoura o
        // statement_timeout do Postgres (visto em produção ao salvar membros em lote)
        const ninetyDaysAgo = new Date();
        ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);

        const { data: logData } = await supabase
          .from('audit_logs')
          .select('user_id, created_at')
          .in('user_id', userIds)
          .in('action_type', ['LOGIN', 'NAVIGATE'])
          .gte('created_at', ninetyDaysAgo.toISOString())
          .order('created_at', { ascending: false })
          .limit(userIds.length * 20);

        if (logData) {
          logData.forEach((log: any) => {
            if (!lastAccessMap[log.user_id]) {
              lastAccessMap[log.user_id] = log.created_at;
            }
          });
        }
      }

      return data.map((m: any) => ({
        id: m.profiles?.id || m.user_id,
        username: m.profiles?.username || m.profiles?.email || '',
        email: m.profiles?.email || '',
        name: m.profiles?.name || m.user_id,
        shortName: m.employees?.short_name || m.profiles?.name || m.user_id,
        password: '',
        role: normalizeRole(m.role),
        sectorStatus: m.status,
        employeeId: m.employee_id,
        is_super_admin: m.profiles?.is_super_admin || false,
        lastAccess: lastAccessMap[m.profiles?.id || m.user_id]
      }));
    },
    enabled: !!sectorId,
    placeholderData: keepPreviousData,
  });
}
