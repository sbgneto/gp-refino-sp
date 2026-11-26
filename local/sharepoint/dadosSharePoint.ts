/**
 * Dados do app (o "retrato" — dados.json) numa biblioteca do SharePoint, no
 * lugar da pasta do OneDrive. Reutiliza `snapshotAtual`/`importarSnapshot` do
 * app offline — muda só ONDE o arquivo mora (REST same-origin, quase instantâneo).
 */
import { SharePointClient } from './sharepointClient';
import { importarSnapshot, Snapshot, MetaPessoal } from '../snapshot';
import { snapshotAtual } from '../sincronizarPasta';
import { snapshotSetorNovo } from './setorDoZero';
import { estado, Linha } from '../banco/estado';

const PASTA = 'SiteAssets';
const ARQ = 'gp-pessoal-dados.json';
// Auditoria em arquivos PRÓPRIOS, separados do dados.json:
//  - base (histórico vindo do export online, só leitura);
//  - offline (o que foi feito no app; o editor reescreve, cresce devagar).
const ARQ_AUD_BASE = 'gp-pessoal-auditoria.json';
const ARQ_AUD_OFFLINE = 'gp-pessoal-auditoria-offline.json';

// Ids do arquivo-base lidos nesta sessão: o arquivo offline é tudo que NÃO está
// na base (os logs criados aqui). Guardado em módulo porque o editor regrava só
// os offline, sem reenviar os 60 dias de histórico a cada alteração.
let idsBaseAuditoria = new Set<string>();

/** URL relativa ao servidor do arquivo de dados. */
export function caminhoDados(sp: SharePointClient): string {
  return `${sp.caminhoServidor}/${PASTA}/${ARQ}`;
}

/** Lê o retrato da biblioteca para o banco em memória. null se ainda não existe. */
export async function carregarDados(sp: SharePointClient): Promise<MetaPessoal | null> {
  const txt = await sp.baixarArquivo(caminhoDados(sp));
  if (!txt) return null;
  return importarSnapshot(JSON.parse(txt) as Snapshot);
}

/** Grava o retrato atual na biblioteca (só o editor chama). */
export async function salvarDados(sp: SharePointClient, meta: MetaPessoal): Promise<void> {
  await sp.subirArquivo(PASTA, ARQ, JSON.stringify(snapshotAtual(meta)));
}

/** Lê os arquivos de auditoria (base histórica + offline) para o banco. */
export async function carregarAuditoria(sp: SharePointClient): Promise<void> {
  const ler = async (arq: string): Promise<Linha[]> => {
    try {
      const txt = await sp.baixarArquivo(`${sp.caminhoServidor}/${PASTA}/${arq}`);
      if (!txt) return [];
      const v = JSON.parse(txt);
      return Array.isArray(v) ? v as Linha[] : [];
    } catch { return []; }
  };
  const [base, offline] = await Promise.all([ler(ARQ_AUD_BASE), ler(ARQ_AUD_OFFLINE)]);
  idsBaseAuditoria = new Set(base.map(l => l.id as string));
  // Dedup por id (base manda); garante id para linhas sem id.
  const porId = new Map<string, Linha>();
  for (const l of [...base, ...offline]) {
    const id = (l.id as string) || crypto.randomUUID();
    if (!porId.has(id)) porId.set(id, { ...l, id });
  }
  estado.definirTabela('audit_logs', [...porId.values()]);
}

/** Grava SÓ os logs criados no app (fora da base) no arquivo offline. */
export async function salvarAuditoria(sp: SharePointClient): Promise<void> {
  const offline = estado.tabela('audit_logs').filter(l => !idsBaseAuditoria.has(l.id as string));
  await sp.subirArquivo(PASTA, ARQ_AUD_OFFLINE, JSON.stringify(offline));
}

/** Importa um seed (arquivo escolhido pelo admin) e o grava na biblioteca. */
export async function importarSeed(sp: SharePointClient, texto: string): Promise<MetaPessoal> {
  const meta = await importarSnapshot(JSON.parse(texto) as Snapshot);
  await salvarDados(sp, meta);
  return meta;
}

/**
 * Cria um setor NOVO (do zero) com os defaults do Refino e o grava na biblioteca.
 * Recusa se já existe um retrato (um site = um setor): o admin deve começar num
 * site vazio para não sobrescrever dados.
 */
export async function criarSetorDoZero(sp: SharePointClient, nome: string): Promise<MetaPessoal> {
  if (await sp.baixarArquivo(caminhoDados(sp))) {
    throw new Error('Este site já tem um setor. Use um site vazio para criar outro.');
  }
  const meta = await importarSnapshot(snapshotSetorNovo(nome));
  await salvarDados(sp, meta);
  return meta;
}
