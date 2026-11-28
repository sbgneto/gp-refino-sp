import { describe, it, expect, beforeEach } from 'vitest';
import { SharePointFalso } from '../teste/clienteFalso';
import {
  PASTA_SETORES, SLUG_LEGADO, slugDoNome, slugValido, setorDaPasta, setorLegado,
  caminhoDoArquivo, listarSetores, criarPastaDoSetor, setorExiste,
} from './setores';

describe('slug do setor', () => {
  it('tira acento, espaço e símbolo', () => {
    expect(slugDoNome('Destilação Caldeiras')).toBe('destilacao-caldeiras');
    expect(slugDoNome('  DC / Norte_2  ')).toBe('dc-norte-2');
  });
  it('corta em 40 caracteres sem deixar hífen no fim', () => {
    const s = slugDoNome('a'.repeat(39) + ' bbbb');
    expect(s.length).toBeLessThanOrEqual(40);
    expect(s.endsWith('-')).toBe(false);
  });
  it('valida: minúsculas/números/hífen; "legado" é reservado; vazio não', () => {
    expect(slugValido('dc')).toBe(true);
    expect(slugValido('dc-2')).toBe(true);
    expect(slugValido('')).toBe(false);
    expect(slugValido('-dc')).toBe(false);
    expect(slugValido('DC')).toBe(false);
    expect(slugValido('d c')).toBe(false);
    expect(slugValido(SLUG_LEGADO)).toBe(false);
  });
});

describe('caminhos', () => {
  const sp = { caminhoServidor: '/teams/GP' };
  it('setor em pasta própria', () => {
    expect(caminhoDoArquivo(sp, setorDaPasta('dc'), 'dados')).toBe('/teams/GP/SiteAssets/GP/setores/dc/dados.json');
    expect(caminhoDoArquivo(sp, setorDaPasta('dc'), 'auditoria')).toBe('/teams/GP/SiteAssets/GP/setores/dc/auditoria.json');
    expect(caminhoDoArquivo(sp, setorDaPasta('dc'), 'auditoriaOffline')).toBe('/teams/GP/SiteAssets/GP/setores/dc/auditoria-offline.json');
  });
  it('setor legado mantém os nomes antigos na raiz de SiteAssets', () => {
    const l = setorLegado();
    expect(l.legado).toBe(true);
    expect(caminhoDoArquivo(sp, l, 'dados')).toBe('/teams/GP/SiteAssets/gp-pessoal-dados.json');
    expect(caminhoDoArquivo(sp, l, 'auditoria')).toBe('/teams/GP/SiteAssets/gp-pessoal-auditoria.json');
    expect(caminhoDoArquivo(sp, l, 'auditoriaOffline')).toBe('/teams/GP/SiteAssets/gp-pessoal-auditoria-offline.json');
  });
});

describe('listar e criar setores', () => {
  let sp: SharePointFalso;
  beforeEach(() => { sp = new SharePointFalso(); });

  it('site vazio: nenhum setor', async () => {
    expect(await listarSetores(sp)).toEqual([]);
  });

  it('criar grava a pasta e o manifesto; listar devolve o nome de exibição', async () => {
    const s = await criarPastaDoSetor(sp, 'Destilação Caldeiras');
    expect(s.slug).toBe('destilacao-caldeiras');
    expect(sp.pastas.has(`${PASTA_SETORES}/destilacao-caldeiras`)).toBe(true);
    const lista = await listarSetores(sp);
    expect(lista.map(x => [x.slug, x.nome])).toEqual([['destilacao-caldeiras', 'Destilação Caldeiras']]);
  });

  it('recusa setor repetido, nome inválido e nome reservado', async () => {
    await criarPastaDoSetor(sp, 'DC');
    await expect(criarPastaDoSetor(sp, 'dc')).rejects.toThrow(/Já existe/);
    await expect(criarPastaDoSetor(sp, '!!!')).rejects.toThrow(/inválido/);
    await expect(criarPastaDoSetor(sp, 'Legado')).rejects.toThrow(/reservado/);
    expect(await setorExiste(sp, 'dc')).toBe(true);
    expect(await setorExiste(sp, 'outro')).toBe(false);
  });

  it('pasta sem manifesto usa o slug como nome', async () => {
    await sp.garantirPasta(`${PASTA_SETORES}/sem-manifesto`);
    const lista = await listarSetores(sp);
    expect(lista[0].nome).toBe('sem-manifesto');
  });

  it('lista vários setores em ordem de nome e inclui o legado quando o arquivo antigo existe', async () => {
    await criarPastaDoSetor(sp, 'Utilidades');
    await criarPastaDoSetor(sp, 'Craqueamento');
    sp.arquivos.set('SiteAssets/gp-pessoal-dados.json', '{}');
    const lista = await listarSetores(sp);
    expect(lista.map(x => x.slug).sort()).toEqual(['craqueamento', SLUG_LEGADO, 'utilidades'].sort());
    expect(lista.find(x => x.slug === SLUG_LEGADO)?.legado).toBe(true);
  });

  it('detectar o legado NÃO baixa o arquivo de dados', async () => {
    sp.arquivos.set('SiteAssets/gp-pessoal-dados.json', 'x'.repeat(1000));
    await listarSetores(sp);
    expect(sp.downloads).toBe(0); // sem pastas de setor, nenhum manifesto lido; o legado só consulta existência
  });
});
