/**
 * Identidade do build corrente e rotina de atualização forçada.
 *
 * Este módulo é deliberadamente SEM DEPENDÊNCIAS: `supabase.ts` importa daqui
 * para carimbar o header de versão, e qualquer import de `supabase.ts` para cá
 * fecharia um ciclo de módulos.
 *
 * Como as três peças se encaixam:
 *
 *   1. `vite.config.ts` injeta `__APP_BUILD_ID__` (epoch em segundos do build).
 *   2. `supabase.ts` manda esse número no header `X-Client-Info`.
 *   3. O banco (sql/migration_client_version_gate.sql) recusa escrita de build
 *      abaixo do mínimo publicado, com SQLSTATE `PT426` — que o PostgREST
 *      traduz em HTTP 426 Upgrade Required.
 */

/** Epoch em segundos do momento do build. Constante durante toda a sessão. */
export const APP_BUILD_ID: number = __APP_BUILD_ID__;

/** Rótulo legível do build ("2026-08-23 14:32 UTC · a1b2c3d"). */
export const APP_VERSION_LABEL: string = __APP_VERSION__;

/** Valor do header `X-Client-Info`. O banco lê o número depois do `@`. */
export const CLIENT_INFO_HEADER = `gp-refino@${APP_BUILD_ID}`;

/** Evento interno disparado quando o servidor recusa este build. */
export const APP_OUTDATED_EVENT = 'app:outdated';

/** SQLSTATE do gate no banco. PostgREST devolve `PT426` como HTTP 426. */
export const OUTDATED_SQLSTATE = 'PT426';

/** Chave do contador de tentativas automáticas de atualização (por aba). */
const ATTEMPTS_KEY = 'gp:update-attempts';

/** Depois de 2 recargas automáticas sem resolver, para de recarregar sozinho. */
const MAX_AUTO_ATTEMPTS = 2;

/** Teto para a limpeza antes da recarga forçada. */
const CLEANUP_TIMEOUT_MS = 5000;

/** Resolve quando a promessa terminar ou quando o prazo estourar — o que vier antes. */
function comPrazo(promise: Promise<unknown>, ms: number): Promise<unknown> {
    return Promise.race([
        promise,
        new Promise(resolve => setTimeout(resolve, ms)),
    ]);
}

/**
 * Avisa a aplicação de que este build foi recusado. O `AppUpdateGate` escuta e
 * bloqueia a tela.
 */
export function notifyOutdatedClient(): void {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(APP_OUTDATED_EVENT));
}

function readAttempts(): number {
    try {
        return Number(sessionStorage.getItem(ATTEMPTS_KEY)) || 0;
    } catch {
        return 0;
    }
}

function writeAttempts(value: number): void {
    try {
        sessionStorage.setItem(ATTEMPTS_KEY, String(value));
    } catch {
        // sessionStorage indisponível (modo privado antigo): segue sem contador.
    }
}

/** Zera o contador de tentativas. Chamado quando o build já está em dia. */
export function clearUpdateAttempts(): void {
    try {
        sessionStorage.removeItem(ATTEMPTS_KEY);
    } catch {
        // sem contador para limpar
    }
}

/** Já esgotou as tentativas automáticas nesta aba? */
export function autoUpdateExhausted(): boolean {
    return readAttempts() >= MAX_AUTO_ATTEMPTS;
}

/**
 * Força o cliente a assumir o build mais novo: atualiza o service worker, limpa
 * os caches do Workbox e recarrega.
 *
 * Não desregistra o service worker de propósito — desregistrar invalidaria a
 * `PushSubscription` do usuário (`push_subscriptions`), e ele perderia os
 * lembretes de turno até reassinar.
 *
 * `auto: true` respeita o teto de tentativas, para não entrar em laço de
 * recarga quando o deploy novo simplesmente ainda não subiu (ou houve
 * rollback). O clique manual do usuário sempre recarrega.
 */
export async function forceAppUpdate({ auto = false }: { auto?: boolean } = {}): Promise<void> {
    if (auto) {
        const attempts = readAttempts();
        if (attempts >= MAX_AUTO_ATTEMPTS) return;
        writeAttempts(attempts + 1);
    }

    // A recarga é o que importa; a limpeza é preparo. Rede ruim não pode deixar
    // o usuário preso olhando o botão desabilitado, então cada passo tem prazo.
    await comPrazo((async () => {
        try {
            const registration = await navigator.serviceWorker?.getRegistration();
            await registration?.update();
        } catch {
            // Sem service worker (ou update falhou): a recarga abaixo ainda vale.
        }

        try {
            if ('caches' in window) {
                const keys = await caches.keys();
                await Promise.all(keys.map(key => caches.delete(key)));
            }
        } catch {
            // Sem Cache Storage: idem.
        }
    })(), CLEANUP_TIMEOUT_MS);

    window.location.reload();
}
