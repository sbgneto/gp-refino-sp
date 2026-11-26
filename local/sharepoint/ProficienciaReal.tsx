/**
 * Aba "Proficiência" com o COMPONENTE REAL (ProficiencyMapView): o Mapa de
 * Proficiência (níveis VB…VP por posto, instrutores, reciclagem). Deriva a
 * config pelos mesmos hooks do Diário; grava avaliações no banco em memória
 * (useProficiencyMutations). Avaliar/editar histórico exige modo edição.
 *
 * Persiste na biblioteca ouvindo as invalidações de 'proficiency'/'employees'
 * (as mutações invalidam essas chaves); usa um "salvar" puro — sem invalidar —
 * para não entrar em laço com o aoAlterar do App.
 */
import React, { useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import ProficiencyMapView from '../../components/ProficiencyMapView';
import { useShiftCycles } from '../../hooks/useShiftCycles';
import { useSettings } from '../../hooks/useSettings';
import { useWorkStations } from '../../hooks/useWorkStations';
import { getShiftCycleAt } from '../../utils/shiftConfigUtils';
import { getTodayLocal } from '../../utils/dateUtils';
import { DEFAULT_GENERAL_SETTINGS } from '../../data';
import { Employee, ShiftGroupConfig } from '../../types';

interface Props {
  setorId: string;
  setorNome: string;
  empregados: Employee[];
  assessorNome: string;
  canEdit: boolean;
  canManageHistory: boolean;
  aoAbrirPerfil?: (id: string) => void;
  aoPersistir?: () => void;
}

export const ProficienciaReal: React.FC<Props> = ({ setorId, setorNome, empregados, assessorNome, canEdit, canManageHistory, aoAbrirPerfil, aoPersistir }) => {
  const qc = useQueryClient();
  const { data: shiftCycles = [] } = useShiftCycles(setorId);
  const { data: settings } = useSettings(setorId);
  const { data: ws } = useWorkStations(setorId);
  const workStations = useMemo(() => ws?.shift ?? [], [ws]);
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

  // Grava na biblioteca após as mutações (que invalidam proficiency/employees).
  useEffect(() => {
    if (!canEdit || !aoPersistir) return;
    const cache = qc.getQueryCache();
    let t: ReturnType<typeof setTimeout> | undefined;
    const unsub = cache.subscribe((ev: { query?: { queryKey?: unknown[] } }) => {
      const chave = ev?.query?.queryKey?.[0];
      if (chave === 'proficiency' || chave === 'employees') {
        if (t) clearTimeout(t);
        t = setTimeout(() => aoPersistir(), 600);
      }
    });
    return () => { if (t) clearTimeout(t); unsub(); };
  }, [qc, canEdit, aoPersistir]);

  return (
    <ProficiencyMapView
      employees={empregados}
      workStations={workStations}
      shiftGroups={shiftGroups}
      sectorId={setorId}
      sectorName={setorNome}
      assessorName={assessorNome}
      canEdit={canEdit}
      canManageHistory={canManageHistory}
      shifts={shifts}
      generalSettings={generalSettings}
      onNavigateToProfile={aoAbrirPerfil}
    />
  );
};
