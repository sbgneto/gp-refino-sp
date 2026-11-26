import { OUTDATED_SQLSTATE } from './appBuild';

/**
 * Política de retry das consultas TanStack Query.
 *
 * Repetir um erro determinístico não conserta nada e dobra a contagem de erros
 * no painel do Supabase: uma falha de permissão vira duas linhas de log com 1s
 * de diferença, uma coluna inexistente vira dois 400. O retry só ajuda em falha
 * transitória — rede, timeout, 5xx.
 */

/** Erros do PostgREST: PGRST116 (zero linhas), PGRST200 (FK), PGRST204 (coluna). */
const POSTGREST_PREFIX = 'PGRST';

/**
 * Classes de SQLSTATE que não mudam na segunda tentativa:
 * - `22` data exception (valor inválido para o tipo)
 * - `23` integrity constraint violation (unique, FK, not-null)
 * - `42` syntax error or access rule violation — inclui `42501`
 *   (privilégio insuficiente, o que RLS e os guards das RPCs levantam),
 *   `42703` (coluna inexistente) e `42P01` (tabela inexistente)
 */
const CLASSES_DETERMINISTICAS = ['22', '23', '42'];

/**
 * Status HTTP que descrevem a requisição, não o estado do servidor.
 * `426` é o gate de versão do cliente (SQLSTATE `PT426`, ver
 * sql/migration_client_version_gate.sql): repetir com o mesmo build antigo dá
 * exatamente o mesmo 426.
 */
const STATUS_DETERMINISTICOS = [400, 401, 403, 404, 406, 409, 410, 422, 426];

/** O erro é do tipo que se repete igual em toda tentativa? */
export const isDeterministicError = (error: unknown): boolean => {
    if (!error || typeof error !== 'object') return false;

    const { code, status } = error as { code?: unknown; status?: unknown };

    if (typeof status === 'number' && STATUS_DETERMINISTICOS.includes(status)) return true;

    if (typeof code === 'string') {
        if (code.startsWith(POSTGREST_PREFIX)) return true;
        if (code === OUTDATED_SQLSTATE) return true;
        if (CLASSES_DETERMINISTICAS.includes(code.slice(0, 2))) return true;
    }

    return false;
};

/**
 * Padrão do QueryClient: uma nova tentativa para falha transitória, nenhuma
 * para erro determinístico.
 */
export const shouldRetryQuery = (failureCount: number, error: unknown): boolean => {
    if (isDeterministicError(error)) return false;
    return failureCount < 1;
};
