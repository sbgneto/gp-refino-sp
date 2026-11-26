import { KnowledgeStat } from './trainingUtils';
import { differenceInDays, getTodayLocal } from './dateUtils';

/**
 * Situação de reciclagem de um conhecimento — as mesmas três cores do antigo
 * "Monitoramento de Conhecimentos": verde em dia, laranja precisando
 * reciclagem (sem operar há mais de 6 meses), cinza sem registro de operação
 * na janela. A régua dos 6 meses é de `calculateEmployeeKnowledgeStats`
 * (`isCritical`); aqui só se separa o "nunca operou" do "operou há muito".
 */
export type StatusReciclagem = 'em_dia' | 'reciclagem' | 'sem_registro';

export const statusReciclagem = (stat: Pick<KnowledgeStat, 'lastDate' | 'isCritical'>): StatusReciclagem =>
    !stat.lastDate ? 'sem_registro' : stat.isCritical ? 'reciclagem' : 'em_dia';

export const STATUS_RECICLAGEM_INFO: Record<StatusReciclagem, { rotulo: string; classe: string; cor: string }> = {
    em_dia: { rotulo: 'Em dia', classe: 'bg-emerald-500', cor: '#10b981' },
    reciclagem: { rotulo: 'Reciclagem', classe: 'bg-amber-500', cor: '#f59e0b' },
    sem_registro: { rotulo: 'Sem registro', classe: 'bg-slate-400', cor: '#94a3b8' },
};

/** Texto do tooltip da bolinha: última operação, horas e dias sem operar. */
export const descreverReciclagem = (stat: Pick<KnowledgeStat, 'lastDate' | 'isCritical' | 'hours'>, hoje = getTodayLocal()): string => {
    const status = STATUS_RECICLAGEM_INFO[statusReciclagem(stat)].rotulo;
    if (!stat.lastDate) return `${status}\nSem operação registrada nos últimos 365 dias`;
    const dias = differenceInDays(stat.lastDate, hoje);
    return [
        status,
        `Última operação: ${stat.lastDate.split('-').reverse().join('/')}`,
        `Horas de operação (365 dias): ${Math.round(stat.hours)}h`,
        `Dias sem operar: ${dias}`,
    ].join('\n');
};

export interface ResumoReciclagem {
    total: number;
    emDia: number;
    reciclagem: number;
    semRegistro: number;
    /** Por posto: habilitados e quantos precisam de reciclagem (inclui sem registro, como o gráfico antigo). */
    porPosto: { nome: string; total: number; criticos: number }[];
}

/** Totais do gráfico. "Críticos" por posto = reciclagem + sem registro. */
export const resumirReciclagem = (itens: { posto: string; status: StatusReciclagem }[]): ResumoReciclagem => {
    const porPosto = new Map<string, { total: number; criticos: number }>();
    let emDia = 0, reciclagem = 0, semRegistro = 0;
    for (const { posto, status } of itens) {
        if (status === 'em_dia') emDia++; else if (status === 'reciclagem') reciclagem++; else semRegistro++;
        const p = porPosto.get(posto) || { total: 0, criticos: 0 };
        p.total++;
        if (status !== 'em_dia') p.criticos++;
        porPosto.set(posto, p);
    }
    return {
        total: itens.length, emDia, reciclagem, semRegistro,
        porPosto: Array.from(porPosto, ([nome, v]) => ({ nome, ...v }))
            .sort((a, b) => b.criticos - a.criticos),
    };
};
