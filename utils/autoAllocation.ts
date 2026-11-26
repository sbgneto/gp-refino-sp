
import { Employee, WorkStation, WorkStationWithConfig, DailyAllocation, ShiftCycle, ShiftConfig, StopAllocation, WorkStationConfig } from '../types';
import {
    calculateShiftGroup,
    isEmployeeAvailableForGroup,
    getEmployeeStatusOnDate,
    getExperienceYears,
    getEffectiveGroupOnDate,
    isEmployeeExperiencedAtStation,
    isStationExclusivelyInexperienced,
    calculateConsecutiveStreak,
    hasPriorityTraining,
    getPhtVigente
} from './scheduleUtils';
import { getShiftCycleAt } from './shiftConfigUtils';
import { toLocalISOString } from './dateUtils';
import { SYSTEM_IDS, getSectorSystemIds } from '../data';

export interface AllocationAnalysis {
    scheduledGroup: string;
    vacancies: { stationId: string, stationName: string }[];
    candidates: { id: string, name: string, group: string }[];
    logs: string[];
}

// Helper para verificar se o funcionário tem treinamento ativo em uma data específica
const hasActiveTraining = (emp: Employee, dateStr: string) => {
    return (emp.history?.records || []).some(r =>
        r.type === 'TREINAMENTO' &&
        r.startDate <= dateStr &&
        (!r.endDate || r.endDate >= dateStr)
    );
};

const isStationActiveOnDate = (station: WorkStationWithConfig, dateStr: string): boolean => {
    if (station.startDate && dateStr < station.startDate) return false;
    if (station.endDate && dateStr > station.endDate) return false;
    if (station.configEffectiveFrom && dateStr < station.configEffectiveFrom) return false;
    if (station.configEffectiveUntil && dateStr > station.configEffectiveUntil) return false;
    return true;
};

/**
 * Realiza a alocação automática de funcionários para um turno específico.
 */
export const autoAllocateShift = (
    date: Date,
    shiftId: string,
    employees: Employee[],
    workStations: WorkStationWithConfig[],
    currentAllocations: DailyAllocation[],
    shiftCycle?: ShiftCycle | ShiftCycle[],
    extraHolidays?: { day: number; month: number; name: string }[]
): DailyAllocation[] => {
    const dateStr = toLocalISOString(date);
    let scheduledGroup = calculateShiftGroup(date, shiftId, false, shiftCycle);

    // Fallback para ADM (não costuma estar na matriz de turnos, mas tem alocação)
    if (shiftId === 'ADM' && (scheduledGroup === '??' || scheduledGroup === '-')) {
        scheduledGroup = 'ADM';
    }

    const shiftCycles = Array.isArray(shiftCycle) ? shiftCycle : (shiftCycle ? [shiftCycle] : []);
    const dateCycle = getShiftCycleAt(shiftCycles, dateStr);
    const dateShifts = dateCycle?.shiftsConfig || [];

    if (scheduledGroup === '??' || scheduledGroup === '-') {
        return []; // Sem alocação para grupo indefinido ou folga
    }

    return alocarGrupoNosPostos({
        date,
        shiftId,
        scheduledGroup,
        employees,
        workStations: workStations.filter(station => isStationActiveOnDate(station, dateStr)),
        currentAllocations,
        sectorId: (Array.isArray(shiftCycle) ? shiftCycle[0]?.sectorId : shiftCycle?.sectorId) || '',
        isAvailable: emp => isEmployeeAvailableForGroup(emp, date, scheduledGroup, shiftId, shiftCycles, dateShifts, extraHolidays),
    });
};

/**
 * Composição de um grupo no Draft Operacional com a MESMA regra da alocação
 * automática da Escala Diária (posição fixa, SUPERVISOR primeiro, escassez,
 * veterano obrigatório, cadeia de movimentação, treinandos à parte).
 *
 * O Draft não é um dia de escala: o grupo é o do PHT e a disponibilidade é
 * decidida por quem chama (`isAvailable`). `workStations` já vem com as vagas
 * do Draft em `minOperators` — posto com 0 vagas fica de fora.
 *
 * As alocações devolvidas usam `shiftId` = `DRAFT_SHIFT_ID`; para passar as
 * células já preenchidas, use esse mesmo `shiftId` e a data em `currentAllocations`.
 */
export const DRAFT_SHIFT_ID = '__DRAFT__';
export const autoAllocateDraftGroup = (params: {
    date: Date;
    groupCode: string;
    employees: Employee[];
    workStations: WorkStationWithConfig[];
    currentAllocations: DailyAllocation[];
    sectorId: string;
    isAvailable: (emp: Employee) => boolean;
}): DailyAllocation[] => alocarGrupoNosPostos({
    date: params.date,
    shiftId: DRAFT_SHIFT_ID,
    scheduledGroup: params.groupCode,
    employees: params.employees,
    workStations: params.workStations.filter(s => (s.minOperators ?? 0) > 0),
    currentAllocations: params.currentAllocations,
    sectorId: params.sectorId,
    isAvailable: params.isAvailable,
});

/**
 * Núcleo da alocação automática: preenche as vagas de `workStations` (já
 * recortados para a data) com quem `isAvailable` libera para `scheduledGroup`.
 */
const alocarGrupoNosPostos = ({
    date,
    shiftId,
    scheduledGroup,
    employees,
    workStations: activeWorkStations,
    currentAllocations,
    sectorId: resolvedSectorId,
    isAvailable: isEmployeeAvailable,
}: {
    date: Date;
    shiftId: string;
    scheduledGroup: string;
    employees: Employee[];
    workStations: WorkStationWithConfig[];
    currentAllocations: DailyAllocation[];
    sectorId: string;
    isAvailable: (emp: Employee) => boolean;
}): DailyAllocation[] => {
    const dateStr = toLocalISOString(date);

    const newAllocations: DailyAllocation[] = [];
    const usedEmployeeIds = new Set(currentAllocations.filter(a => a.date === dateStr && a.shiftId === shiftId).map(a => a.employeeId));

    // 0. FASE POSIÇÃO FIXA: Alocar empregados com registro POSICAO_FIXA ativo no posto fixo designado
    const sysIds = getSectorSystemIds(resolvedSectorId);

    employees.filter(emp => {
        if (emp.status !== 'ACTIVE') return false;
        if (usedEmployeeIds.has(emp.id)) return false;
        return (emp.history?.records || []).some(r =>
            r.type === 'POSICAO_FIXA' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr)
        );
    }).forEach(emp => {
        const record = (emp.history?.records || []).find(r =>
            r.type === 'POSICAO_FIXA' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr)
        );
        if (!record) return;

        const isExtras = record.value === 'EXTRAS';
        const fixedStation = activeWorkStations.find(s => s.name === record.value);
        const fixedStationId = fixedStation?.id ?? (isExtras ? sysIds.STATION_EXTRAS : null);
        if (!fixedStationId) return;

        const isAvailable = isEmployeeAvailable(emp);
        if (!isAvailable) return;
        if (hasPriorityTraining(emp, dateStr)) return;

        const inStation = [...currentAllocations, ...newAllocations].filter(a =>
            a.date === dateStr && a.shiftId === shiftId && a.stationId === fixedStationId
        );
        const totalInStation = inStation.length;
        const minOps = fixedStation?.minOperators ?? 0;

        if (isExtras) {
            newAllocations.push({
                id: crypto.randomUUID(),
                sectorId: resolvedSectorId,
                date: dateStr,
                shiftId,
                stationId: fixedStationId,
                employeeId: emp.id,
                status: 'NORMAL',
                position: totalInStation
            });
            usedEmployeeIds.add(emp.id);
            return;
        }

        // Postos normais: só ocupa vaga livre, na primeira POSIÇÃO livre — não em
        // `totalInStation`, que colide quando a vaga ocupada não é a primeira.
        const filledPositions = new Set(inStation.map(a => a.position ?? 0));
        let freePosition = -1;
        for (let i = 0; i < minOps; i++) {
            if (!filledPositions.has(i)) { freePosition = i; break; }
        }
        if (!fixedStation || freePosition === -1) return;

        // TRAVA DE SEGURANÇA: a posição fixa também não pode completar o posto só com
        // inexperientes (dois fixos novatos no mesmo posto). O empregado fica sobrando
        // e segue para as fases seguintes, que podem encaixá-lo em outro lugar.
        const futureTeam = [...inStation.map(a => employees.find(e => e.id === a.employeeId)).filter((e): e is Employee => !!e), emp];
        if (isStationExclusivelyInexperienced(futureTeam, fixedStation, dateStr, minOps)) return;

        newAllocations.push({
            id: crypto.randomUUID(),
            sectorId: resolvedSectorId,
            date: dateStr,
            shiftId,
            stationId: fixedStationId,
            employeeId: emp.id,
            status: 'NORMAL',
            position: freePosition
        });
        usedEmployeeIds.add(emp.id);
    });

    // 1. Identificar todos os "slots" que precisam ser preenchidos
    const slots: { station: WorkStationWithConfig, slotIndex: number, qualifiedCandidates: Employee[] }[] = [];

    activeWorkStations.forEach(station => {
        // Inclui as posições fixas da fase 0: sem elas a vaga do fixo continuava "aberta",
        // a fase 3 alocava outra pessoa na MESMA posição e o posto ficava com mais gente
        // que vagas — a grade desenha uma pessoa por posição, então o veterano sumia da
        // tela e sobravam dois inexperientes lado a lado.
        const existingAllocationsForStation = [...currentAllocations, ...newAllocations].filter(a =>
            a.date === dateStr && a.shiftId === shiftId && a.stationId === station.id
        );

        const minOperators = station.minOperators ?? 0;
        const filledPositions = new Set(existingAllocationsForStation.map(a => a.position ?? 0));

        for (let i = 0; i < minOperators; i++) {
            if (!filledPositions.has(i)) {
                const qualified = employees.filter(emp => {
                    const isAvailable = isEmployeeAvailable(emp);
                    const isAlreadyAllocated = usedEmployeeIds.has(emp.id);
                    const { hasKnowledge } = getEmployeeStatusOnDate(emp, date, station.name);

                    // Excluir empregados com treinamento prioritário de postos regulares
                    // (exceto reforços na folga - não devem ser bloqueados por treinamento prioritário)
                    const isReinforcement = (emp.history?.records || []).some(r => {
                        if (r.type !== 'REFORCO' || r.startDate !== dateStr) return false;
                        if (r.details) { try { const d = JSON.parse(r.details); if (d.shiftId && d.shiftId !== shiftId) return false; } catch {} }
                        return true;
                    });
                    if (hasPriorityTraining(emp, dateStr) && !isReinforcement) return false;

                    // Se o posto tem treinamento > 0, requer conhecimento (pelo NOME)
                    if ((station.trainingDurationHours ?? 0) > 0 && !hasKnowledge) {
                        return false;
                    }

                    // Para postos com treinamento = 0, não requer conhecimento
                    return emp.status === 'ACTIVE' && isAvailable && !isAlreadyAllocated && ((station.trainingDurationHours ?? 0) === 0 || hasKnowledge);
                });

                slots.push({
                    station,
                    slotIndex: i,
                    qualifiedCandidates: qualified
                });
            }
        }
    });

    // 2A. FASE EXCLUSIVA: Alocar o posto SUPERVISOR antes de todos os outros
    // Processado em fase própria para garantir que os critérios específicos sejam aplicados
    // sem qualquer interferência da heurística de flexibilidade ou PRIORIDADE 0 dos demais postos.
    const supervisorSlots = slots.filter(s => s.station.name.toUpperCase() === 'SUPERVISOR');
    const otherSlots = slots.filter(s => s.station.name.toUpperCase() !== 'SUPERVISOR');

    supervisorSlots.forEach(slot => {
        const station = slot.station;

        const availableCandidates = slot.qualifiedCandidates
            .filter(emp => !usedEmployeeIds.has(emp.id))
            .sort((a, b) => {
                // 1. PHT == Grupo da Tabela
                const getPHT = (emp: Employee) => getPhtVigente(emp.history?.records, dateStr)?.value;

                const phtA = getPHT(a);
                const phtB = getPHT(b);

                if (phtA === scheduledGroup && phtB !== scheduledGroup) return -1;
                if (phtA !== scheduledGroup && phtB === scheduledGroup) return 1;

                // 2. Funcionário do Grupo Efetivo == Grupo Escalado
                const groupA = getEffectiveGroupOnDate(a, date);
                const groupB = getEffectiveGroupOnDate(b, date);

                if (groupA === scheduledGroup && groupB !== scheduledGroup) return -1;
                if (groupA !== scheduledGroup && groupB === scheduledGroup) return 1;

                // 3. Supervisor mais antigo no posto (menor startDate do CONHECIMENTO)
                const earliestA = a.history.records
                    .filter(r => r.type === 'CONHECIMENTO' && r.value === station.name)
                    .sort((x, y) => x.startDate.localeCompare(y.startDate))[0];
                const earliestB = b.history.records
                    .filter(r => r.type === 'CONHECIMENTO' && r.value === station.name)
                    .sort((x, y) => x.startDate.localeCompare(y.startDate))[0];
                const startA = earliestA?.startDate ?? '';
                const startB = earliestB?.startDate ?? '';

                if (startA !== startB) return startA.localeCompare(startB); // Mais antigo primeiro

                // 4. Ordem alfabética (desempate final)
                return a.shortName.localeCompare(b.shortName);
            });

        if (availableCandidates.length > 0) {
            newAllocations.push({
                id: crypto.randomUUID(),
                sectorId: resolvedSectorId,
                date: dateStr,
                shiftId: shiftId,
                stationId: station.id,
                employeeId: availableCandidates[0].id,
                status: 'NORMAL',
                position: slot.slotIndex
            });
            usedEmployeeIds.add(availableCandidates[0].id);
        }
    });

    // 2B. Ordenar demais slots por "escassez" (Heurística de Grau Mínimo)
    // Postos que menos pessoas sabem fazer devem ser preenchidos primeiro para evitar impasses
    otherSlots.sort((a, b) => {
        // Postos com menos candidatos qualificados (escassez)
        if (a.qualifiedCandidates.length !== b.qualifiedCandidates.length) {
            return a.qualifiedCandidates.length - b.qualifiedCandidates.length;
        }

        // Por fim, ordem de posição original
        return (a.station.position || 0) - (b.station.position || 0);
    });

    // 3. Alocar os demais slots seguindo a ordem de prioridade
    otherSlots.forEach(slot => {
        const station = slot.station;
        const reqYears = station.requiredExperienceYears ?? 3;

        // Identificar estado atual do posto para validar experiência
        const currentAlocs = [...currentAllocations, ...newAllocations].filter(a =>
            a.date === dateStr && a.shiftId === shiftId && a.stationId === station.id
        );
        const allocatedEmps = currentAlocs.map(a => employees.find(e => e.id === a.employeeId)).filter((e): e is Employee => !!e);
        const hasExperienced = allocatedEmps.some(e => isEmployeeExperiencedAtStation(e, station.name, reqYears, dateStr));

        // Quantos slots faltam preencher para este posto no total
        const filledPositions = new Set(currentAlocs.map(a => a.position ?? 0));
        const minOps = station.minOperators ?? 0;
        let remainingSlotsCount = 0;
        for (let i = 0; i < minOps; i++) {
            if (!filledPositions.has(i)) remainingSlotsCount++;
        }

        const availableCandidates = slot.qualifiedCandidates
            .filter(emp => !usedEmployeeIds.has(emp.id))
            .sort((a, b) => {
                // PRIORIDADE 0: Garantir pelo menos um veterano se o posto exige e ainda não tem
                if (reqYears > 0 && !hasExperienced) {
                    const expA = isEmployeeExperiencedAtStation(a, station.name, reqYears, dateStr);
                    const expB = isEmployeeExperiencedAtStation(b, station.name, reqYears, dateStr);
                    if (expA && !expB) return -1;
                    if (!expA && expB) return 1;
                }

                // LÓGICA PADRÃO
                // 1. Funcionários NÃO em Treinamento vêm primeiro.
                const isTrainingA = hasActiveTraining(a, dateStr);
                const isTrainingB = hasActiveTraining(b, dateStr);

                if (isTrainingA && !isTrainingB) return 1;
                if (!isTrainingA && isTrainingB) return -1;

                // 2. Heurística de Flexibilidade: Entre candidatos de mesma prioridade,
                // preferir aquele que sabe fazer MENOS postos no total (preservar os mais flexíveis para slots difíceis)
                const flexibilityA = a.history.records.filter(r => r.type === 'CONHECIMENTO').length;
                const flexibilityB = b.history.records.filter(r => r.type === 'CONHECIMENTO').length;
                if (flexibilityA !== flexibilityB) return flexibilityA - flexibilityB;

                // 3. Ordem alfabética
                return a.shortName.localeCompare(b.shortName);
            });

        if (availableCandidates.length > 0) {
            let emp = availableCandidates[0];

            // TRAVA DE SEGURANÇA: Não permitir 100% de inexperientes. 
            // Se for o último slot e ainda não temos veterano, e o candidato atual é novato, abortamos este slot.
            // Exceção: Se o posto tiver apenas 1 vaga (minOps <= 1), permite novato.
            if (reqYears > 0 && minOps > 1 && !hasExperienced && remainingSlotsCount === 1) {
                const isExp = isEmployeeExperiencedAtStation(emp, station.name, reqYears, dateStr);
                if (!isExp) return; // Aborta alocação automática deste slot para este posto
            }

            newAllocations.push({
                id: crypto.randomUUID(),
                sectorId: resolvedSectorId,
                date: dateStr,
                shiftId: shiftId,
                stationId: station.id,
                employeeId: emp.id,
                status: 'NORMAL',
                position: slot.slotIndex
            });
            usedEmployeeIds.add(emp.id);
        }
    });

    // --- OTIMIZAÇÃO: CADEIA DE MOVIMENTAÇÃO (Refinamento) ---
    // Se ainda houver vagas e funcionários sobrando, tentamos "cascatas" de movimento.
    // Ex: Empregado A (sobrando) sabe fazer Posto X (ocupado por B). B sabe fazer Posto Y (vazio).
    // Movemos B para Y e colocamos A em X.

    interface PathStep {
        empId: string;
        fromStationId: string | null;
        toStationId: string;
        toPosition?: number;
    }

    /**
     * TRAVA DE SEGURANÇA (cadeia): a cascata não pode deixar nenhum posto completo
     * ocupado exclusivamente por inexperientes — mesma regra do bloqueio manual
     * (isStationExclusivelyInexperienced, usada em AllocationModal e DailySchedule).
     * Valida tanto o posto de destino quanto os postos de origem, já que mover um
     * veterano para fora pode deixar a equipe remanescente sem experiência.
     */
    const pathBreaksExperienceRule = (path: PathStep[]): boolean => {
        const simulated = [...currentAllocations, ...newAllocations]
            .filter(a => a.date === dateStr && a.shiftId === shiftId)
            .map(a => ({ ...a }));

        const affectedStationIds = new Set<string>();

        path.forEach(step => {
            affectedStationIds.add(step.toStationId);
            if (step.fromStationId) affectedStationIds.add(step.fromStationId);

            if (step.fromStationId === null) {
                simulated.push({
                    id: `sim-${step.empId}`,
                    sectorId: resolvedSectorId,
                    date: dateStr,
                    shiftId,
                    stationId: step.toStationId,
                    employeeId: step.empId,
                    status: 'NORMAL',
                    position: step.toPosition
                });
            } else {
                const existing = simulated.find(a => a.employeeId === step.empId);
                if (existing) {
                    existing.stationId = step.toStationId;
                    existing.position = step.toPosition;
                }
            }
        });

        return Array.from(affectedStationIds).some(stationId => {
            const station = activeWorkStations.find(s => s.id === stationId);
            if (!station) return false;

            const occupants = simulated
                .filter(a => a.stationId === stationId)
                .map(a => employees.find(e => e.id === a.employeeId))
                .filter((e): e is Employee => !!e);

            return isStationExclusivelyInexperienced(occupants, station, dateStr, station.minOperators ?? 0);
        });
    };

    let optimizationFound = true;
    while (optimizationFound) {
        optimizationFound = false;

        const leftoverEmployees = employees.filter(emp =>
            emp.status === 'ACTIVE' &&
            isEmployeeAvailable(emp) &&
            !usedEmployeeIds.has(emp.id) &&
            !hasPriorityTraining(emp, dateStr)
        ).sort(() => Math.random() - 0.5);

        const unfilledSlots: { station: WorkStationWithConfig, index: number }[] = [];
        activeWorkStations.forEach(station => {
            const stationAllocations = [...currentAllocations, ...newAllocations].filter(a =>
                a.date === dateStr && a.shiftId === shiftId && a.stationId === station.id
            );

            const minOperators = station.minOperators ?? 0;
            const filledPositions = new Set(stationAllocations.map(a => a.position ?? 0));

            for (let i = 0; i < minOperators; i++) {
                if (!filledPositions.has(i)) {
                    unfilledSlots.push({ station, index: i });
                }
            }
        });
        unfilledSlots.sort(() => Math.random() - 0.5);

        if (leftoverEmployees.length === 0 || unfilledSlots.length === 0) break;

        // Busca por Cadeia de Movimentação (BFS para encontrar o caminho mais curto)
        for (const slot of unfilledSlots) {
            const targetStation = slot.station;

            // Estrutura para BFS: [employeeId, currentStationId, path]
            const queue: { empId: string, fromStationId: string | null, path: PathStep[] }[] = [];

            // Inicializa a fila com funcionários sobrando
            leftoverEmployees.forEach(emp => {
                queue.push({ empId: emp.id, fromStationId: null, path: [] });
            });

            const visited = new Set<string>();
            let foundPath: PathStep[] | null = null;

            while (queue.length > 0) {
                const { empId, fromStationId, path } = queue.shift()!;
                const emp = employees.find(e => e.id === empId)!;

                // Se este funcionário sabe fazer a estação alvo, encontramos um caminho! (Validando pelo NOME)
                const { hasKnowledge } = getEmployeeStatusOnDate(emp, date, targetStation.name);
                const reqKnowledge = (targetStation.trainingDurationHours ?? 0) > 0;

                if (!reqKnowledge || hasKnowledge) {
                    const candidatePath = [...path, { empId, fromStationId, toStationId: targetStation.id, toPosition: slot.index }];

                    if (!pathBreaksExperienceRule(candidatePath)) {
                        foundPath = candidatePath;
                        break;
                    }
                    // Cadeia recusada pela trava de veterania: segue explorando outras combinações
                    // (ex.: empurrar um veterano para o posto alvo e deixar o novato no posto dele).
                }

                // Se não, tentamos "empurrar" alguém que já está alocado (apenas em newAllocations)
                if (path.length < 3) { // Limite de profundidade para performance e simplicidade
                    newAllocations.forEach(alloc => {
                        if (visited.has(alloc.employeeId)) return;

                        const currentStationOfAlloc = activeWorkStations.find(ws => ws.id === alloc.stationId);
                        if (!currentStationOfAlloc) return;

                        // Nunca remanejamos quem está alocado no SUPERVISOR — a escolha da fase exclusiva é final
                        if (currentStationOfAlloc.name.toUpperCase() === 'SUPERVISOR') return;

                        const { hasKnowledge: canFillCurrent } = getEmployeeStatusOnDate(emp, date, currentStationOfAlloc.name);
                        const reqKnowledgeCurrent = (currentStationOfAlloc.trainingDurationHours ?? 0) > 0;

                        if (!reqKnowledgeCurrent || canFillCurrent) {
                            visited.add(alloc.employeeId);
                            queue.push({
                                empId: alloc.employeeId,
                                fromStationId: alloc.stationId,
                                path: [...path, {
                                    empId,
                                    fromStationId,
                                    toStationId: alloc.stationId,
                                    toPosition: alloc.position
                                }]
                            });
                        }
                    });
                }
            }

            if (foundPath) {
                // Aplicar a cadeia de movimentos
                foundPath.forEach((step) => {
                    if (step.fromStationId === null) {
                        // É um funcionário que estava sobrando
                        newAllocations.push({
                            id: crypto.randomUUID(),
                            sectorId: resolvedSectorId,
                            date: dateStr,
                            shiftId: shiftId,
                            stationId: step.toStationId,
                            employeeId: step.empId,
                            status: 'NORMAL',
                            position: step.toPosition
                        });
                        usedEmployeeIds.add(step.empId);
                    } else {
                        // É um funcionário que já estava alocado, movemos ele
                        const allocIndex = newAllocations.findIndex(a => a.employeeId === step.empId);
                        if (allocIndex !== -1) {
                            newAllocations[allocIndex].stationId = step.toStationId;
                            newAllocations[allocIndex].position = step.toPosition;
                        }
                    }
                });
                optimizationFound = true;
                break; // Recomeça o loop while para reavaliar vagas e sobras
            }
        }
    }

    // 4. Alocar Trainees restantes para o POSTO DE TREINAMENTO DO SISTEMA
    // Encontrar funcionários que estão disponíveis, NÃO usados, e têm treinamento ativo
    const trainees = employees.filter(emp => {
        const isAvailable = isEmployeeAvailable(emp);
        const isAlreadyAllocated = usedEmployeeIds.has(emp.id);
        const isTraining = hasActiveTraining(emp, dateStr);

        // Reforços na folga não devem ser direcionados ao treinamento
        const isReinforcement = (emp.history?.records || []).some(r => {
            if (r.type !== 'REFORCO' || r.startDate !== dateStr) return false;
            if (r.details) { try { const d = JSON.parse(r.details); if (d.shiftId && d.shiftId !== shiftId) return false; } catch {} }
            return true;
        });
        if (isReinforcement) return false;

        return emp.status === 'ACTIVE' && isAvailable && !isAlreadyAllocated && isTraining;
    }).sort((a, b) => {
        // Priorizar empregados com treinamento prioritário
        const priA = hasPriorityTraining(a, dateStr) ? 0 : 1;
        const priB = hasPriorityTraining(b, dateStr) ? 0 : 1;
        return priA - priB;
    });

    trainees.forEach(emp => {
        // Verificar se já está alocado no posto de treinamento (improvável no contexto de auto-alocação, mas bom para segurança)
        const sectorSystemIds = getSectorSystemIds(emp.sectorId);
        const existingTrainingAlloc = currentAllocations.find(a =>
            a.date === dateStr && a.shiftId === shiftId && a.stationId === sectorSystemIds.STATION_TRAINING && a.employeeId === emp.id
        );

        if (!existingTrainingAlloc) {
            newAllocations.push({
                id: crypto.randomUUID(),
                sectorId: resolvedSectorId,
                date: dateStr,
                shiftId: shiftId,
                stationId: sectorSystemIds.STATION_TRAINING,
                employeeId: emp.id,
                status: 'NORMAL',
                position: 0 // Posição não importa estritamente aqui, pois renderizaremos dinamicamente
            });
            usedEmployeeIds.add(emp.id);
        }
    });

    return newAllocations;
};


// --- HELPER PARA LOGS ---
const analyzeAllocation = (
    date: Date,
    shiftId: string,
    employees: Employee[],
    workStations: WorkStationWithConfig[],
    currentAllocations: DailyAllocation[],
    shiftCycle?: ShiftCycle | ShiftCycle[],
    extraHolidays?: { day: number; month: number; name: string }[]
): AllocationAnalysis => {
    const logs: string[] = [];
    const addLog = (msg: string) => logs.push(msg);
    const dateStr = toLocalISOString(date);

    addLog(`Analisando data: ${date.toLocaleDateString('pt-BR')}`);

    const scheduledGroup = calculateShiftGroup(date, shiftId, false, shiftCycle);
    addLog(`Grupo da Tabela: ${scheduledGroup}`);

    const shiftCycles = Array.isArray(shiftCycle) ? shiftCycle : (shiftCycle ? [shiftCycle] : []);
    const dateCycle = getShiftCycleAt(shiftCycles, dateStr);
    const dateShifts = dateCycle?.shiftsConfig || [];

    if (scheduledGroup === '??' || scheduledGroup === '-') {
        addLog('Dia sem grupo definido ou folga.');
        return { scheduledGroup, vacancies: [], candidates: [], logs };
    }

    // 1. Vagas (Vacancies)
    const vacancies: { stationId: string, stationName: string }[] = [];
    workStations.forEach(station => {
        const stationAllocations = currentAllocations.filter(a =>
            a.date === dateStr && a.shiftId === shiftId && a.stationId === station.id
        );

        const minOperators = station.minOperators ?? 0;
        const filledPositions = new Set(stationAllocations.map(a => a.position ?? 0));
        let needed = 0;

        for (let i = 0; i < minOperators; i++) {
            if (!filledPositions.has(i)) {
                vacancies.push({ stationId: station.id, stationName: station.name });
                needed++;
            }
        }

        if (needed > 0) {
            addLog(`Posto ${station.name}: Precisa de ${needed} operador(es).`);
        }
    });

    if (vacancies.length === 0) {
        addLog('Todos os postos já estão preenchidos.');
        return { scheduledGroup, vacancies: [], candidates: [], logs };
    }

    // 2. Candidatos
    const candidates = employees.filter(emp => emp.status === 'ACTIVE' && ( // Apenas funcionários ativos
        isEmployeeAvailableForGroup(emp, date, scheduledGroup, shiftId, shiftCycles, dateShifts, extraHolidays) &&
        !currentAllocations.some(a =>
            a.date === dateStr && a.shiftId === shiftId && a.employeeId === emp.id
        )
    )).map(e => {
        const pht = getPhtVigente(e.history.records, dateStr);
        return {
            id: e.id,
            name: e.shortName,
            group: pht?.value || '?'
        };
    });

    addLog(`Encontrados ${candidates.length} candidatos disponíveis.`);

    return {
        scheduledGroup,
        vacancies,
        candidates,
        logs
    };
};

/**
 * Realiza a alocação automática para um mês inteiro.
 * Útil para inicialização de escalas mensais.
 */
export const autoAllocateMonth = (
    year: number,
    month: number, // 0-11
    employees: Employee[],
    workStations: WorkStationWithConfig[],
    shiftCycles: ShiftCycle[],
    shifts: ShiftConfig[],
    initialAllocations: DailyAllocation[],
    stopAllocations: StopAllocation[] = [],
    onProgress?: (day: number, totalDays: number) => void,
    extraHolidays?: { day: number; month: number; name: string }[],
    workStationConfigs?: WorkStationConfig[]
): DailyAllocation[] => {
    const startDate = new Date(year, month, 1);
    const endDate = new Date(year, month + 1, 0); // Último dia do mês
    const totalDays = endDate.getDate();

    // Trabalharemos com uma cópia mutável das alocações para acumular o estado dia a dia
    let accumulatedAllocations = [...initialAllocations];
    const newAllocationsGenerated: DailyAllocation[] = [];

    const currentDate = new Date(startDate);
    while (currentDate <= endDate) {
        const dateStr = toLocalISOString(currentDate);
        const day = currentDate.getDate();

        // Ordenar turnos: Geralmente o ADM primeiro ou conforme ordem de config
        const sortedShifts = [...shifts].sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));

        for (const shift of sortedShifts) {
            const shiftId = shift.id || (shift as any).name || 'ADM';

            // 1. Filtrar funcionários que não violariam a regra de 7 dias se alocados hoje
            // Usamos a lógica em memória acumulada para que o streak cresça dia a dia
            const safeEmployees = employees.filter(emp => {
                if (emp.status !== 'ACTIVE') return false;

                // calculateConsecutiveStreak verifica o streak ATÉ o dia anterior se não houver alocação no dia alvo
                const streak = calculateConsecutiveStreak(
                    emp,
                    dateStr,
                    accumulatedAllocations,
                    stopAllocations,
                    shiftCycles,
                    shifts
                );

                // Se o streak retornado for >= 6, significa que ele já trabalhou 6 dias 
                // e o 7º dia (hoje) DEVE ser folga.
                return streak < 6;
            });

            const activeStationsForDay = workStations
                .filter(station => {
                    if (station.startDate && dateStr < station.startDate) return false;
                    if (station.endDate && dateStr > station.endDate) return false;

                    if (workStationConfigs && workStationConfigs.length > 0) {
                        return workStationConfigs.some(c =>
                            c.workStationId === station.id &&
                            c.effectiveFrom <= dateStr &&
                            (!c.effectiveUntil || c.effectiveUntil >= dateStr)
                        );
                    }

                    return isStationActiveOnDate(station, dateStr);
                })
                .map(station => {
                    if (!workStationConfigs || workStationConfigs.length === 0) return station;

                    const activeConfig = workStationConfigs.find(c =>
                        c.workStationId === station.id &&
                        c.effectiveFrom <= dateStr &&
                        (!c.effectiveUntil || c.effectiveUntil >= dateStr)
                    );

                    if (!activeConfig) return station;

                    return {
                        ...station,
                        minOperators: activeConfig.minOperators,
                        requiredExperienceYears: activeConfig.requiredExperienceYears,
                        trainingDurationHours: activeConfig.trainingDurationHours,
                        configEffectiveFrom: activeConfig.effectiveFrom,
                        configEffectiveUntil: activeConfig.effectiveUntil,
                    };
                });

            // 2. Executar alocação para o turno
            const dailyShiftAllocations = autoAllocateShift(
                new Date(currentDate),
                shiftId,
                safeEmployees,
                activeStationsForDay,
                accumulatedAllocations,
                shiftCycles,
                extraHolidays
            );

            if (dailyShiftAllocations.length > 0) {
                accumulatedAllocations = [...accumulatedAllocations, ...dailyShiftAllocations];
                newAllocationsGenerated.push(...dailyShiftAllocations);
            }
        }

        if (onProgress) onProgress(day, totalDays);
        currentDate.setDate(currentDate.getDate() + 1);
    }

    return newAllocationsGenerated;
};