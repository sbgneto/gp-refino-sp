/**
 * Dados de UM setor (o "retrato" — dados.json — e a auditoria) numa pasta de
 * biblioteca do SharePoint. Todas as funções recebem o `Setor` (ver `setores.ts`):
 * quem decide o caminho dos arquivos é ele, então o mesmo código serve ao setor
 * em pasta própria e ao setor legado (um site = um setor).
 *
 * Reutiliza `snapshotAtual`/`importarSnapshot`: muda só ONDE o arquivo mora
 * (REST same-origin, quase instantâneo).
 */
import { importarSnapshot, Snapshot, MetaPessoal } from '../snapshot';
import { snapshotAtual } from '../sincronizarPasta';
import { snapshotSetorNovo } from './setorDoZero';
import { estado, Linha } from '../banco/estado';
import { ClienteSetores, Setor, caminhoDoArquivo, criarPastaDoSetor } from './setores';

// Ids do arquivo-base de auditoria lidos nesta sessão: o arquivo offline é tudo
// que NÃO está na base (os logs criados aqui). Fica em módulo porque o editor
// regrava só os offline, sem reenviar o histórico importado a cada alteração.
// `carregarAuditoria` reinicia isto a cada carga (troca de setor inclusive).
let idsBaseAuditoria = new Set<string>();

/** Caminho relativo ao servidor do arquivo de dados do setor. */
export function caminhoDados(sp: Pick<ClienteSetores, 'caminhoServidor'>, setor: Setor): string {
  return caminhoDoArquivo(sp, setor, 'dados');
}

/** Lê o retrato do setor para o banco em memória. null se o arquivo ainda não existe. */
export async function carregarDados(sp: ClienteSetores, setor: Setor): Promise<MetaPessoal | null> {
  const txt = await sp.baixarArquivo(caminhoDados(sp, setor));
  if (!txt) return null;
  return importarSnapshot(JSON.parse(txt) as Snapshot);
}

/** Grava o retrato atual na pasta do setor (só o editor chama). */
export async function salvarDados(sp: ClienteSetores, setor: Setor, meta: MetaPessoal): Promise<void> {
  await sp.subirArquivo(setor.pasta, setor.arq.dados, JSON.stringify(snapshotAtual(meta)));
}

/** Lê os arquivos de auditoria do setor (base histórica + offline) para o banco. */
export async function carregarAuditoria(sp: ClienteSetores, setor: Setor): Promise<void> {
  const ler = async (qual: 'auditoria' | 'auditoriaOffline'): Promise<Linha[]> => {
    try {
      const txt = await sp.baixarArquivo(caminhoDoArquivo(sp, setor, qual));
      if (!txt) return [];
      const v = JSON.parse(txt);
      return Array.isArray(v) ? v as Linha[] : [];
    } catch { return []; }
  };
  const [base, offline] = await Promise.all([ler('auditoria'), ler('auditoriaOffline')]);
  idsBaseAuditoria = new Set(base.map(l => l.id as string));
  // Dedup por id (base manda); garante id para linhas sem id.
  const porId = new Map<string, Linha>();
  for (const l of [...base, ...offline]) {
    const id = (l.id as string) || crypto.randomUUID();
    if (!porId.has(id)) porId.set(id, { ...l, id });
  }
  estado.definirTabela('audit_logs', [...porId.values()]);
}

/** Grava SÓ os logs criados no app (fora da base) no arquivo offline do setor. */
export async function salvarAuditoria(sp: ClienteSetores, setor: Setor): Promise<void> {
  const offline = estado.tabela('audit_logs').filter(l => !idsBaseAuditoria.has(l.id as string));
  await sp.subirArquivo(setor.pasta, setor.arq.auditoriaOffline, JSON.stringify(offline));
}

/**
 * Importa o arquivo de um setor (o que o admin escolheu) criando a pasta dele.
 * O nome do setor vem do próprio arquivo. O arquivo é validado ANTES de criar
 * qualquer pasta, para um arquivo inválido não deixar um setor vazio para trás.
 */
export async function importarSetor(sp: ClienteSetores, texto: string): Promise<{ setor: Setor; meta: MetaPessoal }> {
  const snap = JSON.parse(texto) as Snapshot;
  const meta = await importarSnapshot(snap); // valida o formato (lança se inválido)
  const setor = await criarPastaDoSetor(sp, snap.setor.name);
  await salvarDados(sp, setor, meta);
  return { setor, meta };
}

/** Cria um setor NOVO (do zero) com os defaults do Refino, em pasta própria. */
export async function criarSetorDoZero(sp: ClienteSetores, nome: string): Promise<{ setor: Setor; meta: MetaPessoal }> {
  const setor = await criarPastaDoSetor(sp, nome); // recusa nome inválido ou repetido
  const meta = await importarSnapshot(snapshotSetorNovo(nome.trim()));
  await salvarDados(sp, setor, meta);
  return { setor, meta };
}
