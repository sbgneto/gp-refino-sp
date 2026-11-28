/**
 * Controle de acesso do app no SharePoint: liga o login do SSO a um empregado e
 * a um papel, POR SETOR. Mesmos níveis do app online (ADMINISTRADOR, GERENTE,
 * COORDENADOR, SUPERVISOR, FACILITADOR, EMPREGADO) + CONVIDADO (leitura).
 *
 * Mora na List `GPUsuarios`: UM item por login (`Title` = e-mail em minúsculas)
 * e, na coluna `Dados`, um JSON `{ setores: { <slug>: { empregadoId, papel, nome } } }`.
 * Uma pessoa pode ser GERENTE num setor e EMPREGADO em outro. O SharePoint decide
 * SE ela entra no setor (permissão da pasta); este módulo decide O QUE ela faz lá.
 *
 * Formato antigo (um setor por site): `{ empregadoId, papel, nome }` direto no topo.
 * É lido como o setor `legado` e migrado para o formato novo na próxima gravação.
 */
import { UserRole } from '../../types';
import { SharePointClient } from './sharepointClient';
import { SLUG_LEGADO } from './setores';

export const LISTA_USUARIOS = 'GPUsuarios';
export type Papel = UserRole | 'CONVIDADO';
export const PAPEIS: Papel[] = [
  UserRole.ADMIN, UserRole.GERENTE, UserRole.COORDENADOR,
  UserRole.SUPERVISOR, UserRole.FACILITADOR, UserRole.EMPREGADO, 'CONVIDADO',
];

export interface Vinculo { id?: number; login: string; nome: string; empregadoId: string | null; papel: Papel; }
export interface UsuarioSite { id: number; nome: string; email: string; login: string; }

export type ClienteAcessos = Pick<SharePointClient,
  'garantirLista' | 'garantirCampoNota' | 'itens' | 'adicionarItem' | 'atualizarItem' | 'removerItem' | 'api'>;

interface DadosSetor { empregadoId: string | null; papel: Papel; nome: string; }
type ItemBruto = { Id: number; Title?: unknown; Dados?: unknown };

export function chaveLogin(login: string): string { return (login || '').trim().toLowerCase(); }

/**
 * Valor para dentro de `Title eq '...'`: aspas simples viram duas (OData) e o resto
 * é codificado para a URL — sem isso, um `+` ou `&` no e-mail vira espaço/separador.
 */
const odata = (s: string) => encodeURIComponent(s.replace(/'/g, "''"));

async function garantir(sp: ClienteAcessos): Promise<void> {
  await sp.garantirLista(LISTA_USUARIOS, 'Acesso do GP Pessoal (login → empregado + papel, por setor)');
  await sp.garantirCampoNota(LISTA_USUARIOS, 'Dados');
}

/** Lê o JSON do item já no formato novo (mapa por setor). */
export function lerSetores(dados: unknown): Record<string, DadosSetor> {
  let bruto: Record<string, unknown> = {};
  try { bruto = JSON.parse((dados as string) || '{}') as Record<string, unknown>; } catch { /* corrompido */ }
  if (bruto && typeof bruto.setores === 'object' && bruto.setores) {
    return bruto.setores as Record<string, DadosSetor>;
  }
  // Formato antigo: campos no topo → setor legado.
  if (bruto && ('papel' in bruto || 'empregadoId' in bruto)) {
    return { [SLUG_LEGADO]: { empregadoId: (bruto.empregadoId as string | null) ?? null, papel: (bruto.papel as Papel) ?? 'CONVIDADO', nome: (bruto.nome as string) ?? '' } };
  }
  return {};
}

function paraVinculo(it: ItemBruto, d: DadosSetor): Vinculo {
  return { id: it.Id, login: (it.Title as string) || '', nome: d.nome ?? '', empregadoId: d.empregadoId ?? null, papel: d.papel ?? 'CONVIDADO' };
}

/** Vínculos de UM setor. */
export async function listarVinculos(sp: ClienteAcessos, slug: string): Promise<Vinculo[]> {
  await garantir(sp);
  const itens = await sp.itens(LISTA_USUARIOS, '$select=Id,Title,Dados&$top=2000') as ItemBruto[];
  const out: Vinculo[] = [];
  for (const it of itens) {
    const d = lerSetores(it.Dados)[slug];
    if (d) out.push(paraVinculo(it, d));
  }
  return out;
}

export async function salvarVinculo(sp: ClienteAcessos, login: string, nome: string, empregadoId: string | null, papel: Papel, slug: string): Promise<void> {
  await garantir(sp);
  const k = chaveLogin(login);
  const existentes = await sp.itens(LISTA_USUARIOS, `$select=Id,Dados&$filter=Title eq '${odata(k)}'&$top=1`) as ItemBruto[];
  const setores = existentes[0] ? lerSetores(existentes[0].Dados) : {};
  setores[slug] = { empregadoId, papel, nome };
  const dados = JSON.stringify({ setores });
  if (existentes[0]) await sp.atualizarItem(LISTA_USUARIOS, existentes[0].Id, { Dados: dados });
  else await sp.adicionarItem(LISTA_USUARIOS, { Title: k, Dados: dados });
}

/** Remove o vínculo do login naquele setor (vira Convidado). Sem mais setores, apaga o item. */
export async function removerVinculo(sp: ClienteAcessos, id: number, slug: string): Promise<void> {
  const itens = await sp.itens(LISTA_USUARIOS, `$select=Id,Dados&$filter=Id eq ${id}&$top=1`) as ItemBruto[];
  if (!itens[0]) return;
  const setores = lerSetores(itens[0].Dados);
  delete setores[slug];
  if (Object.keys(setores).length === 0) await sp.removerItem(LISTA_USUARIOS, id);
  else await sp.atualizarItem(LISTA_USUARIOS, id, { Dados: JSON.stringify({ setores }) });
}

/** Resolve o acesso do login atual NO SETOR. Sem vínculo: admin do site = ADMIN; demais = CONVIDADO. */
export async function resolverPapel(sp: ClienteAcessos, login: string, isSiteAdmin: boolean, slug: string): Promise<Vinculo> {
  const k = chaveLogin(login);
  try {
    await garantir(sp);
    const itens = await sp.itens(LISTA_USUARIOS, `$select=Id,Title,Dados&$filter=Title eq '${odata(k)}'&$top=1`) as ItemBruto[];
    const d = itens[0] ? lerSetores(itens[0].Dados)[slug] : undefined;
    if (itens[0] && d) return paraVinculo(itens[0], d);
  } catch { /* lista indisponível: cai no bootstrap */ }
  return { login: k, nome: '', empregadoId: null, papel: isSiteAdmin ? UserRole.ADMIN : 'CONVIDADO' };
}

/** Pessoas que já acessaram o site (para o admin atribuir papel). */
export async function listarUsuariosDoSite(sp: ClienteAcessos): Promise<UsuarioSite[]> {
  const d = await sp.api("/_api/web/siteusers?$select=Id,Title,Email,LoginName,PrincipalType&$filter=PrincipalType eq 1&$top=500");
  return ((d.value || []) as Array<{ Id: number; Title: string; Email: string }>)
    .filter(u => u.Email)
    .map(u => ({ id: u.Id, nome: u.Title, email: u.Email, login: chaveLogin(u.Email) }))
    .sort((a, b) => a.nome.localeCompare(b.nome));
}
