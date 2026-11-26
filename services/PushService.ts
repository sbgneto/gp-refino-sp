import { supabase } from '../supabase';
import { logger } from '../utils/logger';

export interface UserPushRequest {
    /** Setor de origem do evento (destinatários são resolvidos entre os membros ACTIVE). */
    sectorId: string;
    title: string;
    body: string;
    /** URL relativa aberta ao clicar na notificação (padrão '/'). */
    url?: string;
    /** Tag do navegador: notificações com a mesma tag se substituem. */
    tag?: string;
    /** true = enviar para todos os membros ACTIVE do setor (substitui o antigo grupo do Telegram). */
    broadcast?: boolean;
    /** IDs de empregados cujos usuários vinculados devem receber a notificação. */
    employeeIds?: string[];
    /** Tipo do evento automático, registrado no histórico (ALLOCATION_UPDATE, etc). */
    eventType?: string;
}

/**
 * Envio disparado por uma pessoa, não por um evento do sistema.
 *
 * `origin` define a permissão exigida no servidor:
 *   MANUAL      -> MANAGE_PUSH_NOTIFICATIONS (Central de Notificações Push)
 *   OPPORTUNITY -> MANAGE_SCHEDULE (divulgação de vaga pela janela de alocação)
 */
export interface ManualPushRequest {
    sectorId: string;
    origin?: 'MANUAL' | 'OPPORTUNITY';
    title: string;
    body: string;
    url?: string;
    tag?: string;
    broadcast?: boolean;
    employeeIds?: string[];
    /** Regra de segmentação usada, guardada no histórico para exibição. */
    audience?: unknown;
    /**
     * 'HIGH' (padrão no envio manual) acorda o aparelho e entrega na hora;
     * 'NORMAL' pode ser adiada até o aparelho sair do modo de economia.
     * Não altera a aparência da notificação.
     */
    urgency?: 'NORMAL' | 'HIGH';
}

export interface PushCampaignResult {
    ok: boolean;
    sent: number;
    failed: number;
    recipients: number;
    messageId?: string | null;
    reason?: string;
}

/**
 * Envia notificações Web Push de eventos do app para usuários do setor,
 * via Edge Function `send-user-push` (que resolve destinatários e usa as
 * assinaturas de `push_subscriptions`).
 *
 * O remetente nunca recebe push da própria ação (filtrado na Edge Function).
 */
class PushService {
    /**
     * Dispara o envio sem bloquear o fluxo do caller (fire-and-forget).
     * Falhas são apenas logadas — notificação não é operação crítica.
     */
    send(request: UserPushRequest): void {
        if (!request.broadcast && !(request.employeeIds && request.employeeIds.length > 0)) {
            return; // Sem destinatários, não há o que enviar
        }

        (async () => {
            try {
                const { error } = await supabase.functions.invoke('send-user-push', {
                    body: {
                        sector_id: request.sectorId,
                        title: request.title,
                        body: request.body,
                        url: request.url,
                        tag: request.tag,
                        broadcast: request.broadcast === true,
                        employee_ids: request.employeeIds || [],
                        // Sem `origin`: a Edge Function trata como EVENT, o
                        // caminho de sempre. Só o event_type é novo, e opcional.
                        event_type: request.eventType
                    }
                });
                if (error) {
                    logger.warn('PushService: falha ao enviar notificação push', { error: error.message });
                }
            } catch (err: any) {
                logger.warn('PushService: erro inesperado ao enviar notificação push', { error: err?.message });
            }
        })();
    }

    /**
     * Dispara um envio manual composto na Central de Notificações Push.
     *
     * Diferente de `send`, é bloqueante: o painel precisa dos números reais para
     * mostrar o resultado. Marca `origin: 'MANUAL'`, o que faz a Edge Function
     * exigir MANAGE_PUSH_NOTIFICATIONS e incluir o remetente entre os
     * destinatários (nos envios automáticos ele é excluído).
     *
     * O teto de 100 destinatários por chamada é da Edge Function; acima disso
     * ela devolve erro em vez de truncar em silêncio. Fatiar é responsabilidade
     * do caller.
     */
    async sendCampaign(request: ManualPushRequest): Promise<PushCampaignResult> {
        try {
            const { data, error } = await supabase.functions.invoke('send-user-push', {
                body: {
                    sector_id: request.sectorId,
                    title: request.title,
                    body: request.body,
                    url: request.url,
                    tag: request.tag,
                    broadcast: request.broadcast === true,
                    employee_ids: request.employeeIds || [],
                    origin: request.origin || 'MANUAL',
                    audience: request.audience,
                    urgency: request.urgency
                }
            });
            if (error) {
                logger.warn('PushService: falha ao enviar notificação manual', { error: error.message });
                return { ok: false, sent: 0, failed: 0, recipients: 0, reason: error.message };
            }
            return {
                ok: true,
                sent: data?.sent ?? 0,
                failed: data?.failed ?? 0,
                recipients: data?.recipients ?? 0,
                messageId: data?.messageId ?? null,
                reason: data?.reason
            };
        } catch (err: any) {
            logger.warn('PushService: erro inesperado no envio manual', { error: err?.message });
            return { ok: false, sent: 0, failed: 0, recipients: 0, reason: err?.message };
        }
    }

    /**
     * Envia o texto real da composição apenas para os dispositivos do próprio
     * usuário, para conferir como a notificação chega antes do disparo.
     */
    async sendPreviewToSelf(
        request: { sectorId: string; title: string; body: string; url?: string }
    ): Promise<{ ok: boolean; sent: number; reason?: string }> {
        try {
            const { data, error } = await supabase.functions.invoke('send-user-push', {
                body: {
                    sector_id: request.sectorId,
                    title: request.title,
                    body: request.body,
                    url: request.url || '/',
                    tag: 'push-preview',
                    test: true
                }
            });
            if (error) {
                logger.warn('PushService: falha ao enviar prévia', { error: error.message });
                return { ok: false, sent: 0, reason: error.message };
            }
            return { ok: true, sent: data?.sent ?? 0, reason: data?.reason };
        } catch (err: any) {
            logger.warn('PushService: erro inesperado ao enviar prévia', { error: err?.message });
            return { ok: false, sent: 0, reason: err?.message };
        }
    }

    /**
     * Envia uma notificação de teste apenas para os dispositivos do próprio
     * usuário (modo `test` da Edge Function, que dispensa o filtro de remetente).
     * Diferente de `send`, aguarda a resposta para dar feedback na tela.
     */
    async sendTest(sectorId: string): Promise<{ ok: boolean; sent: number; reason?: string }> {
        try {
            const { data, error } = await supabase.functions.invoke('send-user-push', {
                body: {
                    sector_id: sectorId,
                    title: '🔔 Notificação de teste',
                    body: 'Tudo certo! Este dispositivo está recebendo as notificações do GP Refino.',
                    url: '/',
                    tag: 'push-test',
                    test: true
                }
            });
            if (error) {
                logger.warn('PushService: falha ao enviar notificação de teste', { error: error.message });
                return { ok: false, sent: 0, reason: error.message };
            }
            return { ok: true, sent: data?.sent ?? 0, reason: data?.reason };
        } catch (err: any) {
            logger.warn('PushService: erro inesperado ao enviar notificação de teste', { error: err?.message });
            return { ok: false, sent: 0, reason: err?.message };
        }
    }
}

export const pushService = new PushService();
