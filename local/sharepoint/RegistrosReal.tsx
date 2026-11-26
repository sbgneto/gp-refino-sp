/**
 * Aba "Registros" com o COMPONENTE REAL (RecordsView). A tela grava registros
 * DIRETO no banco em memória (como no online grava no banco) e, depois, saneia
 * a escala pelo mesmo caminho do App (removerAlocacoesEmConflito) e persiste na
 * biblioteca. Editar exige modo edição: fora dele, o papel efetivo é EMPREGADO
 * e a RecordsView não mostra as ações de escrita.
 *
 * Embrulhada num MemoryRouter porque a RecordsView usa react-router.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import RecordsView from '../../components/RecordsView';
import { useShiftCycles } from '../../hooks/useShiftCycles';
import { useSettings } from '../../hooks/useSettings';
import { useWorkStations } from '../../hooks/useWorkStations';
import { getShiftCycleAt } from '../../utils/shiftConfigUtils';
import { getTodayLocal } from '../../utils/dateUtils';
import { slugify } from '../../utils/stringUtils';
import { sanitizeAllocations } from '../../utils/validationUtils';
import { chaveTurnoPessoa } from '../../utils/laborCompliance';
import { auditarAlocacoes } from '../auditoria';
import { DEFAULT_GENERAL_SETTINGS } from '../../data';
import { supabase } from '../clienteBanco';
import { Employee, ShiftGroupConfig, SectorUser, Sector, UserRole, DailyAllocation, AllocationUpdateOptions } from '../../types';
import { estado, Linha } from '../banco/estado';

interface Props {
  setorId: string;
  setorNome: string;
  empregados: Employee[];
  usuario: { id: string; name: string; role: UserRole };
  extraHolidays: { day: number; month: number; name: string }[];
  souEditor: boolean;
  aoAlterar?: () => void;
  aoAbrirPerfil?: (id: string) => void;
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

const RegistrosInterna: React.FC<Props> = ({ setorId, setorNome, empregados, usuario, extraHolidays, souEditor, aoAlterar, aoAbrirPerfil }) => {
  const { data: shiftCycles = [] } = useShiftCycles(setorId);
  const { data: settings } = useSettings(setorId);
  const { data: ws } = useWorkStations(setorId);
  const [allocs, setAllocs] = useState<DailyAllocation[]>(() => estado.tabela('daily_allocations').map(mapAlloc));

  const workStations = useMemo(() => ws?.shift ?? [], [ws]);
  const adminStations = useMemo(() => ws?.admin ?? [], [ws]);
  const absenceTypes = useMemo(() => settings?.absences ?? [], [settings]);
  const assignmentTypes = useMemo(() => settings?.assignments ?? [], [settings]);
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
  const currentSector = useMemo<Sector>(() => ({
    id: setorId, name: setorNome, description: '', ownerId: '', creationRole: '', extra_holidays: extraHolidays,
  }), [setorId, setorNome, extraHolidays]);

  const onUpdateAllocations = useCallback(async (novas: DailyAllocation[], options?: AllocationUpdateOptions): Promise<boolean> => {
    if (!souEditor) return false;
    const empregadosParaSanitizar = options?.employees ?? empregados;
    const { sanitizedAllocations } = sanitizeAllocations(
      novas, empregadosParaSanitizar, shiftCycles, shifts, absenceTypes, adminStations, setorId,
      { setimoDia: { chavesAnteriores: new Set(allocs.map(chaveTurnoPessoa)), stopAllocations: [], extraHolidays } },
    );
    estado.definirTabela('daily_allocations', sanitizedAllocations.map(allocParaLinha));
    estado.aoEscrever('daily_allocations');
    setAllocs(sanitizedAllocations);
    auditarAlocacoes(allocs, sanitizedAllocations, id => empregados.find(e => e.id === id)?.name || 'Desconhecido', [...workStations, ...adminStations], shifts, setorId, options);
    aoAlterar?.();
    return true;
  }, [souEditor, empregados, shiftCycles, shifts, absenceTypes, adminStations, setorId, allocs, extraHolidays, aoAlterar]);

  // Depois que a RecordsView grava um registro direto no banco, saneia a escala
  // do empregado (réplica do removerAlocacoesEmConflito) e persiste na biblioteca.
  const onRegistrosAlterados = useCallback(async (empAtualizado: Employee): Promise<void> => {
    const lista = empregados.map(e => e.id === empAtualizado.id ? empAtualizado : e);
    const alvo = allocs.filter(a => a.employeeId === empAtualizado.id);
    const { conflicts } = sanitizeAllocations(alvo, lista, shiftCycles, shifts, absenceTypes, adminStations, setorId);
    if (conflicts.length) {
      await supabase.from('daily_allocations').delete().in('id', conflicts);
      const restantes = estado.tabela('daily_allocations').map(mapAlloc);
      setAllocs(restantes);
    }
    aoAlterar?.();
  }, [empregados, allocs, shiftCycles, shifts, absenceTypes, adminStations, setorId, aoAlterar]);

  return (
    <RecordsView
      currentSector={currentSector}
      absenceTypes={absenceTypes}
      employees={empregados}
      onNavigateToProfile={(id) => aoAbrirPerfil?.(id)}
      shiftGroups={shiftGroups}
      currentUser={currentUser}
      adminStations={adminStations}
      workStations={workStations}
      generalSettings={generalSettings}
      shifts={shifts}
      assignmentTypes={assignmentTypes}
      allocations={allocs}
      stopAllocations={[]}
      onUpdateAllocations={onUpdateAllocations}
      onRegistrosAlterados={onRegistrosAlterados}
      extraHolidays={extraHolidays}
    />
  );
};

/** Embrulho no MemoryRouter (a RecordsView usa react-router). */
export const RegistrosReal: React.FC<Props> = (props) => {
  const slug = slugify(props.setorNome || 'setor');
  return (
    <MemoryRouter initialEntries={[`/${slug}/registros`]}>
      <Routes>
        <Route path="/:sectorSlug/:viewSlug/:param1?/:param2?" element={<RegistrosInterna {...props} />} />
      </Routes>
    </MemoryRouter>
  );
};
