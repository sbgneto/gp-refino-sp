

import { ShiftCycle, Employee, WorkStation, WorkStationWithConfig, DailyAllocation, StopAllocation, ShiftConfig, AbsenceType, EmployeeRecord } from '../types';
import { isDateInRange, toLocalISOString, isNonWorkingDay } from './dateUtils';
import { getShiftCycleAt } from './shiftConfigUtils';
export { getShiftCycleAt };
import { isExperienced } from './proficiency';
import { getSectorSystemIds } from '../data';
import { parseRecordDetails } from './jsonUtils';

/**
 * Verifica se um funcionário possui treinamento prioritário ativo em uma data.
 * Treinamento prioritário impede alocação em postos regulares.
 */
export const hasPriorityTraining = (emp: Employee, dateStr: string): boolean => {
    if (!emp?.history?.records) return false;
    return emp.history.records.some(r => {
        if (r.type !== 'TREINAMENTO') return false;
        if (r.startDate > dateStr) return false;
        if (r.endDate && r.endDate < dateStr) return false;
        const d = parseRecordDetails(r.details);
        return d?.priority === true;
    });
};

/**
 * Verifica se um funcionário está aposentado em uma determinada data.
 * A aposentadoria é considerada a partir da data de início do registro de ausência "APOSENTADORIA".
 */
export const isEmployeeRetiredOnDate = (employee: Employee, date: string | Date): boolean => {
    if (!employee || !employee.history || !employee.history.records) return false;
    const dateStr = typeof date === 'string' ? date : toLocalISOString(date);
    return employee.history.records.some(r =>
        r.type === 'AUSENCIA' &&
        r.value === 'APOSENTADORIA' &&
        dateStr >= r.startDate &&
        (!r.endDate || dateStr <= r.endDate)
    );
};

/**
 * Fora do setor na data: aposentado, ou com inativação valendo (`utils/inativacao.ts`).
 *
 * É o corte de "não aparece mais" da Escala Diária — nem nos disponíveis, nem
 * no quadro de AUSÊNCIAS. Sem ele, quem tem inativação programada aparecia em
 * todo turno do grupo depois da data como ausente, até a data chegar.
 * (Para a disponibilidade, a inativação já é ausência: `hasAbsenceRecordOnDate`.)
 */
export const isEmployeeDesligadoOnDate = (employee: Employee, date: string | Date): boolean => {
    if (isEmployeeRetiredOnDate(employee, date)) return true;
    const dateStr = typeof date === 'string' ? date : toLocalISOString(date);
    return (employee?.history?.records || []).some(r =>
        (r.type as string) === 'INATIVACAO' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
};

/**
 * Empregado é brigadista de emergência na data?
 *
 * A atribuição é temporal como qualquer outra do histórico: quem entrou ou saiu
 * da brigada depois de uma data não era brigadista naquela data. Quem responde
 * por uma data fixa (o ranking de férias, por exemplo) precisa passar a data,
 * nunca olhar só o registro mais recente.
 */
export const isEmployeeBrigadistaOnDate = (employee: Employee, date: string | Date): boolean => {
    if (!employee || !employee.history || !employee.history.records) return false;
    const dateStr = typeof date === 'string' ? date : toLocalISOString(date);
    return employee.history.records.some(r =>
        r.type === 'ATRIBUICAO' &&
        r.value === 'BRIGADISTA' &&
        r.startDate <= dateStr &&
        (!r.endDate || r.endDate >= dateStr)
    );
};

/**
 * Calcula o grupo de turno para uma data específica com base no ciclo de turnos.
 *
 * Conceito de impacto retroativo:
 * - Se passado array de shiftCycles, busca a versão vigente NAQUELA DATA
 * - Se passado um único shiftCycle (legado), usa esse
 * - Permite cálculos históricos com as regras que eram válidas em cada período
 */
export const calculateShiftGroup = (
    date: Date,
    shiftId: string,
    isReinforcement: boolean,
    shiftCycleOrArray?: ShiftCycle | ShiftCycle[]
) => {
    // Lidar com ambos os formatos (legado: ShiftCycle único, novo: array)
    let shiftCycle: ShiftCycle | undefined;

    if (!shiftCycleOrArray) {
        return '??';
    }

    if (Array.isArray(shiftCycleOrArray)) {
        // Novo formato: busca versão vigente naquela data
        const dateStr = toLocalISOString(date);
        shiftCycle = getShiftCycleAt(shiftCycleOrArray, dateStr);
    } else {
        // Formato legado: usa diretamente
        shiftCycle = shiftCycleOrArray;
    }

    if (!shiftCycle) return '??';

    const [y, m, d] = shiftCycle.baseDate.split('-').map(Number);
    const base = new Date(y, m - 1, d);
    base.setHours(0, 0, 0, 0);
    const current = new Date(date);
    current.setHours(0, 0, 0, 0);
    const diffTime = current.getTime() - base.getTime();
    const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
    let dayIndex = diffDays % shiftCycle.cycleLength;
    if (dayIndex < 0) dayIndex += shiftCycle.cycleLength;
    const matrix = isReinforcement ? shiftCycle.reinforcementMatrix : shiftCycle.matrix;
    return matrix[dayIndex]?.[shiftId] || '-';
};

/**
 * Determina qual turno (shiftId) um grupo está trabalhando em uma data específica.
 * Retorna o shiftId correspondente ao grupo naquela data.
 * 
 * Impacto retroativo: busca a versão vigente do ciclo naquela data.
 */
export const getShiftIdForGroupOnDate = (
    date: Date,
    groupCode: string,
    shiftCycleOrArray?: ShiftCycle | ShiftCycle[]
): string | null => {
    // Lidar com ambos os formatos (legado: ShiftCycle único, novo: array)
    let shiftCycle: ShiftCycle | undefined;

    if (!shiftCycleOrArray) {
        return null;
    }

    if (Array.isArray(shiftCycleOrArray)) {
        // Novo formato: busca versão vigente naquela data
        const dateStr = toLocalISOString(date);
        shiftCycle = getShiftCycleAt(shiftCycleOrArray, dateStr);
    } else {
        // Formato legado: usa diretamente
        shiftCycle = shiftCycleOrArray;
    }

    if (!shiftCycle) return null;

    // Resolver o código do grupo (pode vir como ID, Nome ou Código)
    const targetGroup = shiftCycle.groups.find(g =>
        (g.code && g.code === groupCode) ||
        (g.name && g.name === groupCode) ||
        (g.id && g.id === groupCode)
    );
    if (!targetGroup) return null;
    const groupCodeToMatch = targetGroup.code || targetGroup.id;

    const [y, m, d] = shiftCycle.baseDate.split('-').map(Number);
    const base = new Date(y, m - 1, d);
    base.setHours(0, 0, 0, 0);
    const current = new Date(date);
    current.setHours(0, 0, 0, 0);
    const diffTime = current.getTime() - base.getTime();
    const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
    let dayIndex = diffDays % shiftCycle.cycleLength;
    if (dayIndex < 0) dayIndex += shiftCycle.cycleLength;

    const matrix = shiftCycle.matrix;

    // Procurar em qual shiftId este groupCode está neste dayIndex
    for (const [shiftId, groupForShift] of Object.entries(matrix[dayIndex] || {})) {
        if (groupForShift === groupCodeToMatch) {
            return shiftId;
        }
    }

    return null;
};

/**
 * Verifica se o intervalo entre o fim do turno anterior e o início do turno atual é maior que 11 horas.
 * Se for maior que 11h, retorna true (não deve mostrar o raio).
 */
export const isIntervalGreaterThan11Hours = (
    prevDate: Date,
    prevShiftId: string,
    currentDate: Date,
    currentShiftId: string,
    shiftCycles: ShiftCycle[]
): boolean => {
    if (!prevShiftId || !currentShiftId) return false;

    const prevCycle = getShiftCycleAt(shiftCycles, prevDate);
    const currentCycle = getShiftCycleAt(shiftCycles, currentDate);

    if (!prevCycle || !currentCycle) return false;

    const prevShift = prevCycle.shiftsConfig.find(s => (s.id || s.name) === prevShiftId);
    const currentShift = currentCycle.shiftsConfig.find(s => (s.id || s.name) === currentShiftId);

    if (!prevShift || !currentShift) return false;

    // Calcular fim do turno anterior
    const [prevH, prevM] = prevShift.startTime.split(':').map(Number);
    const prevStart = new Date(prevDate);
    prevStart.setHours(prevH, prevM, 0, 0);
    const prevEnd = new Date(prevStart.getTime() + (prevShift.duration || 0) * 60 * 60 * 1000);

    // Calcular início do turno atual
    const [currH, currM] = currentShift.startTime.split(':').map(Number);
    const currStart = new Date(currentDate);
    currStart.setHours(currH, currM, 0, 0);

    const intervalMs = currStart.getTime() - prevEnd.getTime();
    const intervalHours = intervalMs / (1000 * 60 * 60);

    return intervalHours > 11;
};


/**
 * O grupo está escalado num turno colado ao do reforço, sem as 11h de intervalo?
 *
 * Um reforço só é oferecível a quem tem descanso entre ele e a própria escala.
 * O caso que motivou isto: vaga na noite de 11/08 (19:45→07:45) aparecendo para
 * o G3, que entra às 07:45 do dia 12 — zero hora de intervalo. Trabalhar os dois
 * é fisicamente impossível, não é dobra.
 *
 * Olha os DOIS lados. `isFromPreviousShift`, espalhado pelo Diário, só olha para
 * trás: pega a dobra clássica (dia + noite do mesmo dia) e deixa passar a
 * emenda ao contrário, que é justamente a que a Lista de Reforços exibia.
 *
 * Convenção de `shifts` já usada em todo o app: ordenado dentro do dia, com
 * volta na borda (antes do primeiro é o último de ontem).
 */
export const isGroupBlockedByAdjacentShift = (
    group: string | null | undefined,
    date: Date,
    shiftId: string,
    shifts: ShiftConfig[],
    shiftCycles: ShiftCycle[]
): boolean => {
    if (!group || !shiftId || !shifts?.length) return false;

    const idx = shifts.findIndex(s => (s.id || s.name) === shiftId);
    if (idx < 0) return false;

    const idDe = (s: ShiftConfig) => s.id || s.name;

    const anteriorData = new Date(date);
    let anteriorId: string;
    if (idx > 0) {
        anteriorId = idDe(shifts[idx - 1]);
    } else {
        anteriorId = idDe(shifts[shifts.length - 1]);
        anteriorData.setDate(anteriorData.getDate() - 1);
    }

    if (calculateShiftGroup(anteriorData, anteriorId, false, shiftCycles) === group &&
        !isIntervalGreaterThan11Hours(anteriorData, anteriorId, date, shiftId, shiftCycles)) {
        return true;
    }

    const seguinteData = new Date(date);
    let seguinteId: string;
    if (idx < shifts.length - 1) {
        seguinteId = idDe(shifts[idx + 1]);
    } else {
        seguinteId = idDe(shifts[0]);
        seguinteData.setDate(seguinteData.getDate() + 1);
    }

    return calculateShiftGroup(seguinteData, seguinteId, false, shiftCycles) === group &&
        !isIntervalGreaterThan11Hours(date, shiftId, seguinteData, seguinteId, shiftCycles);
};


/**
 * Calcula os anos de experiência com base na data de início.
 *
 * `referenceDate` (YYYY-MM-DD) é a data em que a experiência é medida — numa
 * escala, a data do turno, e não hoje: senão um turno passado enxergava a
 * experiência acumulada até agora, e um futuro deixava de contar o que o
 * empregado terá até lá. Sem ela, mede até hoje (perfil, tooltip).
 */
export const getExperienceYears = (startDate: string, referenceDate?: string) => {
    if (!startDate) return 0;
    const start = new Date(startDate + 'T00:00:00');
    if (isNaN(start.getTime())) return 0;
    const reference = referenceDate ? new Date(referenceDate + 'T00:00:00') : new Date();
    if (isNaN(reference.getTime())) return 0;
    const diffMs = reference.getTime() - start.getTime();
    const years = diffMs / (1000 * 60 * 60 * 24 * 365.25);
    return years;
};

/**
 * Verifica se um funcionário é referência (experiente) no posto na data.
 *
 * Desde o PE-2REF-00190, "experiente" é **Nível de Proficiência >= VS** (Visão
 * Sistêmica), avaliado pela gerência — ver `utils/proficiency.ts`. A regra
 * antiga, por anos de CONHECIMENTO (`requiredYears`, padrão 3), só vale
 * enquanto as avaliações não estão carregadas (`emp.proficiency === undefined`).
 */
export const isEmployeeExperiencedAtStation = (emp: Employee, stationName: string, requiredYears: number, dateStr: string) =>
    isExperienced(emp, stationName, requiredYears, dateStr);

/**
 * Verifica se uma lista de funcionários em um posto constitui uma equipe sem veteranos.
 * Retorna true se houver pelo menos um alocado E todos forem inexperientes.
 * Ignora se o posto tiver apenas 1 vaga (minOperators <= 1).
 */
export const isStationExclusivelyInexperienced = (
    allocatedEmployees: Employee[],
    station: WorkStationWithConfig,
    dateStr: string,
    minOperators: number = 0
) => {
    // Se o posto tiver apenas 1 vaga (ou menos), permite inexperiente sem alerta
    if (minOperators <= 1) return false;

    // Se houver alguma vaga não preenchida (ABERTO), não mostra o alerta até que o posto esteja completo
    if (allocatedEmployees.length < minOperators) return false;

    // `required_experience_years` = 0 desliga o alerta de "posto sem VS" no
    // posto (ausente conta como 3, como sempre contou).
    const requiredYears = station.requiredExperienceYears ?? 3;
    if (requiredYears <= 0) return false;

    const experiencedCount = allocatedEmployees.filter(emp =>
        isEmployeeExperiencedAtStation(emp, station.name, requiredYears, dateStr)
    ).length;

    return experiencedCount === 0;
};

/**
 * PHT/PHTT numérico é ajuste de banco de horas gravado no mesmo tipo de
 * registro — não é grupo.
 */
const ehRegistroDeGrupo = (r: EmployeeRecord) => !!r.value && isNaN(Number(r.value));

/**
 * Ordem de precedência entre dois registros de grupo que valem na mesma data:
 * o de início mais recente vence; empatado, o de fim mais próximo (o mais
 * específico — um PHTT de 2 dias dentro de um de meses); empatado, o lançado
 * por último. Negativo = `a` vence.
 */
const precedenciaDeGrupo = (a: EmployeeRecord, b: EmployeeRecord): number =>
    b.startDate.localeCompare(a.startDate) ||
    (a.endDate || '9999-12-31').localeCompare(b.endDate || '9999-12-31') ||
    (b.createdAt || '').localeCompare(a.createdAt || '') ||
    (b.id || '').localeCompare(a.id || '');

/** O mais precedente dos registros que passam no filtro — uma varredura, sem array intermediário (roda por empregado × célula na Escala Diária). */
const maisPrecedente = (records: EmployeeRecord[] | undefined, aceita: (r: EmployeeRecord) => boolean): EmployeeRecord | undefined => {
    let melhor: EmployeeRecord | undefined;
    if (!records) return melhor;
    for (const r of records) {
        if (aceita(r) && (!melhor || precedenciaDeGrupo(r, melhor) < 0)) melhor = r;
    }
    return melhor;
};

/**
 * PHTT que vale na data. A ÚNICA forma de resolver o PHTT — não use
 * `records.find(PHTT vigente)`.
 *
 * Os registros chegam sem ordem garantida (o `jsonb_agg` de
 * `get_sector_employees` não ordenava, e o Realtime troca registros de lugar no
 * array), e há PHTT sobreposto com grupos diferentes: um ADM de meses com um G4
 * de dois dias dentro. Com `find`, o grupo daqueles dois dias dependia da ordem
 * do array — a pessoa aparecia e sumia do turno entre uma carga e outra, e a
 * sanitização podia apagar a alocação certa. Regra: `precedenciaDeGrupo`.
 *
 * ⚠️ Replicada em Deno (par 11 de replicas.md): `phttNaData` (escala-ics/ics.ts)
 * e `groupOnDate`/`postoAdmOnDate` (send-shift-notifications).
 */
export const getPhttVigente = (records: EmployeeRecord[] | undefined, dateStr: string, excludeRecordId?: string): EmployeeRecord | undefined =>
    maisPrecedente(records, r =>
        r.type === 'PHTT' &&
        r.id !== excludeRecordId &&
        r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr) &&
        ehRegistroDeGrupo(r)
    );

/** Último PHT até a data (mesma precedência de `getPhttVigente`, mesmo registro de réplica). */
export const getPhtVigente = (records: EmployeeRecord[] | undefined, dateStr: string, excludeRecordId?: string): EmployeeRecord | undefined =>
    maisPrecedente(records, r =>
        r.type === 'PHT' &&
        r.id !== excludeRecordId &&
        r.startDate <= dateStr &&
        ehRegistroDeGrupo(r)
    );

/**
 * REFORCO (reforço ou permuta) que vale para o turno na data.
 *
 * Com `shiftId`, o registro que declara outro turno em `details.shiftId` não
 * conta — um reforço ADM de dia não tira a pessoa da noite do próprio grupo.
 * Registro antigo sem `details.shiftId` vale para o dia inteiro, como sempre
 * valeu. Havendo mais de um, o que declara o turno vence o genérico, e depois o
 * lançado por último — nunca a ordem do array.
 */
export const getReforcoNoTurno = (
    records: EmployeeRecord[] | undefined,
    dateStr: string,
    shiftId?: string
): { record: EmployeeRecord; details: any } | undefined => {
    let melhor: { record: EmployeeRecord; details: any; doTurno: boolean } | undefined;
    for (const { record: r, details } of getReforcosNoTurno(records, dateStr, shiftId)) {
        const doTurno = !!(shiftId && details.shiftId);
        if (!melhor ||
            (doTurno && !melhor.doTurno) ||
            (doTurno === melhor.doTurno && precedenciaDeGrupo(r, melhor.record) < 0)) {
            melhor = { record: r, details, doTurno };
        }
    }
    return melhor && { record: melhor.record, details: melhor.details };
};

/**
 * Todos os REFORCO da data que valem para o turno (mesmo filtro de
 * `getReforcoNoTurno`; sem `shiftId`, todos os do dia). Para quem precisa
 * perguntar "algum deles é para o ADM / para este grupo?" sem depender de qual
 * veio primeiro no array.
 */
export const getReforcosNoTurno = (
    records: EmployeeRecord[] | undefined,
    dateStr: string,
    shiftId?: string
): { record: EmployeeRecord; details: any }[] => {
    const out: { record: EmployeeRecord; details: any }[] = [];
    for (const r of records || []) {
        if (r.type !== 'REFORCO' || r.startDate !== dateStr) continue;
        const details = parseRecordDetails(r.details) || {};
        const turnoDoRegistro = details.shiftId as string | undefined;
        if (shiftId && turnoDoRegistro && turnoDoRegistro !== shiftId) continue;
        out.push({ record: r, details });
    }
    return out;
};

/**
 * Verifica se um funcionário está disponível para um grupo alvo em uma data específica.
 */
export const isEmployeeAvailableForGroup = (emp: Employee, date: Date, targetGroup: string, shiftId?: string, shiftCycles?: ShiftCycle[], shifts?: ShiftConfig[], extraHolidays?: { day: number; month: number; name: string }[]) => {
    const dateStr = toLocalISOString(date);

    // 0. Verificar Status do Funcionário (Falhar rápido se inativo)
    if (emp.status === 'INACTIVE') return false;

    // 1. Verificar Ausências (Falhar rápido)
    // targetGroup é repassado para que ausências "somente turno" (FOLGA POR PERMUTA,
    // DÉBITO DE HORAS) não bloqueiem o empregado em grupos diferentes do seu.
    if (isEmployeeAbsentOnDate(emp, date, shiftCycles, shifts, undefined, targetGroup)) {
        return false;
    }

    // 2. Determinar o grupo EFETIVO do funcionário para o dia (Prioridade: Reforço > PHTT > PHT)
    const records = emp.history?.records;
    const reforco = getReforcoNoTurno(records, dateStr, shiftId);
    // Se o valor for REFORCO, é uma Dobra de Turno
    const isDoubleShift = reforco?.record.value === 'REFORCO';
    const effectiveGroup: string | null = (reforco?.details?.group as string | undefined) || getOriginalGroupOnDate(emp, date);

    // 3. Comparar com o alvo
    // Se for uma Dobra de Turno (REFORCO), o funcionário está disponível para AMBOS o grupo efetivo (alvo do Reforço) E seu grupo original.
    if (isDoubleShift && targetGroup === getOriginalGroupOnDate(emp, date)) return true;

    return effectiveGroup === targetGroup;
};

/**
 * Obtém o grupo efetivo do funcionário em uma data (considerando Reforço, PHTT e PHT).
 */
export const getEffectiveGroupOnDate = (emp: Employee, date: Date, shiftId?: string): string | null => {
    const dateStr = toLocalISOString(date);

    // 1. Registro de REFORCO para a data (e o turno, quando informado)
    const reforcoGroup = getReforcoNoTurno(emp.history?.records, dateStr, shiftId)?.details?.group;
    if (reforcoGroup) return reforcoGroup;

    // 2. PHTT vigente, senão 3. último PHT
    return getOriginalGroupOnDate(emp, date);
};

/**
 * Obtém o grupo original do funcionário em uma data (ignorando Reforço, considerando PHTT e PHT).
 */
export const getOriginalGroupOnDate = (emp: Employee, date: Date, excludeRecordId?: string, ignorePHTT: boolean = false): string | null => {
    const dateStr = toLocalISOString(date);
    const records = emp.history?.records;

    // 1. PHTT se presente (Empréstimo/Transferência substitui PHT).
    // Numéricos (banco de horas) e a precedência entre sobrepostos: getPhttVigente.
    if (!ignorePHTT) {
        const phttRecord = getPhttVigente(records, dateStr, excludeRecordId);
        if (phttRecord) return phttRecord.value || null;
    }

    // 2. Último registro de PHT antes da data
    return getPhtVigente(records, dateStr, excludeRecordId)?.value || null;
};

/**
 * Registro que define o posto ADM do empregado na data, na prioridade da grade
 * da Escala Diária e do relatório mensal: rodízio (TROCA_ADM) > PHTT ADM > PHT ADM.
 *
 * O rodízio é registro à parte, não altera o PHT/PHTT — quem lê só o PHT/PHTT
 * mostra o posto de antes do rodízio. ⚠️ Replicado em Deno: `postoAdmNaData`
 * (escala-ics/ics.ts) e `postoAdmOnDate` (send-shift-notifications), par 11 de
 * replicas.md.
 */
export const getAdmStationRecordOnDate = (records: EmployeeRecord[], dateStr: string): EmployeeRecord | undefined => {
    const vigente = (r: EmployeeRecord) => r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr);

    const troca = records.find(r => r.type === 'TROCA_ADM' && vigente(r));
    if (troca) return troca;

    const phtt = getPhttVigente(records, dateStr);
    if (phtt) return phtt.value === 'ADM' ? phtt : undefined;

    const pht = getPhtVigente(records, dateStr);
    return pht?.value === 'ADM' ? pht : undefined;
};

/**
 * `details.admStationId` do registro de `getAdmStationRecordOnDate`: nome (ou id,
 * em registros antigos) do posto, ou os sentinelas `ADM_TRAINING`/`EXTRA`.
 * `null` quando não há posto atribuído.
 */
export const getAdmStationIdOnDate = (records: EmployeeRecord[], dateStr: string): string | null => {
    const fonte = getAdmStationRecordOnDate(records, dateStr);
    const id = String(parseRecordDetails(fonte?.details)?.admStationId ?? '').trim();
    return id && id !== 'ADM' ? id : null;
};

/**
 * Reforço no ADM (`details.group === 'ADM'`) na data, com o posto que ele grava
 * em `details.admStationId` (nome do posto ou `EXTRA`). `null` sem reforço no ADM.
 * Na grade da Escala Diária o reforço vale por cima do rodízio e do PHT/PHTT, e
 * é o que põe o ADM para trabalhar em fim de semana e feriado.
 */
export const getReforcoAdmOnDate = (records: EmployeeRecord[], dateStr: string): { admStationId: string | null; duration: number | null } | null => {
    for (const r of records) {
        if (r.type !== 'REFORCO' || !(r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr))) continue;
        const d = parseRecordDetails(r.details);
        if (d?.group !== 'ADM') continue;
        const id = String(d.admStationId ?? '').trim();
        const duration = Number(d.duration);
        return { admStationId: id && id !== 'ADM' ? id : null, duration: duration > 0 ? duration : null };
    }
    return null;
};

/**
 * Calcula o impacto de horas trabalhadas em uma parada comparando com a jornada original.
 */
export const calculateStopWorkImpact = (
    emp: Employee,
    date: Date,
    stopHours: number,
    shiftCycles: ShiftCycle[],
    extraHolidays?: { day: number; month: number; name: string }[]
): { expectedHours: number; balance: number; group: string } => {
    const group = getOriginalGroupOnDate(emp, date) || 'ADM';
    let expectedHours = 0;

    const shiftId = getShiftIdForGroupOnDate(date, group, shiftCycles);

    if (shiftId) {
        const dateStr = toLocalISOString(date);
        const cycle = getShiftCycleAt(shiftCycles, dateStr);
        const shift = cycle?.shiftsConfig.find(s => (s.id || s.name) === shiftId);
        if (shift) {
            expectedHours = shift.duration || 0;
        }
    } else if (group === 'ADM' || group === 'ADMINISTRATIVO') {
        // Para ADM, a jornada esperada é de 8h em dias úteis e 0h em finais de semana
        if (!isNonWorkingDay(date, extraHolidays)) {
            expectedHours = 8;
        }
    }

    return {
        expectedHours,
        balance: stopHours - expectedHours,
        group
    };
};

/**
 * Nomes de ausência que são restritas ao turno do empregado:
 * o empregado fica ausente apenas do seu próprio turno, mas disponível
 * como candidato para reforço/permuta em outros turnos ou ADM no mesmo dia.
 */
const SHIFT_ONLY_ABSENCE_NAMES = ['DÉBITO DE HORAS', 'FOLGA POR PERMUTA'];

/**
 * Nomes de ausência que podem vir diretamente no campo `type` do registro (formato legado).
 * No formato atual o registro é gravado como `type = 'AUSENCIA'` e o nome vai em `value`.
 */
// INATIVACAO (`utils/inativacao.ts`) entra aqui de propósito: da data da
// inativação em diante a pessoa está fora da escala, como numa ausência sem fim.
// ⚠️ Copiada nas três Edge Functions (escala-ics, send-shift-notifications,
// send-route-notifications) — mudou aqui, muda lá.
export const LEGACY_ABSENCE_TYPE_NAMES = ['DÉBITO DE HORAS', 'FÉRIAS', 'LICENÇA MÉDICA', 'FALTA', 'PARADA', 'PARADA DE MANUTENÇÃO', 'FOLGA BRIGADISTA', 'FOLGA POR PERMUTA', 'INATIVACAO'];

/**
 * Verifica se um registro de ausência é do tipo "somente turno".
 * Retorna o nome da ausência se for, ou null se não for.
 */
export const getShiftOnlyAbsenceName = (rec: { type: string; value: string }): string | null => {
    const absenceName = rec.type === 'AUSENCIA' ? rec.value : rec.type;
    return SHIFT_ONLY_ABSENCE_NAMES.includes(absenceName) ? absenceName : null;
};

/**
 * Verifica se o funcionário possui um registro de ausência vigente em uma data específica.
 *
 * Diferente de {@link isEmployeeAbsentOnDate}, considera APENAS os registros de ausência —
 * não trata empregado inativo como ausente. Use esta versão em cálculos históricos
 * (ex.: horas de treinamento), onde um empregado desligado hoje não deve zerar o passado.
 */
export const hasAbsenceRecordOnDate = (emp: Employee, date: Date, shiftCycles?: ShiftCycle[], shifts?: ShiftConfig[], absenceTypes?: AbsenceType[], targetGroup?: string): boolean => {
    const dateStr = toLocalISOString(date);
    const absenceRec = (emp.history?.records || []).find(rec => {
        // Consideramos ausência se o tipo for 'AUSENCIA' ou se o tipo for um nome de ausência conhecido
        // (Alguns registros podem ter o nome da ausência diretamente no campo 'type')
        const isAbsence = rec.type === 'AUSENCIA' ||
            LEGACY_ABSENCE_TYPE_NAMES.includes(rec.type) ||
            (absenceTypes && absenceTypes.some(at => at.name === rec.type));

        if (isAbsence) {
            const isInRange = rec.startDate <= dateStr && (!rec.endDate || rec.endDate >= dateStr);
            if (!isInRange) return false;

            const absenceName = rec.type === 'AUSENCIA' ? rec.value : rec.type;

            // Lógica especial para DÉBITO DE HORAS
            if (absenceName === 'DÉBITO DE HORAS') {
                let duration = 0;
                try {
                    const details = rec.details ? JSON.parse(rec.details) : {};
                    duration = details.duration || 0;
                } catch (e) { }

                if (duration > 0) {
                    // Obter duração do turno
                    let shiftDuration = 12;
                    if (shiftCycles && shifts) {
                        const group = getOriginalGroupOnDate(emp, date);
                        if (group) {
                            const shiftId = getShiftIdForGroupOnDate(date, group, shiftCycles);
                            const shift = shifts.find(s => s.id === shiftId);
                            if (shift) shiftDuration = shift.duration;
                        }
                    }

                    // Só é ausente se o débito for maior que a metade do turno
                    const isAbsentByDuration = duration > (shiftDuration / 2);
                    if (!isAbsentByDuration) return false;
                }
            }

            // Ausências "somente turno": se targetGroup difere do grupo original,
            // o empregado NÃO é considerado ausente (está disponível para outros turnos)
            if (targetGroup && SHIFT_ONLY_ABSENCE_NAMES.includes(absenceName)) {
                const originalGroup = getOriginalGroupOnDate(emp, date);
                if (originalGroup && targetGroup !== originalGroup) return false;
            }

            return true;
        }
        return false;
    });
    if (absenceRec) return true;
    const legacyAbsence = emp.history.absences.some(abs => isDateInRange(date, abs.dateStart, abs.dateEnd));
    if (legacyAbsence) return true;
    return false;
};

/**
 * Verifica se o funcionário está ausente em uma data específica.
 * Empregado inativo é sempre considerado ausente.
 * Se targetGroup for informado, ausências "somente turno" (DÉBITO DE HORAS, FOLGA POR PERMUTA)
 * são ignoradas quando o targetGroup difere do grupo original do empregado.
 */
export const isEmployeeAbsentOnDate = (emp: Employee, date: Date, shiftCycles?: ShiftCycle[], shifts?: ShiftConfig[], absenceTypes?: AbsenceType[], targetGroup?: string): boolean => {
    if (emp.status === 'INACTIVE') return true;
    return hasAbsenceRecordOnDate(emp, date, shiftCycles, shifts, absenceTypes, targetGroup);
};

/**
 * Obtém o status do funcionário em uma data, incluindo se possui conhecimento para um posto específico.
 */
export const getEmployeeStatusOnDate = (emp: Employee, date: Date, stationName?: string) => {
    const dateStr = toLocalISOString(date);

    // 0. Verificar Status do Funcionário (Falhar rápido se inativo)
    if (emp.status === 'INACTIVE') return { hasKnowledge: false };

    // Verificar Conhecimento (pelo NOME)
    const hasKnowledge = stationName
        ? (emp.history?.records || []).some(r => r.type === 'CONHECIMENTO' && r.value === stationName && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr))
        : true;

    return { hasKnowledge };
};

/**
 * Retorna uma lista de postos cujos conhecimentos são úteis para preencher a vaga alvo,
 * seja diretamente ou através de uma cadeia de trocas.
 */
export const getUsefulReinforcementSkills = (
    targetStationId: string | string[],
    dateStr: string,
    shiftId: string,
    allocations: DailyAllocation[],
    employees: Employee[],
    workStations: (WorkStation & { minOperators?: number; requiredExperienceYears?: number })[]
): { stationId: string, stationName: string, isDirect: boolean, liberadoPor?: string[] }[] => {

    const usefulStations = new Map<string, { name: string, isDirect: boolean }>();
    // Posto indireto -> quem está nele e poderia sair para cobrir a cadeia. O
    // reforço entra no lugar de um deles; é o que permite dizer, depois, se o
    // posto fica sem VS quando essa pessoa sai (`calculateReinforcementNeeds`).
    const liberadoPor = new Map<string, Set<string>>();
    const visited = new Set<string>();
    const targetIds = Array.isArray(targetStationId) ? targetStationId : [targetStationId];
    const queue = [...targetIds];

    // Adiciona os postos alvo iniciais como competências diretas necessárias
    targetIds.forEach(id => {
        const targetStation = workStations.find(s => s.id === id);
        if (targetStation) {
            usefulStations.set(id, { name: targetStation.name, isDirect: true });
            visited.add(id);
        }
    });

    // Mapeamento de quem está ocupando o quê neste turno
    // Alocação -> EmployeeID -> CurrentStationID
    const occupiedStations = new Map<string, string>(); // StationID -> EmployeeID
    const employeeCurrentStation = new Map<string, string>(); // EmployeeID -> StationID

    const ocupantesPorPosto = new Map<string, string[]>(); // StationID -> EmployeeIDs

    allocations.forEach(alloc => {
        if (alloc.date === dateStr && alloc.shiftId === shiftId) {
            occupiedStations.set(alloc.stationId, alloc.employeeId);
            employeeCurrentStation.set(alloc.employeeId, alloc.stationId); // Correção: Usar employeeCurrentStation
            const lista = ocupantesPorPosto.get(alloc.stationId);
            if (lista) lista.push(alloc.employeeId); else ocupantesPorPosto.set(alloc.stationId, [alloc.employeeId]);
        }
    });

    const empregadoPorId = new Map(employees.map(e => [e.id, e]));

    /**
     * Quem está no turno só remaneja para o posto se a mudança não fechar o
     * posto só com VO — a mesma trava da alocação (`validateExperienceConstraint`)
     * e da varinha. Sem isso, um VO que sabe o posto vago abria a cadeia
     * inteira: o HANDERSON (VO na ÁREA U-650) "liberava" o PAINEL U-01 para
     * completar a ÁREA com o JONAS (outro VO), e o reforço aparecia como útil
     * em todos os postos do turno.
     *
     * Quem fica no posto: no posto vago, todos os ocupantes; no posto indireto,
     * os ocupantes menos alguém da cadeia que sai dele (basta um que dê certo).
     */
    const podeRemanejarPara = (emp: Employee, station: typeof workStations[number]): boolean => {
        const minOperators = station.minOperators ?? 1;
        const anos = station.requiredExperienceYears ?? 3;
        if (minOperators <= 1 || anos <= 0) return true;
        if (isEmployeeExperiencedAtStation(emp, station.name, anos, dateStr)) return true;

        const ocupantes = (ocupantesPorPosto.get(station.id) || []).filter(id => id !== emp.id);
        const ficaSemVS = (quemFica: string[]) =>
            quemFica.length + 1 >= minOperators && !quemFica.some(id => {
                const e = empregadoPorId.get(id);
                return !!e && isEmployeeExperiencedAtStation(e, station.name, anos, dateStr);
            });

        if (usefulStations.get(station.id)?.isDirect) return !ficaSemVS(ocupantes);
        const quemSai = Array.from(liberadoPor.get(station.id) || []).filter(id => id !== emp.id);
        return quemSai.some(sai => !ficaSemVS(ocupantes.filter(id => id !== sai)));
    };

    while (queue.length > 0) {
        const neededStationId = queue.shift()!;
        const neededStation = workStations.find(s => s.id === neededStationId);
        if (!neededStation) continue;

        // Quem sabe operar o posto necessário? (Apenas funcionários ativos)
        const capableEmployees = employees.filter(emp => emp.status === 'ACTIVE' &&
            (emp.history?.records || []).some(r =>
                r.type === 'CONHECIMENTO' &&
                r.value === neededStation.name &&
                r.startDate <= dateStr &&
                (!r.endDate || r.endDate >= dateStr)
            )
        );

        // Para cada pessoa capaz...
        for (const emp of capableEmployees) {
            if (employeeCurrentStation.has(emp.id) && !podeRemanejarPara(emp, neededStation)) continue;
            // Se essa pessoa JÁ está alocada em OUTRO posto neste turno...
            const currentStationId = employeeCurrentStation.get(emp.id); // Correção: Usar employeeCurrentStation

            if (currentStationId && currentStationId !== neededStationId && usefulStations.get(currentStationId)?.isDirect === false) {
                const movers = liberadoPor.get(currentStationId);
                if (movers) movers.add(emp.id);
            }

            if (currentStationId && currentStationId !== neededStationId && !visited.has(currentStationId)) {
                // ...então o posto atual dela TAMBÉM é um ponto de entrada válido para um reforço!
                // (Se colocarmos um reforço no posto dela, ela fica livre para assumir o 'neededStationId')

                const stationInfo = workStations.find(s => s.id === currentStationId);
                if (stationInfo) {
                    usefulStations.set(currentStationId, { name: stationInfo.name, isDirect: false });
                    liberadoPor.set(currentStationId, new Set([emp.id]));
                    visited.add(currentStationId);
                    queue.push(currentStationId); // Continua a busca a partir deste novo posto
                }
            }
        }
    }

    return Array.from(usefulStations.entries()).map(([id, info]) => ({
        stationId: id,
        stationName: info.name,
        isDirect: info.isDirect,
        ...(info.isDirect ? {} : { liberadoPor: Array.from(liberadoPor.get(id) || []) })
    })).sort((a, b) => {
        if (a.isDirect && !b.isDirect) return -1;
        if (!a.isDirect && b.isDirect) return 1;
        return a.stationName.localeCompare(b.stationName);
    });
};

/**
 * Obtém os períodos de trabalho (início e fim) de um funcionário em uma data.
 * Considera alocações e disponibilidade.
 */
/**
 * Índices por referência de array, para `getWorkPeriodsOnDate`.
 *
 * A função é chamada por funcionário × dia pelos laços de jornada, e cada
 * chamada varria os arrays completos de alocação, mais um `find` linear em
 * `shifts` por alocação encontrada. Com 98 funcionários era o maior custo
 * isolado ao abrir a Escala Diária (~490 ms de self-time no profile).
 *
 * A chave é a referência do array: o TanStack Query preserva a referência entre
 * refetches com dados iguais e cria uma nova quando mudam, então o índice
 * invalida sozinho. Pressupõe que os arrays não são mutados no lugar — dados de
 * query são tratados como imutáveis no projeto.
 */
const idxPorPessoaData = new WeakMap<object, Map<string, unknown[]>>();
const idxTurnosPorChave = new WeakMap<object, Map<string, ShiftConfig>>();

const agruparPorPessoaData = <T extends { employeeId: string; date: string }>(lista: T[]): Map<string, T[]> => {
    const cache = idxPorPessoaData.get(lista);
    if (cache) return cache as Map<string, T[]>;

    const mapa = new Map<string, T[]>();
    for (const a of lista) {
        const chave = `${a.employeeId}\u001f${a.date}`;
        const atual = mapa.get(chave);
        if (atual) atual.push(a);
        else mapa.set(chave, [a]);
    }
    idxPorPessoaData.set(lista, mapa as Map<string, unknown[]>);
    return mapa;
};

/**
 * Indexa turnos por id e por nome, reproduzindo `find(s => s.id === x || s.name === x)`.
 *
 * A ordem importa: `find` devolve o PRIMEIRO turno cujo id ou nome bate. Por
 * isso a varredura é única, na ordem do array, e a primeira chave a ser gravada
 * vence — duas passadas (nomes e depois ids) inverteriam o resultado quando o
 * nome de um turno coincidisse com o id de outro, ou quando dois turnos
 * compartilhassem o mesmo nome.
 */
const indexarTurnos = (shifts: ShiftConfig[]): Map<string, ShiftConfig> => {
    const cache = idxTurnosPorChave.get(shifts);
    if (cache) return cache;

    const mapa = new Map<string, ShiftConfig>();
    for (const s of shifts) {
        if (s.id != null && !mapa.has(s.id)) mapa.set(s.id, s);
        if (s.name != null && !mapa.has(s.name)) mapa.set(s.name, s);
    }
    idxTurnosPorChave.set(shifts, mapa);
    return mapa;
};

export const getWorkPeriodsOnDate = (
    emp: Employee,
    date: Date,
    dailyAllocations: DailyAllocation[],
    stopAllocations: StopAllocation[],
    shiftCycles: ShiftCycle[],
    shifts: ShiftConfig[],
    extraHolidays?: { day: number; month: number; name: string }[]
): { start: Date, end: Date }[] => {
    const dateStr = toLocalISOString(date);
    const periods: { start: Date, end: Date }[] = [];
    const sectorSystemIds = getSectorSystemIds(emp.sectorId);
    const turnoPorChave = indexarTurnos(shifts);
    const chavePessoaData = `${emp.id}\u001f${dateStr}`;

    // 1. Alocações Diárias
    const dayDaily = (agruparPorPessoaData(dailyAllocations).get(chavePessoaData) ?? []).filter(a =>
        a.stationId !== sectorSystemIds.STATION_RELEASE_MARKER
    );
    dayDaily.forEach(a => {
        const shift = turnoPorChave.get(a.shiftId);
        if (shift) {
            const [h, m] = shift.startTime.split(':').map(Number);
            const start = new Date(date);
            start.setHours(h, m, 0, 0);
            const end = new Date(start.getTime() + shift.duration * 60 * 60 * 1000);
            periods.push({ start, end });
        }
    });

    // 2. Alocações de Parada
    const dayStop = agruparPorPessoaData(stopAllocations).get(chavePessoaData) ?? [];
    dayStop.forEach(a => {
        const shift = turnoPorChave.get(a.shiftId);
        if (shift) {
            const [h, m] = shift.startTime.split(':').map(Number);
            const start = new Date(date);
            start.setHours(h, m, 0, 0);
            const end = new Date(start.getTime() + shift.duration * 60 * 60 * 1000);
            periods.push({ start, end });
        } else {
            // Fallback para paradas se não encontrar o turno (assume 12h padrão)
            const start = new Date(date);
            start.setHours(7, 45, 0, 0);
            const end = new Date(start.getTime() + 12 * 60 * 60 * 1000);
            periods.push({ start, end });
        }
    });

    // 3. Disponibilidade (se não houver alocações e não estiver ausente)
    if (periods.length === 0 && !isEmployeeAbsentOnDate(emp, date, shiftCycles, shifts)) {
        const effectiveGroup = getEffectiveGroupOnDate(emp, date);
        if (effectiveGroup === 'ADM') {
            if (!isNonWorkingDay(date, extraHolidays)) {
                const start = new Date(date);
                start.setHours(8, 0, 0, 0);
                const end = new Date(date);
                end.setHours(17, 0, 0, 0);
                periods.push({ start, end });
            }
        } else if (effectiveGroup) {
            const cycle = getShiftCycleAt(shiftCycles, dateStr);
            if (cycle) {
                cycle.shiftsConfig.forEach(s => {
                    const shiftId = s.id || s.name;
                    if (calculateShiftGroup(date, shiftId, false, shiftCycles) === effectiveGroup) {
                        const [h, m] = s.startTime.split(':').map(Number);
                        const start = new Date(date);
                        start.setHours(h, m, 0, 0);
                        const end = new Date(start.getTime() + s.duration * 60 * 60 * 1000);
                        periods.push({ start, end });
                    }
                });
            }
        }
    }

    return periods.sort((a, b) => a.start.getTime() - b.start.getTime());
};

/**
 * Calcula a sequência de dias consecutivos trabalhados terminando em uma data específica.
 * Considera alocações diárias e de parada, e a regra de descanso de 35h.
 */
export const calculateConsecutiveStreak = (
    emp: Employee,
    targetDateStr: string,
    dailyAllocations: DailyAllocation[],
    stopAllocations: StopAllocation[],
    shiftCycles: ShiftCycle[],
    shifts: ShiftConfig[],
    extraHolidays?: { day: number; month: number; name: string }[]
): number => {
    const targetDate = new Date(targetDateStr + 'T00:00:00');
    const targetPeriods = getWorkPeriodsOnDate(emp, targetDate, dailyAllocations, stopAllocations, shiftCycles, shifts);

    if (targetPeriods.length === 0) return 0;

    // Coletar todos os períodos de trabalho nos últimos 40 dias
    const allPeriods: { start: Date, end: Date, dateStr: string }[] = [];
    for (let i = 0; i <= 40; i++) {
        const d = new Date(targetDate);
        d.setDate(d.getDate() - i);
        const dateStr = toLocalISOString(d);

        // Buscar configuração de turnos específica da data para garantir precisão no cálculo do streak
        const cycle = getShiftCycleAt(shiftCycles, dateStr);
        const currentShifts = cycle?.shiftsConfig || shifts;

        const dayPeriods = getWorkPeriodsOnDate(emp, d, dailyAllocations, stopAllocations, shiftCycles, currentShifts, extraHolidays);
        allPeriods.push(...dayPeriods.map(p => ({ ...p, dateStr })));
    }

    // Ordenar por início (mais recente primeiro para facilitar a busca reversa)
    allPeriods.sort((a, b) => b.start.getTime() - a.start.getTime());

    const streakDays = new Set<string>();
    streakDays.add(targetDateStr);

    let currentPeriod = allPeriods.find(p => p.dateStr === targetDateStr);
    if (!currentPeriod) return 0;

    // Percorrer para trás a partir do período atual
    const startIndex = allPeriods.indexOf(currentPeriod);
    for (let i = startIndex; i < allPeriods.length - 1; i++) {
        const curr = allPeriods[i];
        const prev = allPeriods[i + 1];

        const gapHours = (curr.start.getTime() - prev.end.getTime()) / (1000 * 60 * 60);
        if (gapHours < 35) {
            // Adicionar todos os dias entre prev e curr ao streak
            const dPrev = new Date(prev.start);
            const dCurr = new Date(curr.start);
            for (let d = new Date(dPrev); d <= dCurr; d.setDate(d.getDate() + 1)) {
                streakDays.add(toLocalISOString(d));
            }
        } else {
            break;
        }
    }

    return streakDays.size;
};

/**
 * Verifica quantos dias consecutivos o funcionário trabalhou (ou trabalhará) AO REDOR da data alvo.
 * Conta dias anteriores + o dia alvo (assumindo alocação/trabalho) + dias posteriores.
 * Considera a regra de descanso de 35h.
 */
export const checkConsecutiveWorkDays = (
    emp: Employee,
    targetDateStr: string,
    dailyAllocations: DailyAllocation[],
    stopAllocations: StopAllocation[],
    shiftCycles: ShiftCycle[],
    shifts: ShiftConfig[],
    extraHolidays?: { day: number; month: number; name: string }[],
    /**
     * `false` conta a data alvo só se ela já tiver trabalho de fato (alocação,
     * parada ou o turno do próprio grupo). É o "sem" da comparação de
     * `utils/laborCompliance.ts`, que decide se uma alocação GERA o 7º dia.
     */
    assumirTrabalhoNaData: boolean = true
): number => {
    const targetDate = new Date(targetDateStr + 'T00:00:00');

    // Coletar períodos 30 dias antes e 30 dias depois
    const allPeriods: { start: Date, end: Date, dateStr: string }[] = [];
    for (let i = -30; i <= 30; i++) {
        const d = new Date(targetDate);
        d.setDate(d.getDate() + i);
        const dateStr = toLocalISOString(d);

        // Buscar configuração de turnos específica da data
        const cycle = getShiftCycleAt(shiftCycles, dateStr);
        const currentShifts = cycle?.shiftsConfig || shifts;

        const dayPeriods = getWorkPeriodsOnDate(emp, d, dailyAllocations, stopAllocations, shiftCycles, currentShifts, extraHolidays);

        // Se for a data alvo, assumimos que ele VAI trabalhar (para fins de validação preventiva)
        // se não houver períodos já definidos.
        if (i === 0 && dayPeriods.length === 0 && assumirTrabalhoNaData) {
            const cycle = getShiftCycleAt(shiftCycles, targetDateStr);
            const effectiveGroup = getEffectiveGroupOnDate(emp, targetDate);
            if (cycle && effectiveGroup && effectiveGroup !== 'ADM') {
                cycle.shiftsConfig.forEach(s => {
                    if (calculateShiftGroup(targetDate, s.id || s.name, false, shiftCycles) === effectiveGroup) {
                        const [h, m] = s.startTime.split(':').map(Number);
                        const start = new Date(targetDate);
                        start.setHours(h, m, 0, 0);
                        dayPeriods.push({ start, end: new Date(start.getTime() + s.duration * 60 * 60 * 1000) });
                    }
                });
            } else if (effectiveGroup === 'ADM' && !isNonWorkingDay(targetDate, extraHolidays)) {
                const start = new Date(targetDate);
                start.setHours(8, 0, 0, 0);
                dayPeriods.push({ start, end: new Date(start.getTime() + 9 * 60 * 60 * 1000) });
            }
        }

        allPeriods.push(...dayPeriods.map(p => ({ ...p, dateStr })));
    }

    allPeriods.sort((a, b) => a.start.getTime() - b.start.getTime());

    const streakDays = new Set<string>();
    streakDays.add(targetDateStr);

    const targetIndex = allPeriods.findIndex(p => p.dateStr === targetDateStr);
    if (targetIndex === -1) return 0;

    // Expandir para trás
    for (let i = targetIndex; i > 0; i--) {
        const curr = allPeriods[i];
        const prev = allPeriods[i - 1];
        const gapHours = (curr.start.getTime() - prev.end.getTime()) / (1000 * 60 * 60);
        if (gapHours < 35) {
            const dPrev = new Date(prev.start);
            const dCurr = new Date(curr.start);
            for (let d = new Date(dPrev); d <= dCurr; d.setDate(d.getDate() + 1)) {
                streakDays.add(toLocalISOString(d));
            }
        } else {
            break;
        }
    }

    // Expandir para frente
    for (let i = targetIndex; i < allPeriods.length - 1; i++) {
        const curr = allPeriods[i];
        const next = allPeriods[i + 1];
        const gapHours = (next.start.getTime() - curr.end.getTime()) / (1000 * 60 * 60);
        if (gapHours < 35) {
            const dCurr = new Date(curr.start);
            const dNext = new Date(next.start);
            for (let d = new Date(dCurr); d <= dNext; d.setDate(d.getDate() + 1)) {
                streakDays.add(toLocalISOString(d));
            }
        } else {
            break;
        }
    }

    return streakDays.size;
};

/**
 * Calcula as horas totais de reforço em um mês específico
 * Considera a duração do turno (obtida de shifts) ou 8h para ADM
 */
export const calculateMonthReinforcementHours = (
    records: any[],
    shifts: any[],
    targetMonth: number,
    targetYear: number,
    adminReinforcementHours: number = 8,
    allocations: any[] = [],
    justifications: any[] = [],
    sectorId: string = '1',
    employeeId?: string,
    stopAllocations: any[] = [],
    shiftCycles: any[] = [],
    employee?: any,
    maintenanceStops: any[] = []
): number => {
    let totalHours = 0;

    // 0. Preparar Mapa de Horas de Parada para lookup rápido
    const stopShiftsMap = new Map<string, number>();
    (maintenanceStops || []).forEach(stop => {
        (stop.stages || []).forEach((stage: any) => {
            (stage.shifts || []).forEach((shift: any) => {
                stopShiftsMap.set(shift.id, shift.durationHours);
            });
        });
    });

    // --- SOMAR HORAS EXTRAS/DÉBITOS DIRETAMENTE DAS ALOCAÇÕES ---
    if (employeeId && allocations.length > 0) {
        allocations.forEach(a => {
            if (a.employeeId === employeeId) {
                const d = new Date(a.date + 'T00:00:00');
                if (d.getMonth() === targetMonth && d.getFullYear() === targetYear) {
                    const details = parseRecordDetails(a.details);
                    if (details) {
                        if (details.overtimeHours) {
                            const val = Number(details.overtimeHours);
                            if (!isNaN(val)) totalHours += val;
                        }
                        if (details.debtHours) {
                            const val = Number(details.debtHours);
                            if (!isNaN(val)) totalHours -= val;
                        }
                    }
                }
            }
        });
    }

    // --- SOMAR SALDO DE PARADAS DE MANUTENÇÃO ---
    // O saldo é a diferença entre horas alocadas na parada e a capacidade de escala do dia
    // Devemos iterar sobre os períodos de PARADA no histórico do funcionário para capturar saldos e débitos
    const paradaRecordsInMonth = records.filter(r =>
        (r.type === 'AUSENCIA' && (r.value === 'PARADA' || r.value === 'PARADA DE MANUTENÇÃO'))
    );

    for (const rec of paradaRecordsInMonth) {
        const start = new Date(rec.startDate + 'T00:00:00');
        const monthStart = new Date(targetYear, targetMonth, 1);
        const monthEnd = new Date(targetYear, targetMonth + 1, 0);
        const end = rec.endDate ? new Date(rec.endDate + 'T00:00:00') : monthEnd;

        const loopStart = start > monthStart ? start : monthStart;
        const loopEnd = end < monthEnd ? end : monthEnd;

        for (let d = new Date(loopStart); d <= loopEnd; d.setDate(d.getDate() + 1)) {
            const dateStr = toLocalISOString(d);

            // Soma horas de todas as alocações do dia nesta parada
            const dayStopHours = (stopAllocations || [])
                .filter(a => a.employeeId === employeeId && a.date === dateStr)
                .reduce((sum, a) => {
                    const shift = (shifts || []).find(s => s.id === a.shiftId);
                    const duration = shift?.duration || stopShiftsMap.get(a.shiftId) || 0;
                    const val = Number(duration);
                    return sum + (isNaN(val) ? 0 : val);
                }, 0);

            // IMPORTANTE: Aqui usamos a mesma lógica do Ranking para garantir paridade
            const impact = calculateStopWorkImpact(employee, d, dayStopHours, shiftCycles);
            if (!isNaN(impact.balance)) {
                totalHours += impact.balance;
            }
        }
    }

    const reforcoRecords = records.filter(r => {
        // Agora incluímos PHT (Débito) no cálculo do saldo mensal
        if (r.type !== 'REFORCO' && r.type !== 'PHT') return false;

        // PHT só conta se for um valor numérico negativo (débito)
        if (r.type === 'PHT') {
            const val = Number(r.value || 0);
            if (isNaN(val) || val >= 0) return false;
        }

        const rDate = new Date(r.startDate + 'T00:00:00');
        if (rDate.getMonth() !== targetMonth || rDate.getFullYear() !== targetYear) return false;

        return true;
    });

    const fallbackShiftHours = (shifts || []).length > 0
        ? Math.max(0, ...(shifts || []).map(s => {
            const d = Number(s.duration || s.durationHours || 0);
            return isNaN(d) ? 0 : d;
        }))
        : 8;

    for (const record of reforcoRecords) {
        // REGRA: Reforços do tipo PERMUTA (não remunerados) não contam para o saldo de horas extras
        if (record.value === 'PERMUTA') continue;

        let hours = 0;

        // Se é PHT (Débito)
        if (record.type === 'PHT') {
            const val = Number(record.value || 0);
            hours = isNaN(val) ? 0 : val; // Já é negativo
        }
        // Se é REFORCO
        else if (record.details) {
            const details = parseRecordDetails(record.details);
            if (details) {
                // PRIORIDADE 1: Duração explícita no registro
                if (details.duration) {
                    hours = Number(details.duration);
                }
                // PRIORIDADE 2: Lógica baseada no grupo/turno
                else if (details.group === 'ADM') {
                    hours = adminReinforcementHours;
                } else if (details.shiftId && (shifts || []).length > 0) {
                    // Encontrar o turno pelo ID e pegar sua duração
                    const shift = (shifts || []).find((s: any) => s.id === details.shiftId);
                    const dur = shift?.duration ?? shift?.durationHours ?? 0;
                    hours = Number(dur);
                }

                // Fallback igual ao StatisticsView
                if (hours === 0 || isNaN(hours)) {
                    hours = details.group === 'ADM' ? adminReinforcementHours : fallbackShiftHours;
                }
            } else {
                hours = fallbackShiftHours;
            }
        } else {
            hours = fallbackShiftHours;
        }

        if (!isNaN(hours)) {
            totalHours += hours;
        }
    }

    // --- SUBTRAIR DÉBITO DE HORAS ---
    const debitoRecords = records.filter(r => {
        if (r.type !== 'AUSENCIA' || r.value !== 'DÉBITO DE HORAS') return false;

        const start = new Date(r.startDate + 'T00:00:00');
        const end = new Date((r.endDate || r.startDate) + 'T00:00:00');
        const targetStart = new Date(targetYear, targetMonth, 1);
        const targetEnd = new Date(targetYear, targetMonth + 1, 0);
        return start <= targetEnd && end >= targetStart;
    });

    for (const record of debitoRecords) {
        let duration = 0;
        try {
            const details = record.details ? JSON.parse(record.details) : {};
            duration = details.duration || 0;
        } catch (e) { }

        if (duration > 0) {
            const start = new Date(record.startDate + 'T00:00:00');
            const end = new Date((record.endDate || record.startDate) + 'T00:00:00');
            for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
                if (d.getMonth() === targetMonth && d.getFullYear() === targetYear) {
                    totalHours -= duration;
                }
            }
        }
    }

    // --- SOMAR BANCO DE HORAS PHTT ---
    const phttRecords = (records || []).filter(r => r.type === 'PHTT');
    for (const record of phttRecords) {
        const rDate = new Date(record.startDate + 'T00:00:00');
        if (rDate.getMonth() === targetMonth && rDate.getFullYear() === targetYear) {
            try {
                const details = record.details ? JSON.parse(record.details) : null;
                if (details?.isBankHours && details.bankHoursValue) {
                    totalHours += Number(details.bankHoursValue);
                }
            } catch (e) { }
        }
    }

    return parseFloat(totalHours.toFixed(2));
};

/**
 * Calcula a razão de Saldo AF para um grupo.
 * ADM: fixo 0.4 (trabalha 5, folga 2 -> 2/5 = 0.4)
 * Turno: Folgas / Dias de Trabalho no ciclo
 */
export const getGroupSaldoRatio = (
    groupCode: string,
    date: Date,
    shiftCycles: ShiftCycle[]
): number => {
    if (groupCode === 'ADM' || groupCode === 'ADMINISTRATIVO') return 0.4;

    const cycle = getShiftCycleAt(shiftCycles, toLocalISOString(date));
    if (!cycle) return 1.5; // Fallback comum (35 dias: 14 trab, 21 folga -> 21/14=1.5)

    // Resolver o código do grupo (pode vir como ID, Nome ou Código)
    const targetGroup = cycle.groups.find(g =>
        (g.code && g.code === groupCode) ||
        (g.name && g.name === groupCode) ||
        (g.id && g.id === groupCode)
    );
    if (!targetGroup) return 1.5;
    const groupCodeToMatch = targetGroup.code || targetGroup.id;

    // Contar dias de trabalho vs folga para este grupo no ciclo
    let workDays = 0;
    let offDays = 0;

    for (let i = 0; i < cycle.cycleLength; i++) {
        let works = false;
        const tasks = cycle.matrix[i] || {};
        for (const gCode of Object.values(tasks)) {
            if (gCode === groupCodeToMatch) {
                works = true;
                break;
            }
        }
        if (works) workDays++;
        else offDays++;
    }

    if (workDays === 0) return 0;
    return offDays / workDays;
};

/**
 * Retorna o valor de saldo para um dia específico e grupo.
 * ADM: Fim de semana = -1, Dias de semana (incluindo feriados) = +0.4
 * Turno: Trabalha = +Ratio, Folga = -1
 */
export const getDaySaldoValue = (
    date: Date,
    groupCode: string,
    shiftCycles: ShiftCycle[]
): number => {
    const code = groupCode?.toUpperCase();
    if (code === 'ADM' || code === 'ADMINISTRATIVO') {
        const day = date.getDay();
        if (day === 0 || day === 6) return -1; // Sábado ou Domingo
        return 0.4; // Segunda a Sexta (mesmo feriado)
    }

    const works = getShiftIdForGroupOnDate(date, groupCode, shiftCycles) !== null;
    if (works) {
        return getGroupSaldoRatio(groupCode, date, shiftCycles);
    }
    return -1;
};

/**
 * Retorna as horas de trabalho para um dia específico e grupo.
 * ADM: Dias de semana = adminHours, Fim de semana = 0
 * Turno: Trabalha = Duração do turno, Folga = 0
 */
export const getDayWorkHours = (
    date: Date,
    groupCode: string,
    shiftCycles: ShiftCycle[],
    adminHours: number = 8,
    extraHolidays?: { day: number; month: number; name: string }[]
): number => {
    const code = groupCode?.toUpperCase();
    if (code === 'ADM' || code === 'ADMINISTRATIVO') {
        if (isNonWorkingDay(date, extraHolidays)) return 0;
        return adminHours;
    }

    const dateStr = toLocalISOString(date);
    const cycle = getShiftCycleAt(shiftCycles, dateStr);
    if (!cycle) return 0;

    const shiftId = getShiftIdForGroupOnDate(date, groupCode, cycle);
    if (shiftId) {
        const shift = cycle.shiftsConfig.find(s => s.id === shiftId || s.name === shiftId);
        return shift?.duration || 0;
    }
    return 0;
};

/**
 * Soma o saldo AF de um intervalo de datas para um único grupo.
 *
 * É a contagem dia a dia de `getDaySaldoValue`: cada dia em que a pessoa
 * trabalharia soma o ratio do grupo no ciclo (folgas/trabalhados — 1,5 no turno
 * de 12h com 14 trabalhados e 21 de folga) e cada dia de folga soma -1. No ADM,
 * dia útil soma 0,4 e fim de semana -1.
 *
 * Diferente de `calculatePHTTSaldo`, que compara dois grupos: aqui não há troca,
 * o que se mede é o que o próprio período representa de saldo — o caso das
 * férias, em que a pessoa fica fora da escala do começo ao fim.
 *
 * Devolve `null` quando a escala do período não pode ser resolvida: sem grupo,
 * ou sem ciclo de turno vigente em algum dia do intervalo. Isso NÃO é o mesmo
 * que saldo zero — `getShiftIdForGroupOnDate` devolve "não trabalha" tanto para
 * folga quanto para dia sem ciclo, e somar os dois daria um saldo bem negativo
 * com cara de correto (férias anteriores ao primeiro ciclo versionado do setor
 * saíam a -1 por dia). Quem exibe deve omitir o número, não mostrar 0.
 * O ADM escapa da checagem porque seu saldo é dia útil/fim de semana, sem ciclo.
 */
export const calculateRangeSaldoAF = (
    startDateStr: string,
    endDateStr: string,
    groupCode: string,
    shiftCycles: ShiftCycle[]
): number | null => {
    if (!startDateStr || !endDateStr || !groupCode) return null;

    const [startY, startM, startD] = startDateStr.split('-').map(Number);
    const [endY, endM, endD] = endDateStr.split('-').map(Number);
    if (!startY || !endY) return null;

    const code = groupCode.toUpperCase();
    const ehAdministrativo = code === 'ADM' || code === 'ADMINISTRATIVO';

    const end = new Date(endY, endM - 1, endD);
    let total = 0;

    const d = new Date(startY, startM - 1, startD);
    while (d <= end) {
        if (!ehAdministrativo && !getShiftCycleAt(shiftCycles, toLocalISOString(d))) return null;
        total += getDaySaldoValue(d, groupCode, shiftCycles);
        d.setDate(d.getDate() + 1);
    }

    return parseFloat(total.toFixed(2));
};

/**
 * Calcula o Saldo AF total de um registro de PHTT.
 * Compara o que ele teria no grupo original vs o que terá no grupo de destino.
 */
export const calculatePHTTSaldo = (
    startDateStr: string,
    endDateStr: string,
    origGroup: string,
    destGroup: string,
    shiftCycles: ShiftCycle[]
): number => {
    if (!startDateStr || !endDateStr || !origGroup || !destGroup) return 0;

    // Usar split e Date(y, m-1, d) para evitar problemas de fuso horário com strings ISO
    const [startY, startM, startD] = startDateStr.split('-').map(Number);
    const [endY, endM, endD] = endDateStr.split('-').map(Number);

    const start = new Date(startY, startM - 1, startD);
    const end = new Date(endY, endM - 1, endD);

    let total = 0;

    // Criar uma cópia para o loop para não mutar o start
    const d = new Date(start);
    while (d <= end) {
        const destValue = getDaySaldoValue(d, destGroup, shiftCycles);
        const origValue = getDaySaldoValue(d, origGroup, shiftCycles);
        total += (destValue - origValue);

        d.setDate(d.getDate() + 1);
    }

    return parseFloat(total.toFixed(2));
};

/**
 * Calcula a diferença de horas entre o grupo original e o de destino em um PHTT.
 */
export const calculatePHTTBankHours = (
    startDateStr: string,
    endDateStr: string,
    origGroup: string,
    destGroup: string,
    shiftCycles: ShiftCycle[],
    adminHours: number = 8
): number => {
    if (!startDateStr || !endDateStr || !origGroup || !destGroup) return 0;

    const [startY, startM, startD] = startDateStr.split('-').map(Number);
    const [endY, endM, endD] = endDateStr.split('-').map(Number);

    const start = new Date(startY, startM - 1, startD);
    const end = new Date(endY, endM - 1, endD);

    let total = 0;

    const d = new Date(start);
    while (d <= end) {
        const destHours = getDayWorkHours(d, destGroup, shiftCycles, adminHours);
        const origHours = getDayWorkHours(d, origGroup, shiftCycles, adminHours);
        total += (destHours - origHours);

        d.setDate(d.getDate() + 1);
    }

    return parseFloat(total.toFixed(2));
};

/**
 * Calcula o Saldo AF acumulado de um empregado para um determinado ano.
 */
export const getYearlyAccumulatedSaldoAF = (
    employee: Employee,
    year: number
): number => {
    if (!employee.history || !employee.history.records) return 0;

    let total = 0;
    employee.history.records.forEach(r => {
        if (r.type === 'PHTT' && r.startDate.startsWith(year.toString())) {
            try {
                const details = JSON.parse(r.details || '{}');
                if (details.isSaldoAF) {
                    total += (details.saldoAFValue || 0);
                }
            } catch (e) { }
        }
    });

    return parseFloat(total.toFixed(2));
};

/**
 * Calcula o Banco de Horas PHTT acumulado de um empregado para um determinado ano.
 */
export const getYearlyAccumulatedPHTTBankHours = (
    employee: Employee,
    year: number
): number => {
    if (!employee.history || !employee.history.records) return 0;

    let total = 0;
    employee.history.records.forEach(r => {
        if (r.type === 'PHTT' && r.startDate.startsWith(year.toString())) {
            try {
                const details = JSON.parse(r.details || '{}');
                if (details.isBankHours) {
                    total += (details.bankHoursValue || 0);
                }
            } catch (e) { }
        }
    });

    return parseFloat(total.toFixed(2));
};
