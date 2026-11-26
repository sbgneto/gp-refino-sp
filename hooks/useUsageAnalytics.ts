import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '../supabase';

export const USAGE_ANALYTICS_QUERY_KEY = ['usageAnalytics'];

export interface UsageKpis {
    total_events: number;
    active_users: number;
    active_sectors: number;
    top_label: string | null;
}

export interface UsageHourlyRow {
    sector_id: string;
    sector_name: string;
    hour_of_day: number;
    event_count: number;
}

export interface UsageByViewRow {
    label: string;
    category: 'tela' | 'funcao';
    event_count: number;
    distinct_users: number;
}

export interface UsageByUserRow {
    user_id: string;
    user_name: string;
    sector_id: string;
    label: string;
    event_count: number;
    last_used_at: string;
}

export interface UsageDailyRow {
    day: string;
    event_count: number;
}

export function useUsageKpis(dateFromIso: string, dateToIso: string, enabled: boolean) {
    return useQuery({
        queryKey: [...USAGE_ANALYTICS_QUERY_KEY, 'kpis', dateFromIso, dateToIso],
        queryFn: async (): Promise<UsageKpis | null> => {
            const { data, error } = await supabase.rpc('get_usage_kpis', {
                p_date_from: dateFromIso,
                p_date_to: dateToIso,
            });
            if (error) throw error;
            return (data && data[0]) || null;
        },
        enabled,
        staleTime: 5 * 60 * 1000,
        refetchOnWindowFocus: false,
        placeholderData: keepPreviousData,
    });
}

export function useUsageHourly(dateFromIso: string, dateToIso: string, enabled: boolean) {
    return useQuery({
        queryKey: [...USAGE_ANALYTICS_QUERY_KEY, 'hourly', dateFromIso, dateToIso],
        queryFn: async (): Promise<UsageHourlyRow[]> => {
            const { data, error } = await supabase.rpc('get_usage_hourly', {
                p_date_from: dateFromIso,
                p_date_to: dateToIso,
            });
            if (error) throw error;
            return data || [];
        },
        enabled,
        staleTime: 5 * 60 * 1000,
        refetchOnWindowFocus: false,
        placeholderData: keepPreviousData,
    });
}

export function useUsageByView(dateFromIso: string, dateToIso: string, sectorId: string | null, hourOfDay: number | null, enabled: boolean) {
    return useQuery({
        queryKey: [...USAGE_ANALYTICS_QUERY_KEY, 'byView', dateFromIso, dateToIso, sectorId, hourOfDay],
        queryFn: async (): Promise<UsageByViewRow[]> => {
            const { data, error } = await supabase.rpc('get_usage_by_view', {
                p_date_from: dateFromIso,
                p_date_to: dateToIso,
                p_sector_id: sectorId,
                p_hour_of_day: hourOfDay,
            });
            if (error) throw error;
            return data || [];
        },
        enabled,
        staleTime: 5 * 60 * 1000,
        refetchOnWindowFocus: false,
        placeholderData: keepPreviousData,
    });
}

export function useUsageDaily(dateFromIso: string, dateToIso: string, sectorId: string | null, enabled: boolean) {
    return useQuery({
        queryKey: [...USAGE_ANALYTICS_QUERY_KEY, 'daily', dateFromIso, dateToIso, sectorId],
        queryFn: async (): Promise<UsageDailyRow[]> => {
            const { data, error } = await supabase.rpc('get_usage_daily', {
                p_date_from: dateFromIso,
                p_date_to: dateToIso,
                p_sector_id: sectorId,
            });
            if (error) throw error;
            return data || [];
        },
        enabled,
        staleTime: 5 * 60 * 1000,
        refetchOnWindowFocus: false,
        placeholderData: keepPreviousData,
    });
}

export function useUsageByUser(dateFromIso: string, dateToIso: string, sectorId: string | null, label: string | null, hourOfDay: number | null, enabled: boolean) {
    return useQuery({
        queryKey: [...USAGE_ANALYTICS_QUERY_KEY, 'byUser', dateFromIso, dateToIso, sectorId, label, hourOfDay],
        queryFn: async (): Promise<UsageByUserRow[]> => {
            const { data, error } = await supabase.rpc('get_usage_by_user', {
                p_date_from: dateFromIso,
                p_date_to: dateToIso,
                p_sector_id: sectorId,
                p_label: label,
                p_hour_of_day: hourOfDay,
            });
            if (error) throw error;
            return data || [];
        },
        enabled,
        staleTime: 5 * 60 * 1000,
        refetchOnWindowFocus: false,
        placeholderData: keepPreviousData,
    });
}
