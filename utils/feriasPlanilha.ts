/**
 * Contas da planilha de Férias (`VacationView`) que não dependem de tela:
 * a rodada sugerida de uma marcação e o resumo, no período de marcação do
 * ranking, dos dias de trabalho de cada grupo por quantidade de pessoas em férias.
 */
import { EmployeeRecord, Ranking } from '../types';
import { getApplicableRankingForVacation, getRankingMarkingWindow } from './rankingUtils';

/** Rodada máxima aceita pelo campo do formulário. */
export const RODADA_MAXIMA = 10;

const ehFerias = (r: EmployeeRecord) => r.type === 'AUSENCIA' && r.value === 'FÉRIAS';

/**
 * O período de marcação a que uma férias pertence: o ranking cuja janela de
 * marcação cobre a data de início (o mesmo que numera a barra na grade). Sem
 * ranking aplicável, o ano civil do início.
 */
export const periodoDeMarcacao = (inicio: string, rankings: Ranking[]): string => {
    const ranking = getApplicableRankingForVacation(inicio, rankings);
    return ranking ? `ranking:${ranking.id}` : `ano:${inicio.slice(0, 4)}`;
};

/**
 * Rodada sugerida para uma marcação: a primeira férias do empregado no período
 * de marcação é a rodada 1, a segunda a 2, e assim por diante. Conta as férias
 * já lançadas no mesmo período, sem a que está sendo editada.
 */
export const sugerirRodada = (params: {
    records: EmployeeRecord[] | undefined;
    inicio: string;
    rankings: Ranking[];
    ignorarRecordId?: string | null;
}): number => {
    const { records, inicio, rankings, ignorarRecordId } = params;
    if (!inicio) return 1;
    const periodo = periodoDeMarcacao(inicio, rankings);
    const anteriores = (records || []).filter(r =>
        ehFerias(r) &&
        r.id !== ignorarRecordId &&
        !!r.startDate &&
        periodoDeMarcacao(r.startDate, rankings) === periodo,
    ).length;
    return Math.min(RODADA_MAXIMA, anteriores + 1);
};

export interface PeriodoDoResumo {
    /** `YYYY-MM-DD`, inclusivo. */
    inicio: string;
    fim: string;
    /** Ranking de onde saiu o período; ausente quando caiu no ano civil. */
    rankingAno?: number;
}

/**
 * O período do resumo de um grupo: a janela de marcação do ranking que cobre
 * a data (a mesma que a tela de Ranking mostra como "válido para marcações
 * entre ..."). Sem ranking que a cubra, o ano civil da data.
 */
export const periodoDoResumo = (data: string, rankings: Ranking[]): PeriodoDoResumo => {
    const ranking = getApplicableRankingForVacation(data, rankings);
    if (ranking) {
        const janela = getRankingMarkingWindow(ranking, rankings);
        return { inicio: janela.startDate, fim: janela.endDate, rankingAno: ranking.year };
    }
    const ano = data.slice(0, 4);
    return { inicio: `${ano}-01-01`, fim: `${ano}-12-31` };
};

export interface ResumoDoGrupo {
    inicio: string;
    fim: string;
    /** Dias do período em que o grupo trabalha pela escala. */
    diasDeTrabalho: number;
    /** `porPessoasEmFerias[n]` = dias de trabalho com exatamente `n` pessoas do grupo em férias. */
    porPessoasEmFerias: number[];
}

const isoLocal = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const paraData = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
};

/**
 * Resumo de um grupo no período: quantos dias de trabalho ele tem e, desses,
 * quantos ficam com nenhuma, uma, duas... pessoas em férias.
 *
 * `trabalhaNoDia` diz se o grupo trabalha na data (pela escala vigente nela);
 * `periodos` são as férias do grupo. Todas as datas `YYYY-MM-DD` inclusivas.
 */
export const resumoDoGrupo = (params: {
    inicio: string;
    fim: string;
    trabalhaNoDia: (data: Date) => boolean;
    periodos: { inicio: string; fim: string }[];
}): ResumoDoGrupo => {
    const { inicio, fim, trabalhaNoDia, periodos } = params;

    const emFerias = new Map<string, number>();
    periodos.forEach(p => {
        const de = p.inicio > inicio ? p.inicio : inicio;
        const ate = p.fim < fim ? p.fim : fim;
        if (de > ate) return;
        for (const dia = paraData(de); isoLocal(dia) <= ate; dia.setDate(dia.getDate() + 1)) {
            const chave = isoLocal(dia);
            emFerias.set(chave, (emFerias.get(chave) || 0) + 1);
        }
    });

    let diasDeTrabalho = 0;
    const porPessoasEmFerias: number[] = [0];
    for (const dia = paraData(inicio); isoLocal(dia) <= fim; dia.setDate(dia.getDate() + 1)) {
        if (!trabalhaNoDia(new Date(dia))) continue;
        diasDeTrabalho++;
        const n = emFerias.get(isoLocal(dia)) || 0;
        while (porPessoasEmFerias.length <= n) porPessoasEmFerias.push(0);
        porPessoasEmFerias[n]++;
    }

    return { inicio, fim, diasDeTrabalho, porPessoasEmFerias };
};
