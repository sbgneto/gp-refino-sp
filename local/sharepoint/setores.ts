/**
 * Multissetor: um app central e UMA PASTA POR SETOR.
 *
 * ```
 * SiteAssets/gp-pessoal.js                          o app (um só)
 * SiteAssets/GP/setores/<slug>/dados.json           retrato do setor
 * SiteAssets/GP/setores/<slug>/auditoria.json       histórico importado (leitura)
 * SiteAssets/GP/setores/<slug>/auditoria-offline.json   o que foi feito no app
 * SiteAssets/GP/setores/<slug>/setor.json           manifesto { nome }
 * ```
 *
 * O isolamento entre setores é a PERMISSÃO NATIVA da pasta no SharePoint: quem
 * não tem acesso à pasta não a vê na listagem (o SharePoint já filtra) e recebe
 * 403 no REST. O papel dentro do setor é do app (`acessosSharePoint.ts`).
 *
 * **Setor legado**: sites que já rodavam na versão de um setor por site têm o
 * retrato direto em `SiteAssets/gp-pessoal-dados.json`. Ele aparece como o setor
 * especial `legado`, com os nomes de arquivo antigos, sem exigir migração.
 */
import { slugify } from '../../utils/stringUtils';

export const BIBLIOTECA = 'SiteAssets';
export const PASTA_SETORES = `${BIBLIOTECA}/GP/setores`;
export const SLUG_LEGADO = 'legado';

export interface ArquivosDoSetor {
  dados: string;
  auditoria: string;
  auditoriaOffline: string;
  /** Manifesto com o nome de exibição; vazio no setor legado. */
  manifesto: string;
}

export interface Setor {
  slug: string;
  nome: string;
  /** Pasta que guarda os arquivos, relativa ao site. */
  pasta: string;
  legado: boolean;
  arq: ArquivosDoSetor;
}

/** O que o módulo precisa do cliente — o `SharePointClient` real satisfaz; testes usam um falso. */
export interface ClienteSetores {
  arquivoExiste(pasta: string, nome: string): Promise<boolean>;
  listarPastas(pasta: string): Promise<string[]>;
  garantirPasta(pasta: string): Promise<void>;
  baixarArquivo(relativoServidor: string): Promise<string | null>;
  subirArquivo(pasta: string, nome: string, conteudo: string | Blob): Promise<string>;
  readonly caminhoServidor: string;
}

/** Slug aceito como nome de pasta: minúsculas, números e hífen; não pode ser o reservado do legado. */
export function slugValido(slug: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,39}$/.test(slug) && slug !== SLUG_LEGADO;
}

/** Slug a partir do nome do setor ("Destilação Caldeiras" → "destilacao-caldeiras"). */
export function slugDoNome(nome: string): string {
  return slugify(nome).slice(0, 40).replace(/-+$/, '');
}

export function setorDaPasta(slug: string, nome: string = slug): Setor {
  const pasta = `${PASTA_SETORES}/${slug}`;
  return {
    slug, nome, pasta, legado: false,
    arq: { dados: 'dados.json', auditoria: 'auditoria.json', auditoriaOffline: 'auditoria-offline.json', manifesto: 'setor.json' },
  };
}

export function setorLegado(nome = 'Setor (arquivo antigo)'): Setor {
  return {
    slug: SLUG_LEGADO, nome, pasta: BIBLIOTECA, legado: true,
    arq: { dados: 'gp-pessoal-dados.json', auditoria: 'gp-pessoal-auditoria.json', auditoriaOffline: 'gp-pessoal-auditoria-offline.json', manifesto: '' },
  };
}

/** Caminho relativo ao servidor de um arquivo do setor (o que `baixarArquivo` espera). */
export function caminhoDoArquivo(sp: Pick<ClienteSetores, 'caminhoServidor'>, setor: Setor, qual: keyof ArquivosDoSetor): string {
  return `${sp.caminhoServidor}/${setor.pasta}/${setor.arq[qual]}`.replace(/\/+/g, '/');
}

async function lerNome(sp: ClienteSetores, slug: string): Promise<string> {
  const base = setorDaPasta(slug);
  try {
    const txt = await sp.baixarArquivo(caminhoDoArquivo(sp, base, 'manifesto'));
    const nome = txt ? (JSON.parse(txt) as { nome?: string }).nome : undefined;
    return nome && nome.trim() ? nome.trim() : slug;
  } catch { return slug; }
}

/**
 * Setores que o usuário enxerga: as pastas de `GP/setores` (já filtradas pela
 * permissão do SharePoint) e, se existir, o setor legado. Ordenados por nome.
 */
export async function listarSetores(sp: ClienteSetores): Promise<Setor[]> {
  const [slugs, temLegado] = await Promise.all([
    sp.listarPastas(PASTA_SETORES),
    sp.arquivoExiste(BIBLIOTECA, setorLegado().arq.dados),
  ]);
  const novos = await Promise.all(slugs.map(async s => setorDaPasta(s, await lerNome(sp, s))));
  const todos = temLegado ? [setorLegado(), ...novos] : novos;
  return todos.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

export async function setorExiste(sp: ClienteSetores, slug: string): Promise<boolean> {
  return (await sp.listarPastas(PASTA_SETORES)).includes(slug);
}

/** Cria a pasta do setor e grava o manifesto. Recusa slug inválido ou já existente. */
export async function criarPastaDoSetor(sp: ClienteSetores, nome: string): Promise<Setor> {
  const slug = slugDoNome(nome);
  if (!slugValido(slug)) {
    throw new Error(slug === SLUG_LEGADO ? 'Esse nome é reservado. Use outro.' : 'Nome do setor inválido: use letras e números.');
  }
  if (await setorExiste(sp, slug)) throw new Error(`Já existe o setor "${slug}".`);
  const setor = setorDaPasta(slug, nome.trim());
  await sp.garantirPasta(setor.pasta);
  await sp.subirArquivo(setor.pasta, setor.arq.manifesto, JSON.stringify({ nome: setor.nome }));
  return setor;
}
