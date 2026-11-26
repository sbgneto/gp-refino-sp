/**
 * A pasta compartilhada (OneDrive) pelo File System Access API (Edge/Chrome).
 * O handle fica no IndexedDB; nas aberturas seguintes o navegador pode pedir um
 * clique para reautorizar (`requestPermission` só dentro de um gesto). Adaptado
 * do app de Manutenção, enxugado para o modelo um-editor deste app.
 *
 * Os arquivos do app ficam numa subpasta `gp-pessoal/` dentro da pasta
 * escolhida: `dados.json` (o retrato atual) e `trava.json` (o lease de edição).
 */
import { lerChave, gravarChave, apagarChave } from './banco/persistencia';

export interface Gravavel { write(dados: string | Blob): Promise<void>; close(): Promise<void>; }
export interface HandleArquivo {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
  createWritable?(): Promise<Gravavel>;
}
type Modo = { mode: 'read' | 'readwrite' };
export interface HandlePasta {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<HandleArquivo | HandlePasta>;
  getDirectoryHandle(nome: string, o?: { create?: boolean }): Promise<HandlePasta>;
  getFileHandle(nome: string, o?: { create?: boolean }): Promise<HandleArquivo>;
  removeEntry?(nome: string, o?: { recursive?: boolean }): Promise<void>;
  queryPermission(o: Modo): Promise<PermissionState>;
  requestPermission(o: Modo): Promise<PermissionState>;
}

type ComPicker = { showDirectoryPicker?: (o: object) => Promise<HandlePasta> };

export const pastaSuportada = (): boolean =>
  typeof (window as unknown as ComPicker).showDirectoryPicker === 'function';

export async function escolherPasta(): Promise<HandlePasta | null> {
  try {
    return await (window as unknown as Required<ComPicker>).showDirectoryPicker({ mode: 'readwrite', id: 'gp-pessoal' });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return null;
    throw e;
  }
}

const CHAVE = 'pasta';
export const pastaGuardada = () => lerChave<HandlePasta>(CHAVE);
export const guardarPasta = (h: HandlePasta) => gravarChave(CHAVE, h).catch(() => undefined);
export const esquecerPasta = () => apagarChave(CHAVE);

export type EstadoPasta = 'sem-pasta' | 'pedir-permissao' | 'ok';

export async function estadoDaPasta(h: HandlePasta | undefined): Promise<EstadoPasta> {
  if (!h) return 'sem-pasta';
  try {
    return (await h.queryPermission({ mode: 'readwrite' })) === 'granted' ? 'ok' : 'pedir-permissao';
  } catch {
    return 'pedir-permissao';
  }
}

export const pedirPermissao = async (h: HandlePasta) =>
  (await h.requestPermission({ mode: 'readwrite' })) === 'granted';

const SUB = 'gp-pessoal';
const esperar = (ms: number) => new Promise(r => setTimeout(r, ms));

async function subpasta(h: HandlePasta, criar: boolean): Promise<HandlePasta> {
  return h.getDirectoryHandle(SUB, { create: criar });
}

export interface LeituraArquivo { texto: string; modificado: number; }

/**
 * Lê um arquivo da subpasta, com paciência: em pasta do OneDrive o arquivo pode
 * estar só na nuvem e o primeiro `getFile()` falhar enquanto baixa. Retorna null
 * se o arquivo não existe.
 */
export async function lerArquivo(h: HandlePasta, nome: string): Promise<LeituraArquivo | null> {
  let dir: HandlePasta;
  try { dir = await subpasta(h, false); } catch { return null; }
  let fh: HandleArquivo;
  try { fh = await dir.getFileHandle(nome, { create: false }); }
  catch (e) { if (e instanceof DOMException && e.name === 'NotFoundError') return null; throw e; }

  const esperas = [0, 600, 1500, 3000];
  let ultimo: unknown;
  for (const ms of esperas) {
    if (ms) await esperar(ms);
    try {
      const f = await fh.getFile();
      return { texto: await f.text(), modificado: f.lastModified };
    } catch (e) { ultimo = e; }
  }
  throw ultimo;
}

export async function gravarArquivo(h: HandlePasta, nome: string, texto: string): Promise<void> {
  const dir = await subpasta(h, true);
  const fh = await dir.getFileHandle(nome, { create: true });
  if (!fh.createWritable) throw new Error('gravação não suportada nesta pasta');
  const w = await fh.createWritable();
  await w.write(texto);
  await w.close();
}

export async function apagarArquivo(h: HandlePasta, nome: string): Promise<void> {
  try {
    const dir = await subpasta(h, false);
    await dir.removeEntry?.(nome);
  } catch { /* já não existe: nada a fazer */ }
}

/** Mensagem clara para quem usa (o nome do erro do navegador não diz nada). */
export function explicarFalha(e: unknown): string {
  const nome = e instanceof DOMException ? e.name : '';
  if (nome === 'NotReadableError' || nome === 'NotFoundError') {
    return 'o arquivo ainda não está disponível neste computador (OneDrive sincronizando). ' +
      'Clique com o botão direito na pasta → "Sempre manter neste dispositivo" e tente de novo';
  }
  if (nome === 'NotAllowedError' || nome === 'SecurityError') return 'o navegador não deu permissão à pasta';
  return e instanceof Error ? e.message : String(e);
}
