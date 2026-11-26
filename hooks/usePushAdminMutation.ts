import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { PUSH_RECIPIENTS_QUERY_KEY } from './usePushRecipients';
import { PUSH_DEVICES_QUERY_KEY } from './usePushDevices';
import { PUSH_CAMPAIGNS_QUERY_KEY } from './usePushCampaigns';

/**
 * Mutações da Central de Notificações Push.
 *
 * Cada mutação invalida as chaves mais estreitas possíveis — nunca
 * EMPLOYEES_QUERY_KEY nem o setor inteiro.
 */
export function usePushAdminMutation(sectorId: string | undefined) {
  const queryClient = useQueryClient();

  const invalidateRecipients = () =>
    queryClient.invalidateQueries({ queryKey: [...PUSH_RECIPIENTS_QUERY_KEY, sectorId] });
  const invalidateDevices = () =>
    queryClient.invalidateQueries({ queryKey: [...PUSH_DEVICES_QUERY_KEY, sectorId] });

  /** Remove a assinatura de um aparelho de terceiro (limpeza de assinatura inválida). */
  const removeDevice = useMutation({
    mutationFn: async (subscriptionId: string) => {
      if (!sectorId) throw new Error('Setor não informado.');

      const { data, error } = await supabase.rpc('admin_delete_push_subscription', {
        p_sector_id: sectorId,
        p_subscription_id: subscriptionId,
      });

      if (error) throw error;
      if (data !== true) throw new Error('Assinatura não encontrada neste setor.');
      return subscriptionId;
    },
    onSuccess: () => {
      invalidateDevices();
      invalidateRecipients();
    },
  });

  /**
   * Registra um convite para ativar notificações.
   *
   * Não envia push — quem não tem push não pode ser notificado por push. O
   * convite fica pendente e é exibido à pessoa na próxima vez que ela abrir o app.
   */
  const inviteToEnable = useMutation({
    mutationFn: async (input: { employeeIds: string[]; message?: string; invitedBy?: string }) => {
      if (!sectorId) throw new Error('Setor não informado.');
      if (!input.employeeIds.length) throw new Error('Selecione ao menos uma pessoa.');

      const rows = input.employeeIds.map(employeeId => ({
        sector_id: sectorId,
        employee_id: employeeId,
        invited_by: input.invitedBy || null,
        message: input.message || null,
      }));

      const { error } = await supabase.from('push_invites').insert(rows);
      if (error) throw error;
      return input.employeeIds.length;
    },
    onSuccess: invalidateRecipients,
  });

  /**
   * Apaga envios do histórico.
   *
   * `push_message_recipients.message_id` é ON DELETE CASCADE, então as linhas
   * por aparelho vão junto — é exclusão definitiva, não arquivamento. O filtro
   * por `sector_id` é redundante com a policy `push_messages_manage`, mas
   * impede que um id de outro setor entre no lote por engano.
   */
  const deleteCampaigns = useMutation({
    mutationFn: async (messageIds: string[]) => {
      if (!sectorId) throw new Error('Setor não informado.');
      if (!messageIds.length) throw new Error('Selecione ao menos um envio.');

      const { error } = await supabase
        .from('push_messages')
        .delete()
        .eq('sector_id', sectorId)
        .in('id', messageIds);

      if (error) throw error;
      return messageIds.length;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [...PUSH_CAMPAIGNS_QUERY_KEY, sectorId] });
      // As métricas de 30 dias da aba Pessoas saem de push_message_recipients,
      // que o cascade acabou de reduzir.
      invalidateRecipients();
    },
  });

  return { removeDevice, inviteToEnable, deleteCampaigns, invalidateRecipients, invalidateDevices };
}
