import { Employee, EmployeeRecord } from '../types';
import { toLocalISOString } from './dateUtils';
import { parseRecordDetails } from './jsonUtils';

/**
 * Registro que guarda a data da inativação: `type = 'INATIVACAO'`, `startDate`
 * = primeiro dia fora do setor, sem fim enquanto valer.
 *
 * Ele é uma AUSÊNCIA para a escala (`LEGACY_ABSENCE_TYPE_NAMES`, e as cópias
 * em Deno): de `startDate` em diante a pessoa não está disponível, a
 * sanitização tira as alocações e a contagem de vagas não a conta. É o que
 * permite programar a saída: até a data a pessoa segue ATIVA e trabalhando; a
 * partir dela some do Diário, inclusive no planejamento dos meses seguintes.
 *
 * O `status` gravado continua sendo o da tabela; quem lê os empregados aplica
 * `comStatusDaInativacao`, que passa a INACTIVE quando a data chega.
 */
export const TIPO_INATIVACAO = 'INATIVACAO' as const;

interface DetalhesInativacao {
    /** Registros que estavam em andamento e foram encerrados na véspera, com o fim que tinham. */
    encerrados?: { id: string; endDate: string | null }[];
    /** Registros que começavam na data ou depois e foram apagados. */
    apagados?: EmployeeRecord[];
}

const diaAnterior = (iso: string): string => {
    const d = new Date(iso + 'T12:00:00');
    d.setDate(d.getDate() - 1);
    return toLocalISOString(d);
};

const ehInativacao = (r: EmployeeRecord) => (r.type as string) === TIPO_INATIVACAO;

/** A inativação que vale na data (ou a programada para depois, com `aPartirDe`). */
export const getInativacao = (records: EmployeeRecord[] | undefined, dateStr: string): EmployeeRecord | undefined =>
    (records || []).find(r => ehInativacao(r) && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));

/** Inativação marcada para uma data DEPOIS de `hoje` (a pessoa ainda está ativa). */
export const getInativacaoProgramada = (records: EmployeeRecord[] | undefined, hoje: string): EmployeeRecord | undefined =>
    (records || []).find(r => ehInativacao(r) && r.startDate > hoje && !r.endDate);

/**
 * Registros do empregado inativado a partir de `inativoDesde` (primeiro dia
 * fora do setor):
 * - o que começa nessa data ou depois é apagado;
 * - o que está em andamento termina na véspera;
 * - o que já terminou antes fica como está;
 * - entra o registro INATIVACAO, que guarda o que foi mexido — é o que deixa
 *   cancelar uma inativação programada sem perder nada.
 */
export const encerrarRegistrosNaInativacao = (
    records: EmployeeRecord[],
    inativoDesde: string,
    novoId: string = crypto.randomUUID(),
    sectorId?: string,
): { registros: EmployeeRecord[]; ultimoDia: string } => {
    const ultimoDia = diaAnterior(inativoDesde);
    const registros: EmployeeRecord[] = [];
    const detalhes: Required<DetalhesInativacao> = { encerrados: [], apagados: [] };
    for (const rec of records) {
        if (ehInativacao(rec)) { registros.push(rec); continue; }
        if (rec.startDate >= inativoDesde) { detalhes.apagados.push(rec); continue; }
        if (!rec.endDate || rec.endDate > ultimoDia) {
            detalhes.encerrados.push({ id: rec.id, endDate: rec.endDate ?? null });
            registros.push({ ...rec, endDate: ultimoDia });
        } else {
            registros.push(rec);
        }
    }
    registros.push({
        id: novoId,
        sectorId,
        type: TIPO_INATIVACAO as EmployeeRecord['type'],
        value: 'INATIVAÇÃO',
        startDate: inativoDesde,
        details: JSON.stringify(detalhes),
        createdAt: new Date().toISOString(),
    } as EmployeeRecord);
    return { registros, ultimoDia };
};

/**
 * Desfaz uma inativação programada: devolve o fim original de cada registro
 * encerrado na véspera, traz de volta os apagados e tira o INATIVACAO.
 */
export const cancelarInativacao = (records: EmployeeRecord[], inativacao: EmployeeRecord): EmployeeRecord[] => {
    const d = (parseRecordDetails(inativacao.details) || {}) as DetalhesInativacao;
    const fimOriginal = new Map((d.encerrados || []).map(e => [e.id, e.endDate]));
    const restantes = records
        .filter(r => r.id !== inativacao.id)
        .map(r => (fimOriginal.has(r.id) ? { ...r, endDate: fimOriginal.get(r.id) ?? undefined } : r));
    const ids = new Set(restantes.map(r => r.id));
    return [...restantes, ...(d.apagados || []).filter(r => !ids.has(r.id))];
};

/**
 * Reativação: a inativação deixa de valer a partir de `hoje`. A que já tinha
 * começado fica no histórico, encerrada na véspera; a que começaria hoje ou
 * depois sai.
 */
export const encerrarInativacaoNaReativacao = (records: EmployeeRecord[], hoje: string): EmployeeRecord[] => {
    const ontem = diaAnterior(hoje);
    return records.flatMap(r => {
        if (!ehInativacao(r) || (r.endDate && r.endDate < hoje)) return [r];
        if (r.startDate >= hoje) return [];
        return [{ ...r, endDate: ontem }];
    });
};

/** Quem tem inativação valendo hoje é INACTIVE, mesmo que a tabela ainda diga ACTIVE. */
export const comStatusDaInativacao = (emp: Employee, hoje: string): Employee =>
    emp.status === 'ACTIVE' && getInativacao(emp.history?.records, hoje) ? { ...emp, status: 'INACTIVE' } : emp;
