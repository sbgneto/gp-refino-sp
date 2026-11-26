import { Employee, DailyAllocation, ShiftCycle, WorkStationWithConfig, WorkStationConfig, ShiftConfig } from '../types';
import { toLocalISOString } from './dateUtils';
import {
    getShiftIdForGroupOnDate,
    isEmployeeAvailableForGroup,
    isEmployeeAbsentOnDate,
    getEffectiveGroupOnDate,
    getOriginalGroupOnDate,
    hasPriorityTraining
} from './scheduleUtils';
import { getShiftCycleAt } from './shiftConfigUtils';
import { getSectorSystemIds } from '../data';

const GROUP_CODES = ['G1', 'G2', 'G3', 'G4', 'G5'];
const WEEKDAY_INITIALS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const SHIFT_ONLY_ABSENCE_NAMES = new Set(['DÉBITO DE HORAS', 'FOLGA POR PERMUTA']);

export interface MonthlyGroupDayMetrics {
    date: string;
    dayNumber: number;
    weekdayInitial: string;
    isDayOff: boolean;
    shiftId: string | null;
    shiftStartTime: string;
    absents: number;
    available: number;
    availableReinforcement: number;
    training: number;
    absentNames: Array<{ name: string; reason: string }>;
    availableNames: Array<{ name: string; station: string | null; atRisk: boolean; reinforcement: boolean }>;
    availableReinforcementNames: string[];
    trainingNames: string[];
    totalBalance: number;
    minRequired: number;
    coveragePercent: number;
    criticalAbsences: number;
    partialAbsences: number;
    riskBlockedSlots: number;
    riskTotalSlots: number;
    riskPercent: number;
    riskDetails: RiskDetail[];
}

export interface MonthlyGroupOverview {
    groupCode: string;
    days: MonthlyGroupDayMetrics[];
    monthlyWorstBalance: { value: number; date: string };
    monthlyHighestRisk: { value: number; date: string; fraction: string };
}

export interface MonthlyOverviewResult {
    year: number;
    month: number;
    monthDays: Array<{ date: string; dayNumber: number; weekdayInitial: string; isWeekend: boolean }>;
    groups: MonthlyGroupOverview[];
    summary: {
        worstBalance: { value: number; date: string; groupCode: string };
        highestRisk: { value: number; date: string; groupCode: string; fraction: string };
        totalNegativeDays: number;
    };
}

interface ComputeParams {
    monthDate: Date;
    employees: Employee[];
    allocations: DailyAllocation[];
    workStations: WorkStationWithConfig[];
    shiftCycles: ShiftCycle[];
    workStationConfigs?: WorkStationConfig[];
    sectorId: string;
}

const getMonthDays = (monthDate: Date) => {
    const year = monthDate.getFullYear();
    const month = monthDate.getMonth();
    const totalDays = new Date(year, month + 1, 0).getDate();

    return Array.from({ length: totalDays }, (_, idx) => {
        const date = new Date(year, month, idx + 1);
        const dateStr = toLocalISOString(date);
        return {
            date,
            dateStr,
            dayNumber: idx + 1,
            weekdayInitial: WEEKDAY_INITIALS[date.getDay()],
            isWeekend: date.getDay() === 0 || date.getDay() === 6
        };
    });
};

const getStationMinOperatorsOnDate = (
    station: WorkStationWithConfig,
    dateStr: string,
    workStationConfigs: WorkStationConfig[]
): number => {
    const cfg = workStationConfigs
        .filter(c =>
            c.workStationId === station.id &&
            c.effectiveFrom <= dateStr &&
            (!c.effectiveUntil || c.effectiveUntil > dateStr)
        )
        .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];

    return cfg?.minOperators ?? station.minOperators ?? 0;
};

const isStationActiveOnDate = (
    station: WorkStationWithConfig,
    dateStr: string,
    workStationConfigs: WorkStationConfig[]
): boolean => {
    if (station.startDate && dateStr < station.startDate) return false;
    if (station.endDate && dateStr > station.endDate) return false;

    if (workStationConfigs.length > 0) {
        return workStationConfigs.some(cfg =>
            cfg.workStationId === station.id &&
            cfg.effectiveFrom <= dateStr &&
            (!cfg.effectiveUntil || cfg.effectiveUntil > dateStr)
        );
    }

    return true;
};

const hasActiveTraining = (emp: Employee, dateStr: string): boolean => {
    const records = emp.history?.records || [];
    return records.some(r =>
        r.type === 'TREINAMENTO' &&
        r.startDate <= dateStr &&
        (!r.endDate || r.endDate >= dateStr)
    );
};

const isReinforcementForGroupOnDate = (
    emp: Employee,
    dateStr: string,
    targetGroup: string,
    shiftId: string | null
): boolean => {
    const records = emp.history?.records || [];

    return records.some(r => {
        if (r.type !== 'REFORCO' || r.startDate !== dateStr) return false;
        if (!r.details) return false;

        try {
            const details = typeof r.details === 'string' ? JSON.parse(r.details) : r.details;
            if (!details?.group || details.group !== targetGroup) return false;
            if (shiftId && details.shiftId && details.shiftId !== shiftId) return false;
            return true;
        } catch {
            return false;
        }
    });
};

/** REFORCO/PERMUTA da pessoa neste turno (registro sem `shiftId` vale para o dia). */
const temReforcoNoTurno = (emp: Employee, dateStr: string, shiftId: string | null): boolean =>
    (emp.history?.records || []).some(r => {
        if (r.type !== 'REFORCO' || r.startDate !== dateStr) return false;
        if (shiftId && r.details) {
            try {
                const details = typeof r.details === 'string' ? JSON.parse(r.details) : r.details;
                if (details?.shiftId && details.shiftId !== shiftId) return false;
            } catch {
                // Detalhe inválido: vale para o dia, como em reinforcementUtils.
            }
        }
        return true;
    });

/**
 * Quem está disponível para o grupo mas não ocupa posto do turno: está no
 * TREINAMENTO ou no EXTRAS — a mesma exclusão de `calculateReinforcementNeeds`.
 * Sem alocação no turno (dia ainda não montado), o treinamento PRIORITÁRIO
 * também fica de fora, porque a alocação automática não o põe em posto
 * regular (`autoAllocateShift`). Em qualquer caso, quem veio de reforço ou
 * permuta para o turno conta.
 *
 * Sem isso o TOTAL/SOBRA dava "+1" num turno com vaga ABERTO: o empregado em
 * treinamento entrava em "Disponíveis".
 */
const foraDosPostosDoTurno = (
    emp: Employee,
    dateStr: string,
    shiftId: string | null,
    postoNoTurno: string | undefined,
    systemIds: ReturnType<typeof getSectorSystemIds>
): boolean => {
    if (postoNoTurno === systemIds.STATION_EXTRAS) return true;
    if (postoNoTurno === systemIds.STATION_TRAINING) return !temReforcoNoTurno(emp, dateStr, shiftId);
    if (postoNoTurno) return false;
    return hasPriorityTraining(emp, dateStr) && !temReforcoNoTurno(emp, dateStr, shiftId);
};

const getAbsenceTypeNameOnDate = (emp: Employee, dateStr: string): string | null => {
    const records = emp.history?.records || [];
    const rec = records.find(r => {
        const isAbsence = r.type === 'AUSENCIA' || SHIFT_ONLY_ABSENCE_NAMES.has(r.type);
        if (!isAbsence) return false;
        return r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr);
    });

    if (!rec) return null;
    return rec.type === 'AUSENCIA' ? rec.value : rec.type;
};

const employeeBelongsToGroupOnDate = (
    emp: Employee,
    date: Date,
    groupCode: string,
    shiftId: string | null
): boolean => {
    const originalGroup = getOriginalGroupOnDate(emp, date);
    const effectiveGroup = getEffectiveGroupOnDate(emp, date, shiftId || undefined);
    return originalGroup === groupCode || effectiveGroup === groupCode;
};

const employeeQualifiedForStation = (emp: Employee, station: WorkStationWithConfig, dateStr: string): boolean => {
    if ((station.trainingDurationHours ?? 0) <= 0) return true;

    const records = emp.history?.records || [];
    return records.some(r =>
        r.type === 'CONHECIMENTO' &&
        r.value === station.name &&
        r.startDate <= dateStr &&
        (!r.endDate || r.endDate >= dateStr)
    );
};

const getMaxMatchingSize = (
    employees: Employee[],
    slots: WorkStationWithConfig[],
    dateStr: string
): number => {
    if (slots.length === 0 || employees.length === 0) return 0;

    const employeeToSlots = employees.map(emp => {
        const idxs: number[] = [];
        slots.forEach((station, slotIdx) => {
            if (employeeQualifiedForStation(emp, station, dateStr)) {
                idxs.push(slotIdx);
            }
        });
        return idxs;
    });

    const slotMatch = new Array<number>(slots.length).fill(-1);

    const tryAssign = (empIdx: number, visited: boolean[]): boolean => {
        for (const slotIdx of employeeToSlots[empIdx]) {
            if (visited[slotIdx]) continue;
            visited[slotIdx] = true;

            if (slotMatch[slotIdx] === -1 || tryAssign(slotMatch[slotIdx], visited)) {
                slotMatch[slotIdx] = empIdx;
                return true;
            }
        }
        return false;
    };

    let matches = 0;
    for (let empIdx = 0; empIdx < employees.length; empIdx++) {
        const visited = new Array<boolean>(slots.length).fill(false);
        if (tryAssign(empIdx, visited)) matches++;
    }

    return matches;
};

export interface RiskDetail {
    station: string;
    employee: string | null;
    reason: 'empty' | 'critical';
    count: number;
}

const computeUnexpectedAbsenceRisk = (
    availableEmployees: Employee[],
    requiredStationsBySlot: WorkStationWithConfig[],
    allocatedEmployeeIdsBySlot: Array<string | null>,
    dateStr: string,
    employeeNameById: Map<string, string>
): { blocked: number; total: number; percent: number; details: RiskDetail[]; criticalEmployeeIds: Set<string> } => {
    const totalSlots = requiredStationsBySlot.length;
    if (totalSlots === 0) {
        return { blocked: 0, total: 0, percent: 0, details: [], criticalEmployeeIds: new Set() };
    }

    let blockedSlots = 0;
    // Postos sem ninguém alocado (já descobertos), agregados por posto.
    const emptyByStation = new Map<string, number>();
    // Postos que dependem de um único empregado: se ele faltar, a cobertura quebra.
    const criticalDetails: RiskDetail[] = [];
    // Ids dos empregados que são ponto único de falha (posto sem cobertura reserva).
    const criticalEmployeeIds = new Set<string>();

    for (let slotIndex = 0; slotIndex < totalSlots; slotIndex++) {
        const absentEmployeeId = allocatedEmployeeIdsBySlot[slotIndex];
        const stationName = requiredStationsBySlot[slotIndex].name;

        if (!absentEmployeeId) {
            blockedSlots++;
            emptyByStation.set(stationName, (emptyByStation.get(stationName) ?? 0) + 1);
            continue;
        }

        const remainingEmployees = availableEmployees.filter(emp => emp.id !== absentEmployeeId);
        const matchSize = getMaxMatchingSize(remainingEmployees, requiredStationsBySlot, dateStr);

        if (matchSize < totalSlots) {
            blockedSlots++;
            criticalEmployeeIds.add(absentEmployeeId);
            criticalDetails.push({
                station: stationName,
                employee: employeeNameById.get(absentEmployeeId) ?? '—',
                reason: 'critical',
                count: 1
            });
        }
    }

    const details: RiskDetail[] = [
        ...[...emptyByStation.entries()].map(([station, count]): RiskDetail => ({
            station,
            employee: null,
            reason: 'empty',
            count
        })),
        ...criticalDetails.sort((a, b) => a.station.localeCompare(b.station))
    ];

    return {
        blocked: blockedSlots,
        total: totalSlots,
        percent: totalSlots > 0 ? blockedSlots / totalSlots : 0,
        details,
        criticalEmployeeIds
    };
};

export const calculateMonthlyOverviewByGroup = ({
    monthDate,
    employees,
    allocations,
    workStations,
    shiftCycles,
    workStationConfigs = [],
    sectorId
}: ComputeParams): MonthlyOverviewResult => {
    const monthDays = getMonthDays(monthDate);
    const systemIds = getSectorSystemIds(sectorId);

    const eligibleEmployees = employees.filter(emp =>
        emp.status === 'ACTIVE' &&
        !emp.isSupport &&
        emp.id !== systemIds.EMPLOYEE_SYSTEM &&
        emp.shortName !== 'SYS' &&
        emp.shortName !== 'SYSTEM' &&
        emp.name !== 'SYSTEM'
    );

    const employeeNameById = new Map(employees.map(emp => [emp.id, emp.shortName]));

    const groups = GROUP_CODES.map(groupCode => {
        const days: MonthlyGroupDayMetrics[] = monthDays.map(({ date, dateStr, dayNumber, weekdayInitial }) => {
            const cycle = getShiftCycleAt(shiftCycles, dateStr);
            const dateShifts: ShiftConfig[] = cycle?.shiftsConfig || [];

            const shiftId = getShiftIdForGroupOnDate(date, groupCode, shiftCycles);
            const isDayOff = !shiftId;
            const shift = dateShifts.find(s => (s.id || s.name) === shiftId);
            const shiftStartTime = isDayOff ? 'F' : (shift?.startTime || '-');

            const activeStations = workStations.filter(station => {
                if (station.type === 'ADMIN' || station.type === 'SYSTEM') return false;
                if (station.id === systemIds.STATION_TRAINING) return false;
                if (station.id === systemIds.STATION_RELEASE_MARKER) return false;
                if (station.id === systemIds.STATION_EXTRAS) return false;
                return isStationActiveOnDate(station, dateStr, workStationConfigs);
            });

            const requiredStationsBySlot: WorkStationWithConfig[] = [];
            const allocatedEmployeeIdsBySlot: Array<string | null> = [];

            activeStations.forEach(station => {
                const minOps = getStationMinOperatorsOnDate(station, dateStr, workStationConfigs);
                if (minOps <= 0) return;

                const stationAllocations = allocations
                    .filter(a => a.date === dateStr && a.shiftId === shiftId && a.stationId === station.id)
                    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

                for (let i = 0; i < minOps; i++) {
                    requiredStationsBySlot.push(station);
                    allocatedEmployeeIdsBySlot.push(stationAllocations[i]?.employeeId || null);
                }
            });

            const minRequired = requiredStationsBySlot.length;

            // Posto de cada um no turno. Quem está num posto regular e também no
            // TREINAMENTO conta pelo posto regular.
            const postoNoTurno = new Map<string, string>();
            if (shiftId) {
                allocations.forEach(a => {
                    if (a.date !== dateStr || a.shiftId !== shiftId || !a.employeeId) return;
                    const atual = postoNoTurno.get(a.employeeId);
                    const ehForaDoPosto = a.stationId === systemIds.STATION_TRAINING || a.stationId === systemIds.STATION_EXTRAS;
                    if (!atual || !ehForaDoPosto) postoNoTurno.set(a.employeeId, a.stationId);
                });
            }

            const availableEmployees = shiftId
                ? eligibleEmployees.filter(emp =>
                    isEmployeeAvailableForGroup(emp, date, groupCode, shiftId, shiftCycles, dateShifts) &&
                    !foraDosPostosDoTurno(emp, dateStr, shiftId, postoNoTurno.get(emp.id), systemIds)
                )
                : [];

            const belongsToGroupEmployees = eligibleEmployees.filter(emp =>
                employeeBelongsToGroupOnDate(emp, date, groupCode, shiftId)
            );

            const absentEmployees = belongsToGroupEmployees.filter(emp =>
                isEmployeeAbsentOnDate(emp, date, shiftCycles, dateShifts, undefined, groupCode)
            );

            const trainingEmployees = belongsToGroupEmployees.filter(emp => hasActiveTraining(emp, dateStr));

            let criticalAbsences = 0;
            let partialAbsences = 0;
            absentEmployees.forEach(emp => {
                const absenceName = getAbsenceTypeNameOnDate(emp, dateStr);
                if (!absenceName) return;
                if (SHIFT_ONLY_ABSENCE_NAMES.has(absenceName)) {
                    partialAbsences++;
                } else {
                    criticalAbsences++;
                }
            });

            const reinforcementEmployees = availableEmployees.filter(emp =>
                isReinforcementForGroupOnDate(emp, dateStr, groupCode, shiftId)
            );

            const sortNames = (list: Employee[]) =>
                list.map(emp => emp.shortName).sort((a, b) => a.localeCompare(b));

            // Ordem em que os empregados estão alocados no dia (posto → posição no posto),
            // junto com o nome do posto de cada um. Empregados sem alocação no dia
            // (extras) vão para o fim, em ordem alfabética.
            const allocationOrder = new Map<string, number>();
            const allocationStation = new Map<string, string>();
            if (shiftId) {
                allocations
                    .filter(a => a.date === dateStr && a.shiftId === shiftId && a.employeeId)
                    .map(a => {
                        const station = workStations.find(s => s.id === a.stationId);
                        return {
                            employeeId: a.employeeId as string,
                            stationName: station?.name || '',
                            stationPos: station?.position ?? Number.MAX_SAFE_INTEGER,
                            slotPos: a.position ?? 0
                        };
                    })
                    .sort((a, b) => a.stationPos - b.stationPos || a.slotPos - b.slotPos)
                    .forEach(a => {
                        if (!allocationOrder.has(a.employeeId)) {
                            allocationOrder.set(a.employeeId, allocationOrder.size);
                            if (a.stationName) allocationStation.set(a.employeeId, a.stationName);
                        }
                    });
            }

            const byAllocation = (a: Employee, b: Employee) => {
                const oa = allocationOrder.has(a.id) ? (allocationOrder.get(a.id) as number) : Number.MAX_SAFE_INTEGER;
                const ob = allocationOrder.has(b.id) ? (allocationOrder.get(b.id) as number) : Number.MAX_SAFE_INTEGER;
                if (oa !== ob) return oa - ob;
                return a.shortName.localeCompare(b.shortName);
            };

            const sortByAllocation = (list: Employee[]) =>
                [...list].sort(byAllocation).map(emp => emp.shortName);

            const sortAvailableWithStation = (list: Employee[], criticalIds: Set<string>, reinforcementIds: Set<string>) =>
                [...list].sort(byAllocation).map(emp => ({
                    name: emp.shortName,
                    station: allocationStation.get(emp.id) ?? null,
                    atRisk: criticalIds.has(emp.id),
                    reinforcement: reinforcementIds.has(emp.id)
                }));

            // Motivo da ausência: tipo/valor explícito ou, em caso de empréstimo, o grupo efetivo.
            const getAbsenceReason = (emp: Employee): string => {
                const explicit = getAbsenceTypeNameOnDate(emp, dateStr);
                if (explicit) return explicit;
                const effectiveGroup = getEffectiveGroupOnDate(emp, date, shiftId || undefined);
                if (effectiveGroup && effectiveGroup !== groupCode) return `→ ${effectiveGroup}`;
                return 'AUSENTE';
            };
            const absentDetails = absentEmployees
                .map(emp => ({ name: emp.shortName, reason: getAbsenceReason(emp) }))
                .sort((a, b) => a.name.localeCompare(b.name));

            const available = availableEmployees.length;
            const availableReinforcement = reinforcementEmployees.length;
            const absents = absentEmployees.length;
            const training = trainingEmployees.length;
            const totalBalance = available - minRequired;
            const coveragePercent = minRequired > 0 ? (available / minRequired) * 100 : 100;

            const risk = computeUnexpectedAbsenceRisk(
                availableEmployees,
                requiredStationsBySlot,
                allocatedEmployeeIdsBySlot,
                dateStr,
                employeeNameById
            );

            return {
                date: dateStr,
                dayNumber,
                weekdayInitial,
                isDayOff,
                shiftId,
                shiftStartTime,
                absents,
                available,
                availableReinforcement,
                training,
                absentNames: absentDetails,
                availableNames: sortAvailableWithStation(
                    availableEmployees,
                    risk.criticalEmployeeIds,
                    new Set(reinforcementEmployees.map(emp => emp.id))
                ),
                availableReinforcementNames: sortByAllocation(reinforcementEmployees),
                trainingNames: sortNames(trainingEmployees),
                totalBalance,
                minRequired,
                coveragePercent,
                criticalAbsences,
                partialAbsences,
                riskBlockedSlots: risk.blocked,
                riskTotalSlots: risk.total,
                riskPercent: risk.percent,
                riskDetails: risk.details
            };
        });

        const monthlyWorstBalance = days.reduce((acc, day) => {
            if (day.totalBalance < acc.value) {
                return { value: day.totalBalance, date: day.date };
            }
            return acc;
        }, { value: Number.POSITIVE_INFINITY, date: '' });

        const monthlyHighestRisk = days.reduce((acc, day) => {
            if (day.riskPercent > acc.value) {
                return {
                    value: day.riskPercent,
                    date: day.date,
                    fraction: `${day.riskBlockedSlots}/${day.riskTotalSlots}`
                };
            }
            return acc;
        }, { value: -1, date: '', fraction: '0/0' });

        return {
            groupCode,
            days,
            monthlyWorstBalance: monthlyWorstBalance.value === Number.POSITIVE_INFINITY
                ? { value: 0, date: '' }
                : monthlyWorstBalance,
            monthlyHighestRisk: monthlyHighestRisk.value < 0
                ? { value: 0, date: '', fraction: '0/0' }
                : monthlyHighestRisk
        };
    });

    const allDays = groups.flatMap(g => g.days.map(day => ({ groupCode: g.groupCode, ...day })));

    const worstBalance = allDays.reduce((acc, day) => {
        if (day.totalBalance < acc.value) {
            return { value: day.totalBalance, date: day.date, groupCode: day.groupCode };
        }
        return acc;
    }, { value: Number.POSITIVE_INFINITY, date: '', groupCode: '' });

    const highestRisk = allDays.reduce((acc, day) => {
        if (day.riskPercent > acc.value) {
            return {
                value: day.riskPercent,
                date: day.date,
                groupCode: day.groupCode,
                fraction: `${day.riskBlockedSlots}/${day.riskTotalSlots}`
            };
        }
        return acc;
    }, { value: -1, date: '', groupCode: '', fraction: '0/0' });

    const totalNegativeDays = allDays.filter(day => day.totalBalance < 0).length;

    return {
        year: monthDate.getFullYear(),
        month: monthDate.getMonth(),
        monthDays: monthDays.map(({ dateStr, dayNumber, weekdayInitial, isWeekend }) => ({
            date: dateStr,
            dayNumber,
            weekdayInitial,
            isWeekend
        })),
        groups,
        summary: {
            worstBalance: worstBalance.value === Number.POSITIVE_INFINITY
                ? { value: 0, date: '', groupCode: '' }
                : worstBalance,
            highestRisk: highestRisk.value < 0
                ? { value: 0, date: '', groupCode: '', fraction: '0/0' }
                : highestRisk,
            totalNegativeDays
        }
    };
};
