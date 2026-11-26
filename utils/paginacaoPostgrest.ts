/**
 * Teto de linhas por resposta do PostgREST. Pedir mais com `.limit()` não
 * adianta: a resposta vem cortada no teto, sem erro nenhum.
 */
export const PAGINA_POSTGREST = 1000;

/**
 * Busca todas as páginas de uma consulta. `montar` recebe o intervalo
 * `.range(de, ate)` e precisa de uma ordenação TOTAL (desempate por `id`), senão
 * a mesma linha pode cair em duas páginas e outra em nenhuma.
 */
export async function todasAsPaginas<T>(montar: (de: number, ate: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let de = 0; ; de += PAGINA_POSTGREST) {
    const { data, error } = await montar(de, de + PAGINA_POSTGREST - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < PAGINA_POSTGREST) return out;
  }
}
