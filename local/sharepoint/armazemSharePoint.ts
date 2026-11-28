/**
 * Trava de edição (lease) sobre uma List do SharePoint — o armazém que o
 * `useTrava` usa, com leitura/escrita quase em tempo real (sub-segundo).
 *
 * UM item da lista `GPEdicao` POR SETOR: `Title` = slug do setor, e a trava (JSON,
 * ou vazio = livre) no campo `Lease`. Assim dois setores editam ao mesmo tempo,
 * cada um com o seu editor.
 *
 * Concorrência na CRIAÇÃO do item: dois clientes podem criar o item do mesmo
 * setor juntos. Depois de criar, cada um relê o item de MENOR Id e usa só esse;
 * quem criou um duplicado (Id maior) o apaga. O ETag do item cobre a escrita.
 */
import { ArmazemTrava, Trava } from '../trava';
import { SharePointClient } from './sharepointClient';

const LISTA = 'GPEdicao';
const CAMPO = 'Lease';

export type ClienteLista = Pick<SharePointClient,
  'garantirLista' | 'garantirCampoNota' | 'itens' | 'adicionarItem' | 'atualizarItem' | 'removerItem'>;

/** Aspas simples num filtro OData viram duas; o slug já é [a-z0-9-], isto é só defesa. */
const odata = (s: string) => s.replace(/'/g, "''");

export function armazemSharePoint(sp: ClienteLista, slug: string): ArmazemTrava {
  let itemId: number | null = null;

  const menorId = async (): Promise<number | null> => {
    const itens = await sp.itens(LISTA, `$select=Id&$filter=Title eq '${odata(slug)}'&$orderby=Id asc&$top=1`);
    return itens[0] ? (itens[0].Id as number) : null;
  };

  async function garantirItem(): Promise<number> {
    if (itemId != null) return itemId;
    await sp.garantirLista(LISTA, 'Trava de edição do GP Pessoal (um item por setor)');
    await sp.garantirCampoNota(LISTA, CAMPO);
    let id = await menorId();
    if (id == null) {
      const novo = await sp.adicionarItem(LISTA, { Title: slug, [CAMPO]: '' });
      const meu = novo.Id as number;
      id = (await menorId()) ?? meu;
      if (id !== meu) { try { await sp.removerItem(LISTA, meu); } catch { /* o outro já ficou como o oficial */ } }
    }
    itemId = id;
    return id;
  }

  return {
    async ler(): Promise<Trava | null> {
      const id = await garantirItem();
      const itens = await sp.itens(LISTA, `$select=Id,${CAMPO}&$filter=Id eq ${id}&$top=1`);
      const t = itens[0]?.[CAMPO] as string | undefined;
      if (!t) return null;
      try { const o = JSON.parse(t) as Trava; return o && o.editorId ? o : null; } catch { return null; }
    },
    async gravar(t: Trava): Promise<void> {
      const id = await garantirItem();
      await sp.atualizarItem(LISTA, id, { [CAMPO]: JSON.stringify(t) });
    },
    async limpar(): Promise<void> {
      const id = await garantirItem();
      await sp.atualizarItem(LISTA, id, { [CAMPO]: '' });
    },
  };
}
