import React, { useCallback, useMemo, useState } from 'react';
import { AlertTriangle, CalendarRange, ChevronLeft, ChevronRight, Clock, Download, ExternalLink, Loader2, ShieldAlert, Timer, Trash2 } from 'lucide-react';
import {
    AutorizacaoTrabalhista, DailyAllocation, Employee, GeneralSettings, MaintenanceStop, ReinforcementJustification,
    SectorUser, ShiftConfig, ShiftCycle, WorkStation,
} from '../types';
import { useAllocationsInRange } from '../hooks/useAllocationsInRange';
import {
    OcorrenciaTrabalhista, ROTULO_OCORRENCIA, TipoOcorrencia,
    descreverOcorrencia, intervaloDoAno, mesesDaOcorrencia, nomeDoAutorizador, ocorrenciasDoPeriodo,
} from '../utils/laborCompliance';
import { getOriginalGroupOnDate } from '../utils/scheduleUtils';
import { useConfirm } from './ConfirmProvider';
import { useToast } from './ToastProvider';
import { logger } from '../utils/logger';

interface Props {
    sectorId: string;
    sectorName: string;
    employees: Employee[];
    /** Para mostrar quem autorizou pelo nome do empregado vinculado à conta. */
    sectorUsers: SectorUser[];
    shifts: ShiftConfig[];
    shiftCycles: ShiftCycle[];
    workStations: WorkStation[];
    adminStations: WorkStation[];
    generalSettings: GeneralSettings;
    reinforcementJustifications: ReinforcementJustification[];
    maintenanceStops: MaintenanceStop[];
    extraHolidays?: { day: number; month: number; name: string }[];
    /** Com MANAGE_SCHEDULE: remover a alocação que gerou o 7º dia. */
    canRemove: boolean;
    onRemoverAlocacao: (alocacao: DailyAllocation) => Promise<void>;
    onNavigateToDate: (date: Date) => void;
}

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const MESES_CURTOS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const TIPOS: TipoOcorrencia[] = ['SETIMO_DIA', 'INTERSTICIO', 'HORAS_EXTRAS'];

const ICONE: Record<TipoOcorrencia, React.ReactNode> = {
    SETIMO_DIA: <CalendarRange size={18} />,
    INTERSTICIO: <Clock size={18} />,
    HORAS_EXTRAS: <Timer size={18} />,
};

const COR: Record<TipoOcorrencia, string> = {
    SETIMO_DIA: 'text-red-700 bg-red-50 border-red-200',
    INTERSTICIO: 'text-amber-700 bg-amber-50 border-amber-200',
    HORAS_EXTRAS: 'text-purple-700 bg-purple-50 border-purple-200',
};

/**
 * Conformidade Trabalhista: 7º dia consecutivo, interstício menor que 11h e
 * horas extras acima do limite mensal. Mostra o ANO inteiro por padrão; meses e
 * tipos são filtros opcionais sobre o que já foi calculado (não refazem a busca).
 *
 * É daqui que se tratam os 7º dias que já estavam gravados antes de a regra
 * existir: a sanitização só barra alocação NOVA (não há como saber se as
 * antigas foram autorizadas — nada registrava isso), e a remoção destas é
 * decisão de uma pessoa, uma a uma.
 *
 * As contas rodam só aqui, sob demanda — nada disso encosta na Escala Diária.
 */
const LaborComplianceView: React.FC<Props> = ({
    sectorId, sectorName, employees, sectorUsers, shifts, shiftCycles, workStations, adminStations,
    generalSettings, reinforcementJustifications, maintenanceStops, extraHolidays,
    canRemove, onRemoverAlocacao, onNavigateToDate,
}) => {
    const confirm = useConfirm();
    const toast = useToast();

    const [ano, setAno] = useState(() => new Date().getFullYear());
    /** Vazio = ano inteiro. */
    const [mesesSel, setMesesSel] = useState<Set<number>>(() => new Set());
    const [tiposSel, setTiposSel] = useState<Set<TipoOcorrencia>>(() => new Set(TIPOS));
    const [busca, setBusca] = useState('');
    const [grupo, setGrupo] = useState('TODOS');
    const [soSemAutorizacao, setSoSemAutorizacao] = useState(false);
    const [removendo, setRemovendo] = useState<string | null>(null);
    const [exportando, setExportando] = useState(false);

    const faixa = useMemo(() => intervaloDoAno(ano), [ano]);
    const { data, isLoading, isFetching, error } = useAllocationsInRange(sectorId, faixa.buscaInicio, faixa.buscaFim);

    const employeesById = useMemo(() => new Map(employees.map(e => [e.id, e])), [employees]);
    const nomeDe = useMemo(() => {
        const employeeIdDoUsuario = new Map(sectorUsers.map(u => [u.id, u.employeeId]));
        return (a: AutorizacaoTrabalhista) => nomeDoAutorizador(a, employeesById, employeeIdDoUsuario);
    }, [sectorUsers, employeesById]);
    const stationName = useMemo(() => {
        const m = new Map([...workStations, ...adminStations].map(s => [s.id, s.name]));
        return (id: string) => m.get(id) || 'Posto';
    }, [workStations, adminStations]);

    const ocorrencias = useMemo<OcorrenciaTrabalhista[]>(() => {
        if (!data) return [];
        return ocorrenciasDoPeriodo({
            employees,
            dailyAllocations: data.daily,
            stopAllocations: data.stop,
            shiftCycles,
            shifts,
            extraHolidays,
            inicio: faixa.inicio,
            fim: faixa.fim,
            limiteHorasExtras: generalSettings.max_reinforcement_hours_per_month || 40,
            horasReforcoAdm: generalSettings.admin_reinforcement_hours_default || 8,
            justifications: reinforcementJustifications,
            maintenanceStops,
        });
    }, [data, employees, shiftCycles, shifts, extraHolidays, faixa, generalSettings, reinforcementJustifications, maintenanceStops]);

    // Grupo na data da ocorrência: num ano a pessoa pode ter trocado de grupo.
    const grupoDe = useMemo(() => {
        const cache = new Map<string, string>();
        return (o: OcorrenciaTrabalhista) => {
            const chave = `${o.employeeId}|${o.data}`;
            if (!cache.has(chave)) {
                const emp = employeesById.get(o.employeeId);
                cache.set(chave, (emp && getOriginalGroupOnDate(emp, new Date(o.data + 'T12:00:00'))) || '—');
            }
            return cache.get(chave)!;
        };
    }, [employeesById]);

    const meses = useMemo(() => new Map(ocorrencias.map(o => [o.id, mesesDaOcorrencia(o, ano)])), [ocorrencias, ano]);
    const noFiltroDeMeses = useCallback(
        (o: OcorrenciaTrabalhista) => mesesSel.size === 0 || (meses.get(o.id) || []).some(m => mesesSel.has(m)),
        [meses, mesesSel]
    );

    const grupos = useMemo(
        () => [...new Set(ocorrencias.map(grupoDe))].sort(),
        [ocorrencias, grupoDe]
    );

    /** Contagem por tipo dentro dos meses escolhidos — o cartão mostra quanto há, ligado ou não. */
    const contagem = useMemo(() => {
        const c: Record<TipoOcorrencia, number> = { SETIMO_DIA: 0, INTERSTICIO: 0, HORAS_EXTRAS: 0 };
        ocorrencias.forEach(o => { if (noFiltroDeMeses(o)) c[o.tipo]++; });
        return c;
    }, [ocorrencias, noFiltroDeMeses]);

    /** Ocorrências por mês, dos tipos ligados — o número ao lado de cada botão de mês. */
    const porMes = useMemo(() => {
        const c = new Array(12).fill(0);
        ocorrencias.forEach(o => {
            if (!tiposSel.has(o.tipo)) return;
            (meses.get(o.id) || []).forEach(m => { c[m]++; });
        });
        return c;
    }, [ocorrencias, meses, tiposSel]);

    const visiveis = useMemo(() => {
        const termo = busca.trim().toLowerCase();
        return ocorrencias.filter(o => {
            if (!tiposSel.has(o.tipo)) return false;
            if (!noFiltroDeMeses(o)) return false;
            if (grupo !== 'TODOS' && grupoDe(o) !== grupo) return false;
            if (soSemAutorizacao && o.autorizacao) return false;
            if (termo) {
                const emp = employeesById.get(o.employeeId);
                const alvo = `${emp?.name || ''} ${emp?.shortName || ''} ${emp?.matricula || ''}`.toLowerCase();
                if (!alvo.includes(termo)) return false;
            }
            return true;
        });
    }, [ocorrencias, noFiltroDeMeses, tiposSel, grupo, soSemAutorizacao, busca, employeesById, grupoDe]);

    const alternar = <T,>(set: Set<T>, v: T): Set<T> => {
        const novo = new Set(set);
        if (novo.has(v)) novo.delete(v); else novo.add(v);
        return novo;
    };

    const remover = async (o: OcorrenciaTrabalhista, a: DailyAllocation) => {
        const emp = employeesById.get(a.employeeId);
        const [, m, d] = a.date.split('-');
        const ok = await confirm({
            title: 'Remover alocação',
            message: `Remover ${emp?.shortName || 'o empregado'} de ${stationName(a.stationId)} em ${d}/${m} (turno ${a.shiftId})?\n\nA sequência de ${o.dias} dias consecutivos deixa de existir se este for o dia que a emenda. O registro de reforço, se houver, continua lançado.`,
            isDanger: true,
            confirmLabel: 'Remover',
            cancelLabel: 'Cancelar',
        });
        if (!ok) return;
        setRemovendo(a.id);
        try {
            await onRemoverAlocacao(a);
            toast.success('Alocação removida.');
        } catch (err) {
            logger.error('Erro ao remover alocação pela Conformidade', { operation: 'laborComplianceRemove', error: err instanceof Error ? err.message : String(err) });
            toast.error('Não foi possível remover a alocação.');
        } finally {
            setRemovendo(null);
        }
    };

    const exportar = async () => {
        setExportando(true);
        try {
            const { exportarConformidadeExcel } = await import('../utils/laborComplianceExcel');
            const mesesOrdenados = [...mesesSel].sort((a, b) => a - b);
            const filtros = [
                `Conformidade Trabalhista — ${sectorName} — ${ano}`,
                mesesOrdenados.length ? `Meses: ${mesesOrdenados.map(m => MESES[m]).join(', ')}` : 'Ano inteiro',
                tiposSel.size < TIPOS.length ? `Tipos: ${TIPOS.filter(t => tiposSel.has(t)).map(t => ROTULO_OCORRENCIA[t]).join(', ')}` : 'Todos os tipos',
                grupo !== 'TODOS' ? `Grupo: ${grupo}` : '',
                busca.trim() ? `Busca: ${busca.trim()}` : '',
                soSemAutorizacao ? 'Só sem autorização' : '',
            ].filter(Boolean).join(' · ');
            const sufixo = mesesOrdenados.length ? `_${mesesOrdenados.map(m => String(m + 1).padStart(2, '0')).join('-')}` : '';
            await exportarConformidadeExcel(visiveis, employeesById, filtros, `conformidade_${ano}${sufixo}.xlsx`, nomeDe);
        } catch (err) {
            logger.error('Erro ao exportar Conformidade', { operation: 'laborComplianceExport' });
            toast.error('Não foi possível gerar a planilha.');
        } finally {
            setExportando(false);
        }
    };

    return (
        <div className="select-text h-full overflow-y-auto p-4 md:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-xl font-bold text-slate-800 flex items-center gap-2"><ShieldAlert size={22} className="text-red-600" /> Conformidade Trabalhista</h1>
                    <p className="text-xs text-slate-500 mt-1">
                        7º dia consecutivo (descanso menor que 35h emenda os dias), interstício menor que 11h entre jornadas e horas extras acima de {generalSettings.max_reinforcement_hours_per_month || 40}h no mês. Datas futuras são projeção da escala já montada.
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <button onClick={() => { setAno(a => a - 1); setMesesSel(new Set()); }} className="p-2 rounded hover:bg-slate-100" title="Ano anterior"><ChevronLeft size={18} /></button>
                    <span className="font-semibold text-slate-700 w-16 text-center">{ano}</span>
                    <button onClick={() => { setAno(a => a + 1); setMesesSel(new Set()); }} className="p-2 rounded hover:bg-slate-100" title="Próximo ano"><ChevronRight size={18} /></button>
                    <button
                        onClick={exportar}
                        disabled={exportando || visiveis.length === 0}
                        className="ml-2 px-3 py-2 text-sm rounded bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold flex items-center gap-2"
                    >
                        {exportando ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />} Excel
                    </button>
                </div>
            </div>

            {/* Tipos: liga/desliga, todos ligados por padrão. */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {TIPOS.map(t => {
                    const ligado = tiposSel.has(t);
                    return (
                        <button
                            key={t}
                            onClick={() => setTiposSel(atual => alternar(atual, t))}
                            aria-pressed={ligado}
                            title={ligado ? 'Clique para ocultar este tipo' : 'Clique para mostrar este tipo'}
                            className={`p-3 rounded-lg border text-left transition ${ligado ? COR[t] : 'bg-white text-slate-400 border-slate-200 opacity-60'}`}
                        >
                            <div className="flex items-center justify-between">
                                <span className="flex items-center gap-2 text-sm font-semibold">{ICONE[t]} {ROTULO_OCORRENCIA[t]}</span>
                                <input type="checkbox" readOnly checked={ligado} tabIndex={-1} className="pointer-events-none" />
                            </div>
                            <div className="text-3xl font-bold mt-1">{contagem[t]}</div>
                        </button>
                    );
                })}
            </div>

            {/* Meses: nenhum marcado = ano inteiro. */}
            <div className="flex flex-wrap items-center gap-1.5 text-sm">
                <button
                    onClick={() => setMesesSel(new Set())}
                    className={`px-3 py-1 rounded-full border ${mesesSel.size === 0 ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                >
                    Ano inteiro
                </button>
                {MESES_CURTOS.map((nome, m) => {
                    const marcado = mesesSel.has(m);
                    return (
                        <button
                            key={m}
                            onClick={() => setMesesSel(atual => alternar(atual, m))}
                            aria-pressed={marcado}
                            title={MESES[m]}
                            className={`px-2.5 py-1 rounded-full border inline-flex items-center gap-1 ${marcado ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                        >
                            {nome}
                            {porMes[m] > 0 && (
                                <span className={`text-[10px] font-bold px-1 rounded ${marcado ? 'bg-white/25' : 'bg-red-100 text-red-700'}`}>{porMes[m]}</span>
                            )}
                        </button>
                    );
                })}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-sm">
                <input
                    value={busca}
                    onChange={e => setBusca(e.target.value)}
                    placeholder="Buscar empregado ou matrícula"
                    className="px-3 py-2 border rounded w-64 max-w-full"
                />
                <select value={grupo} onChange={e => setGrupo(e.target.value)} className="px-3 py-2 border rounded">
                    <option value="TODOS">Todos os grupos</option>
                    {grupos.map(g => <option key={g} value={g}>{g}</option>)}
                </select>
                <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={soSemAutorizacao} onChange={e => setSoSemAutorizacao(e.target.checked)} />
                    Só sem autorização registrada
                </label>
                {isFetching && <Loader2 size={16} className="animate-spin text-slate-400" />}
            </div>

            {error ? (
                <div className="p-4 rounded border border-red-200 bg-red-50 text-red-700 text-sm flex items-center gap-2">
                    <AlertTriangle size={16} /> Não foi possível carregar as alocações do ano.
                </div>
            ) : isLoading ? (
                <div className="p-8 text-center text-slate-400"><Loader2 className="animate-spin inline" /> Carregando…</div>
            ) : visiveis.length === 0 ? (
                <div className="p-8 text-center text-slate-500 text-sm">Nenhuma ocorrência {ocorrencias.length > 0 ? 'com estes filtros' : `em ${ano}`}.</div>
            ) : (
                <div className="overflow-x-auto border rounded-lg bg-white">
                    <table className="w-full text-sm">
                        <thead className="bg-slate-50 text-xs uppercase text-slate-600">
                            <tr>
                                <th className="p-2 text-left">Tipo</th>
                                <th className="p-2 text-left">Empregado</th>
                                <th className="p-2 text-left">Grupo</th>
                                <th className="p-2 text-left">Período</th>
                                <th className="p-2 text-left">Detalhe</th>
                                <th className="p-2 text-left">Autorização</th>
                                <th className="p-2 text-left">Dias que emendam a sequência</th>
                            </tr>
                        </thead>
                        <tbody>
                            {visiveis.map(o => {
                                const emp = employeesById.get(o.employeeId);
                                const t = descreverOcorrencia(o, nomeDe);
                                return (
                                    <tr key={o.id} className="border-t align-top hover:bg-slate-50">
                                        <td className="p-2">
                                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-xs font-semibold ${COR[o.tipo]}`}>
                                                {ROTULO_OCORRENCIA[o.tipo]}
                                            </span>
                                        </td>
                                        <td className="p-2 font-semibold text-slate-800">{emp?.shortName || emp?.name || o.employeeId}</td>
                                        <td className="p-2 text-slate-600">{grupoDe(o)}</td>
                                        <td className="p-2 whitespace-nowrap">
                                            {o.tipo === 'HORAS_EXTRAS' ? t.periodo : (
                                                <button
                                                    className="text-blue-700 hover:underline inline-flex items-center gap-1"
                                                    title="Abrir na Escala Diária"
                                                    onClick={() => onNavigateToDate(new Date(o.data + 'T00:00:00'))}
                                                >
                                                    {t.periodo} <ExternalLink size={12} />
                                                </button>
                                            )}
                                        </td>
                                        <td className="p-2 text-slate-700">{t.detalhe}</td>
                                        <td className="p-2 text-xs">
                                            {t.autorizacao
                                                ? <span className="text-emerald-700">{t.autorizacao}</span>
                                                : <span className="text-red-600 font-semibold">Sem autorização registrada</span>}
                                        </td>
                                        <td className="p-2">
                                            {o.tipo === 'SETIMO_DIA' && (o.alocacoesExtras?.length ? (
                                                <div className="flex flex-wrap gap-1">
                                                    {o.alocacoesExtras.map(a => {
                                                        const [, m, d] = a.date.split('-');
                                                        return (
                                                            <span key={a.id} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-xs">
                                                                {d}/{m} · {a.shiftId} · {stationName(a.stationId)}
                                                                {canRemove && !o.autorizacao && (
                                                                    <button
                                                                        onClick={() => remover(o, a)}
                                                                        disabled={removendo === a.id}
                                                                        className="text-red-600 hover:text-red-800 disabled:opacity-50"
                                                                        title="Remover esta alocação"
                                                                    >
                                                                        {removendo === a.id ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                                                                    </button>
                                                                )}
                                                            </span>
                                                        );
                                                    })}
                                                </div>
                                            ) : <span className="text-xs text-slate-400">Só escala do próprio grupo / registros</span>)}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
};

export default LaborComplianceView;
