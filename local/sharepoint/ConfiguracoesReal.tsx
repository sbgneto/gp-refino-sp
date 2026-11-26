/**
 * Aba Configurações com o COMPONENTE REAL (SettingsView), para editar a config
 * do setor no app offline/SharePoint: postos (turno e ADM), tabela/grupos/turnos
 * (ciclos), tipos de ausência e atribuição, regras de férias, justificativas de
 * reforço, permissões (matriz papel→acesso) e os parâmetros gerais.
 *
 * Persiste no banco em memória (as mesmas tabelas que os hooks reais leem) e,
 * via `aoAlterar`, sobe o retrato para a biblioteca do SharePoint. Só é montado
 * no modo edição (a trava garante um editor por vez).
 *
 * Abas ocultas (`hiddenTabs`): Membros e Gerenciar Setor (contas/sector_members
 * são do app online) e Importação (fluxo à parte). A SettingsView usa react-router
 * (`useParams`/`useNavigate`); como o app não tem Router, embrulhamos num
 * MemoryRouter cuja rota espelha `/:sectorSlug/:viewSlug/:param1?` do app online.
 */
import React, { useCallback, useMemo } from 'react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import SettingsView, { SettingsTab } from '../../components/SettingsView';
import { useShiftCycles, SHIFT_CYCLES_QUERY_KEY } from '../../hooks/useShiftCycles';
import { useSettings, SETTINGS_QUERY_KEY } from '../../hooks/useSettings';
import { useWorkStations, WORKSTATIONS_QUERY_KEY } from '../../hooks/useWorkStations';
import { createWorkStationConfig } from '../../utils/workstationConfigUtils';
import { getShiftCycleAt } from '../../utils/shiftConfigUtils';
import { getTodayLocal } from '../../utils/dateUtils';
import { slugify } from '../../utils/stringUtils';
import { DEFAULT_GENERAL_SETTINGS } from '../../data';
import {
  Employee, UserRole, SectorUser, Sector, ShiftCycle, ShiftGroupConfig, ShiftConfig,
  WorkStation, AbsenceType, AssignmentType, VacationScoreRule, GeneralSettings,
} from '../../types';
import { supabase } from '../clienteBanco';
import { estado } from '../banco/estado';
import { persistirEmpregados } from '../edicao';
import { MetaPessoal } from '../snapshot';

interface Props {
  meta: MetaPessoal;
  empregados: Employee[];
  usuario: { id: string; name: string; role: UserRole };
  aoAlterar: () => void;
  aoVoltar: () => void;
}

/** Linha snake_case de general_settings a partir do GeneralSettings (camelCase). */
function linhaGeneralSettings(setorId: string, s: GeneralSettings): Record<string, unknown> {
  return {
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
    auto_month_init_enabled: s.auto_month_init_enabled ?? false,
    reinforcement_application_mode: s.reinforcement_application_mode ?? 'OFF',
    online_pausado: s.online_pausado ?? false,
  };
}

const ConfiguracoesInterna: React.FC<Props> = ({ meta, empregados, usuario, aoAlterar, aoVoltar }) => {
  const setorId = meta.setorId;
  const qc = useQueryClient();
  const { data: shiftCycles = [] } = useShiftCycles(setorId);
  const { data: settings } = useSettings(setorId);
  const { data: ws } = useWorkStations(setorId);

  const workStations = useMemo(() => ws?.shift ?? [], [ws]);
  const adminStations = useMemo(() => ws?.admin ?? [], [ws]);
  const absenceTypes = useMemo(() => settings?.absences ?? [], [settings]);
  const assignmentTypes = useMemo(() => settings?.assignments ?? [], [settings]);
  const vacationRules = useMemo(() => settings?.rules ?? [], [settings]);
  const generalSettings = useMemo<GeneralSettings>(() => settings?.settings ?? DEFAULT_GENERAL_SETTINGS, [settings]);

  const shiftGroups = useMemo<ShiftGroupConfig[]>(() =>
    [...shiftCycles]
      .sort((a, b) => (b.effectiveFrom || '').localeCompare(a.effectiveFrom || ''))
      .reduce((acc, cycle) => {
        (cycle.groups || []).forEach(g => {
          const key = (g.code || g.id || '').toUpperCase();
          if (!acc.find(it => (it.code || it.id || '').toUpperCase() === key)) acc.push({ ...g, id: g.id || g.code });
        });
        return acc;
      }, [] as ShiftGroupConfig[]),
    [shiftCycles]);

  const shifts = useMemo<ShiftConfig[]>(() =>
    (getShiftCycleAt(shiftCycles, getTodayLocal())?.shiftsConfig || []).map(s => ({ ...s, id: s.id || s.name })),
    [shiftCycles]);

  const currentUser = useMemo<SectorUser>(() => ({
    id: usuario.id, username: usuario.name, password: '', name: usuario.name, shortName: usuario.name,
    employeeId: usuario.id, role: usuario.role, sectorStatus: 'ACTIVE',
  }), [usuario.id, usuario.name, usuario.role]);

  const currentSector = useMemo<Sector>(() => ({
    id: setorId, name: meta.setorNome, description: '', ownerId: '', creationRole: '',
    extra_holidays: meta.extraHolidays ?? [],
  }), [setorId, meta.setorNome, meta.extraHolidays]);

  // Invalida as queries de config e sobe o retrato para a biblioteca.
  const persistir = useCallback(() => {
    void qc.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY });
    void qc.invalidateQueries({ queryKey: WORKSTATIONS_QUERY_KEY });
    void qc.invalidateQueries({ queryKey: SHIFT_CYCLES_QUERY_KEY });
    aoAlterar();
  }, [qc, aoAlterar]);

  // Diferença como o App.tsx (updateConfig): insere o novo, regrava o alterado,
  // apaga o removido — sobre o banco em memória (fake supabase → estado).
  const updateConfig = useCallback(async (
    newItems: { id: string }[], oldItems: { id: string }[], tableName: string, mapper: (i: any) => any,
  ) => {
    const oldSnapshot = oldItems.map(item => ({ id: item.id, mapped: mapper(item) }));
    for (const item of newItems) {
      const oldSnap = oldSnapshot.find(o => o.id === item.id);
      const mapped = mapper(item);
      if (!oldSnap || JSON.stringify(oldSnap.mapped) !== JSON.stringify(mapped)) {
        if (!oldSnap) await supabase.from(tableName).insert(mapped);
        else await supabase.from(tableName).upsert(mapped);
      }
    }
    for (const item of oldSnapshot) {
      if (!newItems.find(n => n.id === item.id)) await supabase.from(tableName).delete().eq('id', item.id);
    }
  }, []);

  const getCurrentShiftCycle = useCallback(() => getShiftCycleAt(shiftCycles, getTodayLocal()), [shiftCycles]);

  // Grava os ciclos (replica App.updateShiftCycles): upsert por id.
  const updateShiftCycles = useCallback(async (cycles: ShiftCycle[]) => {
    qc.setQueryData([...SHIFT_CYCLES_QUERY_KEY, setorId], cycles);
    const upsertData = cycles.map(cycle => {
      const isNew = !cycle.id || cycle.id === '1' || cycle.id.length < 10;
      return {
        id: isNew ? crypto.randomUUID() : cycle.id,
        sector_id: setorId,
        base_date: cycle.baseDate,
        cycle_length: cycle.cycleLength,
        has_reinforcement: cycle.hasReinforcement,
        matrix: cycle.matrix,
        reinforcement_matrix: cycle.reinforcementMatrix,
        effective_from: cycle.effectiveFrom,
        effective_until: cycle.effectiveUntil || null,
        created_at: cycle.createdAt || new Date().toISOString(),
        created_by: cycle.createdBy || usuario.id,
        comment: cycle.comment,
        groups: cycle.groups,
        shifts_config: cycle.shiftsConfig,
      };
    });
    await supabase.from('shift_cycles').upsert(upsertData, { onConflict: 'id' });
  }, [qc, setorId, usuario.id]);

  const inicializarConfigPostosNovos = useCallback(async (novos: WorkStation[]) => {
    for (const ns of novos) {
      await createWorkStationConfig({
        workStationId: ns.id, sectorId: setorId, effectiveFrom: '2000-01-01',
        minOperators: 1, requiredExperienceYears: 0, trainingDurationHours: 0,
        comment: 'Configuração inicial padrão', createdBy: usuario.id,
      });
    }
  }, [setorId, usuario.id]);

  const onUpdateStations = useCallback(async (l: WorkStation[], antigos: WorkStation[], tipo: 'SHIFT' | 'ADMIN') => {
    const novos = l.filter(n => !antigos.find(o => o.id === n.id));
    await updateConfig(l, antigos, 'work_stations', (i: WorkStation) => ({
      id: i.id, sector_id: setorId, name: i.name, type: tipo, position: i.position,
      start_date: i.startDate || null, end_date: i.endDate || null,
    }));
    await inicializarConfigPostosNovos(novos);
    persistir();
  }, [updateConfig, setorId, inicializarConfigPostosNovos, persistir]);

  return (
    <div className="min-h-[80vh] bg-slate-100">
      <div className="bg-white border-b border-slate-200 px-3 py-2 sticky top-0 z-10 flex items-center">
        <button onClick={aoVoltar} className="text-xs font-bold text-slate-600 hover:text-[#007f3f] flex items-center gap-1"><ChevronLeft size={16} /> Voltar</button>
      </div>
      <SettingsView
        employees={empregados}
        onUpdateEmployees={async (emps: Employee[]) => { await persistirEmpregados(emps); aoAlterar(); }}
        allocations={[]}
        stopAllocations={[]}
        workStations={workStations}
        onUpdateWorkStations={(l) => void onUpdateStations(l, workStations, 'SHIFT')}
        adminStations={adminStations}
        onUpdateAdminStations={(l) => void onUpdateStations(l, adminStations, 'ADMIN')}
        shiftGroups={shiftGroups}
        onUpdateShiftGroups={(l) => {
          const cur = getCurrentShiftCycle();
          if (cur) void updateShiftCycles(shiftCycles.map(c => c.id === cur.id ? { ...c, groups: l } : c)).then(persistir);
        }}
        shifts={shifts}
        onUpdateShifts={(l) => {
          const cur = getCurrentShiftCycle();
          if (cur) void updateShiftCycles(shiftCycles.map(c => c.id === cur.id ? { ...c, shiftsConfig: l } : c)).then(persistir);
        }}
        absenceTypes={absenceTypes}
        onUpdateAbsenceTypes={(l) => void updateConfig(l, absenceTypes, 'absence_types', (i: AbsenceType) => ({
          id: i.id, sector_id: setorId, name: i.name, creation_role: i.creationRole, protected: !!i.protected,
        })).then(persistir)}
        assignmentTypes={assignmentTypes}
        onUpdateAssignmentTypes={(l) => void updateConfig(l, assignmentTypes, 'assignment_types', (i: AssignmentType) => ({
          id: i.id, sector_id: setorId, name: i.name, creation_role: i.creationRole, protected: !!i.protected,
        })).then(persistir)}
        vacationRules={vacationRules}
        onUpdateVacationRules={(l) => void updateConfig(l, vacationRules, 'vacation_rules', (i: VacationScoreRule) => ({
          id: i.id, sector_id: setorId, description: i.description, factor: i.factor,
          start_day: i.startDay, start_month: i.startMonth, end_day: i.endDay, end_month: i.endMonth,
        })).then(persistir)}
        shiftCycles={shiftCycles}
        onUpdateShiftCycle={async (cycles: ShiftCycle[], endDateToClear?: string) => {
          await updateShiftCycles(cycles);
          if (endDateToClear) await supabase.from('daily_allocations').delete().gt('date', endDateToClear);
          persistir();
        }}
        generalSettings={generalSettings}
        onUpdateGeneralSettings={async (s: GeneralSettings) => {
          await supabase.from('general_settings').upsert(linhaGeneralSettings(setorId, s), { onConflict: 'sector_id' });
          persistir();
        }}
        currentSector={currentSector}
        onUpdateSector={(s: Sector) => {
          estado.definirMeta({ ...estado.meta(), setorNome: s.name, extraHolidays: s.extra_holidays ?? [] });
          persistir();
        }}
        onDeleteSector={() => { /* não disponível offline */ }}
        currentUser={currentUser}
        users={[]}
        onUpdateUsers={() => { /* contas do app online */ }}
        onConfigurationChanged={persistir}
        isOnline={false}
        hiddenTabs={['MEMBERS', 'USERS', 'IMPORT'] as SettingsTab[]}
      />
    </div>
  );
};

/** Embrulho no MemoryRouter (a SettingsView usa react-router). */
export const ConfiguracoesReal: React.FC<Props> = (props) => {
  const slug = slugify(props.meta.setorNome || 'setor');
  return (
    <MemoryRouter initialEntries={[`/${slug}/configuracoes/postos`]}>
      <Routes>
        <Route path="/:sectorSlug/:viewSlug/:param1?/:param2?" element={<ConfiguracoesInterna {...props} />} />
      </Routes>
    </MemoryRouter>
  );
};
