
import React, { useState, useMemo, useEffect } from 'react';
import { Employee, WorkStation, DailyAllocation, ShiftConfig, ReinforcementJustification, GeneralSettings } from '../types';
import { getRangeLabel, isDateInRange, toLocalISOString, getTodayLocal, addDays, parseDateStr, formatDate } from '../utils/dateUtils';
import { getExperienceYears, getPhttVigente } from '../utils/scheduleUtils';
import { getProficiencyLevel, PROFICIENCY_INFO } from '../utils/proficiency';
import { calculateTrainingProgress, calculateEmployeeKnowledgeStats } from '../utils/trainingUtils';
import { GraduationCap, BarChart3 } from 'lucide-react';
import EmployeeIdentifiers from './EmployeeIdentifiers';
import { supabase } from '../supabase';
import { getSectorSystemIds } from '../data';

interface EmployeeTooltipProps {
    employee: Employee;
    date: Date;
    children: React.ReactNode;
    stations: WorkStation[];
    direction?: 'top' | 'bottom';
    enabled?: boolean; // Nova propriedade
    allocations?: DailyAllocation[];
    shifts?: ShiftConfig[];
    inline?: boolean;
    /** Origem das horas de ADM (treinamento e dias ADM do gráfico de postos). Sem ela, usa o padrão de 8h. */
    generalSettings?: GeneralSettings;
    /** Feriados do setor: dia sem expediente no ADM nos "Postos mais operados", como na grade. */
    extraHolidays?: { day: number; month: number; name: string }[];
    /**
     * Mostra o nível de proficiência (VO, VS…) em cada conhecimento. Só para
     * quem vê o Mapa de Proficiência (VIEW_PROFICIENCY_MAP): o nível é
     * avaliação da gerência, confidencial pelo padrão.
     */
    mostrarProficiencia?: boolean;
}

const EmployeeTooltip: React.FC<EmployeeTooltipProps> = React.memo(({
    employee,
    date,
    children,
    stations,
    direction: initialDirection = 'top',
    enabled = true,
    allocations = [],
    shifts = [],
    inline = false,
    generalSettings,
    extraHolidays,
    mostrarProficiencia = false,
}) => {
    const [isVisible, setIsVisible] = useState(false);
    const [direction, setDirection] = useState<'top' | 'bottom'>(initialDirection);
    const containerRef = React.useRef<HTMLDivElement>(null);
    const tooltipRef = React.useRef<HTMLDivElement>(null);
    const [windowAllocations, setWindowAllocations] = useState<DailyAllocation[]>([]);
    const [windowAllocationsLoaded, setWindowAllocationsLoaded] = useState(false);
    const [tooltipFixedStyle, setTooltipFixedStyle] = useState<React.CSSProperties>({ position: 'fixed', left: -9999, top: 0 });
    const [arrowOffset, setArrowOffset] = useState<number>(144);

    useEffect(() => {
        if (isVisible && containerRef.current && tooltipRef.current) {
            const containerRect = containerRef.current.getBoundingClientRect();
            const tooltipRect = tooltipRef.current.getBoundingClientRect();
            const TOOLTIP_WIDTH = 288; // w-72
            const MARGIN = 8;
            const GAP = 8;

            // Vertical direction
            let vertDir: 'top' | 'bottom' = initialDirection;
            if (initialDirection === 'top' && containerRect.top < tooltipRect.height + 20) {
                vertDir = 'bottom';
            } else if (initialDirection === 'bottom' && window.innerHeight - containerRect.bottom < tooltipRect.height + 20) {
                vertDir = 'top';
            }
            setDirection(vertDir);

            // Horizontal: center on container, clamp to viewport edges
            const idealLeft = containerRect.left + containerRect.width / 2 - TOOLTIP_WIDTH / 2;
            const clampedLeft = Math.max(MARGIN, Math.min(idealLeft, window.innerWidth - TOOLTIP_WIDTH - MARGIN));

            // Arrow offset within tooltip (points to container center)
            const arrowCenter = containerRect.left + containerRect.width / 2;
            setArrowOffset(Math.max(12, Math.min(arrowCenter - clampedLeft, TOOLTIP_WIDTH - 12)));

            // Apply fixed position
            const newStyle: React.CSSProperties = { position: 'fixed', left: clampedLeft };
            if (vertDir === 'top') {
                newStyle.bottom = window.innerHeight - containerRect.top + GAP;
            } else {
                newStyle.top = containerRect.bottom + GAP;
            }
            setTooltipFixedStyle(newStyle);
        }
    }, [isVisible, initialDirection]);

    // Esconde o tooltip no scroll (evita exibição fora de lugar, já que a posição
    // é fixa) e ao iniciar um arraste.
    //
    // O dragstart é ouvido na janela em fase de captura, não no container: nas
    // linhas de posto o elemento arrastável é o PAI deste componente, então um
    // handler local nunca veria o evento. Na janela funciona nos dois
    // aninhamentos, e a captura garante que o tooltip suma antes de qualquer
    // handler do arraste. Sem isto ele fica flutuando sobre a grade, porque
    // durante um arraste HTML5 o navegador captura o ponteiro e o mouseleave
    // não dispara.
    useEffect(() => {
        if (!isVisible) return;
        const hide = () => setIsVisible(false);
        window.addEventListener('scroll', hide, true);
        window.addEventListener('dragstart', hide, true);
        return () => {
            window.removeEventListener('scroll', hide, true);
            window.removeEventListener('dragstart', hide, true);
        };
    }, [isVisible]);

    const [justifications, setJustifications] = useState<ReinforcementJustification[]>([]);
    const dateStr = toLocalISOString(date);
    const todayStr = getTodayLocal();

    // Janela de 365 dias que termina no dia sobre o qual o usuário está passando o mouse.
    // Em datas futuras a janela inclui as alocações já programadas — vira projeção, sinalizada em laranja.
    const windowEndStr = dateStr;
    const windowStartStr = addDays(windowEndStr, -364);
    const isProjectedWindow = windowEndStr > todayStr;

    const daysInWindow = useMemo(() => {
        const days: Date[] = [];
        const end = parseDateStr(windowEndStr);
        const start = parseDateStr(windowStartStr);
        if (!end || !start) return days;

        const current = new Date(start);
        while (current <= end) {
            days.push(new Date(current));
            current.setDate(current.getDate() + 1);
        }

        return days;
    }, [windowEndStr, windowStartStr]);

    useEffect(() => {
        const fetchJustifications = async () => {
            if (employee.sectorId) {
                const { data } = await supabase
                    .from('reinforcement_justifications')
                    .select('*')
                    .eq('sector_id', employee.sectorId);
                if (data) setJustifications(data);
            }
        };
        if (isVisible) fetchJustifications();
    }, [isVisible, employee.sectorId]);

    useEffect(() => {
        if (!isVisible || !employee.sectorId || !employee.id) return;
        let cancelled = false;

        const fetchWindowAllocations = async () => {
            const pageSize = 1000;
            let from = 0;
            let hasMore = true;
            const allRows: any[] = [];

            while (hasMore && !cancelled) {
                const { data, error } = await supabase
                    .from('daily_allocations')
                    .select('id, sector_id, date, shift_name, station_id, employee_id, status, position, details, created_at')
                    .eq('sector_id', employee.sectorId)
                    .eq('employee_id', employee.id)
                    .gte('date', windowStartStr)
                    .lte('date', windowEndStr)
                    .in('status', ['NORMAL', 'EXTRA', 'PERMUTA'])
                    .order('date', { ascending: true })
                    .range(from, from + pageSize - 1);

                if (error) {
                    console.error('Erro ao buscar alocações do tooltip (janela de 365 dias):', error);
                    return;
                }

                const rows = data || [];
                allRows.push(...rows);
                hasMore = rows.length === pageSize;
                from += pageSize;
            }

            if (cancelled) return;

            const mapped: DailyAllocation[] = allRows.map((a: any) => ({
                id: a.id,
                sectorId: a.sector_id,
                date: a.date ? String(a.date).split('T')[0].split(' ')[0] : '',
                shiftId: a.shift_name || '',
                stationId: a.station_id,
                employeeId: a.employee_id,
                status: a.status,
                position: a.position,
                details: a.details,
                createdAt: a.created_at
            }));

            setWindowAllocations(mapped);
            setWindowAllocationsLoaded(true);
        };

        setWindowAllocationsLoaded(false);
        fetchWindowAllocations();
        return () => {
            cancelled = true;
        };
    }, [isVisible, employee.id, employee.sectorId, windowStartStr, windowEndStr]);

    // Fetch dedicado de alocações de treinamento do empregado (histórico completo)
    const [fullTrainingAllocs, setFullTrainingAllocs] = useState<DailyAllocation[]>([]);
    const [fullTrainingAllocsLoaded, setFullTrainingAllocsLoaded] = useState(false);

    useEffect(() => {
        const trainingRecords = (employee.history?.records || []).filter(r => r.type === 'TREINAMENTO');
        // Não buscar se: tooltip escondido, sem setor/id, sem treinamentos, ou já carregado
        if (!isVisible || !employee.sectorId || !employee.id || trainingRecords.length === 0 || fullTrainingAllocsLoaded) return;
        let cancelled = false;
        const fetchFullTrainingAllocs = async () => {
            const sysIds = getSectorSystemIds(employee.sectorId);
            const minStart = trainingRecords.reduce((min, r) => r.startDate < min ? r.startDate : min, todayStr);
            const futureEnd = new Date();
            futureEnd.setFullYear(futureEnd.getFullYear() + 2);
            const endStr = toLocalISOString(futureEnd);
            const { data, error } = await supabase
                .from('daily_allocations')
                .select('id, sector_id, date, shift_name, station_id, employee_id, status, position, details, created_at')
                .eq('employee_id', employee.id)
                .in('station_id', [sysIds.STATION_TRAINING, sysIds.STATION_ADM_TRAINING])
                .gte('date', minStart)
                .lte('date', endStr)
                .order('date', { ascending: true });
            if (cancelled || error) return;
            const mapped: DailyAllocation[] = (data || []).map((a: any) => ({
                id: a.id,
                sectorId: a.sector_id,
                date: a.date ? String(a.date).split('T')[0].split(' ')[0] : '',
                shiftId: a.shift_name || '',
                stationId: a.station_id,
                employeeId: a.employee_id,
                status: a.status,
                position: a.position,
                details: a.details,
                createdAt: a.created_at,
            }));
            if (!cancelled) {
                setFullTrainingAllocs(mapped);
                setFullTrainingAllocsLoaded(true);
            }
        };
        fetchFullTrainingAllocs();
        return () => { cancelled = true; };
    }, [isVisible, employee.id, employee.sectorId, fullTrainingAllocsLoaded, todayStr]);

    // Obter Registros Ativos
    const activeRecords = employee.history.records.filter(r =>
        r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr)
    );

    const activeAbsences = [
        ...employee.history.records.filter(r => {
            // Lógica Consolidada de Férias
            if (r.type === 'AUSENCIA' && r.value === 'FÉRIAS') {
                const isInRange = r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr);
                return isInRange;
            }
            return false;
        }).map(r => {
            let diffDays = 0;
            if (r.startDate && r.endDate) {
                const start = new Date(r.startDate);
                const end = new Date(r.endDate);
                const diffTime = Math.abs(end.getTime() - start.getTime());
                diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
            }
            return { type: 'FÉRIAS', value: `${diffDays} dias`, range: getRangeLabel(r.startDate, r.endDate), comment: r.comment || '' };
        }),

        ...employee.history.absences.filter(a => {
            return a.dateStart <= dateStr && a.dateEnd >= dateStr;
        }).map(a => ({ type: 'AUSÊNCIA', value: a.reason, range: getRangeLabel(a.dateStart, a.dateEnd), comment: '' }))
    ];

    // Lógica de Grupos
    const allPhts = employee.history.records
        .filter(r => r.type === 'PHT' && r.startDate <= dateStr)
        .sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime());
    const pht = allPhts.find(r => !r.endDate || r.endDate >= dateStr); // PHT ativo na data
    const phtt = getPhttVigente(employee.history.records, dateStr);

    // Reforços para este dia específico
    const reforcos = employee.history.records.filter(r => {
        if (r.type !== 'REFORCO' || r.startDate !== dateStr) return false;
        return true;
    });

    const knowledge = activeRecords.filter(r => r.type === 'CONHECIMENTO');
    const assignments = activeRecords.filter(r => r.type === 'ATRIBUICAO');
    const otherAbsences = activeRecords.filter(r => ['FALTA', 'LICENCA', 'AUSENCIA'].includes(r.type) && r.value !== 'FÉRIAS');

    // Calcular progresso de treinamento (usa alocações completas quando disponíveis).
    // O progresso é contextual ao dia sob o cursor; em datas futuras, o trecho que ainda não
    // foi realizado (de hoje até o dia sob o cursor) é destacado em laranja.
    const admTrainingHours = generalSettings?.admin_reinforcement_hours_default || 8;

    const activeTrainings = useMemo(() => {
        // Só calcula sob hover. A grade da Escala Diária monta um tooltip por
        // funcionário (98 no maior setor), e calculateTrainingProgress varre as
        // alocações de cada um — fazer isso sem o tooltip aberto era o maior
        // custo de CPU da view. Os efeitos abaixo já seguiam esta regra.
        if (!isVisible) return [];

        const allocs = fullTrainingAllocsLoaded ? fullTrainingAllocs : allocations;
        const allTrainings = calculateTrainingProgress(employee, allocs, shifts, stations, dateStr, admTrainingHours);

        const realizedByTraining = new Map<string, { hours: number; percentage: number }>();
        if (isProjectedWindow) {
            calculateTrainingProgress(employee, allocs, shifts, stations, todayStr, admTrainingHours)
                .forEach(t => realizedByTraining.set(t.id, { hours: t.hoursCompleted, percentage: t.percentageCompleted }));
        }

        return allTrainings
            .filter(t => t.isActive && t.startDate <= todayStr && (!t.endDate || t.endDate >= todayStr))
            .map(t => {
                const realized = isProjectedWindow ? realizedByTraining.get(t.id) : undefined;
                const realizedHours = Math.min(realized?.hours ?? t.hoursCompleted, t.hoursCompleted);
                const realizedPercentage = Math.min(realized?.percentage ?? t.percentageCompleted, t.percentageCompleted);
                return {
                    ...t,
                    realizedHours,
                    realizedPercentage,
                    projectedHours: t.hoursCompleted - realizedHours,
                    projectedPercentage: t.percentageCompleted - realizedPercentage,
                };
            });
    }, [isVisible, employee, allocations, fullTrainingAllocs, fullTrainingAllocsLoaded, shifts, stations, dateStr, todayStr, isProjectedWindow, admTrainingHours]);

    // Calcular postos mais operados (top 5 por horas) com a mesma regra do Monitoramento de Conhecimentos
    // e janela de 365 dias encerrada no dia sob o cursor.
    const topStations = useMemo(() => {
        // Mesma razão de activeTrainings: calcular só com o tooltip aberto.
        if (!isVisible) return [];
        if (!allocations || allocations.length === 0 || !shifts || shifts.length === 0) return [];

        const allocationsInWindow = windowAllocationsLoaded
            ? windowAllocations
            : allocations.filter(a => a.employeeId === employee.id && a.date >= windowStartStr && a.date <= windowEndStr);

        const stationStats = calculateEmployeeKnowledgeStats(
            employee,
            allocationsInWindow,
            stations,
            shifts,
            generalSettings,
            daysInWindow,
            windowEndStr,
            extraHolidays
        );

        // Em janela futura, recalcula até hoje para separar o realizado (azul) do previsto (laranja).
        const realizedHoursByStation = new Map<string, number>();
        if (isProjectedWindow) {
            const realizedDays = daysInWindow.filter(d => toLocalISOString(d) <= todayStr);
            calculateEmployeeKnowledgeStats(
                employee,
                allocationsInWindow,
                stations,
                shifts,
                generalSettings,
                realizedDays,
                todayStr,
                extraHolidays
            ).forEach(s => realizedHoursByStation.set(s.station.id, s.hours));
        }

        return stationStats
            .map(s => {
                const realizedHours = isProjectedWindow
                    ? Math.min(realizedHoursByStation.get(s.station.id) ?? 0, s.hours)
                    : s.hours;
                return {
                    stationId: s.station.id,
                    stationName: s.station.name,
                    hours: s.hours,
                    realizedHours,
                    projectedHours: s.hours - realizedHours,
                    count: s.count,
                };
            })
            .filter(s => s.hours > 0)
            .sort((a, b) => b.hours - a.hours)
            .slice(0, 5);
            }, [isVisible, employee, allocations, shifts, stations, daysInWindow, windowStartStr, windowEndStr, windowAllocations, windowAllocationsLoaded, isProjectedWindow, todayStr, generalSettings, extraHolidays]);

    const maxStationHours = topStations.length > 0 ? topStations[0].hours : 0;

    const stationsWindowLabel = windowEndStr === todayStr
        ? '(Últimos 365 dias)'
        : isProjectedWindow
            ? `(Previsto até ${formatDate(windowEndStr)})`
            : `(365 dias até ${formatDate(windowEndStr)})`;

    // Classes CSS baseadas na direção
    // Lógica da seta: 
    // Se o tooltip estiver no TOPO, a seta aponta para BAIXO (border-top tem cor)
    // Se o tooltip estiver na BASE, a seta aponta para CIMA (border-bottom tem cor)
    const arrowPosition = direction === 'top'
        ? 'top-full border-t-white border-b-transparent border-x-transparent'
        : 'bottom-full border-b-white border-t-transparent border-x-transparent';

    return (
        <div
            ref={containerRef}
            className={`relative ${inline ? 'inline-flex' : 'w-full'}`}
            onMouseEnter={() => enabled && setIsVisible(true)}
            onMouseLeave={() => setIsVisible(false)}
        >
            {children}
            {isVisible && enabled && (
                <div
                    ref={tooltipRef}
                    // Marca para o DailySchedule esconder este painel de forma
                    // síncrona no dragstart — ver handleDragStart.
                    data-employee-tooltip
                    className="w-72 bg-white text-slate-900 text-xs rounded border border-slate-200 shadow-[0_8px_30px_rgb(0,0,0,0.12)] p-3 pointer-events-none"
                    style={{ zIndex: 9999, ...tooltipFixedStyle }}
                >
                    <div className="flex items-center gap-3 border-b border-slate-100 pb-2 mb-2">
                        <div
                            className="w-12 h-12 rounded-full bg-gradient-to-br from-blue-500 to-blue-700 flex items-center justify-center text-white font-bold text-lg border-2 border-slate-200 shadow-sm"
                        >
                            {employee.shortName.substring(0, 2).toUpperCase()}
                        </div>
                        <div className="flex-1 min-w-0">
                            <div className="font-bold text-sm">{employee.shortName}</div>
                            <EmployeeIdentifiers matricula={employee.matricula} chave={employee.key} className="text-[10px] mt-0.5 flex-wrap" />
                        </div>
                    </div>

                    {/* Status / Informações do Grupo */}
                    <div className="mb-2 flex flex-col gap-1 bg-slate-50 p-2 rounded border border-slate-100">
                        <div className="flex justify-between items-center">
                            <span className="text-slate-500 text-[10px] uppercase">Grupo Fixo (PHT)</span>
                            <div className="text-right">
                                <span className="font-mono font-bold block">{pht?.value || '-'}</span>
                                {pht && <span className="text-[9px] text-slate-500 block">Desde {getRangeLabel(pht.startDate, undefined, true)}</span>}
                            </div>
                        </div>
                        {pht?.comment && <div className="text-[10px] text-slate-500 italic mt-0.5 text-right">"{pht.comment}"</div>}

                        {phtt && (
                            <div className="flex flex-col mt-1 pt-1 border-t border-slate-200/50">
                                <div className="flex justify-between items-center">
                                    <span className="text-slate-500 text-[10px] uppercase">Grupo Temp. (PHTT)</span>
                                    <div className="text-right">
                                        <span className="font-mono font-bold text-amber-600 block">{phtt.value}</span>
                                        <span className="text-[9px] text-slate-600 block">{getRangeLabel(phtt.startDate, phtt.endDate)}</span>
                                    </div>
                                </div>
                                {phtt.comment && <div className="text-[10px] text-slate-600 italic mt-0.5 text-right">"{phtt.comment}"</div>}
                            </div>
                        )}

                        {/* RODÍZIO ADM (TROCA_ADM) */}
                        {activeRecords.filter(r => r.type === 'TROCA_ADM').map(r => {
                            let destLabel = 'ADM';
                            try {
                                const d = r.details ? JSON.parse(r.details) : {};
                                if (d.admStationId === 'ADM_TRAINING') destLabel = 'TREINAMENTO ADM';
                                else if (d.admStationId === 'EXTRA') destLabel = 'EXTRA';
                                else if (d.admStationId) destLabel = d.admStationId;
                            } catch (e) { }
                            return (
                                <div key={r.id} className="flex flex-col mt-1 pt-1 border-t border-slate-200/50">
                                    <div className="flex justify-between items-center">
                                        <span className="text-slate-500 text-[10px] uppercase">Rodízio ADM</span>
                                        <div className="text-right">
                                            <span className="font-mono font-bold text-orange-600 block">{destLabel}</span>
                                            <span className="text-[9px] text-slate-600 block">{getRangeLabel(r.startDate, r.endDate)}</span>
                                        </div>
                                    </div>
                                    {r.comment && <div className="text-[10px] text-slate-600 italic mt-0.5 text-right">"{r.comment}"</div>}
                                </div>
                            );
                        })}

                        {/* ATRIBUIÇÃO */}
                        {assignments.map(r => (
                            <div key={r.id} className="flex flex-col mt-1 pt-1 border-t border-slate-200/50">
                                <div className="flex justify-between items-center">
                                    <span className="text-slate-500 text-[10px] uppercase font-bold">ATRIBUIÇÃO: {r.value}</span>
                                    <span className="text-[9px] text-slate-600">
                                        {r.value.toUpperCase() === 'BRIGADISTA'
                                            ? `Desde ${getRangeLabel(r.startDate, undefined, true)}`
                                            : getRangeLabel(r.startDate, r.endDate).split(' ')[0]
                                        }
                                    </span>
                                </div>
                            </div>
                        ))}
                    </div>

                    {/* Lista de Eventos Ativos */}
                    <div className="space-y-1">
                        {/* COMENTÁRIO DA ALOCAÇÃO DIÁRIA */}
                        {(() => {
                            const alloc = allocations.find(a => a.employeeId === employee.id && a.date === dateStr);
                            const comment = alloc?.details?.comment;
                            if (comment && comment.trim() !== '') {
                                return (
                                    <div className="bg-blue-50 text-blue-700 px-1.5 py-1 rounded border border-blue-100 flex flex-col font-bold text-center uppercase mb-1 shadow-sm">
                                        <span className="text-[9px] text-blue-600/80 border-b border-blue-100 pb-0.5 mb-1 flex items-center justify-center gap-1">
                                            📝 NOTAS DE ESCALA
                                        </span>
                                        <span className="text-[10px] font-normal italic normal-case leading-tight">
                                            "{comment}"
                                        </span>
                                    </div>
                                );
                            }
                            return null;
                        })()}

                        {reforcos.map(r => {
                            let duration = 8;
                            let justificationId = '';
                            if (r.details) {
                                try {
                                    const d = JSON.parse(r.details);
                                    if (d.duration) duration = d.duration;
                                    justificationId = d.justification_id || d.reason || '';
                                } catch (e) { }
                            }
                            const isPermutaRecord = r.value?.trim() === 'PERMUTA';
                            const justification = (justifications.find(j => j.id === justificationId || j.reason === justificationId)?.reason || justificationId || 'NÃO DEFINIDO').trim().toUpperCase();

                            return (
                                <div key={r.id} className={`px-1.5 py-0.5 rounded border font-bold text-center uppercase flex flex-col ${isPermutaRecord ? 'bg-cyan-50 text-cyan-700 border-cyan-200' : 'bg-green-50 text-green-700 border-green-200'}`}>
                                    <span>{r.value} NO DIA ({duration}h)</span>
                                    {!isPermutaRecord && justification !== 'NÃO DEFINIDO' && (
                                        <span className="text-[9px] font-normal opacity-80">{justification}</span>
                                    )}
                                    {r.comment && <span className="text-[9px] font-normal italic mt-0.5 text-slate-600/80 normal-case">"{r.comment}"</span>}
                                </div>
                            );
                        })}

                        {/* DÉBITO DE HORAS */}
                        {employee.history.records.filter(r =>
                            r.type === 'AUSENCIA' &&
                            r.value === 'DÉBITO DE HORAS' &&
                            r.startDate <= dateStr &&
                            (!r.endDate || r.endDate >= dateStr)
                        ).map(r => {
                            let duration = 0;
                            try {
                                const d = r.details ? JSON.parse(r.details) : {};
                                duration = d.duration || 0;
                            } catch (e) { }
                            return (
                                <div key={r.id} className="bg-red-50 text-red-700 px-1.5 py-0.5 rounded border border-red-100 flex flex-col font-bold text-center uppercase">
                                    <span>DÉBITO DE HORAS ({duration}h)</span>
                                    {r.comment && <span className="text-[9px] font-normal italic mt-0.5 text-slate-600/80 normal-case">"{r.comment}"</span>}
                                </div>
                            );
                        })}

                        {/* TREINAMENTOS ATIVOS */}
                        {activeTrainings.map(t => (
                            <div key={t.id} className="bg-indigo-50 text-indigo-700 px-2 py-1.5 rounded border border-indigo-200 flex flex-col gap-1">
                                <div className="flex justify-between items-center w-full">
                                    <div className="flex items-center gap-1.5">
                                        <GraduationCap size={12} className="text-indigo-600" />
                                        <span className="font-bold text-[10px] uppercase">{t.stationName}</span>
                                    </div>
                                    <span className="text-[9px] text-slate-500 whitespace-nowrap">Desde {getRangeLabel(t.startDate, undefined, true)}</span>
                                </div>

                                {/* Barra de Progresso: iniciais + realizado + previsto (laranja) + agendado */}
                                <div
                                    className="w-full bg-slate-200 h-1.5 rounded-full overflow-hidden mt-0.5 flex"
                                    title={t.projectedHours > 0 ? `${t.realizedHours}h realizadas + ${t.projectedHours}h previstas até ${formatDate(dateStr)}` : undefined}
                                >
                                    {t.initialHours > 0 && (
                                        <div className="bg-amber-500 h-full" style={{ width: `${t.initialPercentage}%` }} />
                                    )}
                                    <div
                                        className="bg-indigo-600 h-full transition-all duration-500"
                                        style={{ width: `${Math.max(0, t.realizedPercentage - t.initialPercentage)}%` }}
                                    />
                                    <div
                                        className="bg-orange-500 h-full transition-all duration-500"
                                        style={{ width: `${Math.max(0, t.projectedPercentage)}%` }}
                                    />
                                    <div
                                        className="bg-indigo-300 h-full transition-all duration-500"
                                        style={{ width: `${Math.max(0, t.percentageScheduled - t.percentageCompleted)}%` }}
                                    />
                                </div>
                                <div className="flex justify-between text-[8px] text-indigo-600/80 px-0.5">
                                    <span>{t.percentageCompleted.toFixed(0)}% Concluído</span>
                                    <span>
                                        {t.projectedHours > 0 && (
                                            <span className="text-orange-600 font-bold mr-1">+{t.projectedHours}h</span>
                                        )}
                                        {t.hoursCompleted}h / {t.totalHours}h
                                    </span>
                                </div>
                                {t.projectedCompletionDate && (
                                    <div className={`text-[8px] font-bold flex items-center gap-1 ${t.projectedCompletionDate <= todayStr ? 'text-emerald-600' : 'text-blue-500'}`}>
                                        <GraduationCap size={8} />
                                        {t.projectedCompletionDate <= todayStr ? 'Atingiu 100%: ' : 'Previsão 100%: '}
                                        {new Date(t.projectedCompletionDate + 'T00:00:00').toLocaleDateString('pt-BR')}
                                    </div>
                                )}
                            </div>
                        ))}

                        {activeAbsences.map((abs, i) => (
                            <div key={i} className="bg-red-100 text-red-900 px-1.5 py-1 rounded border border-red-400 flex justify-between items-center">
                                <span><span className="font-bold">{abs.type}:</span> {abs.value}</span>
                                <span className="text-[9px] text-red-700 ml-2 whitespace-nowrap font-medium">{abs.range}</span>
                            </div>
                        ))}

                        {otherAbsences.map((rec, i) => (
                            <div key={`rec-${i}`} className="bg-red-200 text-red-900 px-1.5 py-1 rounded border border-red-400 flex flex-col">
                                <div className="flex justify-between items-center w-full">
                                    <span><span className="font-bold">{rec.type}:</span> {rec.value}</span>
                                    <span className="text-[9px] text-red-700 ml-2 whitespace-nowrap font-medium">{getRangeLabel(rec.startDate, rec.endDate)}</span>
                                </div>
                                {rec.comment && <span className="text-[9px] italic text-red-800 mt-0.5">"{rec.comment}"</span>}
                            </div>
                        ))}

                        {/* Resumo de Conhecimentos */}
                        {knowledge.length > 0 && (
                            <div className="mt-2 pt-2 border-t border-slate-100">
                                <span className="text-slate-500 block text-[10px] uppercase mb-1">Conhecimentos Ativos</span>
                                <div className="flex flex-wrap gap-1">
                                    {knowledge.map(r => {
                                        const stationName = stations.find(s => s.id === r.value)?.name || r.value;
                                        const expYears = getExperienceYears(r.startDate);
                                        const nivel = mostrarProficiencia && employee.proficiency !== undefined
                                            ? getProficiencyLevel(employee, stationName, dateStr)
                                            : null;
                                        return (
                                            <div key={r.id} className="bg-slate-50 px-1.5 py-1 rounded text-[10px] text-slate-700 border border-slate-200 flex flex-col items-center leading-none min-w-[60px]">
                                                <span className="flex items-center gap-1">
                                                    {stationName}
                                                    {nivel && <span title={PROFICIENCY_INFO[nivel].nome} className={`text-[8px] font-bold px-0.5 rounded border ${PROFICIENCY_INFO[nivel].classe}`}>{nivel}</span>}
                                                </span>
                                                <span className="text-[8px] text-slate-500 mt-0.5 font-mono">{expYears.toFixed(1)} anos</span>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {/* Postos mais operados */}
                        {topStations.length > 0 && (
                            <div className="mt-2 pt-2 border-t border-slate-100">
                                <div className="flex items-center gap-1 mb-1.5 flex-wrap">
                                    <BarChart3 size={10} className={isProjectedWindow ? 'text-orange-500' : 'text-blue-500'} />
                                    <span className="text-slate-500 text-[10px] uppercase">Postos Mais Operados</span>
                                    <span className={`text-[8px] font-bold uppercase ${isProjectedWindow ? 'text-orange-500' : 'text-slate-400'}`}>{stationsWindowLabel}</span>
                                </div>
                                <div className="space-y-1">
                                    {topStations.map((s, i) => (
                                        <div key={s.stationId} className="flex items-center gap-2">
                                            <span className="text-[10px] text-slate-600 font-medium w-[90px] truncate shrink-0" title={s.stationName}>{s.stationName}</span>
                                            <div
                                                className="flex-1 flex bg-slate-100 rounded-full h-2 overflow-hidden"
                                                title={s.projectedHours > 0 ? `${s.realizedHours}h realizadas + ${s.projectedHours}h previstas` : `${s.hours}h`}
                                            >
                                                <div
                                                    className={`h-full transition-all ${i === 0 ? 'bg-blue-500' : i === 1 ? 'bg-blue-400' : 'bg-blue-300'}`}
                                                    style={{ width: `${maxStationHours > 0 ? (s.realizedHours / maxStationHours) * 100 : 0}%` }}
                                                />
                                                <div
                                                    className="h-full transition-all bg-orange-500"
                                                    style={{ width: `${maxStationHours > 0 ? (s.projectedHours / maxStationHours) * 100 : 0}%` }}
                                                />
                                            </div>
                                            <span className="text-[9px] font-mono text-slate-500 w-[36px] text-right shrink-0">{s.hours}h</span>
                                            {isProjectedWindow && (
                                                <span className="text-[8px] font-mono text-orange-600 w-[26px] text-right shrink-0">
                                                    {s.projectedHours > 0 ? `+${s.projectedHours}` : ''}
                                                </span>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Seta */}
                    <div className={`absolute border-4 border-transparent ${arrowPosition}`} style={{ left: arrowOffset, transform: 'translateX(-50%)' }}></div>
                </div>
            )}
        </div>
    );
});

export default EmployeeTooltip;