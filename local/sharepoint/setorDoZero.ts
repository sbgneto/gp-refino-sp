/**
 * Monta o retrato de um SETOR NOVO (do zero), para o app offline/SharePoint
 * iniciar sem depender de um arquivo de migração do app online.
 *
 * Semeia os MESMOS defaults do Refino (ciclo de 5 grupos, postos de turno e ADM,
 * tipos de ausência/atribuição, regras de férias, parâmetros gerais e a matriz
 * de permissões padrão) — todos remapeados para o id do setor novo —, com a
 * lista de empregados VAZIA. O administrador ajusta a config na aba Configurações
 * e cadastra as pessoas pelo botão "Novo empregado".
 *
 * Observação: os postos de SISTEMA (TREINAMENTO/EXTRAS/marcadores) e o empregado
 * SYSTEM são identificados por id DERIVADO do setor (getSectorSystemIds); como no
 * app online, não precisam de linha gravada para o app funcionar.
 */
import {
  DEFAULT_SHIFT_CYCLE, DEFAULT_WORK_STATIONS, DEFAULT_ADMIN_STATIONS,
  DEFAULT_ABSENCE_TYPES, DEFAULT_ASSIGNMENT_TYPES, DEFAULT_VACATION_RULES,
  DEFAULT_GENERAL_SETTINGS,
} from '../../data';
import { getDefaultRolePermissions } from '../../utils/permissions';
import { WorkStation } from '../../types';
import { Linha } from '../banco/estado';
import { Snapshot } from '../snapshot';

function linhaGeneralSettings(setorId: string): Record<string, unknown> {
  const s = DEFAULT_GENERAL_SETTINGS;
  return {
    id: `general_settings:${setorId}`,
    sector_id: setorId,
    max_simultaneous_vacations: s.maxSimultaneousVacations,
    ranking_days: s.rankingDays,
    ranking_default_score: s.rankingDefaultScore,
    auto_release_days: s.autoReleaseReinforcementDays,
    max_reinforcements_per_month: s.max_reinforcements_per_month ?? 0,
    max_reinforcement_hours_per_month: s.max_reinforcement_hours_per_month ?? 0,
    admin_reinforcement_hours_default: s.admin_reinforcement_hours_default ?? 0,
    max_days_future_reinforcement: s.max_days_future_reinforcement ?? 30,
    show_daily_schedule_tooltip: s.showDailyScheduleTooltip,
    consider_reinforcement_ranking: s.considerReinforcementRanking,
    sudden_vacancy_countdown_enabled: s.sudden_vacancy_countdown_enabled,
    sudden_vacancy_countdown_percentage: s.sudden_vacancy_countdown_percentage,
    shift_notification_lead_minutes: s.shift_notification_lead_minutes ?? 0,
    admin_shift_start_time: s.admin_shift_start_time || null,
    push_log_event_body: s.push_log_event_body ?? false,
    enabled_apps: s.enabled_apps ?? null,
    auto_month_init_enabled: false,
    reinforcement_application_mode: 'OFF',
    online_pausado: false,
  };
}

function linhaPosto(st: WorkStation, setorId: string): Record<string, unknown> {
  return {
    id: st.id, sector_id: setorId, name: st.name, type: st.type, position: st.position,
    start_date: null, end_date: null,
    min_operators: 1, required_experience_years: 0, training_duration_hours: 0,
  };
}

function linhaConfigPosto(st: WorkStation, setorId: string): Record<string, unknown> {
  return {
    id: `wsc-${st.id}`, work_station_id: st.id, sector_id: setorId,
    effective_from: '2000-01-01', effective_until: null,
    min_operators: 1, required_experience_years: 0, training_duration_hours: 0,
    created_at: new Date().toISOString(), created_by: null, comment: 'Configuração inicial padrão',
  };
}

/** Constrói o Snapshot de um setor novo com os defaults do Refino. */
export function snapshotSetorNovo(nome: string): Snapshot {
  const setorId = crypto.randomUUID();
  const postos = [...DEFAULT_WORK_STATIONS, ...DEFAULT_ADMIN_STATIONS];

  const cicloRow = {
    id: crypto.randomUUID(),
    sector_id: setorId,
    base_date: DEFAULT_SHIFT_CYCLE.baseDate,
    cycle_length: DEFAULT_SHIFT_CYCLE.cycleLength,
    has_reinforcement: DEFAULT_SHIFT_CYCLE.hasReinforcement,
    matrix: DEFAULT_SHIFT_CYCLE.matrix,
    reinforcement_matrix: DEFAULT_SHIFT_CYCLE.reinforcementMatrix,
    effective_from: DEFAULT_SHIFT_CYCLE.effectiveFrom,
    effective_until: null,
    created_at: new Date().toISOString(),
    created_by: null,
    comment: 'Ciclo inicial padrão',
    groups: DEFAULT_SHIFT_CYCLE.groups,
    shifts_config: DEFAULT_SHIFT_CYCLE.shiftsConfig,
  };

  const permissions_config = Object.entries(getDefaultRolePermissions()).map(([role, permissions], i) => ({
    id: `permissions_config:${i}`, sector_id: setorId, role, permissions,
  }));

  const configTables: Record<string, Linha[]> = {
    shift_cycles: [cicloRow],
    general_settings: [linhaGeneralSettings(setorId)],
    absence_types: DEFAULT_ABSENCE_TYPES.map(a => ({
      id: a.id, sector_id: setorId, name: a.name, creation_role: a.creationRole, protected: !!a.protected,
    })),
    assignment_types: DEFAULT_ASSIGNMENT_TYPES.map(a => ({
      id: a.id, sector_id: setorId, name: a.name, creation_role: a.creationRole, protected: !!a.protected,
    })),
    vacation_rules: DEFAULT_VACATION_RULES.map(r => ({
      id: r.id, sector_id: setorId, description: r.description, factor: r.factor,
      start_day: r.startDay, start_month: r.startMonth, end_day: r.endDay, end_month: r.endMonth,
    })),
    reinforcement_justifications: [],
    work_station_configs: postos.map(st => linhaConfigPosto(st, setorId)),
    work_stations_with_current_config: postos.map(st => linhaPosto(st, setorId)),
    rankings: [],
    ranking_entries: [],
  };

  return {
    formato: 'gp-pessoal/v1',
    geradoEm: new Date().toISOString(),
    setor: { id: setorId, name: nome },
    extraHolidays: [],
    general_settings: linhaGeneralSettings(setorId),
    configTables,
    permissions_config,
    employees: [],
    proficiency: [],
    instructors: [],
    allocations: [],
  };
}
