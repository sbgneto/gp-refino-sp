/**
 * Registro das tabelas do banco local de PESSOAL e o erro no formato do
 * PostgREST (code + message), para os hooks reais tratarem igual ao online.
 */

export class ErroBanco extends Error {
  code: string;
  details: string | null;
  hint: string | null;
  constructor(code: string, message: string, details: string | null = null, hint: string | null = null) {
    super(message);
    this.name = 'ErroBanco';
    this.code = code;
    this.details = details;
    this.hint = hint;
  }
}

/** Tabelas que o app de gestão de pessoal usa. `employees` guarda os registros aninhados fora dela. */
export const NOMES_TABELAS = [
  'employees',
  'employee_records',
  'employee_proficiency_assessments',
  'employee_instructors',
  'daily_allocations',
  // Config do setor (lida pelos hooks reais; mapeamento feito por eles).
  'shift_cycles',
  'general_settings',
  'absence_types',
  'assignment_types',
  'vacation_rules',
  'reinforcement_justifications',
  'work_stations',
  'work_station_configs',
  // VIEW no banco real: aqui é COMPUTADA em leitura (ver consulta.ts) a partir
  // de `work_stations` + a config vigente hoje de `work_station_configs`. A
  // store existe para não dar "tabela inexistente"; ninguém escreve nela.
  'work_stations_with_current_config',
  'rankings',
  'ranking_entries',
  // Matriz papel→permissões do setor (PermissionsService lê/grava aqui; o
  // próprio service republica no cache de utils/permissions).
  'permissions_config',
  // Paradas de manutenção (tela Parada). stop_stages/shifts/stations são lidas
  // por EMBED aninhado no fetchStops — ver o suporte a embed em consulta.ts.
  'maintenance_stops',
  'stop_stages',
  'stop_shifts',
  'stop_stations',
  'stop_allocations',
  // Vazias no offline: existem para os hooks do painel de Conformidade
  // (useSectorUsers busca membros/logs) devolverem lista vazia.
  'sector_members',
  'audit_logs',
] as const;

export type NomeTabela = typeof NOMES_TABELAS[number];

/** Chave primária de cada tabela (todas por `id`). */
export const CHAVE_PRIMARIA: Record<NomeTabela, string> = {
  employees: 'id',
  employee_records: 'id',
  employee_proficiency_assessments: 'id',
  employee_instructors: 'id',
  daily_allocations: 'id',
  shift_cycles: 'id',
  general_settings: 'id',
  absence_types: 'id',
  assignment_types: 'id',
  vacation_rules: 'id',
  reinforcement_justifications: 'id',
  work_stations: 'id',
  work_station_configs: 'id',
  work_stations_with_current_config: 'id',
  rankings: 'id',
  ranking_entries: 'id',
  permissions_config: 'id',
  maintenance_stops: 'id',
  stop_stages: 'id',
  stop_shifts: 'id',
  stop_stations: 'id',
  stop_allocations: 'id',
  sector_members: 'id',
  audit_logs: 'id',
};
