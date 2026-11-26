/**
 * Aba Diário com o COMPONENTE REAL (DailySchedule). Agora com EDIÇÃO da escala:
 * `onUpdateAllocations` sanitiza com o util real (regras trabalhistas) e grava
 * no banco local + sincroniza na pasta — só quando a pessoa é o editor (lease).
 * A edição de REGISTROS da grade (`onUpdateEmployees`) ainda é no-op.
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import DailySchedule from '../components/DailySchedule';
import { useShiftCycles } from '../hooks/useShiftCycles';
import { useSettings } from '../hooks/useSettings';
import { useWorkStations } from '../hooks/useWorkStations';
import { getShiftCycleAt } from '../utils/shiftConfigUtils';
import { getTodayLocal } from '../utils/dateUtils';
import { sanitizeAllocations } from '../utils/validationUtils';
import { chaveTurnoPessoa } from '../utils/laborCompliance';
import { persistirEmpregados } from './edicao';
import { auditarAlocacoes } from './auditoria';
import { ConformidadeReal } from './ConformidadeReal';
import { DEFAULT_GENERAL_SETTINGS } from '../data';
import { Employee, ShiftGroupConfig, SectorUser, UserRole, DailyAllocation, Sector, AllocationUpdateOptions, GeneralSettings } from '../types';
import { estado, Linha } from './banco/estado';

interface Props {
  setorId: string;
  setorNome: string;
  empregados: Employee[];
  usuario: { id: string; name: string; role: UserRole };
  extraHolidays: { day: number; month: number; name: string }[];
  souEditor: boolean;
  aoAlterar?: () => void;
  aoAbrirReforcos?: (group?: string) => void;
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

export const DiarioReal: React.FC<Props> = ({ setorId, setorNome, empregados, usuario, extraHolidays, souEditor, aoAlterar, aoAbrirReforcos }) => {
  const { data: shiftCycles = [] } = useShiftCycles(setorId);
  const { data: settings } = useSettings(setorId);
  const { data: ws } = useWorkStations(setorId);
  const chanRef = useRef(null);
  const [allocs, setAllocs] = useState<DailyAllocation[]>(() => estado.tabela('daily_allocations').map(mapAlloc));
  const [vendoConformidade, setVendoConformidade] = useState(false);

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

  // Memoizados: entram no hash que decide recalcular o reforço. Recriar a cada
  // render faria o DailySchedule achar que "os dados mudaram" sem parar
  // (o "calculando sem fim").
  const workStations = useMemo(() => ws?.shift ?? [], [ws]);
  const adminStations = useMemo(() => ws?.admin ?? [], [ws]);
  const workStationConfigs = useMemo(() => ws?.configs ?? [], [ws]);
  const absenceTypes = useMemo(() => settings?.absences ?? [], [settings]);
  const assignmentTypes = useMemo(() => settings?.assignments ?? [], [settings]);
  const justificativas = useMemo(() => settings?.justifications ?? [], [settings]);

  // Ajustes de visualização da barra (indicador de dias consecutivos, afinidade,
  // tooltip…) vivem no estado local: o app online os grava em general_settings,
  // aqui basta valer na sessão para o botão "7" acender o indicador nas células.
  const [ajustesVista, setAjustesVista] = useState<Partial<GeneralSettings>>({});
  const generalSettings = useMemo<GeneralSettings>(
    () => ({ ...(settings?.settings ?? DEFAULT_GENERAL_SETTINGS), ...ajustesVista }),
    [settings, ajustesVista]);
  // useCallback: props de um React.memo (DailySchedule). Com o tique de 1 s do
  // useTrava, callbacks novos a cada render re-renderizariam a grade inteira.
  const onUpdateGeneralSettings = useCallback((gs: GeneralSettings) => setAjustesVista(gs), []);

  const currentUser = useMemo<SectorUser>(() => ({
    id: usuario.id, username: usuario.name, password: '', name: usuario.name, shortName: usuario.name,
    employeeId: usuario.id, role: usuario.role, sectorStatus: 'ACTIVE',
  }), [usuario.id, usuario.name, usuario.role]);
  const currentSector = useMemo<Sector>(() => ({
    id: setorId, name: setorNome, description: '', ownerId: '', creationRole: '', extra_holidays: extraHolidays,
  }), [setorId, setorNome, extraHolidays]);
  const initialDate = useMemo(() => new Date(), []);

  const onUpdateAllocations = useCallback(async (novas: DailyAllocation[], options?: AllocationUpdateOptions): Promise<boolean> => {
    if (!souEditor) return false; // só o editor (lease) grava
    // Empregados das OPÇÕES (com os registros que a mesma operação acabou de
    // gravar — ex.: o REFORÇO/FOLGA recém-criado). Sem isso, a sanitização usa a
    // lista do último render, sem o registro novo, e DESCARTA a alocação do
    // reforço/permuta (o empregado "não podia" estar ali ainda).
    const empregadosParaSanitizar = options?.employees ?? empregados;
    const { sanitizedAllocations } = sanitizeAllocations(
      novas, empregadosParaSanitizar, shiftCycles, shifts, absenceTypes, adminStations, setorId,
      { setimoDia: { chavesAnteriores: new Set(allocs.map(chaveTurnoPessoa)), stopAllocations: [], extraHolidays } },
    );
    estado.definirTabela('daily_allocations', sanitizedAllocations.map(allocParaLinha));
    estado.aoEscrever('daily_allocations'); // persiste no IndexedDB
    setAllocs(sanitizedAllocations);
    auditarAlocacoes(allocs, sanitizedAllocations, id => empregados.find(e => e.id === id)?.name || 'Desconhecido', [...workStations, ...adminStations], shifts, setorId, options);
    aoAlterar?.(); // sincroniza na pasta (quando editor)
    return true;
  }, [souEditor, empregados, shiftCycles, shifts, absenceTypes, adminStations, setorId, allocs, extraHolidays, aoAlterar]);

  const onUpdateEmployees = useCallback(async (emps: Employee[]): Promise<void> => {
    if (!souEditor) return;
    await persistirEmpregados(emps);
    aoAlterar?.(); // invalida useEmployees (re-render) + sincroniza na pasta
  }, [souEditor, aoAlterar]);

  const abrirConformidade = useCallback(() => setVendoConformidade(true), []);

  // Sem config carregada (ciclos de turno / postos) a Escala não tem o que
  // desenhar e o cálculo de reforços trava. Mostra um aviso em vez de montar.
  if (shiftCycles.length === 0 || workStations.length === 0) {
    return (
      <div className="p-8 max-w-xl mx-auto text-center">
        <p className="text-slate-700 font-bold mb-2">Configuração do setor não carregada</p>
        <p className="text-sm text-slate-500">
          A Escala precisa dos ciclos de turno e dos postos. Isso vem no arquivo de migração
          atualizado — use <b>Reimportar arquivo</b> (ícone no topo) e carregue o arquivo novo.
        </p>
      </div>
    );
  }

  if (vendoConformidade) {
    return (
      <ConformidadeReal setorId={setorId} setorNome={setorNome} empregados={empregados}
        usuario={usuario} extraHolidays={extraHolidays} souEditor={souEditor}
        aoVoltar={() => setVendoConformidade(false)} aoAlterar={aoAlterar} />
    );
  }

  return (
    <DailySchedule
      allocations={allocs}
      onNavigateToReinforcementList={aoAbrirReforcos}
      onNavigateToLaborCompliance={abrirConformidade}
      onUpdateAllocations={onUpdateAllocations}
      workStations={workStations}
      adminStations={adminStations}
      workStationConfigs={workStationConfigs}
      employees={empregados}
      onUpdateEmployees={onUpdateEmployees}
      shifts={shifts}
      shiftCycles={shiftCycles}
      generalSettings={generalSettings}
      shiftGroups={shiftGroups}
      absenceTypes={absenceTypes}
      assignmentTypes={assignmentTypes}
      currentUser={currentUser}
      onUpdateGeneralSettings={onUpdateGeneralSettings}
      sectorId={setorId}
      stopAllocations={[]}
      maintenanceStops={[]}
      sectorChannelRef={chanRef}
      reinforcementJustifications={justificativas}
      currentSector={currentSector}
      initialDate={initialDate}
      hideFeedback
    />
  );
};
