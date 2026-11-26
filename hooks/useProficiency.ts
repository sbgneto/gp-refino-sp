import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { DailyAllocation, Employee, EmployeeInstructor, ProficiencyAssessment, ProficiencyLevel } from '../types';
import { EMPLOYEES_QUERY_KEY } from './useEmployees';
import { comPromocaoAutomatica, getProficiencyLevel, isProficiencyLevel, planejarAvaliacao, niveisPermitidos, reconciliarConhecimento, PlanoReconciliacao } from '../utils/proficiency';
import { auditService } from '../services/AuditService';
import { toLocalISOString } from '../utils/dateUtils';
import { logger } from '../utils/logger';

export const PROFICIENCY_QUERY_KEY = ['employee_proficiency'];

/** Teto de linhas por resposta do PostgREST: a leitura pagina em lotes deste tamanho. */
const LOTE = 1000;

export interface ProficiencyData {
    porEmpregado: Map<string, ProficiencyAssessment[]>;
    instrutores: Map<string, EmployeeInstructor>;
}

const mapAssessmentRow = (r: any): ProficiencyAssessment => ({
    id: r.id,
    employeeId: r.employee_id,
    sectorId: r.sector_id,
    stationName: r.station_name,
    level: r.level,
    effectiveDate: r.effective_date,
    comment: r.comment ?? undefined,
    assessedByName: r.assessed_by_name ?? undefined,
    createdAt: r.created_at,
});

/**
 * Avaliações e instrutores do setor, numa query PRÓPRIA — e não dentro de
 * `useEmployees` — por dois motivos medidos na revisão: a carga de empregados
 * é o caminho da Escala Diária e não pode esperar este histórico, e gravar
 * uma avaliação não pode obrigar a re-baixar todos os empregados com o
 * histórico inteiro de registros.
 *
 * `null` = ilegível (migração não aplicada, RLS): aí `emp.proficiency` fica
 * `undefined` e a experiência cai na regra antiga. Setor grande passa de 1000
 * linhas e o PostgREST corta SEM erro: por isso pagina.
 */
const fetchProficiency = async (sectorId: string): Promise<ProficiencyData | null> => {
    const porEmpregado = new Map<string, ProficiencyAssessment[]>();
    for (let de = 0; ; de += LOTE) {
        const { data, error } = await supabase
            .from('employee_proficiency_assessments')
            .select('id, employee_id, sector_id, station_name, level, effective_date, comment, assessed_by_name, created_at')
            .eq('sector_id', sectorId)
            .order('id')
            .range(de, de + LOTE - 1);
        if (error) {
            logger.warn('useProficiencyData: avaliações ilegíveis; experiência pela regra antiga', {
                operation: 'employee_proficiency_assessments', sectorId, code: (error as { code?: string }).code,
            });
            return null;
        }
        for (const r of data || []) {
            if (!isProficiencyLevel(r.level)) continue;
            const a = mapAssessmentRow(r);
            const lista = porEmpregado.get(a.employeeId);
            if (lista) lista.push(a); else porEmpregado.set(a.employeeId, [a]);
        }
        if (!data || data.length < LOTE) break;
    }

    const instrutores = new Map<string, EmployeeInstructor>();
    const { data: instr, error: instrError } = await supabase
        .from('employee_instructors')
        .select('employee_id, since, comment')
        .eq('sector_id', sectorId);
    if (instrError) {
        // Sem este aviso, todo instrutor sumiria da tela sem rastro.
        logger.warn('useProficiencyData: instrutores ilegíveis; ninguém aparece como Instrutor', {
            operation: 'employee_instructors', sectorId, code: (instrError as { code?: string }).code,
        });
    }
    for (const r of instr || []) {
        instrutores.set(r.employee_id, { since: r.since ?? undefined, comment: r.comment ?? undefined });
    }
    return { porEmpregado, instrutores };
};

/**
 * Alocações por (empregado, posto) até hoje — a mesma RPC que o perfil usa
 * para "Horas no posto". Só é pedida quando o modal de avaliação abre.
 */
export function useResumoAlocacoes(sectorId: string | undefined, enabled: boolean) {
    return useQuery({
        queryKey: ['knowledge_allocation_summary', sectorId],
        queryFn: async (): Promise<Map<string, number>> => {
            const { data, error } = await supabase.rpc('get_knowledge_allocation_summary', { p_sector_id: sectorId });
            if (error) throw error;
            const mapa = new Map<string, number>();
            for (const r of (data || []) as { employee_id: string; station_id: string; alloc_count: number }[]) {
                const chave = `${r.employee_id}|${r.station_id}`;
                mapa.set(chave, (mapa.get(chave) || 0) + (Number(r.alloc_count) || 0));
            }
            return mapa;
        },
        enabled: !!sectorId && enabled,
        staleTime: 1000 * 60 * 10,
    });
}

/**
 * Alocações operadas (NORMAL/EXTRA/PERMUTA) do setor nos últimos 365 dias —
 * base das bolinhas de reciclagem do Mapa. Paginada: um setor grande passa
 * das 1000 linhas e o PostgREST corta sem erro. Veio do antigo monitoramento
 * de conhecimentos de Estatísticas, com o mesmo recorte.
 */
export function useAlocacoesUltimoAno(sectorId: string | undefined) {
    return useQuery({
        queryKey: ['proficiency_allocations_365', sectorId],
        queryFn: async (): Promise<DailyAllocation[]> => {
            const hoje = new Date();
            const inicio = new Date(hoje);
            inicio.setDate(hoje.getDate() - 364);
            const de = toLocalISOString(inicio);
            const ate = toLocalISOString(hoje);
            const linhas: DailyAllocation[] = [];
            for (let pagina = 0; ; pagina += LOTE) {
                const { data, error } = await supabase
                    .from('daily_allocations')
                    .select('id, sector_id, date, shift_name, station_id, employee_id, status, position')
                    .eq('sector_id', sectorId!)
                    .gte('date', de)
                    .lte('date', ate)
                    .in('status', ['NORMAL', 'EXTRA', 'PERMUTA'])
                    .order('id')
                    .range(pagina, pagina + LOTE - 1);
                if (error) throw error;
                for (const a of data || []) {
                    linhas.push({
                        id: a.id, sectorId: a.sector_id, date: String(a.date).slice(0, 10),
                        shiftId: a.shift_name || '', stationId: a.station_id, employeeId: a.employee_id,
                        status: a.status, position: a.position,
                    } as DailyAllocation);
                }
                if (!data || data.length < LOTE) break;
            }
            return linhas;
        },
        enabled: !!sectorId,
        staleTime: 1000 * 60 * 10,
    });
}

export function useProficiencyData(sectorId: string | undefined) {
    return useQuery({
        queryKey: [...PROFICIENCY_QUERY_KEY, sectorId],
        queryFn: () => fetchProficiency(sectorId!),
        enabled: !!sectorId,
        // Sem Realtime nestas tabelas: outro cliente vê a avaliação nova no
        // próximo refetch (foco da janela ou 5 minutos).
        staleTime: 1000 * 60 * 5,
    });
}

const SEM_AVALIACAO: ProficiencyAssessment[] = [];
const cacheAnexo = new WeakMap<Employee, { dados: ProficiencyData; anos?: ReadonlyMap<string, number>; resultado: Employee }>();

/**
 * Anexa avaliações e instrutor a cada Employee, PRESERVANDO a identidade do
 * objeto quando nem o empregado nem os dados mudaram. O Realtime troca só o
 * empregado afetado no cache; recriar todos a cada registro derrubaria o
 * `React.memo` do `EmployeeTooltip` na grade inteira da Escala Diária.
 */
export const attachProficiency = (
    employees: Employee[],
    dados: ProficiencyData | null | undefined,
    /** Prazo "VS automático (anos)" por nome de posto — ver `comPromocaoAutomatica`. */
    anosVsPorPosto?: ReadonlyMap<string, number>,
): Employee[] => {
    if (!dados) return employees;
    return employees.map(e => {
        const cache = cacheAnexo.get(e);
        if (cache && cache.dados === dados && cache.anos === anosVsPorPosto) return cache.resultado;
        const gravadas = dados.porEmpregado.get(e.id) || SEM_AVALIACAO;
        const resultado: Employee = {
            ...e,
            proficiency: anosVsPorPosto ? comPromocaoAutomatica(e, gravadas, anosVsPorPosto) : gravadas,
            instructor: dados.instrutores.get(e.id) ?? null,
        };
        cacheAnexo.set(e, { dados, anos: anosVsPorPosto, resultado });
        return resultado;
    });
};

export interface AvaliacaoInput {
    employee: Employee;
    stationName: string;
    /** Id do posto — resolve o TREINAMENTO, que guarda o posto pelo id. */
    stationId?: string;
    level: ProficiencyLevel;
    effectiveDate: string;
    comment?: string;
}

/** A avaliação gravou, mas o CONHECIMENTO não acompanhou. */
export class ConhecimentoPendenteError extends Error {
    constructor(public readonly causa: unknown) {
        super('Avaliação gravada, mas o conhecimento no posto não foi atualizado.');
        this.name = 'ConhecimentoPendenteError';
    }
}

const usuarioAtual = async () => {
    const { data } = await supabase.auth.getUser();
    return data.user?.id ?? null;
};

/**
 * Grava UMA avaliação e ajusta o CONHECIMENTO para manter a invariante
 * `nível >= VO <=> CONHECIMENTO ativo` (`planejarAvaliacao`).
 *
 * A avaliação vai primeiro: se a RLS recusar (sem EDIT_PROFICIENCY), nada no
 * CONHECIMENTO muda. O inverso deixaria alguém habilitado a operar sem nível.
 */
/** Sem CONHECIMENTO ativo no posto só se grava VB ou VE. */
export class NivelNaoPermitidoError extends Error {
    constructor() {
        super('Sem conhecimento ativo no posto, só VB ou VE.');
        this.name = 'NivelNaoPermitidoError';
    }
}

const gravarAvaliacao = async (sectorId: string, assessorName: string, userId: string | null, a: AvaliacaoInput) => {
    // Defesa para qualquer caminho além do modal (que já só oferece os permitidos).
    // Vale o CONHECIMENTO de hoje OU o da data da avaliação: a efetivação de um
    // treinamento grava VO a partir de amanhã, junto com o CONHECIMENTO que
    // começa amanhã (`useEfetivarTreinamento`).
    const posto = { id: a.stationId, name: a.stationName };
    const permitido = niveisPermitidos(a.employee, posto, toLocalISOString(new Date())).includes(a.level)
        || niveisPermitidos(a.employee, posto, a.effectiveDate).includes(a.level);
    if (!permitido) throw new NivelNaoPermitidoError();
    const { error } = await supabase.from('employee_proficiency_assessments').insert({
        sector_id: sectorId,
        employee_id: a.employee.id,
        station_name: a.stationName,
        level: a.level,
        effective_date: a.effectiveDate,
        comment: a.comment?.trim() || null,
        assessed_by: userId,
        assessed_by_name: assessorName,
    });
    if (error) throw error;

    // Duas escritas sem transação: se a segunda falhar, a avaliação já ficou
    // (append-only) e a invariante fica quebrada até alguém gravar de novo —
    // `planejarAvaliacao` recalcula e completa. Por isso o erro é específico.
    const plano = planejarAvaliacao(a.employee, a.stationName, a.level, a.effectiveDate);
    const mexeuNoConhecimento = plano.criarConhecimento || !!plano.encerrarConhecimento || !!plano.excluirConhecimento;
    if (plano.criarConhecimento) {
        const { error: e } = await supabase.from('employee_records').insert({
            employee_id: a.employee.id,
            sector_id: sectorId,
            type: 'CONHECIMENTO',
            value: a.stationName,
            start_date: a.effectiveDate,
            comment: `Avaliado ${a.level} (Mapa de Proficiência)`,
        });
        if (e) throw new ConhecimentoPendenteError(e);
    }
    if (plano.encerrarConhecimento) {
        const { error: e } = await supabase.from('employee_records')
            .update({ end_date: plano.encerrarConhecimento.endDate })
            .eq('id', plano.encerrarConhecimento.record.id);
        if (e) throw new ConhecimentoPendenteError(e);
    }
    if (plano.excluirConhecimento) {
        const { error: e } = await supabase.from('employee_records')
            .delete()
            .eq('id', plano.excluirConhecimento.id);
        if (e) throw new ConhecimentoPendenteError(e);
    }
    return mexeuNoConhecimento;
};

/** Executa o plano de `reconciliarConhecimento`. Devolve se mexeu em algo. */
const aplicarReconciliacao = async (sectorId: string, employeeId: string, stationName: string, plano: PlanoReconciliacao): Promise<boolean> => {
    if (plano.reabrirConhecimento) {
        const { error } = await supabase.from('employee_records')
            .update({ end_date: null }).eq('id', plano.reabrirConhecimento.id);
        if (error) throw new ConhecimentoPendenteError(error);
    }
    if (plano.criarConhecimentoDesde) {
        const { error } = await supabase.from('employee_records').insert({
            employee_id: employeeId,
            sector_id: sectorId,
            type: 'CONHECIMENTO',
            value: stationName,
            start_date: plano.criarConhecimentoDesde,
            comment: 'Ajuste do histórico de proficiência',
        });
        if (error) throw new ConhecimentoPendenteError(error);
    }
    if (plano.encerrarConhecimento) {
        const { error } = await supabase.from('employee_records')
            .update({ end_date: plano.encerrarConhecimento.endDate }).eq('id', plano.encerrarConhecimento.record.id);
        if (error) throw new ConhecimentoPendenteError(error);
    }
    if (plano.excluirConhecimento) {
        const { error } = await supabase.from('employee_records').delete().eq('id', plano.excluirConhecimento.id);
        if (error) throw new ConhecimentoPendenteError(error);
    }
    return !!(plano.reabrirConhecimento || plano.criarConhecimentoDesde || plano.encerrarConhecimento || plano.excluirConhecimento);
};

const resumoDaAvaliacao = (a: ProficiencyAssessment) => ({
    level: a.level, effectiveDate: a.effectiveDate, comment: a.comment ?? null, assessedByName: a.assessedByName ?? null,
});

export interface EdicaoAvaliacaoInput {
    employee: Employee;
    avaliacao: ProficiencyAssessment;
    level: ProficiencyLevel;
    effectiveDate: string;
    comment?: string;
}

export function useProficiencyMutations(sectorId: string, assessorName: string) {
    const queryClient = useQueryClient();
    const invalidar = () => queryClient.invalidateQueries({ queryKey: [...PROFICIENCY_QUERY_KEY, sectorId] });

    const avaliar = useMutation({
        mutationFn: async (a: AvaliacaoInput) =>
            gravarAvaliacao(sectorId, assessorName, await usuarioAtual(), a),
        onSettled: (mexeuNoConhecimento) => {
            invalidar();
            // O Realtime de employee_records já corrige o cache sem re-baixar
            // tudo; a invalidação cobre o cliente com o canal caído.
            if (mexeuNoConhecimento) queryClient.invalidateQueries({ queryKey: [...EMPLOYEES_QUERY_KEY, sectorId] });
        },
    });

    /**
     * "Revisar o mapa" do empregado: reconfirma, com a data de hoje, o nível
     * vigente em cada posto. É o registro de que alguém olhou — o padrão pede
     * a atualização no mínimo anual, e a conversão automática não conta.
     */
    const confirmarMapa = useMutation({
        mutationFn: async ({ employee, stationNames, date }: { employee: Employee; stationNames: string[]; date: string }) => {
            const linhas = stationNames
                .map(stationName => ({ stationName, level: getProficiencyLevel(employee, stationName, date) }))
                .filter((x): x is { stationName: string; level: ProficiencyLevel } => !!x.level)
                .map(x => ({
                    sector_id: sectorId,
                    employee_id: employee.id,
                    station_name: x.stationName,
                    level: x.level,
                    effective_date: date,
                    comment: 'Revisão do mapa (nível mantido)',
                    assessed_by_name: assessorName,
                }));
            if (linhas.length === 0) return 0;
            const userId = await usuarioAtual();
            const { error } = await supabase.from('employee_proficiency_assessments')
                .insert(linhas.map(l => ({ ...l, assessed_by: userId })));
            if (error) throw error;
            return linhas.length;
        },
        onSettled: invalidar,
    });

    const definirInstrutor = useMutation({
        mutationFn: async ({ employeeId, instrutor, since }: { employeeId: string; instrutor: boolean; since?: string }) => {
            if (!instrutor) {
                const { error } = await supabase.from('employee_instructors').delete().eq('employee_id', employeeId);
                if (error) throw error;
                return;
            }
            const { error } = await supabase.from('employee_instructors').upsert({
                employee_id: employeeId,
                sector_id: sectorId,
                since: since || null,
                created_by: await usuarioAtual(),
                created_by_name: assessorName,
            });
            if (error) throw error;
        },
        onSettled: invalidar,
    });

    const depoisDeMexerNoHistorico = (mexeuNoConhecimento: boolean | undefined) => {
        invalidar();
        if (mexeuNoConhecimento) queryClient.invalidateQueries({ queryKey: [...EMPLOYEES_QUERY_KEY, sectorId] });
    };

    /**
     * Editar uma linha do histórico (MANAGE_PROFICIENCY_HISTORY). A tabela
     * deixou de ser só-inclusão: o rastro do valor anterior vai para o
     * audit_logs, e o CONHECIMENTO é reconciliado se o nível vigente hoje
     * atravessou a linha VO.
     */
    const editarAvaliacao = useMutation({
        mutationFn: async ({ employee, avaliacao, level, effectiveDate, comment }: EdicaoAvaliacaoInput) => {
            const comentario = comment?.trim() || null;
            const { error } = await supabase.from('employee_proficiency_assessments')
                .update({ level, effective_date: effectiveDate, comment: comentario })
                .eq('id', avaliacao.id);
            if (error) throw error;

            const nova: ProficiencyAssessment = { ...avaliacao, level, effectiveDate, comment: comentario ?? undefined };
            const depois = (employee.proficiency || []).map(a => (a.id === avaliacao.id ? nova : a));
            const userId = await usuarioAtual();
            await auditService.logDataAction('RECORD_UPDATE', { id: userId || '', name: assessorName, sectorId },
                'employee_proficiency_assessments', avaliacao.id, {
                    feature: 'proficiency_history_edit',
                    employeeId: employee.id, employeeName: employee.shortName, station: avaliacao.stationName,
                    antes: resumoDaAvaliacao(avaliacao), depois: resumoDaAvaliacao(nova),
                });
            const plano = reconciliarConhecimento(employee, avaliacao.stationName, depois, toLocalISOString(new Date()));
            return aplicarReconciliacao(sectorId, employee.id, avaliacao.stationName, plano);
        },
        onSettled: depoisDeMexerNoHistorico,
    });

    const excluirAvaliacao = useMutation({
        mutationFn: async ({ employee, avaliacao }: { employee: Employee; avaliacao: ProficiencyAssessment }) => {
            const { error } = await supabase.from('employee_proficiency_assessments').delete().eq('id', avaliacao.id);
            if (error) throw error;

            const depois = (employee.proficiency || []).filter(a => a.id !== avaliacao.id);
            const userId = await usuarioAtual();
            await auditService.logDataAction('RECORD_DELETE', { id: userId || '', name: assessorName, sectorId },
                'employee_proficiency_assessments', avaliacao.id, {
                    feature: 'proficiency_history_delete',
                    employeeId: employee.id, employeeName: employee.shortName, station: avaliacao.stationName,
                    antes: resumoDaAvaliacao(avaliacao),
                });
            const plano = reconciliarConhecimento(employee, avaliacao.stationName, depois, toLocalISOString(new Date()));
            return aplicarReconciliacao(sectorId, employee.id, avaliacao.stationName, plano);
        },
        onSettled: depoisDeMexerNoHistorico,
    });

    return { avaliar, confirmarMapa, definirInstrutor, editarAvaliacao, excluirAvaliacao };
}
