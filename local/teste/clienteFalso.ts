/**
 * SharePoint falso em memória para os testes: pastas, arquivos e Lists, com o
 * subconjunto de OData que o app usa ($filter Campo eq valor, $orderby Id asc,
 * $top). NÃO é o SharePointClient real — exercita a lógica que roda em cima dele.
 */
type Item = { Id: number } & Record<string, unknown>;

export class SharePointFalso {
  readonly web = 'https://exemplo.sharepoint.com/teams/GP';
  readonly caminhoServidor = '/teams/GP';
  pastas = new Set<string>(['SiteAssets']);
  arquivos = new Map<string, string>(); // chave = pasta + '/' + nome (relativo ao site)
  listas = new Map<string, { campos: Set<string>; itens: Item[]; proximo: number }>();
  siteUsers: Array<{ Id: number; Title: string; Email: string }> = [];
  /** Quantas vezes `baixarArquivo` foi chamado (para provar que não se baixa à toa). */
  downloads = 0;

  private rel(relServidor: string): string { return relServidor.replace(this.caminhoServidor + '/', ''); }

  async arquivoExiste(pasta: string, nome: string): Promise<boolean> { return this.arquivos.has(`${pasta}/${nome}`); }

  async listarPastas(pasta: string): Promise<string[]> {
    const prefixo = pasta + '/';
    const nomes = new Set<string>();
    for (const p of this.pastas) if (p.startsWith(prefixo)) nomes.add(p.slice(prefixo.length).split('/')[0]);
    return [...nomes].sort((a, b) => a.localeCompare(b));
  }

  async garantirPasta(pasta: string): Promise<void> {
    const niveis = pasta.split('/');
    for (let i = 1; i <= niveis.length; i++) this.pastas.add(niveis.slice(0, i).join('/'));
  }

  async baixarArquivo(relativoServidor: string): Promise<string | null> {
    this.downloads++;
    return this.arquivos.get(this.rel(relativoServidor)) ?? null;
  }

  async subirArquivo(pasta: string, nome: string, conteudo: string | Blob): Promise<string> {
    if (!this.pastas.has(pasta)) throw new Error(`SP 404: pasta inexistente ${pasta}`);
    this.arquivos.set(`${pasta}/${nome}`, String(conteudo));
    return `${this.caminhoServidor}/${pasta}/${nome}`;
  }

  async garantirLista(titulo: string): Promise<void> {
    if (!this.listas.has(titulo)) this.listas.set(titulo, { campos: new Set(), itens: [], proximo: 1 });
  }
  async garantirCampoNota(lista: string, campo: string): Promise<void> { this.listas.get(lista)!.campos.add(campo); }

  async itens(lista: string, query = ''): Promise<Item[]> {
    let r = [...this.listas.get(lista)!.itens];
    // Decodifica como o servidor faria (%2B → +, %26 → & ...); '' dentro de aspas vira '.
    const q = query.split('&').map(parte => { try { return decodeURIComponent(parte); } catch { return parte; } }).join('&');
    const f = /\$filter=(\w+) eq (?:'((?:[^']|'')*)'|(\d+))/.exec(q);
    if (f) {
      const valor = (f[2] ?? f[3]).replace(/''/g, "'");
      r = r.filter(i => String(i[f[1]]) === valor);
    }
    if (/\$orderby=Id asc/.test(q)) r.sort((a, b) => a.Id - b.Id);
    const top = /\$top=(\d+)/.exec(q);
    return top ? r.slice(0, Number(top[1])) : r;
  }

  async adicionarItem(lista: string, campos: Record<string, unknown>): Promise<Item> {
    const l = this.listas.get(lista)!;
    const item = { Id: l.proximo++, ...campos } as Item;
    l.itens.push(item);
    return item;
  }
  async atualizarItem(lista: string, id: number, campos: Record<string, unknown>): Promise<void> {
    const it = this.listas.get(lista)!.itens.find(i => i.Id === id);
    if (it) Object.assign(it, campos);
  }
  async removerItem(lista: string, id: number): Promise<void> {
    const l = this.listas.get(lista)!;
    l.itens = l.itens.filter(i => i.Id !== id);
  }

  async api(): Promise<{ value: unknown[] }> {
    return { value: this.siteUsers.map(u => ({ ...u, LoginName: u.Email, PrincipalType: 1 })) };
  }
}
