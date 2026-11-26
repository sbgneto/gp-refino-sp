import { addDays, parseDateStr, toLocalISOString } from './dateUtils';
import { Ranking, RankingEntry, Employee, EmployeeRecord, VacationScoreRule, GeneralSettings } from '../types';
import { getOriginalGroupOnDate, isEmployeeBrigadistaOnDate, isEmployeeRetiredOnDate } from './scheduleUtils';
import { filterActiveEmployees } from '../hooks/useActiveEmployees';

export interface RankingMarkingWindow {
  startDate: string;
  endDate: string;
}

const getLegacyMarkingEnd = (ranking: Ranking, allRankings: Ranking[]): string => {
  const nextRanking = allRankings
    .filter(r => r.cutoff_date > ranking.cutoff_date)
    .sort((a, b) => a.cutoff_date.localeCompare(b.cutoff_date))[0];

  if (nextRanking) return nextRanking.cutoff_date;

  const cutoffDate = parseDateStr(ranking.cutoff_date);
  if (!cutoffDate) return ranking.cutoff_date;

  cutoffDate.setFullYear(cutoffDate.getFullYear() + 1);
  return toLocalISOString(cutoffDate);
};

export const getRankingMarkingWindow = (ranking: Ranking, allRankings: Ranking[]): RankingMarkingWindow => {
  const startDate = ranking.marking_start_date || addDays(ranking.cutoff_date, 1);
  const endDate = ranking.marking_end_date || getLegacyMarkingEnd(ranking, allRankings);

  return { startDate, endDate };
};

/**
 * Um ranking por ano — o mais recente.
 *
 * Gerar um ranking apaga os do mesmo ano antes de inserir
 * (`RankingView.handleGenerateRanking`), então hoje a regra é uma linha por
 * ano. Linhas anteriores a essa regra sobreviveram no banco, e a tela de
 * Ranking as ignora sozinha: resolve o ano com `find` sobre a lista já
 * ordenada por `created_at` desc.
 *
 * Quem lê `rankings` para exibir precisa aplicar o mesmo critério, senão mostra
 * dados que a tela de Ranking não reconhece — foi assim que o gráfico de férias
 * passou a exibir dois "Corte - Ranking 2026" em datas diferentes e a numerar
 * as pessoas por uma geração descartada.
 */
export const resolveCurrentRankingsByYear = (allRankings: Ranking[]): Ranking[] => {
  const byYear = new Map<number, Ranking>();

  allRankings.forEach(ranking => {
    const atual = byYear.get(ranking.year);
    if (!atual || ranking.created_at > atual.created_at) {
      byYear.set(ranking.year, ranking);
    }
  });

  return Array.from(byYear.values());
};

/**
 * O ranking que numera uma férias, pela data de início.
 *
 * Os candidatos passam por `resolveCurrentRankingsByYear` porque o desempate
 * abaixo é por `cutoff_date` desc: gerações descartadas do mesmo ano dividem a
 * janela de marcação com a vigente e, tendo corte posterior, venciam o
 * desempate — a pessoa aparecia com a posição de um ranking que a tela de
 * Ranking não mostra mais.
 *
 * `getRankingMarkingWindow` continua recebendo a lista completa: para rankings
 * antigos sem `marking_end_date`, ela deduz o fim da janela pelo corte seguinte
 * e precisa enxergar todos.
 */
export const getApplicableRankingForVacation = (vacationStartDate: string, allRankings: Ranking[]): Ranking | undefined => {
  return resolveCurrentRankingsByYear(allRankings)
    .filter(r => {
      const window = getRankingMarkingWindow(r, allRankings);
      return vacationStartDate >= window.startDate && vacationStartDate <= window.endDate;
    })
    .sort((a, b) => {
      const byCutoff = b.cutoff_date.localeCompare(a.cutoff_date);
      if (byCutoff !== 0) return byCutoff;
      return b.created_at.localeCompare(a.created_at);
    })[0];
};

/**
 * As regras que pontuam um ranking. Sempre passadas explicitamente para o
 * cálculo: um ranking exibido usa as regras congeladas nele, e a geração usa as
 * vigentes — as duas coisas coexistem na tela de Ranking.
 */
export interface RegrasPontuacao {
  rules: VacationScoreRule[];
  rankingDays: number;
  defaultScore: number;
}

export interface RankingDetail {
  period: string;
  daysCounted: number;
  score: number;
}

export interface RankingResult {
  employeeId: string;
  matricula: string;
  employeeName: string;
  photoUrl?: string;
  group: string;
  isBrigadista: boolean;
  score: number;
  details: RankingDetail[];
  rankPosition?: number;
  futurePeriodsCount?: number;
  futurePeriods?: EmployeeRecord[];
  totalDaysCounted?: number;
  /**
   * Preenchido quando a pessoa deixou de ser elegível DEPOIS de já constar no
   * ranking (aposentou, foi desligada). Ela continua na lista, sinalizada:
   * removê-la reescreveria a classificação de um ranking que já foi usado para
   * marcar férias.
   */
  situacao?: 'APOSENTADO' | 'INATIVO';
}

/** Regras vigentes do setor — o que uma geração nova congela. */
export const getRegrasVigentes = (
  vacationRules: VacationScoreRule[],
  generalSettings: Pick<GeneralSettings, 'rankingDays' | 'rankingDefaultScore'>,
): RegrasPontuacao => ({
  rules: vacationRules,
  rankingDays: generalSettings.rankingDays || 60,
  defaultScore: generalSettings.rankingDefaultScore || 2,
});

/**
 * Regras de um ranking já gravado. Cai nas vigentes só para rankings anteriores
 * à migration que criou as colunas — não dá para reconstruir que regra valia na
 * época, porque isso nunca foi gravado.
 */
export const getRegrasDoRanking = (ranking: Ranking, regrasVigentes: RegrasPontuacao): RegrasPontuacao => ({
  rules: ranking.score_rules ?? regrasVigentes.rules,
  rankingDays: ranking.ranking_days ?? regrasVigentes.rankingDays,
  defaultScore: ranking.default_score ?? regrasVigentes.defaultScore,
});

/**
 * Pontuação de um empregado no corte do ranking: quanto MENOS ele descansou nos
 * períodos mais valorizados, MENOR a nota — e melhor a posição.
 */
export const calculateEmployeeScore = (
  emp: Employee,
  cutoffDateStr: string,
  regras: RegrasPontuacao,
): { score: number; details: RankingDetail[] } => {
  const cutoffDateObj = parseDateStr(cutoffDateStr);
  if (!cutoffDateObj) return { score: 0, details: [] };

  const { rules: regrasDeDia, rankingDays: rankingDaysToConsider, defaultScore: defaultScorePerDay } = regras;
  const divisor = rankingDaysToConsider / 2;

  const maxRuleFactor = regrasDeDia.length > 0
    ? Math.max(...regrasDeDia.map(r => r.factor))
    : 0;
  const penaltyScorePerDay = Math.max(maxRuleFactor, defaultScorePerDay);

  const vacationRecords = (emp.history?.records || []).filter(r => r.type === 'AUSENCIA' && r.value === 'FÉRIAS');

  const allVacationDays: Date[] = [];
  vacationRecords.forEach(vac => {
    const vacStart = parseDateStr(vac.startDate);
    const vacEnd = vac.endDate ? parseDateStr(vac.endDate) : vacStart;
    if (!vacStart || !vacEnd) return;
    let currentDate = new Date(vacStart);
    while (currentDate <= vacEnd) {
      if (currentDate <= cutoffDateObj) {
        allVacationDays.push(new Date(currentDate));
      }
      currentDate.setDate(currentDate.getDate() + 1);
    }
  });

  const lastVacationDays = allVacationDays
    .sort((a, b) => b.getTime() - a.getTime())
    .slice(0, rankingDaysToConsider);

  let totalScore = 0;
  const details: RankingDetail[] = [];

  if (lastVacationDays.length > 0) {
    const countedPeriods = new Map<string, { days: Date[] }>();
    lastVacationDays.forEach(day => {
      const dayStr = toLocalISOString(day);
      const sourceRecord = vacationRecords.find(rec => rec.startDate <= dayStr && (!rec.endDate || rec.endDate >= dayStr));
      if (sourceRecord) {
        if (!countedPeriods.has(sourceRecord.id)) {
          countedPeriods.set(sourceRecord.id, { days: [] });
        }
        countedPeriods.get(sourceRecord.id)!.days.push(day);
      }
    });

    countedPeriods.forEach((data, recordId) => {
      const record = vacationRecords.find(r => r.id === recordId)!;
      let periodScore = 0;

      data.days.forEach(day => {
        const dayOfMonth = day.getDate();
        const month = day.getMonth() + 1;
        const rule = regrasDeDia.find(r => {
          const checkDate = new Date(2000, month - 1, dayOfMonth);
          const ruleStart = new Date(2000, r.startMonth - 1, r.startDay);
          const ruleEnd = new Date(2000, r.endMonth - 1, r.endDay);
          if (ruleStart <= ruleEnd) return checkDate >= ruleStart && checkDate <= ruleEnd;
          else return checkDate >= ruleStart || checkDate <= ruleEnd;
        });
        periodScore += rule ? rule.factor : defaultScorePerDay;
      });

      details.push({
        period: `${parseDateStr(record.startDate)!.toLocaleDateString('pt-BR')} a ${parseDateStr(record.endDate!)!.toLocaleDateString('pt-BR')}`,
        daysCounted: data.days.length,
        score: parseFloat((divisor > 0 ? periodScore / divisor : 0).toFixed(3))
      });
      totalScore += periodScore;
    });
  }

  const missingDays = Math.max(0, rankingDaysToConsider - lastVacationDays.length);
  if (missingDays > 0) {
    const penalty = missingDays * penaltyScorePerDay;
    totalScore += penalty;
    details.push({
      period: 'PENALIDADE POR DIAS FALTANTES',
      daysCounted: missingDays,
      score: parseFloat((divisor > 0 ? penalty / divisor : 0).toFixed(3))
    });
  }

  const finalScore = divisor > 0 ? totalScore / divisor : 0;

  return {
    score: parseFloat(finalScore.toFixed(3)),
    details
  };
};

/**
 * A data em que o ranking é lido: hoje, presa à janela de marcação — antes dela
 * vale o primeiro dia, depois dela o último.
 *
 * É o que faz uma troca de grupo agendada para o meio do período só aparecer
 * quando a data chega, e o ranking encerrado parar de se mexer.
 */
export const getRankingReferenceDate = (window: RankingMarkingWindow, hojeStr?: string): string => {
  const hoje = hojeStr ?? toLocalISOString(new Date());
  if (hoje < window.startDate) return window.startDate;
  if (hoje > window.endDate) return window.endDate;
  return hoje;
};

/**
 * A classificação de um ranking, recalculada.
 *
 * **Esta é a única fonte da posição em todo o app.** A tela de Ranking, o
 * Planejamento de Férias e o Perfil chamam daqui; enquanto a posição do
 * `#N` das férias saía de `ranking_entries` e a da tela de Ranking era
 * recalculada, a mesma pessoa aparecia com números diferentes em telas
 * diferentes depois de qualquer mudança que mexesse na pontuação.
 *
 * O que é recalculado e o que vem gravado:
 * - pontuação, grupo, brigadista e posição saem dos registros de hoje, na data
 *   de referência (`getRankingReferenceDate`), com as regras congeladas no
 *   ranking;
 * - `ranking_entries` responde só por QUEM compõe a lista além dos ativos:
 *   quem já constava e deixou de ser elegível continua (sinalizado em
 *   `situacao`), e quem sumiu da base aparece com o que foi gravado.
 */
export const computeRankingResults = (
  ranking: Ranking,
  allRankings: Ranking[],
  employees: Employee[],
  allEntries: RankingEntry[],
  regras: RegrasPontuacao,
): RankingResult[] => {
  const window = getRankingMarkingWindow(ranking, allRankings);
  const dataReferencia = getRankingReferenceDate(window);
  const dataReferenciaObj = parseDateStr(dataReferencia);

  const entries = allEntries.filter(e => e.ranking_id === ranking.id);
  const empById = new Map(employees.map(e => [e.id, e]));
  const entryByEmp = new Map(entries.map(e => [e.employee_id, e]));

  // Quem compõe o ranking é resolvido agora, não na geração: quem foi admitido
  // depois entra. `filterActiveEmployees` é o mesmo critério que a geração usa,
  // aplicado na data de referência.
  const ativos = filterActiveEmployees(employees, ranking.sector_id, dataReferencia);
  const idsAtivos = new Set(ativos.map(e => e.id));

  // Quem já constava no ranking e deixou de ser elegível NÃO sai: só ganha um
  // rótulo. Tirá-lo mudaria a posição de todo mundo abaixo e apagaria a
  // explicação de por que alguém marcou a férias que marcou. Quem se aposentou
  // e nunca esteve no ranking também não entra — só aparece quem tem entrada
  // gravada.
  const inelegiveisJaNoRanking = entries
    .map(e => empById.get(e.employee_id))
    .filter((e): e is Employee => !!e && !idsAtivos.has(e.id));

  const situacaoDe = (emp: Employee): RankingResult['situacao'] => {
    if (idsAtivos.has(emp.id)) return undefined;
    return isEmployeeRetiredOnDate(emp, dataReferencia) ? 'APOSENTADO' : 'INATIVO';
  };

  const montar = (emp: Employee, entry?: RankingEntry): RankingResult => {
    const futurePeriods = (emp.history?.records || []).filter(r =>
      r.type === 'AUSENCIA' &&
      r.value === 'FÉRIAS' &&
      r.startDate >= window.startDate &&
      r.startDate <= window.endDate
    );

    const { score, details } = calculateEmployeeScore(emp, ranking.cutoff_date, regras);

    return {
      employeeId: emp.id,
      matricula: emp.matricula || 'N/A',
      employeeName: emp.shortName,
      photoUrl: emp.photoUrl,
      // Cai no snapshot só quando não dá para resolver ao vivo (sem histórico
      // de PHT cobrindo a data).
      group: (dataReferenciaObj
        ? getOriginalGroupOnDate(emp, dataReferenciaObj, undefined, true)
        : undefined) || entry?.group_snapshot || '-',
      // Brigadista acompanha a data de referência, e não o snapshot: ele é o
      // critério de desempate, então uma entrada ou saída da brigada durante a
      // janela precisa mexer na ordem.
      isBrigadista: isEmployeeBrigadistaOnDate(emp, dataReferencia),
      score,
      details,
      rankPosition: 0,
      futurePeriodsCount: futurePeriods.length,
      futurePeriods,
      totalDaysCounted: details.reduce((sum, d) => sum + (d.period.includes('PENALIDADE') ? 0 : d.daysCounted), 0),
      situacao: situacaoDe(emp),
    };
  };

  // Entradas cujo empregado sumiu da base continuam na lista, com o que foi
  // gravado: sumir com ele sem aviso esconderia que o ranking mudou.
  const removidos: RankingResult[] = entries
    .filter(entry => !empById.has(entry.employee_id))
    .map(entry => ({
      employeeId: entry.employee_id,
      matricula: 'N/A',
      employeeName: 'Empregado Removido',
      group: entry.group_snapshot || '-',
      isBrigadista: entry.is_brigadista_snapshot,
      score: entry.score,
      details: [],
      rankPosition: 0,
      futurePeriodsCount: 0,
      futurePeriods: [],
      totalDaysCounted: 0,
    }));

  const results: RankingResult[] = [
    ...ativos.map(emp => montar(emp, entryByEmp.get(emp.id))),
    ...inelegiveisJaNoRanking.map(emp => montar(emp, entryByEmp.get(emp.id))),
    ...removidos,
  ];

  results.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    if (a.isBrigadista && !b.isBrigadista) return -1;
    if (!a.isBrigadista && b.isBrigadista) return 1;
    return a.employeeName.localeCompare(b.employeeName);
  });
  results.forEach((r, idx) => { r.rankPosition = idx + 1; });

  return results;
};

/**
 * Resolve a posição de um empregado num ranking, para as telas que mostram só o
 * `#N` (Planejamento de Férias e Perfil).
 *
 * É a mesma classificação da tela de Ranking — `computeRankingResults` —, não
 * uma ordenação própria das linhas gravadas.
 *
 * **Calcula sob demanda e guarda o resultado por ranking.** Recalcular a
 * classificação não é barato (~20 ms para um setor de 98 empregados) e a
 * substituição da leitura de `ranking_entries` por este cálculo colocaria esse
 * custo na montagem da tela, multiplicado por todos os anos já gerados. Na
 * prática cada tela consulta um ou dois rankings — os que cobrem o período à
 * vista —, então só esses são calculados.
 *
 * Rankings fora de `resolveCurrentRankingsByYear` não resolvem: a posição é
 * sempre consultada pelo ranking que `getApplicableRankingForVacation`
 * devolve, e ele já aplica a mesma regra.
 *
 * O cache vive no fechamento, então o chamador precisa recriar o resolvedor
 * quando empregados, rankings ou entradas mudarem — é o que o `useMemo` das
 * duas telas faz.
 */
export const createRankingPositionResolver = (
  allRankings: Ranking[],
  allEntries: RankingEntry[],
  employees: Employee[],
  regrasVigentes: RegrasPontuacao,
): ((rankingId: string, employeeId: string) => number | undefined) => {
  const rankingsVigentes = new Map(resolveCurrentRankingsByYear(allRankings).map(r => [r.id, r]));
  const cache = new Map<string, Map<string, number>>();

  return (rankingId: string, employeeId: string): number | undefined => {
    let posicoes = cache.get(rankingId);

    if (!posicoes) {
      const ranking = rankingsVigentes.get(rankingId);
      if (!ranking) return undefined;

      posicoes = new Map<string, number>();
      computeRankingResults(
        ranking,
        allRankings,
        employees,
        allEntries,
        getRegrasDoRanking(ranking, regrasVigentes),
      ).forEach(r => {
        if (r.rankPosition) posicoes!.set(r.employeeId, r.rankPosition);
      });
      cache.set(rankingId, posicoes);
    }

    return posicoes.get(employeeId);
  };
};
