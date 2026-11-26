
import { Employee, WorkStationWithConfig, DailyAllocation, ShiftConfig, ShiftCycle, ReinforcementJustification, WorkStation, WorkStationConfig } from '../types';
import { toLocalISOString, isNonWorkingDay } from './dateUtils';
import { calculateShiftGroup, getEffectiveGroupOnDate, hasPriorityTraining, isEmployeeAvailableForGroup, getUsefulReinforcementSkills, isEmployeeAbsentOnDate, getOriginalGroupOnDate, isEmployeeRetiredOnDate, getPhttVigente, getPhtVigente, isEmployeeExperiencedAtStation, isStationExclusivelyInexperienced } from './scheduleUtils';
import { autoAllocateShift } from './autoAllocation';
import { getShiftCycleAt } from './shiftConfigUtils';
import { resolveWorkStationsForDate, findWorkStationConfigAt } from './workstationConfigUtils';
import { getSectorSystemIds } from '../data';

export interface ReinforcementNeed {
    date: string;
    dateObj: Date;
    shift: ShiftConfig;
    scheduledGroup: string;
    reinforcementGroup: string;
    vacancies: number;
    vacancyDetails: string[];
    vacancyIds: string[];
    usefulSkills: PostoUtilReforco[];
    /**
     * Quantas das `vacancies` o próprio turno cobre se alguém sair do
     * TREINAMENTO ou do EXTRAS (ver `CoberturaInterna`). Já estão contadas em
     * `vacancies`, que continua sendo o total — as telas mostram a divisão.
     */
    vagasInternas: number;
    coberturaInterna: CoberturaInterna[];
    isReleased: boolean;
    isManual: boolean;
    suddenReleaseInfo?: {
        createdAt: string;
        releaseAt: string;
        isLockedBySudden: boolean;
    };
}

/**
 * Alguém do grupo escalado que está no turno, mas fora da conta das vagas —
 * alocado no TREINAMENTO (sem reforço/permuta) ou no EXTRAS — e que, sozinho,
 * reduz as vagas do turno se for para um posto. A simulação é a mesma das
 * vagas (`autoAllocateShift`), então valem o conhecimento, a trava de VS e a
 * cadeia de trocas: `stationName` é onde ele ficaria, não necessariamente o
 * posto vago.
 */
export interface CoberturaInterna {
    employeeId: string;
    origem: 'TREINAMENTO' | 'EXTRAS';
    /** Treinamento prioritário: cobre, mas a tela avisa antes de sugerir cancelar. */
    prioritario: boolean;
    stationName: string;
}

/** Uma linha por pessoa: "LOTARIO (treinamento prioritário) → PAINEL U-50". */
export const descreverCoberturaInterna = (c: CoberturaInterna, nome: string): string => {
    const origem = c.origem === 'EXTRAS' ? 'extras' : (c.prioritario ? 'treinamento PRIORITÁRIO' : 'treinamento');
    return `${nome} (${origem})${c.stationName ? ` → ${c.stationName}` : ''}`;
};

/**
 * Texto do aviso de vaga remanejável, o mesmo na Escala Diária e na Lista de
 * Reforços. Vazio quando nada fecha com gente do próprio turno.
 */
export const textoCoberturaInterna = (
    need: Pick<ReinforcementNeed, 'vagasInternas' | 'coberturaInterna'>,
    nomeDe: (employeeId: string) => string
): string => {
    if (need.vagasInternas <= 0) return '';
    const vagas = need.vagasInternas === 1 ? '1 vaga remanejável' : `${need.vagasInternas} vagas remanejáveis`;
    return [
        `${vagas} no turno, sem reforço de fora:`,
        ...need.coberturaInterna.map(c => `• ${descreverCoberturaInterna(c, nomeDe(c.employeeId))}`),
        'Cancelando o treinamento ou tirando do Extras, a pessoa completa o grupo.',
    ].join('\n');
};

export interface PostoUtilReforco {
    stationId: string;
    stationName: string;
    isDirect: boolean;
    /**
     * Quem entrar neste posto precisa ser experiente (VS/VP) nele: o posto tem
     * mais de uma vaga, o aviso de "sem VS" está ligado (`required_experience_years`
     * > 0) e, com o reforço dentro, ele ficaria completo só com VO/abaixo — a
     * mesma conta de `isStationExclusivelyInexperienced` e a mesma trava da
     * alocação automática, que deixa a última vaga ABERTO em vez de fechar o
     * posto sem VS. Num posto indireto, conta quem fica depois que a pessoa da
     * cadeia sai para o posto vago.
     */
    exigeExperiente?: boolean;
    /** `required_experience_years` do posto na data (a regra antiga, por anos, usa). */
    anosExperiencia?: number;
}

/**
 * O reforço entra no posto útil com o conhecimento — e, se o posto exige,
 * com a experiência — que tem na data da vaga?
 *
 * TREINAMENTO ativo vale para o posto de treinamento, como na lista.
 */
export const podeAssumirPostoUtil = (
    emp: Employee,
    posto: PostoUtilReforco,
    dateStr: string,
    stationTrainingId?: string
): boolean => {
    const registros = emp.history?.records || [];
    const ativo = (r: { startDate: string; endDate?: string | null }) =>
        r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr);

    if (stationTrainingId && posto.stationId === stationTrainingId) {
        return registros.some(r => r.type === 'TREINAMENTO' && ativo(r));
    }
    const conhece = registros.some(r =>
        r.type === 'CONHECIMENTO' && ativo(r) && (r.value === posto.stationName || r.value === posto.stationId));
    if (!conhece) return false;
    if (!posto.exigeExperiente) return true;
    return isEmployeeExperiencedAtStation(emp, posto.stationName, posto.anosExperiencia ?? 3, dateStr);
};

/** Há algum posto útil da vaga que o empregado consiga assumir (`podeAssumirPostoUtil`)? */
export const podeAssumirReforco = (
    emp: Employee,
    need: Pick<ReinforcementNeed, 'date' | 'usefulSkills'>,
    stationTrainingId?: string
): boolean => need.usefulSkills.some(p => podeAssumirPostoUtil(emp, p, need.date, stationTrainingId));

/**
 * Calcula as necessidades de refor├ºo para um per├¡odo espec├¡fico.
 */
/**
 * Alocações REAIS dos postos que já estão completos na escala só com VO (sem
 * nenhum VS/VP). A simulação das vagas não completa um posto assim — é a mesma
 * trava da varinha e do bloqueio manual, que só Gerente/Admin autoriza —, então
 * sem isto o turno montado e autorizado com dois VO no mesmo posto continuava
 * "pedindo reforço". Quem chama passa estas alocações como fixas na simulação,
 * como já faz com o SUPERVISOR: turno completo não pede reforço; turno ainda
 * não montado segue mostrando a vaga, porque nele ela é real (só um VS de
 * reforço ou a autorização do gerente resolve).
 *
 * Usada dentro de `calculateReinforcementNeeds`, que alimenta a Escala, as
 * Estatísticas e o card do Dashboard (`useProjectedVacanciesMonthly`).
 */
export const alocacoesDePostosCompletosSemVS = (
    alocsDoTurno: DailyAllocation[],
    postos: WorkStationWithConfig[],
    empregadoPorId: Map<string, Employee>,
    dateStr: string
): DailyAllocation[] => postos.flatMap(ws => {
    const minOps = ws.minOperators ?? 0;
    if (minOps <= 1) return [];
    const doPosto = alocsDoTurno.filter(a => a.stationId === ws.id);
    if (doPosto.length < minOps) return [];
    const ocupantes = doPosto.map(a => empregadoPorId.get(a.employeeId)).filter((e): e is Employee => !!e);
    return isStationExclusivelyInexperienced(ocupantes, ws, dateStr, minOps) ? doPosto : [];
});

export const calculateReinforcementNeeds = (
    employees: Employee[],
    workStations: WorkStationWithConfig[],
    allocations: DailyAllocation[],
    shiftCycles: ShiftCycle[],
    startDate: Date,
    daysToLookAhead: number,
    autoReleaseDays: number = 0,
    reinforcementJustifications: ReinforcementJustification[] = [],
    suddenSettings?: { enabled: boolean; percentage: number; },
    workStationConfigs?: WorkStationConfig[],
    /**
     * `identificarCoberturaInterna: false` conta as vagas internas sem dizer
     * quem as cobre (`coberturaInterna` vazio) — para quem só soma totais.
     */
    opcoes: { identificarCoberturaInterna?: boolean } = {}
): ReinforcementNeed[] => {
    const needs: ReinforcementNeed[] = [];
    const sectorSystemIds = getSectorSystemIds(employees[0]?.sectorId || '1');

    const hasReinforcementOrPermutaInShift = (emp: Employee, dateStr: string, shiftId: string) =>
        (emp.history?.records || []).some(r => {
            if (r.type !== 'REFORCO' || r.startDate !== dateStr) return false;
            if (r.details) {
                try {
                    const d = JSON.parse(r.details);
                    if (d.shiftId && d.shiftId !== shiftId) return false;
                } catch (e) {
                    // Em detalhes inválidos, mantém o comportamento por data.
                }
            }
            return r.value === 'REFORCO' || r.value === 'PERMUTA';
        });

    // Índices das alocações, montados uma vez em O(n).
    //
    // Sem eles, o laço abaixo (dias × turnos × funcionários) varria o array
    // inteiro de alocações a cada volta: um filter por turno e dois some() por
    // funcionário. Com 98 funcionários e 30 dias isso dominava o custo de abrir
    // a Escala Diária — ~860 ms de CPU medidos no profile.
    //
    // Separador Unit Separator, sempre escapado e nunca literal no arquivo:
    // um '|' poderia colidir com nome de turno que contenha o caractere.
    const SEP = '\u001f';
    const empregadoPorId = new Map(employees.map(e => [e.id, e]));
    const allocsByDateShift = new Map<string, DailyAllocation[]>();
    const allocPresence = new Set<string>();
    for (const a of allocations) {
        const dateShift = `${a.date}${SEP}${a.shiftId}`;
        const lista = allocsByDateShift.get(dateShift);
        if (lista) lista.push(a);
        else allocsByDateShift.set(dateShift, [a]);
        allocPresence.add(`${dateShift}${SEP}${a.employeeId}${SEP}${a.stationId}`);
    }

    const start = new Date(startDate);
    start.setHours(0, 0, 0, 0);

    for (let i = 0; i < daysToLookAhead; i++) {
        const date = new Date(start);
        date.setDate(start.getDate() + i);
        const dateStr = toLocalISOString(date);

        const dateCycle = getShiftCycleAt(shiftCycles, dateStr);
        if (!dateCycle) continue;

        const dateShifts = dateCycle.shiftsConfig || [];

        // Postos ativos na data, já com a configuração versionada daquela data aplicada.
        // O minOperators precisa vir da versão vigente na data (e não da de hoje), senão a
        // contagem de vagas diverge das células ABERTO da grade em datas futuras.
        const activeWorkStations = resolveWorkStationsForDate(workStations, workStationConfigs, dateStr);

        dateShifts.forEach(shift => {
            const shiftId = shift.id || shift.name;
            const scheduledGroup = calculateShiftGroup(date, shiftId, false, shiftCycles);
            const reinforcementGroup = calculateShiftGroup(date, shiftId, true, shiftCycles);

            if (scheduledGroup === '??' || scheduledGroup === '-') return;

            // Identificar o posto SUPERVISOR e quem está alocado nele
            const supervisorStation = activeWorkStations.find(ws => ws.name.toUpperCase() === 'SUPERVISOR');
            const dateShiftKey = `${dateStr}${SEP}${shiftId}`;
            const allocsNesteTurno = allocsByDateShift.get(dateShiftKey) ?? [];
            const supervisorAllocations = supervisorStation
                ? allocsNesteTurno.filter(a => a.stationId === supervisorStation.id)
                : [];
            const supervisorEmployeeIds = new Set(supervisorAllocations.map(a => a.employeeId));

            // Simula├º├úo de vagas (Vagas que ainda necessitam ser preenchidas para forma├º├úo do grupo)
            // Quem fica fora só por estar no TREINAMENTO ou no EXTRAS é guardado à
            // parte: são os candidatos a cobrir a vaga por dentro (`CoberturaInterna`).
            const candidatosInternos: { emp: Employee; origem: CoberturaInterna['origem'] }[] = [];
            const groupEmployees = employees.filter(emp => {
                if (emp.isSupport || emp.status === 'INACTIVE' || emp.id === sectorSystemIds.EMPLOYEE_SYSTEM || emp.name === 'SYSTEM' || emp.shortName === 'SYS' || emp.shortName === 'SYSTEM') return false;

                // EXCLUSÃO CRÍTICA: Empregados alocados no posto SUPERVISOR não podem ser considerados
                // para outros postos. Replicando a lógica da FASE EXCLUSIVA do autoAllocateShift onde
                // o supervisor é alocado primeiro e nunca é remanejado.
                if (supervisorEmployeeIds.has(emp.id)) return false;

                const isAllocatedToTraining = allocPresence.has(
                    `${dateShiftKey}${SEP}${emp.id}${SEP}${sectorSystemIds.STATION_TRAINING}`
                );

                const isAllocatedToExtras = allocPresence.has(
                    `${dateShiftKey}${SEP}${emp.id}${SEP}${sectorSystemIds.STATION_EXTRAS}`
                );

                const isReinforcementContext = hasReinforcementOrPermutaInShift(emp, dateStr, shiftId);

                // Treinamento (prioritário ou não) só tira o empregado da conta quando ele está
                // ALOCADO no posto de treinamento; num posto regular, conta normalmente para o grupo.
                // O prioritário não abre vaga de reforço por si só: enquanto não for alocado no
                // treinamento, ele cobre o posto, e o alerta fica com o emoji 🎓 na escala.
                const foraDaConta = (isAllocatedToTraining && !isReinforcementContext) || isAllocatedToExtras;

                // Se está disponível para este grupo/turno (considerando todos os integrantes disponíveis: grupo, reforços, permutas e empréstimos)
                const disponivel = isEmployeeAvailableForGroup(emp, date, scheduledGroup, shiftId, shiftCycles, dateShifts);
                if (foraDaConta) {
                    if (disponivel) {
                        candidatosInternos.push({ emp, origem: isAllocatedToExtras ? 'EXTRAS' : 'TREINAMENTO' });
                    }
                    return false;
                }
                return disponivel;
            });

            // Para a simulação, remover registros TREINAMENTO dos funcionários para evitar que o
            // autoAllocateShift (passo 4) redirecione funcionários com treinamento não-prioritário
            // para o posto de treinamento, o que geraria vagas indevidas.
            const paraSimulacao = (emp: Employee): Employee => {
                const isReinforcementContext = hasReinforcementOrPermutaInShift(emp, dateStr, shiftId);
                const currentRecords = emp.history?.records || [];
                const filteredRecords = currentRecords.filter(r => {
                    if (r.type === 'TREINAMENTO') return false;
                    if (
                        isReinforcementContext &&
                        r.type === 'POSICAO_FIXA' &&
                        r.startDate <= dateStr &&
                        (!r.endDate || r.endDate >= dateStr)
                    ) {
                        return false;
                    }
                    return true;
                });

                if (filteredRecords.length === currentRecords.length) return emp;

                return {
                    ...emp,
                    history: {
                        ...emp.history,
                        records: filteredRecords
                    }
                };
            };
            const groupEmployeesForSimulation = groupEmployees.map(paraSimulacao);

            // Pre-seed: o empregado efetivamente alocado no posto SUPERVISOR é marcado como
            // "já utilizado" desde o início da simulação. Assim ele não é considerado para
            // mudar de posto (ex: VOLANTE), evitando vagas falsas de reforço.
            // Posto já completo na escala só com VO (autorizado pelo gerente) também
            // entra fixo: turno completo não pede reforço (`alocacoesDePostosCompletosSemVS`).
            const supervisorSeededAllocations = [
                ...supervisorAllocations,
                ...alocacoesDePostosCompletosSemVS(
                    allocsNesteTurno,
                    activeWorkStations.filter(ws => ws.id !== supervisorStation?.id),
                    empregadoPorId,
                    dateStr
                ),
            ];

            const virtualAllocations = autoAllocateShift(
                date,
                shiftId,
                groupEmployeesForSimulation,
                activeWorkStations,
                supervisorSeededAllocations,
                shiftCycles
            );

            // Combinar pre-seed + novas alocações para contar vagas corretamente.
            // autoAllocateShift retorna apenas as novas alocações que criou; as pre-seed
            // (posto SUPERVISOR já ocupado) precisam ser incluídas na contagem.
            const allSimulatedAllocations = [...supervisorSeededAllocations, ...virtualAllocations];

            // 1. Vagas brutas da simulação. Função porque a cobertura interna
            // (abaixo) conta as vagas de outras simulações com a mesma regra.
            const hasSupervisorAllocated = supervisorAllocations.length > 0;
            const vagasDaSimulacao = (simuladas: Pick<DailyAllocation, 'stationId'>[]) => {
                const finalVacancies = activeWorkStations.flatMap(ws => {
                    const allocatedCount = simuladas.filter(a => a.stationId === ws.id).length;

                    // Para o posto SUPERVISOR: se já tem pelo menos 1 alocado, considerar completo
                    // Isso evita que seja solicitado reforço adicional de supervisor
                    if (supervisorStation && ws.id === supervisorStation.id && allocatedCount > 0) {
                        return []; // Posto supervisor já está coberto - não gerar vaga
                    }

                    const needed = Math.max(0, (ws.minOperators || 1) - allocatedCount);
                    return Array(needed).fill(ws) as WorkStationWithConfig[];
                });

                // Excluir vagas do próprio posto SUPERVISOR quando já há um supervisor alocado.
                return (hasSupervisorAllocated && supervisorStation)
                    ? finalVacancies.filter(ws => ws.id !== supervisorStation.id)
                    : finalVacancies;
            };
            const intermediateVacancies = vagasDaSimulacao(allSimulatedAllocations);

            // Um posto que só o supervisor conhece continua sendo vaga real: pela regra do
            // supervisor mais antigo ele fica fixo em SUPERVISOR e nunca é remanejado
            // (autoAllocateShift não move quem está nesse posto). Ou seja, o conhecimento dele
            // não cobre o posto — quem cobre é um reforço de outro grupo.
            // Se um posto for de fato opcional, o ajuste correto é minOperators = 0 na config.
            const trueVacancies = intermediateVacancies;

            if (trueVacancies.length > 0) {
                const vacancyIds = Array.from(new Set(trueVacancies.map(v => v.id)));

                // Para o cálculo de competências úteis, excluímos o supervisor das alocações e dos
                // empregados. Isso impede que a lógica de cadeia de getUsefulReinforcementSkills
                // inclua o posto SUPERVISOR como "habilidade útil", já que o supervisor não pode
                // sair do seu posto para cobrir outras vagas.
                const simulatedAllocations: DailyAllocation[] = allSimulatedAllocations.map(va => ({
                    id: `sim-${va.employeeId}`,
                    sectorId: employees[0]?.sectorId || '1',
                    date: dateStr,
                    shiftId: shiftId,
                    employeeId: va.employeeId,
                    stationId: va.stationId,
                    status: 'NORMAL' as const
                }))
                    .filter(va => !supervisorStation || va.stationId !== supervisorStation.id);

                const employeesForSkills = employees.filter(emp => !supervisorEmployeeIds.has(emp.id));

                const usefulSkills = marcarExigenciaDeExperiente(
                    getUsefulReinforcementSkills(
                        vacancyIds,
                        dateStr,
                        shiftId,
                        simulatedAllocations,
                        employeesForSkills,
                        activeWorkStations
                    ),
                    simulatedAllocations,
                    employees,
                    activeWorkStations,
                    dateStr
                );

                // Cobertura interna: a mesma simulação com quem está no TREINAMENTO
                // ou no EXTRAS. Todos juntos dão quantas vagas o turno fecha por
                // dentro; um por vez, quem sozinho reduz as vagas (e onde ficaria).
                // Antes de simular, o candidato passa pelo mesmo filtro do reforço de
                // fora (`podeAssumirReforco`: conhecimento num posto útil e, se o posto
                // exige, VS) — quem não passa nele não muda a simulação, e o filtro é
                // o que mantém o custo baixo na Escala Diária.
                let vagasInternas = 0;
                const coberturaInterna: CoberturaInterna[] = [];
                const postosUteis = usefulSkills.filter(p => p.stationId !== sectorSystemIds.STATION_TRAINING);
                const candidatosUteis = candidatosInternos
                    .filter(c => postosUteis.some(p => podeAssumirPostoUtil(c.emp, p, dateStr)))
                    .map(c => ({ ...c, simulado: paraSimulacao(c.emp) }));
                if (candidatosUteis.length > 0) {
                    const vagasCom = (extras: Employee[]) => {
                        const novas = autoAllocateShift(
                            date, shiftId,
                            [...groupEmployeesForSimulation, ...extras],
                            activeWorkStations, supervisorSeededAllocations, shiftCycles
                        );
                        return { novas, vagas: vagasDaSimulacao([...supervisorSeededAllocations, ...novas]).length };
                    };
                    const comTodos = vagasCom(candidatosUteis.map(c => c.simulado));
                    vagasInternas = Math.max(0, trueVacancies.length - comTodos.vagas);
                    if (vagasInternas > 0 && opcoes.identificarCoberturaInterna !== false) {
                        // Se todos juntos fecham uma vaga cada, todos são necessários e a
                        // simulação "todos" já diz onde cada um fica (inclui o caso de um
                        // candidato só) — dispensa uma simulação por pessoa.
                        const todosNecessarios = vagasInternas === candidatosUteis.length;
                        for (const { emp, origem, simulado } of candidatosUteis) {
                            const { novas, vagas } = todosNecessarios ? comTodos : vagasCom([simulado]);
                            if (vagas >= trueVacancies.length) continue;
                            const posto = activeWorkStations.find(ws => ws.id === novas.find(a => a.employeeId === emp.id)?.stationId);
                            coberturaInterna.push({
                                employeeId: emp.id,
                                origem,
                                prioritario: hasPriorityTraining(emp, dateStr),
                                stationName: posto?.name ?? '',
                            });
                        }
                    }
                }

                // Calcular status de libera├º├úo
                const releaseMarker = allocations.find(a =>
                    a.date === dateStr && a.shiftId === shiftId && a.stationId === sectorSystemIds.STATION_RELEASE_MARKER
                );

                const isManualReleased = !!releaseMarker;

                let isAutoReleased = false;
                if (autoReleaseDays > 0) {
                    const today = new Date();
                    today.setHours(0, 0, 0, 0);
                    const target = new Date(dateStr + 'T00:00:00');
                    target.setHours(0, 0, 0, 0);
                    const diffTime = target.getTime() - today.getTime();
                    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                    if (diffDays <= autoReleaseDays) isAutoReleased = true;
                }

                // --- L├ôGICA DE VAGA REPENTINA (SUDDEN) ---
                let suddenReleaseInfo = undefined;
                let finalIsReleased = isManualReleased || isAutoReleased;

                if (suddenSettings?.enabled && releaseMarker?.details?.type === 'SUDDEN' && (releaseMarker.createdAt || (releaseMarker.details as any)?.timestamp)) {
                    const createdAtRaw = releaseMarker.createdAt || (releaseMarker.details as any)?.timestamp;
                    const createdAt = new Date(createdAtRaw);

                    // Hor├írio aproximado do in├¡cio do turno
                    const [h, m] = (shift.startTime || '07:45').split(':').map(Number);
                    const shiftStart = new Date(dateStr + 'T00:00:00');
                    shiftStart.setHours(h, m, 0, 0);

                    const totalDiffMs = shiftStart.getTime() - createdAt.getTime();

                    if (totalDiffMs > 0) {
                        const gracePeriodMs = totalDiffMs * (suddenSettings.percentage || 0.3);
                        const releaseAt = new Date(createdAt.getTime() + gracePeriodMs);
                        const now = new Date();
                        const isLocked = now < releaseAt;

                        if (isLocked) {
                            finalIsReleased = false;
                        }

                        suddenReleaseInfo = {
                            createdAt: createdAt.toISOString(),
                            releaseAt: releaseAt.toISOString(),
                            isLockedBySudden: isLocked
                        };
                    }
                }

                needs.push({
                    date: dateStr,
                    dateObj: date,
                    shift: shift,
                    scheduledGroup,
                    reinforcementGroup,
                    vacancies: trueVacancies.length,
                    vacancyDetails: trueVacancies.map(v => v.name),
                    vacancyIds: vacancyIds,
                    usefulSkills: usefulSkills,
                    vagasInternas,
                    coberturaInterna,
                    isReleased: finalIsReleased,
                    isManual: isManualReleased,
                    suddenReleaseInfo
                });
            }
        });
    }
    return needs;
};

/**
 * Marca, em cada posto útil, se quem entrar nele precisa ser VS/VP (ver
 * `PostoUtilReforco.exigeExperiente`). As alocações são as da simulação do
 * turno — as mesmas de onde saíram as vagas.
 */
export const marcarExigenciaDeExperiente = (
    postos: { stationId: string; stationName: string; isDirect: boolean; liberadoPor?: string[] }[],
    simulatedAllocations: DailyAllocation[],
    employees: Employee[],
    workStations: WorkStationWithConfig[],
    dateStr: string
): PostoUtilReforco[] => {
    const empregadoPorId = new Map(employees.map(e => [e.id, e]));
    return postos.map(({ liberadoPor, ...posto }) => {
        const ws = workStations.find(w => w.id === posto.stationId);
        const anosExperiencia = ws?.requiredExperienceYears ?? 3;
        const minOperators = ws?.minOperators ?? 1;
        if (!ws || minOperators <= 1 || anosExperiencia <= 0) return { ...posto, anosExperiencia };

        const ocupantes = simulatedAllocations
            .filter(a => a.stationId === posto.stationId)
            .map(a => a.employeeId);
        const temExperiente = (ids: string[]) => ids.some(id => {
            const emp = empregadoPorId.get(id);
            return !!emp && isEmployeeExperiencedAtStation(emp, ws.name, anosExperiencia, dateStr);
        });
        // Com o reforço dentro, o posto fica completo sem nenhum experiente?
        const ficaSoComInexperiente = (quemFica: string[]) =>
            quemFica.length + 1 >= minOperators && !temExperiente(quemFica);

        const exigeExperiente = posto.isDirect
            ? ficaSoComInexperiente(ocupantes)
            // Basta uma pessoa da cadeia cuja saída deixe um experiente no posto.
            : (liberadoPor && liberadoPor.length > 0
                ? liberadoPor.every(sai => ficaSoComInexperiente(ocupantes.filter(id => id !== sai)))
                : false);

        return { ...posto, anosExperiencia, exigeExperiente };
    });
};

export interface AdmVacancyResult {
    byStation: Record<string, number>; // nome do posto ADM -> vagas em aberto no período
    total: number;
}

/**
 * Vagas ADM em aberto num único dia, por posto administrativo (nome do posto -> nº de vagas).
 *
 * Os postos ADM (OPMAN, GPI, SUPERVISOR ADM, ...) não passam pelo núcleo operacional de
 * `calculateReinforcementNeeds` (que percorre só os turnos G1..G5), e a ocupação deles NÃO
 * fica em `daily_allocations` por stationId — é derivada dos registros do empregado
 * (REFORCO/TROCA_ADM/PHTT/PHT com `admStationId`), exatamente como a grade do Diário resolve
 * os ocupantes de cada posto ADM. Esta função espelha aquela resolução e conta quanto falta
 * para o `minOperators` de cada posto — capturando postos de fato vazios (ex.: um OPMAN U-650
 * sem ninguém escalado), que uma projeção otimista via `autoAllocateShift` esconderia por
 * realocar o pool disponível. Não checa se o dia é útil: o chamador decide (ver a versão de
 * intervalo, que pula fins de semana/feriados).
 */
export const calculateAdmOpenVacanciesForDate = (
    employees: Employee[],
    adminStations: WorkStationWithConfig[],
    allocations: DailyAllocation[],
    shiftCycles: ShiftCycle[],
    date: Date,
    workStationConfigs?: WorkStationConfig[]
): Record<string, number> => {
    const byStation: Record<string, number> = {};
    if (adminStations.length === 0) return byStation;

    const sectorSystemIds = getSectorSystemIds(employees[0]?.sectorId || '1');
    const hasConfigs = !!workStationConfigs && workStationConfigs.length > 0;

    const dateStr = toLocalISOString(date);
    const dateCycle = getShiftCycleAt(shiftCycles, dateStr);
    const dateShifts = dateCycle?.shiftsConfig || [];
    const anchorShiftId = dateShifts[0]?.id || dateShifts[0]?.name || '1';
    const scheduledGroup = calculateShiftGroup(date, anchorShiftId, false, shiftCycles);
    if (scheduledGroup === '??' || scheduledGroup === '-') return byStation;

    adminStations.forEach(station => {
        // Posto ativo na data (mesma regra de janela da grade). Não descartamos postos sem
        // versão de config: o default do posto vale (resolveWorkStationsForDate descartaria,
        // o que sumiria com postos ADM sem config).
        if (station.startDate && dateStr < station.startDate) return;
        if (station.endDate && dateStr > station.endDate) return;

        let minOperators = station.minOperators || 1;
        if (hasConfigs) {
            const cfg = findWorkStationConfigAt(workStationConfigs!, station.id, dateStr);
            if (cfg && cfg.minOperators != null) minOperators = cfg.minOperators;
        }
        if (minOperators <= 0) return;

        const occupantIds = new Set<string>();

        // Ocupantes derivados dos registros — mesma prioridade da grade do Diário
        // (REFORÇO > TROCA_ADM > PHTT > PHT), todos casando pelo admStationId.
        employees.forEach(emp => {
            if (emp.status !== 'ACTIVE' || emp.id === sectorSystemIds.EMPLOYEE_SYSTEM || emp.name === 'SYSTEM' || isEmployeeRetiredOnDate(emp, dateStr)) return;
            // Exclui ausentes/emprestados: só conta quem está de fato disponível em ADM.
            if (!isEmployeeAvailableForGroup(emp, date, 'ADM', anchorShiftId, shiftCycles, dateShifts)) return;

            const records = emp.history?.records || [];

            // REFORÇO tem prioridade: se há reforço hoje, só ocupa se for para ESTE posto ADM.
            const reforcoRecord = records.find(r => {
                if (r.type !== 'REFORCO' || r.startDate !== dateStr) return false;
                if (r.details) {
                    try { const d = JSON.parse(r.details); if (d.shiftId && d.shiftId !== anchorShiftId) return false; } catch (e) { /* detalhes inválidos: mantém por data */ }
                }
                return true;
            });
            if (reforcoRecord) {
                if (reforcoRecord.details) {
                    try {
                        const d = JSON.parse(reforcoRecord.details);
                        if (d.group === 'ADM' && (d.admStationId === station.id || d.admStationId === station.name)) occupantIds.add(emp.id);
                    } catch (e) { /* ignora */ }
                }
                return; // com reforço, a lógica PHT/PHTT é substituída
            }

            // TROCA_ADM (prioridade máxima após reforço).
            const troca = records.find(r => r.type === 'TROCA_ADM' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
            if (troca) {
                if (troca.details) {
                    try { const d = JSON.parse(troca.details); if (d.admStationId === station.id || d.admStationId === station.name) occupantIds.add(emp.id); } catch (e) { /* ignora */ }
                }
                return;
            }

            // PHTT vigente e, na ausência dele, PHT — ambos com value 'ADM' e admStationId.
            const phtt = getPhttVigente(records, dateStr);
            const pht = getPhtVigente(records, dateStr);

            if (phtt && phtt.value === 'ADM' && phtt.details) {
                try { const d = JSON.parse(phtt.details); if (d.admStationId === station.id || d.admStationId === station.name) occupantIds.add(emp.id); } catch (e) { /* ignora */ }
                return;
            }
            if (!phtt && pht && pht.value === 'ADM' && pht.details) {
                try { const d = JSON.parse(pht.details); if (d.admStationId === station.id || d.admStationId === station.name) occupantIds.add(emp.id); } catch (e) { /* ignora */ }
            }
        });

        // Alocações manuais explícitas neste posto/data/turno somam à ocupação.
        allocations.forEach(a => {
            if (a.date === dateStr && a.shiftId === anchorShiftId && a.stationId === station.id) occupantIds.add(a.employeeId);
        });

        const vacancies = Math.max(0, minOperators - occupantIds.size);
        if (vacancies > 0) byStation[station.name] = (byStation[station.name] || 0) + vacancies;
    });

    return byStation;
};

/**
 * Agrega `calculateAdmOpenVacanciesForDate` sobre um intervalo de datas, pulando fins de
 * semana/feriados (ADM não opera — a grade também deixa a seção vazia nesses dias).
 */
export const calculateAdmOpenVacancies = (
    employees: Employee[],
    adminStations: WorkStationWithConfig[],
    allocations: DailyAllocation[],
    shiftCycles: ShiftCycle[],
    startDate: Date,
    endDate: Date,
    workStationConfigs?: WorkStationConfig[],
    extraHolidays?: { day: number; month: number; name: string }[]
): AdmVacancyResult => {
    const byStation: Record<string, number> = {};
    let total = 0;

    if (adminStations.length === 0) return { byStation, total };

    const start = new Date(startDate);
    start.setHours(0, 0, 0, 0);
    const end = new Date(endDate);
    end.setHours(0, 0, 0, 0);

    const day = new Date(start);
    while (day <= end) {
        if (!isNonWorkingDay(day, extraHolidays)) {
            const dayByStation = calculateAdmOpenVacanciesForDate(employees, adminStations, allocations, shiftCycles, day, workStationConfigs);
            Object.entries(dayByStation).forEach(([name, v]) => {
                byStation[name] = (byStation[name] || 0) + v;
                total += v;
            });
        }
        day.setDate(day.getDate() + 1);
    }

    return { byStation, total };
};
