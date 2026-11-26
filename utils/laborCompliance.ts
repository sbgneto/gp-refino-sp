/**
 * Conformidade trabalhista: 7º dia consecutivo, interstício e horas extras.
 *
 * Duas pontas usam este módulo, e as duas precisam concordar:
 *
 * - A GRAVAÇÃO: `sanitizeAllocations` (`validationUtils.ts`) descarta a
 *   alocação nova que gera o 7º dia sem autorização, e a Escala Diária pergunta
 *   antes de gravar (`DailySchedule.tsx`, `exigirAutorizacaoSetimoDia`). As duas
 *   chamam `encontrarAlocacoesQueGeramSetimoDia` — se cada uma tivesse sua conta,
 *   a tela deixaria passar o que a sanitização depois apaga.
 * - O ACOMPANHAMENTO: a tela Conformidade Trabalhista (`LaborComplianceView`)
 *   lista as ocorrências do mês com `ocorrenciasDoPeriodo`, inclusive as que já
 *   estavam gravadas antes de a regra existir (essas não são apagadas: não há
 *   como saber se um gerente as autorizou, porque nada registrava isso).
 *
 * "Gerar" o 7º dia é mais estreito que "estar num 7º dia": a alocação só é
 * barrada se, sem ela, a sequência fosse menor. Alocar alguém no posto do
 * próprio turno não acrescenta dia nenhum e passa, mesmo que um reforço
 * anterior já tenha levado a pessoa a sete dias.
 */
import {
    AbsenceType,
    AutorizacaoTrabalhista,
    DailyAllocation,
    Employee,
    EmployeeRecord,
    MaintenanceStop,
    ReinforcementJustification,
    ShiftConfig,
    ShiftCycle,
    StopAllocation,
    WorkStation,
} from '../types';
import { getSectorSystemIds } from '../data';
import { calculateMonthReinforcementHours, calculateShiftGroup, checkConsecutiveWorkDays, getOriginalGroupOnDate, getPhttVigente, getWorkPeriodsOnDate } from './scheduleUtils';
import { getShiftCycleAt } from './shiftConfigUtils';
import { alocacaoSaiPelosRegistros, prepararSaneamento } from './allocationConflicts';
import { toLocalISOString } from './dateUtils';
import { parseRecordDetails } from './jsonUtils';

export const LIMITE_DIAS_CONSECUTIVOS = 7;
export const INTERSTICIO_MINIMO_HORAS = 11;
/** Mesma regra de `checkConsecutiveWorkDays`/`calculateConsecutiveStreak`: descanso menor que isto não quebra a sequência. */
const DESCANSO_QUE_QUEBRA_SEQUENCIA_HORAS = 35;

type Feriados = { day: number; month: number; name: string }[] | undefined;

const STATUS_DE_TRABALHO = new Set<DailyAllocation['status']>(['NORMAL', 'EXTRA', 'PERMUTA']);

// ---------------------------------------------------------------------------
// Autorização
// ---------------------------------------------------------------------------

export type TipoAutorizacao = 'setimoDia' | 'horasExtras' | 'intersticio';

/** Devolve um `details` novo com o carimbo somado ao que já houver. Não muta o original. */
export const carimbarAutorizacao = (
    details: Record<string, unknown> | undefined | null,
    tipos: TipoAutorizacao[],
    usuario: { id: string; name: string; employeeId?: string },
    agora: Date = new Date(),
    /** Datas cobertas, para carimbo em registro de período (PHTT, PHT...): sem isso, um PHT carimbado autorizaria tudo dali em diante. */
    datas?: string[]
): Record<string, unknown> => {
    const anterior = lerAutorizacao(details);
    const carimbo: AutorizacaoTrabalhista = {
        ...(anterior || {}),
        porUserId: usuario.id,
        porNome: usuario.name,
        em: agora.toISOString(),
    };
    if (usuario.employeeId) carimbo.porEmployeeId = usuario.employeeId;
    else delete carimbo.porEmployeeId;
    tipos.forEach(t => { carimbo[t] = true; });
    if (datas) carimbo.datas = [...new Set([...(anterior?.datas || []), ...datas])].sort();
    return { ...(details || {}), autorizacaoTrabalhista: carimbo };
};

/** Lê o carimbo de um `details` de alocação (objeto) ou de registro (JSON em texto). */
export const lerAutorizacao = (details: unknown): AutorizacaoTrabalhista | undefined => {
    let obj: unknown = details;
    if (typeof details === 'string') {
        try { obj = JSON.parse(details); } catch { return undefined; }
    }
    if (!obj || typeof obj !== 'object') return undefined;
    const a = (obj as { autorizacaoTrabalhista?: unknown }).autorizacaoTrabalhista;
    return a && typeof a === 'object' ? a as AutorizacaoTrabalhista : undefined;
};

const reforcosNaData = (emp: Employee, date: string): EmployeeRecord[] =>
    (emp.history?.records || []).filter(r => r.type === 'REFORCO' && r.startDate === date);

/**
 * O carimbo pode estar na alocação ou no registro REFORCO da data: o reforço
 * lançado sem posto (vai para Disponíveis) é posicionado depois pela alocação
 * automática, que não sabe da autorização — ela ficou no registro.
 */
export const autorizacaoNaData = (
    alloc: Pick<DailyAllocation, 'date' | 'details'>,
    emp: Employee | undefined,
    tipo: TipoAutorizacao
): AutorizacaoTrabalhista | undefined => {
    const daAlocacao = lerAutorizacao(alloc.details);
    if (daAlocacao?.[tipo]) return daAlocacao;
    if (!emp) return undefined;
    for (const r of reforcosNaData(emp, alloc.date)) {
        const doRegistro = lerAutorizacao(r.details);
        if (doRegistro?.[tipo]) return doRegistro;
    }
    // Mudança de registro autorizada (PHTT, PHT, TROCA_ADM...): vale só nas
    // datas gravadas no carimbo — um PHT não tem fim.
    for (const r of emp.history?.records || []) {
        if (r.type === 'REFORCO') continue;
        const doRegistro = lerAutorizacao(r.details);
        if (doRegistro?.[tipo] && doRegistro.datas?.includes(alloc.date)) return doRegistro;
    }
    return undefined;
};

// ---------------------------------------------------------------------------
// 7º dia na gravação
// ---------------------------------------------------------------------------

export interface ContextoSetimoDia {
    employeesById: Map<string, Employee>;
    stopAllocations: StopAllocation[];
    shiftCycles: ShiftCycle[];
    shifts: ShiftConfig[];
    extraHolidays?: Feriados;
    /** YYYY-MM-DD. Passado não é checado: a regra vale daqui para frente. */
    hoje: string;
}

export interface ViolacaoSetimoDia {
    alocacao: DailyAllocation;
    /** Dias consecutivos com a alocação. */
    dias: number;
}

/** Identidade de "a pessoa está neste turno", independente do posto e do id da linha. */
export const chaveTurnoPessoa = (a: Pick<DailyAllocation, 'employeeId' | 'date' | 'shiftId'>): string =>
    `${a.employeeId}|${a.date}|${a.shiftId}`;

/**
 * Alocações de `lista` cuja pessoa não estava naquele turno em `anteriores`.
 *
 * Não se compara por `id`: `handleAllocate` recria a linha (id novo) até para
 * editar horas extras de quem já estava no posto, e trocar de posto no mesmo
 * turno não muda quantos dias a pessoa trabalha.
 */
export const alocacoesNovas = (lista: DailyAllocation[], anteriores: Iterable<string>): DailyAllocation[] => {
    const set = anteriores instanceof Set ? anteriores as Set<string> : new Set(anteriores);
    return lista.filter(a => !set.has(chaveTurnoPessoa(a)));
};

const isEmpregadoDeSistema = (emp: Employee): boolean => {
    const ids = getSectorSystemIds(emp.sectorId);
    return emp.id === ids.EMPLOYEE_SYSTEM || emp.name === 'SYSTEM' || emp.shortName === 'SYSTEM';
};

const entraNaChecagem = (alloc: DailyAllocation, emp: Employee, hoje: string): boolean =>
    STATUS_DE_TRABALHO.has(alloc.status) &&
    alloc.date >= hoje &&
    emp.status === 'ACTIVE' &&
    !isEmpregadoDeSistema(emp) &&
    alloc.stationId !== getSectorSystemIds(emp.sectorId).STATION_RELEASE_MARKER;

/** A pessoa sem o REFORCO da data: o registro, sozinho, já faz do dia um dia de trabalho. */
const semReforcoNaData = (emp: Employee, date: string): Employee => ({
    ...emp,
    history: {
        ...emp.history,
        records: (emp.history?.records || []).filter(r => !(r.type === 'REFORCO' && r.startDate === date)),
    },
});

/**
 * Dias consecutivos em torno da data COM a alocação e SEM ela (e sem o
 * REFORCO da data, que é a outra metade do mesmo reforço).
 */
export const diasConsecutivosComESem = (
    alloc: DailyAllocation,
    lista: DailyAllocation[],
    emp: Employee,
    ctx: Omit<ContextoSetimoDia, 'employeesById' | 'hoje'>
): { com: number; sem: number } => {
    const shifts = getShiftCycleAt(ctx.shiftCycles, alloc.date)?.shiftsConfig || ctx.shifts;
    const com = checkConsecutiveWorkDays(emp, alloc.date, lista, ctx.stopAllocations, ctx.shiftCycles, shifts, ctx.extraHolidays);
    if (com < LIMITE_DIAS_CONSECUTIVOS) return { com, sem: com };
    // A lista "sem" só é montada no caso raro. Array novo, nunca o mesmo mutado:
    // os índices de `getWorkPeriodsOnDate` são por referência (WeakMap).
    const listaSem = lista.filter(a => a.id !== alloc.id);
    const sem = checkConsecutiveWorkDays(
        semReforcoNaData(emp, alloc.date), alloc.date, listaSem, ctx.stopAllocations,
        ctx.shiftCycles, shifts, ctx.extraHolidays, false
    );
    return { com, sem };
};

/**
 * Entre `candidatas` (alocações presentes em `lista`), as que geram o 7º dia
 * sem autorização.
 *
 * Em ordem de data, cada candidata é contada contra o que já existia mais as
 * candidatas ANTERIORES que passaram — nunca contra as posteriores ainda não
 * avaliadas. Contar com elas fazia um lote de dias seguidos (alocação do mês)
 * derrubar tudo depois do 6º: a sequência "em volta" do 8º dia incluía os dias
 * 9..30 do próprio lote. Assim sai o dia que fecha os sete, e o seguinte começa
 * sequência nova.
 */
export const encontrarAlocacoesQueGeramSetimoDia = (
    candidatas: DailyAllocation[],
    lista: DailyAllocation[],
    ctx: ContextoSetimoDia
): { violacoes: ViolacaoSetimoDia[]; listaResultante: DailyAllocation[] } => {
    const violacoes: ViolacaoSetimoDia[] = [];
    const ordenadas = [...candidatas].sort((a, b) => a.date.localeCompare(b.date));
    const idsCandidatas = new Set(candidatas.map(c => c.id));

    // A conta de uma pessoa só lê as linhas dela: listas por pessoa (índice de
    // `getWorkPeriodsOnDate` pequeno), trocadas por cópia a cada aceite (WeakMap).
    const basePorPessoa = new Map<string, DailyAllocation[]>();
    for (const a of lista) {
        if (idsCandidatas.has(a.id)) continue;
        const l = basePorPessoa.get(a.employeeId);
        if (l) l.push(a); else basePorPessoa.set(a.employeeId, [a]);
    }
    const paradasPorPessoa = new Map<string, StopAllocation[]>();
    for (const a of ctx.stopAllocations) {
        const l = paradasPorPessoa.get(a.employeeId);
        if (l) l.push(a); else paradasPorPessoa.set(a.employeeId, [a]);
    }
    const removidas = new Set<string>();

    for (const alloc of ordenadas) {
        const base = basePorPessoa.get(alloc.employeeId) || [];
        const comEla = [...base, alloc];
        const emp = ctx.employeesById.get(alloc.employeeId);

        const confere = !!emp && entraNaChecagem(alloc, emp, ctx.hoje) && !autorizacaoNaData(alloc, emp, 'setimoDia');
        if (confere) {
            const { com, sem } = diasConsecutivosComESem(alloc, comEla, emp!, {
                ...ctx,
                stopAllocations: paradasPorPessoa.get(alloc.employeeId) || [],
            });
            if (com >= LIMITE_DIAS_CONSECUTIVOS && com > sem) {
                violacoes.push({ alocacao: alloc, dias: com });
                removidas.add(alloc.id);
                continue;
            }
        }
        basePorPessoa.set(alloc.employeeId, comEla);
    }

    return {
        violacoes,
        listaResultante: removidas.size > 0 ? lista.filter(a => !removidas.has(a.id)) : lista,
    };
};

// ---------------------------------------------------------------------------
// Interstício na gravação
// ---------------------------------------------------------------------------

export interface ViolacaoIntersticio {
    alocacao: DailyAllocation;
    /** Horas de descanso entre a alocação e o período em conflito (0 = emendado ou sobreposto). */
    horasDescanso: number;
    /** O período a menos de 11h, antes ou depois da alocação. */
    conflito: { data: string; inicio: Date; fim: Date };
    /**
     * O conflito é o turno do PRÓPRIO grupo da pessoa (escala do ciclo, ou
     * alocação NORMAL no turno do grupo dela). É o caso em que o certo costuma
     * ser lançar a ausência nesse turno antes de alocar no outro.
     */
    turnoProprio: boolean;
}

/** Início e fim do turno `shiftId` em `date`, pelos turnos do ciclo vigente na data. */
const periodoDoTurno = (date: string, shiftId: string, ctx: Pick<ContextoSetimoDia, 'shiftCycles' | 'shifts'>): { start: Date; end: Date } | null => {
    const turnos = getShiftCycleAt(ctx.shiftCycles, date)?.shiftsConfig || ctx.shifts;
    const turno = turnos.find(t => t.id === shiftId) || turnos.find(t => t.name === shiftId);
    if (!turno) return null;
    const [h, m] = turno.startTime.split(':').map(Number);
    const start = new Date(date + 'T00:00:00');
    start.setHours(h, m, 0, 0);
    return { start, end: new Date(start.getTime() + turno.duration * 36e5) };
};

const mesmoPeriodo = (a: { start: Date; end: Date }, b: { start: Date; end: Date }) =>
    a.start.getTime() === b.start.getTime() && a.end.getTime() === b.end.getTime();

/**
 * Entre `candidatas` (alocações presentes em `lista`), as que deixam menos de
 * 11h de descanso para outro período da mesma pessoa, sem autorização.
 *
 * "Gera" segue a regra do 7º dia: só alocação NOVA, de hoje em diante, e só se
 * ela acrescenta trabalho — sem ela (e sem o REFORCO da data) a pessoa não
 * tinha aquele mesmo período. Alocar alguém no próprio turno não é barrado.
 *
 * Os períodos do dia da candidata são os de SEM ela: `getWorkPeriodsOnDate` só
 * cai na escala do ciclo quando o dia não tem alocação, e com a candidata no
 * dia o turno do próprio grupo sumiria — a dobra dia→noite passaria calada.
 */
export const encontrarAlocacoesQueGeramIntersticio = (
    candidatas: DailyAllocation[],
    lista: DailyAllocation[],
    ctx: ContextoSetimoDia
): { violacoes: ViolacaoIntersticio[]; listaResultante: DailyAllocation[] } => {
    const violacoes: ViolacaoIntersticio[] = [];
    const ordenadas = [...candidatas].sort((a, b) => a.date.localeCompare(b.date));
    const idsCandidatas = new Set(candidatas.map(c => c.id));

    // Listas por pessoa, trocadas por cópia a cada aceite (índice em WeakMap).
    const basePorPessoa = new Map<string, DailyAllocation[]>();
    for (const a of lista) {
        if (idsCandidatas.has(a.id)) continue;
        const l = basePorPessoa.get(a.employeeId);
        if (l) l.push(a); else basePorPessoa.set(a.employeeId, [a]);
    }
    const paradasPorPessoa = new Map<string, StopAllocation[]>();
    for (const a of ctx.stopAllocations) {
        const l = paradasPorPessoa.get(a.employeeId);
        if (l) l.push(a); else paradasPorPessoa.set(a.employeeId, [a]);
    }
    const removidas = new Set<string>();

    for (const alloc of ordenadas) {
        const base = basePorPessoa.get(alloc.employeeId) || [];
        const emp = ctx.employeesById.get(alloc.employeeId);
        const periodo = periodoDoTurno(alloc.date, alloc.shiftId, ctx);

        if (emp && periodo && entraNaChecagem(alloc, emp, ctx.hoje) && !autorizacaoNaData(alloc, emp, 'intersticio')) {
            const paradas = paradasPorPessoa.get(alloc.employeeId) || [];
            const pessoa = semReforcoNaData(emp, alloc.date);
            const vizinhos: { data: string; start: Date; end: Date }[] = [];
            for (const n of [-1, 0, 1]) {
                const data = somarDias(alloc.date, n);
                const turnos = getShiftCycleAt(ctx.shiftCycles, data)?.shiftsConfig || ctx.shifts;
                getWorkPeriodsOnDate(pessoa, new Date(data + 'T00:00:00'), base, paradas, ctx.shiftCycles, turnos, ctx.extraHolidays)
                    .forEach(p => vizinhos.push({ ...p, data }));
            }

            // Já tinha esse período sem a alocação: ela não acrescenta trabalho.
            const jaTrabalhava = vizinhos.some(v => v.data === alloc.date && mesmoPeriodo(v, periodo));
            let pior: { v: typeof vizinhos[number]; descanso: number } | null = null;
            if (!jaTrabalhava) {
                for (const v of vizinhos) {
                    const descanso = v.start >= periodo.end
                        ? (v.start.getTime() - periodo.end.getTime()) / 36e5
                        : periodo.start >= v.end
                            ? (periodo.start.getTime() - v.end.getTime()) / 36e5
                            : 0; // sobreposto
                    if (descanso < INTERSTICIO_MINIMO_HORAS && (!pior || descanso < pior.descanso)) pior = { v, descanso };
                }
            }

            if (pior) {
                const { v } = pior;
                const alocDoConflito = base.find(a => {
                    if (a.date !== v.data || a.stationId === getSectorSystemIds(emp.sectorId).STATION_RELEASE_MARKER) return false;
                    const p = periodoDoTurno(a.date, a.shiftId, ctx);
                    return !!p && mesmoPeriodo(p, v);
                });
                const ehParada = !alocDoConflito && paradas.some(a => a.date === v.data);
                const grupoOriginal = getOriginalGroupOnDate(emp, new Date(v.data + 'T12:00:00'));
                const turnoProprio = alocDoConflito
                    ? alocDoConflito.status === 'NORMAL' && !!grupoOriginal &&
                      calculateShiftGroup(new Date(v.data + 'T12:00:00'), alocDoConflito.shiftId, false, ctx.shiftCycles) === grupoOriginal
                    : !ehParada; // sem alocação nem parada: veio da escala do ciclo

                violacoes.push({
                    alocacao: alloc,
                    horasDescanso: Math.round(pior.descanso * 100) / 100,
                    conflito: { data: v.data, inicio: v.start, fim: v.end },
                    turnoProprio,
                });
                removidas.add(alloc.id);
                continue;
            }
        }
        basePorPessoa.set(alloc.employeeId, [...base, alloc]);
    }

    return {
        violacoes,
        listaResultante: removidas.size > 0 ? lista.filter(a => !removidas.has(a.id)) : lista,
    };
};

// ---------------------------------------------------------------------------
// Acompanhamento (tela Conformidade Trabalhista)
// ---------------------------------------------------------------------------

export type TipoOcorrencia = 'SETIMO_DIA' | 'INTERSTICIO' | 'HORAS_EXTRAS';

export interface OcorrenciaTrabalhista {
    /** Estável entre recálculos (chave de lista). */
    id: string;
    tipo: TipoOcorrencia;
    employeeId: string;
    /** Data de referência (YYYY-MM-DD): início da sequência, dia do turno que chegou cedo demais, ou 1º do mês. */
    data: string;
    /** SETIMO_DIA: último dia da sequência. */
    dataFim?: string;
    /** SETIMO_DIA: dias consecutivos. */
    dias?: number;
    /** INTERSTICIO: horas de descanso entre os dois períodos (0 = emendado). */
    horasDescanso?: number;
    /** INTERSTICIO: fim do período anterior e início do seguinte. */
    fimAnterior?: Date;
    inicioSeguinte?: Date;
    /** INTERSTICIO: os dois períodos inteiros (data do dia a que pertencem, início e fim). */
    anterior?: { data: string; inicio: Date; fim: Date };
    seguinte?: { data: string; inicio: Date; fim: Date };
    /** HORAS_EXTRAS: horas no mês e o limite do setor. */
    horas?: number;
    limite?: number;
    autorizacao?: AutorizacaoTrabalhista;
    /**
     * SETIMO_DIA: alocações da sequência que acrescentam dia de trabalho (sem
     * elas a pessoa não trabalharia naquele dia). São as candidatas a remover.
     */
    alocacoesExtras?: DailyAllocation[];
}

export interface EntradaOcorrencias {
    employees: Employee[];
    dailyAllocations: DailyAllocation[];
    stopAllocations: StopAllocation[];
    shiftCycles: ShiftCycle[];
    shifts: ShiftConfig[];
    extraHolidays?: Feriados;
    /** Intervalo analisado (YYYY-MM-DD, fechado): um mês, um ano. Os dados precisam cobrir a margem (`faixaDeBusca`). */
    inicio: string;
    fim: string;
    limiteHorasExtras: number;
    horasReforcoAdm: number;
    justifications?: ReinforcementJustification[];
    maintenanceStops?: MaintenanceStop[];
}

/** Dias antes e depois do intervalo olhados para achar sequências e interstícios que cruzam a borda. */
export const MARGEM_DIAS_MES = LIMITE_DIAS_CONSECUTIVOS;

const somarDias = (iso: string, n: number): string => {
    const d = new Date(iso + 'T00:00:00');
    d.setDate(d.getDate() + n);
    return toLocalISOString(d);
};

/** O que buscar no banco para analisar `[inicio, fim]`. */
export const faixaDeBusca = (inicio: string, fim: string): { buscaInicio: string; buscaFim: string } => ({
    buscaInicio: somarDias(inicio, -MARGEM_DIAS_MES),
    buscaFim: somarDias(fim, MARGEM_DIAS_MES),
});

export const intervaloDoAno = (ano: number): { inicio: string; fim: string; buscaInicio: string; buscaFim: string } => {
    const inicio = `${ano}-01-01`;
    const fim = `${ano}-12-31`;
    return { inicio, fim, ...faixaDeBusca(inicio, fim) };
};

/**
 * Meses (0–11) DE `ano` que a ocorrência toca — a sequência de 28/02 a 05/03 é
 * de fevereiro E de março. O ano entra na conta: a de 27/12/2025 a 02/01/2026
 * é só de janeiro na visão de 2026 (sem ele, os dias de dezembro/2025 viravam
 * "mês 11" e acendiam o Dezembro de 2026).
 */
export const mesesDaOcorrencia = (o: Pick<OcorrenciaTrabalhista, 'data' | 'dataFim'>, ano: number): number[] => {
    const meses: number[] = [];
    const [a0, m0] = o.data.split('-').map(Number);
    const [a1, m1] = (o.dataFim || o.data).split('-').map(Number);
    for (let a = a0, m = m0; a < a1 || (a === a1 && m <= m1); m === 12 ? (a++, m = 1) : m++) {
        if (a === ano) meses.push(m - 1);
    }
    return meses;
};

const diasEntre = (inicio: string, fim: string): string[] => {
    const out: string[] = [];
    const d = new Date(inicio + 'T00:00:00');
    const f = new Date(fim + 'T00:00:00');
    for (; d <= f; d.setDate(d.getDate() + 1)) out.push(toLocalISOString(d));
    return out;
};

type Periodo = { start: Date; end: Date; dateStr: string };

const periodosDaPessoa = (
    emp: Employee,
    dias: string[],
    daily: DailyAllocation[],
    stop: StopAllocation[],
    shiftCycles: ShiftCycle[],
    shifts: ShiftConfig[],
    extraHolidays: Feriados
): Periodo[] => {
    const out: Periodo[] = [];
    for (const dateStr of dias) {
        const turnos = getShiftCycleAt(shiftCycles, dateStr)?.shiftsConfig || shifts;
        const ps = getWorkPeriodsOnDate(emp, new Date(dateStr + 'T00:00:00'), daily, stop, shiftCycles, turnos, extraHolidays);
        ps.forEach(p => out.push({ ...p, dateStr }));
    }
    return out.sort((a, b) => a.start.getTime() - b.start.getTime());
};

/**
 * Sequências de dias de trabalho, com a mesma regra de `checkConsecutiveWorkDays`:
 * descanso menor que 35h emenda, e todo dia entre o início de dois períodos
 * emendados conta.
 */
export const sequenciasDeTrabalho = (periodos: Periodo[]): string[][] => {
    const seqs: string[][] = [];
    let atual: Set<string> | null = null;
    for (let i = 0; i < periodos.length; i++) {
        const p = periodos[i];
        const ant = periodos[i - 1];
        const emenda = ant && (p.start.getTime() - ant.end.getTime()) / 36e5 < DESCANSO_QUE_QUEBRA_SEQUENCIA_HORAS;
        if (!atual || !emenda) {
            if (atual) seqs.push([...atual].sort());
            atual = new Set([p.dateStr]);
            continue;
        }
        diasEntre(toLocalISOString(ant.start), toLocalISOString(p.start)).forEach(d => atual!.add(d));
        atual.add(p.dateStr);
    }
    if (atual) seqs.push([...atual].sort());
    return seqs;
};

const pessoasAnalisadas = (employees: Employee[]): Employee[] =>
    employees.filter(e => e.status === 'ACTIVE' && !isEmpregadoDeSistema(e));

export const ocorrenciasSetimoDia = (e: EntradaOcorrencias): OcorrenciaTrabalhista[] => {
    const { inicio, fim } = e;
    const { buscaInicio, buscaFim } = faixaDeBusca(inicio, fim);
    const dias = diasEntre(buscaInicio, buscaFim);
    const out: OcorrenciaTrabalhista[] = [];

    for (const emp of pessoasAnalisadas(e.employees)) {
        const doEmpregado = e.dailyAllocations.filter(a => a.employeeId === emp.id);
        const paradasDoEmpregado = e.stopAllocations.filter(a => a.employeeId === emp.id);
        const periodos = periodosDaPessoa(emp, dias, doEmpregado, paradasDoEmpregado, e.shiftCycles, e.shifts, e.extraHolidays);

        for (const seq of sequenciasDeTrabalho(periodos)) {
            if (seq.length < LIMITE_DIAS_CONSECUTIVOS) continue;
            const ini = seq[0];
            const fimSeq = seq[seq.length - 1];
            if (fimSeq < inicio || ini > fim) continue;

            const naSequencia = new Set(seq);
            const alocacoes = doEmpregado.filter(a =>
                naSequencia.has(a.date) && STATUS_DE_TRABALHO.has(a.status) &&
                a.stationId !== getSectorSystemIds(emp.sectorId).STATION_RELEASE_MARKER
            );

            let autorizacao: AutorizacaoTrabalhista | undefined;
            for (const a of alocacoes) {
                autorizacao = autorizacaoNaData(a, emp, 'setimoDia');
                if (autorizacao) break;
            }
            if (!autorizacao) {
                for (const d of seq) {
                    autorizacao = autorizacaoNaData({ date: d, details: undefined }, emp, 'setimoDia');
                    if (autorizacao) break;
                }
            }

            // Sem ela (e sem o REFORCO da data), a pessoa não trabalharia no dia.
            const alocacoesExtras = alocacoes.filter(a => {
                const semEla = doEmpregado.filter(x => x.id !== a.id);
                const turnos = getShiftCycleAt(e.shiftCycles, a.date)?.shiftsConfig || e.shifts;
                return getWorkPeriodsOnDate(
                    semReforcoNaData(emp, a.date), new Date(a.date + 'T00:00:00'), semEla,
                    paradasDoEmpregado, e.shiftCycles, turnos, e.extraHolidays
                ).length === 0;
            });

            out.push({
                id: `SETIMO_DIA|${emp.id}|${ini}`,
                tipo: 'SETIMO_DIA',
                employeeId: emp.id,
                data: ini,
                dataFim: fimSeq,
                dias: seq.length,
                autorizacao,
                alocacoesExtras,
            });
        }
    }
    return out;
};

export const ocorrenciasIntersticio = (e: EntradaOcorrencias): OcorrenciaTrabalhista[] => {
    const { inicio, fim } = e;
    const vespera = new Date(inicio + 'T00:00:00'); vespera.setDate(vespera.getDate() - 1);
    const dias = diasEntre(toLocalISOString(vespera), fim);
    const out: OcorrenciaTrabalhista[] = [];

    for (const emp of pessoasAnalisadas(e.employees)) {
        const doEmpregado = e.dailyAllocations.filter(a => a.employeeId === emp.id);
        const paradasDoEmpregado = e.stopAllocations.filter(a => a.employeeId === emp.id);
        const periodos = periodosDaPessoa(emp, dias, doEmpregado, paradasDoEmpregado, e.shiftCycles, e.shifts, e.extraHolidays);

        for (let i = 1; i < periodos.length; i++) {
            const ant = periodos[i - 1];
            const p = periodos[i];
            if (p.dateStr < inicio) continue;
            const descanso = (p.start.getTime() - ant.end.getTime()) / 36e5;
            if (descanso >= INTERSTICIO_MINIMO_HORAS) continue;
            // O carimbo vai na alocação que criou o interstício — pode ser
            // qualquer uma das duas pontas — ou no REFORCO da data dela.
            let autorizacao: AutorizacaoTrabalhista | undefined;
            for (const d of new Set([ant.dateStr, p.dateStr])) {
                for (const a of doEmpregado) {
                    if (a.date !== d) continue;
                    autorizacao = autorizacaoNaData(a, emp, 'intersticio');
                    if (autorizacao) break;
                }
                autorizacao = autorizacao || autorizacaoNaData({ date: d, details: undefined }, emp, 'intersticio');
                if (autorizacao) break;
            }
            out.push({
                id: `INTERSTICIO|${emp.id}|${p.start.toISOString()}`,
                tipo: 'INTERSTICIO',
                employeeId: emp.id,
                data: p.dateStr,
                horasDescanso: Math.max(0, Math.round(descanso * 100) / 100),
                fimAnterior: ant.end,
                inicioSeguinte: p.start,
                anterior: { data: ant.dateStr, inicio: ant.start, fim: ant.end },
                seguinte: { data: p.dateStr, inicio: p.start, fim: p.end },
                autorizacao,
            });
        }
    }
    return out;
};

/** Uma linha por empregado e por MÊS do intervalo em que ele passou do limite. */
export const ocorrenciasHorasExtras = (e: EntradaOcorrencias): OcorrenciaTrabalhista[] => {
    const out: OcorrenciaTrabalhista[] = [];
    if (!(e.limiteHorasExtras > 0)) return out;

    const meses: { ano: number; mes: number; inicio: string; fim: string }[] = [];
    const [a0, m0] = e.inicio.split('-').map(Number);
    const [a1, m1] = e.fim.split('-').map(Number);
    for (let a = a0, m = m0; a < a1 || (a === a1 && m <= m1); m === 12 ? (a++, m = 1) : m++) {
        meses.push({
            ano: a, mes: m - 1,
            inicio: toLocalISOString(new Date(a, m - 1, 1)),
            fim: toLocalISOString(new Date(a, m, 0)),
        });
    }

    for (const emp of pessoasAnalisadas(e.employees)) {
        // Só as linhas da pessoa: o cálculo varre a lista inteira a cada mês.
        const doEmpregado = e.dailyAllocations.filter(a => a.employeeId === emp.id);
        const paradas = e.stopAllocations.filter(a => a.employeeId === emp.id);

        for (const m of meses) {
            const horas = calculateMonthReinforcementHours(
                emp.history?.records || [], e.shifts, m.mes, m.ano, e.horasReforcoAdm,
                doEmpregado, e.justifications || [], emp.sectorId, emp.id,
                paradas, e.shiftCycles, emp, e.maintenanceStops || []
            );
            if (horas <= e.limiteHorasExtras) continue;

            let autorizacao: AutorizacaoTrabalhista | undefined;
            for (const a of doEmpregado) {
                if (a.date < m.inicio || a.date > m.fim) continue;
                const aut = lerAutorizacao(a.details);
                if (aut?.horasExtras) { autorizacao = aut; break; }
            }
            if (!autorizacao) {
                // REFORCO do mês, ou PHTT em Banco de Horas que começa no mês
                // (é nesse mês que `calculateMonthReinforcementHours` soma as horas dele).
                for (const r of emp.history?.records || []) {
                    if ((r.type !== 'REFORCO' && r.type !== 'PHTT') || r.startDate < m.inicio || r.startDate > m.fim) continue;
                    const aut = lerAutorizacao(r.details);
                    if (aut?.horasExtras) { autorizacao = aut; break; }
                }
            }

            out.push({
                id: `HORAS_EXTRAS|${emp.id}|${m.ano}-${m.mes}`,
                tipo: 'HORAS_EXTRAS',
                employeeId: emp.id,
                data: m.inicio,
                horas: Math.round(horas * 100) / 100,
                limite: e.limiteHorasExtras,
                autorizacao,
            });
        }
    }
    return out;
};

// ---------------------------------------------------------------------------
// HE gerada por um REGISTRO (PHTT em Banco de Horas, REFORCO remunerado)
// ---------------------------------------------------------------------------

export interface ExcessoHorasExtras {
    /** 1º dia do mês em que a HE passa do limite (YYYY-MM-DD). */
    mes: string;
    antes: number;
    depois: number;
    limite: number;
}

/**
 * O PHTT em "Banco de Horas" soma `bankHoursValue` na HE do mês em que começa
 * (`calculateMonthReinforcementHours`) sem passar por alocação nenhuma — a
 * trava de limite do reforço não o vê. O REFORCO remunerado editado (horas,
 * ou permuta virando remunerado) também só muda a HE pelo registro. Devolve o mês quando a mudança leva a
 * pessoa acima do limite E aumenta a HE dela (editar um PHTT sem mexer nas
 * horas não pergunta de novo); senão `null`.
 *
 * A base do mês sai das alocações recebidas: com a janela do App (±45 dias da
 * âncora), um mês fora dela conta só os registros.
 */
export const excessoDeHorasExtras = (p: {
    antes: Employee;
    recordsDepois: EmployeeRecord[];
    /** Data de início do registro (YYYY-MM-DD): define o mês. */
    data: string;
    dailyAllocations: DailyAllocation[];
    stopAllocations: StopAllocation[];
    shiftCycles: ShiftCycle[];
    shifts: ShiftConfig[];
    limiteHorasExtras: number;
    horasReforcoAdm: number;
}): ExcessoHorasExtras | null => {
    if (!(p.limiteHorasExtras > 0)) return null;
    const emp = p.antes;
    const [ano, mes] = p.data.split('-').map(Number);
    const doEmpregado = p.dailyAllocations.filter(a => a.employeeId === emp.id);
    const paradas = p.stopAllocations.filter(a => a.employeeId === emp.id);
    const horasCom = (records: EmployeeRecord[]) => calculateMonthReinforcementHours(
        records, p.shifts, mes - 1, ano, p.horasReforcoAdm, doEmpregado, [], emp.sectorId, emp.id,
        paradas, p.shiftCycles, { ...emp, history: { ...emp.history, records } }, [],
    );
    const antes = horasCom(emp.history?.records || []);
    const depois = horasCom(p.recordsDepois);
    if (depois <= p.limiteHorasExtras || depois <= antes) return null;
    return { mes: `${p.data.slice(0, 7)}-01`, antes, depois, limite: p.limiteHorasExtras };
};

/**
 * Editar um PHTT remonta o `details` do zero nos formulários: sem isto, a
 * autorização de HE dada antes sumiria numa edição que não mexe nas horas (e
 * que por isso não pergunta de novo). Devolve o `details` novo com o carimbo
 * de HE do original, quando ele tinha um e o novo não.
 */
export const manterAutorizacaoDeHorasExtras = (detailsNovo: string | undefined, detailsOriginal: string | undefined): string | undefined => {
    const original = lerAutorizacao(detailsOriginal);
    if (!original?.horasExtras || lerAutorizacao(detailsNovo)?.horasExtras) return detailsNovo;
    let novo: Record<string, unknown> = {};
    try { novo = detailsNovo ? JSON.parse(detailsNovo) : {}; } catch { /* details inválido: recomeça */ }
    return JSON.stringify({ ...novo, autorizacaoTrabalhista: { ...(lerAutorizacao(novo) || {}), ...original } });
};

export const ocorrenciasDoPeriodo = (e: EntradaOcorrencias): OcorrenciaTrabalhista[] =>
    [...ocorrenciasSetimoDia(e), ...ocorrenciasIntersticio(e), ...ocorrenciasHorasExtras(e)]
        .sort((a, b) => a.data.localeCompare(b.data) || a.tipo.localeCompare(b.tipo));

// ---------------------------------------------------------------------------
// Mudança de REGISTRO (PHTT, PHT, REFORCO, TROCA_ADM, ausência removida)
// ---------------------------------------------------------------------------

/**
 * Uma alocação pode não acrescentar nada — o turno já era da pessoa por causa
 * de um PHTT lançado antes — e mesmo assim haver interstício: quem o criou foi
 * o REGISTRO. Por isso a mudança de registro tem a sua própria conferência,
 * comparando as ocorrências da pessoa antes e depois dela.
 */
export interface ExcecaoDeRegistro {
    tipo: 'SETIMO_DIA' | 'INTERSTICIO';
    ocorrencia: OcorrenciaTrabalhista;
    /** Datas que o carimbo de autorização precisa cobrir. */
    datas: string[];
    /** INTERSTICIO: o lado do par que é o turno do próprio grupo (escala do ciclo, sem alocação). */
    turnoProprio?: { data: string; inicio: Date; fim: Date };
}

/** Quantos dias à frente um registro sem fim (PHT) é conferido: é o que a janela de alocações cobre. */
const HORIZONTE_REGISTRO_SEM_FIM = 45;

const assinaturaRegistro = (r: EmployeeRecord) => `${r.type}|${r.value}|${r.startDate}|${r.endDate || ''}|${r.details || ''}`;

/** Datas tocadas pelos registros acrescentados, removidos ou alterados — de `hoje` em diante. */
const faixaDaMudanca = (antes: Employee, depois: Employee, hoje: string): { inicio: string; fim: string } | null => {
    const porId = (e: Employee) => new Map((e.history?.records || []).map(r => [r.id, r]));
    const a = porId(antes);
    const d = porId(depois);
    const mexidos: EmployeeRecord[] = [];
    d.forEach((r, id) => { const v = a.get(id); if (!v || assinaturaRegistro(v) !== assinaturaRegistro(r)) mexidos.push(r); });
    a.forEach((r, id) => { const v = d.get(id); if (!v) mexidos.push(r); else if (assinaturaRegistro(v) !== assinaturaRegistro(r)) mexidos.push(r); });

    let inicio: string | null = null;
    let fim: string | null = null;
    for (const r of mexidos) {
        const ini = r.startDate > hoje ? r.startDate : hoje;
        const teto = somarDias(ini, HORIZONTE_REGISTRO_SEM_FIM);
        const f = r.endDate ? (r.endDate < teto ? r.endDate : teto) : teto;
        if (f < hoje) continue;
        if (!inicio || ini < inicio) inicio = ini;
        if (!fim || f > fim) fim = f;
    }
    // +1 dia: o interstício é datado pelo período SEGUINTE (o turno do dia depois do PHTT).
    return inicio && fim ? { inicio, fim: somarDias(fim, 1) } : null;
};

export const excecoesPorMudancaDeRegistros = (e: {
    antes: Employee;
    depois: Employee;
    dailyAllocations: DailyAllocation[];
    stopAllocations: StopAllocation[];
    shiftCycles: ShiftCycle[];
    shifts: ShiftConfig[];
    extraHolidays?: Feriados;
    hoje: string;
    /**
     * Para conferir sobre a escala que vai existir depois do salvamento: as
     * alocações que os registros novos tiram da pessoa (grupo antigo de um
     * PHTT, dia de ausência) saem da conta, como `sanitizeAllocations` as tira
     * do banco (`alocacaoSaiPelosRegistros`).
     */
    absenceTypes: AbsenceType[];
    adminStations: WorkStation[];
}): ExcecaoDeRegistro[] => {
    const faixa = faixaDaMudanca(e.antes, e.depois, e.hoje);
    if (!faixa) return [];

    const saneamento = prepararSaneamento({
        shiftCycles: e.shiftCycles, shifts: e.shifts, absenceTypes: e.absenceTypes,
        adminStations: e.adminStations, sectorId: e.depois.sectorId, hoje: e.hoje,
    });
    const daPessoa = e.dailyAllocations.filter(a => a.employeeId === e.depois.id);
    const doEmpregadoAntes = daPessoa.filter(a => !alocacaoSaiPelosRegistros(a, e.antes, saneamento));
    const doEmpregado = daPessoa.filter(a => !alocacaoSaiPelosRegistros(a, e.depois, saneamento));
    // Data sem hora: quem chama pode passar as paradas cruas do serviço.
    const paradas = e.stopAllocations.filter(a => a.employeeId === e.depois.id)
        .map(a => ({ ...a, date: (a.date || '').split('T')[0].split(' ')[0] }));
    const base = {
        stopAllocations: paradas, shiftCycles: e.shiftCycles, shifts: e.shifts,
        extraHolidays: e.extraHolidays, inicio: faixa.inicio, fim: faixa.fim, limiteHorasExtras: 0, horasReforcoAdm: 8,
    };
    const antesI = ocorrenciasIntersticio({ ...base, dailyAllocations: doEmpregadoAntes, employees: [e.antes] });
    const depoisI = ocorrenciasIntersticio({ ...base, dailyAllocations: doEmpregado, employees: [e.depois] });
    const antesS = ocorrenciasSetimoDia({ ...base, dailyAllocations: doEmpregadoAntes, employees: [e.antes] });
    const depoisS = ocorrenciasSetimoDia({ ...base, dailyAllocations: doEmpregado, employees: [e.depois] });

    const out: ExcecaoDeRegistro[] = [];

    const idsAntesI = new Set(antesI.map(o => o.id));
    for (const o of depoisI) {
        if (idsAntesI.has(o.id) || o.autorizacao || o.data < e.hoje) continue;
        const lados = [o.anterior, o.seguinte].filter((x): x is NonNullable<typeof x> => !!x);
        // Turno próprio: o turno do grupo de ORIGEM (PHT, ignorando PHTT e
        // reforço) naquela data, sem alocação extra/permuta nem parada no lugar.
        // O lado do PHTT não é: é ele que a mudança está criando.
        const turnoProprio = lados.find(l => {
            const dia = new Date(l.data + 'T12:00:00');
            const grupoOrigem = getOriginalGroupOnDate(e.depois, dia, undefined, true);
            if (!grupoOrigem) return false;
            const turnos = getShiftCycleAt(e.shiftCycles, l.data)?.shiftsConfig || e.shifts;
            const turno = turnos.find(t => {
                const p = periodoDoTurno(l.data, t.id || t.name, e);
                return !!p && mesmoPeriodo(p, { start: l.inicio, end: l.fim });
            });
            if (!turno || calculateShiftGroup(dia, turno.id || turno.name, false, e.shiftCycles) !== grupoOrigem) return false;
            const alocado = doEmpregado.find(a => a.date === l.data && a.shiftId === (turno.id || turno.name));
            return (!alocado || alocado.status === 'NORMAL') && !paradas.some(a => a.date === l.data);
        });
        out.push({
            tipo: 'INTERSTICIO',
            ocorrencia: o,
            datas: [...new Set(lados.map(l => l.data))],
            turnoProprio,
        });
    }

    for (const o of depoisS) {
        const fimSeq = o.dataFim || o.data;
        if (o.autorizacao || fimSeq < e.hoje) continue;
        // Já existia uma sequência cobrindo estes dias, tão longa quanto: não é nova.
        const jaExistia = antesS.some(a => a.data <= fimSeq && (a.dataFim || a.data) >= o.data && (a.dias || 0) >= (o.dias || 0));
        if (jaExistia) continue;
        out.push({ tipo: 'SETIMO_DIA', ocorrencia: o, datas: diasEntre(o.data, fimSeq) });
    }

    return out;
};

// ---------------------------------------------------------------------------
// Importação em massa de registros (eventos, férias do SAP)
// ---------------------------------------------------------------------------

/** Tudo de `excecoesPorMudancaDeRegistros` menos o par antes/depois. */
export type ContextoDeRegistros = Omit<Parameters<typeof excecoesPorMudancaDeRegistros>[0], 'antes' | 'depois'>;

export interface ExcecoesDaPessoa {
    antes: Employee;
    depois: Employee;
    excecoes: ExcecaoDeRegistro[];
}

/**
 * A mesma conferência dos formulários, pessoa a pessoa, sobre o lote inteiro.
 * Só entra quem teve os registros mexidos (outra referência de `records`) e
 * ganhou alguma exceção.
 */
export const excecoesDaImportacao = (antes: Employee[], depois: Employee[], ctx: ContextoDeRegistros): ExcecoesDaPessoa[] => {
    const porId = new Map(antes.map(e => [e.id, e]));
    const out: ExcecoesDaPessoa[] = [];
    for (const d of depois) {
        const a = porId.get(d.id);
        if (!a || a.history?.records === d.history?.records) continue;
        const excecoes = excecoesPorMudancaDeRegistros({ ...ctx, antes: a, depois: d });
        if (excecoes.length > 0) out.push({ antes: a, depois: d, excecoes });
    }
    return out;
};

/**
 * Importação sem autorização: acrescenta os registros novos um a um e recusa
 * o que gerar exceção sobre o que já foi aceito — o mesmo critério do lote na
 * sanitização das alocações. O evento inofensivo da mesma pessoa continua entrando.
 */
export const aceitarRegistrosSemExcecao = (
    antes: Employee,
    novos: EmployeeRecord[],
    ctx: ContextoDeRegistros,
): { depois: Employee; recusados: EmployeeRecord[] } => {
    let atual = antes;
    const recusados: EmployeeRecord[] = [];
    for (const r of novos) {
        const candidato: Employee = { ...atual, history: { ...atual.history, records: [...(atual.history?.records || []), r] } };
        if (excecoesPorMudancaDeRegistros({ ...ctx, antes: atual, depois: candidato }).length > 0) recusados.push(r);
        else atual = candidato;
    }
    return { depois: atual, recusados };
};

// ---------------------------------------------------------------------------
// Alerta preventivo (Escala Diária): o que vai acontecer nos próximos dias
// ---------------------------------------------------------------------------

/**
 * Antecedência do alerta preventivo. A tela Conformidade Trabalhista olha para
 * trás; este olha para a frente — o bastante para trocar alguém de turno com
 * calma, e não na véspera.
 */
/**
 * O que gerou a não conformidade, para o alerta levar a quem vai corrigi-la:
 * - REGISTRO: o reforço, a permuta ou o PHTT — abre no histórico do empregado,
 *   já em edição;
 * - ALOCACAO: a alocação da escala (sem registro por trás) — abre a célula.
 */
export type OrigemOcorrencia =
    | { tipo: 'REGISTRO'; recordId: string; data: string }
    | { tipo: 'ALOCACAO'; alocacao: DailyAllocation };

/** O REFORCO (ou permuta) da pessoa naquele turno — registro sem turno vale para o dia. */
const reforcoNoTurno = (emp: Employee, data: string, shiftId: string): EmployeeRecord | undefined =>
    (emp.history?.records || []).find(r => {
        if (r.type !== 'REFORCO' || r.startDate !== data) return false;
        const turno = parseRecordDetails(r.details)?.shiftId;
        return !turno || turno === shiftId;
    });

/** Alocação → o registro que a sustenta (reforço/permuta do turno), senão a própria alocação. */
const origemDaAlocacao = (emp: Employee, a: DailyAllocation): OrigemOcorrencia => {
    const r = reforcoNoTurno(emp, a.date, a.shiftId);
    return r ? { tipo: 'REGISTRO', recordId: r.id, data: r.startDate } : { tipo: 'ALOCACAO', alocacao: a };
};

const registrosQueSomamHE = (r: EmployeeRecord): boolean =>
    (r.type === 'REFORCO' && r.value !== 'PERMUTA') ||
    (r.type === 'PHTT' && !!parseRecordDetails(r.details)?.isBankHours);

/**
 * - HORAS_EXTRAS: o lançamento que fez o mês PASSAR do limite — reforço
 *   remunerado, PHTT em Banco de Horas ou alocação com HE, somados em ordem de
 *   data pela mesma `calculateMonthReinforcementHours` da ocorrência.
 * - SETIMO_DIA: a alocação mais recente da sequência que acrescenta dia de
 *   trabalho (ou o reforço por trás dela); sem nenhuma, o PHTT vigente no fim.
 * - INTERSTICIO: dos dois turnos do par, o que não é da escala normal da
 *   pessoa (reforço, permuta, alocação extra) — preferindo o que começa cedo
 *   demais; sem nenhum, o PHTT que levou um dos turnos para outro grupo.
 * `null` quando nada identificável gerou (ex.: HE só de saldo de parada).
 */
export const origemDaOcorrencia = (
    o: OcorrenciaTrabalhista,
    e: Pick<EntradaOcorrencias, 'employees' | 'dailyAllocations' | 'stopAllocations' | 'shiftCycles' | 'shifts' | 'horasReforcoAdm' | 'justifications' | 'maintenanceStops'>,
): OrigemOcorrencia | null => {
    const emp = e.employees.find(x => x.id === o.employeeId);
    if (!emp) return null;
    const registros = emp.history?.records || [];
    const daPessoa = e.dailyAllocations.filter(a => a.employeeId === emp.id);

    if (o.tipo === 'HORAS_EXTRAS') {
        const inicio = o.data;
        const fim = ultimoDoMes(o.data);
        const [ano, mes] = inicio.split('-').map(Number);
        const noMes = (d: string) => d >= inicio && d <= fim;
        const comHE = daPessoa.filter(a => noMes(a.date) && Number(parseRecordDetails(a.details)?.overtimeHours) > 0);
        const regsHE = registros.filter(r => noMes(r.startDate) && registrosQueSomamHE(r));
        const datas = [...new Set([...comHE.map(a => a.date), ...regsHE.map(r => r.startDate)])].sort();
        const paradas = e.stopAllocations.filter(a => a.employeeId === emp.id);
        const limite = o.limite ?? 0;
        for (const d of datas) {
            const ateD = registros.filter(r => !registrosQueSomamHE(r) || r.startDate <= d);
            const horas = calculateMonthReinforcementHours(
                ateD, e.shifts, mes - 1, ano, e.horasReforcoAdm, daPessoa.filter(a => a.date <= d),
                e.justifications || [], emp.sectorId, emp.id, paradas, e.shiftCycles,
                { ...emp, history: { ...emp.history, records: ateD } }, e.maintenanceStops || [],
            );
            if (horas <= limite) continue;
            // No dia que estoura: o registro lançado por último, senão a alocação com HE.
            const doDia = regsHE.filter(r => r.startDate === d)
                .sort((x, y) => (y.createdAt || '').localeCompare(x.createdAt || ''))[0];
            if (doDia) return { tipo: 'REGISTRO', recordId: doDia.id, data: doDia.startDate };
            const aloc = comHE.find(a => a.date === d);
            return aloc ? origemDaAlocacao(emp, aloc) : null;
        }
        return null;
    }

    if (o.tipo === 'SETIMO_DIA') {
        const extras = [...(o.alocacoesExtras || [])].sort((x, y) => y.date.localeCompare(x.date));
        if (extras[0]) return origemDaAlocacao(emp, extras[0]);
        const phtt = getPhttVigente(registros, o.dataFim || o.data);
        return phtt ? { tipo: 'REGISTRO', recordId: phtt.id, data: phtt.startDate } : null;
    }

    // INTERSTICIO
    const lados = [o.seguinte, o.anterior].filter((x): x is NonNullable<typeof x> => !!x);
    for (const lado of lados) {
        const extra = daPessoa.find(a => a.date === lado.data && a.status !== 'NORMAL' && reforcoOuExtra(a));
        if (extra) return origemDaAlocacao(emp, extra);
        const reforco = registros.find(r => r.type === 'REFORCO' && r.startDate === lado.data);
        if (reforco) return { tipo: 'REGISTRO', recordId: reforco.id, data: reforco.startDate };
    }
    for (const lado of lados) {
        const phtt = getPhttVigente(registros, lado.data);
        if (phtt) return { tipo: 'REGISTRO', recordId: phtt.id, data: phtt.startDate };
    }
    const qualquer = lados.map(l => daPessoa.find(a => a.date === l.data)).find(Boolean);
    return qualquer ? origemDaAlocacao(emp, qualquer) : null;
};

const reforcoOuExtra = (a: DailyAllocation): boolean => a.status === 'EXTRA' || a.status === 'PERMUTA';

export const DIAS_ALERTA_PREVENTIVO = 15;

export interface AlertaPreventivo {
    id: string;
    /**
     * SETIMO_DIA: sequência de 7+ dias na janela. INTERSTICIO: turno na janela
     * que começa menos de 11h depois do anterior. HORAS_EXTRAS: mês (atual ou à
     * frente) acima do limite.
     */
    tipo: TipoOcorrencia;
    employeeId: string;
    /**
     * SETIMO_DIA: primeiro e último dia da sequência. INTERSTICIO: o dia do
     * turno que chegou cedo demais (nos dois). HORAS_EXTRAS: 1º e último dia do mês.
     */
    data: string;
    dataFim: string;
    /** SETIMO_DIA: quantos dias a sequência tem (7+). */
    dias: number;
    /** INTERSTICIO: horas de descanso, fim do período anterior e início do seguinte. */
    horasDescanso?: number;
    fimAnterior?: Date;
    inicioSeguinte?: Date;
    /** HORAS_EXTRAS: horas no mês e o limite do setor. */
    horas?: number;
    limite?: number;
    /** Quem autorizou (o 7º dia, o interstício ou a HE do mês), quando a autorização foi gravada. */
    autorizacao?: AutorizacaoTrabalhista;
    /** O que gerou a não conformidade — é para lá que o alerta leva (`origemDaOcorrencia`). */
    origem?: OrigemOcorrencia;
}

const primeiroDoMes = (iso: string): string => `${iso.slice(0, 7)}-01`;
const ultimoDoMes = (iso: string): string => {
    const [a, m] = iso.split('-').map(Number);
    return toLocalISOString(new Date(a, m, 0));
};

/**
 * Janela do alerta e o que buscar no banco para analisá-la. A busca cobre a
 * margem de `faixaDeBusca` (7º dia) E os meses inteiros que a janela toca: a
 * HE é do mês, e o mês atual começou antes de hoje.
 */
export const faixaDeAlerta = (hoje: string): { inicio: string; fim: string; buscaInicio: string; buscaFim: string } => {
    const fim = somarDias(hoje, DIAS_ALERTA_PREVENTIVO);
    const margem = faixaDeBusca(hoje, fim);
    const mesInicio = primeiroDoMes(hoje);
    const mesFim = ultimoDoMes(fim);
    return {
        inicio: hoje,
        fim,
        buscaInicio: margem.buscaInicio < mesInicio ? margem.buscaInicio : mesInicio,
        buscaFim: margem.buscaFim > mesFim ? margem.buscaFim : mesFim,
    };
};

/**
 * O que a Escala Diária avisa:
 * - quem já está ESCALADO com 7 ou mais dias seguidos numa sequência que toca
 *   hoje..hoje + `DIAS_ALERTA_PREVENTIVO`;
 * - quem tem turno na janela começando menos de 11h depois do anterior;
 * - quem passa do limite de HE no mês atual, ou no mês seguinte quando a
 *   janela já o alcança (projeção da escala montada).
 * São as mesmas `ocorrenciasSetimoDia` / `ocorrenciasIntersticio` /
 * `ocorrenciasHorasExtras` da tela anual — o alerta nunca diz o que a tela
 * anual não diria.
 */
export const alertasPreventivos = (
    e: Omit<EntradaOcorrencias, 'inicio' | 'fim'>,
    hoje: string,
): AlertaPreventivo[] => {
    const { inicio, fim } = faixaDeAlerta(hoje);
    const origem = (o: OcorrenciaTrabalhista) => origemDaOcorrencia(o, e) ?? undefined;
    const setimo = ocorrenciasSetimoDia({ ...e, inicio, fim }).map<AlertaPreventivo>(o => ({
        id: o.id,
        tipo: 'SETIMO_DIA',
        employeeId: o.employeeId,
        data: o.data,
        dataFim: o.dataFim || o.data,
        dias: o.dias || 0,
        autorizacao: o.autorizacao,
        origem: origem(o),
    }));
    const intersticio = ocorrenciasIntersticio({ ...e, inicio, fim }).map<AlertaPreventivo>(o => ({
        id: o.id,
        tipo: 'INTERSTICIO',
        employeeId: o.employeeId,
        data: o.data,
        dataFim: o.data,
        dias: 0,
        horasDescanso: o.horasDescanso,
        fimAnterior: o.fimAnterior,
        inicioSeguinte: o.inicioSeguinte,
        autorizacao: o.autorizacao,
        origem: origem(o),
    }));
    // `ocorrenciasHorasExtras` itera pelos meses de [inicio, fim]: o atual e, se a janela cruzar a virada, o seguinte.
    const he = ocorrenciasHorasExtras({ ...e, inicio, fim }).map<AlertaPreventivo>(o => ({
        id: o.id,
        tipo: 'HORAS_EXTRAS',
        employeeId: o.employeeId,
        data: o.data,
        dataFim: ultimoDoMes(o.data),
        dias: 0,
        horas: o.horas,
        limite: o.limite,
        autorizacao: o.autorizacao,
        origem: origem(o),
    }));
    return [...setimo, ...intersticio, ...he]
        .sort((x, y) => x.data.localeCompare(y.data) || x.tipo.localeCompare(y.tipo) || x.employeeId.localeCompare(y.employeeId));
};

export const ROTULO_OCORRENCIA: Record<TipoOcorrencia, string> = {
    SETIMO_DIA: '7º dia consecutivo',
    INTERSTICIO: 'Interstício < 11h',
    HORAS_EXTRAS: 'HE acima do limite',
};

// ---------------------------------------------------------------------------
// Texto de cada ocorrência — o mesmo na tela e na planilha
// ---------------------------------------------------------------------------

const ddmm = (iso: string): string => {
    const [, m, d] = iso.split('-');
    return `${d}/${m}`;
};
/** `dd/mm a dd/mm`; com o ano nos dois lados quando a sequência atravessa a virada do ano. */
const periodoDeDias = (ini: string, fim: string): string =>
    ini.slice(0, 4) === fim.slice(0, 4)
        ? `${ddmm(ini)} a ${ddmm(fim)}`
        : `${ddmm(ini)}/${ini.slice(0, 4)} a ${ddmm(fim)}/${fim.slice(0, 4)}`;
const hhmm = (d: Date): string =>
    `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const NOMES_MES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
/** `2026-09-01` → `Setembro/2026`: a linha de HE vale para o mês inteiro, e a planilha sai da tela sem o seletor de mês. */
export const mesPorExtenso = (iso: string): string => {
    const [a, m] = iso.split('-');
    return `${NOMES_MES[Number(m) - 1]}/${a}`;
};
const horas = (h: number): string => `${Number.isInteger(h) ? h : h.toFixed(1).replace('.', ',')}h`;

/**
 * Quem autorizou, pelo nome do EMPREGADO — é por ele que o setor conhece a
 * pessoa, não pelo da conta. Ordem: empregado gravado no carimbo; senão o
 * empregado hoje vinculado à conta (`porUserId`, cobre os carimbos gravados
 * antes de `porEmployeeId` existir); senão o nome da conta gravado.
 */
export const nomeDoAutorizador = (
    a: AutorizacaoTrabalhista,
    employeesById: Map<string, { name?: string; shortName?: string }>,
    employeeIdDoUsuario: Map<string, string | undefined>,
): string => {
    const empId = a.porEmployeeId || employeeIdDoUsuario.get(a.porUserId);
    const emp = empId ? employeesById.get(empId) : undefined;
    return emp?.shortName || emp?.name || a.porNome;
};

export const descreverOcorrencia = (
    o: OcorrenciaTrabalhista,
    nomeDe: (a: AutorizacaoTrabalhista) => string = a => a.porNome,
): { periodo: string; detalhe: string; autorizacao: string } => {
    const autorizacao = o.autorizacao
        ? `${nomeDe(o.autorizacao)} em ${hhmm(new Date(o.autorizacao.em))}`
        : '';
    switch (o.tipo) {
        case 'SETIMO_DIA':
            return {
                periodo: periodoDeDias(o.data, o.dataFim || o.data),
                detalhe: `${o.dias} dias consecutivos`,
                autorizacao,
            };
        case 'INTERSTICIO':
            return {
                periodo: ddmm(o.data),
                detalhe: `${horas(o.horasDescanso ?? 0)} de descanso (fim ${o.fimAnterior ? hhmm(o.fimAnterior) : '?'} → início ${o.inicioSeguinte ? hhmm(o.inicioSeguinte) : '?'})`,
                autorizacao,
            };
        case 'HORAS_EXTRAS':
            return {
                periodo: mesPorExtenso(o.data),
                detalhe: `${horas(o.horas ?? 0)} de ${horas(o.limite ?? 0)} (excede ${horas(Math.round(((o.horas ?? 0) - (o.limite ?? 0)) * 100) / 100)})`,
                autorizacao,
            };
    }
};

export const descreverAlerta = (
    a: AlertaPreventivo,
    nomeDe: (aut: AutorizacaoTrabalhista) => string = aut => aut.porNome,
): { periodo: string; detalhe: string; autorizacao: string } => {
    if (a.tipo !== 'SETIMO_DIA') return descreverOcorrencia(a, nomeDe);
    const autorizacao = a.autorizacao ? `${nomeDe(a.autorizacao)} em ${hhmm(new Date(a.autorizacao.em))}` : '';
    return { periodo: periodoDeDias(a.data, a.dataFim), detalhe: `${a.dias} dias seguidos`, autorizacao };
};
