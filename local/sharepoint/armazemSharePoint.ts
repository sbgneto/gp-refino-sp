/**
 * Trava de edição (lease) sobre uma List do SharePoint — o armazém que o
 * `useTrava` já usa, agora com leitura/escrita quase em tempo real (sub-segundo)
 * no lugar da pasta do OneDrive. A trava mora no campo Title de UM item da lista
 * `GPEdicao` (JSON, ou vazio = livre).
 *
 * Concorrência: a escrita usa o ETag do item (IF-MATCH) quando disponível, para
 * que dois que peçam ao mesmo tempo não se sobreponham em silêncio — quem perde
 * recebe 412 e relê.
 */
import { ArmazemTrava, Trava } from '../trava';
import { SharePointClient } from './sharepointClient';

const LISTA = 'GPEdicao';

export function armazemSharePoint(sp: SharePointClient): ArmazemTrava {
  let itemId: number | null = null;

  async function garantirItem(): Promise<number> {
    if (itemId != null) return itemId;
    await sp.garantirLista(LISTA, 'Trava de edição do GP Pessoal');
    const itens = await sp.itens(LISTA, '$select=Id&$orderby=Id asc&$top=1');
    if (itens[0]) itemId = itens[0].Id as number;
    else { const novo = await sp.adicionarItem(LISTA, { Title: '' }); itemId = novo.Id as number; }
    return itemId;
  }

  return {
    async ler(): Promise<Trava | null> {
      const id = await garantirItem();
      const itens = await sp.itens(LISTA, `$select=Id,Title&$filter=Id eq ${id}&$top=1`);
      const t = itens[0]?.Title as string | undefined;
      if (!t) return null;
      try { const o = JSON.parse(t) as Trava; return o && o.editorId ? o : null; } catch { return null; }
    },
    async gravar(t: Trava): Promise<void> {
      const id = await garantirItem();
      await sp.atualizarItem(LISTA, id, { Title: JSON.stringify(t) });
    },
    async limpar(): Promise<void> {
      const id = await garantirItem();
      await sp.atualizarItem(LISTA, id, { Title: '' });
    },
  };
}
