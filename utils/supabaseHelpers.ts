import { supabase } from '../supabase';

/**
 * Busca paginada genérica para tabelas Supabase que podem exceder 1000 linhas.
 * Substitui o loop while(hasMore) { range(from, from+limit-1) } repetido em múltiplos hooks.
 *
 * @param buildQuery - Função que recebe o cliente supabase e retorna a query (sem .range()).
 * @param options.pageSize - Tamanho de cada página (padrão: 1000).
 * @param options.maxRows - Limite máximo de linhas a buscar (padrão: sem limite).
 */
export async function paginatedFetch<T = any>(
    buildQuery: (client: typeof supabase) => any,
    options?: { pageSize?: number; maxRows?: number }
): Promise<T[]> {
    const pageSize = options?.pageSize ?? 1000;
    const maxRows = options?.maxRows;
    let allData: T[] = [];
    let from = 0;
    let hasMore = true;

    while (hasMore) {
        const { data, error } = await buildQuery(supabase).range(from, from + pageSize - 1);
        if (error) throw error;

        if (data && data.length > 0) {
            allData = [...allData, ...data];
            from += pageSize;
            hasMore = data.length === pageSize;
            if (maxRows && allData.length >= maxRows) hasMore = false;
        } else {
            hasMore = false;
        }
    }

    return allData;
}
