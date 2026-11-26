/**
 * O cliente do banco local com a MESMA forma do cliente do Supabase/PostgREST
 * que os hooks do app online usam. O build troca o módulo `../supabase` por
 * este (ver local/vite.config.mjs), então os hooks reais (`useEmployees`,
 * `useProficiency`…) rodam sem alteração e caem no banco em memória.
 *
 * Exporta os mesmos nomes de `supabase.ts`: `supabase`, `SUPABASE_URL`,
 * `SUPABASE_ANON_KEY`.
 */
import { Consulta, RespostaBanco } from './banco/consulta';
import { chamarRpc } from './banco/rpcs';
import { ErroBanco } from './banco/tabelas';
import { idDoUsuario } from './identidade';

export const ID_USUARIO_LOCAL = idDoUsuario();

function rpc(nome: string, params?: Record<string, unknown>): PromiseLike<RespostaBanco> {
  return new Promise<RespostaBanco>(resolve => setTimeout(() => {
    try {
      resolve({ data: chamarRpc(nome, params ?? {}), error: null, count: null, status: 200, statusText: 'OK' });
    } catch (e) {
      const erro = e instanceof ErroBanco ? e : new ErroBanco('XX000', e instanceof Error ? e.message : String(e));
      resolve({ data: null, error: { code: erro.code, message: erro.message, details: erro.details, hint: erro.hint }, count: null, status: 400, statusText: 'Bad Request' });
    }
  }, 0));
}

const usuario = { id: ID_USUARIO_LOCAL, email: '', user_metadata: {}, app_metadata: {} };

/** Realtime não existe no app local: canal mudo, para quem assina não quebrar. */
const canalMudo = () => {
  const c: Record<string, unknown> = {};
  c.on = () => c; c.subscribe = () => c; c.unsubscribe = async () => 'ok';
  return c;
};

export const supabase = {
  from: (nome: string): Consulta => new Consulta(nome),
  rpc,
  auth: {
    getUser: async () => ({ data: { user: usuario }, error: null }),
    getSession: async () => ({ data: { session: { user: usuario } }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() { /* nada */ } } } }),
    signInWithPassword: async () => ({ data: { user: usuario }, error: null }),
    signOut: async () => ({ error: null }),
  },
  channel: canalMudo,
  removeChannel: async () => 'ok',
};

// Nomes que `supabase.ts` também exporta (usados por outros módulos do app).
export const SUPABASE_URL = '';
export const SUPABASE_ANON_KEY = '';

export default supabase;
