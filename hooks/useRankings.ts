import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { Ranking, RankingEntry } from '../types';

export const RANKINGS_QUERY_KEY = ['rankings'];

export function useRankings(sectorId: string | undefined) {
  return useQuery({
    queryKey: [...RANKINGS_QUERY_KEY, sectorId],
    staleTime: 15 * 60 * 1000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      if (!sectorId) return { rankings: [], entries: [] };

      const [resRankings, resEntries] = await Promise.all([
        supabase.from('rankings').select('*').eq('sector_id', sectorId).order('year', { ascending: false }).order('created_at', { ascending: false }),
        supabase.from('ranking_entries').select('*').eq('sector_id', sectorId)
      ]);

      if (resRankings.error) throw resRankings.error;
      if (resEntries.error) throw resEntries.error;

      const rankings: Ranking[] = resRankings.data || [];
      const entries: RankingEntry[] = resEntries.data || [];

      return { rankings, entries };
    },
    enabled: !!sectorId,
    placeholderData: keepPreviousData,
  });
}
