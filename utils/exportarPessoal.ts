/**
 * Monta o arquivo de migração do app offline de Pessoal a partir do que o app
 * ONLINE tem. A CONFIG vai CRUA (as tabelas como o PostgREST devolve), em
 * `configTables`, porque o app offline a lê pelos MESMOS hooks (useSettings,
 * useWorkStations, useShiftCycles, useRankings) sobre um banco em memória — o
 * mapeamento é feito por eles, sem divergência. Os DADOS também vão em
 * snake_case, lidos pelos hooks de sempre.
 *
 * Puro e sem rede: fácil de testar. O download é à parte.
 */
import { Employee, ProficiencyAssessment, EmployeeInstructor } from '../types';

/** Tabelas de config que o app offline carrega cruas (os hooks reais mapeiam). */
export const TABELAS_CONFIG = [
  'shift_cycles', 'general_settings', 'absence_types', 'assignment_types',
  'vacation_rules', 'reinforcement_justifications', 'work_station_configs',
  'work_stations_with_current_config', 'rankings', 'ranking_entries',
] as const;

export interface DadosExport {
  setor: { id: string; name: string };
  employees: Employee[];
  /** Papel por empregado (de sector_members). */
  papeis: Record<string, string>;
  proficiencia: { porEmpregado: Map<string, ProficiencyAssessment[]>; instrutores: Map<string, EmployeeInstructor> } | null;
  /** Alocações CRUAS (daily_allocations, snake_case) — já no formato que o offline lê. */
  allocations: Record<string, unknown>[];
  /** Tabelas de config CRUAS, por nome de tabela (como vêm do banco). */
  configTables: Record<string, unknown[]>;
  extraHolidays: { day: number; month: number; name: string }[];
  /** Linhas de permissions_config do setor (matriz verbatim). Opcional. */
  permissionsConfig?: unknown[];
}

const parseDetails = (d?: string): unknown => {
  if (!d) return null;
  try { return JSON.parse(d); } catch { return d; }
};

/** Converte um Employee (camelCase, com history) para a linha do snapshot (snake_case). */
function empParaLinha(e: Employee, papel?: string) {
  return {
    id: e.id, sector_id: e.sectorId, name: e.name, short_name: e.shortName,
    key: e.key, matricula: e.matricula, status: e.status, is_support: e.isSupport ?? false,
    notification_preferences: e.notification_preferences ?? null,
    role: papel,
    employee_records: e.history.records.map(r => ({
      id: r.id, employee_id: e.id, sector_id: r.sectorId ?? e.sectorId, type: r.type,
      start_date: r.startDate, end_date: r.endDate ?? null, value: r.value,
      details: parseDetails(r.details), comment: r.comment ?? null, created_at: r.createdAt ?? null,
    })),
  };
}

export function construirSnapshotPessoal(dados: DadosExport): Record<string, unknown> {
  const proficiency: unknown[] = [];
  const instructors: unknown[] = [];
  if (dados.proficiencia) {
    for (const [empId, lista] of dados.proficiencia.porEmpregado) {
      for (const a of lista) {
        if (a.automatica) continue; // as calculadas não se gravam
        proficiency.push({
          id: a.id, employee_id: empId, sector_id: a.sectorId, station_name: a.stationName,
          level: a.level, effective_date: a.effectiveDate, comment: a.comment ?? null,
          assessed_by_name: a.assessedByName ?? null, created_at: a.createdAt,
        });
      }
    }
    for (const [empId, info] of dados.proficiencia.instrutores) {
      instructors.push({ employee_id: empId, sector_id: dados.setor.id, since: info.since ?? null, comment: info.comment ?? null });
    }
  }

  const geral = (dados.configTables.general_settings ?? [])[0] ?? null;

  return {
    formato: 'gp-pessoal/v1',
    geradoEm: new Date().toISOString(),
    setor: dados.setor,
    extraHolidays: dados.extraHolidays,
    general_settings: geral,
    configTables: dados.configTables,
    permissions_config: dados.permissionsConfig ?? [],
    employees: dados.employees.map(e => empParaLinha(e, dados.papeis[e.id])),
    proficiency,
    instructors,
    allocations: dados.allocations, // já cruas (snake_case)
  };
}

/** Dispara o download do arquivo .json no navegador. */
export function baixarSnapshot(snap: Record<string, unknown>, nomeArquivo: string): void {
  const blob = new Blob([JSON.stringify(snap)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nomeArquivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
