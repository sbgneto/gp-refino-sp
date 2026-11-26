/**
 * Aba Férias com o COMPONENTE REAL (VacationView) — mesmo design do app online.
 * A config vem das tabelas cruas do snapshot, mapeada pelos HOOKS REAIS
 * (useSettings, useWorkStations, useShiftCycles, useRankings), e shiftGroups/
 * shifts são derivados como no App.tsx. Leitura: os handlers de escrita são
 * no-op por ora (edição de férias vem depois).
 */
import React, { useMemo, useState } from 'react';
import VacationView from '../components/VacationView';
import { RankingReal } from './RankingReal';
import { useShiftCycles } from '../hooks/useShiftCycles';
import { useSettings } from '../hooks/useSettings';
import { useWorkStations } from '../hooks/useWorkStations';
import { useRankings } from '../hooks/useRankings';
import { getShiftCycleAt } from '../utils/shiftConfigUtils';
import { getTodayLocal } from '../utils/dateUtils';
import { DEFAULT_GENERAL_SETTINGS } from '../data';
import { Employee, ShiftGroupConfig, SectorUser, UserRole, DailyAllocation } from '../types';
import { estado } from './banco/estado';
import { persistirEmpregados } from './edicao';

interface Props {
  setorId: string;
  setorNome: string;
  empregados: Employee[];
  usuario: { id: string; name: string; role: UserRole };
  extraHolidays: { day: number; month: number; name: string }[];
  souEditor: boolean;
  aoAlterar?: () => void;
}

export const FeriasReal: React.FC<Props> = ({ setorId, setorNome, empregados, usuario, extraHolidays, souEditor, aoAlterar }) => {
  const [vendoRanking, setVendoRanking] = useState(false);
  const { data: shiftCycles = [] } = useShiftCycles(setorId);
  const { data: settings } = useSettings(setorId);
  const { data: ws } = useWorkStations(setorId);
  const { data: rk } = useRankings(setorId);

  const absenceTypes = settings?.absences ?? [];
  const vacationRules = settings?.rules ?? [];
  const generalSettings = settings?.settings ?? DEFAULT_GENERAL_SETTINGS;
  const workStations = ws?.shift ?? [];
  const adminStations = ws?.admin ?? [];
  const rankings = rk?.rankings ?? [];
  const rankingEntries = rk?.entries ?? [];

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

  const shifts = useMemo(() =>
    (getShiftCycleAt(shiftCycles, getTodayLocal())?.shiftsConfig || []).map(s => ({ ...s, id: s.id || s.name })),
    [shiftCycles]);

  const allocations = useMemo<DailyAllocation[]>(() =>
    estado.tabela('daily_allocations').map(a => ({
      id: a.id as string, sectorId: a.sector_id as string, date: a.date as string,
      shiftId: a.shift_name as string, stationId: a.station_id as string, employeeId: a.employee_id as string,
      status: a.status as DailyAllocation['status'], position: a.position as number | undefined,
    })), []);

  const currentUser: SectorUser = {
    id: usuario.id, username: usuario.name, password: '', name: usuario.name, shortName: usuario.name,
    employeeId: usuario.id, role: usuario.role, sectorStatus: 'ACTIVE',
  };

  const onUpdateEmployees = async (emps: Employee[]): Promise<void> => {
    if (!souEditor) return;
    await persistirEmpregados(emps);
    aoAlterar?.();
  };
  const noop = async () => { /* alocações: a edição de férias é por registros */ };

  if (vendoRanking) {
    return (
      <RankingReal setorId={setorId} empregados={empregados}
        usuario={usuario} aoVoltar={() => setVendoRanking(false)} aoAlterar={aoAlterar} />
    );
  }

  return (
    <VacationView
      onNavigateToRanking={() => setVendoRanking(true)}
      employees={empregados}
      onUpdateEmployees={onUpdateEmployees}
      shiftGroups={shiftGroups}
      shiftCycles={shiftCycles}
      shifts={shifts}
      generalSettings={generalSettings}
      currentUser={currentUser}
      rankings={rankings}
      rankingEntries={rankingEntries}
      vacationRules={vacationRules}
      initialDate={new Date()}
      allocations={allocations}
      stopAllocations={[]}
      onUpdateAllocations={noop}
      extraHolidays={extraHolidays}
      absenceTypes={absenceTypes}
      adminStations={adminStations}
    />
  );
};
