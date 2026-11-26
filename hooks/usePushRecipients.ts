import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { PushRecipient, UserRole } from '../types';

export const PUSH_RECIPIENTS_QUERY_KEY = ['push_recipients'];

/**
 * Lista todos os empregados do setor com a situação de cada um quanto a receber
 * Web Push.
 *
 * Vai pela RPC `get_sector_push_audience` e não por um select direto porque
 * `push_subscriptions` tem RLS apenas-dono e não possui `sector_id`: a RPC é
 * `SECURITY DEFINER`, valida VIEW_PUSH_NOTIFICATIONS no corpo e projeta apenas
 * o que o painel precisa — nunca endpoint/p256dh/auth.
 *
 * `enabled` existe porque essa validação no corpo **levanta** 42501 em vez de
 * devolver lista vazia: chamar sem VIEW_PUSH_NOTIFICATIONS não degrada, erra.
 * Quem monta esta consulta fora da Central (que já está atrás de
 * `canAccessView`) precisa checar a permissão antes — ver
 * `ReinforcementOpportunityPush`, liberado por MANAGE_SCHEDULE, que é outra.
 */
export function usePushRecipients(sectorId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...PUSH_RECIPIENTS_QUERY_KEY, sectorId],
    queryFn: async (): Promise<PushRecipient[]> => {
      if (!sectorId) return [];

      const { data, error } = await supabase.rpc('get_sector_push_audience', {
        p_sector_id: sectorId,
      });

      if (error) throw error;
      if (!data) return [];

      return (data as any[]).map(r => ({
        employeeId: r.employee_id,
        userId: r.user_id,
        name: r.employee_name,
        shortName: r.employee_short_name,
        photoUrl: r.photo_url,
        memberRole: r.member_role as UserRole | null,
        memberStatus: r.member_status,
        employeeStatus: r.employee_status,
        isSupport: r.is_support === true,
        deviceCount: Number(r.device_count) || 0,
        firstSubscribedAt: r.first_subscribed_at,
        lastUsedAt: r.last_used_at,
        lastRemovedAt: r.last_removed_at,
        lastRemovedReason: r.last_removed_reason,
        clientPermission: r.client_permission,
        clientIsIos: r.client_is_ios,
        clientIsStandalone: r.client_is_standalone,
        clientReportedAt: r.client_reported_at,
        sent30d: Number(r.sent_30d) || 0,
        clicked30d: Number(r.clicked_30d) || 0,
        failed30d: Number(r.failed_30d) || 0,
        lastSentAt: r.last_sent_at,
        lastClickedAt: r.last_clicked_at,
        invitedAt: r.invited_at,
      }));
    },
    enabled: !!sectorId && enabled,
    // As tabelas de push não entram no canal Realtime (volume alto e ausência
    // de sector_id em push_subscriptions), então a atualização é por staleTime
    // mais o botão de atualizar do painel.
    staleTime: 1000 * 60,
    placeholderData: keepPreviousData,
  });
}
