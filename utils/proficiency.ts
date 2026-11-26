import { Employee, EmployeeRecord, ProficiencyAssessment, ProficiencyLevel } from '../types';
import { parseRecordDetails } from './jsonUtils';

/**
 * Nível de Proficiência — PE-2REF-00190 (Metodologia de TLT do Refino).
 *
 * O padrão troca o binário "experiente / pouca experiência", que o app
 * deduzia pela idade do CONHECIMENTO, por uma escala AVALIADA pela gerência
 * por empregado × posto. Três regras deste módulo sustentam o resto do app:
 *
 * 1. **CONHECIMENTO continua sendo o "habilitado a operar".** Dezenas de pontos
 *    (gate de alocação, matriz, alocação automática, relatórios) o consultam.
 *    A invariante `nível >= VO <=> CONHECIMENTO ativo` é mantida por quem
 *    grava (`planejarAvaliacao`), e a leitura a respeita: sem CONHECIMENTO
 *    ativo não há nível operacional, qualquer que seja a avaliação.
 * 2. **Sem avaliação, quem tem CONHECIMENTO é VO.** Conhecimento lançado por
 *    outro caminho (importação, "Efetivar Treinamento" antigo) não pode deixar
 *    a pessoa sem nível.
 * 3. **`emp.proficiency === undefined` quer dizer "não carregado"** (migração
 *    não aplicada, tabela ilegível), e aí `isExperienced` cai na regra antiga,
 *    por anos. Sem isso, antes da migração todo posto de 2+ vagas acenderia o
 *    alerta de "sem VS" — ninguém teria VS.
 */

export const PROFICIENCY_ORDER: readonly ProficiencyLevel[] = ['VB', 'VE', 'VO', 'VS', 'VP'];

/** Nível mínimo para operar o posto (alocação). */
export const NIVEL_OPERACIONAL: ProficiencyLevel = 'VO';
/** Nível que conta como referência da equipe e habilita o instrutor. */
export const NIVEL_REFERENCIA: ProficiencyLevel = 'VS';

/** Autor gravado pela conversão automática — não conta como revisão do mapa. */
export const AVALIADOR_MIGRACAO = 'Migração automática';

/** Autor exibido na passagem VO → VS calculada pelo prazo do posto. */
export const AVALIADOR_AUTOMATICO = 'Automático (prazo do posto)';

/** Prazo do padrão para atualizar o mapa: no mínimo uma vez por ano. */
export const DIAS_REVISAO_MAPA = 365;

export interface ProficiencyInfo {
    sigla: ProficiencyLevel;
    nome: string;
    /** Conceito para a Área, conforme a Escala de Proficiência do padrão. */
    conceito: string;
    /** Conceito para o Núcleo Comum de Excelência Operacional. */
    pratica: string;
    /** Classes Tailwind da célula/selo. */
    classe: string;
}

export const PROFICIENCY_INFO: Record<ProficiencyLevel, ProficiencyInfo> = {
    VB: {
        sigla: 'VB', nome: 'Visão Básica',
        conceito: 'Concluiu o curso de formação (treinamento teórico).',
        pratica: 'Conhece as práticas.',
        classe: 'bg-slate-200 text-slate-700 border-slate-300',
    },
    VE: {
        sigla: 'VE', nome: 'Visão Específica',
        conceito: 'Concluiu a formação operacional específica (treinamento teórico-prático).',
        pratica: 'Conhece as práticas e recebeu treinamento.',
        classe: 'bg-amber-100 text-amber-800 border-amber-300',
    },
    VO: {
        sigla: 'VO', nome: 'Visão Operacional',
        conceito: 'Concluiu a Formação Operacional Assistida (TLT de Formação).',
        pratica: 'Aplica as práticas no seu dia a dia.',
        classe: 'bg-sky-100 text-sky-800 border-sky-300',
    },
    VS: {
        sigla: 'VS', nome: 'Visão Sistêmica',
        conceito: 'Visão completa e ampla dos processos operacionais, de como interagem e de seus impactos na Unidade.',
        pratica: 'Aplica as práticas e pode atuar como instrutor de TLT.',
        classe: 'bg-emerald-100 text-emerald-800 border-emerald-300',
    },
    VP: {
        sigla: 'VP', nome: 'Visão Plena',
        conceito: 'Conhecimento profundo dos processos, permitindo otimização, diagnóstico e solução de problemas.',
        pratica: 'Aplica as práticas, pode ser instrutor, elabora as práticas e é referência na unidade.',
        classe: 'bg-violet-100 text-violet-800 border-violet-300',
    },
};

export const isProficiencyLevel = (v: unknown): v is ProficiencyLevel =>
    typeof v === 'string' && (PROFICIENCY_ORDER as readonly string[]).includes(v);

const rank = (l: ProficiencyLevel) => PROFICIENCY_ORDER.indexOf(l);

/** `level` é pelo menos `min`. `null` (sem nível) nunca é. */
export const atLeast = (level: ProficiencyLevel | null | undefined, min: ProficiencyLevel): boolean =>
    !!level && rank(level) >= rank(min);

// ─────────────────────────────────────────────────────────────
// Índice — roda no caminho quente da Escala Diária
// ─────────────────────────────────────────────────────────────
// Mesma premissa dos índices de `scheduleUtils`: o array vem do TanStack Query
// e nunca é mutado no lugar. Mutá-lo serviria um índice velho em silêncio.
const idxPorPosto = new WeakMap<ProficiencyAssessment[], Map<string, ProficiencyAssessment[]>>();

const indicePorPosto = (lista: ProficiencyAssessment[]): Map<string, ProficiencyAssessment[]> => {
    const cache = idxPorPosto.get(lista);
    if (cache) return cache;
    const mapa = new Map<string, ProficiencyAssessment[]>();
    for (const a of lista) {
        const atual = mapa.get(a.stationName);
        if (atual) atual.push(a); else mapa.set(a.stationName, [a]);
    }
    // Mais recente primeiro: data de vigência, depois ordem de gravação, e —
    // no empate exato, que uma gravação em lote na mesma transação produz —
    // o nível mais alto, para o resultado não depender da ordem de leitura.
    for (const itens of mapa.values()) {
        itens.sort((x, y) =>
            y.effectiveDate.localeCompare(x.effectiveDate) ||
            (y.createdAt || '').localeCompare(x.createdAt || '') ||
            rank(y.level) - rank(x.level));
    }
    idxPorPosto.set(lista, mapa);
    return mapa;
};

/** Avaliações de um posto, da mais recente para a mais antiga. */
export const getStationAssessments = (emp: Employee, stationName: string): readonly ProficiencyAssessment[] =>
    emp.proficiency ? (indicePorPosto(emp.proficiency).get(stationName) || []) : [];

/** A avaliação vigente numa data (a mais recente com vigência <= data). */
export const getCurrentAssessment = (emp: Employee, stationName: string, dateStr: string): ProficiencyAssessment | undefined =>
    getStationAssessments(emp, stationName).find(a => a.effectiveDate <= dateStr);

/** Registro CONHECIMENTO ativo no posto na data (pelo nome — como o app grava). */
export const getActiveKnowledgeRecord = (emp: Employee, stationName: string, dateStr: string): EmployeeRecord | undefined =>
    (emp.history?.records || []).find(r =>
        r.type === 'CONHECIMENTO' &&
        r.value === stationName &&
        r.startDate <= dateStr &&
        (!r.endDate || r.endDate >= dateStr));

/**
 * Nível do empregado no posto na data, ou `null` se não tem nenhum.
 *
 * - Avaliação VB/VE vale como está (em formação; não opera).
 * - Nível operacional (VO+) só vale com CONHECIMENTO ativo — o CONHECIMENTO
 *   encerrado é quem diz "não opera mais este posto".
 * - CONHECIMENTO sem avaliação operacional vigente é VO.
 */
export const getProficiencyLevel = (emp: Employee, stationName: string, dateStr: string): ProficiencyLevel | null => {
    const avaliacao = getCurrentAssessment(emp, stationName, dateStr);
    const conhecimento = getActiveKnowledgeRecord(emp, stationName, dateStr);
    if (avaliacao && !atLeast(avaliacao.level, NIVEL_OPERACIONAL)) return avaliacao.level;
    if (!conhecimento) return null;
    return avaliacao ? avaliacao.level : NIVEL_OPERACIONAL;
};

/** `YYYY-MM-DD` + anos (fração vira meses). Fim de mês estoura para o mês seguinte, como `Date`. */
const somarAnos = (data: string, anos: number): string => {
    const [y, m, d] = data.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1 + Math.round(anos * 12), d));
    return dt.toISOString().slice(0, 10);
};

/**
 * Passagem automática VO → VS pelo prazo do posto ("VS automático (anos)").
 *
 * Quem está em VO há `anos` no posto passa a VS na data em que completa o
 * prazo. "Em VO desde" é a data de uma avaliação VO — ou, antes da primeira
 * avaliação do posto, o início do CONHECIMENTO (que já vale VO pela regra 2
 * do topo). Prazo 0 ou ausente = sem passagem automática.
 *
 * A passagem é CALCULADA, não gravada: entra como uma avaliação sintética
 * (`automatica: true`) na lista do empregado, e daí para a frente o resto do
 * módulo a enxerga como qualquer outra. Por isso a avaliação manual continua
 * mandando — a mais recente vence —, e é assim que a gerência segura alguém
 * em VO: gravar VO hoje reinicia a contagem a partir de hoje. Avaliação mais
 * recente em qualquer outro nível (VB/VE/VS/VP) desliga a passagem.
 *
 * O nível operacional continua exigindo CONHECIMENTO ativo
 * (`getProficiencyLevel`), então a sintética nunca habilita ninguém a operar.
 */
export const comPromocaoAutomatica = (
    emp: Employee,
    avaliacoes: ProficiencyAssessment[],
    anosPorPosto: ReadonlyMap<string, number>,
): ProficiencyAssessment[] => {
    // Um passe só pelo empregado, agrupando por posto — e daí só os postos em
    // que ele tem algo. Roda para o setor inteiro a cada anexo (98 pessoas ×
    // dezenas de postos), então nada de varrer o histórico por posto.
    const porPosto = new Map<string, { avaliacoes: ProficiencyAssessment[]; inicios: string[] }>();
    const doPostoDe = (posto: string) => {
        let g = porPosto.get(posto);
        if (!g) { g = { avaliacoes: [], inicios: [] }; porPosto.set(posto, g); }
        return g;
    };
    for (const a of avaliacoes) if ((anosPorPosto.get(a.stationName) ?? 0) > 0) doPostoDe(a.stationName).avaliacoes.push(a);
    for (const r of emp.history?.records || []) {
        if (r.type === 'CONHECIMENTO' && r.startDate && (anosPorPosto.get(r.value) ?? 0) > 0) doPostoDe(r.value).inicios.push(r.startDate);
    }
    if (porPosto.size === 0) return avaliacoes;

    let extras: ProficiencyAssessment[] | null = null;
    for (const [posto, g] of porPosto) {
        const anos = anosPorPosto.get(posto)!;
        // Mais antiga primeiro — cada VO abre um trecho que vai até a próxima
        // avaliação; o trecho que durou o prazo ganha a sua passagem. Por
        // trecho, e não só pela última avaliação, para uma data do passado
        // (histórico, relatório) ver o nível que valia naquele dia.
        const doPosto = g.avaliacoes.sort((x, y) =>
            x.effectiveDate.localeCompare(y.effectiveDate) || (x.createdAt || '').localeCompare(y.createdAt || ''));
        const trechos: { desde: string; ate?: string }[] = [];
        // Antes da primeira avaliação, quem tinha CONHECIMENTO era VO (regra 2).
        let inicioConhecimento: string | undefined;
        for (const inicio of g.inicios) {
            if (doPosto.length && inicio >= doPosto[0].effectiveDate) continue;
            if (!inicioConhecimento || inicio > inicioConhecimento) inicioConhecimento = inicio;
        }
        if (inicioConhecimento) trechos.push({ desde: inicioConhecimento, ate: doPosto[0]?.effectiveDate });
        doPosto.forEach((a, i) => {
            if (a.level === NIVEL_OPERACIONAL) trechos.push({ desde: a.effectiveDate, ate: doPosto[i + 1]?.effectiveDate });
        });
        for (const { desde, ate } of trechos) {
            const data = somarAnos(desde, anos);
            if (ate && data >= ate) continue;
            (extras ??= []).push({
                id: `auto:${emp.id}:${posto}:${data}`,
                employeeId: emp.id,
                sectorId: doPosto[0]?.sectorId ?? '',
                stationName: posto,
                level: NIVEL_REFERENCIA,
                effectiveDate: data,
                comment: `${anos} ano(s) em VO`,
                assessedByName: AVALIADOR_AUTOMATICO,
                createdAt: `${data}T00:00:00`,
                automatica: true,
            });
        }
    }
    return extras ? [...avaliacoes, ...extras] : avaliacoes;
};

/** Anos entre duas datas YYYY-MM-DD (mesmo cálculo de `getExperienceYears`). */
const anosEntre = (inicio: string, fim: string): number => {
    const a = new Date(inicio + 'T00:00:00').getTime();
    const b = new Date(fim + 'T00:00:00').getTime();
    if (isNaN(a) || isNaN(b)) return 0;
    return (b - a) / (1000 * 60 * 60 * 24 * 365.25);
};

/**
 * Regra ANTIGA de experiência, por anos de CONHECIMENTO. Só vale enquanto as
 * avaliações não estão carregadas (ver regra 3 no topo).
 */
const isExperiencedLegacy = (emp: Employee, stationName: string, requiredYears: number, dateStr: string): boolean => {
    const k = getActiveKnowledgeRecord(emp, stationName, dateStr);
    if (!k) return false;
    if (k.details) {
        try {
            const d = typeof k.details === 'string' ? JSON.parse(k.details) : k.details;
            if (d?.effectuated === true) return true;
        } catch { /* ignore */ }
    }
    return anosEntre(k.startDate, dateStr) >= (requiredYears || 3);
};

/** "Experiente" no posto = nível >= VS (ou a regra antiga, se não carregado). */
export const isExperienced = (emp: Employee, stationName: string, requiredYears: number, dateStr: string): boolean => {
    if (emp.proficiency === undefined) return isExperiencedLegacy(emp, stationName, requiredYears, dateStr);
    return atLeast(getProficiencyLevel(emp, stationName, dateStr), NIVEL_REFERENCIA);
};

/**
 * Sugestão de subir para VS: em VO há pelo menos os anos configurados no
 * posto (0/ausente = 3, como a regra antiga). Só SUGERE — quem grava é a
 * avaliação da gerência.
 */
export const suggestLevelUpgrade = (
    emp: Employee, stationName: string, requiredYears: number | undefined, dateStr: string,
): ProficiencyLevel | null => {
    if (getProficiencyLevel(emp, stationName, dateStr) !== NIVEL_OPERACIONAL) return null;
    const avaliacao = getCurrentAssessment(emp, stationName, dateStr);
    const desde = avaliacao?.effectiveDate ?? getActiveKnowledgeRecord(emp, stationName, dateStr)?.startDate;
    if (!desde) return null;
    const anos = requiredYears && requiredYears > 0 ? requiredYears : 3;
    return anosEntre(desde, dateStr) >= anos ? NIVEL_REFERENCIA : null;
};

/** Instrui no posto: habilitado como Instrutor E VS/VP naquele posto. */
export const canInstructAt = (emp: Employee, stationName: string, dateStr: string): boolean =>
    !!emp.instructor && atLeast(getProficiencyLevel(emp, stationName, dateStr), NIVEL_REFERENCIA);

// ─────────────────────────────────────────────────────────────
// Revisão do mapa
// ─────────────────────────────────────────────────────────────

export type ReviewStatus = 'em_dia' | 'vencida' | 'nunca';

export interface ReviewInfo {
    status: ReviewStatus;
    /** YYYY-MM-DD da última revisão humana (não conta a conversão automática). */
    ultima?: string;
}

/**
 * Situação da revisão do mapa do empregado. "Revisar" é gravar qualquer
 * avaliação — inclusive reconfirmar o mesmo nível. A conversão automática não
 * conta: ela converteu o que existia, ninguém avaliou.
 */
export const getReviewInfo = (emp: Employee, todayStr: string): ReviewInfo => {
    let ultima: string | undefined;
    for (const a of emp.proficiency || []) {
        if (a.assessedByName === AVALIADOR_MIGRACAO || a.automatica) continue;
        const dia = (a.createdAt || '').slice(0, 10);
        if (dia && (!ultima || dia > ultima)) ultima = dia;
    }
    if (!ultima) return { status: 'nunca' };
    return { status: anosEntre(ultima, todayStr) * 365.25 > DIAS_REVISAO_MAPA ? 'vencida' : 'em_dia', ultima };
};

// ─────────────────────────────────────────────────────────────
// Escrita — a única que pode mexer no CONHECIMENTO por causa do nível
// ─────────────────────────────────────────────────────────────

export interface PlanoAvaliacao {
    /** Criar um CONHECIMENTO a partir de `effectiveDate` (subiu para VO+). */
    criarConhecimento: boolean;
    /** Encerrar este CONHECIMENTO no dia anterior a `effectiveDate` (caiu para VB/VE). */
    encerrarConhecimento?: { record: EmployeeRecord; endDate: string };
    /** Excluir este CONHECIMENTO: ele só começa na própria data (ou depois), então não sobra dia para encerrar. */
    excluirConhecimento?: EmployeeRecord;
}

const diaAnterior = (dateStr: string): string => {
    const d = new Date(dateStr + 'T00:00:00');
    d.setDate(d.getDate() - 1);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/**
 * O que precisa acontecer com o CONHECIMENTO para a nova avaliação manter a
 * invariante `nível >= VO <=> CONHECIMENTO ativo`. Puro: quem chama grava.
 */
export const planejarAvaliacao = (
    emp: Employee, stationName: string, level: ProficiencyLevel, effectiveDate: string,
): PlanoAvaliacao => {
    const conhecimento = getActiveKnowledgeRecord(emp, stationName, effectiveDate);
    if (atLeast(level, NIVEL_OPERACIONAL)) {
        return { criarConhecimento: !conhecimento };
    }
    if (!conhecimento) return { criarConhecimento: false };
    if (conhecimento.startDate >= effectiveDate) {
        return { criarConhecimento: false, excluirConhecimento: conhecimento };
    }
    return { criarConhecimento: false, encerrarConhecimento: { record: conhecimento, endDate: diaAnterior(effectiveDate) } };
};

// ─────────────────────────────────────────────────────────────
// Edição e exclusão de avaliações
// ─────────────────────────────────────────────────────────────

export interface PlanoReconciliacao {
    /** Reabrir este CONHECIMENTO (end_date = null): a avaliação que o encerrou deixou de valer. */
    reabrirConhecimento?: EmployeeRecord;
    /** Criar um CONHECIMENTO a partir desta data. */
    criarConhecimentoDesde?: string;
    encerrarConhecimento?: { record: EmployeeRecord; endDate: string };
    excluirConhecimento?: EmployeeRecord;
}

const operacional = (a: ProficiencyAssessment | undefined) => !a || atLeast(a.level, NIVEL_OPERACIONAL);

/**
 * O que fazer com o CONHECIMENTO depois de editar ou excluir avaliações do
 * posto, para manter `nível >= VO <=> CONHECIMENTO ativo`.
 *
 * Só age quando a mudança TROCA o lado da linha VO na avaliação vigente hoje:
 * - saiu de VB/VE para VO+ (ou para nenhuma avaliação): o CONHECIMENTO que a
 *   avaliação VB/VE tinha encerrado na véspera é reaberto; sem ele, e havendo
 *   avaliação VO+ vigente, cria-se um a partir dela;
 * - entrou em VB/VE: encerra (ou exclui) como `planejarAvaliacao`.
 *
 * Sem troca, não mexe: um CONHECIMENTO encerrado à mão ("não opera mais o
 * posto") não pode ressuscitar porque alguém corrigiu a data de um VS antigo.
 */
export const reconciliarConhecimento = (
    emp: Employee,
    stationName: string,
    avaliacoesDepois: ProficiencyAssessment[],
    hoje: string,
): PlanoReconciliacao => {
    // Só o que está gravado: a passagem automática VO → VS é derivada de um VO
    // e some com ele. Deixada aqui, uma VS calculada do VO que acabou de ser
    // corrigido para VB mascararia o rebaixamento e o CONHECIMENTO ficaria aberto.
    const soGravadas = (lista: ProficiencyAssessment[]) => lista.filter(a => !a.automatica);
    emp = emp.proficiency ? { ...emp, proficiency: soGravadas(emp.proficiency) } : emp;
    const antes = getCurrentAssessment(emp, stationName, hoje);
    const empDepois: Employee = { ...emp, proficiency: soGravadas(avaliacoesDepois) };
    const depois = getCurrentAssessment(empDepois, stationName, hoje);
    const eraOperacional = operacional(antes);
    const ficouOperacional = operacional(depois);
    if (eraOperacional === ficouOperacional) return {};

    if (!ficouOperacional) {
        const plano = planejarAvaliacao(emp, stationName, depois!.level, depois!.effectiveDate);
        return { encerrarConhecimento: plano.encerrarConhecimento, excluirConhecimento: plano.excluirConhecimento };
    }

    // Voltou a operar. Se já há CONHECIMENTO ativo, nada a fazer.
    if (getActiveKnowledgeRecord(emp, stationName, hoje)) return {};
    const encerradoPelaAvaliacao = (emp.history?.records || []).find(r =>
        r.type === 'CONHECIMENTO' &&
        r.value === stationName &&
        r.endDate === diaAnterior(antes!.effectiveDate));
    if (encerradoPelaAvaliacao) return { reabrirConhecimento: encerradoPelaAvaliacao };
    return depois ? { criarConhecimentoDesde: depois.effectiveDate } : {};
};

/** Meses corridos desde `inicio` até `hoje` (mesma conta do perfil do empregado). */
export const mesesDesde = (inicio: string, hoje: string): number => {
    const a = new Date(inicio + 'T00:00:00');
    const b = new Date(hoje + 'T00:00:00');
    if (isNaN(a.getTime()) || isNaN(b.getTime())) return 0;
    let meses = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
    if (b.getDate() < a.getDate()) meses--;
    return Math.max(0, meses);
};

/** Horas no posto: alocações × duração média dos turnos (padrão 8h), como no perfil. */
export const horasNoPosto = (alocacoes: number, turnos: { duration?: number }[]): number => {
    const media = turnos.length > 0 ? turnos.reduce((s, t) => s + (t.duration || 8), 0) / turnos.length : 8;
    return Math.round(alocacoes * media);
};

// ─────────────────────────────────────────────────────────────
// Quem pode ser avaliado no posto
// ─────────────────────────────────────────────────────────────

/**
 * TREINAMENTO ativo no posto na data. O posto do treinamento mora em
 * `details.station_id` (ou `stationId`, legado) e pode ser o id ou o nome —
 * a mesma resolução de `calculateTrainingProgress` (trainingUtils.ts).
 * Registro antigo sem `details` cai no `value` com o nome do posto.
 */
export const getActiveTrainingRecord = (
    emp: Employee, station: { id?: string; name: string }, dateStr: string,
): EmployeeRecord | undefined =>
    (emp.history?.records || []).find(r => {
        if (r.type !== 'TREINAMENTO' || r.startDate > dateStr || (r.endDate && r.endDate < dateStr)) return false;
        const d = parseRecordDetails(r.details);
        const alvo = d?.station_id || d?.stationId;
        if (alvo) return alvo === station.id || alvo === station.name;
        return r.value === station.name;
    });

/**
 * Sem treinamento em curso, o TREINAMENTO do posto que já terminou mais
 * recentemente — o que ainda pode ser efetivado no perfil. Serve para o Mapa
 * dizer o caminho do VO em vez de só "sem conhecimento".
 */
export const getEndedTrainingRecord = (
    emp: Employee, station: { id?: string; name: string }, dateStr: string,
): EmployeeRecord | undefined => {
    if (getActiveTrainingRecord(emp, station, dateStr)) return undefined;
    let ultimo: EmployeeRecord | undefined;
    for (const r of emp.history?.records || []) {
        if (r.type !== 'TREINAMENTO' || !r.endDate || r.endDate >= dateStr) continue;
        const d = parseRecordDetails(r.details);
        const alvo = d?.station_id || d?.stationId;
        const doPosto = alvo ? (alvo === station.id || alvo === station.name) : r.value === station.name;
        if (doPosto && (!ultimo || r.endDate > (ultimo.endDate || ''))) ultimo = r;
    }
    return ultimo;
};

const NIVEIS_EM_FORMACAO: readonly ProficiencyLevel[] = ['VB', 'VE'];

/**
 * Níveis que se pode gravar no posto hoje:
 * - CONHECIMENTO ativo → qualquer um;
 * - sem CONHECIMENTO ativo (em treinamento ou sem vínculo nenhum) → VB ou VE.
 *   VB/VE descrevem formação (curso teórico, formação específica) e podem
 *   existir antes de qualquer treinamento no posto. VO+ não: gravá-lo criaria
 *   um CONHECIMENTO — e, em treinamento, VO é a conclusão do TLT de Formação,
 *   que o "Efetivar" faz encerrando o treinamento.
 */
export const niveisPermitidos = (
    emp: Employee, station: { id?: string; name: string }, dateStr: string,
): readonly ProficiencyLevel[] => {
    return getActiveKnowledgeRecord(emp, station.name, dateStr) ? PROFICIENCY_ORDER : NIVEIS_EM_FORMACAO;
};

/** Sem CONHECIMENTO ativo, o mais recente do posto que já terminou. */
export const getEndedKnowledgeRecord = (emp: Employee, stationName: string, dateStr: string): EmployeeRecord | undefined => {
    if (getActiveKnowledgeRecord(emp, stationName, dateStr)) return undefined;
    let ultimo: EmployeeRecord | undefined;
    for (const r of emp.history?.records || []) {
        if (r.type !== 'CONHECIMENTO' || r.value !== stationName || !r.endDate || r.endDate >= dateStr) continue;
        if (!ultimo || r.endDate > (ultimo.endDate || '')) ultimo = r;
    }
    return ultimo;
};

/** O que a célula mostra, para o filtro por coluna: o nível, ou por que não há. */
export type CategoriaDaCelula = ProficiencyLevel | 'SEM_NIVEL' | 'ENCERRADO';

export const categoriaDaCelula = (emp: Employee, stationName: string, dateStr: string): CategoriaDaCelula =>
    getProficiencyLevel(emp, stationName, dateStr)
    ?? (getEndedKnowledgeRecord(emp, stationName, dateStr) ? 'ENCERRADO' : 'SEM_NIVEL');
