/**
 * Aba "Draft" (Matriz de Operadores) com o COMPONENTE REAL (KnowledgeMatrixTab).
 * Só leitura; deriva postos/configs/grupos pelos mesmos hooks do Diário.
 */
import React, { useMemo } from 'react';
import KnowledgeMatrixTab from '../../components/KnowledgeMatrixTab';
import { useShiftCycles } from '../../hooks/useShiftCycles';
import { useWorkStations } from '../../hooks/useWorkStations';
import { Employee, ShiftGroupConfig } from '../../types';

interface Props {
  setorId: string;
  empregados: Employee[];
  aoAbrirPerfil?: (employeeId: string) => void;
}

export const DraftReal: React.FC<Props> = ({ setorId, empregados, aoAbrirPerfil }) => {
  const { data: shiftCycles = [] } = useShiftCycles(setorId);
  const { data: ws } = useWorkStations(setorId);
  const workStations = useMemo(() => ws?.shift ?? [], [ws]);
  const adminStations = useMemo(() => ws?.admin ?? [], [ws]);
  const workStationConfigs = useMemo(() => ws?.configs ?? [], [ws]);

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

  return (
    <KnowledgeMatrixTab
      employees={empregados}
      workStations={workStations}
      adminStations={adminStations}
      workStationConfigs={workStationConfigs}
      shiftGroups={shiftGroups}
      onNavigateToProfile={aoAbrirPerfil}
      sectorId={setorId}
    />
  );
};
