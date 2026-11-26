/**
 * Ações de edição do app offline, escritas no banco local pelo cliente falso
 * (mesmo caminho dos hooks). Reaproveitam as regras reais do app:
 * - exclusão de PHT REABRE o PHT anterior (`removerRegistro`, phtExclusao.ts);
 * - não entra registro DUPLICADO da pessoa (mesma chave).
 *
 * A trava de edição é verificada na UI; aqui é a escrita em si.
 */
import { supabase } from './clienteBanco';
import { estado, Linha } from './banco/estado';
import { Employee, EmployeeRecord, ProficiencyLevel } from '../types';
import { removerRegistro } from '../utils/phtExclusao';
import { planejarAvaliacao, niveisPermitidos } from '../utils/proficiency';
import { auditarRegistros, auditarRegistroUnico } from './auditoria';

/** Nome do empregado a partir do banco (para o "quem fez" do log). */
function nomeEmpregado(empId: string): string {
  const e = estado.tabela('employees').find(l => l.id === empId);
  return (e?.name as string) || (e?.short_name as string) || 'Empregado';
}

/** Linha de registro (snake) → EmployeeRecord, para a conferência de auditoria. */
function linhaParaRegistro(r: Linha): EmployeeRecord {
  return {
    id: r.id as string, sectorId: r.sector_id as string, type: r.type as EmployeeRecord['type'],
    startDate: r.start_date as string, endDate: (r.end_date as string) ?? undefined,
    value: (r.value as string) ?? '', comment: (r.comment as string) ?? undefined,
  };
}

export interface NovoRegistro {
  type: EmployeeRecord['type'];
  startDate: string;
  endDate?: string;
  value: string;
  comment?: string;
  details?: unknown;
}

function paraEmployeeRecord(r: Linha): EmployeeRecord {
  return {
    id: r.id as string,
    sectorId: r.sector_id as string,
    type: r.type as EmployeeRecord['type'],
    startDate: r.start_date as string,
    endDate: (r.end_date as string) ?? undefined,
    value: (r.value as string) ?? '',
    details: r.details ? JSON.stringify(r.details) : undefined,
    comment: (r.comment as string) ?? undefined,
  };
}

function mesmaChave(a: { type: string; start_date: unknown; end_date: unknown; value: unknown }, b: NovoRegistro): boolean {
  return a.type === b.type &&
    a.start_date === b.startDate &&
    (a.end_date ?? null) === (b.endDate ?? null) &&
    (a.value ?? '') === b.value;
}

/** Adiciona um registro à pessoa. Lança se for cópia exata de um já existente. */
export async function adicionarRegistro(empId: string, sectorId: string, dados: NovoRegistro): Promise<void> {
  const existentes = estado.tabela('employee_records').filter(r => r.employee_id === empId);
  if (existentes.some(r => mesmaChave(r as any, dados))) {
    throw new Error('Já existe um registro igual para esta pessoa.');
  }
  const novoId = crypto.randomUUID();
  const resp = await supabase.from('employee_records').upsert({
    id: novoId,
    employee_id: empId,
    sector_id: sectorId,
    type: dados.type,
    start_date: dados.startDate,
    end_date: dados.endDate ?? null,
    value: dados.value,
    details: dados.details ?? null,
    comment: dados.comment ?? null,
    created_at: new Date().toISOString(),
  });
  if (resp.error) throw new Error(resp.error.message);
  auditarRegistroUnico('RECORD_CREATE', { id: novoId, sectorId, type: dados.type, startDate: dados.startDate, endDate: dados.endDate, value: dados.value }, nomeEmpregado(empId), sectorId);
}

/** Exclui um registro da pessoa, reabrindo o PHT anterior quando for o caso. */
export async function excluirRegistro(empId: string, recordId: string): Promise<void> {
  const lista = estado.tabela('employee_records')
    .filter(r => r.employee_id === empId)
    .map(paraEmployeeRecord);

  const alvo = lista.find(r => r.id === recordId);
  const { reaberto } = removerRegistro(lista, recordId);

  const del = await supabase.from('employee_records').delete().eq('id', recordId);
  if (del.error) throw new Error(del.error.message);
  if (alvo) auditarRegistroUnico('RECORD_DELETE', alvo, nomeEmpregado(empId), alvo.sectorId || '');

  if (reaberto) {
    const upd = await supabase.from('employee_records').update({ end_date: reaberto.endDate ?? null }).eq('id', reaberto.id);
    if (upd.error) throw new Error(upd.error.message);
  }
}

/**
 * Grava uma avaliação de proficiência e ajusta o CONHECIMENTO para manter a
 * invariante nível >= VO <=> conhecimento ativo — a mesma lógica do app online
 * (planejarAvaliacao). Recusa nível não permitido sem conhecimento ativo.
 */
export async function avaliarProficiencia(
  emp: Employee, sectorId: string, stationName: string,
  level: ProficiencyLevel, effectiveDate: string, comment: string | undefined, avaliadorNome: string,
): Promise<void> {
  const permitidos = niveisPermitidos(emp, { name: stationName }, effectiveDate);
  if (!permitidos.includes(level)) {
    throw new Error('Sem conhecimento ativo no posto, só VB ou VE.');
  }
  // 1) a avaliação (append-only)
  const a = await supabase.from('employee_proficiency_assessments').insert({
    id: crypto.randomUUID(), employee_id: emp.id, sector_id: sectorId, station_name: stationName,
    level, effective_date: effectiveDate, comment: comment ?? null,
    assessed_by_name: avaliadorNome, created_at: new Date().toISOString(),
  });
  if (a.error) throw new Error(a.error.message);

  // 2) o CONHECIMENTO, conforme o plano
  const plano = planejarAvaliacao(emp, stationName, level, effectiveDate);
  if (plano.criarConhecimento) {
    const e = await supabase.from('employee_records').insert({
      id: crypto.randomUUID(), employee_id: emp.id, sector_id: sectorId, type: 'CONHECIMENTO',
      value: stationName, start_date: effectiveDate, end_date: null,
      comment: `Avaliado ${level} (Mapa de Proficiência)`, created_at: new Date().toISOString(),
    });
    if (e.error) throw new Error(e.error.message);
  }
  if (plano.encerrarConhecimento) {
    const e = await supabase.from('employee_records').update({ end_date: plano.encerrarConhecimento.endDate })
      .eq('id', plano.encerrarConhecimento.record.id);
    if (e.error) throw new Error(e.error.message);
  }
  if (plano.excluirConhecimento) {
    const e = await supabase.from('employee_records').delete().eq('id', plano.excluirConhecimento.id);
    if (e.error) throw new Error(e.error.message);
  }
}

const parseDetalhes = (d?: string): unknown => {
  if (!d) return null;
  try { return JSON.parse(d); } catch { return d; }
};

/**
 * Persiste alterações de empregados vindas das telas reais (VacationView,
 * DailySchedule) pelo onUpdateEmployees. Funde por empregado: substitui os
 * registros e o status das pessoas da lista, preservando as demais. É o mesmo
 * efeito do handleUpdateEmployees do App.tsx, sem o diff incremental.
 */
export async function persistirEmpregados(employees: Employee[]): Promise<void> {
  const ids = new Set(employees.map(e => e.id));

  // Auditoria: registros de cada empregado ANTES da reescrita (para o diff).
  const antesPorEmp = new Map<string, EmployeeRecord[]>();
  for (const r of estado.tabela('employee_records')) {
    const eid = r.employee_id as string;
    if (!ids.has(eid)) continue;
    const lista = antesPorEmp.get(eid) ?? [];
    lista.push(linhaParaRegistro(r));
    antesPorEmp.set(eid, lista);
  }

  // Registros: mantém os de quem não veio na lista; reescreve os dos que vieram.
  const outros = estado.tabela('employee_records').filter(r => !ids.has(r.employee_id as string));
  const novos: Linha[] = [];
  for (const e of employees) {
    for (const r of e.history.records) {
      novos.push({
        id: r.id || crypto.randomUUID(),
        employee_id: e.id, sector_id: r.sectorId || e.sectorId, type: r.type,
        start_date: r.startDate, end_date: r.endDate ?? null, value: r.value,
        details: parseDetalhes(r.details), comment: r.comment ?? null,
        created_at: r.createdAt ?? new Date().toISOString(),
      });
    }
  }
  estado.definirTabela('employee_records', [...outros, ...novos]);
  estado.aoEscrever('employee_records');

  // Auditoria: diferença de registros por empregado (CREATE/UPDATE/DELETE).
  for (const e of employees) {
    auditarRegistros(antesPorEmp.get(e.id) ?? [], e.history.records, e.name, e.sectorId);
  }

  // Status/campos do próprio empregado (ex.: inativação muda status).
  const porId = new Map(estado.tabela('employees').map(e => [e.id as string, e]));
  for (const e of employees) {
    const atual = porId.get(e.id) ?? { id: e.id };
    porId.set(e.id, {
      ...atual, id: e.id, sector_id: e.sectorId, name: e.name, short_name: e.shortName,
      key: e.key, matricula: e.matricula, status: e.status, is_support: e.isSupport ?? false,
    });
  }
  estado.definirTabela('employees', [...porId.values()]);
  estado.aoEscrever('employees');
}
