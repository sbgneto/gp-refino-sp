import { useEffect } from 'react';
import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '../supabase';
import { CLIENT_INFO_HEADER, notifyOutdatedClient } from '../utils/appBuild';
import { logger } from '../utils/logger';

/** Parâmetro que a Edge Function anexa à URL de destino da notificação. */
const CLICK_PARAM = 'n';
/** Fila de cliques ainda não confirmados pelo servidor. */
const QUEUE_KEY = 'pushClicksPendentes';
/** A RPC recusa token com mais de 7 dias; guardar além disso é lixo. */
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface CliquePendente {
    token: string;
    /** Momento do clique, para descartar o que a RPC já não aceitaria. */
    at: number;
}

/**
 * Registra a abertura de uma notificação push.
 *
 * O rastreio NÃO passa pelo service worker: a Edge Function anexa `?n=<token>`
 * à URL de destino, o `sw.ts` repassa `payload.url` sem inspecionar, e o app
 * lê o token ao abrir. Assim não foi preciso alterar o service worker, que é a
 * peça capaz de deixar o app inacessível se quebrar.
 *
 * Como a chamada parte do app autenticado, a RPC exige `auth.uid()` igual ao
 * destinatário da linha — posse do token não basta. O callback do service
 * worker não teria sessão e dependeria só do token.
 *
 * O registro tem duas redes de proteção, porque a tela de destino renderiza
 * antes da chamada terminar e o celular costuma suspender a aba logo em
 * seguida (tela bloqueada, troca de app, Android matando o processo):
 *
 *   1. `keepalive` no `fetch`, para a requisição sobreviver à aba morrer;
 *   2. fila em `localStorage`, gravada ANTES de limpar a URL e só esvaziada
 *      quando o servidor responde — o que não sair agora sai na próxima
 *      abertura do app.
 *
 * Sem isso a abertura se perdia em silêncio e o painel mostrava "não aberta"
 * para notificação que o usuário tinha aberto.
 */
export function usePushClickTracking(isAuthenticated: boolean) {
    useEffect(() => {
        // Enfileira antes de limpar a URL: entre uma coisa e outra o token não
        // pode existir só em memória.
        const daUrl = new URLSearchParams(window.location.search).get(CLICK_PARAM);
        if (daUrl) {
            enfileirar(daUrl);
            limparUrl();
        }

        // A RPC precisa de sessão. Sem ela a fila espera o login.
        if (!isAuthenticated) return;

        let cancelado = false;
        void (async () => {
            for (const pendente of lerFila()) {
                if (cancelado) return;
                const expirado = Date.now() - pendente.at > TOKEN_TTL_MS;
                if (expirado || await enviarClique(pendente.token)) {
                    desenfileirar(pendente.token);
                }
            }
        })();

        return () => { cancelado = true; };
    }, [isAuthenticated]);
}

/**
 * Manda o clique para a RPC com `keepalive`, que o cliente do Supabase não
 * expõe. Por isso a chamada é um `fetch` direto ao PostgREST.
 *
 * Devolve `true` quando o servidor respondeu — aceitando ou recusando o token.
 * Recusa é definitiva (token expirado, de outro usuário, ou clique já contado:
 * a RPC é idempotente), então nos dois casos o token sai da fila. `false` é
 * falha de transporte, e aí ele fica para a próxima tentativa.
 */
async function enviarClique(token: string): Promise<boolean> {
    const { data } = await supabase.auth.getSession();
    const accessToken = data.session?.access_token;
    if (!accessToken) return false;

    try {
        const resposta = await fetch(`${SUPABASE_URL}/rest/v1/rpc/record_push_click`, {
            method: 'POST',
            keepalive: true,
            headers: {
                'Content-Type': 'application/json',
                apikey: SUPABASE_ANON_KEY,
                Authorization: `Bearer ${accessToken}`,
                'X-Client-Info': CLIENT_INFO_HEADER,
            },
            body: JSON.stringify({ p_token: token }),
        });

        // As tabelas `push_*` são deliberadamente isentas do gate de versão,
        // mas este `fetch` não passa pelo interceptador de `supabase.ts` — se
        // um dia forem gateadas, o 426 tem que acender a tela de atualização
        // em vez de virar falha silenciosa.
        if (resposta.status === 426) notifyOutdatedClient();

        if (!resposta.ok) {
            logger.warn('usePushClickTracking: servidor recusou o registro', { status: resposta.status });
            return false;
        }

        // A RPC devolve false para token desconhecido, expirado, de outra pessoa
        // ou já contabilizado. Não há o que repetir, mas vale registrar: é a
        // diferença entre "o clique não chegou" e "chegou e não casou".
        const aceito = await resposta.json().catch(() => null);
        if (aceito === false) {
            logger.warn('usePushClickTracking: token não casou com nenhum envio pendente');
        }
        return true;
    } catch (err: any) {
        logger.warn('usePushClickTracking: falha de rede ao registrar clique', { error: err?.message });
        return false;
    }
}

/** Remove `?n=` da barra de endereço: não polui a URL nem vaza o token em prints. */
function limparUrl(): void {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(CLICK_PARAM)) return;
    url.searchParams.delete(CLICK_PARAM);
    const query = url.searchParams.toString();
    window.history.replaceState({}, '', url.pathname + (query ? `?${query}` : '') + url.hash);
}

function lerFila(): CliquePendente[] {
    try {
        const bruto = localStorage.getItem(QUEUE_KEY);
        if (!bruto) return [];
        const fila = JSON.parse(bruto);
        return Array.isArray(fila) ? fila.filter(item => typeof item?.token === 'string') : [];
    } catch {
        // Modo privado ou JSON corrompido: segue sem fila.
        return [];
    }
}

function gravarFila(fila: CliquePendente[]): void {
    try {
        if (fila.length === 0) localStorage.removeItem(QUEUE_KEY);
        else localStorage.setItem(QUEUE_KEY, JSON.stringify(fila));
    } catch {
        // Sem localStorage resta a tentativa imediata, que é o caso comum.
    }
}

function enfileirar(token: string): void {
    const fila = lerFila();
    if (fila.some(item => item.token === token)) return;
    gravarFila([...fila, { token, at: Date.now() }]);
}

function desenfileirar(token: string): void {
    gravarFila(lerFila().filter(item => item.token !== token));
}
