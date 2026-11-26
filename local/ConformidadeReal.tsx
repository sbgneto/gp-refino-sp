/**
 * Painel de Conformidade Trabalhista com o COMPONENTE REAL
 * (LaborComplianceView), acessado pelo botão "Conformidade" (selo do 7º dia) da
 * Escala Diária. Lista 7º dia, interstício < 11h e HE acima do limite do ANO
 * inteiro, com os mesmos filtros do app online. A busca das alocações do ano é
 * do próprio hook real (useAllocationsInRange) sobre o banco local.
 *
 * Sem contas de usuário no offline, `sectorUsers` vai vazio: quem autorizou
 * aparece como "—" (a autorização em si continua sendo lida do registro).
 */
import React, { useMemo } from 'react';
import { ChevronLeft } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import LaborComplianceView from '../components/LaborComplianceView';
import { supabase } from '../supabase';
import { useShiftCycles } from '../hooks/useShiftCycles';
import { useSettings } from '../hooks/useSettings';
import { useWorkStations } from '../hooks/useWorkStations';
import { ALLOCATIONS_RANGE_QUERY_KEY } from '../hooks/useAllocationsInRange';
import { getShiftCycleAt } from '../utils/shiftConfigUtils';
import { getTodayLocal } from '../utils/dateUtils';
import { DEFAULT_GENERAL_SETTINGS } from '../data';
import { Employee, DailyAllocation, UserRole } from '../types';

interface Props {
  setorId: string;
  setorNome: string;
  empregados: Employee[];
  usuario: { id: string; name: string; role: UserRole };
  extraHolidays: { day: number; month: number; name: string }[];
  souEditor: boolean;
  aoVoltar: () => void;
  aoAlterar?: () => void;
}

export const ConformidadeReal: React.FC<Props> = ({
  setorId, setorNome, empregados, extraHolidays, souEditor, aoVoltar, aoAlterar,
}) => {
  const qc = useQueryClient();
  const { data: shiftCycles = [] } = useShiftCycles(setorId);
  const { data: settings } = useSettings(setorId);
  const { data: ws } = useWorkStations(setorId);

  const generalSettings = settings?.settings ?? DEFAULT_GENERAL_SETTINGS;
  const justificativas = settings?.justifications ?? [];
  const workStations = ws?.shift ?? [];
  const adminStations = ws?.admin ?? [];

  const shifts = useMemo(
    () => (getShiftCycleAt(shiftCycles, getTodayLocal())?.shiftsConfig || []).map(s => ({ ...s, id: s.id || s.name })),
    [shiftCycles]);

  // Remover a alocação que emenda a sequência (7º dia) — só o editor. Escreve
  // direto no banco (cliente swapado), relê a faixa e sincroniza a pasta.
  const removerAlocacao = async (alloc: DailyAllocation): Promise<void> => {
    if (!souEditor) return;
    const { error } = await supabase.from('daily_allocations').delete().eq('id', alloc.id).eq('sector_id', setorId).select('id');
    if (error) throw new Error(error.message);
    void qc.invalidateQueries({ queryKey: ALLOCATIONS_RANGE_QUERY_KEY });
    aoAlterar?.();
  };

  return (
    <div>
      <div className="bg-white border-b border-slate-200 px-3 py-2">
        <button onClick={aoVoltar}
          className="text-xs font-bold text-slate-600 hover:text-[#007f3f] flex items-center gap-1">
          <ChevronLeft size={16} /> Voltar à Escala
        </button>
      </div>
      <LaborComplianceView
        sectorId={setorId}
        sectorName={setorNome}
        employees={empregados}
        sectorUsers={[]}
        shifts={shifts}
        shiftCycles={shiftCycles}
        workStations={workStations}
        adminStations={adminStations}
        generalSettings={generalSettings}
        reinforcementJustifications={justificativas}
        maintenanceStops={[]}
        extraHolidays={extraHolidays}
        canRemove={souEditor}
        onRemoverAlocacao={removerAlocacao}
        onNavigateToDate={aoVoltar}
      />
    </div>
  );
};
