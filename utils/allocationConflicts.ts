import { AbsenceType, DailyAllocation, Employee, ShiftConfig, ShiftCycle, WorkStation } from '../types';
import { calculateShiftGroup, hasAbsenceRecordOnDate, isEmployeeAvailableForGroup } from './scheduleUtils';
import { getShiftCycleAt } from './shiftConfigUtils';
import { getSectorSystemIds } from '../data';

/**
 * Quando os REGISTROS de uma pessoa tiram dela uma alocação já gravada:
 * inativa, ausente, ou fora do grupo da alocação (PHT/PHTT).
 *
 * Mora à parte porque tem dois donos que precisam dar a mesma resposta:
 * `sanitizeAllocations` (`validationUtils.ts`), que apaga essas alocações
 * quando o empregado é salvo, e `excecoesPorMudancaDeRegistros`
 * (`laborCompliance.ts`), que confere 7º dia e interstício sobre a escala que
 * vai existir DEPOIS desse salvamento. Sem a mesma regra dos dois lados, um
 * PHTT que troca a pessoa de grupo era conferido com os turnos do grupo antigo
 * — que a sanitização apaga — somados aos do novo (caso da KELI, PHTT para o
 * ADM com a escala de outubro já montada).
 */
export interface ContextoSaneamento {
    shiftCycles: ShiftCycle[];
    shifts: ShiftConfig[];
    absenceTypes: AbsenceType[];
    adminStations: WorkStation[];
    sectorId: string;
    hoje: string;
}

export interface SaneamentoPreparado extends ContextoSaneamento {
    /** `absenceTypes` mais os nomes legados sem acento que a sanitização sempre tratou como ausência. */
    tiposAusencia: AbsenceType[];
    idsPostoAdm: Set<string>;
}

/** O que não muda de alocação para alocação, calculado uma vez por lote. */
export const prepararSaneamento = (ctx: ContextoSaneamento): SaneamentoPreparado => {
    // O posto de sistema TREINAMENTO ADM conta como ADM junto com os postos administrativos:
    // ele não está em `adminStations` (o hook tira os IDs de sistema da lista), mas a linha
    // dele na Escala Diária é a do ADM, e quem é alocado ali é gente do ADM.
    const idsPostoAdm = new Set(ctx.adminStations.map(s => s.id));
    idsPostoAdm.add(getSectorSystemIds(ctx.sectorId).STATION_ADM_TRAINING);
    return {
        ...ctx,
        tiposAusencia: [
            ...ctx.absenceTypes,
            ...['FALTA', 'FERIAS', 'LICENCA'].map(name => ({ name }) as AbsenceType),
        ],
        idsPostoAdm,
    };
};

export const ehEmpregadoSistema = (emp: Employee) => emp.name === 'SYSTEM' || emp.shortName === 'SYSTEM';

/**
 * Último dia em que o empregado tinha grupo (PHT/PHTT de grupo), quando TODOS
 * esses vínculos estão encerrados; `null` se algum segue aberto (ou não há).
 * PHT/PHTT numérico é banco de horas, não vínculo.
 */
export const fimDoUltimoVinculo = (emp: Employee): string | null => {
    let fim = '';
    for (const r of emp.history?.records || []) {
        if ((r.type !== 'PHT' && r.type !== 'PHTT') || !r.value || !isNaN(Number(r.value))) continue;
        if (!r.endDate) return null;
        if (r.endDate > fim) fim = r.endDate;
    }
    return fim || null;
};

export const alocacaoSaiPelosRegistros = (alloc: DailyAllocation, emp: Employee, p: SaneamentoPreparado): boolean => {
    const dateStr = alloc.date;
    const allocDate = new Date(dateStr + 'T12:00:00');

    // BLOQUEIO 1: Funcionário inativo — alocação de hoje em diante, e também a
    // que fica DEPOIS do último dia de grupo dele. Só "hoje em diante" deixava
    // para trás o dia entre o fim do vínculo e a inativação: a CLARA saiu do G4
    // em 30/10, foi inativada em 01/11, e a alocação de 31/10 ficou na grade —
    // enquanto a contagem de vagas, que não conta inativo, abria uma vaga ali.
    if (emp.status === 'INACTIVE') {
        if (dateStr >= p.hoje) return true;
        const fim = fimDoUltimoVinculo(emp);
        if (fim && dateStr > fim) return true;
    }

    // BLOQUEIO 2: Regras para funcionários ativos
    if (emp.status !== 'ACTIVE' || ehEmpregadoSistema(emp)) return false;

    // Grupo ao qual esta alocação pertence. Fica vazio quando não é possível resolver
    // (sem ciclos configurados), caso em que as regras abaixo caem no comportamento padrão.
    const scheduledGroup = p.shiftCycles.length > 0 ? calculateShiftGroup(allocDate, alloc.shiftId, false, p.shiftCycles) : '';
    const allocationGroup = p.idsPostoAdm.has(alloc.stationId) ? 'ADM' : scheduledGroup;

    const cycle = p.shiftCycles.length > 0 ? getShiftCycleAt(p.shiftCycles, allocDate) : undefined;
    const turnosDaData = cycle?.shiftsConfig || p.shifts;

    // 2a. Ausência — a MESMA regra que decide quem aparece como disponível
    // (`hasAbsenceRecordOnDate`, via `isEmployeeAvailableForGroup`). Uma regra
    // própria aqui divergia dela: o DÉBITO DE HORAS de até meio turno deixava a
    // pessoa disponível (a alocação automática a escalava) e a sanitização
    // apagava a alocação no salvamento seguinte.
    //
    // O grupo da alocação vai junto: ausências "somente turno" (FOLGA POR
    // PERMUTA, DÉBITO DE HORAS) afastam o empregado apenas do seu próprio grupo —
    // sem isso, uma permuta recíproca se autodestrói (a folga de uma perna apaga a
    // alocação conquistada na outra).
    if (hasAbsenceRecordOnDate(emp, allocDate, p.shiftCycles, turnosDaData, p.tiposAusencia, allocationGroup || undefined)) return true;

    // 2b. Compatibilidade de Grupo (PHT/PHTT) - Aplicada para toda alocação NORMAL,
    // incluindo postos de treinamento, para evitar permanência após troca de grupo.
    //
    // A comparação é contra o grupo DA ALOCAÇÃO, não contra o grupo escalado no turno.
    // Nos postos do ADM (incluindo TREINAMENTO ADM) os dois nunca coincidem: quem está
    // no ADM tem grupo efetivo 'ADM' e o turno daquele dia é de um G1..G5. Usando o grupo
    // do turno, TODA alocação manual no ADM era classificada como conflito e sumia sem
    // erro nenhum — a pessoa era escolhida no modal e simplesmente não aparecia na linha.
    if (alloc.status === 'NORMAL' && p.shiftCycles.length > 0) {
        if (!isEmployeeAvailableForGroup(emp, allocDate, allocationGroup, alloc.shiftId, p.shiftCycles, turnosDaData)) return true;
    }

    return false;
};
