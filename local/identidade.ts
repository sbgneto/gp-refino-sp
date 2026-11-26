/**
 * Identidade deste navegador e o papel (editor único × visualizador).
 *
 * Sem banco e sem login, o "usuário" é um id gerado por navegador. O modo de
 * edição é escolhido por quem abre: só UM editor por vez (decisão do usuário,
 * para não precisar de fusão multiusuário). O editor é quem gera as mudanças;
 * os demais abrem em leitura. A troca de papel é manual e guardada localmente.
 */

const ID = 'gp_pessoal_id_navegador';
const NOME = 'gp_pessoal_nome';
const MODO = 'gp_pessoal_modo'; // 'editor' | 'leitura'

function ler(chave: string): string | null {
  try { return localStorage.getItem(chave); } catch { return null; }
}
function gravar(chave: string, valor: string): void {
  try { localStorage.setItem(chave, valor); } catch { /* modo anônimo: fica só em memória */ }
}

export function idDoUsuario(): string {
  let id = ler(ID);
  if (!id) { id = crypto.randomUUID(); gravar(ID, id); }
  return id;
}

export function nomeDoUsuario(): string {
  return ler(NOME) ?? '';
}
export function definirNome(nome: string): void {
  gravar(NOME, nome.trim());
}

export type Modo = 'editor' | 'leitura';

export function modoAtual(): Modo {
  return ler(MODO) === 'editor' ? 'editor' : 'leitura';
}
export function definirModo(modo: Modo): void {
  gravar(MODO, modo);
}

/* --- Usuário logado (empregado escolhido/identificado) --- */

const USUARIO = 'gp_pessoal_usuario'; // id do empregado logado

export function usuarioLogadoId(): string | null {
  return ler(USUARIO);
}
export function definirUsuarioLogado(empId: string): void {
  gravar(USUARIO, empId);
}
export function sairUsuario(): void {
  try { localStorage.removeItem(USUARIO); } catch { /* nada */ }
}

/**
 * Usuário do Windows passado pelo atalho `.bat` como `?u=CHAVE`
 * (equivalente ao `Environ("USERNAME")` do Excel). Vazio se abriram o HTML
 * direto. A associação à chave do empregado é feita por quem chama.
 */
export function usuarioDoWindows(): string | null {
  try {
    const u = new URLSearchParams(location.search).get('u');
    return u ? u.trim() : null;
  } catch { return null; }
}
