import { supabase } from '../supabase';

export interface FeedbackPayload {
    userId: string;
    userName: string;
    sectorId: string;
    sectorName: string;
    rating?: number;        // 1–5 (obrigatório no popup, opcional no modo manual)
    message?: string;
    source: 'POPUP' | 'MANUAL';
}

export interface UserFeedback extends FeedbackPayload {
    id: string;
    isRead: boolean;
    createdAt: string;
}

/**
 * Chaves de localStorage/sessionStorage para controle de exibição do popup.
 */
export const getFeedbackStorageKeys = (userId: string, sectorId: string) => ({
    /** localStorage: marcado como 'true' quando o usuário enviou feedback (popup nunca reaparece) */
    submitted: `gp_feedback_submitted_${userId}_${sectorId}`,
    /** localStorage: ISO timestamp do último envio de feedback */
    lastSent: `gp_feedback_last_sent_${userId}_${sectorId}`,
    /** sessionStorage: marcado como 'true' quando o usuário dispensou o popup na sessão atual */
    dismissed: `gp_feedback_dismissed_${userId}_${sectorId}`,
});

/**
 * Marca o popup como dispensado para esta sessão (usuário clicou "Agora não").
 */
export const dismissFeedbackPopup = (userId: string, sectorId: string): void => {
    try {
        const keys = getFeedbackStorageKeys(userId, sectorId);
        sessionStorage.setItem(keys.dismissed, 'true');
    } catch { /* silent */ }
};

class FeedbackService {
    /**
     * Verifica no Supabase se o usuário já enviou algum feedback para este setor.
     */
    async hasUserSubmitted(userId: string, sectorId: string): Promise<boolean> {
        try {
            const { data, error } = await supabase
                .from('user_feedback')
                .select('id')
                .eq('user_id', userId)
                .eq('sector_id', sectorId)
                .limit(1);

            if (error) throw error;
            return !!(data && data.length > 0);
        } catch (err) {
            console.error('FeedbackService: Erro ao verificar feedback existente', err);
            return false; 
        }
    }

    /**
     * Retorna todos os feedbacks (Geralmente usado pelo administrador).
     */
    async getAll(): Promise<UserFeedback[]> {
        try {
            const { data, error } = await supabase
                .from('user_feedback')
                .select('*')
                .order('created_at', { ascending: false });

            if (error) throw error;
            return (data || []).map(f => ({
                id: f.id,
                userId: f.user_id,
                userName: f.user_name,
                sectorId: f.sector_id,
                sectorName: f.sector_name || '',
                rating: f.rating,
                message: f.message,
                source: f.source as any,
                isRead: f.is_read,
                createdAt: f.created_at
            }));
        } catch (err) {
            console.error('FeedbackService: Erro ao listar feedbacks', err);
            return [];
        }
    }

    /**
     * Conta quantos feedbacks ainda não foram lidos.
     */
    async getUnreadCount(): Promise<number> {
        try {
            const { count, error } = await supabase
                .from('user_feedback')
                .select('*', { count: 'exact', head: true })
                .eq('is_read', false);

            if (error) throw error;
            return count || 0;
        } catch (err) {
            console.error('FeedbackService: Erro ao contar feedbacks não lidos', err);
            return 0;
        }
    }

    /**
     * Marca um feedback como lido.
     */
    async markAsRead(id: string): Promise<void> {
        try {
            const { error } = await supabase
                .from('user_feedback')
                .update({ is_read: true })
                .eq('id', id);

            if (error) throw error;
        } catch (err) {
            console.error('FeedbackService: Erro ao marcar como lido', err);
        }
    }

    /**
     * Envia o feedback do usuário para o Supabase.
     */
    async submit(payload: FeedbackPayload): Promise<{ error: string | null }> {
        try {
            const { error } = await supabase.from('user_feedback').insert({
                user_id: payload.userId,
                user_name: payload.userName,
                sector_id: payload.sectorId,
                sector_name: payload.sectorName,
                rating: payload.rating,
                message: payload.message || null,
                source: payload.source,
                created_at: new Date().toISOString(),
            });

            if (error) {
                console.error('FeedbackService: Erro ao enviar feedback', error);
                return { error: error.message };
            }

            // Registrar no localStorage para controle de reexibição
            try {
                const keys = getFeedbackStorageKeys(payload.userId, payload.sectorId);
                localStorage.setItem(keys.submitted, 'true'); // Marca que este usuário já deu feedback neste setor

                if (payload.source === 'POPUP') {
                    localStorage.setItem(keys.lastSent, new Date().toISOString());
                }
            } catch { /* silent */ }

            return { error: null };
        } catch (err: any) {
            console.error('FeedbackService: Erro inesperado', err);
            return { error: 'Erro inesperado ao enviar feedback.' };
        }
    }
}

export const feedbackService = new FeedbackService();
