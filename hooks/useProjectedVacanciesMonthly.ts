import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { DailyAllocation, Sector } from '../types';
import { differenceInDays, getTodayLocal, toLocalISOString } from '../utils/dateUtils';
import { calculateAdmOpenVacancies, calculateReinforcementNeeds } from '../utils/reinforcementUtils';
import { todasAsPaginas } from '../utils/paginacaoPostgrest';
import { useEmployees } from './useEmployees';
import { useProficiencyData, attachProficiency } from './useProficiency';
import { useWorkStations } from './useWorkStations';
import { useShiftCycles } from './useShiftCycles';
import { useSettings } from './useSettings';

export const PROJECTED_VACANCIES_QUERY_KEY = ['projected_vacancies'];

/**
 * Vagas de reforço ainda abertas de hoje ao fim do mês corrente — a parte
 * "projetada" do total estimado do card do setor (Meus Setores).
 *
 * Tem que dar o MESMO número que a StatisticsView (card "Vagas em Aberto" e
 * a fatia PROJETADO do "Total estimado"), então usa as mesmas duas contas:
 * `calculateReinforcementNeeds` nos turnos (a linha VAGAS REFORÇO do Diário,
 * sobre a escala real) e `calculateAdmOpenVacancies` no ADM (só dia útil).
 * Antes este hook rodava `autoAllocateShift` numa escala virtual — o método que
 * a StatisticsView abandonou por ser otimista — e contava ADM em fim de semana
 * e feriado: o card anunciava 140 estimados onde a tela dizia 121.
 *
 * As entradas vêm dos mesmos hooks que o App usa para montar a StatisticsView
 * (empregados com proficiência anexada, postos com configuração versionada,
 * ciclos, justificativas), e compartilham o cache com eles. As alocações são as
 * do mês inteiro, como a StatisticsView busca.
 */
export function useProjectedVacanciesMonthly(
    sectorId: string | undefined,
    extraHolidays?: Sector['extra_holidays']
) {
    const { data: employeesData, isLoading: isEmpLoading } = useEmployees(sectorId);
    const { data: proficiencyData, isLoading: isProfLoading } = useProficiencyData(sectorId);
    const { data: workstationsData, isLoading: isWsLoading } = useWorkStations(sectorId);
    const { data: shiftCycles, isLoading: isCyclesLoading } = useShiftCycles(sectorId);
    const { data: settingsData, isLoading: isSettingsLoading } = useSettings(sectorId);

    const hojeStr = getTodayLocal();
    const [anoHoje, mesHoje] = hojeStr.split('-').map(Number);
    const inicioDoMesStr = toLocalISOString(new Date(anoHoje, mesHoje - 1, 1));
    const fimDoMesStr = toLocalISOString(new Date(anoHoje, mesHoje, 0));

    const { data: alocacoes, isLoading: isAlocsLoading } = useQuery({
        queryKey: [...PROJECTED_VACANCIES_QUERY_KEY, 'allocations', sectorId, inicioDoMesStr],
        queryFn: async (): Promise<DailyAllocation[]> => {
            // Teto de 1000 linhas do PostgREST: o mês do setor grande passa disso.
            // Colunas conforme sql/DATABASE_SCHEMA.md (shift_name; não há shift_id).
            const linhas = await todasAsPaginas<any>((de, ate) => supabase
                .from('daily_allocations')
                .select('id, sector_id, date, shift_name, station_id, employee_id, status, position, details, created_at')
                .eq('sector_id', sectorId!)
                .gte('date', inicioDoMesStr)
                .lte('date', fimDoMesStr)
                .order('date', { ascending: true })
                .order('id', { ascending: true })
                .range(de, ate));
            return linhas.map(a => ({
                id: a.id,
                sectorId: a.sector_id,
                date: a.date ? String(a.date).split('T')[0].split(' ')[0] : '',
                shiftId: a.shift_name || '',
                stationId: a.station_id,
                employeeId: a.employee_id,
                status: a.status,
                position: a.position,
                details: a.details,
                createdAt: a.created_at,
            }));
        },
        enabled: !!sectorId,
        staleTime: 1000 * 60 * 15,
    });

    // Mesma anexação de proficiência do App: sem ela a experiência cai na
    // regra antiga (por anos) e a trava de "posto só com VO" muda de resposta.
    const anosVsPorPosto = useMemo(
        () => workstationsData
            ? new Map(workstationsData.shift.map(ws => [ws.name, ws.requiredExperienceYears ?? 0]))
            : undefined,
        [workstationsData]
    );

    const isLoading = isEmpLoading || isProfLoading || isWsLoading || isCyclesLoading || isSettingsLoading || isAlocsLoading;

    // `internas`: das vagas de turno somadas em `total`, quantas fecham por dentro
    // (treinamento/extras) — o mesmo desdobramento do "Total estimado" das Estatísticas.
    const resultado = useMemo((): { total: number; internas: number } | undefined => {
        if (isLoading || !employeesData || !workstationsData || !shiftCycles || !alocacoes) return undefined;
        if (shiftCycles.length === 0) return { total: 0, internas: 0 };

        const employees = attachProficiency(employeesData, proficiencyData, anosVsPorPosto);
        const hoje = new Date(hojeStr + 'T00:00:00');
        const fimDoMes = new Date(anoHoje, mesHoje, 0);
        const dias = differenceInDays(hoje, fimDoMes) + 1;
        if (dias <= 0) return { total: 0, internas: 0 };

        const needs = calculateReinforcementNeeds(
            employees,
            workstationsData.shift,
            alocacoes,
            shiftCycles,
            hoje,
            dias,
            0,
            settingsData?.justifications || [],
            undefined,
            workstationsData.configs,
            { identificarCoberturaInterna: false }
        );
        const turno = needs.reduce((soma, n) => soma + Math.max(0, n.vacancies), 0);
        const internas = needs.reduce((soma, n) => soma + n.vagasInternas, 0);

        const adm = calculateAdmOpenVacancies(
            employees,
            workstationsData.admin,
            alocacoes,
            shiftCycles,
            hoje,
            fimDoMes,
            workstationsData.configs,
            extraHolidays
        ).total;

        return { total: turno + adm, internas };
    }, [isLoading, employeesData, proficiencyData, anosVsPorPosto, workstationsData, shiftCycles, alocacoes, settingsData, extraHolidays, hojeStr, anoHoje, mesHoje]);

    return { data: resultado?.total, internas: resultado?.internas ?? 0, isLoading };
}
