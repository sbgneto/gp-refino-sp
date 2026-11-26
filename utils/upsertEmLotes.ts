/**
 * Grava um array grande em lotes, partindo ao meio o lote que estourar o
 * `statement_timeout`.
 *
 * As importações SAP/SPT regravam a base inteira (30 mil notas no setor DC) e
 * cada linha remonta dois índices GIN de trigrama (`search_text` e
 * `sap_tag_chave`). Um lote de 500 costuma levar 1–2 s, mas de vez em quando um
 * deles pega a limpeza da pending list do GIN, ou o autovacuum, e passa dos 8 s
 * do papel `authenticated` — 57014, que o PostgREST devolve como HTTP 500. Antes
 * isso abortava a importação no meio, com parte dos lotes gravada. O upsert é
 * idempotente, então regravar metade do lote é seguro.
 *
 * O erro que sobra SEMPRE sobe: quem chama decide o que dizer à pessoa. O
 * `robustBatchUpsert` antigo do App.tsx engolia o erro depois de 3 tentativas e
 * deixava até 500 registros sem gravar, sem ninguém saber.
 */

/** SQLSTATE de `canceling statement due to statement timeout`. */
export const STATEMENT_TIMEOUT = '57014';

/** Abaixo disso, o lote não é mais partido: o erro sobe. */
const LOTE_MINIMO = 50;

type ErroDeGravacao = { code?: string } | null;

/**
 * Erros que não melhoram tentando de novo: permissão (RLS), cliente
 * desatualizado (gate de versão, `PT426`) e violação de restrição (classe 23).
 * O timeout tem tratamento próprio (partir o lote).
 */
const ehErroDefinitivo = (code?: string) =>
  code === '42501' || code === 'PT426' || (!!code && code.startsWith('23'));

export interface OpcoesUpsertEmLotes<T> {
  /**
   * Quantas vezes gravar o MESMO lote quando o erro é transitório (rede, 5xx que
   * não é timeout). Padrão 1: sem repetição.
   */
  tentativas?: number;
  /** Espera entre tentativas, em ms, recebendo a tentativa que falhou (1, 2...). Injetável para teste. */
  esperar?: (tentativa: number) => Promise<void>;
  /** Chamado depois de cada lote gravado, com o total já gravado. */
  aoGravar?: (lote: T[], gravadasAteAgora: number) => void | Promise<void>;
}

const esperaPadrao = (tentativa: number) => new Promise<void>(r => setTimeout(r, 1000 * tentativa));

export async function upsertEmLotes<T>(
  linhas: T[],
  gravar: (lote: T[]) => PromiseLike<{ error: ErroDeGravacao }>,
  tamanhoLote = 500,
  opcoes: OpcoesUpsertEmLotes<T> = {},
): Promise<void> {
  const { tentativas = 1, esperar = esperaPadrao, aoGravar } = opcoes;
  let gravadas = 0;

  const gravarComTentativas = async (lote: T[]): Promise<ErroDeGravacao> => {
    for (let tentativa = 1; ; tentativa++) {
      const { error } = await gravar(lote);
      if (!error) return null;
      if (error.code === STATEMENT_TIMEOUT || ehErroDefinitivo(error.code) || tentativa >= tentativas) return error;
      await esperar(tentativa);
    }
  };

  const gravarLote = async (lote: T[]): Promise<void> => {
    const error = await gravarComTentativas(lote);
    if (!error) {
      gravadas += lote.length;
      await aoGravar?.(lote, gravadas);
      return;
    }
    if (error.code !== STATEMENT_TIMEOUT || lote.length <= LOTE_MINIMO) throw error;
    const meio = Math.ceil(lote.length / 2);
    await gravarLote(lote.slice(0, meio));
    await gravarLote(lote.slice(meio));
  };

  for (let i = 0; i < linhas.length; i += tamanhoLote) {
    await gravarLote(linhas.slice(i, i + tamanhoLote));
  }
}
