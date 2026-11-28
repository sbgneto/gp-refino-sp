import { describe, it, expect, beforeEach } from 'vitest';
import { SharePointFalso } from '../teste/clienteFalso';
import { armazemSharePoint } from './armazemSharePoint';
import { Trava } from '../trava';

const trava = (editorId: string): Trava => ({ editorId, editorNome: editorId, expiraEm: 123, atualizadoEm: 1 } as unknown as Trava);

describe('lease por setor', () => {
  let sp: SharePointFalso;
  beforeEach(() => { sp = new SharePointFalso(); });

  it('livre no início; grava, lê e limpa', async () => {
    const a = armazemSharePoint(sp, 'dc');
    expect(await a.ler()).toBeNull();
    await a.gravar(trava('ana'));
    expect((await a.ler())?.editorId).toBe('ana');
    await a.limpar();
    expect(await a.ler()).toBeNull();
  });

  it('dois setores editam ao mesmo tempo, cada um com o seu editor', async () => {
    const dc = armazemSharePoint(sp, 'dc');
    const util = armazemSharePoint(sp, 'util');
    await dc.gravar(trava('ana'));
    expect(await util.ler()).toBeNull(); // a trava de um não prende o outro
    await util.gravar(trava('bia'));
    expect((await dc.ler())?.editorId).toBe('ana');
    expect((await util.ler())?.editorId).toBe('bia');
    expect(sp.listas.get('GPEdicao')!.itens).toHaveLength(2);
  });

  it('dois clientes do mesmo setor enxergam a mesma trava (um item só)', async () => {
    const a1 = armazemSharePoint(sp, 'dc');
    const a2 = armazemSharePoint(sp, 'dc');
    await a1.gravar(trava('ana'));
    expect((await a2.ler())?.editorId).toBe('ana');
    expect(sp.listas.get('GPEdicao')!.itens).toHaveLength(1);
  });

  it('criação concorrente: o duplicado é apagado e todos usam o de menor Id', async () => {
    await sp.garantirLista('GPEdicao');
    // Simula o outro cliente criando o item no meio da criação do nosso.
    const original = sp.adicionarItem.bind(sp);
    let primeira = true;
    sp.adicionarItem = async (lista, campos) => {
      if (primeira) { primeira = false; await original(lista, { Title: 'dc', Lease: '' }); } // o "outro" chegou antes
      return original(lista, campos);
    };
    const a = armazemSharePoint(sp, 'dc');
    await a.gravar(trava('ana'));
    const itens = sp.listas.get('GPEdicao')!.itens;
    expect(itens).toHaveLength(1);
    expect(itens[0].Id).toBe(1);
    expect((await armazemSharePoint(sp, 'dc').ler())?.editorId).toBe('ana');
  });

  it('JSON corrompido na trava é tratado como livre', async () => {
    const a = armazemSharePoint(sp, 'dc');
    await a.gravar(trava('ana'));
    sp.listas.get('GPEdicao')!.itens[0].Lease = '{quebrado';
    expect(await a.ler()).toBeNull();
  });
});
