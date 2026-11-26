import React, { useMemo, useState } from 'react';
import { Award, CalendarCheck, Download, GraduationCap, Info, Search, X, ArrowUpCircle, History, Clock, BarChart3, Pencil, Trash2, Check, Filter } from 'lucide-react';
import { DailyAllocation, Employee, GeneralSettings, ProficiencyAssessment, ProficiencyLevel, ShiftConfig, ShiftGroupConfig, WorkStation, WorkStationWithConfig } from '../types';
import KnowledgeRecyclingCharts from './KnowledgeRecyclingCharts';
import { getOriginalGroupOnDate } from '../utils/scheduleUtils';
import { toLocalISOString } from '../utils/dateUtils';
import {
    AVALIADOR_MIGRACAO, NIVEL_OPERACIONAL, PROFICIENCY_INFO, PROFICIENCY_ORDER, atLeast,
    getProficiencyLevel, getReviewInfo, getStationAssessments, suggestLevelUpgrade,
    getActiveKnowledgeRecord, getActiveTrainingRecord, getEndedTrainingRecord, niveisPermitidos, getEndedKnowledgeRecord, categoriaDaCelula, CategoriaDaCelula,
    mesesDesde, horasNoPosto, reconciliarConhecimento,
} from '../utils/proficiency';
import { useProficiencyMutations, useResumoAlocacoes, useAlocacoesUltimoAno, ConhecimentoPendenteError, NivelNaoPermitidoError } from '../hooks/useProficiency';
import { calculateEmployeeKnowledgeStats, KnowledgeStat } from '../utils/trainingUtils';
import { STATUS_RECICLAGEM_INFO, StatusReciclagem, descreverReciclagem, resumirReciclagem, statusReciclagem } from '../utils/knowledgeRecycling';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';
import { logger } from '../utils/logger';
import { isSystemEmployee } from '../data';

interface ProficiencyMapViewProps {
    employees: Employee[];
    workStations: WorkStationWithConfig[];
    shiftGroups: ShiftGroupConfig[];
    sectorId: string;
    sectorName: string;
    assessorName: string;
    canEdit: boolean;
    /** MANAGE_PROFICIENCY_HISTORY: editar/excluir linhas do histórico. */
    canManageHistory: boolean;
    shifts: ShiftConfig[];
    /** Horas de dia administrativo no cálculo de reciclagem. */
    generalSettings?: GeneralSettings;
    onNavigateToProfile?: (employeeId: string) => void;
}

interface FiltroColuna {
    categorias: CategoriaDaCelula[];
    status: StatusReciclagem[];
}

// Chave do popover da coluna Instrutor em `filtroAberto` (as dos postos são ids).
const FILTRO_INSTRUTOR = '__INSTRUTOR__';

const OPCOES_CATEGORIA: { valor: CategoriaDaCelula; rotulo: string }[] = [
    ...PROFICIENCY_ORDER.map(l => ({ valor: l as CategoriaDaCelula, rotulo: `${l} · ${PROFICIENCY_INFO[l].nome}` })),
    { valor: 'SEM_NIVEL', rotulo: 'Sem nível' },
    { valor: 'ENCERRADO', rotulo: 'Conhecimento encerrado' },
];

interface CelulaAberta {
    employee: Employee;
    station: WorkStationWithConfig;
}

const formatarData = (iso?: string) => (iso ? iso.split('-').reverse().join('/') : '—');

const SeloNivel: React.FC<{ level: ProficiencyLevel | null; small?: boolean }> = ({ level, small }) => {
    if (!level) return <span className="text-slate-300">—</span>;
    const info = PROFICIENCY_INFO[level];
    return (
        <span
            className={`inline-flex items-center justify-center rounded border font-bold ${info.classe} ${small ? 'px-1 text-[10px]' : 'px-1.5 py-0.5 text-xs'}`}
            title={`${info.nome} — ${info.pratica}`}
        >
            {info.sigla}
        </span>
    );
};

/**
 * Mapa de Proficiência (PE-2REF-00190): empregado × posto, com o nível VB–VP,
 * a habilitação de Instrutor e a situação da revisão anual do mapa.
 *
 * Postos: só os que exigem conhecimento (`trainingDurationHours > 0`) — posto
 * de 0h aceita qualquer um, não há o que avaliar. É o mesmo corte do seletor
 * de conhecimento no perfil.
 */
const ProficiencyMapView: React.FC<ProficiencyMapViewProps> = ({
    employees, workStations, shiftGroups, sectorId, sectorName, assessorName, canEdit, canManageHistory, shifts, generalSettings, onNavigateToProfile,
}) => {
    const toast = useToast();
    const confirm = useConfirm();
    const hoje = useMemo(() => toLocalISOString(new Date()), []);
    const { avaliar, confirmarMapa, definirInstrutor, editarAvaliacao, excluirAvaliacao } = useProficiencyMutations(sectorId, assessorName);

    const [grupo, setGrupo] = useState<string>('TODOS');
    const [busca, setBusca] = useState('');
    const [celula, setCelula] = useState<CelulaAberta | null>(null);
    const [exportando, setExportando] = useState(false);
    const { data: resumoAlocacoes, isLoading: carregandoAlocacoes } = useResumoAlocacoes(sectorId, !!celula);

    const postos = useMemo(
        () => workStations
            .filter(s => (s.trainingDurationHours ?? 0) > 0 && !s.endDate)
            .sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
        [workStations],
    );

    const grupoDe = (emp: Employee) => getOriginalGroupOnDate(emp, new Date(hoje + 'T12:00:00'), undefined, true) || 'ADM';

    const ativos = useMemo(
        () => employees
            .filter(e => e.status === 'ACTIVE' && !e.isSupport && !isSystemEmployee(e))
            .map(e => ({ emp: e, grupo: grupoDe(e) }))
            .sort((a, b) => a.grupo.localeCompare(b.grupo) || a.emp.shortName.localeCompare(b.emp.shortName)),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [employees, hoje],
    );

    const codigosGrupo = useMemo(() => Array.from(new Set(ativos.map(a => a.grupo))).sort(), [ativos]);
    const corDoGrupo = (codigo: string) => shiftGroups.find(g => g.code === codigo)?.color || 'bg-slate-400';

    const linhasBase = useMemo(() => {
        const termo = busca.trim().toLowerCase();
        return ativos.filter(a =>
            (grupo === 'TODOS' || a.grupo === grupo) &&
            (!termo || a.emp.shortName.toLowerCase().includes(termo) || (a.emp.key || '').toLowerCase().includes(termo)));
    }, [ativos, grupo, busca]);

    // Avaliações ainda não carregadas = migração não aplicada (ou sem leitura).
    const semDados = employees.length > 0 && employees.every(e => e.proficiency === undefined);


    // Reciclagem: dias sem operar e horas por posto nos últimos 365 dias — o
    // antigo monitoramento de Conhecimentos de Estatísticas, agora na célula.
    // Só os postos da tabela (de turno): sem `daysInWindow`, que só serve aos
    // dias administrativos e custaria dias × alocações por empregado.
    const { data: alocacoesAno } = useAlocacoesUltimoAno(sectorId);
    const reciclagemPorEmpregado = useMemo(() => {
        if (!alocacoesAno) return null;
        const mapa = new Map<string, Map<string, KnowledgeStat>>();
        for (const { emp } of ativos) {
            const stats = calculateEmployeeKnowledgeStats(emp, alocacoesAno, postos, shifts, generalSettings, [], hoje);
            // O cálculo herdado conta todo CONHECIMENTO, até o encerrado; aqui só
            // vale o ativo — posto que a pessoa não opera mais não tem o que reciclar.
            mapa.set(emp.id, new Map(stats
                .filter(s => getActiveKnowledgeRecord(emp, s.station.name, hoje))
                .map(s => [s.station.id, s])));
        }
        return mapa;
    }, [alocacoesAno, ativos, postos, shifts, generalSettings, hoje]);

    // Filtros por coluna de posto: proficiência (nível, sem nível, encerrado) e
    // reciclagem. OU dentro de cada lista, E entre as listas e entre colunas.
    const [filtrosColuna, setFiltrosColuna] = useState<Record<string, FiltroColuna>>({});
    const [filtroAberto, setFiltroAberto] = useState<string | null>(null);
    const colunasFiltradas = Object.entries(filtrosColuna).filter(([, f]) => f.categorias.length || f.status.length);
    // Filtro vindo da rosca do gráfico: quem tem ao menos um posto naquela situação.
    const [statusGlobal, setStatusGlobal] = useState<StatusReciclagem | null>(null);
    // Filtro da coluna Instrutor: OU entre "Sim" e "Não"; vazio = sem filtro.
    const [filtroInstrutor, setFiltroInstrutor] = useState<Array<'SIM' | 'NAO'>>([]);
    const linhas = useMemo(() => {
        if (colunasFiltradas.length === 0 && !statusGlobal && filtroInstrutor.length === 0) return linhasBase;
        const porId = new Map(postos.map(p => [p.id, p]));
        return linhasBase.filter(({ emp }) => (!filtroInstrutor.length || filtroInstrutor.includes(emp.instructor ? 'SIM' : 'NAO')) && (!statusGlobal || postos.some(p => {
            const st = reciclagemPorEmpregado?.get(emp.id)?.get(p.id);
            return !!st && statusReciclagem(st) === statusGlobal;
        })) && colunasFiltradas.every(([stationId, f]) => {
            const posto = porId.get(stationId);
            if (!posto) return true;
            if (f.categorias.length && !f.categorias.includes(categoriaDaCelula(emp, posto.name, hoje))) return false;
            if (f.status.length) {
                const st = reciclagemPorEmpregado?.get(emp.id)?.get(stationId);
                // Sem cálculo de reciclagem para a célula = não passa num filtro de status.
                if (!st || !f.status.includes(statusReciclagem(st))) return false;
            }
            return true;
        }));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [linhasBase, filtrosColuna, statusGlobal, filtroInstrutor, postos, reciclagemPorEmpregado, hoje]);

    const filtrosAtivos = colunasFiltradas.length + (statusGlobal ? 1 : 0) + (filtroInstrutor.length ? 1 : 0);

    // Clique numa barra do gráfico: filtra a coluna daquele posto. Clicar de
    // novo no mesmo pedaço desfaz.
    const filtrarPostoPeloGrafico = (nomePosto: string, parte: 'criticos' | 'em_dia' | 'todos') => {
        const posto = postos.find(p => p.name === nomePosto);
        if (!posto) return;
        const alvo: FiltroColuna = parte === 'todos'
            ? { categorias: [...PROFICIENCY_ORDER], status: [] }
            : { categorias: [], status: parte === 'em_dia' ? ['em_dia'] : ['reciclagem', 'sem_registro'] };
        setFiltrosColuna(atual => {
            const f = atual[posto.id];
            const igual = f && f.categorias.join() === alvo.categorias.join() && f.status.join() === alvo.status.join();
            if (igual) { const { [posto.id]: _, ...resto } = atual; return resto; }
            return { ...atual, [posto.id]: alvo };
        });
    };

    const parteAtivaDoPosto = (nomePosto: string): 'criticos' | 'em_dia' | 'todos' | null => {
        const posto = postos.find(p => p.name === nomePosto);
        const f = posto && filtrosColuna[posto.id];
        if (!f) return null;
        if (f.status.join() === 'em_dia' && f.categorias.length === 0) return 'em_dia';
        if (f.status.join() === 'reciclagem,sem_registro' && f.categorias.length === 0) return 'criticos';
        if (f.status.length === 0 && f.categorias.length === PROFICIENCY_ORDER.length) return 'todos';
        return null;
    };

    const alternarFiltro = (stationId: string, campo: keyof FiltroColuna, valor: string) =>
        setFiltrosColuna(atual => {
            const f = atual[stationId] || { categorias: [], status: [] };
            const lista = f[campo] as string[];
            const nova = lista.includes(valor) ? lista.filter(v => v !== valor) : [...lista, valor];
            return { ...atual, [stationId]: { ...f, [campo]: nova } };
        });

    const resumo = useMemo(() => {
        const porNivel: Record<ProficiencyLevel, number> = { VB: 0, VE: 0, VO: 0, VS: 0, VP: 0 };
        let vencidas = 0;
        let nunca = 0;
        let sugestoes = 0;
        for (const { emp } of linhas) {
            const r = getReviewInfo(emp, hoje).status;
            if (r === 'vencida') vencidas++;
            if (r === 'nunca') nunca++;
            for (const p of postos) {
                const l = getProficiencyLevel(emp, p.name, hoje);
                if (l) porNivel[l]++;
                if (suggestLevelUpgrade(emp, p.name, p.requiredExperienceYears, hoje)) sugestoes++;
            }
        }
        return { porNivel, vencidas, nunca, sugestoes };
    }, [linhas, postos, hoje]);

    // Sobre `linhasBase`, e não `linhas`: os gráficos são também os filtros
    // (status e colunas), e contar só o que já passou pelo filtro fazia a rosca
    // encolher para o pedaço clicado — "Reciclagem 8" virava 8 de 25. O
    // gráfico mostra sempre o total do recorte (grupo, busca); o filtro age na
    // tabela e fica realçado na rosca.
    const resumoReciclagem = useMemo(() => {
        if (!reciclagemPorEmpregado) return null;
        const itens: { posto: string; status: ReturnType<typeof statusReciclagem> }[] = [];
        for (const { emp } of linhasBase) {
            const porPosto = reciclagemPorEmpregado.get(emp.id);
            if (!porPosto) continue;
            for (const p of postos) {
                const st = porPosto.get(p.id);
                if (st) itens.push({ posto: p.name, status: statusReciclagem(st) });
            }
        }
        return resumirReciclagem(itens);
    }, [reciclagemPorEmpregado, linhasBase, postos]);

    const exportar = async () => {
        setExportando(true);
        try {
            const { exportProficiencyMapToExcel } = await import('../utils/proficiencyExcel');
            const grupos = (grupo === 'TODOS' ? codigosGrupo : [grupo]).map(codigo => ({
                codigo,
                empregados: linhas.filter(l => l.grupo === codigo).map(l => l.emp),
            })).filter(g => g.empregados.length > 0);
            await exportProficiencyMapToExcel(grupos, postos.map(p => p.name), sectorName, hoje);
        } catch (err) {
            logger.error('Falha ao exportar Mapa de Proficiência', { error: String(err) });
            toast.error('Não foi possível gerar a planilha.');
        } finally {
            setExportando(false);
        }
    };

    const revisar = async (emp: Employee) => {
        const ok = await confirm({
            title: 'Registrar revisão do mapa',
            message: `Confirmar, com data de hoje, os níveis atuais de ${emp.shortName} em todos os postos? Use depois de revisar e (se for o caso) ajustar cada posto — é o registro de que o mapa foi revisto.`,
            confirmLabel: 'Registrar revisão',
        });
        if (!ok) return;
        try {
            const n = await confirmarMapa.mutateAsync({ employee: emp, stationNames: postos.map(p => p.name), date: hoje });
            toast.success(n ? `Revisão registrada (${n} posto${n > 1 ? 's' : ''}).` : 'Nenhum posto com nível para confirmar.');
        } catch (err) {
            logger.error('Falha ao registrar revisão do mapa', { error: String(err) });
            toast.error('Não foi possível registrar a revisão. Verifique sua permissão.');
        }
    };

    const alternarInstrutor = async (emp: Employee) => {
        const novo = !emp.instructor;
        if (novo) {
            const ok = await confirm({
                title: 'Habilitar como Instrutor de TLT',
                message: `${emp.shortName} tem a capacitação na metodologia PAEV e o registro da metodologia do TLT no SIRH? Pelo padrão, ele(a) só poderá instruir nos postos em que for VS ou VP.`,
                confirmLabel: 'Habilitar',
            });
            if (!ok) return;
        }
        try {
            await definirInstrutor.mutateAsync({ employeeId: emp.id, instrutor: novo, since: hoje });
            toast.success(novo ? `${emp.shortName} habilitado(a) como Instrutor.` : `${emp.shortName} deixou de ser Instrutor.`);
        } catch (err) {
            logger.error('Falha ao alterar instrutor', { error: String(err) });
            toast.error('Não foi possível alterar. Verifique sua permissão.');
        }
    };

    return (
        <div className="p-4 md:p-6 space-y-4 select-text">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h1 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                        <Award className="text-indigo-600" size={22} /> Mapa de Proficiência
                    </h1>
                    <p className="text-sm text-slate-500">
                        Nível de cada empregado em cada posto, conforme a Escala de Proficiência do PE-2REF-00190.
                        Atualizar no mínimo uma vez por ano.
                    </p>
                </div>
                <button
                    onClick={exportar}
                    disabled={exportando || linhas.length === 0}
                    className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50"
                >
                    <Download size={16} /> {exportando ? 'Gerando…' : 'Exportar Excel'}
                </button>
            </div>

            {semDados && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 flex gap-2">
                    <Info size={18} className="shrink-0 mt-0.5" />
                    <span>
                        As avaliações de proficiência não puderam ser lidas (sem conexão, ou seu perfil não tem leitura da
                        escala). O mapa abaixo mostra como VO quem tem conhecimento no posto, e a regra de experiência da
                        escala continua a antiga, por anos, até a leitura voltar.
                    </span>
                </div>
            )}

            {/* Legenda da escala */}
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                {PROFICIENCY_ORDER.map(l => (
                    <div key={l} className="rounded-lg border border-slate-200 bg-white p-2 text-xs">
                        <div className="flex items-center gap-2 mb-1">
                            <SeloNivel level={l} />
                            <span className="font-semibold text-slate-700">{PROFICIENCY_INFO[l].nome}</span>
                            <span className="ml-auto text-slate-400 font-mono">{resumo.porNivel[l]}</span>
                        </div>
                        <p className="text-slate-500 leading-snug">{PROFICIENCY_INFO[l].pratica}</p>
                    </div>
                ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                    <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                        value={busca}
                        onChange={e => setBusca(e.target.value)}
                        placeholder="Buscar empregado"
                        className="pl-7 pr-2 py-1.5 rounded-lg border border-slate-300 text-sm w-48"
                    />
                </div>
                {filtrosAtivos > 0 && (
                    <button
                        onClick={() => { setFiltrosColuna({}); setStatusGlobal(null); setFiltroInstrutor([]); }}
                        className="px-2.5 py-1 rounded-full text-xs font-semibold border border-indigo-300 text-indigo-700 bg-indigo-50 hover:bg-indigo-100 inline-flex items-center gap-1"
                    >
                        <X size={12} /> Limpar filtros ({filtrosAtivos})
                    </button>
                )}
                {['TODOS', ...codigosGrupo].map(c => (
                    <button
                        key={c}
                        onClick={() => setGrupo(c)}
                        className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${grupo === c ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'}`}
                    >
                        {c === 'TODOS' ? 'Todos' : `Grupo ${c}`}
                    </button>
                ))}
                <div className="ml-auto flex flex-wrap gap-3 text-xs text-slate-600">
                    {resumo.vencidas > 0 && <span className="text-red-700 font-semibold">{resumo.vencidas} revisão(ões) vencida(s)</span>}
                    {resumo.nunca > 0 && <span className="text-amber-700 font-semibold">{resumo.nunca} nunca revisado(s)</span>}
                    {resumo.sugestoes > 0 && (
                        <span className="text-emerald-700 inline-flex items-center gap-1">
                            <ArrowUpCircle size={13} /> {resumo.sugestoes} sugestão(ões) de VS por tempo no posto
                        </span>
                    )}
                </div>
            </div>

            {postos.length === 0 ? (
                <p className="text-sm text-slate-500">Nenhum posto do setor exige conhecimento (horas de treinamento &gt; 0).</p>
            ) : (
                <div className="flex flex-col xl:flex-row gap-4 items-start">
                <div className="w-full xl:flex-1 min-w-0 overflow-auto rounded-xl border border-slate-200 bg-white max-h-[75vh]">
                    <table className="w-full text-sm border-collapse">
                        <thead className="sticky top-0 z-10 bg-slate-50">
                            <tr>
                                <th className="sticky left-0 z-20 bg-slate-50 text-left px-3 py-2 font-semibold text-slate-600 min-w-[180px]">Empregado</th>
                                <th className="relative px-2 py-2 font-semibold text-slate-600" title="Habilitado como Instrutor de TLT (PAEV + metodologia TLT)">
                                    <div className="flex items-center justify-center gap-0.5">
                                        <span>Instrutor</span>
                                        <button
                                            onClick={() => setFiltroAberto(aberto => (aberto === FILTRO_INSTRUTOR ? null : FILTRO_INSTRUTOR))}
                                            className={`shrink-0 p-0.5 rounded ${filtroInstrutor.length ? 'text-white bg-indigo-600' : 'text-slate-400 hover:text-indigo-600 hover:bg-indigo-50'}`}
                                            title="Filtrar esta coluna"
                                        ><Filter size={10} /></button>
                                    </div>
                                    {filtroAberto === FILTRO_INSTRUTOR && (
                                        <>
                                            <div className="fixed inset-0 z-30" onClick={() => setFiltroAberto(null)} />
                                            <div className="absolute z-40 top-full left-1/2 -translate-x-1/2 mt-1 w-40 rounded-lg border border-slate-200 bg-white shadow-lg p-2 text-left font-normal normal-case">
                                                <div className="text-[10px] font-bold uppercase text-slate-400 mb-1">Instrutor</div>
                                                {([['SIM', 'Sim'], ['NAO', 'Não']] as const).map(([valor, rotulo]) => (
                                                    <label key={valor} className="flex items-center gap-2 py-0.5 text-xs text-slate-700 cursor-pointer">
                                                        <input
                                                            type="checkbox"
                                                            checked={filtroInstrutor.includes(valor)}
                                                            onChange={() => setFiltroInstrutor(atual => (atual.includes(valor) ? atual.filter(v => v !== valor) : [...atual, valor]))}
                                                        />
                                                        {rotulo}
                                                    </label>
                                                ))}
                                                {filtroInstrutor.length > 0 && (
                                                    <button
                                                        onClick={() => setFiltroInstrutor([])}
                                                        className="mt-2 w-full text-xs text-indigo-700 hover:underline text-left"
                                                    >Limpar filtro da coluna</button>
                                                )}
                                            </div>
                                        </>
                                    )}
                                </th>
                                {postos.map(p => {
                                    const f = filtrosColuna[p.id];
                                    const ativo = !!f && (f.categorias.length > 0 || f.status.length > 0);
                                    return (
                                        <th key={p.id} className="relative px-1 py-2 font-semibold text-slate-600 text-[11px] align-bottom" title={p.name}>
                                            <div className="flex items-end justify-center gap-0.5">
                                                <span className="max-w-[72px] break-words leading-tight">{p.name}</span>
                                                <button
                                                    onClick={() => setFiltroAberto(aberto => (aberto === p.id ? null : p.id))}
                                                    className={`shrink-0 p-0.5 rounded ${ativo ? 'text-white bg-indigo-600' : 'text-slate-400 hover:text-indigo-600 hover:bg-indigo-50'}`}
                                                    title="Filtrar esta coluna"
                                                ><Filter size={10} /></button>
                                            </div>
                                            {filtroAberto === p.id && (
                                                <>
                                                    <div className="fixed inset-0 z-30" onClick={() => setFiltroAberto(null)} />
                                                    <div className="absolute z-40 top-full left-1/2 -translate-x-1/2 mt-1 w-56 rounded-lg border border-slate-200 bg-white shadow-lg p-2 text-left font-normal normal-case">
                                                        <div className="text-[10px] font-bold uppercase text-slate-400 mb-1">Proficiência</div>
                                                        {OPCOES_CATEGORIA.map(o => (
                                                            <label key={o.valor} className="flex items-center gap-2 py-0.5 text-xs text-slate-700 cursor-pointer">
                                                                <input type="checkbox" checked={!!f?.categorias.includes(o.valor)} onChange={() => alternarFiltro(p.id, 'categorias', o.valor)} />
                                                                {o.rotulo}
                                                            </label>
                                                        ))}
                                                        <div className="text-[10px] font-bold uppercase text-slate-400 mt-2 mb-1">Reciclagem</div>
                                                        {(Object.keys(STATUS_RECICLAGEM_INFO) as StatusReciclagem[]).map(st => (
                                                            <label key={st} className="flex items-center gap-2 py-0.5 text-xs text-slate-700 cursor-pointer">
                                                                <input type="checkbox" checked={!!f?.status.includes(st)} onChange={() => alternarFiltro(p.id, 'status', st)} />
                                                                <span className={`w-2 h-2 rounded-full ${STATUS_RECICLAGEM_INFO[st].classe}`} />
                                                                {STATUS_RECICLAGEM_INFO[st].rotulo}
                                                            </label>
                                                        ))}
                                                        {ativo && (
                                                            <button
                                                                onClick={() => setFiltrosColuna(atual => { const { [p.id]: _, ...resto } = atual; return resto; })}
                                                                className="mt-2 w-full text-xs text-indigo-700 hover:underline text-left"
                                                            >Limpar filtro da coluna</button>
                                                        )}
                                                    </div>
                                                </>
                                            )}
                                        </th>
                                    );
                                })}
                                <th className="px-3 py-2 font-semibold text-slate-600 text-left">Revisão</th>
                            </tr>
                        </thead>
                        <tbody>
                            {linhas.map(({ emp, grupo: g }) => {
                                const revisao = getReviewInfo(emp, hoje);
                                return (
                                    <tr key={emp.id} className="border-t border-slate-100 hover:bg-slate-50/60">
                                        <td className="sticky left-0 bg-white px-3 py-1.5">
                                            <div className="flex items-center gap-2">
                                                <span className={`w-2 h-2 rounded-full shrink-0 ${corDoGrupo(g)}`} title={`Grupo ${g}`} />
                                                <button
                                                    className="font-medium text-slate-800 hover:text-indigo-700 text-left"
                                                    onClick={() => onNavigateToProfile?.(emp.id)}
                                                >
                                                    {emp.shortName}
                                                </button>
                                                <span className="text-[10px] text-slate-400">{g}</span>
                                            </div>
                                        </td>
                                        <td className="text-center px-2">
                                            <button
                                                disabled={!canEdit || definirInstrutor.isPending}
                                                onClick={() => alternarInstrutor(emp)}
                                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-semibold ${emp.instructor ? 'bg-indigo-100 text-indigo-700' : 'text-slate-300'} ${canEdit ? 'hover:ring-1 hover:ring-indigo-300' : 'cursor-default'}`}
                                                title={emp.instructor ? 'Instrutor de TLT — instrui onde for VS/VP' : canEdit ? 'Habilitar como Instrutor' : 'Não é instrutor'}
                                            >
                                                <GraduationCap size={12} /> {emp.instructor ? 'Sim' : '—'}
                                            </button>
                                        </td>
                                        {postos.map(p => {
                                            const nivel = getProficiencyLevel(emp, p.name, hoje);
                                            const sugestao = suggestLevelUpgrade(emp, p.name, p.requiredExperienceYears, hoje);
                                            const stat = reciclagemPorEmpregado?.get(emp.id)?.get(p.id);
                                            const status = stat ? statusReciclagem(stat) : null;
                                            return (
                                                <td key={p.id} className={`text-center px-1 py-1 whitespace-nowrap ${statusGlobal && status !== statusGlobal ? 'opacity-30' : ''}`}>
                                                    <span className="inline-flex items-center gap-1">
                                                    {status ? (
                                                        <span
                                                            className={`w-2.5 h-2.5 rounded-full shrink-0 cursor-help ${STATUS_RECICLAGEM_INFO[status].classe}`}
                                                            title={descreverReciclagem(stat!, hoje)}
                                                        />
                                                    ) : <span className="w-2.5 h-2.5 shrink-0" />}
                                                    <button
                                                        onClick={() => setCelula({ employee: emp, station: p })}
                                                        className="relative inline-flex items-center justify-center min-w-[32px] min-h-[24px] rounded hover:bg-slate-100"
                                                        title={sugestao ? `Em VO há tempo suficiente — sugerido avaliar como ${sugestao}` : undefined}
                                                    >
                                                        {nivel ? <SeloNivel level={nivel} /> : (() => {
                                                            const encerrado = getEndedKnowledgeRecord(emp, p.name, hoje);
                                                            return encerrado
                                                                ? <span className="inline-flex items-center gap-0.5 text-slate-400" title={`Conhecimento encerrado em ${formatarData(encerrado.endDate)}`}><History size={12} /></span>
                                                                : <SeloNivel level={null} />;
                                                        })()}
                                                        {sugestao && <ArrowUpCircle size={11} className="absolute -top-1 -right-1 text-emerald-600 bg-white rounded-full" />}
                                                        {emp.instructor && atLeast(nivel, 'VS') && (
                                                            <GraduationCap size={10} className="absolute -bottom-1 -right-1 text-indigo-600" />
                                                        )}
                                                    </button>
                                                    </span>
                                                </td>
                                            );
                                        })}
                                        <td className="px-3 py-1.5 whitespace-nowrap">
                                            <div className="flex items-center gap-2">
                                                <span className={`text-xs font-semibold ${revisao.status === 'em_dia' ? 'text-emerald-700' : revisao.status === 'vencida' ? 'text-red-700' : 'text-amber-700'}`}>
                                                    {revisao.status === 'em_dia' ? formatarData(revisao.ultima) : revisao.status === 'vencida' ? `Vencida (${formatarData(revisao.ultima)})` : 'Nunca revisado'}
                                                </span>
                                                {canEdit && (
                                                    <button
                                                        onClick={() => revisar(emp)}
                                                        disabled={confirmarMapa.isPending}
                                                        className="p-1 rounded text-slate-400 hover:text-indigo-700 hover:bg-indigo-50"
                                                        title="Registrar revisão do mapa (confirma os níveis atuais)"
                                                    >
                                                        <CalendarCheck size={14} />
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                <aside className="w-full xl:w-80 shrink-0">
                    <KnowledgeRecyclingCharts
                        resumo={resumoReciclagem}
                        statusAtivo={statusGlobal}
                        onStatus={st => setStatusGlobal(atual => (atual === st ? null : st))}
                        parteAtivaDoPosto={parteAtivaDoPosto}
                        onPosto={filtrarPostoPeloGrafico}
                    />
                </aside>
                </div>
            )}

            {celula && (
                <ModalAvaliacao
                    // O empregado vem da lista ATUAL: editar/excluir mantém o modal aberto,
                    // e o histórico precisa refletir o que acabou de ser gravado.
                    employee={employees.find(e => e.id === celula.employee.id) ?? celula.employee}
                    station={celula.station}
                    hoje={hoje}
                    canEdit={canEdit}
                    canManageHistory={canManageHistory}
                    alocacoes={resumoAlocacoes ? (resumoAlocacoes.get(`${celula.employee.id}|${celula.station.id}`) ?? 0) : undefined}
                    carregandoAlocacoes={carregandoAlocacoes}
                    shifts={shifts}
                    salvando={avaliar.isPending}
                    alterandoHistorico={editarAvaliacao.isPending || excluirAvaliacao.isPending}
                    onEditar={async (emp, a, level, effectiveDate, comment) => {
                        // A passagem automática não está no banco: "editar" é gravar
                        // a avaliação escolhida. Com data DEPOIS da passagem, grava
                        // antes um VO na data dela — senão a passagem, que é
                        // recalculada do VO anterior, continuaria valendo até lá.
                        if (a.automatica) {
                            if (!atLeast(level, NIVEL_OPERACIONAL)) {
                                const ok = await confirm({
                                    title: `Rebaixar para ${level}`,
                                    message: `${emp.shortName} deixará de estar habilitado(a) a operar ${a.stationName}: o conhecimento no posto será encerrado a partir de ${formatarData(effectiveDate)}. Continuar?`,
                                    confirmLabel: 'Rebaixar',
                                    isDanger: true,
                                });
                                if (!ok) return false;
                            }
                            const stationId = postos.find(p => p.name === a.stationName)?.id;
                            try {
                                if (effectiveDate > a.effectiveDate) {
                                    await avaliar.mutateAsync({ employee: emp, stationName: a.stationName, stationId, level: NIVEL_OPERACIONAL, effectiveDate: a.effectiveDate, comment: 'Passagem automática para VS desfeita' });
                                }
                                await avaliar.mutateAsync({ employee: emp, stationName: a.stationName, stationId, level, effectiveDate, comment });
                                toast.success('Passagem automática substituída pela avaliação.');
                                return true;
                            } catch (err) {
                                logger.error('Falha ao substituir passagem automática', { error: String(err) });
                                toast.error('Não foi possível gravar a avaliação. Verifique sua permissão.');
                                return false;
                            }
                        }
                        const depois = (emp.proficiency || []).map(x => (x.id === a.id ? { ...x, level, effectiveDate } : x));
                        const plano = reconciliarConhecimento(emp, a.stationName, depois, hoje);
                        if (plano.encerrarConhecimento || plano.excluirConhecimento) {
                            const ok = await confirm({
                                title: `Rebaixar para ${level}`,
                                message: `Com esta correção, ${emp.shortName} deixa de estar habilitado(a) a operar ${a.stationName} e o conhecimento no posto será encerrado. Continuar?`,
                                confirmLabel: 'Corrigir e rebaixar',
                                isDanger: true,
                            });
                            if (!ok) return false;
                        }
                        try {
                            await editarAvaliacao.mutateAsync({ employee: emp, avaliacao: a, level, effectiveDate, comment });
                            toast.success('Avaliação corrigida.');
                            return true;
                        } catch (err) {
                            logger.error('Falha ao editar avaliação de proficiência', { error: String(err) });
                            toast.error(err instanceof ConhecimentoPendenteError
                                ? 'A avaliação foi corrigida, mas o conhecimento no posto não foi atualizado. Verifique o registro de conhecimento.'
                                : 'Não foi possível corrigir a avaliação. Verifique sua permissão.');
                            return false;
                        }
                    }}
                    onExcluir={async (emp, a) => {
                        // Desfazer a passagem automática = manter em VO: grava VO
                        // na data dela, e a contagem do prazo recomeça dali.
                        if (a.automatica) {
                            const ok = await confirm({
                                title: 'Desfazer passagem automática',
                                message: `${emp.shortName} fica em VO em ${a.stationName} a partir de ${formatarData(a.effectiveDate)}. A contagem do prazo do posto recomeça dessa data. A avaliação fica registrada no histórico.`,
                                confirmLabel: 'Manter em VO',
                            });
                            if (!ok) return;
                            try {
                                await avaliar.mutateAsync({
                                    employee: emp, stationName: a.stationName,
                                    stationId: postos.find(p => p.name === a.stationName)?.id,
                                    level: NIVEL_OPERACIONAL, effectiveDate: a.effectiveDate,
                                    comment: 'Passagem automática para VS desfeita',
                                });
                                toast.success('Mantido em VO.');
                            } catch (err) {
                                logger.error('Falha ao desfazer passagem automática', { error: String(err) });
                                toast.error('Não foi possível gravar a avaliação. Verifique sua permissão.');
                            }
                            return;
                        }
                        const depois = (emp.proficiency || []).filter(x => x.id !== a.id);
                        const plano = reconciliarConhecimento(emp, a.stationName, depois, hoje);
                        const efeito = plano.reabrirConhecimento || plano.criarConhecimentoDesde
                            ? ` Com isso, ${emp.shortName} volta a estar habilitado(a) a operar o posto.`
                            : plano.encerrarConhecimento || plano.excluirConhecimento
                                ? ` Com isso, ${emp.shortName} deixa de estar habilitado(a) a operar o posto.`
                                : '';
                        const ok = await confirm({
                            title: 'Excluir avaliação',
                            message: `Excluir ${a.level} desde ${formatarData(a.effectiveDate)} do histórico de ${emp.shortName} em ${a.stationName}? A exclusão fica registrada no log de auditoria.${efeito}`,
                            confirmLabel: 'Excluir',
                            isDanger: true,
                        });
                        if (!ok) return;
                        try {
                            await excluirAvaliacao.mutateAsync({ employee: emp, avaliacao: a });
                            toast.success('Avaliação excluída.');
                        } catch (err) {
                            logger.error('Falha ao excluir avaliação de proficiência', { error: String(err) });
                            toast.error(err instanceof ConhecimentoPendenteError
                                ? 'A avaliação foi excluída, mas o conhecimento no posto não foi atualizado. Verifique o registro de conhecimento.'
                                : 'Não foi possível excluir a avaliação. Verifique sua permissão.');
                        }
                    }}
                    onClose={() => setCelula(null)}
                    onSave={async (level, effectiveDate, comment) => {
                        const anterior = getProficiencyLevel(celula.employee, celula.station.name, effectiveDate);
                        if (atLeast(anterior, NIVEL_OPERACIONAL) && !atLeast(level, NIVEL_OPERACIONAL)) {
                            const ok = await confirm({
                                title: `Rebaixar para ${level}`,
                                message: `${celula.employee.shortName} deixará de estar habilitado(a) a operar ${celula.station.name}: o conhecimento no posto será encerrado a partir de ${formatarData(effectiveDate)}. Continuar?`,
                                confirmLabel: 'Rebaixar',
                                isDanger: true,
                            });
                            if (!ok) return;
                        }
                        try {
                            await avaliar.mutateAsync({ employee: celula.employee, stationName: celula.station.name, stationId: celula.station.id, level, effectiveDate, comment });
                            toast.success(`${celula.employee.shortName}: ${level} em ${celula.station.name}.`);
                            setCelula(null);
                        } catch (err) {
                            logger.error('Falha ao gravar avaliação de proficiência', { error: String(err) });
                            toast.error(err instanceof NivelNaoPermitidoError
                                ? 'Sem conhecimento ativo no posto, só é possível avaliar como VB ou VE.'
                                : err instanceof ConhecimentoPendenteError
                                ? 'A avaliação foi gravada, mas o conhecimento no posto não foi atualizado. Grave a avaliação de novo para completar.'
                                : 'Não foi possível gravar a avaliação. Verifique sua permissão.');
                        }
                    }}
                />
            )}
        </div>
    );
};

interface ModalAvaliacaoProps {
    employee: Employee;
    station: WorkStationWithConfig;
    hoje: string;
    canEdit: boolean;
    canManageHistory: boolean;
    /** Alocações do empregado no posto até hoje (`undefined` = sem dado ainda). */
    alocacoes: number | undefined;
    carregandoAlocacoes: boolean;
    shifts: ShiftConfig[];
    salvando: boolean;
    alterandoHistorico: boolean;
    onClose: () => void;
    onSave: (level: ProficiencyLevel, effectiveDate: string, comment: string) => void | Promise<void>;
    /** Devolve true quando gravou (o formulário da linha fecha). */
    onEditar: (emp: Employee, a: ProficiencyAssessment, level: ProficiencyLevel, effectiveDate: string, comment: string) => Promise<boolean>;
    onExcluir: (emp: Employee, a: ProficiencyAssessment) => void | Promise<void>;
}

const ModalAvaliacao: React.FC<ModalAvaliacaoProps> = ({
    employee, station, hoje, canEdit, canManageHistory, alocacoes, carregandoAlocacoes, shifts,
    salvando, alterandoHistorico, onClose, onSave, onEditar, onExcluir,
}) => {
    const atual = getProficiencyLevel(employee, station.name, hoje);
    const sugestao = suggestLevelUpgrade(employee, station.name, station.requiredExperienceYears, hoje);
    const historico = getStationAssessments(employee, station.name);
    const conhecimento = getActiveKnowledgeRecord(employee, station.name, hoje);
    const meses = conhecimento ? mesesDesde(conhecimento.startDate, hoje) : null;
    const treinamento = conhecimento ? undefined : getActiveTrainingRecord(employee, station, hoje);
    const treinamentoEncerrado = conhecimento || treinamento ? undefined : getEndedTrainingRecord(employee, station, hoje);
    // Sem CONHECIMENTO ativo, só VB/VE (em treinamento ou sem vínculo nenhum).
    const permitidos = niveisPermitidos(employee, station, hoje);
    const podeAvaliar = canEdit;
    const soFormacao = permitidos.length < PROFICIENCY_ORDER.length;
    const anosParaVS = station.requiredExperienceYears && station.requiredExperienceYears > 0 ? station.requiredExperienceYears : 3;
    const [editandoId, setEditandoId] = useState<string | null>(null);
    const [edicao, setEdicao] = useState<{ level: ProficiencyLevel; data: string; comentario: string }>({ level: 'VO', data: hoje, comentario: '' });
    const abrirEdicao = (a: ProficiencyAssessment) => {
        setEditandoId(a.id);
        setEdicao({ level: a.level, data: a.effectiveDate, comentario: a.comment || '' });
    };
    const [level, setLevel] = useState<ProficiencyLevel>(() => {
        const preferido = sugestao || atual || 'VO';
        return permitidos.includes(preferido) ? preferido : (permitidos[permitidos.length - 1] || 'VO');
    });
    const [data, setData] = useState(hoje);
    const [comentario, setComentario] = useState('');

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
            <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-auto select-text" onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between px-4 py-3 border-b">
                    <div>
                        <h2 className="font-bold text-slate-800">{employee.shortName} · {station.name}</h2>
                        <p className="text-xs text-slate-500 flex items-center gap-1">Nível atual: <SeloNivel level={atual} small /></p>
                    </div>
                    <button onClick={onClose} className="p-1 rounded hover:bg-slate-100"><X size={18} /></button>
                </div>

                <div className="p-4 space-y-3">
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-2 grid grid-cols-2 gap-2">
                        <div className="rounded-md bg-white/70 border border-emerald-100 p-2">
                            <div className="text-[9px] font-bold uppercase tracking-wider text-emerald-700">Duração do conhecimento</div>
                            <div className="flex items-center gap-1 text-sm font-black text-emerald-700 mt-0.5">
                                <Clock size={14} />
                                {meses !== null
                                    ? `${meses} ${meses === 1 ? 'mês' : 'meses'}`
                                    : treinamento
                                        ? <span className="text-amber-700 text-xs">em treinamento</span>
                                        : <span className="text-slate-400 font-medium text-xs">sem conhecimento ativo</span>}
                            </div>
                            {conhecimento && <div className="text-[10px] text-emerald-600/80">desde {formatarData(conhecimento.startDate)}</div>}
                            {treinamento && <div className="text-[10px] text-amber-700/80">desde {formatarData(treinamento.startDate)}</div>}
                        </div>
                        <div className="rounded-md bg-white/70 border border-emerald-100 p-2">
                            <div className="text-[9px] font-bold uppercase tracking-wider text-emerald-700">Horas no posto</div>
                            <div className="flex items-center gap-1 text-sm font-black text-emerald-700 mt-0.5">
                                <BarChart3 size={14} />
                                {alocacoes === undefined
                                    ? <span className="text-slate-400 font-medium text-xs">{carregandoAlocacoes ? 'carregando…' : '—'}</span>
                                    : `${horasNoPosto(alocacoes, shifts)}h`}
                            </div>
                            {alocacoes !== undefined && <div className="text-[10px] text-emerald-600/80">{alocacoes} turno{alocacoes === 1 ? '' : 's'}</div>}
                        </div>
                        <div className="col-span-2 text-[10px] text-slate-500">
                            {station.requiredExperienceYears && station.requiredExperienceYears > 0
                                ? <>Passa a VS automaticamente após {anosParaVS} ano{anosParaVS === 1 ? '' : 's'} em VO. Uma avaliação mais recente sempre vale por cima.</>
                                : <>Sem passagem automática neste posto; o app sugere avaliar para VS após {anosParaVS} anos em VO.</>}
                        </div>
                    </div>

                    {sugestao && (
                        <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2 text-xs text-emerald-800 flex gap-2">
                            <ArrowUpCircle size={14} className="shrink-0 mt-0.5" />
                            Em VO há pelo menos {station.requiredExperienceYears && station.requiredExperienceYears > 0 ? station.requiredExperienceYears : 3} ano(s) neste posto.
                            O app sugere avaliar para {sugestao} — a decisão é da avaliação.
                        </div>
                    )}

                    {podeAvaliar && soFormacao && (
                        <div className="rounded-lg bg-amber-50 border border-amber-200 p-2 text-xs text-amber-800 flex gap-2">
                            <Info size={14} className="shrink-0 mt-0.5" />
                            {treinamento
                                ? 'Em treinamento no posto: só VB ou VE. VO vem com a conclusão do TLT de Formação ("Efetivar", no perfil do empregado).'
                                : treinamentoEncerrado
                                ? `Treinamento no posto encerrado em ${new Date(treinamentoEncerrado.endDate + 'T00:00:00').toLocaleDateString('pt-BR')} e ainda não efetivado: só VB ou VE. Para VO, use "Efetivar Conhecimento (VO)" no treinamento (perfil do empregado → Registros).`
                                : 'Sem conhecimento ativo no posto: só VB ou VE. VO exige o CONHECIMENTO — pela efetivação do treinamento ou lançado no perfil.'}
                        </div>
                    )}

                    {podeAvaliar ? (
                        <>
                            <div className="space-y-1.5">
                                {permitidos.map(l => (
                                    <label key={l} className={`flex gap-2 p-2 rounded-lg border cursor-pointer ${level === l ? 'border-indigo-400 bg-indigo-50' : 'border-slate-200 hover:bg-slate-50'}`}>
                                        <input type="radio" name="nivel" checked={level === l} onChange={() => setLevel(l)} className="mt-1" />
                                        <div className="text-xs">
                                            <div className="flex items-center gap-2"><SeloNivel level={l} small /><span className="font-semibold text-slate-700">{PROFICIENCY_INFO[l].nome}</span></div>
                                            <p className="text-slate-500 mt-0.5">{PROFICIENCY_INFO[l].conceito} {PROFICIENCY_INFO[l].pratica}</p>
                                        </div>
                                    </label>
                                ))}
                            </div>
                            <p className="text-[11px] text-slate-500">
                                VB e VE ainda não operam o posto sozinhos (em formação). A partir de VO o empregado fica habilitado;
                                VS/VP contam como referência da equipe.
                            </p>
                            <div className="grid grid-cols-2 gap-2">
                                <label className="text-xs text-slate-600">Vale a partir de
                                    <input type="date" value={data} onChange={e => setData(e.target.value)} className="mt-1 w-full border rounded px-2 py-1 text-sm" />
                                </label>
                                <label className="text-xs text-slate-600">Observação
                                    <input value={comentario} onChange={e => setComentario(e.target.value)} maxLength={500} placeholder="Opcional" className="mt-1 w-full border rounded px-2 py-1 text-sm" />
                                </label>
                            </div>
                        </>
                    ) : (
                        !canEdit && <p className="text-xs text-slate-500">Você não tem permissão para avaliar a proficiência.</p>
                    )}

                    <div>
                        <h3 className="text-xs font-semibold text-slate-600 flex items-center gap-1 mb-1"><History size={13} /> Histórico no posto</h3>
                        {historico.length === 0 ? (
                            <p className="text-xs text-slate-400">Nenhuma avaliação registrada{atual === 'VO' ? ' — VO pelo conhecimento no posto.' : '.'}</p>
                        ) : (
                            <ul className="text-xs divide-y border rounded-lg">
                                {historico.map(a => editandoId === a.id ? (
                                    <li key={a.id} className="px-2 py-2 space-y-1.5 bg-indigo-50/50">
                                        <div className="flex flex-wrap gap-1">
                                            {PROFICIENCY_ORDER.map(l => (
                                                <button
                                                    key={l}
                                                    onClick={() => setEdicao(e => ({ ...e, level: l }))}
                                                    className={`rounded ${edicao.level === l ? 'ring-2 ring-indigo-400' : 'opacity-60 hover:opacity-100'}`}
                                                    title={PROFICIENCY_INFO[l].nome}
                                                >
                                                    <SeloNivel level={l} small />
                                                </button>
                                            ))}
                                        </div>
                                        <div className="flex gap-1.5">
                                            <input type="date" value={edicao.data} onChange={e => setEdicao(x => ({ ...x, data: e.target.value }))} className="border rounded px-1.5 py-0.5 text-xs" />
                                            <input value={edicao.comentario} onChange={e => setEdicao(x => ({ ...x, comentario: e.target.value }))} maxLength={500} placeholder="Observação" className="flex-1 min-w-0 border rounded px-1.5 py-0.5 text-xs" />
                                            <button
                                                disabled={alterandoHistorico || !edicao.data}
                                                onClick={async () => { if (await onEditar(employee, a, edicao.level, edicao.data, edicao.comentario)) setEditandoId(null); }}
                                                className="p-1 rounded bg-indigo-600 text-white disabled:opacity-50"
                                                title="Salvar correção"
                                            ><Check size={13} /></button>
                                            <button onClick={() => setEditandoId(null)} className="p-1 rounded text-slate-500 hover:bg-slate-100" title="Cancelar"><X size={13} /></button>
                                        </div>
                                    </li>
                                ) : (
                                    <li key={a.id} className="px-2 py-1.5 flex items-center gap-2 group">
                                        <SeloNivel level={a.level} small />
                                        <span className="text-slate-600 whitespace-nowrap">desde {formatarData(a.effectiveDate)}</span>
                                        <span className="text-slate-400 truncate flex-1" title={a.comment || undefined}>
                                            {a.assessedByName === AVALIADOR_MIGRACAO ? 'conversão automática' : a.assessedByName}
                                            {a.comment ? ` · ${a.comment}` : ''}
                                        </span>
                                        {/* A passagem automática se edita gravando uma avaliação
                                            (EDIT_PROFICIENCY); as gravadas, pelo histórico. */}
                                        {(a.automatica ? canEdit : canManageHistory) && (
                                            <span className="flex gap-0.5 shrink-0">
                                                <button disabled={alterandoHistorico} onClick={() => abrirEdicao(a)} className="p-1 rounded text-slate-400 hover:text-indigo-700 hover:bg-indigo-50" title="Editar"><Pencil size={12} /></button>
                                                <button disabled={alterandoHistorico} onClick={() => onExcluir(employee, a)} className="p-1 rounded text-slate-400 hover:text-red-700 hover:bg-red-50" title="Excluir"><Trash2 size={12} /></button>
                                            </span>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </div>

                {podeAvaliar && (
                    <div className="px-4 py-3 border-t flex justify-end gap-2">
                        <button onClick={onClose} className="px-3 py-1.5 rounded-lg text-sm text-slate-600 hover:bg-slate-100">Cancelar</button>
                        <button
                            disabled={salvando || !data}
                            onClick={() => onSave(level, data, comentario)}
                            className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
                        >
                            {salvando ? 'Gravando…' : 'Gravar avaliação'}
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
};

export default ProficiencyMapView;
