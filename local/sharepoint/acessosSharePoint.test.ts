import { describe, it, expect, beforeEach } from 'vitest';
import { UserRole } from '../../types';
import { SharePointFalso } from '../teste/clienteFalso';
import { SLUG_LEGADO } from './setores';
import {
  lerSetores, listarVinculos, salvarVinculo, removerVinculo, resolverPapel, listarUsuariosDoSite,
} from './acessosSharePoint';

const lista = (sp: SharePointFalso) => sp.listas.get('GPUsuarios')!.itens;

describe('acessos por setor', () => {
  let sp: SharePointFalso;
  beforeEach(() => { sp = new SharePointFalso(); });

  it('lerSetores: formato novo, formato antigo (vira legado) e lixo', () => {
    expect(lerSetores(JSON.stringify({ setores: { dc: { empregadoId: 'e1', papel: 'GERENTE', nome: 'A' } } })).dc.papel).toBe('GERENTE');
    const antigo = lerSetores(JSON.stringify({ empregadoId: 'e9', papel: 'SUPERVISOR', nome: 'B' }));
    expect(Object.keys(antigo)).toEqual([SLUG_LEGADO]);
    expect(antigo[SLUG_LEGADO].empregadoId).toBe('e9');
    expect(lerSetores('não é json')).toEqual({});
    expect(lerSetores(undefined)).toEqual({});
  });

  it('a mesma pessoa tem papéis diferentes em setores diferentes, num item só', async () => {
    await salvarVinculo(sp, 'Ana@x.com', 'Ana', 'e1', UserRole.GERENTE, 'dc');
    await salvarVinculo(sp, 'ana@x.com', 'Ana', 'e7', UserRole.EMPREGADO, 'util');
    expect(lista(sp)).toHaveLength(1); // login em minúsculas: um item
    expect((await resolverPapel(sp, 'ANA@x.com', false, 'dc')).papel).toBe(UserRole.GERENTE);
    expect((await resolverPapel(sp, 'ana@x.com', false, 'util')).papel).toBe(UserRole.EMPREGADO);
    expect((await resolverPapel(sp, 'ana@x.com', false, 'util')).empregadoId).toBe('e7');
  });

  it('sem vínculo no setor: admin do site = ADMIN, os demais = CONVIDADO', async () => {
    await salvarVinculo(sp, 'ana@x.com', 'Ana', 'e1', UserRole.GERENTE, 'dc');
    expect((await resolverPapel(sp, 'ana@x.com', false, 'outro')).papel).toBe('CONVIDADO');
    expect((await resolverPapel(sp, 'ana@x.com', true, 'outro')).papel).toBe(UserRole.ADMIN);
    expect((await resolverPapel(sp, 'nova@x.com', false, 'dc')).papel).toBe('CONVIDADO');
  });

  it('listarVinculos devolve só quem tem vínculo naquele setor', async () => {
    await salvarVinculo(sp, 'a@x.com', 'A', 'e1', UserRole.GERENTE, 'dc');
    await salvarVinculo(sp, 'b@x.com', 'B', 'e2', UserRole.EMPREGADO, 'util');
    expect((await listarVinculos(sp, 'dc')).map(v => v.login)).toEqual(['a@x.com']);
    expect((await listarVinculos(sp, 'util')).map(v => v.login)).toEqual(['b@x.com']);
  });

  it('formato antigo vale para o setor legado e é migrado ao gravar outro setor', async () => {
    await sp.garantirLista('GPUsuarios');
    await sp.adicionarItem('GPUsuarios', { Title: 'velho@x.com', Dados: JSON.stringify({ empregadoId: 'e5', papel: 'SUPERVISOR', nome: 'Velho' }) });
    expect((await resolverPapel(sp, 'velho@x.com', false, SLUG_LEGADO)).papel).toBe('SUPERVISOR');
    expect((await resolverPapel(sp, 'velho@x.com', false, 'dc')).papel).toBe('CONVIDADO'); // não vaza para outros setores
    await salvarVinculo(sp, 'velho@x.com', 'Velho', 'e6', UserRole.COORDENADOR, 'dc');
    expect((await resolverPapel(sp, 'velho@x.com', false, SLUG_LEGADO)).papel).toBe('SUPERVISOR'); // preservado
    expect((await resolverPapel(sp, 'velho@x.com', false, 'dc')).papel).toBe('COORDENADOR');
    expect(lista(sp)).toHaveLength(1);
  });

  it('remover tira só aquele setor; sem mais setores, apaga o item', async () => {
    await salvarVinculo(sp, 'a@x.com', 'A', 'e1', UserRole.GERENTE, 'dc');
    await salvarVinculo(sp, 'a@x.com', 'A', 'e1', UserRole.EMPREGADO, 'util');
    const id = lista(sp)[0].Id;
    await removerVinculo(sp, id, 'dc');
    expect((await resolverPapel(sp, 'a@x.com', false, 'dc')).papel).toBe('CONVIDADO');
    expect((await resolverPapel(sp, 'a@x.com', false, 'util')).papel).toBe(UserRole.EMPREGADO);
    await removerVinculo(sp, id, 'util');
    expect(lista(sp)).toHaveLength(0);
  });

  it('aspas no e-mail não quebram o filtro', async () => {
    await salvarVinculo(sp, "o'brien@x.com", 'OB', null, UserRole.EMPREGADO, 'dc');
    expect((await resolverPapel(sp, "o'brien@x.com", false, 'dc')).papel).toBe(UserRole.EMPREGADO);
  });

  it('e-mail com + e & é codificado na URL do filtro (não vira espaço nem separador)', async () => {
    const consultas: string[] = [];
    const itens = sp.itens.bind(sp);
    sp.itens = async (lista, query = '') => { consultas.push(query); return itens(lista, query); };
    await salvarVinculo(sp, 'joao+turno@x.com', 'João', null, UserRole.EMPREGADO, 'dc');
    expect((await resolverPapel(sp, 'joao+turno@x.com', false, 'dc')).papel).toBe(UserRole.EMPREGADO);
    const filtros = consultas.filter(q => q.includes('Title eq'));
    expect(filtros.length).toBeGreaterThan(0);
    for (const q of filtros) { expect(q).not.toContain('+turno'); expect(q).toContain('%2Bturno'); }
  });

  it('lista de usuários do site: só quem tem e-mail, em ordem de nome', async () => {
    sp.siteUsers = [{ Id: 2, Title: 'Zé', Email: 'ze@x.com' }, { Id: 3, Title: 'Grupo', Email: '' }, { Id: 1, Title: 'Ana', Email: 'Ana@x.com' }];
    const us = await listarUsuariosDoSite(sp);
    expect(us.map(u => u.nome)).toEqual(['Ana', 'Zé']);
    expect(us[0].login).toBe('ana@x.com');
  });
});
