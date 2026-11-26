/**
 * As RPCs que os hooks de pessoal chamam, refeitas sobre o banco em memória.
 * Hoje só `get_sector_employees` (o caminho preferido de `useEmployees`), que
 * devolve os empregados do setor com os `employee_records` aninhados e na mesma
 * ordem da RPC de produção (start_date, created_at, id).
 */
import { estado, Linha } from './estado';
import { ErroBanco } from './tabelas';

function getSectorEmployees(params: Record<string, unknown>): Linha[] {
  const sectorId = params.p_sector_id as string | undefined;
  if (!sectorId) throw new ErroBanco('22004', 'p_sector_id é obrigatório');

  const registrosPorEmpregado = new Map<string, Linha[]>();
  for (const r of estado.tabela('employee_records')) {
    if (r.sector_id !== sectorId) continue;
    const empId = r.employee_id as string;
    const lista = registrosPorEmpregado.get(empId) ?? [];
    lista.push(r);
    registrosPorEmpregado.set(empId, lista);
  }

  const ordenar = (lista: Linha[]) =>
    [...lista].sort((a, b) =>
      cmp(a.start_date, b.start_date) ||
      cmp(a.created_at, b.created_at) ||
      cmp(a.id, b.id));

  return estado.tabela('employees')
    .filter(e => e.sector_id === sectorId)
    .map(e => ({
      ...e,
      employee_records: ordenar(registrosPorEmpregado.get(e.id as string) ?? []),
    }));
}

function cmp(a: unknown, b: unknown): number {
  const sa = a == null ? '' : String(a);
  const sb = b == null ? '' : String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

/**
 * get_knowledge_allocation_summary: resumo de alocação por empregado × posto ×
 * turno (indicador de afinidade de posto). Réplica do SQL: conta NORMAL/EXTRA/
 * PERMUTA até hoje, por (employee_id, station_id, shift_name), com a última data.
 */
function knowledgeAllocationSummary(params: Record<string, unknown>): Linha[] {
  const sectorId = params.p_sector_id as string | undefined;
  if (!sectorId) throw new ErroBanco('22004', 'p_sector_id é obrigatório');
  const hoje = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  const grupos = new Map<string, { employee_id: unknown; station_id: unknown; shift_name: unknown; alloc_count: number; last_date: string }>();
  for (const a of estado.tabela('daily_allocations')) {
    if (a.sector_id !== sectorId) continue;
    if (!['NORMAL', 'EXTRA', 'PERMUTA'].includes(a.status as string)) continue;
    const data = String(a.date ?? '');
    if (!data || data > hoje) continue;
    const chave = `${a.employee_id}|${a.station_id}|${a.shift_name}`;
    const g = grupos.get(chave) ?? { employee_id: a.employee_id, station_id: a.station_id, shift_name: a.shift_name, alloc_count: 0, last_date: '' };
    g.alloc_count++;
    if (data > g.last_date) g.last_date = data;
    grupos.set(chave, g);
  }
  return [...grupos.values()] as unknown as Linha[];
}

export function chamarRpc(nome: string, params: Record<string, unknown>): Linha[] {
  switch (nome) {
    case 'get_sector_employees':
      return getSectorEmployees(params);
    case 'get_knowledge_allocation_summary':
      return knowledgeAllocationSummary(params);
    default:
      // Mesma classe de erro que o PostgREST dá para função inexistente.
      throw new ErroBanco('PGRST202', `RPC não implementada no app local: ${nome}`);
  }
}
