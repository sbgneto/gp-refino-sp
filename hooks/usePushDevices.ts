import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { PushDeviceRow } from '../types';

export const PUSH_DEVICES_QUERY_KEY = ['push_devices'];

/**
 * Uma linha por assinatura Web Push (aparelho/navegador) dos membros ativos do
 * setor. Como `usePushRecipients`, passa por RPC `SECURITY DEFINER` — as
 * credenciais de envio (endpoint/p256dh/auth) nunca chegam ao cliente.
 *
 * `enabled` deve ser ligado apenas quando a aba Dispositivos estiver aberta:
 * é a consulta mais cara do painel e raramente é o que se quer ver primeiro.
 */
export function usePushDevices(sectorId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...PUSH_DEVICES_QUERY_KEY, sectorId],
    queryFn: async (): Promise<PushDeviceRow[]> => {
      if (!sectorId) return [];

      const { data, error } = await supabase.rpc('get_sector_push_devices', {
        p_sector_id: sectorId,
      });

      if (error) throw error;
      if (!data) return [];

      return (data as any[]).map(d => ({
        subscriptionId: d.subscription_id,
        userId: d.user_id,
        employeeId: d.employee_id,
        employeeName: d.employee_name,
        userAgent: d.user_agent,
        endpointProvider: d.endpoint_provider,
        createdAt: d.created_at,
        lastUsedAt: d.last_used_at,
        sent30d: Number(d.sent_30d) || 0,
        failed30d: Number(d.failed_30d) || 0,
      }));
    },
    enabled: !!sectorId && enabled,
    staleTime: 1000 * 60,
    placeholderData: keepPreviousData,
  });
}
