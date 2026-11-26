/**
 * Guarda o banco inteiro no IndexedDB do navegador — é o cache local que
 * sobrevive a fechar a aba. Uma object store por tabela (keyPath `id`) mais
 * uma store `meta`. Ao iniciar, carrega tudo para `estado`; ao escrever,
 * regrava a tabela alterada (debounce curto).
 */
import { estado, Linha } from './estado';
import { NomeTabela, NOMES_TABELAS } from './tabelas';

const NOME_BANCO = 'gp-pessoal';
const VERSAO = 7; // v7: tela Parada — stores stop_stages, stop_shifts, stop_stations
const STORE_META = 'meta';
const STORE_KV = 'kv'; // chave→valor avulso (ex.: o handle da pasta compartilhada)

function abrir(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(NOME_BANCO, VERSAO);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const nome of NOMES_TABELAS) {
        if (!db.objectStoreNames.contains(nome)) db.createObjectStore(nome, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META);
      if (!db.objectStoreNames.contains(STORE_KV)) db.createObjectStore(STORE_KV);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let bancoAberto: IDBDatabase | null = null;

function lerTudo(db: IDBDatabase, store: string): Promise<Linha[]> {
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result as Linha[]);
    req.onerror = () => reject(req.error);
  });
}

/** Carrega o banco salvo para a memória. Chame uma vez, antes de montar as telas. */
export async function iniciarPersistencia(): Promise<void> {
  const db = await abrir();
  bancoAberto = db;
  for (const nome of NOMES_TABELAS) {
    estado.definirTabela(nome, await lerTudo(db, nome));
  }
  const metaReq: Linha[] = await lerTudo(db, STORE_META).catch(() => []);
  // meta é guardada como um registro único de chave 'app'
  const m = await new Promise<Record<string, unknown>>((resolve) => {
    const r = db.transaction(STORE_META, 'readonly').objectStore(STORE_META).get('app');
    r.onsuccess = () => resolve((r.result as Record<string, unknown>) ?? {});
    r.onerror = () => resolve({});
  });
  void metaReq;
  estado.definirMeta(m);

  // Toda escrita numa tabela a regrava inteira (poucos milhares de linhas).
  estado.ouvirEscrita((tabela) => void persistirTabela(tabela));
}

const pendentes = new Set<NomeTabela>();
let agendado: ReturnType<typeof setTimeout> | null = null;

function persistirTabela(tabela: NomeTabela): void {
  pendentes.add(tabela);
  if (agendado) return;
  agendado = setTimeout(() => {
    agendado = null;
    const lote = [...pendentes];
    pendentes.clear();
    void gravar(lote);
  }, 300);
}

async function gravar(tabelas: NomeTabela[]): Promise<void> {
  if (!bancoAberto) return;
  const db = bancoAberto;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(tabelas, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    for (const nome of tabelas) {
      const store = tx.objectStore(nome);
      store.clear();
      for (const linha of estado.tabela(nome)) store.put(linha);
    }
  });
}

/* --- Chave→valor avulso (handle da pasta compartilhada, etc.) --- */

async function db(): Promise<IDBDatabase> {
  if (!bancoAberto) bancoAberto = await abrir();
  return bancoAberto;
}

export async function gravarChave<T>(chave: string, valor: T): Promise<void> {
  const b = await db();
  await new Promise<void>((resolve, reject) => {
    const tx = b.transaction(STORE_KV, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.objectStore(STORE_KV).put(valor as unknown, chave);
  });
}

export async function lerChave<T>(chave: string): Promise<T | undefined> {
  const b = await db();
  return new Promise<T | undefined>((resolve) => {
    const r = b.transaction(STORE_KV, 'readonly').objectStore(STORE_KV).get(chave);
    r.onsuccess = () => resolve(r.result as T | undefined);
    r.onerror = () => resolve(undefined);
  });
}

export async function apagarChave(chave: string): Promise<void> {
  const b = await db();
  await new Promise<void>((resolve) => {
    const tx = b.transaction(STORE_KV, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.objectStore(STORE_KV).delete(chave);
  });
}

/** Regrava todas as tabelas e o meta de uma vez (usado ao importar um seed). */
export async function persistirTudo(): Promise<void> {
  if (!bancoAberto) bancoAberto = await abrir();
  const db = bancoAberto;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([...NOMES_TABELAS, STORE_META], 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    for (const nome of NOMES_TABELAS) {
      const store = tx.objectStore(nome);
      store.clear();
      for (const linha of estado.tabela(nome)) store.put(linha);
    }
    const metaStore = tx.objectStore(STORE_META);
    metaStore.put(estado.meta(), 'app');
  });
}
