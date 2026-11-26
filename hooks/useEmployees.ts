import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { Employee } from '../types';
import { logger } from '../utils/logger';
import { comStatusDaInativacao } from '../utils/inativacao';
import { getTodayLocal } from '../utils/dateUtils';

export const EMPLOYEES_QUERY_KEY = ['employees'];

/**
 * Converte uma linha (vinda da RPC sanitizada OU do SELECT direto) num Employee.
 * Ambas as fontes usam os mesmos nomes de coluna (snake_case) e a mesma forma
 * aninhada de `employee_records`, então o mapeamento é único.
 */
/**
 * A inativação programada (`utils/inativacao.ts`) vira INACTIVE quando a data
 * chega, sem depender de alguém gravar o status na tabela.
 */
const mapEmployeeRow = (e: any): Employee => comStatusDaInativacao(mapEmployeeRowBruto(e), getTodayLocal());

const mapEmployeeRowBruto = (e: any): Employee => ({
  id: e.id,
  sectorId: e.sector_id,
  name: e.name,
  shortName: e.short_name,
  key: e.key,
  matricula: e.matricula,
  history: {
    records: (e.employee_records || []).map((r: any) => ({
      id: r.id,
      type: r.type,
      startDate: r.start_date,
      endDate: r.end_date,
      value: r.value,
      details: r.details ? JSON.stringify(r.details) : undefined,
      comment: r.comment,
      createdAt: r.created_at,
      sectorId: r.sector_id
    })),
    absences: [],
    swaps: [],
    reinforcements: []
  },
  status: e.status,
  isSupport: e.is_support,
  notification_preferences: e.notification_preferences
});

export function useEmployees(sectorId: string | undefined) {

  return useQuery({
    queryKey: [...EMPLOYEES_QUERY_KEY, sectorId],
    queryFn: async (): Promise<Employee[]> => {
      if (!sectorId) return [];

      // Caminho preferido: RPC que sanitiza dados pessoais/fotos no servidor
      // conforme os toggles do setor e o papel de quem chama (LGPD).
      const rpc = await supabase.rpc('get_sector_employees', { p_sector_id: sectorId });
      if (!rpc.error) {
        return (rpc.data || []).map(mapEmployeeRow);
      }

      // Fallback: a função ainda não foi aplicada no banco (migration_employees_sanitized.sql).
      // Lê a tabela diretamente para não quebrar o app antes da migração.
      //
      // O aviso existe porque a queda era silenciosa: a RPC também falha quando
      // a versão instalada no banco está desatualizada (projetando coluna que
      // já foi removida, por exemplo), e aí o app segue funcionando sem a
      // sanitização server-side, sem nada aparecer na tela.
      logger.warn('useEmployees: get_sector_employees falhou; lendo employees direto, sem sanitização server-side', {
        operation: 'get_sector_employees',
        sectorId,
        code: (rpc.error as { code?: string }).code,
        detalhe: rpc.error.message,
      });

      const { data: empData, error } = await supabase
        .from('employees')
        .select(`
          id, sector_id, name, short_name, key, matricula,
          status, is_support,
          notification_preferences,
          employee_records (
            id, employee_id, type, start_date, end_date, value, details,
            comment, created_at, sector_id
          )
        `)
        .eq('sector_id', sectorId)
        // Mesma ordem da RPC (migration_get_sector_employees_ordem_registros.sql).
        .order('start_date', { referencedTable: 'employee_records' })
        .order('created_at', { referencedTable: 'employee_records' })
        .order('id', { referencedTable: 'employee_records' });

      if (error) throw error;
      if (!empData) return [];

      return empData.map(mapEmployeeRow);
    },
    enabled: !!sectorId,
    // Mudanças chegam via Realtime (invalidação/atualização cirúrgica);
    // staleTime alto evita re-baixar todos os empregados ao navegar entre views.
    staleTime: 1000 * 60 * 10,
    placeholderData: keepPreviousData,
  });
}
