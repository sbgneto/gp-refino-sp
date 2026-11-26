/**
 * Tela de Ranking de Férias com o COMPONENTE REAL (RankingView), acessada pelo
 * botão "RANKING" da aba Férias (mesma navegação do app online, via
 * `onNavigateToRanking`). A leitura sai dos hooks reais (useRankings sobre o
 * banco local); gerar um ranking escreve direto no banco (o próprio RankingView
 * usa o cliente swapado) e aqui só invalidamos a query + sincronizamos a pasta.
 */
import React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import RankingView from '../components/RankingView';
import { useSettings } from '../hooks/useSettings';
import { useShiftCycles } from '../hooks/useShiftCycles';
import { useRankings, RANKINGS_QUERY_KEY } from '../hooks/useRankings';
import { getShiftCycleAt } from '../utils/shiftConfigUtils';
import { getTodayLocal } from '../utils/dateUtils';
import { DEFAULT_GENERAL_SETTINGS } from '../data';
import { Employee, ShiftGroupConfig, SectorUser, UserRole } from '../types';

interface Props {
  setorId: string;
  empregados: Employee[];
  usuario: { id: string; name: string; role: UserRole };
  aoVoltar: () => void;
  aoAlterar?: () => void;
}

export const RankingReal: React.FC<Props> = ({ setorId, empregados, usuario, aoVoltar, aoAlterar }) => {
  const qc = useQueryClient();
  const { data: settings } = useSettings(setorId);
  const { data: shiftCycles = [] } = useShiftCycles(setorId);
  const { data: rk } = useRankings(setorId);

  const vacationRules = settings?.rules ?? [];
  const generalSettings = settings?.settings ?? DEFAULT_GENERAL_SETTINGS;
  const rankings = rk?.rankings ?? [];
  const rankingEntries = rk?.entries ?? [];

  const shiftGroups = React.useMemo<ShiftGroupConfig[]>(() =>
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

  // Mantido vivo para o cálculo de grupo na data de corte usar o ciclo vigente.
  void getShiftCycleAt(shiftCycles, getTodayLocal());

  const currentUser: SectorUser = {
    id: usuario.id, username: usuario.name, password: '', name: usuario.name, shortName: usuario.name,
    employeeId: usuario.id, role: usuario.role, sectorStatus: 'ACTIVE',
  };

  // RankingView grava direto no banco (cliente swapado). Aqui só relemos e
  // sincronizamos a pasta (aoAlterar só grava o retrato quando a pessoa é o editor).
  const aoGravar = () => {
    void qc.invalidateQueries({ queryKey: RANKINGS_QUERY_KEY });
    aoAlterar?.();
  };

  return (
    <RankingView
      employees={empregados}
      vacationRules={vacationRules}
      generalSettings={generalSettings}
      shiftGroups={shiftGroups}
      currentUser={currentUser}
      currentSectorId={setorId}
      rankings={rankings}
      rankingEntries={rankingEntries}
      onUpdateRankings={aoGravar}
      onUpdateRankingEntries={aoGravar}
      onBack={aoVoltar}
    />
  );
};
