import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarRange, Clock, ExternalLink, FileText, ShieldAlert, Timer, X } from 'lucide-react';
import {
    AutorizacaoTrabalhista, DailyAllocation, Employee, GeneralSettings, MaintenanceStop, ReinforcementJustification, ShiftCycle,
} from '../types';
import { useAllocationsInRange } from '../hooks/useAllocationsInRange';
import { useSectorUsers } from '../hooks/useSectorUsers';
import {
    AlertaPreventivo, DIAS_ALERTA_PREVENTIVO, LIMITE_DIAS_CONSECUTIVOS, ROTULO_OCORRENCIA,
    alertasPreventivos, descreverAlerta, faixaDeAlerta, nomeDoAutorizador,
} from '../utils/laborCompliance';
import { getTodayLocal } from '../utils/dateUtils';
import { getShiftCycleAt } from '../utils/shiftConfigUtils';

interface Props {
    sectorId: string;
    employees: Employee[];
    shiftCycles: ShiftCycle[];
    generalSettings: GeneralSettings;
    reinforcementJustifications: ReinforcementJustification[];
    maintenanceStops: MaintenanceStop[];
    extraHolidays?: { day: number; month: number; name: string }[];
    /**
     * As alocações vivas da Escala Diária, usadas SÓ como sinal de mudança: a
     * janela delas é cortada em 1000 linhas no futuro e não cobre os 15 dias
     * de forma confiável. O alerta rebusca a própria faixa quando o que ELAS
     * têm dentro da faixa muda (gravação, realtime) — trocar a janela ao
     * navegar de dia muda a referência do array, mas não isso.
     */
    sinalDeMudanca: DailyAllocation[];
    /** Origem desconhecida: leva a escala até o dia (o 7º dia, o turno do interstício, hoje na HE). */
    onIrParaDia: (date: Date) => void;
    /** Origem é um registro (reforço, permuta, PHTT): abre o histórico do empregado já editando-o. */
    onAbrirRegistro: (employeeId: string, recordId: string, data: string) => void;
    /** Origem é uma alocação sem registro por trás: abre a célula dela na escala. */
    onAbrirAlocacao: (alocacao: DailyAllocation) => void;
}

/** Espera depois da última mudança antes de rebuscar: um arrasto em lote vira uma busca só. */
const ATRASO_REBUSCA_MS = 3000;

/**
 * Alerta de conformidade na barra da Escala Diária: quem já está escalado com 7
 * ou mais dias seguidos numa sequência que toca os próximos
 * `DIAS_ALERTA_PREVENTIVO` dias, quem tem interstício < 11h nesses dias, e
 * quem passa do limite de HE no mês atual (ou
 * no seguinte, quando a janela o alcança) — a mesma conta da tela Conformidade
 * Trabalhista.
 *
 * A consulta e a conta moram AQUI, e não na DailySchedule, pelo mesmo motivo do
 * RouteInspectionAlert: recalcular o alerta não pode re-renderizar a grade.
 */
const LaborComplianceAlert: React.FC<Props> = ({
    sectorId, employees, shiftCycles, generalSettings, reinforcementJustifications,
    maintenanceStops, extraHolidays, sinalDeMudanca, onIrParaDia, onAbrirRegistro, onAbrirAlocacao,
}) => {
    // Quem autorizou aparece pelo nome do empregado vinculado à conta (como na tela anual).
    const { data: sectorUsers } = useSectorUsers(sectorId);
    const hoje = getTodayLocal();
    const faixa = useMemo(() => faixaDeAlerta(hoje), [hoje]);
    const { data, refetch } = useAllocationsInRange(sectorId, faixa.buscaInicio, faixa.buscaFim);

    const [aberto, setAberto] = useState(false);

    // Impressão digital das alocações vivas DENTRO da faixa. Navegar de dia troca
    // a janela da Escala (array novo, mesmas linhas aqui dentro); só gravação ou
    // realtime mudam isto. O(n) sobre a janela da Escala — barato.
    const impressao = useMemo(() => {
        const partes: string[] = [];
        for (const a of sinalDeMudanca) {
            if (a.date < faixa.buscaInicio || a.date > faixa.buscaFim) continue;
            partes.push(`${a.id}|${a.employeeId}|${a.date}|${a.shiftId}|${a.status}`);
        }
        return partes.sort().join(';');
    }, [sinalDeMudanca, faixa]);

    // A primeira busca é a da própria query; daqui em diante, só quando a impressão muda.
    const impressaoAnterior = useRef<string | null>(null);
    useEffect(() => {
        if (impressaoAnterior.current === null) { impressaoAnterior.current = impressao; return; }
        if (impressaoAnterior.current === impressao) return;
        impressaoAnterior.current = impressao;
        const t = setTimeout(() => { refetch(); }, ATRASO_REBUSCA_MS);
        return () => clearTimeout(t);
    }, [impressao, refetch]);

    // Fallback de turnos para data sem ciclo: os do ciclo vigente hoje. NÃO os
    // `shifts` do App — aquele array é recriado a cada troca de âncora da
    // Escala e derrubaria este memo (e a conta inteira) ao navegar de dia.
    const turnosFallback = useMemo(() => getShiftCycleAt(shiftCycles, hoje)?.shiftsConfig || [], [shiftCycles, hoje]);

    const alertas = useMemo<AlertaPreventivo[]>(() => {
        if (!data) return [];
        return alertasPreventivos({
            employees,
            dailyAllocations: data.daily,
            stopAllocations: data.stop,
            shiftCycles,
            shifts: turnosFallback,
            extraHolidays,
            limiteHorasExtras: generalSettings.max_reinforcement_hours_per_month || 40,
            horasReforcoAdm: generalSettings.admin_reinforcement_hours_default || 8,
            justifications: reinforcementJustifications,
            maintenanceStops,
        }, hoje);
    }, [data, employees, shiftCycles, turnosFallback, extraHolidays, generalSettings, reinforcementJustifications, maintenanceStops, hoje]);

    const { nome, nomeDoAutor } = useMemo(() => {
        const porId = new Map(employees.map(e => [e.id, e]));
        const employeeIdDoUsuario = new Map((sectorUsers || []).map(u => [u.id, u.employeeId]));
        return {
            nome: (id: string) => { const e = porId.get(id); return e ? (e.shortName || e.name) : '—'; },
            nomeDoAutor: (aut: AutorizacaoTrabalhista) => nomeDoAutorizador(aut, porId, employeeIdDoUsuario),
        };
    }, [employees, sectorUsers]);

    if (alertas.length === 0) return null;

    /**
     * 7º dia: o dia em que a sequência chega ao 7º — é onde a escala precisa de
     * ajuste. Interstício: o dia do turno que começa cedo demais. HE: o mês, a
     * partir de hoje (o que já passou não se ajusta mais).
     */
    const diaDoAjuste = (a: AlertaPreventivo): Date => {
        if (a.tipo === 'INTERSTICIO') return new Date(a.data + 'T00:00:00');
        if (a.tipo === 'HORAS_EXTRAS') return new Date((a.data > hoje ? a.data : hoje) + 'T00:00:00');
        const d = new Date(a.data + 'T00:00:00');
        d.setDate(d.getDate() + LIMITE_DIAS_CONSECUTIVOS - 1);
        return d;
    };
    const semAutorizacao = alertas.filter(a => !a.autorizacao).length;

    return (
        <>
            <button
                onClick={() => setAberto(true)}
                className="flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-bold bg-amber-500 text-white border-amber-600 hover:bg-amber-600 transition-colors"
                title={`${alertas.length} não conformidade(s) — 7º dia ou interstício < 11h nos próximos ${DIAS_ALERTA_PREVENTIVO} dias, ou HE acima do limite no mês (${semAutorizacao} sem autorização)`}
            >
                <ShieldAlert size={12} />
                <span className="hidden sm:inline">Conformidade</span>
                <span>{alertas.length}</span>
            </button>

            {aberto && (
                <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-4" onClick={() => setAberto(false)}>
                    <div className="bg-white rounded-xl shadow-xl w-full max-w-xl max-h-[85vh] flex flex-col select-text" onClick={e => e.stopPropagation()}>
                        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                            <h2 className="font-bold text-slate-800 flex items-center gap-2">
                                <ShieldAlert size={18} /> Conformidade — próximos {DIAS_ALERTA_PREVENTIVO} dias
                            </h2>
                            <button onClick={() => setAberto(false)} className="p-1 text-slate-500 hover:bg-slate-100 rounded" title="Fechar"><X size={18} /></button>
                        </div>
                        <p className="px-4 pt-3 text-xs text-slate-500">
                            Quem já está escalado com 7 ou mais dias seguidos (descanso menor que 35h emenda a sequência),
                            quem tem menos de 11h de descanso entre duas jornadas, e quem passa do limite de horas extras no mês.
                            "Abrir registro" leva ao reforço, permuta ou PHTT que gerou a não conformidade (na HE, o que fez o mês
                            passar do limite); "Abrir na escala", à alocação que a gerou.
                        </p>
                        <ul className="overflow-y-auto p-4 space-y-2">
                            {alertas.map(a => {
                                const { periodo, detalhe, autorizacao } = descreverAlerta(a, nomeDoAutor);
                                const cor = autorizacao ? 'text-slate-700 bg-slate-50 border-slate-200' : 'text-red-700 bg-red-50 border-red-200';
                                return (
                                    <li key={a.id} className={`p-2 rounded border flex items-start justify-between gap-2 ${cor}`}>
                                        <div className="text-sm">
                                            <div className="font-bold flex items-center gap-1">
                                                {a.tipo === 'HORAS_EXTRAS' ? <Timer size={16} /> : a.tipo === 'INTERSTICIO' ? <Clock size={16} /> : <CalendarRange size={16} />}
                                                {nome(a.employeeId)} · {a.tipo !== 'SETIMO_DIA' ? `${ROTULO_OCORRENCIA[a.tipo]} · ` : ''}{periodo}
                                            </div>
                                            <div className="text-xs">{detalhe}{autorizacao ? ` — autorizado por ${autorizacao}` : ' — sem autorização'}</div>
                                        </div>
                                        <button
                                            onClick={() => {
                                                setAberto(false);
                                                const o = a.origem;
                                                if (o?.tipo === 'REGISTRO') onAbrirRegistro(a.employeeId, o.recordId, o.data);
                                                else if (o?.tipo === 'ALOCACAO') onAbrirAlocacao(o.alocacao);
                                                else onIrParaDia(diaDoAjuste(a));
                                            }}
                                            className="shrink-0 px-2 py-1 text-xs font-bold bg-white border border-current rounded flex items-center gap-1 hover:opacity-80"
                                            title={a.origem?.tipo === 'REGISTRO'
                                                ? `Abrir o registro de ${a.origem.data.split('-').reverse().join('/')} que gerou a não conformidade`
                                                : a.origem?.tipo === 'ALOCACAO'
                                                    ? `Abrir a alocação de ${a.origem.alocacao.date.split('-').reverse().join('/')} que gerou a não conformidade`
                                                    : 'Origem não identificada: leva a escala até o dia'}>
                                            {a.origem?.tipo === 'REGISTRO'
                                                ? <><FileText size={12} /> Abrir registro</>
                                                : a.origem?.tipo === 'ALOCACAO'
                                                    ? <><ExternalLink size={12} /> Abrir na escala</>
                                                    : <><ExternalLink size={12} /> Ir para o dia</>}
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                </div>
            )}
        </>
    );
};

export default React.memo(LaborComplianceAlert);
