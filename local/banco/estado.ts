/**
 * O banco em memória: cada tabela é um array de linhas (snake_case, como
 * vinham do PostgREST). A persistência (IndexedDB) e as consultas leem e
 * escrevem aqui. `aoEscrever` avisa quem precisa persistir e, no futuro,
 * publicar na pasta compartilhada.
 */
import { NomeTabela, NOMES_TABELAS } from './tabelas';

type Linha = Record<string, unknown>;

const tabelas: Record<NomeTabela, Linha[]> = Object.fromEntries(
  NOMES_TABELAS.map(nome => [nome, [] as Linha[]]),
) as unknown as Record<NomeTabela, Linha[]>;

/** Metadados do app (setor carregado, origem do seed), fora das tabelas de domínio. */
let meta: Record<string, unknown> = {};

type OuvinteEscrita = (tabela: NomeTabela) => void;
const ouvintes: OuvinteEscrita[] = [];

export const estado = {
  tabela(nome: NomeTabela): Linha[] {
    return tabelas[nome];
  },
  definirTabela(nome: NomeTabela, linhas: Linha[]): void {
    tabelas[nome] = linhas;
  },
  meta(): Record<string, unknown> {
    return meta;
  },
  definirMeta(novo: Record<string, unknown>): void {
    meta = novo;
  },
  /** Marca uma tabela como alterada: dispara persistência (e, depois, compartilhamento). */
  aoEscrever(tabela: NomeTabela): void {
    for (const ouvinte of ouvintes) ouvinte(tabela);
  },
  ouvirEscrita(ouvinte: OuvinteEscrita): void {
    ouvintes.push(ouvinte);
  },
};

export type { Linha };
