/**
 * O "banco" deste app É EM MEMÓRIA — não existe Supabase aqui.
 *
 * Este módulo é o backend de verdade: expõe o cliente do banco em memória
 * (`local/clienteBanco`) com a MESMA forma do cliente supabase-js (`from`,
 * `rpc`, `auth`, `channel`), para as telas e hooks reusados do GP Refino
 * rodarem sem alteração. O tipo `SupabaseClient` é só para o `tsc` casar com o
 * que esses arquivos esperam; em tempo de execução, tudo roda sobre o
 * `local/banco/` (arrays em memória + IndexedDB), carregado de uma biblioteca
 * do SharePoint. Nada fala com servidor.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase as bancoEmMemoria, SUPABASE_URL, SUPABASE_ANON_KEY } from './local/clienteBanco';

export const supabase = bancoEmMemoria as unknown as SupabaseClient;
export { SUPABASE_URL, SUPABASE_ANON_KEY };
export default supabase;
