/**
 * Aba "Parada" com os COMPONENTES REAIS (StopManagementView + StopScheduleView).
 * Só no modo edição (a tela cria/edita paradas via stopService, que grava no
 * banco local). Persiste na biblioteca ouvindo as invalidações de 'stops'/
 * 'allocations' no cache (as telas invalidam essas chaves após cada escrita).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import StopManagementView from '../../components/StopManagementView';
import StopScheduleView from '../../components/StopScheduleView';
import { useShiftCycles } from '../../hooks/useShiftCycles';
import { useSettings, SETTINGS_QUERY_KEY } from '../../hooks/useSettings';
import { useAllocations } from '../../hooks/useAllocations';
import { getTodayLocal } from '../../utils/dateUtils';
import { DEFAULT_GENERAL_SETTINGS } from '../../data';
import { Employee, SectorUser, Sector, UserRole, GeneralSettings, MaintenanceStop } from '../../types';
import { supabase } from '../clienteBanco';
import { persistirEmpregados } from '../edicao';

interface Props {
  setorId: string;
  setorNome: string;
  empregados: Employee[];
  usuario: { id: string; name: string; role: UserRole };
  extraHolidays: { day: number; month: number; name: string }[];
  souEditor: boolean;
  aoAlterar?: () => void;
  aoVoltar: () => void;
}

export const ParadaReal: React.FC<Props> = ({ setorId, setorNome, empregados, usuario, extraHolidays, souEditor, aoAlterar, aoVoltar }) => {
  const qc = useQueryClient();
  const [dataCorrente, setDataCorrente] = useState<string>(getTodayLocal());
  const anchorDate = useMemo(() => new Date(dataCorrente + 'T00:00:00'), [dataCorrente]);
  const { data: shiftCycles = [] } = useShiftCycles(setorId);
  const { data: settings } = useSettings(setorId);
  const { data: aloc } = useAllocations(setorId, anchorDate);
  const chanRef = useRef(null);

  const [stopSelecionada, setStopSelecionada] = useState<MaintenanceStop | null>(null);
  const [modo, setModo] = useState<'lista' | 'escala'>('lista');

  const absenceTypes = useMemo(() => settings?.absences ?? [], [settings]);
  const generalSettings = useMemo(() => settings?.settings ?? DEFAULT_GENERAL_SETTINGS, [settings]);

  const currentUser = useMemo<SectorUser>(() => ({
    id: usuario.id, username: usuario.name, password: '', name: usuario.name, shortName: usuario.name,
    employeeId: usuario.id, role: usuario.role, sectorStatus: 'ACTIVE',
  }), [usuario.id, usuario.name, usuario.role]);
  const currentSector = useMemo<Sector>(() => ({
    id: setorId, name: setorNome, description: '', ownerId: '', creationRole: '', extra_holidays: extraHolidays,
  }), [setorId, setorNome, extraHolidays]);

  const onUpdateEmployees = useCallback(async (emps: Employee[]): Promise<void> => {
    if (!souEditor) return;
    await persistirEmpregados(emps);
    aoAlterar?.();
  }, [souEditor, aoAlterar]);

  const onUpdateGeneralSettings = useCallback(async (s: GeneralSettings) => {
    if (!souEditor) return;
    // Preferências de visualização ficam no navegador (como no app online).
    try { localStorage.setItem('showStopToggle', String(s.showStopToggle)); } catch { /* ok */ }
    await supabase.from('general_settings').upsert({
      sector_id: setorId, show_daily_schedule_tooltip: s.showDailyScheduleTooltip,
    }, { onConflict: 'sector_id' });
    void qc.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY });
    aoAlterar?.();
  }, [souEditor, setorId, qc, aoAlterar]);

  // Persiste na biblioteca após as escritas das telas (elas invalidam
  // 'stops'/'allocations'); debounce para agrupar um lote de mudanças.
  useEffect(() => {
    if (!souEditor) return;
    const cache = qc.getQueryCache();
    let t: ReturnType<typeof setTimeout> | undefined;
    const unsub = cache.subscribe((ev: { query?: { queryKey?: unknown[] } }) => {
      const chave = ev?.query?.queryKey?.[0];
      if (chave === 'stops' || chave === 'allocations') {
        if (t) clearTimeout(t);
        t = setTimeout(() => aoAlterar?.(), 500);
      }
    });
    return () => { if (t) clearTimeout(t); unsub(); };
  }, [qc, souEditor, aoAlterar]);

  if (!souEditor) {
    return (
      <div className="p-8 max-w-xl mx-auto text-center">
        <p className="text-slate-700 font-bold mb-2">Paradas de manutenção</p>
        <p className="text-sm text-slate-500">Entre no <b>modo edição</b> para criar e montar a escala de parada.</p>
        <button onClick={aoVoltar} className="mt-4 text-sm font-bold text-[#007f3f]">Voltar ao Diário</button>
      </div>
    );
  }

  if (modo === 'escala') {
    return (
      <StopScheduleView
        currentSector={currentSector}
        initialStop={stopSelecionada || undefined}
        employees={empregados}
        onUpdateEmployees={onUpdateEmployees}
        currentUser={currentUser}
        absenceTypes={absenceTypes}
        currentDate={dataCorrente}
        onDateChange={(d) => setDataCorrente(d)}
        onBack={() => { setStopSelecionada(null); setModo('lista'); }}
        onNavigateToDaily={aoVoltar}
        onOpenSidebar={() => { /* sem sidebar no app SharePoint */ }}
        dailyAllocations={aloc?.daily ?? []}
        stopAllocations={aloc?.stop ?? []}
        generalSettings={generalSettings}
        shiftCycles={shiftCycles}
        sectorChannelRef={chanRef}
      />
    );
  }

  return (
    <StopManagementView
      currentSector={currentSector}
      currentUser={currentUser}
      generalSettings={generalSettings}
      onUpdateGeneralSettings={onUpdateGeneralSettings}
      onViewSchedule={(stop) => { setStopSelecionada(stop); setModo('escala'); }}
      employees={empregados}
      onUpdateEmployees={onUpdateEmployees}
    />
  );
};
