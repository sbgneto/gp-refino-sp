/**
 * Aba Estatísticas com o COMPONENTE REAL (StatisticsView) — mesmo design do app
 * online. Config via hooks reais (como a Férias). Diferenças da Férias:
 * - a StatisticsView usa react-router (useNavigate/useParams), então envolvemos
 *   num MemoryRouter com uma rota que fornece o `sectorSlug`;
 * - usa as alocações (daily_allocations do banco local) e o hook de
 *   treinamento, que lê a mesma tabela.
 * Leitura: handlers de escrita no-op.
 */
import React, { useMemo } from 'react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import StatisticsView from '../components/StatisticsView';
import { useShiftCycles } from '../hooks/useShiftCycles';
import { useSettings } from '../hooks/useSettings';
import { useWorkStations } from '../hooks/useWorkStations';
import { getShiftCycleAt } from '../utils/shiftConfigUtils';
import { getTodayLocal } from '../utils/dateUtils';
import { DEFAULT_GENERAL_SETTINGS } from '../data';
import { Employee, ShiftGroupConfig, SectorUser, UserRole, DailyAllocation } from '../types';
import { estado } from './banco/estado';

interface Props {
  setorId: string;
  setorNome: string;
  empregados: Employee[];
  usuario: { id: string; name: string; role: UserRole };
  extraHolidays: { day: number; month: number; name: string }[];
}

export const EstatisticasReal: React.FC<Props> = ({ setorId, setorNome, empregados, usuario, extraHolidays }) => {
  const { data: shiftCycles = [] } = useShiftCycles(setorId);
  const { data: settings } = useSettings(setorId);
  const { data: ws } = useWorkStations(setorId);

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
  const noop = () => { /* leitura por ora */ };

  const view = (
    <StatisticsView
      employees={empregados}
      shiftGroups={shiftGroups}
      absenceTypes={settings?.absences ?? []}
      workStations={ws?.shift ?? []}
      workStationConfigs={ws?.configs ?? []}
      adminStations={ws?.admin ?? []}
      allocations={allocations}
      shifts={shifts}
      shiftCycles={shiftCycles}
      sectorUsers={[]}
      sectorId={setorId}
      currentUser={currentUser}
      generalSettings={settings?.settings ?? DEFAULT_GENERAL_SETTINGS}
      reinforcementJustifications={settings?.justifications ?? []}
      assignmentTypes={settings?.assignments ?? []}
      extraHolidays={extraHolidays}
      onUpdateEmployee={noop}
      onUpdateAllocations={noop}
      onNavigateToProfile={noop}
      sectorName={setorNome}
    />
  );

  return (
    <MemoryRouter initialEntries={['/dc/estatisticas']}>
      <Routes>
        <Route path="/:sectorSlug/*" element={view} />
      </Routes>
    </MemoryRouter>
  );
};
