import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { PushMessage, PushMessageRecipient } from '../types';

export const PUSH_CAMPAIGNS_QUERY_KEY = ['push_campaigns'];
export const PUSH_CAMPAIGN_RECIPIENTS_QUERY_KEY = ['push_campaign_recipients'];

const mapMessage = (m: any): PushMessage => ({
  id: m.id,
  sectorId: m.sector_id,
  origin: m.origin,
  eventType: m.event_type,
  title: m.title,
  body: m.body,
  bodyStored: m.body_stored !== false,
  url: m.url,
  tag: m.tag,
  audience: m.audience,
  urgency: m.urgency === 'HIGH' ? 'HIGH' : 'NORMAL',
  status: m.status,
  scheduledFor: m.scheduled_for,
  sentAt: m.sent_at,
  error: m.error,
  recipientCount: m.recipient_count ?? 0,
  deviceCount: m.device_count ?? 0,
  sentCount: m.sent_count ?? 0,
  failedCount: m.failed_count ?? 0,
  clickedCount: m.clicked_count ?? 0,
  createdBy: m.created_by,
  createdByName: m.created_by_name,
  createdAt: m.created_at,
});

/**
 * Histórico de envios do setor.
 *
 * A janela de dias é obrigatória: `push_messages` cresce com o lembrete de
 * turno (uma linha por alocação por dia), então uma consulta sem limite
 * traria dezenas de milhares de linhas.
 */
export function usePushCampaigns(sectorId: string | undefined, rangeDays: number = 30) {
  return useQuery({
    queryKey: [...PUSH_CAMPAIGNS_QUERY_KEY, sectorId, rangeDays],
    queryFn: async (): Promise<PushMessage[]> => {
      if (!sectorId) return [];

      const desde = new Date();
      desde.setDate(desde.getDate() - rangeDays);

      const { data, error } = await supabase
        .from('push_messages')
        .select(`
          id, sector_id, origin, event_type, title, body, body_stored, url, tag,
          audience, urgency, status, scheduled_for, sent_at, error,
          recipient_count, device_count, sent_count, failed_count, clicked_count,
          created_by, created_by_name, created_at
        `)
        .eq('sector_id', sectorId)
        .gte('created_at', desde.toISOString())
        .order('created_at', { ascending: false })
        .limit(1000);

      if (error) throw error;
      return (data || []).map(mapMessage);
    },
    enabled: !!sectorId,
    staleTime: 1000 * 30,
    placeholderData: keepPreviousData,
  });
}

/**
 * Destinatários de um envio específico (drill-down do histórico).
 *
 * Só dispara com o modal aberto: são centenas de linhas por broadcast.
 */
export function usePushCampaignRecipients(messageId: string | null) {
  return useQuery({
    queryKey: [...PUSH_CAMPAIGN_RECIPIENTS_QUERY_KEY, messageId],
    queryFn: async (): Promise<PushMessageRecipient[]> => {
      if (!messageId) return [];

      const { data, error } = await supabase
        .from('push_message_recipients')
        .select(`
          id, message_id, user_id, employee_id, device_label, endpoint_provider,
          status, error, sent_at, clicked_at, click_token_hash
        `)
        .eq('message_id', messageId)
        .order('sent_at', { ascending: true })
        .limit(2000);

      if (error) throw error;
      return (data || []).map(r => ({
        id: r.id,
        messageId: r.message_id,
        userId: r.user_id,
        employeeId: r.employee_id,
        deviceLabel: r.device_label,
        endpointProvider: r.endpoint_provider,
        status: r.status,
        error: r.error,
        sentAt: r.sent_at,
        clickedAt: r.clicked_at,
        // Sem token não há como saber se foi aberto — é um terceiro estado,
        // diferente de "não abriu".
        rastreado: !!r.click_token_hash,
      }));
    },
    enabled: !!messageId,
    staleTime: 1000 * 15,
  });
}
