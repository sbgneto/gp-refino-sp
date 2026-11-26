import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase, SUPABASE_URL } from '../supabase';

/**
 * Link de assinatura do calendário .ics da escala (`calendar_feeds` + Edge
 * Function `escala-ics`). O banco guarda só o hash do token: o link completo
 * existe apenas na resposta de `gerar`, e quem o perder gera outro.
 */
export const CALENDAR_FEED_QUERY_KEY = ['calendarFeed'];

export interface CalendarFeedInfo {
    createdAt: string;
    lastAccessAt: string | null;
}

export function urlDoCalendario(token: string): string {
    return `${SUPABASE_URL}/functions/v1/escala-ics?t=${token}`;
}

/** `webcal://` faz o celular abrir o app de calendário direto na assinatura. */
export function webcalDoCalendario(token: string): string {
    return urlDoCalendario(token).replace(/^https?:\/\//, 'webcal://');
}

export function googleCalendarDoCalendario(token: string): string {
    return `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalDoCalendario(token))}`;
}

export function useCalendarFeed(sectorId: string | undefined) {
    return useQuery({
        queryKey: [...CALENDAR_FEED_QUERY_KEY, sectorId],
        queryFn: async (): Promise<CalendarFeedInfo | null> => {
            // A RLS devolve só a linha do próprio usuário (uma por setor).
            const { data, error } = await supabase
                .from('calendar_feeds')
                .select('created_at, last_access_at')
                .eq('sector_id', sectorId!)
                .maybeSingle();
            if (error) throw error;
            return data ? { createdAt: data.created_at, lastAccessAt: data.last_access_at } : null;
        },
        enabled: !!sectorId,
        staleTime: 60_000,
    });
}

const MOTIVOS: Record<string, string> = {
    nao_autenticado: 'Sua sessão expirou. Entre novamente.',
    sem_vinculo_ativo: 'Sua conta não está vinculada a um empregado ativo neste setor.',
};

export function useCalendarFeedMutations(sectorId: string | undefined) {
    const queryClient = useQueryClient();
    const invalidar = () => queryClient.invalidateQueries({ queryKey: [...CALENDAR_FEED_QUERY_KEY, sectorId] });

    const gerar = useMutation({
        mutationFn: async (): Promise<string> => {
            const { data, error } = await supabase.rpc('gerar_link_calendario', { p_sector_id: sectorId });
            if (error) throw error;
            const r = (data || {}) as { ok?: boolean; reason?: string; token?: string };
            if (!r.ok || !r.token) throw new Error((r.reason && MOTIVOS[r.reason]) || 'Não foi possível gerar o link.');
            return r.token;
        },
        onSettled: invalidar,
    });

    const revogar = useMutation({
        mutationFn: async () => {
            const { error } = await supabase.rpc('revogar_link_calendario', { p_sector_id: sectorId });
            if (error) throw error;
        },
        onSettled: invalidar,
    });

    return { gerar, revogar };
}
