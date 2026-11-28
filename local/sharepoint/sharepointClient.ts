/**
 * Cliente REST do SharePoint, para o app quando hospedado numa página do site
 * (web part Script Editor). Usa a sessão SSO do próprio usuário na MESMA origem
 * (`/_api/...`) — sem registro de app no Entra e sem consentimento de admin
 * (provado no console: leitura e escrita funcionam com o login da pessoa).
 *
 * Primitivos que o app offline precisa:
 *  - identidade real (currentUser) → login por SSO;
 *  - item de List → a trava de edição (quase em tempo real);
 *  - arquivo em biblioteca → o retrato de dados (dados.json), no lugar da pasta
 *    do OneDrive.
 *
 * Não há segredo aqui: tudo roda como o usuário logado, no contexto da página.
 */

export interface UsuarioSP {
  id: number;
  title: string;
  email: string;
  loginName: string;
  upn: string;
  isSiteAdmin: boolean;
}

export interface ItemLista {
  Id: number;
  [campo: string]: unknown;
}

function mensagemErro(data: unknown, txt: string): string {
  const d = data as Record<string, any> | null;
  const m =
    d?.error?.message?.value ??
    (typeof d?.error?.message === 'string' ? d.error.message : undefined) ??
    d?.['odata.error']?.message?.value ??
    d?.error_description;
  return (typeof m === 'string' ? m : txt.slice(0, 300)) || '(sem detalhe)';
}

export class SharePointClient {
  readonly web: string;
  private digest: { value: string; expira: number } | null = null;

  constructor(webUrl?: string) {
    this.web = (webUrl || SharePointClient.descobrirWeb()).replace(/\/+$/, '');
  }

  /** URL absoluta do web (site) atual, por `_spPageContextInfo` ou pela URL da página. */
  static descobrirWeb(): string {
    const ctx = (window as unknown as { _spPageContextInfo?: { webAbsoluteUrl?: string } })._spPageContextInfo;
    if (ctx?.webAbsoluteUrl) return ctx.webAbsoluteUrl;
    const base = location.pathname.split('/SitePages/')[0].split('/_layouts/')[0];
    return location.origin + base;
  }

  /** Caminho relativo ao servidor (ex.: `/teams/GPRefino`). */
  get caminhoServidor(): string {
    try { return new URL(this.web).pathname.replace(/\/+$/, ''); } catch { return ''; }
  }

  private async pedir(url: string, init?: RequestInit): Promise<any> {
    const r = await fetch(url, {
      cache: 'no-store', // nunca servir resposta velha do cache (updates de outros)
      ...init,
      headers: { Accept: 'application/json;odata=nometadata', ...(init?.headers || {}) },
    });
    const txt = await r.text();
    let data: unknown = null;
    if (txt) { try { data = JSON.parse(txt); } catch { /* resposta não-JSON */ } }
    if (!r.ok) throw new Error(`SP ${r.status}: ${mensagemErro(data, txt)}`);
    return data;
  }

  /** Form digest (token anti-CSRF) exigido em toda escrita. Renova sozinho. */
  async getDigest(): Promise<string> {
    const agora = Date.now();
    if (this.digest && agora < this.digest.expira) return this.digest.value;
    const d = await this.pedir(this.web + '/_api/contextinfo', { method: 'POST' });
    const value: string = d.FormDigestValue ?? d.d?.GetContextWebInformation?.FormDigestValue;
    const segs: number = d.FormDigestTimeoutSeconds ?? d.d?.GetContextWebInformation?.FormDigestTimeoutSeconds ?? 1800;
    this.digest = { value, expira: agora + Math.max(60, segs - 60) * 1000 };
    return value;
  }

  private async escrever(url: string, corpo?: unknown, metodoSP?: 'MERGE' | 'DELETE'): Promise<any> {
    const digest = await this.getDigest();
    const headers: Record<string, string> = {
      Accept: 'application/json;odata=nometadata',
      'X-RequestDigest': digest,
    };
    if (corpo !== undefined) headers['Content-Type'] = 'application/json;odata=nometadata';
    if (metodoSP) { headers['X-HTTP-Method'] = metodoSP; headers['IF-MATCH'] = '*'; }
    return this.pedir(url, { method: 'POST', headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  }

  /** GET cru num caminho de API do web (ex.: '/_api/web/siteusers?...'). */
  async api(caminho: string): Promise<any> {
    return this.pedir(this.web + caminho);
  }

  async currentUser(): Promise<UsuarioSP> {
    const u = await this.pedir(this.web + '/_api/web/currentuser');
    return {
      id: u.Id, title: u.Title, email: u.Email || '', loginName: u.LoginName || '',
      upn: u.UserPrincipalName || u.Email || '', isSiteAdmin: !!u.IsSiteAdmin,
    };
  }

  /* ----------------------------- Listas ----------------------------- */

  private lista(titulo: string): string {
    return `${this.web}/_api/web/lists/getbytitle('${encodeURIComponent(titulo)}')`;
  }

  async listaExiste(titulo: string): Promise<boolean> {
    try { await this.pedir(this.lista(titulo) + '?$select=Id'); return true; }
    catch (e) { if (e instanceof Error && /SP 404/.test(e.message)) return false; throw e; }
  }

  /** Cria uma lista genérica (BaseTemplate 100) se ainda não existir. */
  async garantirLista(titulo: string, descricao = ''): Promise<void> {
    if (await this.listaExiste(titulo)) return;
    await this.escrever(this.web + '/_api/web/lists', {
      Title: titulo, BaseTemplate: 100, Description: descricao,
      AllowContentTypes: false, ContentTypesEnabled: false,
    });
  }

  /**
   * Garante uma coluna de texto longo (Note) na lista. Checa por FILTRO (não por
   * getbyinternalnameortitle, que devolve 400 "coluna não existe" em vez de 404).
   */
  async garantirCampoNota(titulo: string, campo: string): Promise<void> {
    const d = await this.pedir(this.lista(titulo) + `/fields?$select=Title&$filter=Title eq '${encodeURIComponent(campo)}'&$top=1`);
    if ((d.value || []).length) return;
    await this.escrever(this.lista(titulo) + '/fields', { Title: campo, FieldTypeKind: 3 /* Note */ });
  }

  async itens(titulo: string, query = ''): Promise<ItemLista[]> {
    const d = await this.pedir(this.lista(titulo) + '/items' + (query ? '?' + query : ''));
    return (d.value || []) as ItemLista[];
  }

  async adicionarItem(titulo: string, campos: Record<string, unknown>): Promise<ItemLista> {
    return this.escrever(this.lista(titulo) + '/items', campos);
  }

  async atualizarItem(titulo: string, id: number, campos: Record<string, unknown>): Promise<void> {
    await this.escrever(this.lista(titulo) + `/items(${id})`, campos, 'MERGE');
  }

  async removerItem(titulo: string, id: number): Promise<void> {
    await this.escrever(this.lista(titulo) + `/items(${id})`, undefined, 'DELETE');
  }

  /* --------------------------- Arquivos ----------------------------- */

  /**
   * Sobe (sobrescreve) um arquivo numa pasta de biblioteca. `pasta` é relativa
   * ao site (ex.: 'SiteAssets' ou 'Documentos/gp-pessoal'). Devolve a URL
   * relativa ao servidor do arquivo gravado.
   */
  async subirArquivo(pasta: string, nome: string, conteudo: string | Blob): Promise<string> {
    const rel = `${this.caminhoServidor}/${pasta}`.replace(/\/+/g, '/');
    const url = `${this.web}/_api/web/getfolderbyserverrelativeurl('${encodeURIComponent(rel)}')/files/add(overwrite=true,url='${encodeURIComponent(nome)}')`;
    const digest = await this.getDigest();
    const r = await fetch(url, {
      method: 'POST',
      headers: { Accept: 'application/json;odata=nometadata', 'X-RequestDigest': digest },
      body: conteudo,
    });
    if (!r.ok) throw new Error(`upload SP ${r.status}: ${(await r.text()).slice(0, 300)}`);
    return `${rel}/${nome}`;
  }

  /** Caminho relativo ao servidor de uma pasta/arquivo dado relativo ao site. */
  private relServidor(caminhoDoSite: string): string {
    return `${this.caminhoServidor}/${caminhoDoSite}`.replace(/\/+/g, '/');
  }

  /** Existe o arquivo? Consulta só os metadados (não baixa o conteúdo). */
  async arquivoExiste(pasta: string, nome: string): Promise<boolean> {
    const rel = this.relServidor(`${pasta}/${nome}`);
    try {
      await this.pedir(`${this.web}/_api/web/getfilebyserverrelativeurl('${encodeURIComponent(rel)}')?$select=Name`);
      return true;
    } catch (e) {
      if (e instanceof Error && /SP 404/.test(e.message)) return false;
      throw e;
    }
  }

  /**
   * Nomes das subpastas de uma pasta (relativa ao site). Vazio se a pasta não
   * existe. O SharePoint já corta as que o usuário não tem permissão de ver.
   */
  async listarPastas(pasta: string): Promise<string[]> {
    const rel = this.relServidor(pasta);
    try {
      const d = await this.pedir(`${this.web}/_api/web/getfolderbyserverrelativeurl('${encodeURIComponent(rel)}')/folders?$select=Name&$filter=Name ne 'Forms'`);
      return ((d.value || []) as Array<{ Name: string }>).map(f => f.Name).sort((a, b) => a.localeCompare(b));
    } catch (e) {
      if (e instanceof Error && /SP 404/.test(e.message)) return [];
      throw e;
    }
  }

  /**
   * Garante que a pasta existe, criando cada nível que faltar. O primeiro nível
   * é a biblioteca (ex.: `SiteAssets`) e já existe — não se cria.
   */
  async garantirPasta(pasta: string): Promise<void> {
    const niveis = pasta.split('/').filter(Boolean);
    let acumulado = niveis[0] ?? '';
    for (const nivel of niveis.slice(1)) {
      acumulado += `/${nivel}`;
      const rel = this.relServidor(acumulado);
      try {
        await this.escrever(`${this.web}/_api/web/folders/add('${encodeURIComponent(rel)}')`);
      } catch (e) {
        // Já existe: o resultado é o mesmo que se queria.
        if (!(e instanceof Error && /already exists|já existe|SP 409/i.test(e.message))) throw e;
      }
    }
  }

  /** Baixa o conteúdo de texto de um arquivo pela URL relativa ao servidor. null se não existe. */
  async baixarArquivo(relativoServidor: string): Promise<string | null> {
    const url = `${this.web}/_api/web/getfilebyserverrelativeurl('${encodeURIComponent(relativoServidor)}')/$value`;
    const r = await fetch(url, { cache: 'no-store', headers: { Accept: '*/*' } });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`download SP ${r.status}`);
    return r.text();
  }
}
