import {
    EmployeeRecord, AbsenceType, WorkStation, WorkStationWithConfig,
    ShiftGroupConfig, Employee, DailyAllocation, ShiftCycle, ShiftConfig, WorkStationConfig, StopAllocation
} from '../types';
import { calculateShiftGroup, isEmployeeAvailableForGroup, getShiftIdForGroupOnDate, getShiftOnlyAbsenceName, getOriginalGroupOnDate, isStationExclusivelyInexperienced, getPhtVigente, getPhttVigente } from './scheduleUtils';
import { getTodayLocal } from './dateUtils';
import { getShiftCycleAt } from './shiftConfigUtils';
import { getSectorSystemIds } from '../data';
import { alocacaoSaiPelosRegistros, ehEmpregadoSistema, prepararSaneamento } from './allocationConflicts';
import { alocacoesNovas, encontrarAlocacoesQueGeramIntersticio, encontrarAlocacoesQueGeramSetimoDia, ViolacaoIntersticio, ViolacaoSetimoDia } from './laborCompliance';

export interface ValidationResult {
    isValid: boolean;
    message?: string;
    conflicts?: EmployeeRecord[];
}

/**
 * Valida se o empregado pode ser alocado em um posto que requer conhecimento.
 */
export const validateStationKnowledgeRequirement = (
    employee: Employee,
    station: WorkStationWithConfig,
    dateStr: string
): ValidationResult => {
    // Se o treinamento é zero horas, não requer conhecimento prévio (qualquer empregado disponível pode ser alocado)
    if ((station.trainingDurationHours ?? 0) === 0) {
        return { isValid: true };
    }

    // Verificar se o empregado tem registro de conhecimento ativo para este posto (pelo NOME)
    const hasKnowledge = employee.history.records.some(r =>
        r.type === 'CONHECIMENTO' &&
        r.value === station.name &&
        r.startDate <= dateStr &&
        (!r.endDate || r.endDate >= dateStr)
    );

    if (!hasKnowledge) {
        return {
            isValid: false,
            message: `O posto "${station.name}" requer conhecimento prévio.\n\nO empregado ${employee.shortName} não possui registro de conhecimento ativo para este posto.\n\nPara alocar neste posto, primeiro adicione um registro de CONHECIMENTO no perfil do empregado.`
        };
    }

    return { isValid: true };
};

/**
 * Retorna um valor amigável para exibição com base no tipo e detalhes do registro.
 */
export const getFriendlyValue = (
    type: EmployeeRecord['type'],
    value: string,
    details: string | undefined,
    shiftGroups: ShiftGroupConfig[],
    workStations: WorkStation[],
    adminStations: WorkStation[]
) => {
    if (type === 'CONHECIMENTO') {
        const station = [...workStations, ...adminStations].find(s => s.id === value || s.name === value);
        return station ? station.name : value;
    }
    if (type === 'TREINAMENTO') {
        let stationName = 'Geral';
        if (details) {
            try {
                const d = JSON.parse(details);
                // Tentar station_id (novo padrão) ou stationId (legado)
                const sId = d.station_id || d.stationId;
                if (sId) {
                    const station = workStations.find(s => s.id === sId || s.name === sId) || adminStations.find(s => s.id === sId || s.name === sId);
                    if (station) stationName = station.name;
                }
            } catch (e) { }
        }
        // Se ainda for 'Geral' e tivermos um valor explícito que não seja 'Geral', use-o
        if (stationName === 'Geral' && value && value !== 'Geral' && value !== 'TREINAMENTO') {
            stationName = value;
        }
        return `TREINAMENTO: ${stationName}`;
    }
    if ((type === 'PHT' || type === 'PHTT') && value === 'ADM') {
        let stationName = 'ADM';
        if (details) {
            try {
                const d = JSON.parse(details);
                if (d.admStationId) {
                    if (d.admStationId === 'EXTRA') stationName = 'EXTRAS';
                    else if (d.admStationId === 'ADM_TRAINING') stationName = 'ADM (TREINAMENTO)';
                    else {
                        const station = adminStations.find(s => s.id === d.admStationId || s.name === d.admStationId);
                        if (station) stationName = `ADM (${station.name})`;
                        else stationName = `ADM (${d.admStationId})`;
                    }
                }
            } catch (e) { }
        }
        return stationName;
    }
    if ((type === 'PHT' || type === 'PHTT')) {
        return shiftGroups.find(g => g.code === value)?.name || value;
    }
    if (type === 'REFORCO') {
        let suffix = '';
        if (details) {
            try {
                const d = JSON.parse(details);
                if (d.group) {
                    if (d.group === 'ADM' && d.admStationId) {
                        if (d.admStationId === 'EXTRA') suffix = ' (EXTRAS)';
                        else if (d.admStationId === 'ADM_TRAINING') suffix = ' (ADM: TREINAMENTO)';
                        else {
                            const station = adminStations.find(s => s.id === d.admStationId || s.name === d.admStationId);
                            suffix = station ? ` (ADM: ${station.name})` : ` (ADM: ${d.admStationId})`;
                        }
                    } else {
                        const groupName = shiftGroups.find(g => g.code === d.group)?.name || d.group;
                        suffix = ` (${groupName})`;
                    }
                }
            } catch (e) { }
        }
        return `${value}${suffix}`;
    }
    if (type === 'AUSENCIA' && value === 'FÉRIAS') {
        let suffix = '';
        if (details) {
            try {
                const d = JSON.parse(details);
                if (d.round) suffix += ` (Rodada ${d.round})`;
            } catch (e) { }
        }
        return `FÉRIAS${suffix}`;
    }
    if (type === 'AUSENCIA' && value === 'DÉBITO DE HORAS') {
        let suffix = '';
        if (details) {
            try {
                const d = JSON.parse(details);
                if (d.duration) suffix = ` (${d.duration}h)`;
            } catch (e) { }
        }
        return `DÉBITO DE HORAS${suffix}`;
    }
    if (type === 'TROCA_ADM') {
        let stationName = 'ADM';
        if (details) {
            try {
                const d = JSON.parse(details);
                if (d.admStationId) {
                    if (d.admStationId === 'EXTRA') stationName = 'EXTRAS';
                    else if (d.admStationId === 'ADM_TRAINING') stationName = 'TREINAMENTO ADM';
                    else {
                        const station = adminStations.find(s => s.id === d.admStationId || s.name === d.admStationId);
                        if (station) stationName = station.name;
                        else stationName = d.admStationId;
                    }
                }
            } catch (e) { }
        }
        return `RODÍZIO → ${stationName}`;
    }
    return value;
};

/**
 * Valida se há sobreposição de registros PHTT.
 */
export const validatePHTTOverlap = (
    records: EmployeeRecord[],
    newStartDate: string,
    newEndDate: string | undefined,
    editingRecordId: string | null,
    shiftGroups: ShiftGroupConfig[],
    workStations: WorkStation[],
    adminStations: WorkStation[]
): ValidationResult => {
    const endDate = newEndDate || '9999-12-31';

    const conflictingRecord = records.find(r => {
        if (r.type !== 'PHTT') return false;
        if (editingRecordId && r.id === editingRecordId) return false;

        const rStart = r.startDate;
        const rEnd = r.endDate || '9999-12-31';

        return (newStartDate <= rEnd) && (endDate >= rStart);
    });

    if (conflictingRecord) {
        const conflictStart = new Date(conflictingRecord.startDate + 'T00:00:00').toLocaleDateString('pt-BR');
        const conflictEnd = conflictingRecord.endDate
            ? new Date(conflictingRecord.endDate + 'T00:00:00').toLocaleDateString('pt-BR')
            : 'Ativo';
        const conflictValue = getFriendlyValue(conflictingRecord.type, conflictingRecord.value, conflictingRecord.details, shiftGroups, workStations, adminStations);

        return {
            isValid: false,
            message: `O empregado já possui um registro de PHTT neste período.\n\nRegistro Existente:\n${conflictValue}\nInício: ${conflictStart}\nFim: ${conflictEnd}\n\nPor favor, altere o registro existente ou escolha outro período.`
        };
    }
    return { isValid: true };
};

/**
 * Valida se há sobreposição de registros de Reforço.
 */
export const validateReforcoOverlap = (
    records: EmployeeRecord[],
    startDate: string,
    endDate: string | undefined,
    targetGroup: string
): ValidationResult => {
    const end = endDate || '9999-12-31';

    const conflictingReforco = records.find(r => {
        if (r.type !== 'REFORCO') return false;
        // Reforço é um evento de um único dia, então início == fim
        if (!(r.startDate >= startDate && r.startDate <= end)) return false;

        // Verificar se o grupo alvo do Reforço é o mesmo do novo grupo PHT/PHTT
        let reforcoTargetGroup = '';
        if (r.details) {
            try {
                const d = JSON.parse(r.details);
                reforcoTargetGroup = d.group || '';
            } catch (e) { }
        }

        return reforcoTargetGroup === targetGroup;
    });

    if (conflictingReforco) {
        const conflictDate = new Date(conflictingReforco.startDate + 'T00:00:00').toLocaleDateString('pt-BR');
        return {
            isValid: false,
            message: `Ação inválida: Existe um registro de Reforço/Permuta para o grupo '${targetGroup}' em ${conflictDate}.\n\nNão é possível alterar o histórico (PHT/PHTT) para este mesmo grupo em períodos onde já existem reforços lançados para ele. O empregado estaria reforçando o próprio grupo.`
        };
    }

    return { isValid: true };
};

/**
 * Valida a lógica de criação/edição de PHTT.
 */
export const validatePHTTLogic = (
    records: EmployeeRecord[],
    newStartDate: string,
    newEndDate: string | undefined,
    newValue: string,
    editingRecordId: string | null,
    shiftGroups: ShiftGroupConfig[],
    workStations: WorkStation[],
    adminStations: WorkStation[]
): ValidationResult => {
    // 1. Verificar Sobreposição
    const overlapResult = validatePHTTOverlap(records, newStartDate, newEndDate, editingRecordId, shiftGroups, workStations, adminStations);
    if (!overlapResult.isValid) return overlapResult;

    // 2. Verificar Sobreposição de Reforço
    const reforcoResult = validateReforcoOverlap(records, newStartDate, newEndDate, newValue);
    if (!reforcoResult.isValid) return reforcoResult;

    // 3. Verificar Redundância (Grupo Alvo == Grupo PHT Atual)
    const endDate = newEndDate || '9999-12-31';

    // Precisamos verificar se para QUALQUER dia no intervalo PHTT, o grupo PHT efetivo é o mesmo que o novo valor.
    // Como os registros PHT podem mudar ao longo do tempo, devemos iterar ou verificar registros PHT relevantes.

    const relevantPHTs = records.filter(r =>
        r.type === 'PHT' &&
        r.startDate <= endDate &&
        (!r.endDate || r.endDate >= newStartDate)
    );

    for (const pht of relevantPHTs) {
        // Verificar se há uma sobreposição entre este PHT e o novo PHTT
        const phtEnd = pht.endDate || '9999-12-31';
        const overlapStart = newStartDate > pht.startDate ? newStartDate : pht.startDate;
        const overlapEnd = endDate < phtEnd ? endDate : phtEnd;

        if (overlapStart <= overlapEnd) {
            // Há uma sobreposição. Se os valores forem os mesmos, é redundante.
            if (pht.value === newValue) {
                const conflictStart = new Date(overlapStart + 'T00:00:00').toLocaleDateString('pt-BR');
                const conflictEnd = overlapEnd === '9999-12-31' ? 'Ativo' : new Date(overlapEnd + 'T00:00:00').toLocaleDateString('pt-BR');

                return {
                    isValid: false,
                    message: `Redundância detectada: O empregado já pertence ao grupo '${newValue}' (via PHT) no período de ${conflictStart} a ${conflictEnd}.\n\nNão é necessário criar uma PHTT para o mesmo grupo de origem.`
                };
            }
        }
    }

    return { isValid: true };
};

/**
 * Valida a lógica de criação/edição de PHT.
 */
export const validatePHTLogic = (
    records: EmployeeRecord[],
    newStartDate: string,
    newValue: string,
    shiftGroups: ShiftGroupConfig[],
    workStations: WorkStation[],
    adminStations: WorkStation[]
): ValidationResult => {
    // Verificar se existe algum PHTT para o MESMO grupo que se sobrepõe ao início do novo PHT
    // PHT efetivamente vai até o infinito (ou até o próximo PHT), mas para esta verificação, apenas nos importamos se existe um PHTT
    // que seria "redundante" ou "conflitante" no sentido de que você não deve mudar para um grupo em que já está temporariamente?
    // Usuário disse: "não deve ser permitido inserir um registro de pht caso o empregado tenha um registro de phtt para o mesmo grupo."
    // Isso implica que se eu tenho PHTT Grupo A (ativo), não posso criar PHT Grupo A.

    // Verificar Sobreposição de Reforço
    const reforcoResult = validateReforcoOverlap(records, newStartDate, undefined, newValue);
    if (!reforcoResult.isValid) return reforcoResult;

    const conflictingPHTT = records.find(r => {
        if (r.type !== 'PHTT') return false;

        const rStart = r.startDate;
        const rEnd = r.endDate || '9999-12-31';

        // Verificar se o PHTT cobre a data de início do novo PHT
        // Ou se a data de início do PHT está dentro do intervalo do PHTT
        return (newStartDate >= rStart && newStartDate <= rEnd);
    });

    if (conflictingPHTT && conflictingPHTT.value === newValue) {
        const conflictStart = new Date(conflictingPHTT.startDate + 'T00:00:00').toLocaleDateString('pt-BR');
        const conflictEnd = conflictingPHTT.endDate
            ? new Date(conflictingPHTT.endDate + 'T00:00:00').toLocaleDateString('pt-BR')
            : 'Ativo';
        const conflictValue = getFriendlyValue(conflictingPHTT.type, conflictingPHTT.value, conflictingPHTT.details, shiftGroups, workStations, adminStations);

        return {
            isValid: false,
            message: `Ação inválida: O empregado já possui um registro temporário (PHTT) para o grupo '${newValue}' neste período (${conflictStart} a ${conflictEnd}).\n\nNão é permitido criar um registro definitivo (PHT) para o mesmo grupo enquanto o temporário estiver ativo.`
        };
    }

    return { isValid: true };
};

/**
 * Valida a lógica de criação/edição de Reforço.
 */
export const validateReforcoLogic = (
    records: EmployeeRecord[],
    date: string,
    targetGroup: string,
    shiftGroups: ShiftGroupConfig[],
    shiftCycles: ShiftCycle[] = []
): ValidationResult => {
    // 1. Encontrar PHT ou PHTT efetivo para esta data
    // Prioridade: PHTT > PHT
    const dateObj = new Date(date + 'T00:00:00');

    // Mesma precedência da escala (getPhttVigente / getPhtVigente).
    const currentGroup = (getPhttVigente(records, date) ?? getPhtVigente(records, date))?.value || '';

    // Se o grupo alvo for o mesmo que o grupo fixo do empregado, 
    // verificamos se ele está realmente escalado para trabalhar hoje.
    if (currentGroup && currentGroup === targetGroup && shiftCycles.length > 0) {
        // Se o empregado pertence ao grupo alvo (Ex: G3 reforçando G3), 
        // ele só não pode fazer o reforço se ele já estiver escalado para trabalhar (não for folga).
        const workShiftId = getShiftIdForGroupOnDate(dateObj, currentGroup, shiftCycles);
        const isOff = !workShiftId || workShiftId === 'OFF' || workShiftId === 'FOLGA';

        if (!isOff) {
            return {
                isValid: false,
                message: `Ação inválida: O empregado já está escalado para trabalhar no grupo '${targetGroup}' nesta data.\n\nNão é possível criar um Reforço/Permuta para o próprio grupo onde já se está trabalhando.`
            };
        }
    }

    return { isValid: true };
};

/**
 * Valida se há sobreposição de ausências.
 */
export const validateAbsenceOverlap = (
    records: EmployeeRecord[],
    newStartDate: string,
    newEndDate: string | undefined,
    editingRecordId: string | null,
    shiftGroups: ShiftGroupConfig[],
    workStations: WorkStation[],
    adminStations: WorkStation[]
): ValidationResult => {
    const endDate = newEndDate || newStartDate; // Ausências geralmente têm data fim, mas fallback para data início

    // Definir o que constitui uma "Ausência" para verificação de sobreposição
    const absenceTypes = ['AUSENCIA'];

    const conflictingRecords = records.filter(r => {
        if (!absenceTypes.includes(r.type)) return false;
        if (editingRecordId && r.id === editingRecordId) return false;

        const rStart = r.startDate;
        const rEnd = r.endDate || r.startDate;

        return (newStartDate <= rEnd) && (endDate >= rStart);
    });

    if (conflictingRecords.length > 0) {
        const conflictsList = conflictingRecords.map(r => {
            const rStart = new Date(r.startDate + 'T00:00:00').toLocaleDateString('pt-BR');
            const rEnd = r.endDate
                ? new Date(r.endDate + 'T00:00:00').toLocaleDateString('pt-BR')
                : rStart;

            const value = getFriendlyValue(r.type, r.value, r.details, shiftGroups, workStations, adminStations);

            let dateString = '';
            if (rStart === rEnd) {
                dateString = `Data: ${rStart}`;
            } else {
                const endLabel = r.endDate ? rEnd : 'Ativo (Sem data final)';
                dateString = `Início: ${rStart} - Fim: ${endLabel}`;
            }

            return `- ${value} (${dateString})`;
        }).join('\n');

        return {
            isValid: false,
            message: `O empregado já possui ausência(s) registrada(s) neste período:\n\n${conflictsList}\n\nNão é permitido registrar múltiplas ausências no mesmo dia.`,
            conflicts: conflictingRecords
        };
    }

    return { isValid: true };
};
/**
 * Valida se há sobreposição de treinamentos.
 */
export const validateTrainingOverlap = (
    records: EmployeeRecord[],
    newStartDate: string,
    newEndDate: string | undefined,
    editingRecordId: string | null,
    workStations: WorkStation[],
    adminStations: WorkStation[]
): ValidationResult => {
    const endDate = newEndDate || '9999-12-31'; // Treinamentos podem não ter data fim (ativo)

    const conflictingRecord = records.find(r => {
        if (r.type !== 'TREINAMENTO') return false;
        if (editingRecordId && r.id === editingRecordId) return false;

        const rStart = r.startDate;
        const rEnd = r.endDate || '9999-12-31';

        return (newStartDate <= rEnd) && (endDate >= rStart);
    });

    if (conflictingRecord) {
        const conflictStart = new Date(conflictingRecord.startDate + 'T00:00:00').toLocaleDateString('pt-BR');
        const conflictEnd = conflictingRecord.endDate
            ? new Date(conflictingRecord.endDate + 'T00:00:00').toLocaleDateString('pt-BR')
            : 'Ativo';

        // Obter nome do posto para exibição
        let stationName = 'Desconhecido';
        if (conflictingRecord.details) {
            try {
                const d = JSON.parse(conflictingRecord.details);
                const sId = d.station_id || d.stationId;
                const station = workStations.find(s => s.id === sId) || adminStations.find(s => s.id === sId);
                if (station) stationName = station.name;
            } catch (e) { }
        }

        return {
            isValid: false,
            message: `O empregado já possui um treinamento ativo neste período.\n\nTreinamento Existente: ${stationName}\nInício: ${conflictStart}\nFim: ${conflictEnd}\n\nNão é permitido múltiplos treinamentos simultâneos.`
        };
    }
    return { isValid: true };
};

/**
 * Valida a criação de um registro TROCA_ADM (rodízio temporário de posto ADM).
 * Verifica:
 * 1. Se o funcionário está alocado no ADM na data de início (PHT ou PHTT com value='ADM').
 * 2. Se o rodízio sem data fim não viola o fim do registro ADM base.
 * 3. Se a data fim do rodízio não ultrapassa a data fim do registro ADM base.
 * 4. Se não há outro registro TROCA_ADM sobreposto.
 */
export const validateTrocaAdmLogic = (
    records: EmployeeRecord[],
    newStartDate: string,
    newEndDate: string | undefined,
    editingRecordId?: string
): ValidationResult => {
    const fmt = (d: string) => { const [y, m, day] = d.split('-'); return `${day}/${m}/${y}`; };

    // 0. Bloquear se houver REFORCO no período
    const effectiveEndForCheck = newEndDate || '9999-12-31';
    const reforcoConflict = records.find(r =>
        r.type === 'REFORCO' &&
        r.id !== editingRecordId &&
        r.startDate <= effectiveEndForCheck &&
        (!r.endDate || r.endDate >= newStartDate)
    );
    if (reforcoConflict) {
        const day = fmt(reforcoConflict.startDate);
        return {
            isValid: false,
            message: `O funcionário possui um registro de Reforço/Permuta em ${day} dentro do período informado. Altere diretamente esse registro para mudar o posto — não é necessário criar um rodízio.`
        };
    }

    // 1. Registro ADM base ativo na data de início
    const phttBase = records.find(r =>
        r.type === 'PHTT' && r.value === 'ADM' &&
        r.startDate <= newStartDate && (!r.endDate || r.endDate >= newStartDate)
    );
    const phtBase = records
        .filter(r => r.type === 'PHT' && r.value === 'ADM' && r.startDate <= newStartDate)
        .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
    const admBase = phttBase || phtBase;

    if (!admBase) {
        return {
            isValid: false,
            message: 'O funcionário não está alocado no administrativo na data informada. É necessário um PHT ou PHTT ADM ativo.'
        };
    }

    // 2. Rodízio sem data fim — base deve ser também sem data fim
    if (!newEndDate && admBase.endDate) {
        return {
            isValid: false,
            message: `O rodízio não pode ficar em aberto pois o registro ${admBase.type} ADM base tem data de fim em ${fmt(admBase.endDate)}. Informe uma data de fim igual ou anterior a essa data.`
        };
    }

    // 3. Data fim do rodízio não pode ultrapassar a data fim da base
    if (newEndDate && admBase.endDate && newEndDate > admBase.endDate) {
        return {
            isValid: false,
            message: `A data de fim do rodízio (${fmt(newEndDate)}) ultrapassa o fim do registro ${admBase.type} ADM base (${fmt(admBase.endDate)}). O rodízio deve terminar em ${fmt(admBase.endDate)} ou antes.`
        };
    }

    // 4. Sobreposição com outros registros TROCA_ADM
    const effectiveEnd = newEndDate || '9999-12-31';
    const overlapping = records.filter(r =>
        r.type === 'TROCA_ADM' &&
        r.id !== editingRecordId &&
        r.startDate <= effectiveEnd &&
        (!r.endDate || r.endDate >= newStartDate)
    );

    if (overlapping.length > 0) {
        const o = overlapping[0];
        return {
            isValid: false,
            message: `Já existe um rodízio de posto ativo neste período (início: ${fmt(o.startDate)}${o.endDate ? `, fim: ${fmt(o.endDate)}` : ' — em aberto'}). Encerre-o antes de criar outro.`,
            conflicts: overlapping
        };
    }

    return { isValid: true };
};

export interface SanitizationResult {
    sanitizedAllocations: DailyAllocation[];
    removedCount: number;
    conflicts: string[];
    /** Alocações novas descartadas por gerarem o 7º dia sem autorização (vazio sem `opcoes.setimoDia`). */
    bloqueadasSetimoDia: ViolacaoSetimoDia[];
    /** Alocações novas descartadas por deixarem menos de 11h de descanso, sem autorização (mesma opção). */
    bloqueadasIntersticio: ViolacaoIntersticio[];
}

export interface SanitizationOptions {
    /**
     * Liga a regra do 7º dia. Só as alocações NOVAS entram — a pessoa não estava
     * naquele turno em `chavesAnteriores` (`chaveTurnoPessoa`). Sem isto a
     * sanitização se comporta como antes; a chamada de `handleUpdateEmployees`
     * (App.tsx) não passa, porque ali nenhuma alocação é criada.
     */
    setimoDia?: {
        chavesAnteriores: Set<string>;
        stopAllocations: StopAllocation[];
        extraHolidays?: { day: number; month: number; name: string }[];
    };
}

/**
 * Sanitiza uma lista de alocações removendo duplicatas de presença, órfãos e alocações bloqueadas por conflitos.
 */
export const sanitizeAllocations = (
    allocList: DailyAllocation[],
    employees: Employee[],
    shiftCycles: ShiftCycle[],
    shifts: ShiftConfig[],
    absenceTypes: AbsenceType[],
    adminStations: WorkStation[],
    currentSectorId: string,
    opcoes?: SanitizationOptions
): SanitizationResult => {
    const todayStr = getTodayLocal();
    const employeeMap = new Map(employees.map(e => [e.id, e]));
    const saneamento = prepararSaneamento({ shiftCycles, shifts, absenceTypes, adminStations, sectorId: currentSectorId, hoje: todayStr });

    // Conjuntos para rastrear duplicatas precisas e duplicatas de presença (um funcionário por turno)
    const seenExact = new Set<string>();
    const seenPresence = new Set<string>();
    const sanitized: DailyAllocation[] = [];
    const conflicts: string[] = [];

    // Ordenar para priorizar NORMAL em caso de duplicidade de presença
    const sorted = [...allocList].sort((a, b) => {
        if (a.status === 'NORMAL' && b.status !== 'NORMAL') return -1;
        if (a.status !== 'NORMAL' && b.status === 'NORMAL') return 1;
        return 0;
    });

    for (const alloc of sorted) {
        // Deduplicação técnica exata (mesmo slot/pessoa/data/posicao)
        const exactKey = `${alloc.date}|${alloc.shiftId}|${alloc.stationId}|${alloc.employeeId}|${alloc.position}`;
        if (seenExact.has(exactKey)) continue;

        const emp = employeeMap.get(alloc.employeeId);
        if (!emp) {
            conflicts.push(alloc.id);
            continue;
        }

        const isSystem = ehEmpregadoSistema(emp);

        // Deduplicação operacional (Um funcionário em um único posto por turno)
        if (!isSystem) {
            const presenceKey = `${alloc.date}|${alloc.shiftId}|${alloc.employeeId}`;
            if (seenPresence.has(presenceKey)) {
                conflicts.push(alloc.id);
                continue;
            }
            seenPresence.add(presenceKey);
        }

        const shouldRemove = alocacaoSaiPelosRegistros(alloc, emp, saneamento);

        if (shouldRemove) {
            conflicts.push(alloc.id);
        } else {
            seenExact.add(exactKey);
            sanitized.push(alloc);
        }
    }

    // BLOQUEIO 3: 7º dia consecutivo gerado por alocação nova sem autorização.
    // Roda depois das outras regras porque a contagem precisa da lista já limpa.
    let final = sanitized;
    let bloqueadasSetimoDia: ViolacaoSetimoDia[] = [];
    let bloqueadasIntersticio: ViolacaoIntersticio[] = [];
    if (opcoes?.setimoDia) {
        const { chavesAnteriores, stopAllocations, extraHolidays } = opcoes.setimoDia;
        const ctx = { employeesById: employeeMap, stopAllocations, shiftCycles, shifts, extraHolidays, hoje: todayStr };
        const setimo = encontrarAlocacoesQueGeramSetimoDia(alocacoesNovas(sanitized, chavesAnteriores), sanitized, ctx);
        // BLOQUEIO 4: interstício < 11h, sobre o que sobrou do 7º dia — a mesma
        // alocação não sai duas vezes nem é avisada duas vezes.
        const restante = setimo.listaResultante;
        const inter = encontrarAlocacoesQueGeramIntersticio(alocacoesNovas(restante, chavesAnteriores), restante, ctx);
        bloqueadasSetimoDia = setimo.violacoes;
        bloqueadasIntersticio = inter.violacoes;
        [...setimo.violacoes, ...inter.violacoes].forEach(v => conflicts.push(v.alocacao.id));
        // Cópia: a lista usada na contagem ficou indexada por referência
        // (WeakMap de `getWorkPeriodsOnDate`), e quem recebe o resultado o muta
        // (App.tsx empurra marcadores nele).
        final = [...inter.listaResultante];
    }

    return { sanitizedAllocations: final, removedCount: allocList.length - final.length, conflicts, bloqueadasSetimoDia, bloqueadasIntersticio };
};

/**
 * Decide se um posto ficaria composto exclusivamente por empregados com pouca
 * experiência depois de uma mudança de alocação.
 *
 * Extraído de AllocationModal.validateExperienceConstraint para ser compartilhado
 * com o arraste da Escala Diária — a regra precisa valer nos dois caminhos, e uma
 * cópia se descolaria da outra com o tempo. A parte de UI (pedir autorização a
 * Gerente/Admin) fica em cada chamador, porque o arraste avalia o empregado
 * deslocado em silêncio.
 */
export const isTeamExclusivelyInexperiencedAfterChange = (params: {
    candidateEmployee: Employee;
    station: WorkStationWithConfig;
    dateStr: string;
    shiftId: string;
    allocations: DailyAllocation[];
    employees: Employee[];
    workStationConfigs?: WorkStationConfig[];
    /** Alocação que sai do posto nesta mudança (o ocupante substituído). */
    replacedEmployeeId?: string;
}): boolean => {
    const { candidateEmployee, dateStr, shiftId, allocations, employees, workStationConfigs, replacedEmployeeId } = params;

    // Configuração versionada vigente na data: lotação E exigência de experiência.
    // Resolver só a lotação fazia a trava julgar a data com os anos exigidos hoje.
    let minOperators = params.station.minOperators || 1;
    let station = params.station;
    if (workStationConfigs) {
        const activeConfig = workStationConfigs
            .filter(c =>
                c.workStationId === station.id &&
                c.effectiveFrom <= dateStr &&
                (!c.effectiveUntil || c.effectiveUntil >= dateStr)
            )
            .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
        if (activeConfig) {
            minOperators = activeConfig.minOperators;
            station = { ...station, requiredExperienceYears: activeConfig.requiredExperienceYears ?? station.requiredExperienceYears };
        }
    }

    const reqYears = station.requiredExperienceYears ?? 3;
    if (reqYears <= 0) return false;

    // Quem continua no posto além do candidato (o substituído sai da conta).
    const otherAllocated = allocations
        .filter(a =>
            a.date === dateStr &&
            a.shiftId === shiftId &&
            a.stationId === station.id &&
            a.employeeId !== candidateEmployee.id &&
            a.employeeId !== replacedEmployeeId
        )
        .map(a => employees.find(e => e.id === a.employeeId))
        .filter((e): e is Employee => !!e);

    const futureTeam = [...otherAllocated, candidateEmployee];

    return isStationExclusivelyInexperienced(futureTeam, station, dateStr, minOperators);
};
