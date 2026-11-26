/**
 * Controle de acesso do app no SharePoint: liga o login do SSO a um empregado e
 * a um papel. Mesmos níveis do app online (ADMINISTRADOR, GERENTE, COORDENADOR,
 * SUPERVISOR, FACILITADOR, EMPREGADO) + CONVIDADO (acesso de leitura para quem
 * não é do setor).
 *
 * Mora na List `GPUsuarios`: Title = login (e-mail em minúsculas), coluna Dados
 * = JSON { empregadoId, papel, nome }.
 */
import { UserRole } from '../../types';
import { SharePointClient } from './sharepointClient';

export const LISTA_USUARIOS = 'GPUsuarios';
export type Papel = UserRole | 'CONVIDADO';
export const PAPEIS: Papel[] = [
  UserRole.ADMIN, UserRole.GERENTE, UserRole.COORDENADOR,
  UserRole.SUPERVISOR, UserRole.FACILITADOR, UserRole.EMPREGADO, 'CONVIDADO',
];

export interface Vinculo { id?: number; login: string; nome: string; empregadoId: string | null; papel: Papel; }
export interface UsuarioSite { id: number; nome: string; email: string; login: string; }

interface DadosVinculo { empregadoId: string | null; papel: Papel; nome: string; }

export function chaveLogin(login: string): string { return (login || '').trim().toLowerCase(); }

async function garantir(sp: SharePointClient): Promise<void> {
  await sp.garantirLista(LISTA_USUARIOS, 'Acesso do GP Pessoal (login → empregado + papel)');
  await sp.garantirCampoNota(LISTA_USUARIOS, 'Dados');
}

function parse(it: { Id: number; Title?: unknown; Dados?: unknown }): Vinculo {
  let d: DadosVinculo = { empregadoId: null, papel: 'CONVIDADO', nome: '' };
  try { d = { ...d, ...(JSON.parse((it.Dados as string) || '{}') as DadosVinculo) }; } catch { /* corrompido */ }
  return { id: it.Id, login: (it.Title as string) || '', nome: d.nome, empregadoId: d.empregadoId, papel: d.papel };
}

export async function listarVinculos(sp: SharePointClient): Promise<Vinculo[]> {
  await garantir(sp);
  const itens = await sp.itens(LISTA_USUARIOS, '$select=Id,Title,Dados&$top=2000');
  return itens.map(parse);
}

export async function salvarVinculo(sp: SharePointClient, login: string, nome: string, empregadoId: string | null, papel: Papel): Promise<void> {
  await garantir(sp);
  const k = chaveLogin(login);
  const dados = JSON.stringify({ empregadoId, papel, nome });
  const existentes = await sp.itens(LISTA_USUARIOS, `$select=Id&$filter=Title eq '${encodeURIComponent(k)}'&$top=1`);
  if (existentes[0]) await sp.atualizarItem(LISTA_USUARIOS, existentes[0].Id as number, { Dados: dados });
  else await sp.adicionarItem(LISTA_USUARIOS, { Title: k, Dados: dados });
}

export async function removerVinculo(sp: SharePointClient, id: number): Promise<void> {
  await sp.removerItem(LISTA_USUARIOS, id);
}

/** Resolve o acesso do login atual. Sem vínculo: admin do site = ADMIN; demais = CONVIDADO. */
export async function resolverPapel(sp: SharePointClient, login: string, isSiteAdmin: boolean): Promise<Vinculo> {
  const k = chaveLogin(login);
  try {
    await garantir(sp);
    const itens = await sp.itens(LISTA_USUARIOS, `$select=Id,Title,Dados&$filter=Title eq '${encodeURIComponent(k)}'&$top=1`);
    if (itens[0]) return parse(itens[0] as { Id: number; Title?: unknown; Dados?: unknown });
  } catch { /* lista indisponível: cai no bootstrap */ }
  return { login: k, nome: '', empregadoId: null, papel: isSiteAdmin ? UserRole.ADMIN : 'CONVIDADO' };
}

/** Pessoas que já acessaram o site (para o admin atribuir papel). */
export async function listarUsuariosDoSite(sp: SharePointClient): Promise<UsuarioSite[]> {
  const d = await sp.api("/_api/web/siteusers?$select=Id,Title,Email,LoginName,PrincipalType&$filter=PrincipalType eq 1&$top=500");
  return ((d.value || []) as Array<{ Id: number; Title: string; Email: string }>)
    .filter(u => u.Email)
    .map(u => ({ id: u.Id, nome: u.Title, email: u.Email, login: chaveLogin(u.Email) }))
    .sort((a, b) => a.nome.localeCompare(b.nome));
}
