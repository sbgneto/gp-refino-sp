import { useQuery } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { getTodayLocal, isNonWorkingDay } from '../utils/dateUtils';
import { LEGACY_ABSENCE_TYPE_NAMES } from '../utils/scheduleUtils';
import { getSectorSystemIds } from '../data';

export interface SectorStats {
    activeEmployees: number;
    reforcoTotal: number;   // registros REFORCO no mês corrente
    reforcoFuture: number;  // registros REFORCO com start_date >= hoje (qualquer mês)
    trainingHours: number;
}

/**
 * Busca estatísticas resumidas para múltiplos setores de uma vez.
 * Exibidas nos cards do SectorDashboard.
 *
 * - activeEmployees: empregados com status ACTIVE, is_support = false e sem aposentadoria vigente
 * - reforcoTotal: registros REFORCO no mês corrente
 * - reforcoFuture: registros REFORCO com start_date >= hoje (sem limite de mês)
 * - trainingHours: horas reais de treinamento no mês (details.trainingHours > duração ADM > duração do turno > 12h)
 *
 * Nota: "vagas projetadas" (calculadas por simulação de escala) são exibidas
 * na tela de Estatísticas e não são armazenadas no banco de dados.
 */
export function useSectorDashboardStats(sectorIds: string[]) {
    const today = getTodayLocal(); // "YYYY-MM-DD"
    const parts = today.split('-');
    const year = Number(parts[0]);
    const month = Number(parts[1]); // 1-indexed
    const monthStart = `${year}-${String(month).padStart(2, '0')}-01`;
    const lastDay = new Date(year, month, 0).getDate();
    const monthEnd = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

    const sortedIds = [...sectorIds].sort();

    return useQuery({
        queryKey: ['sectorDashboardStats', sortedIds.join(','), monthStart],
        queryFn: async (): Promise<Record<string, SectorStats>> => {
            if (sortedIds.length === 0) return {};

            const stats: Record<string, SectorStats> = {};
            sortedIds.forEach(id => {
                stats[id] = { activeEmployees: 0, reforcoTotal: 0, reforcoFuture: 0, trainingHours: 0 };
            });

            // IDs dos postos de treinamento e ADM-treinamento por setor
            const trainingStationIds: string[] = [];
            const admTrainingStationIds = new Set<string>();
            sortedIds.forEach(sectorId => {
                const sids = getSectorSystemIds(sectorId);
                trainingStationIds.push(sids.STATION_TRAINING, sids.STATION_ADM_TRAINING);
                admTrainingStationIds.add(sids.STATION_ADM_TRAINING);
            });

            const [empResult, reforcoMonthResult, reforcoFutureResult, allocResult, shiftCyclesResult, phttResult, trainingRecordsResult, absenceResult, retiredResult] = await Promise.all([
                // 1. Empregados ativos
                supabase
                    .from('employees')
                    .select('id, sector_id, is_support, short_name')
                    .in('sector_id', sortedIds)
                    .eq('status', 'ACTIVE')
                    .neq('name', 'SYSTEM'),

                // 2. Registros de reforço no mês corrente (para contexto mensal)
                supabase
                    .from('employee_records')
                    .select('sector_id')
                    .in('sector_id', sortedIds)
                    .eq('type', 'REFORCO')
                    .in('value', ['REFORCO', 'EXTRA'])
                    .gte('start_date', monthStart)
                    .lte('start_date', monthEnd),

                // 3. Registros de reforço futuros (hoje em diante, sem limite de mês)
                supabase
                    .from('employee_records')
                    .select('sector_id')
                    .in('sector_id', sortedIds)
                    .eq('type', 'REFORCO')
                    .in('value', ['REFORCO', 'EXTRA'])
                    .gte('start_date', today),

                // 4. Alocações no posto de treinamento no mês corrente (com horas individuais)
                supabase
                    .from('daily_allocations')
                    .select('sector_id, station_id, shift_name, details, employee_id, date')
                    .in('sector_id', sortedIds)
                    .in('station_id', trainingStationIds)
                    .gte('date', monthStart)
                    .lte('date', monthEnd),

                // 5. Ciclos de turno para obter duração real dos turnos
                supabase
                    .from('shift_cycles')
                    .select('sector_id, shifts_config')
                    .in('sector_id', sortedIds),

                // 6. Registros PHTT com admStationId = 'ADM_TRAINING' sobrepostos ao mês
                supabase
                    .from('employee_records')
                    .select('sector_id, employee_id, start_date, end_date, details')
                    .in('sector_id', sortedIds)
                    .eq('type', 'PHTT')
                    .lte('start_date', monthEnd)
                    .or(`end_date.is.null,end_date.gte.${monthStart}`),

                // 7. Registros de TREINAMENTO sobrepostos ao mês (para restringir PHTT ao intervalo certo)
                supabase
                    .from('employee_records')
                    .select('employee_id, start_date, end_date')
                    .in('sector_id', sortedIds)
                    .eq('type', 'TREINAMENTO')
                    .lte('start_date', monthEnd)
                    .or(`end_date.is.null,end_date.gte.${monthStart}`),

                // 8. Ausências sobrepostas ao mês (dias de ausência não contam horas de treinamento)
                supabase
                    .from('employee_records')
                    .select('employee_id, type, value, start_date, end_date, details')
                    .in('sector_id', sortedIds)
                    .in('type', ['AUSENCIA', ...LEGACY_ABSENCE_TYPE_NAMES])
                    .lte('start_date', monthEnd)
                    .or(`end_date.is.null,end_date.gte.${monthStart}`),

                // 9. Aposentadorias vigentes hoje (aposentado não conta como ativo)
                supabase
                    .from('employee_records')
                    .select('employee_id')
                    .in('sector_id', sortedIds)
                    .eq('type', 'AUSENCIA')
                    .eq('value', 'APOSENTADORIA')
                    .lte('start_date', today)
                    .or(`end_date.is.null,end_date.gte.${today}`),
            ]);

            if (empResult.error) throw empResult.error;
            if (reforcoMonthResult.error) throw reforcoMonthResult.error;
            if (reforcoFutureResult.error) throw reforcoFutureResult.error;
            // Erros de alocação/turno de treino são não-fatais

            // Mapa shiftId → duration a partir dos ciclos de turno
            const shiftDurationMap: Record<string, number> = {};
            (shiftCyclesResult.data || []).forEach((cycle: any) => {
                (cycle.shifts_config || []).forEach((s: any) => {
                    if (s.id && s.duration != null) shiftDurationMap[s.id] = s.duration;
                });
            });

            // Aposentado tem cadastro ACTIVE mas não compõe mais o efetivo — mesma
            // regra de `filterActiveEmployees`, que define "ativos" no resto do app.
            const retiredEmployeeIds = new Set<string>(
                (retiredResult.data || []).map((rec: any) => rec.employee_id)
            );

            (empResult.data || []).forEach((emp: any) => {
                if (emp.is_support) return;
                if (emp.short_name === 'SYS' || emp.short_name === 'SYSTEM') return;
                if (retiredEmployeeIds.has(emp.id)) return;
                if (stats[emp.sector_id]) stats[emp.sector_id].activeEmployees++;
            });

            (reforcoMonthResult.data || []).forEach((rec: any) => {
                if (stats[rec.sector_id]) stats[rec.sector_id].reforcoTotal++;
            });

            (reforcoFutureResult.data || []).forEach((rec: any) => {
                if (stats[rec.sector_id]) stats[rec.sector_id].reforcoFuture++;
            });

            (allocResult.data || []).forEach((alloc: any) => {
                if (!stats[alloc.sector_id]) return;
                const details = alloc.details ?? {};
                let hours: number;
                if (details.trainingHours !== undefined) {
                    // Horas individuais definidas na alocação (podem ser editadas pelo usuário)
                    hours = Number(details.trainingHours);
                } else if (admTrainingStationIds.has(alloc.station_id)) {
                    // Posto ADM de treinamento: padrão 8h
                    hours = 8;
                } else {
                    // Turno normal: usa duração real do turno, fallback 12h
                    hours = shiftDurationMap[alloc.shift_name] ?? 12;
                }
                stats[alloc.sector_id].trainingHours += hours;
            });

            // Horas virtuais de PHTT ADM_TRAINING (8h por dia útil, sem alocação manual)
            // Treinamento ADM não gera alocação — mesma lógica de calculateTrainingProgress
            const manualAllocKeys = new Set<string>();
            (allocResult.data || []).forEach((alloc: any) => {
                if (alloc.employee_id && alloc.date) {
                    manualAllocKeys.add(`${alloc.employee_id}_${alloc.date}`);
                }
            });

            // Mapa employee_id → lista de intervalos de registros TREINAMENTO
            // Usado para restringir horas PHTT virtuais ao período do registro de treinamento,
            // replicando a mesma lógica de calculateTrainingProgress em trainingUtils.ts
            const trainingRangesByEmployee: Record<string, Array<{ start: string; end: string }>> = {};
            (trainingRecordsResult.data || []).forEach((tr: any) => {
                if (!trainingRangesByEmployee[tr.employee_id]) trainingRangesByEmployee[tr.employee_id] = [];
                trainingRangesByEmployee[tr.employee_id].push({
                    start: tr.start_date,
                    end: tr.end_date || '9999-12-31',
                });
            });

            // Mapa employee_id → intervalos de ausência (mesma regra de hasAbsenceRecordOnDate)
            const absenceRangesByEmployee: Record<string, Array<{ start: string; end: string }>> = {};
            (absenceResult.data || []).forEach((rec: any) => {
                const absenceName = rec.type === 'AUSENCIA' ? rec.value : rec.type;
                // DÉBITO DE HORAS só é ausência se passar de meio turno (padrão de 12h)
                if (absenceName === 'DÉBITO DE HORAS') {
                    let duration = 0;
                    try {
                        const d = typeof rec.details === 'string' ? JSON.parse(rec.details) : (rec.details ?? {});
                        duration = Number(d?.duration || 0);
                    } catch { /* sem detalhes legíveis → trata como ausência integral */ }
                    if (duration > 0 && duration <= 6) return;
                }
                if (!absenceRangesByEmployee[rec.employee_id]) absenceRangesByEmployee[rec.employee_id] = [];
                absenceRangesByEmployee[rec.employee_id].push({
                    start: rec.start_date,
                    end: rec.end_date || '9999-12-31',
                });
            });

            (phttResult.data || []).forEach((rec: any) => {
                if (!stats[rec.sector_id]) return;
                let details: any = {};
                try {
                    details = typeof rec.details === 'string' ? JSON.parse(rec.details) : (rec.details ?? {});
                } catch { return; }
                if (details.admStationId !== 'ADM_TRAINING') return;

                const empTrainingRanges = trainingRangesByEmployee[rec.employee_id] || [];
                if (empTrainingRanges.length === 0) return; // sem registro de treinamento → não conta

                const rangeStart = rec.start_date > monthStart ? rec.start_date : monthStart;
                const rangeEnd = (rec.end_date ?? '9999-12-31') < monthEnd ? (rec.end_date ?? '9999-12-31') : monthEnd;

                const empAbsenceRanges = absenceRangesByEmployee[rec.employee_id] || [];

                const cur = new Date(rangeStart + 'T00:00:00');
                const endDt = new Date(rangeEnd + 'T00:00:00');
                while (cur <= endDt) {
                    if (!isNonWorkingDay(cur)) { // ignora fim de semana e feriados
                        const ds = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`;
                        // Só contabiliza se o dia cai dentro de algum registro TREINAMENTO ativo
                        const inTrainingRecord = empTrainingRanges.some(r => ds >= r.start && ds <= r.end);
                        const isAbsent = empAbsenceRanges.some(r => ds >= r.start && ds <= r.end);
                        if (inTrainingRecord && !isAbsent && !manualAllocKeys.has(`${rec.employee_id}_${ds}`)) {
                            stats[rec.sector_id].trainingHours += 8;
                        }
                    }
                    cur.setDate(cur.getDate() + 1);
                }
            });

            return stats;
        },
        enabled: sortedIds.length > 0,
        staleTime: 1000 * 60 * 5,
    });
}
