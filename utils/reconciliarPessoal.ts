/**
 * Reconciliação do resultado offline de volta ao app online (Fase 5).
 *
 * Premissa: durante o período offline o setor fica PAUSADO no online, então o
 * banco online é o baseline e aplicamos o resultado offline por cima. Para cada
 * tabela editável, fazemos UPSERT das linhas que vieram do offline e, nas que o
 * offline pode remover (alocações e registros), DELETE das linhas online cujo
 * id não está no offline. Proficiência é append-only: só upsert.
 *
 * O planejador é puro (testável). Quem aplica (`aplicarReconciliacao`) consulta
 * o online e grava — com confirmação do usuário.
 */
import { todasAsPaginas } from './paginacaoPostgrest';

export interface SnapshotOffline {
  allocations?: Record<string, unknown>[];
  employees?: Array<{ employee_records?: Record<string, unknown>[] }>;
  proficiency?: Record<string, unknown>[];
}

export interface PlanoTabela {
  upsert: Record<string, unknown>[];
  deleteIds: string[];
}

export type PlanoReconciliacao = Record<'daily_allocations' | 'employee_records' | 'employee_proficiency_assessments', PlanoTabela>;

const idsDe = (linhas: Record<string, unknown>[]): Set<string> =>
  new Set(linhas.map(l => String(l.id)).filter(Boolean));

/** Linhas de registros do offline (achatadas dos empregados). */
export function registrosDoSnapshot(snap: SnapshotOffline): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const e of snap.employees ?? []) {
    for (const r of e.employee_records ?? []) out.push(r);
  }
  return out;
}

export interface OnlineIds {
  /** Alocações com a data, para escopar a remoção ao intervalo do offline. */
  daily_allocations: { id: string; date: string }[];
  employee_records: string[];
  employee_proficiency_assessments: string[];
}

/**
 * Planeja a reconciliação. `online` traz o que existe ATUALMENTE no online.
 * Puro.
 *
 * Segurança da remoção de alocações: só remove as do online cujo id não veio no
 * offline E cuja data está DENTRO do intervalo [menor, maior] das datas do
 * offline. Assim, datas que o arquivo offline nem cobre nunca são tocadas.
 */
export function planejarReconciliacao(snap: SnapshotOffline, online: OnlineIds): PlanoReconciliacao {
  const alloc = snap.allocations ?? [];
  const recs = registrosDoSnapshot(snap);
  const prof = snap.proficiency ?? [];

  const idsAlloc = idsDe(alloc);
  const idsRecs = idsDe(recs);

  const datas = alloc.map(a => String(a.date)).filter(Boolean).sort();
  const minData = datas[0];
  const maxData = datas[datas.length - 1];
  const dentroDoIntervalo = (d: string) => !!minData && d >= minData && d <= maxData;

  return {
    daily_allocations: {
      upsert: alloc,
      deleteIds: online.daily_allocations
        .filter(a => !idsAlloc.has(a.id) && dentroDoIntervalo(a.date))
        .map(a => a.id),
    },
    employee_records: {
      upsert: recs,
      deleteIds: online.employee_records.filter(id => !idsRecs.has(id)),
    },
    employee_proficiency_assessments: {
      upsert: prof,
      deleteIds: [], // append-only: nunca remove
    },
  };
}

/** Resumo do que foi (ou seria) aplicado. */
export type ResumoReconciliacao = Record<string, { upserts: number; deletes: number }>;

export function resumoDoPlano(plano: PlanoReconciliacao): ResumoReconciliacao {
  const r: ResumoReconciliacao = {};
  for (const [tabela, p] of Object.entries(plano)) {
    r[tabela] = { upserts: p.upsert.length, deletes: p.deleteIds.length };
  }
  return r;
}

type RespLeitura = { data: Record<string, string>[] | null; error: unknown };
type ConsultaLeitura = {
  eq: (c: string, v: string) => ConsultaLeitura;
  order: (c: string, opts?: { ascending?: boolean }) => ConsultaLeitura;
  range: (de: number, ate: number) => PromiseLike<RespLeitura>;
};
type Cliente = {
  from: (t: string) => {
    select: (c: string) => ConsultaLeitura;
    upsert: (linhas: Record<string, unknown>[]) => Promise<{ error: unknown }>;
    delete: () => { in: (c: string, v: string[]) => Promise<{ error: unknown }> };
  };
};

const LOTE = 500;
const emLotes = <T,>(arr: T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
};

const TABELAS = ['daily_allocations', 'employee_records', 'employee_proficiency_assessments'] as const;

/**
 * Lê o que existe no online, por tabela, para o setor (alocações com a data).
 * PAGINADO: o histórico de um setor grande passa de 1000 linhas e o PostgREST
 * corta no teto sem erro — uma lista truncada faria o planejador achar que o
 * offline removeu linhas que na verdade só não vieram na página, e o DELETE
 * apagaria produção. Ordena por `id` (desempate total entre páginas).
 */
export async function consultarOnlineIds(sectorId: string, cliente: Cliente): Promise<OnlineIds> {
  const pagina = <T extends Record<string, string>>(tabela: string, colunas: string) =>
    todasAsPaginas<T>((de, ate) =>
      cliente.from(tabela).select(colunas).eq('sector_id', sectorId).order('id').range(de, ate) as PromiseLike<{ data: T[] | null; error: unknown }>);

  const alloc = await pagina<{ id: string; date: string }>('daily_allocations', 'id, date');
  const rec = await pagina<{ id: string }>('employee_records', 'id');
  const prof = await pagina<{ id: string }>('employee_proficiency_assessments', 'id');
  return {
    daily_allocations: alloc.map(r => ({ id: r.id, date: r.date })),
    employee_records: rec.map(r => r.id),
    employee_proficiency_assessments: prof.map(r => r.id),
  };
}

/** Aplica um plano já montado (upserts e deletes em lotes). Lança no 1º erro. */
export async function executarPlano(plano: PlanoReconciliacao, cliente: Cliente): Promise<void> {
  for (const t of TABELAS) {
    for (const lote of emLotes(plano[t].upsert, LOTE)) {
      const { error } = await cliente.from(t).upsert(lote);
      if (error) throw error;
    }
    for (const lote of emLotes(plano[t].deleteIds, LOTE)) {
      const { error } = await cliente.from(t).delete().in('id', lote);
      if (error) throw error;
    }
  }
}

/** Consulta, planeja e aplica de uma vez (sem confirmação; use as peças para confirmar). */
export async function aplicarReconciliacao(
  sectorId: string, snap: SnapshotOffline, cliente: Cliente,
): Promise<ResumoReconciliacao> {
  const plano = planejarReconciliacao(snap, await consultarOnlineIds(sectorId, cliente));
  await executarPlano(plano, cliente);
  return resumoDoPlano(plano);
}
