/**
 * O arquivo de migração: o retrato que o app ONLINE gera (botão do
 * administrador) no momento em que o setor passa para o modo offline. Traz as
 * CONFIGURAÇÕES do setor e os DADOS de pessoal daquele instante. O app offline
 * importa isto para dentro do banco em memória.
 *
 * Um app = um setor (não multissetor).
 */
import { estado, Linha } from './banco/estado';
import { persistirTudo } from './banco/persistencia';
import { setActiveSectorPermissions, clearSectorPermissions, normalizePermissionRows, LinhaDePermissoes } from '../utils/permissions';

export const FORMATO_SNAPSHOT = 'gp-pessoal/v1';

/** Configuração do setor que as regras/telas de pessoal usam para rótulos. */
export interface ConfigSetor {
  shiftGroups: unknown[];
  workStations: unknown[];
  adminStations: unknown[];
}

export interface Snapshot {
  formato: string;
  geradoEm: string;
  setor: { id: string; name: string; slug?: string };
  extraHolidays?: { day: number; month: number; name: string }[];
  general_settings: Record<string, unknown> | null;
  config?: Partial<ConfigSetor>;
  employees: Array<Linha & { employee_records?: Linha[] }>;
  proficiency: Linha[];
  instructors: Linha[];
  /** Alocações (daily_allocations) para as Estatísticas. Opcional. */
  allocations?: Linha[];
  /**
   * Tabelas de config CRUAS (snake_case), por nome de tabela, para os hooks
   * reais (useSettings, useWorkStations, useShiftCycles, useRankings) mapearem.
   * Ex.: { shift_cycles: [...], general_settings: [...], ... }.
   */
  configTables?: Record<string, Linha[]>;
  /** Linhas de permissions_config do setor — a matriz de papel→permissões. */
  permissions_config?: Linha[];
}

export interface MetaPessoal {
  setorId: string;
  setorNome: string;
  geradoEm: string;
  importadoEm: string;
  general_settings: Record<string, unknown> | null;
  config: ConfigSetor;
  /** Papel por empregado (de sector_members). Sem linha → EMPREGADO. */
  papeis: Record<string, string>;
  /** Feriados extras do setor (sectors.extra_holidays), prop do VacationView. */
  extraHolidays: { day: number; month: number; name: string }[];
}

/** Valida e carrega um snapshot para o banco local, substituindo o que havia. */
export async function importarSnapshot(json: unknown): Promise<MetaPessoal> {
  const snap = json as Snapshot;
  if (!snap || typeof snap !== 'object' || !String(snap.formato || '').startsWith('gp-pessoal/')) {
    throw new Error('Arquivo inválido: não é um arquivo de migração do GP Pessoal.');
  }
  if (!snap.setor?.id) throw new Error('Arquivo inválido: setor ausente.');

  const empregados: Linha[] = [];
  const registros: Linha[] = [];
  const papeis: Record<string, string> = {};
  for (const e of snap.employees ?? []) {
    const { employee_records, role, ...emp } = e as Linha & { employee_records?: Linha[]; role?: string };
    empregados.push(emp);
    if (role && emp.id) papeis[emp.id as string] = role;
    for (const r of employee_records ?? []) {
      registros.push({ ...r, employee_id: r.employee_id ?? emp.id, sector_id: r.sector_id ?? snap.setor.id });
    }
  }

  estado.definirTabela('employees', empregados);
  estado.definirTabela('employee_records', registros);
  estado.definirTabela('employee_proficiency_assessments', snap.proficiency ?? []);
  // employee_instructors não traz `id` (PK é o employee_id): a store local usa
  // keyPath `id`, então derivamos um a partir do employee_id.
  estado.definirTabela('employee_instructors',
    (snap.instructors ?? []).map(i => ({ id: (i as Linha).id ?? (i as Linha).employee_id, ...i })));
  estado.definirTabela('daily_allocations', snap.allocations ?? []);

  // Tabelas de config cruas → banco local (com id garantido para o IndexedDB).
  const CONFIG = [
    'shift_cycles', 'general_settings', 'absence_types', 'assignment_types',
    'vacation_rules', 'reinforcement_justifications', 'work_station_configs',
    'rankings', 'ranking_entries',
  ] as const;
  for (const nome of CONFIG) {
    const linhas = snap.configTables?.[nome] ?? [];
    estado.definirTabela(nome, linhas.map((l, i) => (l.id ? l : { ...l, id: `${nome}:${i}` })));
  }

  // Postos: `work_stations_with_current_config` é VIEW no banco real e aqui é
  // COMPUTADA (ver consulta.ts). Derivamos a tabela-base `work_stations` das
  // linhas materializadas que o snapshot embarca, para a edição de postos valer.
  const viewPostos = snap.configTables?.['work_stations_with_current_config'] ?? [];
  // Prefere a tabela-base `work_stations` (reexport offline, inclui aposentados);
  // o export online não a traz, então aí deriva da view materializada.
  const baseStations = snap.configTables?.['work_stations'] ?? viewPostos.map(v => ({
    id: v.id, sector_id: v.sector_id, name: v.name, type: v.type, position: v.position,
    start_date: v.start_date ?? null, end_date: v.end_date ?? null,
  }));
  estado.definirTabela('work_stations', baseStations);
  // Se o snapshot não trouxe configs (ou está vazio), sintetiza uma por posto a
  // partir da própria view, para a view computada reproduzir os mesmos valores.
  if (estado.tabela('work_station_configs').length === 0 && viewPostos.length) {
    estado.definirTabela('work_station_configs', viewPostos.map((v, i) => ({
      id: `work_station_configs:${i}`, work_station_id: v.id, sector_id: v.sector_id,
      effective_from: '2000-01-01', effective_until: null,
      min_operators: v.min_operators ?? 1,
      required_experience_years: v.required_experience_years ?? 0,
      training_duration_hours: v.training_duration_hours ?? 0,
      created_at: null, created_by: null, comment: 'derivado do snapshot',
    })));
  }

  // Paradas de manutenção (tela Parada): carrega se o retrato trouxer; senão vazio.
  // A AUDITORIA NÃO entra aqui: mora num arquivo próprio (gp-pessoal-auditoria*),
  // para o dados.json ficar enxuto e a auditoria crescer/carregar à parte.
  const EXTRAS = ['maintenance_stops', 'stop_stages', 'stop_shifts', 'stop_stations', 'stop_allocations'] as const;
  for (const nome of EXTRAS) {
    const linhas = snap.configTables?.[nome] ?? [];
    estado.definirTabela(nome, linhas.map((l, i) => (l.id ? l : { ...l, id: `${nome}:${i}` })));
  }

  // Matriz de permissões como TABELA do banco (PermissionsService lê/grava aqui
  // quando o setor edita permissões) — além do cache em memória abaixo.
  const permLinhas = snap.permissions_config ?? [];
  estado.definirTabela('permissions_config',
    permLinhas.map((l, i) => (l.id ? l : { ...l, id: `permissions_config:${i}` })));

  // Matriz de permissões do setor: aplica a mesma que vale online (verbatim; o
  // padrão só entra para o perfil SEM linha). Sem isso, o app usava o padrão de
  // cada papel, ignorando o que o setor configurou.
  const permRows = (snap.permissions_config ?? []) as unknown as LinhaDePermissoes[];
  if (permRows.length) setActiveSectorPermissions(snap.setor.id, normalizePermissionRows(permRows).matrix);
  else clearSectorPermissions(snap.setor.id);

  const meta: MetaPessoal = {
    setorId: snap.setor.id,
    setorNome: snap.setor.name,
    geradoEm: snap.geradoEm ?? '',
    importadoEm: new Date().toISOString(),
    general_settings: snap.general_settings ?? null,
    config: {
      shiftGroups: snap.config?.shiftGroups ?? [],
      workStations: snap.config?.workStations ?? [],
      adminStations: snap.config?.adminStations ?? [],
    },
    papeis,
    extraHolidays: snap.extraHolidays ?? [],
  };
  estado.definirMeta(meta as unknown as Record<string, unknown>);

  await persistirTudo();
  return meta;
}

/** O meta atual (setor carregado), ou null se ainda não importaram nada. */
export function metaAtual(): MetaPessoal | null {
  const m = estado.meta() as unknown as MetaPessoal;
  return m && m.setorId ? m : null;
}
