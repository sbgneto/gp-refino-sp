/**
 * O service worker guarda em disco as respostas REST do Supabase (cache
 * `supabase-api`, ver `sw.ts`) para sustentar o modo offline. São dados
 * autenticados e sensíveis — alocações e `employee_records`, que incluem férias,
 * faltas e PHT. Deslogar tem que apagá-los: num terminal compartilhado de
 * planta, o próximo usuário do mesmo navegador acessaria o cache do anterior.
 */

const API_CACHE_NAME = 'supabase-api';

/**
 * Apaga o cache de API. Tenta pelo service worker (dono do cache) e também
 * direto pela `caches` API da janela, porque logo depois de instalar o SW a
 * página ainda não é controlada por ele e o `postMessage` cairia no vazio.
 * Nunca lança: falhar a limpeza não pode impedir o logout.
 */
export async function clearApiCache(): Promise<void> {
    try {
        navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR_API_CACHE' });
    } catch {
        // Sem service worker ativo: a limpeza direta abaixo resolve.
    }

    try {
        if ('caches' in window) {
            await caches.delete(API_CACHE_NAME);
        }
    } catch {
        // Sem Cache Storage (ou acesso negado): nada a limpar.
    }
}
