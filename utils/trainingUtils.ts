import { Employee, DailyAllocation, ShiftConfig, WorkStation, WorkStationWithConfig, GeneralSettings } from '../types';
import { SYSTEM_IDS, getSectorSystemIds, ADM_EXTRA_STATION_ID, ADM_EXTRA_STATION_LABEL } from '../data';
import { getTodayLocal, toLocalISOString, isAfter, isBefore, subMonths, isNonWorkingDay } from './dateUtils';
import { getAdmStationRecordOnDate, getReforcoAdmOnDate, getOriginalGroupOnDate, hasAbsenceRecordOnDate, getPhtVigente, getPhttVigente } from './scheduleUtils';
import { parseRecordDetails } from './jsonUtils';

export interface KnowledgeStat {
    station: WorkStation;
    lastDate: string | null;
    isCritical: boolean;
    hours: number;
    count: number;
}

/** Resumo pré-agregado de alocações (retornado pela RPC get_knowledge_allocation_summary) */
export interface AllocationSummary {
    employeeId: string;
    stationId: string;
    shiftName: string;
    count: number;
    lastDate: string | null;
}

export interface TrainingDay {
    date: string;
    hours: number;
    shiftName: string;
}

export interface TrainingInstance {
    id: string; // ID do Registro
    emp: Employee;
    stationName: string;
    startDate: string;
    endDate?: string;
    shiftsCount: number;
    hours: number; // Mantido para compatibilidade (será o completed)
    percentage: number; // Mantido para compatibilidade (será o completed)
    hoursCompleted: number;
    percentageCompleted: number;
    hoursScheduled: number;
    percentageScheduled: number;
    /** Percentual programado SEM cap de 100% — para destacar excesso */
    percentageScheduledRaw: number;
    initialHours: number;
    initialPercentage: number;
    totalHours: number;
    isActive: boolean;
    dailyDetails: TrainingDay[];
    /** Data prevista em que o acumulado atinge 100% da carga horária (YYYY-MM-DD) */
    projectedCompletionDate?: string;
}

/**
 * Calcula o progresso dos treinamentos de um funcionário.
 * @param employee O funcionário a ser analisado.
 * @param allocations Lista de todas as alocações.
 * @param shifts Configurações de turno.
 * @param workStations Lista de postos de trabalho.
 * @param referenceDate Data de referência para cálculo do "Concluído" (opcional, padrão: hoje).
 * @param admTrainingHours Horas de um dia de treinamento ADM — `admin_reinforcement_hours_default`
 *        das configurações do setor (opcional, padrão: 8). Vale para a alocação em ADM de
 *        treinamento sem ajuste pontual e para o dia útil derivado de PHTT.
 * @returns Uma lista de instâncias de treinamento com métricas calculadas.
 */
export const calculateTrainingProgress = (
    employee: Employee,
    allocations: DailyAllocation[],
    shifts: ShiftConfig[],
    workStations: WorkStationWithConfig[],
    referenceDate?: string,
    admTrainingHours: number = 8
): TrainingInstance[] => {
    const instances: TrainingInstance[] = [];
    const today = getTodayLocal();
    const refDate = referenceDate || today;

    // Iterar sobre TODOS os registros de treinamento deste funcionário
    const trainingRecords = employee.history.records.filter(r => r.type === 'TREINAMENTO');

    trainingRecords.forEach(record => {
        let stationName = record.value || 'Treinamento Geral';
        let trainingDurationHours = 0;

        // 1. Identificar Posto Alvo a partir do Registro (se vinculado a um posto)
        if (record.details) {
            const d = parseRecordDetails(record.details);

                // Procurar APENAS em workStations (Postos de Turno) conforme solicitado
                // Suportar station_id (novo) e stationId (legado)
                if (d) {
                    const sId = d.station_id || d.stationId;
                    const s = workStations.find(ws => ws.id === sId || ws.name === sId);
                    if (s) {
                        stationName = s.name;
                        // Priorizar totalHours do registro (personalizado), senão usar o padrão do posto
                        trainingDurationHours = d.totalHours ?? s.trainingDurationHours ?? 0;
                    } else if (d.totalHours) {
                        // Se não encontrar o posto mas tiver horas totais, usar
                        trainingDurationHours = d.totalHours;
                    }
                }
        }

        // 2. Calcular Progresso baseado nas Alocações estritamente dentro do intervalo deste registro
        const recordStart = record.startDate;
        const recordEnd = record.endDate || '9999-12-31'; // Em aberto significa até sempre para fins de cálculo

        // Determine IDs do Sistema para este setor
        const sectorSystemIds = getSectorSystemIds(employee.sectorId);

        // Alocações Totais (Agendadas) - Considera tanto Treinamento SHIFT quanto Treinamento ADM
        const relevantAllocations = allocations.filter(alloc =>
            alloc.employeeId === employee.id &&
            (alloc.stationId === sectorSystemIds.STATION_TRAINING || alloc.stationId === sectorSystemIds.STATION_ADM_TRAINING) &&
            alloc.date >= recordStart && // Manter o filtro de intervalo de datas
            alloc.date <= recordEnd
        );

        let hoursScheduled = 0;
        let hoursCompleted = 0;
        let initialHours = 0;
        const dailyDetails: TrainingDay[] = [];

        // Adicionar horas iniciais (se existirem)
        if (record.details) {
                const d = parseRecordDetails(record.details);

                if (d) {
                    const initial = Number(d.initialHours || 0);
                    if (!isNaN(initial) && initial > 0) {
                        initialHours = initial;
                        hoursScheduled += initial;
                        hoursCompleted += initial;
                        dailyDetails.push({
                            date: record.startDate,
                            hours: initial,
                            shiftName: 'Horas Iniciais'
                        });
                    }
                }
        }

        relevantAllocations.forEach(alloc => {
            const shift = shifts.find(s => s.id === alloc.shiftId);
            // USAR HORAS DO DETALHE SE DISPONÍVEL, CASO CONTRÁRIO USAR DURAÇÃO DO TURNO
            // Para Treinamento ADM, o padrão deve ser menor (8h) se não houver detalhe
            const isAdmTraining = alloc.stationId === sectorSystemIds.STATION_ADM_TRAINING;
            const duration = alloc.details?.trainingHours !== undefined
                ? Number(alloc.details.trainingHours)
                : (isAdmTraining ? admTrainingHours : (shift ? shift.duration : 12));

            hoursScheduled += duration;
            if (alloc.date <= refDate) {
                hoursCompleted += duration;
            }

            dailyDetails.push({
                date: alloc.date,
                hours: duration,
                shiftName: shift?.name || 'Turno Indefinido'
            });
        });

        // Contar horas de dias úteis de PHTT com admStationId === 'ADM_TRAINING' (8h/dia)
        // Dia útil = nem fim de semana nem feriado. Evita recontagem de dias que já possuem
        // alocação manual e ignora dias de ausência (férias, licença, falta...),
        // em que o empregado não está treinando
        const phttAdmTrainingRecords = (employee.history?.records || []).filter(r =>
            r.type === 'PHTT' &&
            r.startDate <= recordEnd &&
            (!r.endDate || r.endDate >= recordStart)
        );
        for (const phtt of phttAdmTrainingRecords) {
            if (!phtt.details) continue;
            const d = parseRecordDetails(phtt.details);
            if (!d || d.admStationId !== 'ADM_TRAINING') continue;

            const rangeStart = phtt.startDate > recordStart ? phtt.startDate : recordStart;
            const rangeEndDate = (phtt.endDate || '9999-12-31') < recordEnd ? (phtt.endDate || '9999-12-31') : recordEnd;

            const cur = new Date(rangeStart + 'T00:00:00');
            const endDt = new Date(rangeEndDate + 'T00:00:00');
            while (cur <= endDt) {
                if (!isNonWorkingDay(cur)) { // ignora fim de semana e feriados
                    const ds = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`;
                    // Não recontabilizar dias com alocação manual nem contar dias de ausência.
                    // E só conta o dia em que ESTE PHTT é o que vale (getPhttVigente): um PHTT
                    // curto para um grupo, dentro do de treinamento, tira a pessoa do ADM
                    // naqueles dias — e um PHTT gravado duas vezes contava o dia duas vezes.
                    if (getPhttVigente(employee.history?.records, ds)?.id === phtt.id &&
                        !relevantAllocations.some(a => a.date === ds) && !hasAbsenceRecordOnDate(employee, cur)) {
                        hoursScheduled += admTrainingHours;
                        if (ds <= refDate) hoursCompleted += admTrainingHours;
                        dailyDetails.push({ date: ds, hours: admTrainingHours, shiftName: 'PHTT Treinamento ADM' });
                    }
                }
                cur.setDate(cur.getDate() + 1);
            }
        }

        const percentageScheduled = trainingDurationHours > 0 ? Math.min(100, (hoursScheduled / trainingDurationHours) * 100) : 0;
        const percentageCompleted = trainingDurationHours > 0 ? Math.min(100, (hoursCompleted / trainingDurationHours) * 100) : 0;
        const initialPercentage = trainingDurationHours > 0 ? Math.min(100, (initialHours / trainingDurationHours) * 100) : 0;
        const percentageScheduledRaw = trainingDurationHours > 0 ? (hoursScheduled / trainingDurationHours) * 100 : 0;

        // Calcular data prevista para atingir 100%
        let projectedCompletionDate: string | undefined;
        if (trainingDurationHours > 0) {
            let running = 0;
            const sortedAsc = [...dailyDetails].sort((a, b) => a.date.localeCompare(b.date));
            for (const day of sortedAsc) {
                running += day.hours;
                if (running >= trainingDurationHours) {
                    projectedCompletionDate = day.date;
                    break;
                }
            }
        }

        // Verificar status: Ativo se não houver data fim ou se a data fim for futura/hoje
        const isActive = !record.endDate || record.endDate >= today;

        instances.push({
            id: record.id,
            emp: employee,
            stationName,
            startDate: record.startDate,
            endDate: record.endDate,
            shiftsCount: relevantAllocations.length,
            hours: hoursCompleted, // Compatibilidade
            percentage: percentageCompleted, // Compatibilidade
            hoursCompleted,
            percentageCompleted,
            hoursScheduled,
            percentageScheduled,
            percentageScheduledRaw,
            initialHours,
            initialPercentage,
            totalHours: trainingDurationHours,
            isActive,
            projectedCompletionDate,
            dailyDetails: dailyDetails.sort((a, b) => b.date.localeCompare(a.date))
        });
    });

    // Ordenar: Ativos primeiro, depois por data de início decrescente
    return instances.sort((a, b) => {
        if (a.isActive && !b.isActive) return -1;
        if (!a.isActive && b.isActive) return 1;
        return b.startDate.localeCompare(a.startDate);
    });
};

/**
 * Posto virtual do ADM sem posto fixo.
 *
 * Quando o empregado é deslocado para o ADM em EXTRA, o dia trabalhado não tem
 * posto em `work_stations` — e, sem uma linha para receber as horas, esses dias
 * sumiam do relatório de postos. Aqui eles ganham um posto próprio, com o mesmo
 * rótulo que o relatório mensal usa.
 */
const buildAdmExtraStation = (sectorId: string): WorkStation => ({
    id: ADM_EXTRA_STATION_ID,
    sectorId,
    name: ADM_EXTRA_STATION_LABEL,
    type: 'ADMIN',
    position: 9999
});

/**
 * Resolve o posto de um dia administrativo a partir do PHT/PHTT vigente.
 * Devolve `undefined` quando não há como saber onde o empregado atuou.
 */
const resolveAdmStation = (
    activeRecordDetails: any,
    activeRecordValue: string,
    isAdministrative: boolean,
    allStations: WorkStation[],
    knowledgeIds: Set<string>,
    admExtraStation: WorkStation
): WorkStation | undefined => {
    const stationId = activeRecordDetails?.admStationId || activeRecordDetails?.stationId ||
        (!['ADM', 'G1', 'G2', 'G3', 'G4', 'G5'].includes(activeRecordValue) ? activeRecordValue : null);

    const ws = allStations.find(s => s.id === stationId || s.name === stationId);
    if (ws) return ws;

    // EXTRA é explícito: o gestor informou que não há posto fixo. Não deve cair no
    // palpite abaixo, que creditaria as horas a um posto ADM qualquer que o
    // empregado conheça.
    if (stationId === ADM_EXTRA_STATION_ID) return admExtraStation;

    if (isAdministrative) {
        return allStations.find(s =>
            s.type === 'ADMIN' && (knowledgeIds.has(s.id) || knowledgeIds.has(s.name))
        );
    }

    return undefined;
};

/**
 * Calcula estatísticas de conhecimento e operação para um funcionário.
 *
 * `referenceDate` define até que dia as alocações são contabilizadas (padrão: hoje).
 * Informar uma data futura inclui as alocações já programadas — ou seja, o resultado
 * passa a ser uma projeção, não apenas o realizado.
 */
export const calculateEmployeeKnowledgeStats = (
    employee: Employee,
    allAllocations: DailyAllocation[],
    allStations: WorkStation[],
    shifts: ShiftConfig[],
    generalSettings?: GeneralSettings,
    daysInWindow: Date[] = [],
    referenceDate?: string,
    /** Feriados do setor (`sectors.extra_holidays`): dia sem expediente no ADM, como na grade. */
    extraHolidays?: { day: number; month: number; name: string }[]
): KnowledgeStat[] => {
    const today = referenceDate || getTodayLocal();
    const records = employee.history?.records || [];
    const knowledgeIds = new Set(
        records
            .filter(r => r.type === 'CONHECIMENTO')
            .map(r => r.value)
    );

    const sixMonthsAgo = toLocalISOString(subMonths(new Date(), 6));
    const admExtraStation = buildAdmExtraStation(employee.sectorId);

    // Map to keep track of hours and last operation per station
    const stationMetrics = new Map<string, { hours: number, lastDate: string | null, count: number }>();

    // 1. Filtrar alocações confirmadas até a data de referência
    const pastAllocations = allAllocations.filter(a => 
        a.employeeId === employee.id &&
        (a.status === 'NORMAL' || a.status === 'EXTRA' || a.status === 'PERMUTA') &&
        (isBefore(a.date, today) || a.date === today)
    );

    const stationById = new Map(allStations.map(s => [s.id, s]));
    const admHours = generalSettings?.admin_reinforcement_hours_default || 8;

    // 2. Processar Alocações Manuais
    pastAllocations.forEach(a => {
        const metrics = stationMetrics.get(a.stationId) || { hours: 0, lastDate: null, count: 0 };
        const shift = shifts.find(s => s.id === a.shiftId || s.name === a.shiftId);
        // Reforço no ADM grava a alocação no turno DIA (12h), mas a jornada é a
        // do ADM: vale a duração gravada no reforço (8h), não a do turno.
        const duracaoAdm = stationById.get(a.stationId)?.type === 'ADMIN'
            ? Number(parseRecordDetails(a.details)?.duration)
            : NaN;
        metrics.hours += duracaoAdm > 0 ? duracaoAdm : (shift?.duration || 0);
        metrics.count += 1;
        if (!metrics.lastDate || isAfter(a.date, metrics.lastDate)) {
            metrics.lastDate = a.date;
        }
        stationMetrics.set(a.stationId, metrics);
    });

    // 3. Processar dias Administrativos via REFORCO no ADM e PHT/PHTT (se fornecidos)
    if (daysInWindow.length > 0) {
        const alocacaoNoPosto = new Set(pastAllocations.map(a => `${a.date}|${a.stationId}`));
        daysInWindow.forEach(date => {
            const dateStr = toLocalISOString(date);

            // Ausente não trabalhou no ADM — a grade o tira da linha pela mesma
            // regra (isEmployeeAvailableForGroup → hasAbsenceRecordOnDate com o
            // grupo ADM, que deixa passar ausência "somente turno" de outro grupo).
            // Não usa isEmployeeAbsentOnDate: ela devolve ausente para todo dia de
            // quem está INACTIVE hoje, e apagaria o histórico de quem saiu.
            if (hasAbsenceRecordOnDate(employee, date, undefined, shifts, undefined, 'ADM')) return;

            // Reforço no ADM vale por cima do PHT/PHTT, como na grade. O lançado pelo
            // formulário de registro não cria alocação — a grade o desenha a partir
            // do registro —, então só ele contaria as horas daquele dia.
            const reforcoAdm = getReforcoAdmOnDate(records, dateStr);
            if (reforcoAdm) {
                const id = reforcoAdm.admStationId;
                const ws = !id ? undefined : id === ADM_EXTRA_STATION_ID
                    ? admExtraStation
                    : allStations.find(s => s.id === id || s.name === id);
                if (ws && ws.type === 'ADMIN' && !alocacaoNoPosto.has(`${dateStr}|${ws.id}`)) {
                    const metrics = stationMetrics.get(ws.id) || { hours: 0, lastDate: null, count: 0 };
                    metrics.hours += reforcoAdm.duration ?? admHours;
                    metrics.count += 1;
                    if (!metrics.lastDate || isAfter(dateStr, metrics.lastDate)) {
                        metrics.lastDate = dateStr;
                    }
                    stationMetrics.set(ws.id, metrics);
                }
                return;
            }

            // Pular se já houver alocação manual para este dia
            if (pastAllocations.some(a => a.date === dateStr)) return;

            // Prioridade PHTT depois PHT, pela mesma precedência da escala
            const activeRecord = getPhttVigente(records, dateStr) ?? getPhtVigente(records, dateStr);
            if (!activeRecord) return;

            const group = getOriginalGroupOnDate(employee, date);
            const isAdministrative = group === 'ADM' || activeRecord.value === 'ADM';
            // No ADM, o rodízio de posto (TROCA_ADM) vale por cima do PHT/PHTT
            const fonte = (isAdministrative && getAdmStationRecordOnDate(records, dateStr)) || activeRecord;

            try {
                const details = parseRecordDetails(fonte.details);
                const ws = resolveAdmStation(
                    details,
                    fonte.value,
                    isAdministrative,
                    allStations,
                    knowledgeIds,
                    admExtraStation
                );

                if (ws && ws.type === 'ADMIN' && !isNonWorkingDay(date, extraHolidays)) {
                    const metrics = stationMetrics.get(ws.id) || { hours: 0, lastDate: null, count: 0 };
                    metrics.hours += (generalSettings?.admin_reinforcement_hours_default || 8);
                    metrics.count += 1; 
                    if (!metrics.lastDate || isAfter(dateStr, metrics.lastDate)) {
                        metrics.lastDate = dateStr;
                    }
                    stationMetrics.set(ws.id, metrics);
                }
            } catch (e) {
                if (!['ADM', 'G1', 'G2', 'G3', 'G4', 'G5'].includes(activeRecord.value)) {
                    const ws = allStations.find(s => s.name === activeRecord.value || s.id === activeRecord.value);
                    if (ws && ws.type === 'ADMIN' && !isNonWorkingDay(date, extraHolidays)) {
                        const metrics = stationMetrics.get(ws.id) || { hours: 0, lastDate: null, count: 0 };
                        metrics.hours += (generalSettings?.admin_reinforcement_hours_default || 8);
                        metrics.count += 1;
                        if (!metrics.lastDate || isAfter(dateStr, metrics.lastDate)) {
                            metrics.lastDate = dateStr;
                        }
                        stationMetrics.set(ws.id, metrics);
                    }
                }
            }
        });
    }

    const phttAssignments = records.filter(r => r.type === 'PHTT');

    // 4. Merge final com todos os postos conhecidos
    // O ADM sem posto fixo só entra na lista quando houve dia trabalhado nele.
    const mergeStations = stationMetrics.has(admExtraStation.id)
        ? [...allStations, admExtraStation]
        : allStations;

    return mergeStations
        .filter(ws => {
            const hasKnowledge = knowledgeIds.has(ws.id) || knowledgeIds.has(ws.name);
            const metrics = stationMetrics.get(ws.id);
            return hasKnowledge || (metrics && metrics.hours > 0);
        })
        .map(ws => {
            const metrics = stationMetrics.get(ws.id) || { hours: 0, lastDate: null, count: 0 };

            let lastDate = metrics.lastDate;
            if (!lastDate) {
                const wsPast = pastAllocations.find(a => a.stationId === ws.id);
                if (wsPast) lastDate = wsPast.date;
            }

            const wsPhtt = phttAssignments.filter(r => {
                const details = parseRecordDetails(r.details);
                return details?.admStationId === ws.id || details?.stationId === ws.id || r.value === ws.id || r.value === ws.name;
            });

            wsPhtt.forEach(r => {
                const effectiveLastDate = (!r.endDate || !isBefore(r.endDate, today)) ? today : r.endDate;
                const finalizedDate = (isBefore(effectiveLastDate, today) || effectiveLastDate === today) ? effectiveLastDate : today;
                if (!lastDate || isAfter(finalizedDate, lastDate)) {
                    lastDate = finalizedDate;
                }
            });

            const isCritical = ws.type === 'ADMIN' ? false : (!lastDate || isBefore(lastDate, sixMonthsAgo));
            
            return {
                station: ws,
                lastDate,
                isCritical,
                hours: metrics.hours,
                count: Math.round(metrics.count)
            };
        })
        .sort((a, b) => (b.hours - a.hours));
};

/**
 * Variante de calculateEmployeeKnowledgeStats que usa dados pré-agregados (da RPC)
 * em vez de iterar alocações brutas. Elimina o problema de truncamento por limite de linhas.
 */
export const calculateEmployeeKnowledgeStatsFromSummary = (
    employee: Employee,
    summaries: AllocationSummary[],
    allStations: WorkStation[],
    shifts: ShiftConfig[],
    generalSettings?: GeneralSettings,
    daysInWindow: Date[] = []
): KnowledgeStat[] => {
    const today = getTodayLocal();
    const records = employee.history?.records || [];
    const knowledgeIds = new Set(
        records
            .filter(r => r.type === 'CONHECIMENTO')
            .map(r => r.value)
    );

    const sixMonthsAgo = toLocalISOString(subMonths(new Date(), 6));
    const admExtraStation = buildAdmExtraStation(employee.sectorId);

    const stationMetrics = new Map<string, { hours: number, lastDate: string | null, count: number }>();

    // 1. Alimentar métricas a partir do resumo pré-agregado
    const empSummaries = summaries.filter(s => s.employeeId === employee.id);
    empSummaries.forEach(s => {
        const shift = shifts.find(sh => sh.id === s.shiftName || sh.name === s.shiftName);
        const hours = s.count * (shift?.duration || 0);
        const existing = stationMetrics.get(s.stationId) || { hours: 0, lastDate: null, count: 0 };
        existing.hours += hours;
        existing.count += s.count;
        if (s.lastDate && (!existing.lastDate || isAfter(s.lastDate, existing.lastDate))) {
            existing.lastDate = s.lastDate;
        }
        stationMetrics.set(s.stationId, existing);
    });

    // 2. Set de datas com alocação real por estação (para evitar dupla contagem pontual com PHT/PHTT)
    // Obs: a RPC retorna dados agregados sem datas individuais. Usamos empSummaries.lastDate
    // apenas para referência — a guarda de dupla contagem é feita por data no passo 3.

    // 3. Processar dias Administrativos via PHT/PHTT (lógica alinhada ao fallback original)
    if (daysInWindow.length > 0) {
        daysInWindow.forEach(date => {
            const dateStr = toLocalISOString(date);

            // Prioridade PHTT depois PHT, pela mesma precedência da escala
            const activeRecord = getPhttVigente(records, dateStr) ?? getPhtVigente(records, dateStr);
            if (!activeRecord) return;

            const group = getOriginalGroupOnDate(employee, date);
            const isAdministrative = group === 'ADM' || activeRecord.value === 'ADM';
            // No ADM, o rodízio de posto (TROCA_ADM) vale por cima do PHT/PHTT
            const fonte = (isAdministrative && getAdmStationRecordOnDate(records, dateStr)) || activeRecord;

            try {
                const details = parseRecordDetails(fonte.details);
                const ws = resolveAdmStation(
                    details,
                    fonte.value,
                    isAdministrative,
                    allStations,
                    knowledgeIds,
                    admExtraStation
                );

                if (ws && ws.type === 'ADMIN' && !isNonWorkingDay(date)) {
                    const metrics = stationMetrics.get(ws.id) || { hours: 0, lastDate: null, count: 0 };
                    metrics.hours += (generalSettings?.admin_reinforcement_hours_default || 8);
                    metrics.count += 1;
                    if (!metrics.lastDate || isAfter(dateStr, metrics.lastDate)) {
                        metrics.lastDate = dateStr;
                    }
                    stationMetrics.set(ws.id, metrics);
                }
            } catch (e) {
                if (!['ADM', 'G1', 'G2', 'G3', 'G4', 'G5'].includes(activeRecord.value)) {
                    const ws = allStations.find(s => s.name === activeRecord.value || s.id === activeRecord.value);
                    if (ws && ws.type === 'ADMIN' && !isNonWorkingDay(date)) {
                        const metrics = stationMetrics.get(ws.id) || { hours: 0, lastDate: null, count: 0 };
                        metrics.hours += (generalSettings?.admin_reinforcement_hours_default || 8);
                        metrics.count += 1;
                        if (!metrics.lastDate || isAfter(dateStr, metrics.lastDate)) {
                            metrics.lastDate = dateStr;
                        }
                        stationMetrics.set(ws.id, metrics);
                    }
                }
            }
        });
    }

    const phttAssignments = records.filter(r => r.type === 'PHTT');

    // 4. Merge final com todos os postos conhecidos
    // O ADM sem posto fixo só entra na lista quando houve dia trabalhado nele.
    const mergeStations = stationMetrics.has(admExtraStation.id)
        ? [...allStations, admExtraStation]
        : allStations;

    return mergeStations
        .filter(ws => {
            const hasKnowledge = knowledgeIds.has(ws.id) || knowledgeIds.has(ws.name);
            const metrics = stationMetrics.get(ws.id);
            return hasKnowledge || (metrics && metrics.hours > 0);
        })
        .map(ws => {
            const metrics = stationMetrics.get(ws.id) || { hours: 0, lastDate: null, count: 0 };

            let lastDate = metrics.lastDate;

            const wsPhtt = phttAssignments.filter(r => {
                const details = parseRecordDetails(r.details);
                return details?.admStationId === ws.id || details?.stationId === ws.id || r.value === ws.id || r.value === ws.name;
            });

            wsPhtt.forEach(r => {
                const effectiveLastDate = (!r.endDate || !isBefore(r.endDate, today)) ? today : r.endDate;
                const finalizedDate = (isBefore(effectiveLastDate, today) || effectiveLastDate === today) ? effectiveLastDate : today;
                if (!lastDate || isAfter(finalizedDate, lastDate)) {
                    lastDate = finalizedDate;
                }
            });

            const isCritical = ws.type === 'ADMIN' ? false : (!lastDate || isBefore(lastDate, sixMonthsAgo));

            return {
                station: ws,
                lastDate,
                isCritical,
                hours: metrics.hours,
                count: Math.round(metrics.count)
            };
        })
        .sort((a, b) => (b.hours - a.hours));
};

/**
 * Junta o histórico de treinamento (`useTrainingAllocations`) com a janela da
 * escala (`useAllocations`). Dentro das datas da janela vale a janela — é ela
 * que recebe na hora o que se aloca ou remove na tela; fora dela, o histórico.
 * Sem isso, ou o progresso esquecia o começo do treinamento (só a janela), ou
 * ficava atrasado até o próximo refetch (só o histórico).
 */
export const mesclarAlocacoesDeTreinamento = (
    historico: DailyAllocation[] | undefined,
    janela: DailyAllocation[],
): DailyAllocation[] => {
    if (!historico || historico.length === 0) return janela;
    if (janela.length === 0) return historico;
    let min = janela[0].date;
    let max = janela[0].date;
    for (const a of janela) {
        if (a.date < min) min = a.date;
        if (a.date > max) max = a.date;
    }
    return [...historico.filter(a => a.date < min || a.date > max), ...janela];
};

const diaSeguinteIso = (iso: string): string => {
    const d = new Date(iso + 'T12:00:00');
    d.setDate(d.getDate() + 1);
    return toLocalISOString(d);
};

export interface PlanoEfetivacao {
    /** Fim do TREINAMENTO depois da efetivação. */
    fimTreinamento: string;
    /** Início do CONHECIMENTO criado. */
    inicioConhecimento: string;
}

/**
 * Datas da efetivação. Treinamento que já chegou ao fim mantém o fim gravado e
 * o CONHECIMENTO começa no dia seguinte; o que ainda está correndo termina hoje
 * e o CONHECIMENTO começa amanhã (como sempre foi).
 */
export const planoEfetivacao = (record: { endDate?: string | null }, hoje: string): PlanoEfetivacao => {
    const fimTreinamento = record.endDate && record.endDate <= hoje ? record.endDate : hoje;
    return { fimTreinamento, inicioConhecimento: diaSeguinteIso(fimTreinamento) };
};

/**
 * O botão "Efetivar Conhecimento (VO)" aparece?
 *
 * - quando o progresso chega a 100%, com o treinamento em curso; ou
 * - quando o treinamento chegou à data de fim — antes só valia o 100% com o
 *   treinamento em aberto, e o treinamento lançado já com data de fim não
 *   tinha como virar CONHECIMENTO: o Mapa de Proficiência recusa VO sem
 *   CONHECIMENTO, e o "Efetivar" não aparecia (foi o caso da LOPES).
 *
 * Não aparece se o CONHECIMENTO do posto já vale a partir de onde a efetivação
 * o criaria — efetivar de novo duplicaria o registro.
 */
export const podeEfetivarTreinamento = (
    emp: Employee,
    record: { endDate?: string | null },
    progress: Pick<TrainingInstance, 'percentageCompleted' | 'stationName'>,
    hoje: string,
): boolean => {
    const chegouAoFim = !!record.endDate && record.endDate <= hoje;
    if (!chegouAoFim && progress.percentageCompleted < 100) return false;
    const { inicioConhecimento } = planoEfetivacao(record, hoje);
    const jaTemConhecimento = (emp.history?.records || []).some(r =>
        r.type === 'CONHECIMENTO' &&
        r.value === progress.stationName &&
        (!r.endDate || r.endDate >= inicioConhecimento));
    return !jaTemConhecimento;
};
