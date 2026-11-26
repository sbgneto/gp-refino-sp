/**
 * Trava de edição (lease): só UM editor por vez, e com proteção para ninguém
 * ficar segurando a edição para sempre.
 *
 * - **Expira sozinha** (TTL): a trava vale por `TTL_MS` após a última
 *   renovação. Se o editor fecha a aba ou trava, ela caduca e outro assume.
 * - **Heartbeat**: enquanto edita, o app renova a trava a cada `HEARTBEAT_MS`.
 * - **Saída por inatividade**: `IDLE_MS` sem interação → sai do modo edição.
 * - **Saída explícita**: botão "Sair da edição" libera na hora.
 *
 * A trava mora no armazenamento COMPARTILHADO (a pasta do OneDrive, quando
 * ligada) para os outros enxergarem quem edita. Aqui ela usa um armazém
 * abstrato (`ArmazemTrava`); a implementação de pasta entra depois.
 */

export interface Trava {
  editorId: string;
  editorNome: string;
  adquiridaEm: number; // epoch ms
  renovadaEm: number;
  expiraEm: number;    // renovadaEm + TTL_MS
}

export const TTL_MS = 5 * 60 * 1000;       // a trava vale 5 min após a última renovação
export const HEARTBEAT_MS = 60 * 1000;     // renova a cada 1 min
export const IDLE_MS = 10 * 60 * 1000;     // sai sozinho após 10 min sem interação

export type EstadoTrava = 'livre' | 'minha' | 'de-outro' | 'expirada';

/** Decide o estado da trava do ponto de vista de `euId`, no instante `agora`. Puro. */
export function estadoDaTrava(trava: Trava | null, euId: string, agora: number): EstadoTrava {
  if (!trava) return 'livre';
  if (agora >= trava.expiraEm) return trava.editorId === euId ? 'livre' : 'expirada';
  return trava.editorId === euId ? 'minha' : 'de-outro';
}

/** Dá para assumir a edição? (livre ou de alguém cuja trava já caducou) */
export function podeAssumir(trava: Trava | null, agora: number): boolean {
  const e = estadoDaTrava(trava, '\u0000nenhum', agora);
  return e === 'livre' || e === 'expirada';
}

export function novaTrava(euId: string, nome: string, agora: number): Trava {
  return { editorId: euId, editorNome: nome, adquiridaEm: agora, renovadaEm: agora, expiraEm: agora + TTL_MS };
}

export function renovar(trava: Trava, agora: number): Trava {
  return { ...trava, renovadaEm: agora, expiraEm: agora + TTL_MS };
}

/** Armazém onde a trava é lida/gravada. Compartilhado entre quem usa a mesma base. */
export interface ArmazemTrava {
  ler(): Promise<Trava | null>;
  gravar(t: Trava): Promise<void>;
  limpar(): Promise<void>;
}

/**
 * Implementação atual: `localStorage` — compartilha entre ABAS do mesmo
 * navegador (suficiente para desenvolver e testar a proteção). A troca para a
 * pasta do OneDrive (compartilhamento real entre pessoas) é o próximo passo.
 */
const CHAVE = 'gp_pessoal_trava';

export const armazemLocal: ArmazemTrava = {
  async ler() {
    try {
      const txt = localStorage.getItem(CHAVE);
      return txt ? (JSON.parse(txt) as Trava) : null;
    } catch { return null; }
  },
  async gravar(t) {
    try { localStorage.setItem(CHAVE, JSON.stringify(t)); } catch { /* anônimo */ }
  },
  async limpar() {
    try { localStorage.removeItem(CHAVE); } catch { /* anônimo */ }
  },
};
