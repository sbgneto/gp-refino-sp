/**
 * Aba "Lista de Reforços" com o COMPONENTE REAL (ReinforcementListView). Deriva
 * a config pelos mesmos hooks do Diário e grava alocações/empregados no banco
 * local (sanitização real), sincronizando na biblioteca via `aoAlterar` — só no
 * modo edição (lease). Fora dele, as ações de gravar não passam (souEditor=false).
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import ReinforcementListView from '../../components/ReinforcementListView';
import { useShiftCycles } from '../../hooks/useShiftCycles';
import { useSettings } from '../../hooks/useSettings';
import { useWorkStations } from '../../hooks/useWorkStations';
import { getShiftCycleAt } from '../../utils/shiftConfigUtils';
import { getTodayLocal } from '../../utils/dateUtils';
import { sanitizeAllocations } from '../../utils/validationUtils';
import { chaveTurnoPessoa } from '../../utils/laborCompliance';
import { persistirEmpregados } from '../edicao';
import { auditarAlocacoes } from '../auditoria';
import { DEFAULT_GENERAL_SETTINGS } from '../../data';
import { Employee, ShiftGroupConfig, SectorUser, UserRole, DailyAllocation, AllocationUpdateOptions } from '../../types';
import { estado, Linha } from '../banco/estado';

interface Props {
  setorId: string;
  setorNome: string;
  empregados: Employee[];
  usuario: { id: string; name: string; role: UserRole };
  extraHolidays: { day: number; month: number; name: string }[];
  souEditor: boolean;
  aoAlterar?: () => void;
  aoVoltar: () => void;
  aoIrParaData?: (date: Date) => void;
  grupoInicial?: string;
}

const mapAlloc = (a: Linha): DailyAllocation => ({
  id: a.id as string, sectorId: a.sector_id as string, date: a.date as string,
  shiftId: a.shift_name as string, stationId: a.station_id as string, employeeId: a.employee_id as string,
  status: a.status as DailyAllocation['status'], position: a.position as number | undefined, details: a.details,
});
const allocParaLinha = (a: DailyAllocation): Linha => ({
  id: a.id, sector_id: a.sectorId, date: a.date, shift_name: a.shiftId, station_id: a.stationId,
  employee_id: a.employeeId, status: a.status, position: a.position ?? null, details: a.details ?? null,
});

export const ReforcosReal: React.FC<Props> = ({ setorId, setorNome, empregados, usuario, extraHolidays, souEditor, aoAlterar, aoVoltar, aoIrParaData, grupoInicial }) => {
  const { data: shiftCycles = [] } = useShiftCycles(setorId);
  const { data: settings } = useSettings(setorId);
  const { data: ws } = useWorkStations(setorId);
  const [allocs, setAllocs] = useState<DailyAllocation[]>(() => estado.tabela('daily_allocations').map(mapAlloc));

  const workStations = useMemo(() => ws?.shift ?? [], [ws]);
  const adminStations = useMemo(() => ws?.admin ?? [], [ws]);
  const workStationConfigs = useMemo(() => ws?.configs ?? [], [ws]);
  const justificativas = useMemo(() => settings?.justifications ?? [], [settings]);
  const generalSettings = useMemo(() => settings?.settings ?? DEFAULT_GENERAL_SETTINGS, [settings]);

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

  const currentUser = useMemo<SectorUser>(() => ({
    id: usuario.id, username: usuario.name, password: '', name: usuario.name, shortName: usuario.name,
    employeeId: usuario.id, role: usuario.role, sectorStatus: 'ACTIVE',
  }), [usuario.id, usuario.name, usuario.role]);

  const onUpdateAllocations = useCallback(async (novas: DailyAllocation[], options?: AllocationUpdateOptions): Promise<boolean> => {
    if (!souEditor) return false;
    const empregadosParaSanitizar = options?.employees ?? empregados;
    const { sanitizedAllocations } = sanitizeAllocations(
      novas, empregadosParaSanitizar, shiftCycles, shifts, settings?.absences ?? [], adminStations, setorId,
      { setimoDia: { chavesAnteriores: new Set(allocs.map(chaveTurnoPessoa)), stopAllocations: [], extraHolidays } },
    );
    estado.definirTabela('daily_allocations', sanitizedAllocations.map(allocParaLinha));
    estado.aoEscrever('daily_allocations');
    setAllocs(sanitizedAllocations);
    auditarAlocacoes(allocs, sanitizedAllocations, id => empregados.find(e => e.id === id)?.name || 'Desconhecido', [...workStations, ...adminStations], shifts, setorId, options);
    aoAlterar?.();
    return true;
  }, [souEditor, empregados, shiftCycles, shifts, settings, adminStations, setorId, allocs, extraHolidays, aoAlterar]);

  const onUpdateEmployees = useCallback(async (emps: Employee[]): Promise<void> => {
    if (!souEditor) return;
    await persistirEmpregados(emps);
    aoAlterar?.();
  }, [souEditor, aoAlterar]);

  return (
    <ReinforcementListView
      opportunityMessageId={null}
      sectorId={setorId}
      sectorSlug={setorNome}
      employees={empregados}
      workStations={workStations}
      adminStations={adminStations}
      allocations={allocs}
      shifts={shifts}
      shiftCycles={shiftCycles}
      shiftGroups={shiftGroups}
      onBack={aoVoltar}
      onNavigateToDate={(date) => aoIrParaData?.(date)}
      onUpdateEmployees={onUpdateEmployees}
      onUpdateAllocations={onUpdateAllocations}
      generalSettings={generalSettings}
      currentUser={currentUser}
      stopAllocations={[]}
      maintenanceStops={[]}
      reinforcementJustifications={justificativas}
      initialReinforcementGroup={grupoInicial}
      workStationConfigs={workStationConfigs}
      extraHolidays={extraHolidays}
    />
  );
};
