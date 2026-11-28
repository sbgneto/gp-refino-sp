/**
 * Construtor de consulta com a cara do cliente do PostgREST (supabase-js),
 * sobre o banco em memória. Implementa só os operadores que os hooks de
 * pessoal usam; um operador novo vira ERRO explícito (nunca resultado errado
 * calado), para aparecer na tela e ser implementado aqui.
 */
import { estado, Linha } from './estado';
import { CHAVE_PRIMARIA, ErroBanco, NomeTabela } from './tabelas';

export interface RespostaBanco<T = unknown> {
  data: T;
  error: { code: string; message: string; details: string | null; hint: string | null } | null;
  count: number | null;
  status: number;
  statusText: string;
}

type Filtro = (linha: Linha) => boolean;
type Modo = 'select' | 'insert' | 'update' | 'upsert' | 'delete';

function uuid(): string {
  return crypto.randomUUID();
}

/**
 * Valor de uma coluna, com suporte ao operador JSON `coluna->>chave` do
 * PostgREST (ex.: `details->>date`). O `fetchLogs` do histórico de turno filtra
 * por `details->>date`/`details->>shiftId`; `details` é objeto no banco local.
 */
function valorColuna(l: Linha, coluna: string): unknown {
  const i = coluna.indexOf('->>');
  if (i < 0) return l[coluna];
  const base = coluna.slice(0, i);
  const chave = coluna.slice(i + 3).replace(/['"]/g, '');
  const obj = l[base];
  return obj && typeof obj === 'object' ? (obj as Record<string, unknown>)[chave] : undefined;
}

/** Data de HOJE em `yyyy-mm-dd` local (a view vigente usa a data local, como o app). */
function hojeLocal(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/**
 * Relação de EMBED (join aninhado do PostgREST) → coluna FK na tabela filha que
 * aponta para o `id` do pai. Só as relações que o app offline lê por embed
 * (fetchStops). Uma tabela fora deste mapa é ignorada no embed (não quebra).
 */
const FK_EMBED: Record<string, string> = {
  stop_stages: 'stop_id',
  stop_shifts: 'stage_id',
  stop_stations: 'stage_id',
};

interface Embed { alias: string; tabela: string; interno: string }

/** Extrai as cláusulas de embed `alias:tabela(interno)` do nível superior de um select. */
function extrairEmbeds(sel: string): Embed[] {
  const out: Embed[] = [];
  let i = 0;
  while (i < sel.length) {
    // acha um '(' no nível superior; o token antes dele (até a vírgula) é o embed
    if (sel[i] === '(') {
      // recua até o começo do token (vírgula de nível superior ou início)
      let ini = i - 1;
      let prof = 0;
      let j = i - 1;
      while (j >= 0) { const c = sel[j]; if (c === ')') prof++; else if (c === '(') prof--; else if (c === ',' && prof === 0) break; j--; }
      ini = j + 1;
      const cabeca = sel.slice(ini, i).trim();
      // acha o ')' que casa
      let p = 1; let k = i + 1;
      while (k < sel.length && p > 0) { if (sel[k] === '(') p++; else if (sel[k] === ')') p--; k++; }
      const interno = sel.slice(i + 1, k - 1);
      const [a, b] = cabeca.includes(':') ? cabeca.split(':') : [cabeca, cabeca];
      out.push({ alias: a.trim(), tabela: (b ?? a).trim(), interno });
      i = k;
      continue;
    }
    i++;
  }
  return out;
}

/** Anexa os embeds de `sel` às linhas (recursivo). Chave do pai: sempre `id`. */
function aplicarEmbeds(linhas: Linha[], sel: string | undefined): Linha[] {
  if (!sel || !sel.includes('(')) return linhas;
  const embeds = extrairEmbeds(sel);
  if (!embeds.length) return linhas;
  return linhas.map(pai => {
    const copia: Linha = { ...pai };
    for (const e of embeds) {
      const fk = FK_EMBED[e.tabela];
      if (!fk) continue; // tabela sem relação conhecida: não embute (não quebra)
      const filhas = estado.tabela(e.tabela as NomeTabela).filter(f => f[fk] === pai.id);
      copia[e.alias] = aplicarEmbeds(filhas, e.interno);
    }
    return copia;
  });
}

/** Parseia uma condição PostgREST `coluna.op.valor` num predicado. */
function umaCondicao(cond: string): Filtro {
  const i1 = cond.indexOf('.');
  const i2 = cond.indexOf('.', i1 + 1);
  if (i1 < 0 || i2 < 0) throw new ErroBanco('XX000', `condição .or não suportada: ${cond}`);
  const col = cond.slice(0, i1);
  const op = cond.slice(i1 + 1, i2);
  const bruto = cond.slice(i2 + 1);
  const valor: unknown = bruto === 'null' ? null : bruto === 'true' ? true : bruto === 'false' ? false : bruto;
  const v = (l: Linha) => valorColuna(l, col);
  switch (op) {
    case 'is': return l => v(l) === valor;
    case 'eq': return l => v(l) === valor;
    case 'neq': return l => v(l) !== valor;
    case 'gte': return l => v(l) != null && (v(l) as never) >= (valor as never);
    case 'lte': return l => v(l) != null && (v(l) as never) <= (valor as never);
    case 'gt': return l => v(l) != null && (v(l) as never) > (valor as never);
    case 'lt': return l => v(l) != null && (v(l) as never) < (valor as never);
    default: throw new ErroBanco('XX000', `operador .or não suportado: ${op}`);
  }
}

/**
 * `work_stations_with_current_config` é VIEW no banco real. Aqui é computada em
 * leitura: cada posto de `work_stations` recebe a config VIGENTE HOJE (ou a mais
 * recente que já começou) de `work_station_configs`. Assim, editar postos ou
 * suas configs reflete na hora, sem manter uma cópia materializada à parte.
 */
export function linhasDaViewDePostos(): Linha[] {
  const postos = estado.tabela('work_stations');
  const configs = estado.tabela('work_station_configs');
  const hoje = hojeLocal();
  const linhas: Linha[] = [];
  for (const p of postos) {
    // Config VIGENTE HOJE, exatamente como a view de produção (LATERAL):
    // effective_from <= hoje E (effective_until IS NULL OU effective_until > hoje).
    const vigente = configs
      .filter(c => c.work_station_id === p.id
        && (c.effective_from as string) <= hoje
        && (c.effective_until == null || (c.effective_until as string) > hoje))
      .sort((a, b) => String(b.effective_from).localeCompare(String(a.effective_from)))[0];
    // Sem config vigente = posto APOSENTADO (config encerrada sem sucessora) →
    // some dos postos ativos (proficiência, escala, estatísticas). Antes um
    // fallback para a config passada o mantinha aparecendo (ex.: VOLANTE).
    if (!vigente) continue;
    linhas.push({
      id: p.id, sector_id: p.sector_id, name: p.name, type: p.type, position: p.position,
      start_date: p.start_date ?? null, end_date: p.end_date ?? null,
      min_operators: vigente.min_operators ?? null,
      required_experience_years: vigente.required_experience_years ?? null,
      training_duration_hours: vigente.training_duration_hours ?? null,
    });
  }
  return linhas;
}

export class Consulta implements PromiseLike<RespostaBanco> {
  private tabela: NomeTabela;
  private modo: Modo = 'select';
  private filtros: Filtro[] = [];
  private payload: Linha[] = [];
  private ordenacoes: { coluna: string; asc: boolean }[] = [];
  private limite: number | null = null;
  private faixa: { de: number; ate: number } | null = null;
  private unico: 'single' | 'maybe' | null = null;
  private retornar = true;
  private conflito: string[] | null = null;
  private colunas?: string;

  constructor(nome: string) {
    this.tabela = nome as NomeTabela;
    // Tabela desconhecida: constrói, mas falha ao executar (ver `executar`).
  }

  // select() guarda a string de colunas só para os EMBEDS (join aninhado do
  // PostgREST); as colunas em si são ignoradas (devolve a linha inteira).
  select(colunas?: string): this { this.modo = this.modo === 'select' ? 'select' : this.modo; this.colunas = colunas; return this; }
  insert(linhas: Linha | Linha[]): this { this.modo = 'insert'; this.payload = Array.isArray(linhas) ? linhas : [linhas]; return this; }
  update(valores: Linha): this { this.modo = 'update'; this.payload = [valores]; return this; }
  upsert(linhas: Linha | Linha[], opts?: { onConflict?: string }): this {
    this.modo = 'upsert';
    this.payload = Array.isArray(linhas) ? linhas : [linhas];
    // onConflict='col_a,col_b' casa a linha existente por essas colunas (como a
    // UNIQUE do Postgres), não só pela PK — é como o RankingView regrava o ano.
    this.conflito = opts?.onConflict ? opts.onConflict.split(',').map(c => c.trim()) : null;
    return this;
  }
  delete(): this { this.modo = 'delete'; return this; }

  eq(coluna: string, valor: unknown): this { this.filtros.push(l => valorColuna(l, coluna) === valor); return this; }
  neq(coluna: string, valor: unknown): this { this.filtros.push(l => valorColuna(l, coluna) !== valor); return this; }
  in(coluna: string, valores: unknown[]): this { this.filtros.push(l => valores.includes(valorColuna(l, coluna))); return this; }
  is(coluna: string, valor: null | boolean): this { this.filtros.push(l => valorColuna(l, coluna) === valor); return this; }
  gte(coluna: string, valor: unknown): this { this.filtros.push(l => (valorColuna(l, coluna) as never) >= (valor as never)); return this; }
  lte(coluna: string, valor: unknown): this { this.filtros.push(l => (valorColuna(l, coluna) as never) <= (valor as never)); return this; }
  gt(coluna: string, valor: unknown): this { this.filtros.push(l => (valorColuna(l, coluna) as never) > (valor as never)); return this; }
  lt(coluna: string, valor: unknown): this { this.filtros.push(l => (valorColuna(l, coluna) as never) < (valor as never)); return this; }
  /**
   * `.or('col.op.val,col.op.val')` do PostgREST: condições separadas por vírgula
   * combinadas por OU. Usado por workstationConfigUtils (`effective_until.is.null,
   * effective_until.gte.<data>`). Só as formas planas que o app usa.
   */
  or(expr: string): this {
    const condicoes = expr.split(',').map(s => s.trim()).filter(Boolean).map(umaCondicao);
    this.filtros.push(l => condicoes.some(c => c(l)));
    return this;
  }
  order(coluna: string, opts?: { ascending?: boolean }): this { this.ordenacoes.push({ coluna, asc: opts?.ascending !== false }); return this; }
  limit(n: number): this { this.limite = n; return this; }
  range(de: number, ate: number): this { this.faixa = { de, ate }; return this; }
  single(): this { this.unico = 'single'; return this; }
  maybeSingle(): this { this.unico = 'maybe'; return this; }

  private aplicaFiltros(linha: Linha): boolean {
    return this.filtros.every(f => f(linha));
  }

  private executar(): RespostaBanco {
    // Antes de qualquer acesso: tabela fora do registro dá o erro claro (PostgREST: 42P01),
    // não um TypeError de `undefined.filter` lá embaixo.
    if (!(this.tabela in CHAVE_PRIMARIA)) throw new ErroBanco('42P01', `tabela inexistente no app local: ${this.tabela}`);
    const chave = CHAVE_PRIMARIA[this.tabela];
    // A view de postos é computada em leitura; ninguém escreve nela.
    const linhas = this.modo === 'select' && this.tabela === 'work_stations_with_current_config'
      ? linhasDaViewDePostos()
      : estado.tabela(this.tabela);

    if (this.modo === 'select') {
      let res = linhas.filter(l => this.aplicaFiltros(l));
      for (const o of this.ordenacoes) {
        res = [...res].sort((a, b) => {
          const sa = a[o.coluna] == null ? '' : String(a[o.coluna]);
          const sb = b[o.coluna] == null ? '' : String(b[o.coluna]);
          return (sa < sb ? -1 : sa > sb ? 1 : 0) * (o.asc ? 1 : -1);
        });
      }
      if (this.faixa) res = res.slice(this.faixa.de, this.faixa.ate + 1);
      if (this.limite != null) res = res.slice(0, this.limite);
      res = aplicarEmbeds(res, this.colunas); // joins aninhados do PostgREST (ex.: fetchStops)
      return this.resposta(this.finalizar(res));
    }

    if (this.modo === 'insert' || this.modo === 'upsert') {
      const criadas: Linha[] = [];
      for (const linha of this.payload) {
        // `created_at` default (como o `DEFAULT now()` do Postgres): vários inserts
        // do app contam com isso e não o enviam (ex.: avaliação de proficiência, de
        // onde sai a data de "Revisão" do Mapa). `...linha` mantém o que for enviado.
        const comId: Linha = { created_at: new Date().toISOString(), ...linha, [chave]: linha[chave] ?? uuid() };
        // Casa por onConflict quando dado (UNIQUE), senão pela PK.
        const idx = this.modo === 'upsert' && this.conflito
          ? linhas.findIndex(l => this.conflito!.every(c => l[c] === linha[c]))
          : linhas.findIndex(l => l[chave] === comId[chave]);
        if (idx >= 0 && this.modo === 'upsert') {
          // Preserva o id da linha existente ao regravar por UNIQUE.
          const idExistente = linhas[idx][chave];
          linhas[idx] = { ...linhas[idx], ...linha, [chave]: idExistente };
          criadas.push(linhas[idx]);
        } else {
          linhas.push(comId);
          criadas.push(comId);
        }
      }
      estado.aoEscrever(this.tabela);
      return this.resposta(this.finalizar(criadas));
    }

    if (this.modo === 'update') {
      const alteradas: Linha[] = [];
      for (let i = 0; i < linhas.length; i++) {
        if (!this.aplicaFiltros(linhas[i])) continue;
        linhas[i] = { ...linhas[i], ...this.payload[0] };
        alteradas.push(linhas[i]);
      }
      estado.aoEscrever(this.tabela);
      return this.resposta(this.finalizar(alteradas));
    }

    // delete
    const restantes: Linha[] = [];
    const removidas: Linha[] = [];
    for (const l of linhas) (this.aplicaFiltros(l) ? removidas : restantes).push(l);
    estado.definirTabela(this.tabela, restantes);
    estado.aoEscrever(this.tabela);
    return this.resposta(this.finalizar(removidas));
  }

  private finalizar(linhas: Linha[]): Linha | Linha[] | null {
    if (this.unico === 'single') {
      if (linhas.length !== 1) throw new ErroBanco('PGRST116', `esperava 1 linha, veio ${linhas.length}`);
      return linhas[0];
    }
    if (this.unico === 'maybe') return linhas[0] ?? null;
    return linhas;
  }

  private resposta(data: Linha | Linha[] | null): RespostaBanco {
    return { data, error: null, count: Array.isArray(data) ? data.length : data ? 1 : 0, status: 200, statusText: 'OK' };
  }

  then<R1 = RespostaBanco, R2 = never>(
    aoResolver?: ((v: RespostaBanco) => R1 | PromiseLike<R1>) | null,
    aoRejeitar?: ((r: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    return new Promise<RespostaBanco>((resolve) => {
      try {
        resolve(this.executar());
      } catch (e) {
        const erro = e instanceof ErroBanco ? e : new ErroBanco('XX000', e instanceof Error ? e.message : String(e));
        resolve({ data: null, error: { code: erro.code, message: erro.message, details: erro.details, hint: erro.hint }, count: null, status: 400, statusText: 'Bad Request' });
      }
    }).then(aoResolver, aoRejeitar);
  }
}
