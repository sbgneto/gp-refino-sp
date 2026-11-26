/**
 * Regras do pedido de permuta (`shift_swap_requests`).
 *
 * O pedido só aponta para uma célula da escala e para um colega. Quem grava a
 * permuta é a Escala Diária (`handleCreatePermuta`), pelo mesmo fluxo e com as
 * mesmas validações de quando a supervisão faz a troca à mão — conhecimento,
 * experiência no posto, 7º dia. Por isso aqui só mora o que é do PEDIDO:
 * estados, quais turnos o empregado pode oferecer e quais colegas fazem
 * sentido sugerir.
 *
 * `candidatosPermuta` repete o filtro de `permutaCandidates` do AllocationModal
 * (outro grupo, não ausente, sem permuta na data, ADM só em dia não útil) — e
 * acrescenta um que o modal não precisa: o colega ter conta no app. Se um
 * mudar, o outro muda: senão o empregado pede um colega que a supervisão nem
 * vê como candidato ao abrir a célula.
 */
import { DailyAllocation, Employee, ShiftCycle, ShiftConfig, ShiftSwapRequest, ShiftSwapStatus, WorkStation } from '../types';
import { calculateShiftGroup, getEffectiveGroupOnDate, getEmployeeStatusOnDate, isEmployeeAbsentOnDate } from './scheduleUtils';
import { isNonWorkingDay } from './dateUtils';
import { isSystemEmployee } from '../data';

// ⚠️ Replicada em SQL: predicado do índice `uq_shift_swap_pendente` e o
// `status NOT IN` de `cancelar_permuta` (sql/archive/migration_shift_swap_requests.sql).
export const STATUS_PENDENTES: readonly ShiftSwapStatus[] = ['AGUARDANDO_COLEGA', 'AGUARDANDO_APROVACAO'];

export const isPendente = (status: ShiftSwapStatus): boolean => STATUS_PENDENTES.includes(status);

/** Pendente com a data já passada: ninguém decidiu a tempo. Não há job que feche — é derivado. */
export const isExpirado = (req: Pick<ShiftSwapRequest, 'status' | 'date'>, hoje: string): boolean =>
    isPendente(req.status) && req.date < hoje;

export const ROTULO_STATUS: Record<ShiftSwapStatus, string> = {
    AGUARDANDO_COLEGA: 'Aguardando colega',
    AGUARDANDO_APROVACAO: 'Aguardando supervisão',
    APROVADA: 'Aprovada',
    RECUSADA_COLEGA: 'Recusada pelo colega',
    RECUSADA_SUPERVISAO: 'Recusada pela supervisão',
    CANCELADA: 'Cancelada',
};

/** Tradução dos `reason` devolvidos pelas RPCs. */
const MENSAGEM_MOTIVO: Record<string, string> = {
    nao_autenticado: 'Sua sessão expirou. Entre novamente.',
    sem_vinculo_ativo: 'Sua conta não está vinculada a um empregado ativo neste setor.',
    substituto_invalido: 'O colega escolhido não pode assumir este turno.',
    substituto_sem_conta: 'O colega escolhido não tem conta no app, então não teria como aceitar. Combine com a supervisão.',
    data_passada: 'A data do turno já passou.',
    nao_alocado: 'Você não está mais alocado neste turno e posto.',
    ja_existe_pedido: 'Já existe um pedido pendente para este turno.',
    nao_encontrado: 'Pedido não encontrado.',
    nao_e_o_colega: 'Só o colega convidado pode responder a este pedido.',
    nao_e_quem_pediu: 'Só quem fez o pedido pode cancelá-lo.',
    estado_invalido: 'O pedido mudou de situação. Atualize a tela.',
    sem_permissao: 'Você não tem permissão para decidir pedidos de permuta.',
    permuta_nao_gravada: 'A permuta ainda não foi gravada na escala.',
};

export const mensagemDoMotivo = (reason: string | undefined): string =>
    (reason && MENSAGEM_MOTIVO[reason]) || 'Não foi possível concluir a operação.';

// ⚠️ Replicada em SQL: `solicitar_permuta` (status IN ...), em
// sql/archive/migration_shift_swap_requests.sql. Divergir = o painel oferece turno que
// a RPC recusa com `nao_alocado`.
const STATUS_DE_TRABALHO = new Set<DailyAllocation['status']>(['NORMAL', 'EXTRA', 'PERMUTA']);

/**
 * Turnos que o empregado pode oferecer: alocado num posto de verdade (não
 * Disponíveis/Treinamento/Extras, que não têm vaga a trocar), de hoje até o
 * limite de dias futuros do reforço (o mesmo que `handleCreatePermuta` aplica),
 * e sem pedido pendente para aquele turno.
 */
export function turnosPermutaveis(
    alocacoes: DailyAllocation[],
    employeeId: string,
    postos: Pick<WorkStation, 'id'>[],
    pedidos: ShiftSwapRequest[],
    hoje: string,
    ultimoDia: string,
): DailyAllocation[] {
    const idsDePosto = new Set(postos.map(p => p.id));
    const pendentes = new Set(
        pedidos
            .filter(p => p.origemEmployeeId === employeeId && isPendente(p.status))
            .map(p => `${p.date}|${p.shiftId}`),
    );
    return alocacoes
        .filter(a =>
            a.employeeId === employeeId &&
            STATUS_DE_TRABALHO.has(a.status) &&
            idsDePosto.has(a.stationId) &&
            a.date >= hoje && a.date <= ultimoDia &&
            !pendentes.has(`${a.date}|${a.shiftId}`),
        )
        .sort((a, b) => a.date.localeCompare(b.date) || a.shiftId.localeCompare(b.shiftId));
}

export interface CandidatoPermuta {
    emp: Employee;
    grupo: string;
    /** Tem CONHECIMENTO do posto na data. Sem ele a supervisão ainda pode aprovar, remanejando o turno. */
    conhecePosto: boolean;
}

/**
 * Colegas que podem assumir o turno. Espelha `permutaCandidates`
 * (AllocationModal) — ver o cabeçalho deste arquivo.
 */
export function candidatosPermuta(params: {
    employees: Employee[];
    origemEmployeeId: string;
    date: string;
    shiftId: string;
    stationName: string;
    /**
     * Posto sem exigência de treinamento (`(trainingDurationHours ?? 0) === 0`):
     * todo mundo "sabe" o posto, como no `knowsDirect` do modal.
     */
    postoSemTreinamento?: boolean;
    /**
     * employee_ids com conta ATIVA no setor. Quem não tem conta não consegue
     * aceitar (a RPC recusa com `substituto_sem_conta`), então nem é oferecido.
     * Ausente = não filtra (lista ainda carregando).
     */
    comConta?: Set<string>;
    shiftCycles: ShiftCycle[];
    shifts: ShiftConfig[];
    extraHolidays?: { day: number; month: number; name: string }[];
}): CandidatoPermuta[] {
    const { employees, origemEmployeeId, date, shiftId, stationName, postoSemTreinamento, comConta, shiftCycles, shifts, extraHolidays } = params;
    const alvo = new Date(date + 'T00:00:00');
    const grupoDoTurno = calculateShiftGroup(alvo, shiftId, false, shiftCycles);
    const diaNaoUtil = isNonWorkingDay(alvo, extraHolidays);

    const candidatos: CandidatoPermuta[] = [];
    for (const emp of employees) {
        if (emp.id === origemEmployeeId || emp.status === 'INACTIVE' || isSystemEmployee(emp)) continue;
        if (comConta && !comConta.has(emp.id)) continue;
        if (isEmployeeAbsentOnDate(emp, alvo, shiftCycles, shifts, undefined, grupoDoTurno)) continue;
        const grupo = getEffectiveGroupOnDate(emp, alvo);
        if (!grupo || grupo === grupoDoTurno) continue;
        if (grupo === 'ADM' && !diaNaoUtil) continue;
        if ((emp.history?.records || []).some(r => r.type === 'REFORCO' && r.startDate === date && r.value === 'PERMUTA')) continue;
                const conhecePosto = postoSemTreinamento === true || getEmployeeStatusOnDate(emp, alvo, stationName).hasKnowledge;
        candidatos.push({ emp, grupo, conhecePosto });
    }
    return candidatos.sort((a, b) =>
        Number(b.conhecePosto) - Number(a.conhecePosto) ||
        (a.emp.shortName || a.emp.name).localeCompare(b.emp.shortName || b.emp.name),
    );
}
