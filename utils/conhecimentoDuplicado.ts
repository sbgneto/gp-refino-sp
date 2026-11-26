import { EmployeeRecord } from '../types';

/**
 * CONHECIMENTO duplicado: dois registros do mesmo posto com períodos que se
 * cruzam. Não acrescenta nada (o posto já estava coberto) e quebrava a
 * exclusão — apagar um deles removia TODAS as alocações do posto, inclusive as
 * que o outro continuava cobrindo (caso LUCAS, ÁREA U-50, nov/2026).
 *
 * O registro guarda o posto pelo nome ou, nos antigos, pelo id: a comparação é
 * sempre pelo nome resolvido.
 */

interface PostoRef { id: string; name: string }

const FIM_ABERTO = '9999-12-31';

export const chaveDoPosto = (valor: string | undefined, postos: PostoRef[]): string => {
    if (!valor) return '';
    const posto = postos.find(p => p.id === valor) || postos.find(p => p.name === valor);
    return (posto ? posto.name : valor).trim().toUpperCase();
};

const seCruzam = (aIni: string, aFim: string | undefined, bIni: string, bFim: string | undefined) =>
    aIni <= (bFim || FIM_ABERTO) && bIni <= (aFim || FIM_ABERTO);

/** Outro CONHECIMENTO do mesmo posto cujo período cruza o informado (ignora `ignorarId`). */
export function conhecimentoSobreposto(
    records: EmployeeRecord[],
    novo: { value: string; startDate: string; endDate?: string },
    postos: PostoRef[],
    ignorarId?: string | null,
): EmployeeRecord | undefined {
    const chave = chaveDoPosto(novo.value, postos);
    if (!chave) return undefined;
    return records.find(r =>
        r.type === 'CONHECIMENTO' &&
        r.id !== ignorarId &&
        chaveDoPosto(r.value, postos) === chave &&
        seCruzam(r.startDate, r.endDate, novo.startDate, novo.endDate),
    );
}

export const mensagemConhecimentoDuplicado = (existente: EmployeeRecord): string => {
    const fmt = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('pt-BR');
    const periodo = existente.endDate
        ? `de ${fmt(existente.startDate)} até ${fmt(existente.endDate)}`
        : `desde ${fmt(existente.startDate)}`;
    return `O empregado já tem CONHECIMENTO em ${existente.value} ${periodo}. Ajuste esse registro em vez de criar outro.`;
}

export interface Intervalo { inicio: string; fim: string }

/** Períodos em que OUTROS CONHECIMENTOS do mesmo posto continuam valendo. */
export function coberturaDosOutros(records: EmployeeRecord[], removido: EmployeeRecord, postos: PostoRef[]): Intervalo[] {
    const chave = chaveDoPosto(removido.value, postos);
    return records
        .filter(r => r.type === 'CONHECIMENTO' && r.id !== removido.id && chaveDoPosto(r.value, postos) === chave)
        .map(r => ({ inicio: r.startDate, fim: r.endDate || FIM_ABERTO }));
}

/**
 * Das alocações do empregado no posto, as que ficam sem conhecimento quando o
 * registro sai — as cobertas por outro CONHECIMENTO do mesmo posto ficam.
 * Sem outro registro, são todas (o comportamento de sempre).
 */
export function alocacoesSemCobertura<T extends { date: string }>(alocacoes: T[], cobertura: Intervalo[]): T[] {
    return alocacoes.filter(a => !cobertura.some(c => a.date >= c.inicio && a.date <= c.fim));
}
