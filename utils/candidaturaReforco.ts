/**
 * Candidatura a vaga de reforço 🙋🏽.
 *
 * O empregado se candidata a uma vaga aberta (`calculateReinforcementNeeds`), a
 * supervisão vê os candidatos na ordem em que se candidataram e autoriza com um
 * clique. O reforço continua sendo gravado pelo fluxo de sempre da Escala
 * Diária (`handleCreateReforcoWithAllocation`); aqui moram só as regras de QUEM
 * pode se candidatar a QUAL vaga, e a ordem.
 *
 * Duas camadas de regra:
 *  - `motivoBaseDeInelegibilidade`: as recusas que a Lista de Reforços já
 *    aplicava a quem é avisado de uma vaga (`candidatosDaVagaSelecionada`).
 *    A lista chama esta mesma função: não há terceira cópia.
 *  - `motivoDeInelegibilidade`: a base mais o que a candidatura também exige —
 *    vaga liberada (automática ou manual), prazo, já escalado,
 *    e as regras trabalhistas (7º dia, interstício < 11h, HE acima do limite).
 *    As trabalhistas BLOQUEIAM a candidatura: o empregado não tem como
 *    autorizar, e quem autoriza continua podendo lançar o reforço à mão.
 *
 * ⚠️ Replicadas em SQL (`sql/archive/migration_reinforcement_applications.sql`):
 * `STATUS_CANDIDATURA` (CHECK da tabela) e a parte das recusas que o banco
 * consegue conferir sozinho em `candidatar_reforco` (prazo, reforço na data,
 * ausência, já escalado, CONHECIMENTO). Ver par em `.claude/agents/referencias/replicas.md`.
 */
import {
    DailyAllocation, Employee, EmployeeRecord, ModoCandidaturaReforco, ReinforcementApplication, ReinforcementApplicationStatus,
    ShiftConfig, ShiftCycle, ShiftGroupConfig, StopAllocation,
} from '../types';
import { ReinforcementNeed, podeAssumirPostoUtil, podeAssumirReforco } from './reinforcementUtils';
import { getOriginalGroupOnDate, isEmployeeAbsentOnDate, isGroupBlockedByAdjacentShift } from './scheduleUtils';
import { validateReforcoLogic } from './validationUtils';
import { isNonWorkingDay } from './dateUtils';
import { getSectorSystemIds, isSystemEmployee } from '../data';
import {
    LIMITE_DIAS_CONSECUTIVOS, encontrarAlocacoesQueGeramIntersticio, encontrarAlocacoesQueGeramSetimoDia, excessoDeHorasExtras,
} from './laborCompliance';

type Feriados = { day: number; month: number; name: string }[];

/**
 * Modo da candidatura no setor (Configurações). ⚠️ Replicado em SQL: o CHECK de
 * `general_settings.reinforcement_application_mode` e o começo de
 * `candidatar_reforco` (par 12 de replicas.md). Valor desconhecido ou ausente
 * (banco sem a coluna) é OFF.
 */
export const MODOS_CANDIDATURA: readonly ModoCandidaturaReforco[] = ['OFF', 'ABERTAS', 'TODAS'];

export const lerModoCandidatura = (valor: unknown): ModoCandidaturaReforco =>
    (MODOS_CANDIDATURA as readonly unknown[]).includes(valor) ? valor as ModoCandidaturaReforco : 'OFF';

export const modoCandidatura = (settings: { reinforcement_application_mode?: unknown } | null | undefined): ModoCandidaturaReforco =>
    lerModoCandidatura(settings?.reinforcement_application_mode);

/** ABERTAS exige vaga liberada; TODAS aceita a não liberada para o grupo prioritário. */
export const exigeLiberacao = (modo: ModoCandidaturaReforco): boolean => modo !== 'TODAS';

// ⚠️ Replicada em SQL: CHECK de `reinforcement_applications.status`.
export const STATUS_CANDIDATURA: readonly ReinforcementApplicationStatus[] = ['PENDENTE', 'AUTORIZADA', 'RECUSADA', 'CANCELADA'];

export const ROTULO_STATUS_CANDIDATURA: Record<ReinforcementApplicationStatus, string> = {
    PENDENTE: 'Aguardando supervisão',
    AUTORIZADA: 'Autorizada',
    RECUSADA: 'Recusada',
    CANCELADA: 'Cancelada',
};

/** Pendente com a data já passada: ninguém decidiu a tempo. Derivado, não há job que feche. */
export const candidaturaExpirada = (c: Pick<ReinforcementApplication, 'status' | 'date'>, hoje: string): boolean =>
    c.status === 'PENDENTE' && c.date < hoje;

/** A vaga é (data, turno) — mesma chave do card da Lista e da linha de vagas da Escala. */
export const chaveVaga = (date: string, shiftId: string): string => `${date}|${shiftId}`;

/** Tradução dos `reason` devolvidos pelas RPCs e dos motivos calculados aqui. */
const MENSAGEM_MOTIVO: Record<string, string> = {
    nao_autenticado: 'Sua sessão expirou. Entre novamente.',
    sem_vinculo_ativo: 'Sua conta não está vinculada a um empregado ativo neste setor.',
    vaga_invalida: 'Vaga inválida.',
    data_passada: 'A data do turno já passou.',
    fora_do_prazo: 'A vaga está além do prazo de dias futuros para reforço.',
    ja_tem_reforco: 'Você já tem reforço nesta data.',
    ausente_na_data: 'Você tem ausência lançada nesta data.',
    ja_escalado_no_turno: 'Você já está escalado neste turno.',
    sem_conhecimento: 'Você não tem conhecimento ativo em nenhum posto útil desta vaga.',
    ja_candidatado: 'Você já se candidatou a esta vaga.',
    nao_encontrado: 'Candidatura não encontrada.',
    estado_invalido: 'A candidatura mudou de situação. Atualize a tela.',
    sem_permissao: 'Você não tem permissão para esta ação.',
    reforco_nao_gravado: 'O reforço ainda não foi gravado na escala.',
    // Calculados no cliente
    inativo: 'Empregado inativo.',
    sem_vaga: 'A vaga já foi preenchida.',
    intersticio_adjacente: 'Seu grupo trabalha num turno colado a este (interstício).',
    escala_do_grupo: 'Seu grupo PHT/PHTT não pode fazer reforço neste turno.',
    vaga_nao_liberada: 'A vaga ainda não foi liberada para reforço.',
    candidatura_desativada: 'A candidatura a reforço está desligada neste setor.',
    proprio_grupo: 'O turno é do seu próprio grupo.',
    adm_dia_util: 'Quem está no ADM só faz reforço em dia não útil.',
    setimo_dia: 'Geraria o 7º dia consecutivo de trabalho.',
    intersticio: 'Deixaria menos de 11h de descanso entre turnos.',
    horas_extras: 'Passaria do limite mensal de horas extras.',
};

export const mensagemDoMotivoCandidatura = (reason: string | undefined): string =>
    (reason && MENSAGEM_MOTIVO[reason]) || 'Não foi possível concluir a operação.';

export type MotivoInelegibilidade = keyof typeof MENSAGEM_MOTIVO;
/** Os motivos vistos por quem autoriza (o texto acima fala com o empregado). */
const MENSAGEM_SUPERVISAO: Record<string, string> = {
    data_passada: 'A data do turno já passou.',
    fora_do_prazo: 'Vaga além do prazo de dias futuros para reforço.',
    ja_tem_reforco: 'Já tem reforço nesta data.',
    ausente_na_data: 'Tem ausência lançada nesta data.',
    ja_escalado_no_turno: 'Já está escalado neste turno.',
    sem_conhecimento: 'Sem conhecimento ativo (ou sem VS, onde o posto exige) em nenhum posto útil da vaga.',
    inativo: 'Empregado inativo.',
    sem_vaga: 'A vaga já foi preenchida.',
    intersticio_adjacente: 'O grupo dele trabalha num turno colado a este (interstício).',
    escala_do_grupo: 'O grupo PHT/PHTT dele não pode fazer reforço neste turno.',
    vaga_nao_liberada: 'A vaga ainda não foi liberada para reforço.',
    candidatura_desativada: 'A candidatura a reforço está desligada neste setor.',
    proprio_grupo: 'O turno é do próprio grupo dele.',
    adm_dia_util: 'Está no ADM, que só faz reforço em dia não útil.',
    setimo_dia: 'Geraria o 7º dia consecutivo de trabalho.',
    intersticio: 'Deixaria menos de 11h de descanso entre turnos.',
    horas_extras: 'Passaria do limite mensal de horas extras.',
};

export const mensagemParaSupervisao = (motivo: string | null | undefined): string =>
    (motivo && MENSAGEM_SUPERVISAO[motivo]) || mensagemDoMotivoCandidatura(motivo || undefined);


/**
 * O grupo que a pessoa está cumprindo na data: PHTT vigente, senão PHT. É o
 * mesmo do `AllocationModal` (`getEffectiveGroupOnDate`, sem o REFORCO — um
 * reforço na data já barra a candidatura por si). NÃO é o grupo de origem
 * (`ignorePHTT`): quem está em PHTT para o ADM trabalha 08–17 em dia útil, e
 * conferir turno colado e "próprio grupo" contra a escala do PHT dava vaga
 * errada (caso SILVIO, PHT G3 + PHTT ADM, nov/2026). Sem PHTT, é o PHT.
 */
export const grupoEfetivo = (emp: Employee, need: Pick<ReinforcementNeed, 'dateObj'>): string | null =>
    getOriginalGroupOnDate(emp, need.dateObj);

export interface ContextoBaseCandidatura {
    shifts: ShiftConfig[];
    shiftCycles: ShiftCycle[];
    shiftGroups: ShiftGroupConfig[];
    /** Posto de treinamento do setor (`getSectorSystemIds`), para `podeAssumirReforco`. */
    stationTrainingId?: string;
}

/**
 * As recusas que a Lista de Reforços aplica a quem pode ser avisado da vaga
 * (`candidatosDaVagaSelecionada`). `null` = passa.
 */
export const motivoBaseDeInelegibilidade = (
    emp: Employee,
    need: ReinforcementNeed,
    ctx: ContextoBaseCandidatura,
): MotivoInelegibilidade | null => {
    const registros = emp.history?.records || [];

    if (registros.some(r => r.type === 'REFORCO' && r.startDate === need.date)) return 'ja_tem_reforco';

    // O grupo escalado importa: é o mesmo argumento que `handleAssignReinforcement` passa.
    if (isEmployeeAbsentOnDate(emp, need.dateObj, ctx.shiftCycles, ctx.shifts, undefined, need.scheduledGroup)) return 'ausente_na_data';

    const grupoDoEmpregado = grupoEfetivo(emp, need);
    if (isGroupBlockedByAdjacentShift(grupoDoEmpregado, need.dateObj, need.shift.id, ctx.shifts, ctx.shiftCycles)) return 'intersticio_adjacente';

    if (!podeAssumirReforco(emp, need, ctx.stationTrainingId)) return 'sem_conhecimento';

    if (need.scheduledGroup && need.scheduledGroup !== 'ADM') {
        const v = validateReforcoLogic(registros, need.date, need.scheduledGroup, ctx.shiftGroups, ctx.shiftCycles);
        if (!v.isValid) return 'escala_do_grupo';
    }
    return null;
};

export interface ContextoCandidatura extends ContextoBaseCandidatura {
    sectorId: string;
    /** Alocações da janela do App. A conta trabalhista lê só as da pessoa. */
    allocations: DailyAllocation[];
    stopAllocations: StopAllocation[];
    extraHolidays?: Feriados;
    /** YYYY-MM-DD */
    hoje: string;
    /** `max_days_future_reinforcement` (padrão 30). */
    prazoDias: number;
    /** `max_reinforcement_hours_per_month` (0 desliga a trava). */
    limiteHorasExtras: number;
    /** `admin_reinforcement_hours_default`. */
    horasReforcoAdm: number;
    /**
     * Padrão de `exigirLiberacao` quando a chamada não diz: sai do modo do setor
     * (`exigeLiberacao(modoCandidatura(settings))`). Ausente = true.
     */
    exigirLiberacao?: boolean;
}

const somarDias = (iso: string, dias: number): string => {
    const d = new Date(iso + 'T00:00:00');
    d.setDate(d.getDate() + dias);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${mm}-${dd}`;
};

/**
 * Faixa de alocações que a candidatura precisa ler: de hoje até o prazo do
 * reforço, mais a margem do 7º dia nas duas pontas. A janela de
 * `useAllocations` segue a âncora da tela, não hoje — com o gestor olhando
 * outubro, as vagas de novembro sairiam todas "abertas".
 */
export const faixaDaCandidatura = (hoje: string, prazoDias: number): { inicio: string; fim: string } => ({
    inicio: somarDias(hoje, -LIMITE_DIAS_CONSECUTIVOS),
    fim: somarDias(hoje, prazoDias + LIMITE_DIAS_CONSECUTIVOS),
});

/**
 * O REFORCO que a autorização gravaria, para a conta de HE. Mesmo formato de
 * `handleCreateReforco` (valor 'REFORCO', um dia, `details.shiftId`/`duration`).
 */
const registroDoReforco = (emp: Employee, need: ReinforcementNeed): EmployeeRecord => ({
    id: `candidatura-${need.date}-${need.shift.id}`,
    sectorId: emp.sectorId,
    type: 'REFORCO',
    value: 'REFORCO',
    startDate: need.date,
    endDate: need.date,
    details: JSON.stringify({ shiftId: need.shift.id, shiftName: need.shift.name, group: need.scheduledGroup, duration: need.shift.duration }),
});

/**
 * A candidatura inteira: a base, mais grupo, prazo, já escalado e as regras
 * trabalhistas. `alocacoesDaPessoa` é opcional só para o chamador que já tem a
 * lista por pessoa (evita refiltrar a janela inteira a cada vaga).
 */
export const motivoDeInelegibilidade = (
    emp: Employee,
    need: ReinforcementNeed,
    ctx: ContextoCandidatura,
    alocacoesDaPessoa?: DailyAllocation[],
    opcoes: {
        /**
         * `true` (candidatura): só vaga liberada. `false` (filtro por nome da
         * Lista de Reforços, visão da supervisão): vaga liberada OU grupo
         * prioritário igual ao da pessoa — a supervisão chama o prioritário
         * antes da liberação.
         */
        exigirLiberacao?: boolean;
    } = {},
): MotivoInelegibilidade | null => {
    const exigirLiberacao = opcoes.exigirLiberacao ?? ctx.exigirLiberacao ?? true;
    if (emp.status === 'INACTIVE' || emp.isSupport || isSystemEmployee(emp)) return 'inativo';
    if (need.date < ctx.hoje) return 'data_passada';
    if (need.date > somarDias(ctx.hoje, ctx.prazoDias)) return 'fora_do_prazo';
    if (need.vacancies <= 0) return 'sem_vaga';
    // Só vaga LIBERADA (automática por `auto_release_days`, ou manual pelo
    // marcador). A vaga repentina ainda em contagem chega com `isReleased =
    // false`. Antes da liberação a vaga é do grupo prioritário, chamado pela
    // supervisão — não é aberta a candidatura. ⚠️ Replicada em SQL
    // (`candidatar_reforco`, par 12 de replicas.md).
    const grupo = grupoEfetivo(emp, need);
    if (exigirLiberacao ? !need.isReleased : (!need.isReleased && need.reinforcementGroup !== grupo)) return 'vaga_nao_liberada';

    // Grupo antes da base: para quem está no ADM, "está no ADM" é o motivo
    // que explica a vaga de dia útil — não a falta de conhecimento.
    if (need.scheduledGroup === grupo) return 'proprio_grupo';

    const sistema = getSectorSystemIds(ctx.sectorId);
    const minhas = alocacoesDaPessoa ?? ctx.allocations.filter(a => a.employeeId === emp.id);
    const reais = minhas.filter(a => a.stationId !== sistema.STATION_RELEASE_MARKER);

    const noAdm = reais.some(a => a.date === need.date && a.shiftId === 'ADM');
    if ((noAdm || grupo === 'ADM') && !isNonWorkingDay(need.dateObj, ctx.extraHolidays)) return 'adm_dia_util';

    const base = motivoBaseDeInelegibilidade(emp, need, ctx);
    if (base) return base;

    if (reais.some(a => a.date === need.date && a.shiftId === need.shift.id)) return 'ja_escalado_no_turno';

    // Trabalhistas: a mesma conta da gravação (`laborCompliance.ts`), sobre
    // uma alocação EXTRA candidata — é o que a autorização gravaria.
    const candidata: DailyAllocation = {
        id: `candidatura-${emp.id}-${need.date}-${need.shift.id}`,
        sectorId: ctx.sectorId,
        date: need.date,
        shiftId: need.shift.id,
        stationId: 'AVAILABLE',
        employeeId: emp.id,
        status: 'EXTRA',
        position: 0,
    };
    const lista = [...minhas, candidata];
    const ctxTrabalhista = {
        employeesById: new Map([[emp.id, emp]]),
        stopAllocations: ctx.stopAllocations.filter(a => a.employeeId === emp.id),
        shiftCycles: ctx.shiftCycles,
        shifts: ctx.shifts,
        extraHolidays: ctx.extraHolidays,
        hoje: ctx.hoje,
    };
    if (encontrarAlocacoesQueGeramSetimoDia([candidata], lista, ctxTrabalhista).violacoes.length > 0) return 'setimo_dia';
    if (encontrarAlocacoesQueGeramIntersticio([candidata], lista, ctxTrabalhista).violacoes.length > 0) return 'intersticio';

    const excesso = excessoDeHorasExtras({
        antes: emp,
        recordsDepois: [...(emp.history?.records || []), registroDoReforco(emp, need)],
        data: need.date,
        dailyAllocations: minhas,
        stopAllocations: ctxTrabalhista.stopAllocations,
        shiftCycles: ctx.shiftCycles,
        shifts: ctx.shifts,
        limiteHorasExtras: ctx.limiteHorasExtras,
        horasReforcoAdm: ctx.horasReforcoAdm,
    });
    if (excesso) return 'horas_extras';

    return null;
};

/**
 * Postos úteis da vaga que o empregado pode assumir (conhecimento e, onde o
 * posto exige, VS). Só postos reais: o treinamento não conta para candidatura,
 * e o banco confere o CONHECIMENTO pelos mesmos nomes.
 */
export const postosQueAssume = (emp: Employee, need: ReinforcementNeed): ReinforcementNeed['usefulSkills'] =>
    need.usefulSkills.filter(p => podeAssumirPostoUtil(emp, p, need.date));

/** Nomes (e ids) a mandar para `candidatar_reforco` — o CONHECIMENTO guarda o nome. */
export const postosParaRpc = (emp: Employee, need: ReinforcementNeed): string[] => {
    const nomes = new Set<string>();
    postosQueAssume(emp, need).forEach(p => { nomes.add(p.stationName); nomes.add(p.stationId); });
    return [...nomes];
};

export interface VagaParaCandidatura {
    need: ReinforcementNeed;
    chave: string;
    motivo: MotivoInelegibilidade | null;
    /** Postos que a pessoa assumiria; o posto aberto direto vem primeiro. */
    postos: ReinforcementNeed['usefulSkills'];
}

/** Todas as vagas, cada uma com o motivo de não poder (ou `null`). Elegíveis primeiro, por data. */
export const vagasParaCandidatura = (
    emp: Employee,
    needs: ReinforcementNeed[],
    ctx: ContextoCandidatura,
): VagaParaCandidatura[] => {
    const minhas = ctx.allocations.filter(a => a.employeeId === emp.id);
    // `postosQueAssume` usa o mesmo critério de conhecimento da base: com o
    // treinamento fora, a vaga que só o treinamento cobre também sai.
    const ctxSemTreinamento = { ...ctx, stationTrainingId: undefined };
    return needs
        .map(need => {
            const postos = postosQueAssume(emp, need).sort((a, b) => Number(b.isDirect) - Number(a.isDirect));
            const motivo = motivoDeInelegibilidade(emp, need, ctxSemTreinamento, minhas);
            return { need, chave: chaveVaga(need.date, need.shift.id), motivo, postos };
        })
        .sort((a, b) => {
            if ((a.motivo === null) !== (b.motivo === null)) return a.motivo === null ? -1 : 1;
            return a.need.date.localeCompare(b.need.date) || (a.need.shift.startTime || '').localeCompare(b.need.shift.startTime || '');
        });
};

export interface CandidaturaOrdenada extends ReinforcementApplication {
    /** 1 = primeiro a se candidatar à vaga, entre as pendentes. */
    posicao: number;
}

/**
 * Candidaturas PENDENTES (não expiradas) por vaga, na ordem em que foram
 * feitas (`createdAt`, desempate pelo id). A ordem é apoio à supervisão, não
 * fila obrigatória.
 */
export const candidaturasPorVaga = (
    candidaturas: ReinforcementApplication[],
    hoje: string,
): Map<string, CandidaturaOrdenada[]> => {
    const mapa = new Map<string, ReinforcementApplication[]>();
    for (const c of candidaturas) {
        if (c.status !== 'PENDENTE' || candidaturaExpirada(c, hoje)) continue;
        const k = chaveVaga(c.date, c.shiftId);
        const l = mapa.get(k);
        if (l) l.push(c); else mapa.set(k, [c]);
    }
    const ordenado = new Map<string, CandidaturaOrdenada[]>();
    mapa.forEach((lista, k) => {
        ordenado.set(k, [...lista]
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
            .map((c, i) => ({ ...c, posicao: i + 1 })));
    });
    return ordenado;
};

/**
 * A justificativa pré-selecionada na autorização em um clique: a do REFORCO
 * remunerado lançado por último no setor (`createdAt`), se ainda existir na
 * lista; senão a primeira da lista.
 */
export const justificativaPadrao = (
    employees: Employee[],
    justificativas: { id: string }[],
): string => {
    const ids = new Set(justificativas.map(j => j.id));
    let melhor: { quando: string; id: string } | null = null;
    for (const e of employees) {
        for (const r of e.history?.records || []) {
            if (r.type !== 'REFORCO' || r.value === 'PERMUTA' || !r.createdAt || !r.details) continue;
            if (melhor && r.createdAt <= melhor.quando) continue;
            let id: unknown;
            try { id = (typeof r.details === 'string' ? JSON.parse(r.details) : r.details)?.justification_id; } catch { continue; }
            if (typeof id === 'string' && ids.has(id)) melhor = { quando: r.createdAt, id };
        }
    }
    return melhor?.id || justificativas[0]?.id || '';
};

/** "1º", "2º"… */
export const ordinal = (n: number): string => `${n}º`;
