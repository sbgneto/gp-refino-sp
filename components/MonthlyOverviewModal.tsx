import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { DailyAllocation, Employee, ShiftCycle, WorkStationWithConfig, WorkStationConfig } from '../types';
import { MONTHS } from '../data';
import { calculateMonthlyOverviewByGroup } from '../utils/monthlyOverviewUtils';

interface MonthlyOverviewModalProps {
    isOpen: boolean;
    onClose: () => void;
    initialDate: Date;
    employees: Employee[];
    allocations: DailyAllocation[];
    workStations: WorkStationWithConfig[];
    shiftCycles: ShiftCycle[];
    workStationConfigs?: WorkStationConfig[];
    sectorId: string;
}

const ACCENT_BG: Record<string, string> = {
    red: 'bg-red-600',
    emerald: 'bg-emerald-600',
    cyan: 'bg-cyan-700',
    blue: 'bg-blue-600',
    violet: 'bg-violet-600'
};

const ACCENT_BADGE: Record<string, string> = {
    red: 'bg-red-100 text-red-700',
    emerald: 'bg-emerald-100 text-emerald-700',
    cyan: 'bg-cyan-100 text-cyan-800',
    blue: 'bg-blue-100 text-blue-700',
    violet: 'bg-violet-100 text-violet-700'
};

const formatPercent = (value: number) => `${(value * 100).toFixed(1)}%`;

// Cor de fundo do risco: verde (0%) → amarelo (~50%) → vermelho (100%).
const riskBgStyle = (percent: number): React.CSSProperties => {
    const p = Math.max(0, Math.min(1, percent));
    const hue = 120 - 120 * p; // 120 = verde, 0 = vermelho
    return { backgroundColor: `hsl(${hue}, 75%, 82%)` };
};
const isWeekendDate = (dateStr: string) => {
    const date = new Date(`${dateStr}T00:00:00`);
    const day = date.getDay();
    return day === 0 || day === 6;
};

type RowKey = 'start' | 'absents' | 'available' | 'availableReinforcement' | 'training' | 'balance' | 'risk';

const ROW_TOGGLES: Array<{ key: RowKey; label: string }> = [
    { key: 'start', label: 'Início' },
    { key: 'absents', label: 'Ausentes' },
    { key: 'available', label: 'Disponíveis' },
    { key: 'availableReinforcement', label: 'Reforço' },
    { key: 'training', label: 'Treinamento' },
    { key: 'balance', label: 'TOTAL/SOBRA' },
    { key: 'risk', label: 'Risco 1 Falta' }
];

const MonthlyOverviewModal: React.FC<MonthlyOverviewModalProps> = ({
    isOpen,
    onClose,
    initialDate,
    employees,
    allocations,
    workStations,
    shiftCycles,
    workStationConfigs = [],
    sectorId
}) => {
    const [currentMonth, setCurrentMonth] = useState(() => new Date(initialDate));
    const [hover, setHover] = useState<null | {
        top: number;
        left: number;
        maxHeight: number;
        placement: 'above' | 'below';
        label: string;
        items: Array<{ name: string; badge?: string; station?: string | null; stationAtRisk?: boolean; reinforcement?: boolean }>;
        accent: string;
    }>(null);
    const [visibleRows, setVisibleRows] = useState<Record<RowKey, boolean>>({
        start: true,
        absents: true,
        available: true,
        availableReinforcement: true,
        training: true,
        balance: true,
        risk: true
    });
    // Destaque por clique: um grupo inteiro, ou uma métrica em todos os grupos.
    const [highlight, setHighlight] = useState<{ type: 'group'; value: string } | { type: 'metric'; value: RowKey } | null>(null);

    const toggleGroupHighlight = (groupCode: string) =>
        setHighlight(prev => (prev?.type === 'group' && prev.value === groupCode ? null : { type: 'group', value: groupCode }));
    const toggleMetricHighlight = (key: RowKey) =>
        setHighlight(prev => (prev?.type === 'metric' && prev.value === key ? null : { type: 'metric', value: key }));

    const isRowHighlighted = (groupCode: string, key: RowKey) => {
        if (!highlight) return false;
        return highlight.type === 'group' ? highlight.value === groupCode : highlight.value === key;
    };
    // Fundo da linha: destacada fica amarela por inteiro; as demais esmaecem.
    const HIGHLIGHT_BG = 'bg-yellow-200';
    const rowClass = (groupCode: string, key: RowKey, baseBg = '') => {
        if (!highlight) return baseBg;
        return isRowHighlighted(groupCode, key)
            ? HIGHLIGHT_BG
            : `${baseBg} opacity-40`;
    };
    // Fundo da célula-rótulo fixa (precisa de cor sólida por ser sticky).
    const labelBg = (groupCode: string, key: RowKey, base: string) =>
        isRowHighlighted(groupCode, key) ? HIGHLIGHT_BG : base;

    useEffect(() => {
        if (!isOpen) return;
        setCurrentMonth(new Date(initialDate));
    }, [isOpen, initialDate]);

    const overview = useMemo(() => calculateMonthlyOverviewByGroup({
        monthDate: currentMonth,
        employees,
        allocations,
        workStations,
        shiftCycles,
        workStationConfigs,
        sectorId
    }), [currentMonth, employees, allocations, workStations, shiftCycles, workStationConfigs, sectorId]);

    const monthLabel = `${MONTHS[overview.month]} de ${overview.year}`;

    const getWorkingDays = (groupDays: typeof overview.groups[number]['days']) => groupDays.filter(day => !day.isDayOff);
    const sumField = (groupDays: typeof overview.groups[number]['days'], field: 'absents' | 'availableReinforcement' | 'training' | 'totalBalance') =>
        getWorkingDays(groupDays).reduce((acc, day) => acc + day[field], 0);
    const avgRisk = (groupDays: typeof overview.groups[number]['days']) => {
        const workingDays = getWorkingDays(groupDays);
        if (workingDays.length === 0) return null;
        const total = workingDays.reduce((acc, day) => acc + day.riskPercent, 0);
        return total / workingDays.length;
    };

    const showHover = (e: React.MouseEvent, label: string, items: Array<{ name: string; badge?: string; station?: string | null; stationAtRisk?: boolean; reinforcement?: boolean }>, accent: string) => {
        if (items.length === 0) return;
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom - 12;
        const spaceAbove = rect.top - 12;
        // Abre para o lado com mais espaço, para caber sem cortar a lista.
        const below = spaceBelow >= spaceAbove;
        setHover({
            label,
            items,
            accent,
            left: Math.max(8, Math.min(rect.left, window.innerWidth - 250)),
            top: below ? rect.bottom + 6 : rect.top - 6,
            maxHeight: Math.max(below ? spaceBelow : spaceAbove, 220),
            placement: below ? 'below' : 'above'
        });
    };

    // Renderiza uma célula de contagem com popover de lista de empregados no hover.
    const renderListCell = (
        day: typeof overview.groups[number]['days'][number],
        idKey: string,
        count: number,
        items: Array<{ name: string; badge?: string; station?: string | null; stationAtRisk?: boolean; reinforcement?: boolean }>,
        label: string,
        accent: string
    ) => {
        const interactive = !day.isDayOff && items.length > 0;
        return (
            <td
                key={idKey}
                className={`border border-slate-300 px-1 py-0.5 text-center text-slate-700 ${isWeekendDate(day.date) ? 'bg-amber-50/50' : ''} ${interactive ? 'cursor-help hover:bg-sky-100' : ''}`}
                onMouseEnter={interactive ? (e) => showHover(e, label, items, accent) : undefined}
                onMouseLeave={interactive ? () => setHover(null) : undefined}
            >
                {day.isDayOff ? '' : count}
            </td>
        );
    };

    if (!isOpen) return null;

    return (
        <div
            className="fixed inset-0 z-[120] bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-2 md:p-4"
            onClick={onClose}
        >
            <div
                className="w-full max-w-[98vw] max-h-[95vh] bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="sticky top-0 z-20 bg-slate-50 border-b border-slate-200 px-3 md:px-5 py-2">
                    <div className="flex items-center gap-3">
                        <div className="flex items-center gap-2 min-w-0 shrink-0">
                            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center">
                                <Search size={16} />
                            </div>
                            <div className="min-w-0">
                                <p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold leading-tight">Visão geral - mensal</p>
                                <h2 className="text-sm md:text-base font-black text-slate-800 truncate leading-tight">{monthLabel}</h2>
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-center gap-1.5 flex-1 min-w-0">
                            {ROW_TOGGLES.map(toggle => (
                                <label
                                    key={toggle.key}
                                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] font-semibold text-slate-700"
                                >
                                    <input
                                        type="checkbox"
                                        checked={visibleRows[toggle.key]}
                                        onChange={() => setVisibleRows(prev => ({ ...prev, [toggle.key]: !prev[toggle.key] }))}
                                        className="accent-blue-600"
                                    />
                                    <span>{toggle.label}</span>
                                </label>
                            ))}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                            <button
                                onClick={() => setCurrentMonth(prev => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))}
                                className="p-2 rounded-lg text-slate-600 hover:bg-white border border-transparent hover:border-slate-200"
                                title="Mês anterior"
                            >
                                <ChevronLeft size={18} />
                            </button>
                            <button
                                onClick={() => setCurrentMonth(prev => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))}
                                className="p-2 rounded-lg text-slate-600 hover:bg-white border border-transparent hover:border-slate-200"
                                title="Próximo mês"
                            >
                                <ChevronRight size={18} />
                            </button>
                            <button
                                onClick={onClose}
                                className="p-2 rounded-lg text-slate-600 hover:bg-red-50 hover:text-red-600"
                                title="Fechar"
                            >
                                <X size={18} />
                            </button>
                        </div>
                    </div>
                </div>

                <div className="overflow-auto max-h-[calc(95vh-64px)] bg-slate-50">
                    <table className="border-collapse min-w-[1400px] w-full text-[11px]">
                        <thead className="bg-slate-100">
                            <tr className="sticky top-0 z-20">
                                <th className="sticky top-0 left-0 z-40 bg-slate-200 border border-slate-300 text-left px-2 py-2 min-w-[190px]">Métrica / Grupo</th>
                                <th className="sticky top-0 z-30 border border-slate-300 bg-slate-200 px-1 py-1 font-black text-slate-700 text-center min-w-[64px]">Σ</th>
                                {overview.monthDays.map(day => (
                                    <th key={`d-${day.date}`} className={`sticky top-0 z-30 border border-slate-300 px-1 py-1 font-black text-slate-700 text-center ${day.isWeekend ? 'bg-amber-100' : 'bg-slate-100'}`}>
                                        {day.dayNumber}
                                    </th>
                                ))}
                            </tr>
                            <tr className="sticky top-[34px] z-20">
                                <th className="sticky top-[34px] left-0 z-40 bg-slate-200 border border-slate-300 text-left px-2 py-1">Dia da Semana</th>
                                <th className="sticky top-[34px] z-30 border border-slate-300 bg-slate-200 px-1 py-1 text-slate-600 font-bold text-center">Tot/Méd</th>
                                {overview.monthDays.map(day => (
                                    <th key={`w-${day.date}`} className={`sticky top-[34px] z-30 border border-slate-300 px-1 py-1 text-slate-600 font-bold text-center ${day.isWeekend ? 'bg-amber-100' : 'bg-slate-100'}`}>
                                        {day.weekdayInitial}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {overview.groups.map(group => (
                                <React.Fragment key={group.groupCode}>
                                    {visibleRows.start && (
                                    <tr className={rowClass(group.groupCode, 'start', 'bg-slate-100')}>
                                        <td
                                            className={`sticky left-0 z-10 ${labelBg(group.groupCode, 'start', 'bg-slate-100')} border border-slate-300 px-2 py-0.5 font-black text-slate-800 cursor-pointer select-none hover:text-[#007f3f]`}
                                            onClick={() => toggleGroupHighlight(group.groupCode)}
                                            title="Clique para destacar este grupo"
                                        >
                                            {`GRUPO ${group.groupCode.replace('G', '')}`}
                                        </td>
                                        <td className="border border-slate-300 px-1 py-0.5 text-center font-bold text-slate-700">-</td>
                                        {group.days.map(day => (
                                            <td key={`${group.groupCode}-start-${day.date}`} className={`border border-slate-300 px-1 py-0.5 text-center font-bold text-slate-700 ${isWeekendDate(day.date) ? 'bg-amber-50/70' : ''}`}>
                                                {day.isDayOff ? 'F' : (day.shiftStartTime === '-' ? '-' : day.shiftStartTime.split(':')[0])}
                                            </td>
                                        ))}
                                    </tr>
                                    )}

                                    {visibleRows.absents && (
                                    <tr className={rowClass(group.groupCode, 'absents')}>
                                        <td className={`sticky left-0 z-10 ${labelBg(group.groupCode, 'absents', 'bg-white')} border border-slate-300 px-2 py-0.5 font-semibold text-red-700 cursor-pointer select-none hover:underline`} onClick={() => toggleMetricHighlight('absents')} title="Clique para destacar esta métrica em todos os grupos">Ausentes</td>
                                        <td className="border border-slate-300 px-1 py-0.5 text-center font-semibold text-slate-700">{sumField(group.days, 'absents')}</td>
                                        {group.days.map(day => renderListCell(
                                            day,
                                            `${group.groupCode}-abs-${day.date}`,
                                            day.absents,
                                            day.absentNames.map(a => ({ name: a.name, badge: a.reason })),
                                            `Ausentes · Dia ${day.dayNumber} · Grupo ${group.groupCode.replace('G', '')}`,
                                            'red'
                                        ))}
                                    </tr>
                                    )}

                                    {visibleRows.available && (
                                    <tr className={rowClass(group.groupCode, 'available', 'bg-emerald-50/50')}>
                                        <td className={`sticky left-0 z-10 ${labelBg(group.groupCode, 'available', 'bg-emerald-50')} border border-slate-300 px-2 py-0.5 font-semibold text-emerald-700 cursor-pointer select-none hover:underline`} onClick={() => toggleMetricHighlight('available')} title="Clique para destacar esta métrica em todos os grupos">Disponíveis</td>
                                        <td className="border border-slate-300 px-1 py-0.5 text-center font-semibold text-slate-700">-</td>
                                        {group.days.map(day => renderListCell(
                                            day,
                                            `${group.groupCode}-ava-${day.date}`,
                                            day.available,
                                            day.availableNames.map(a => ({
                                                name: a.name,
                                                station: a.station,
                                                stationAtRisk: a.atRisk,
                                                reinforcement: a.reinforcement,
                                                badge: a.station === null ? 'extra' : undefined
                                            })),
                                            `Disponíveis · Dia ${day.dayNumber} · Grupo ${group.groupCode.replace('G', '')}`,
                                            'emerald'
                                        ))}
                                    </tr>
                                    )}

                                    {visibleRows.availableReinforcement && (
                                    <tr className={rowClass(group.groupCode, 'availableReinforcement', 'bg-cyan-50/60')}>
                                        <td className={`sticky left-0 z-10 ${labelBg(group.groupCode, 'availableReinforcement', 'bg-cyan-50')} border border-slate-300 px-2 py-0.5 font-semibold text-cyan-800 cursor-pointer select-none hover:underline`} onClick={() => toggleMetricHighlight('availableReinforcement')} title="Clique para destacar esta métrica em todos os grupos">Reforço</td>
                                        <td className="border border-slate-300 px-1 py-0.5 text-center font-semibold text-slate-700">{sumField(group.days, 'availableReinforcement')}</td>
                                        {group.days.map(day => renderListCell(
                                            day,
                                            `${group.groupCode}-avr-${day.date}`,
                                            day.availableReinforcement,
                                            day.availableReinforcementNames.map(name => ({ name })),
                                            `Reforço · Dia ${day.dayNumber} · Grupo ${group.groupCode.replace('G', '')}`,
                                            'cyan'
                                        ))}
                                    </tr>
                                    )}

                                    {visibleRows.training && (
                                    <tr className={rowClass(group.groupCode, 'training')}>
                                        <td className={`sticky left-0 z-10 ${labelBg(group.groupCode, 'training', 'bg-white')} border border-slate-300 px-2 py-0.5 font-semibold text-blue-700 cursor-pointer select-none hover:underline`} onClick={() => toggleMetricHighlight('training')} title="Clique para destacar esta métrica em todos os grupos">Treinamento</td>
                                        <td className="border border-slate-300 px-1 py-0.5 text-center font-semibold text-slate-700">{sumField(group.days, 'training')}</td>
                                        {group.days.map(day => renderListCell(
                                            day,
                                            `${group.groupCode}-tra-${day.date}`,
                                            day.training,
                                            day.trainingNames.map(name => ({ name })),
                                            `Treinamento · Dia ${day.dayNumber} · Grupo ${group.groupCode.replace('G', '')}`,
                                            'blue'
                                        ))}
                                    </tr>
                                    )}

                                    {visibleRows.balance && (
                                    <tr className={rowClass(group.groupCode, 'balance', 'bg-amber-50/40')}>
                                        <td className={`sticky left-0 z-10 ${labelBg(group.groupCode, 'balance', 'bg-amber-50')} border border-slate-300 px-2 py-0.5 font-semibold text-amber-800 cursor-pointer select-none hover:underline`} onClick={() => toggleMetricHighlight('balance')} title="Clique para destacar esta métrica em todos os grupos">TOTAL/SOBRA</td>
                                        <td className={`border border-slate-300 px-1 py-0.5 text-center font-semibold ${sumField(group.days, 'totalBalance') < 0 ? 'text-red-600' : 'text-slate-700'}`}>
                                            {sumField(group.days, 'totalBalance') > 0 ? `+${sumField(group.days, 'totalBalance')}` : sumField(group.days, 'totalBalance')}
                                        </td>
                                        {group.days.map(day => (
                                            <td
                                                key={`${group.groupCode}-bal-${day.date}`}
                                                className={`border border-slate-300 px-1 py-0.5 text-center font-bold ${day.totalBalance < 0 ? 'text-red-600' : 'text-slate-800'} ${isWeekendDate(day.date) ? 'bg-amber-50/50' : ''}`}
                                            >
                                                {day.isDayOff ? '' : (day.totalBalance > 0 ? `+${day.totalBalance}` : day.totalBalance)}
                                            </td>
                                        ))}
                                    </tr>
                                    )}

                                    {visibleRows.risk && (
                                    <tr className={rowClass(group.groupCode, 'risk', 'bg-violet-50/60')}>
                                        <td className={`sticky left-0 z-10 ${labelBg(group.groupCode, 'risk', 'bg-violet-50')} border border-slate-300 px-2 py-0.5 font-semibold text-violet-800 cursor-pointer select-none hover:underline`} onClick={() => toggleMetricHighlight('risk')} title="Clique para destacar esta métrica em todos os grupos">Risco 1 Falta</td>
                                        <td className="border border-slate-300 px-1 py-0.5 text-center font-semibold text-slate-700">{avgRisk(group.days) === null ? '-' : formatPercent(avgRisk(group.days) || 0)}</td>
                                        {group.days.map(day => {
                                            const riskInteractive = !day.isDayOff && day.riskDetails.length > 0;
                                            const riskItems = day.riskDetails.map(d => ({
                                                name: d.station,
                                                station: d.employee ?? undefined,
                                                badge: d.reason === 'empty'
                                                    ? (d.count > 1 ? `sem alocação ×${d.count}` : 'sem alocação')
                                                    : '1 falta'
                                            }));
                                            return (
                                                <td
                                                    key={`${group.groupCode}-risk-${day.date}`}
                                                    className={`border border-slate-300 px-1 py-0.5 text-center font-semibold text-slate-800 ${day.isDayOff && isWeekendDate(day.date) ? 'bg-amber-50/50' : ''} ${riskInteractive ? 'cursor-help' : ''}`}
                                                    style={day.isDayOff ? undefined : riskBgStyle(day.riskPercent)}
                                                    onMouseEnter={riskInteractive ? (e) => showHover(e, `Postos em risco · Dia ${day.dayNumber} · Grupo ${group.groupCode.replace('G', '')}`, riskItems, 'violet') : undefined}
                                                    onMouseLeave={riskInteractive ? () => setHover(null) : undefined}
                                                >
                                                    {day.isDayOff ? '' : `${(day.riskPercent * 100).toFixed(1)}%`}
                                                </td>
                                            );
                                        })}
                                    </tr>
                                    )}
                                </React.Fragment>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            {hover && (
                <div
                    className="fixed z-[130] w-[230px] overflow-auto rounded-lg border border-slate-200 bg-white shadow-2xl text-[11px] pointer-events-none"
                    style={{
                        left: hover.left,
                        top: hover.top,
                        maxHeight: hover.maxHeight,
                        transform: hover.placement === 'above' ? 'translateY(-100%)' : undefined
                    }}
                >
                    <div className={`px-2.5 py-1.5 font-bold text-white text-[10px] uppercase tracking-wide sticky top-0 ${ACCENT_BG[hover.accent] || 'bg-slate-600'}`}>
                        {hover.label} · {hover.items.length}
                    </div>
                    <ul className="py-1">
                        {hover.items.map((item, idx) => {
                            // Divisor entre alocados (com posto) e extras (sem posto).
                            const prev = hover.items[idx - 1];
                            const showDivider = item.station === null && idx > 0 && prev.station !== null && prev.station !== undefined;
                            return (
                                <React.Fragment key={`${item.name}-${idx}`}>
                                    {showDivider && (
                                        <li className="mt-1 mb-1 border-t border-dashed border-slate-300 px-2.5 pt-1">
                                            <span className="text-[8px] font-bold uppercase tracking-wide text-slate-400">Extras</span>
                                        </li>
                                    )}
                                    <li className="px-2.5 py-0.5 text-slate-700 flex items-center gap-1.5">
                                        <span className="text-slate-400 font-mono text-[9px] w-4 text-right shrink-0">{idx + 1}</span>
                                        <span className="truncate flex-1">{item.name}</span>
                                        {item.reinforcement && (
                                            <span
                                                title="Reforçando neste grupo"
                                                className="shrink-0 px-1.5 py-0.5 rounded text-[8px] font-black bg-amber-100 text-amber-700"
                                            >
                                                $
                                            </span>
                                        )}
                                        {item.station && (
                                            <span
                                                title={item.stationAtRisk ? 'Posto sem cobertura reserva (risco 1 falta)' : undefined}
                                                className={`shrink-0 max-w-[110px] truncate px-1.5 py-0.5 rounded text-[8px] font-bold uppercase tracking-wide ${item.stationAtRisk ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-600'}`}
                                            >
                                                {item.station}
                                            </span>
                                        )}
                                        {item.badge && (
                                            <span className={`shrink-0 px-1.5 py-0.5 rounded text-[8px] font-bold uppercase tracking-wide ${ACCENT_BADGE[hover.accent] || 'bg-slate-100 text-slate-600'}`}>
                                                {item.badge}
                                            </span>
                                        )}
                                    </li>
                                </React.Fragment>
                            );
                        })}
                    </ul>
                </div>
            )}
        </div>
    );
};

export default MonthlyOverviewModal;
