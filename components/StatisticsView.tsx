import React, { useState, useMemo, useEffect } from 'react';
import EmployeeAvatar from './EmployeeAvatar';
import { useNavigate, useParams } from 'react-router-dom';
import { Employee, ShiftGroupConfig, AbsenceType, WorkStation, WorkStationConfig, DailyAllocation, ShiftConfig, ShiftCycle, SectorUser, UserRole, WorkStationWithConfig, GeneralSettings, ReinforcementJustification, MaintenanceStop, StopAllocation, AssignmentType } from '../types';
import {
    ChevronLeft, ChevronRight, TrendingUp, Users, ArrowLeftRight, CalendarOff,
    BarChart2, PieChart, Medal, GraduationCap, ShieldCheck, Filter, X,
    Check, Clock, Layout, DollarSign, ArrowUpDown, Eye, EyeOff,
    Search, Calendar, CalendarCheck, Zap, Target, CornerUpLeft } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, Legend, ResponsiveContainer } from 'recharts';
import { SYSTEM_IDS, getSectorSystemIds, MONTHS, DAYS_OF_WEEK } from '../data';
import { getTodayLocal, toLocalISOString, isNonWorkingDay, differenceInDays } from '../utils/dateUtils';
import { getShiftIdForGroupOnDate, isEmployeeRetiredOnDate, getOriginalGroupOnDate, getYearlyAccumulatedSaldoAF, getYearlyAccumulatedPHTTBankHours, calculateStopWorkImpact, hasAbsenceRecordOnDate, getPhtVigente, getPhttVigente } from '../utils/scheduleUtils';
import { calculateTrainingProgress, mesclarAlocacoesDeTreinamento, TrainingInstance, TrainingDay, calculateEmployeeKnowledgeStats, calculateEmployeeKnowledgeStatsFromSummary, AllocationSummary } from '../utils/trainingUtils';
import { useTrainingAllocations, inicioDoTreinamentoMaisAntigo } from '../hooks/useTrainingAllocations';
import { auditService } from '../services/AuditService';
import { supabase } from '../supabase';
import { calculateReinforcementNeeds, calculateAdmOpenVacancies, calculateAdmOpenVacanciesForDate, ReinforcementNeed } from '../utils/reinforcementUtils';
import EmployeeStatusView from './EmployeeStatusView';
import { parseRecordDetails } from '../utils/jsonUtils';

interface StatisticsViewProps {
    employees: Employee[];
    shiftGroups: ShiftGroupConfig[];
    absenceTypes: AbsenceType[];
    workStations: WorkStation[];
    workStationConfigs?: WorkStationConfig[];
    adminStations?: WorkStation[]; // Propriedade opcional adicionada
    allocations?: DailyAllocation[];
    shifts?: ShiftConfig[];
    shiftCycles: ShiftCycle[];
    sectorUsers?: SectorUser[];
    sectorId?: string;
    currentUser: SectorUser;
    generalSettings?: GeneralSettings;
    maintenanceStops?: MaintenanceStop[];
    stopAllocations?: StopAllocation[];
    reinforcementJustifications: ReinforcementJustification[];
    initialTabSlug?: string;
    extraHolidays?: { day: number; month: number; name: string }[];
    assignmentTypes?: AssignmentType[];
    onUpdateEmployee?: (employee: Employee) => void;
    onUpdateAllocations?: (allocations: DailyAllocation[]) => void;
    onNavigateToProfile?: (employeeId: string) => void;
    sectorName?: string;
}

interface StatsData {
    totalReforcos: number;
    totalReforcoHours: number;
    forecastReforcos: number;
    /** Das vagas projetadas em `forecastReforcos`, quantas são remanejáveis (treinamento/extras). */
    forecastVagasInternas: number;
    forecastReforcoHours: number;
    totalPermutas: number;
    totalAusencias: number;
    totalFerias: number;
    totalParadaHours: number;
    totalParadaCount: number;
    totalDiarioHours: number;
    totalDebitHours: number;
    totalPHTTHours: number;
    totalOpenHours: number;
    totalProjectedHours: number;
    reforcosByGroup: Record<string, number>;
    projectedByGroup: Record<string, number>;
    topEmployees: { id: string; name: string; count: number; hours: number; debitHours: number; phttHours: number; reinforcementHours: number; paradaHours: number; phttAccumulated: number; group: string }[];
    absencesByType: Record<string, number>;
    reforcosByReason: Record<string, number>;
    reforcosByOriginGroup: Record<string, number>;
    projectedByOriginGroup: Record<string, number>;
    reforcosByShift: Record<string, number>;
    projectedByShift: Record<string, number>;
    reforcosByDayOfWeek: Record<number, number>;
    projectedByDayOfWeek: Record<number, number>;
    reforcosByStation: Record<string, number>;
    unfilteredTopEmployees: { id: string; name: string; count: number; hours: number; debitHours: number; phttHours: number; reinforcementHours: number; paradaHours: number; phttAccumulated: number; group: string }[];
}

interface ReinforcementRecord {
    id: string;
    employeeId: string;
    employeeName: string;
    date: string;
    dayOfWeek: number;
    originGroup: string;
    targetGroup: string;
    shiftId: string | null;
    shiftName: string;
    reason: string;
    hours: number;
    stationLabel?: string;
    isDebit?: boolean;
    isPHTT?: boolean;
    origin?: string;
}



type Tab = 'GENERAL' | 'RANKING' | 'ANNUAL' | 'TRAINING' | 'SALDO_AF' | 'WORKFORCE';

const TAB_TO_SLUG: Record<Tab, string> = {
    GENERAL: 'mensal',
    RANKING: 'ranking',
    ANNUAL: 'anual',
    TRAINING: 'treinamentos',
    SALDO_AF: 'saldo-af',
    WORKFORCE: 'efetivo'
};

const SLUG_TO_TAB: Record<string, Tab> = Object.entries(TAB_TO_SLUG).reduce((acc, [tab, slug]) => {
    acc[slug] = tab as Tab;
    return acc;
}, {} as Record<string, Tab>);

// A aba Mensal já se chamou "Visão Geral": mantém links antigos funcionando.
SLUG_TO_TAB['geral'] = 'GENERAL';
// A aba Conhecimentos foi para o Mapa de Proficiência; o link antigo cai na Mensal.
SLUG_TO_TAB['conhecimentos'] = 'GENERAL';
// A Composição dos Grupos saiu: a análise de grupos vive no Draft Operacional.
SLUG_TO_TAB['composicao-grupos'] = 'GENERAL';

const POSTO_COLORS = ['#6366f1', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6', '#3b82f6', '#f97316', '#06b6d4', '#84cc16', '#ec4899', '#14b8a6', '#a855f7'];

// Rótulos usados quando o reforço não aponta para um posto real.
// EXTRA cobre as três formas de "reforço sem posto fixo" no Diário: alocado na faixa
// EXTRAS, ADM marcado como "EXTRA", ou apenas disponível (sem alocação nenhuma).
const STATION_EXTRA_LABEL = 'EXTRA';
const STATION_TRAINING_LABEL = 'TREINAMENTO';
const STATION_REMOVED_LABEL = 'POSTO REMOVIDO';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const StatisticsView: React.FC<StatisticsViewProps> = ({ employees, shiftGroups, absenceTypes, workStations, workStationConfigs = [], adminStations = [], allocations = [], shifts = [], shiftCycles, sectorUsers = [], sectorId = '', currentUser, generalSettings, maintenanceStops = [], stopAllocations = [], reinforcementJustifications = [], initialTabSlug, extraHolidays, assignmentTypes = [], onUpdateEmployee, onUpdateAllocations, onNavigateToProfile, sectorName }) => {
    const navigate = useNavigate();
    const { sectorSlug } = useParams();

    const [activeTab, setActiveTab] = useState<Tab>(() => {
        if (initialTabSlug === 'timeline') {
            return 'ANNUAL';
        }
        if (initialTabSlug && SLUG_TO_TAB[initialTabSlug]) {
            return SLUG_TO_TAB[initialTabSlug];
        }
        return 'RANKING';
    });

    // Sincronizar aba quando a URL muda (ex: navegação externa ou botões do browser)
    useEffect(() => {
        if (initialTabSlug === 'timeline') {
            setActiveTab('ANNUAL');
            return;
        }
        if (initialTabSlug && SLUG_TO_TAB[initialTabSlug]) {
            setActiveTab(SLUG_TO_TAB[initialTabSlug]);
        }
    }, [initialTabSlug]);

    const handleTabChange = (tab: Tab) => {
        setActiveTab(tab);
        // O filtro de posto só existe na aba Mensal — evita filtro "fantasma" nas demais
        if (tab !== 'GENERAL') setFilterStation(null);
        const slug = TAB_TO_SLUG[tab];
        if (sectorSlug) {
            navigate(`/${sectorSlug}/estatisticas/${slug}`);
        }
    };

    const [selectedDate, setSelectedDate] = useState(new Date());

    // Estados para timeline no card de Banco de Horas (aba Anual)
    const [selectedTimelineEmployees, setSelectedTimelineEmployees] = useState<string[]>([]);
    const [timelineStartYear, setTimelineStartYear] = useState(new Date().getFullYear());
    const [timelineEndYear, setTimelineEndYear] = useState(new Date().getFullYear());

    const [selectedAbsenceEmployeeId, setSelectedAbsenceEmployeeId] = useState<string | null>(null); // State for Interactive Absence Ranking
    const [selectedReason, setSelectedReason] = useState<string>(''); // State for Reason Ranking
    const [hiddenReasons, setHiddenReasons] = useState<Set<string>>(new Set());

    // Estado para Detalhes de Treinamento
    const [selectedTrainingItem, setSelectedTrainingItem] = useState<TrainingInstance | null>(null);
    const [modalAllocations, setModalAllocations] = useState<DailyAllocation[] | null>(null);
    const [modalAllocsLoading, setModalAllocsLoading] = useState(false);
    // Alocações completas de treinamento para o setor (sem limitação de janela) — usadas na tabela

    // Estado de Ordenação para Saldo AF
    const [saldoAFSort, setSaldoAFSort] = useState<{
        key: 'name' | 'grupo' | 'saldo' | 'banco';
        direction: 'asc' | 'desc';
    }>({ key: 'saldo', direction: 'desc' });

    const [hideZeroSaldo, setHideZeroSaldo] = useState(false);
    const [rankingGroupFilter, setRankingGroupFilter] = useState('ALL');

    // Estados para a Aba de Treinamentos (filtros e ordenação)
    const [trainingPostoFilter, setTrainingPostoFilter] = useState<string>('ALL');
    const [trainingSortOrder, setTrainingSortOrder] = useState<'active-first' | 'progress-asc' | 'progress-desc' | 'name'>('active-first');
    const [trainingShowCompleted, setTrainingShowCompleted] = useState(false);

    const toggleSaldoAFSort = (key: 'name' | 'grupo' | 'saldo' | 'banco') => {
        setSaldoAFSort(prev => ({
            key,
            direction: prev.key === key && prev.direction === 'desc' ? 'asc' : 'desc'
        }));
    };

    // Estados de Filtro para Cross-Filtering (Power BI style)
    const [filterOriginGroup, setFilterOriginGroup] = useState<string | null>(null);
    const [filterTargetGroup, setFilterTargetGroup] = useState<string | null>(null);
    const [filterShift, setFilterShift] = useState<string | null>(null);
    const [filterDayOfWeek, setFilterDayOfWeek] = useState<number | null>(null);
    const [filterReason, setFilterReason] = useState<string | null>(null);
    // Filtro de posto: exclusivo da aba Geral (a aba Anual não resolve postos)
    const [filterStation, setFilterStation] = useState<string | null>(null);

    // Lista completa para usos gerais (inclui Turno + ADM)
    const allStations = useMemo(() => [...workStations, ...adminStations], [workStations, adminStations]);

    // Busca dedicada de alocações de treinamento ao abrir o modal
    useEffect(() => {
        if (!selectedTrainingItem) {
            setModalAllocations(null);
            return;
        }
        let cancelled = false;
        const fetchModalAllocations = async () => {
            setModalAllocsLoading(true);
            const sysIds = getSectorSystemIds(selectedTrainingItem.emp.sectorId);
            const endDate = selectedTrainingItem.endDate || '9999-12-31';
            const { data, error } = await supabase
                .from('daily_allocations')
                .select('*')
                .eq('employee_id', selectedTrainingItem.emp.id)
                .in('station_id', [sysIds.STATION_TRAINING, sysIds.STATION_ADM_TRAINING])
                .gte('date', selectedTrainingItem.startDate)
                .lte('date', endDate)
                .order('date', { ascending: true });
            if (cancelled) return;
            if (error) {
                console.error('[Modal Treinamento] Erro ao buscar alocações:', error);
                setModalAllocsLoading(false);
                return;
            }
            const mapped: DailyAllocation[] = (data || []).map((a: any) => ({
                id: a.id,
                sectorId: a.sector_id,
                date: a.date ? a.date.split('T')[0].split(' ')[0] : '',
                shiftId: a.shift_id || a.shift_name || '',
                stationId: a.station_id,
                employeeId: a.employee_id,
                status: a.status,
                position: a.position,
                details: a.details,
                createdAt: a.created_at,
            }));
            if (!cancelled) {
                setModalAllocations(mapped);
                setModalAllocsLoading(false);
            }
        };
        fetchModalAllocations();
        return () => { cancelled = true; };
    }, [selectedTrainingItem?.id]);

    // TODAS as alocações de treinamento do setor (histórico completo, sem janela),
    // paginadas — antes era uma consulta só, cortada em 1000 linhas pelo PostgREST.
    // Usado para calcular o progresso correto na tabela da aba Treinamentos.
    const inicioTreinamentos = useMemo(() => inicioDoTreinamentoMaisAntigo(employees), [employees]);
    const treinamentosQuery = useTrainingAllocations(sectorId, inicioTreinamentos);
    const sectorTrainingAllocsLoaded = treinamentosQuery.isSuccess;
    const sectorTrainingAllocs = useMemo(
        () => mesclarAlocacoesDeTreinamento(treinamentosQuery.data, allocations),
        [treinamentosQuery.data, allocations],
    );

    const handlePrevMonth = () => {
        const newDate = new Date(selectedDate);
        newDate.setMonth(newDate.getMonth() - 1);
        setSelectedDate(newDate);
    };

    const handleNextMonth = () => {
        const newDate = new Date(selectedDate);
        newDate.setMonth(newDate.getMonth() + 1);
        setSelectedDate(newDate);
    };

    // Estado para modal de detalhes de reforços
    const [selectedEmployeeReforcos, setSelectedEmployeeReforcos] = useState<{
        employeeId: string;
        employeeName: string;
        reforcos: {
            id?: string;
            date: string;
            shiftName: string;
            group: string;
            groupLabel: string;
            stationLabel?: string;
            hours: number;
            createdBy?: string;
            createdAt?: string;
            isBankHours?: boolean;
            isDebit?: boolean;
        }[];
    } | null>(null);

    const closeReforcosModal = () => setSelectedEmployeeReforcos(null);

    const fallbackShiftHours = useMemo(() => {
        if (!shifts.length) return 8;
        const maxDur = Math.max(...shifts.map(s => s.duration || 0));
        return maxDur > 0 ? maxDur : 8;
    }, [shifts]);

    const getReforcoHours = (details: any, group: string) => {
        let hours = 0;
        if (details) {
            // PRIORIDADE 1: Duração explícita no registro
            if (details.duration) {
                hours = details.duration;
            }
            // PRIORIDADE 2: Lógica baseada no grupo/turno
            else if (details.group === 'ADM') {
                hours = generalSettings?.admin_reinforcement_hours_default || 8;
            } else if (details.shiftId && shifts.length > 0) {
                const sh = shifts.find(s => s.id === details.shiftId);
                hours = sh?.duration ?? 0;
            }
        }
        if (hours === 0) {
            hours = group === 'ADM' ? (generalSettings?.admin_reinforcement_hours_default || 8) : fallbackShiftHours;
        }
        return hours;
    };

    const resolveGroupLabel = (group: string, stationId?: string, stationName?: string) => {
        if (group === 'ADM') {
            const station = allStations.find(s => s.id === stationId);
            if (station) return `ADM - ${station.name}`;
            if (stationName) return `ADM - ${stationName}`;
            return 'ADM';
        }
        return group || '-';
    };

    const buildReforcoDetails = async (employeeId: string, scope: 'MONTH' | 'YEAR') => {
        const emp = employees.find(e => e.id === employeeId);
        if (!emp) return;

        const targetYear = selectedDate.getFullYear();
        const targetMonth = selectedDate.getMonth();

        // 1. Horas Extras e Débitos provenientes de Alocações Individuais
        const allocAjustes = allocations
            .filter(a => a.employeeId === employeeId)
            .filter(a => {
                const d = new Date(a.date + 'T00:00:00');
                if (scope === 'MONTH') {
                    return d.getFullYear() === targetYear && d.getMonth() === targetMonth;
                }
                return d.getFullYear() === targetYear;
            })
            .flatMap(a => {
                const results = [];
                let details: any = null;
                details = parseRecordDetails(a.details);
                if (!details) return [];

                const shift = shifts.find(s => s.id === a.shiftId);
                const shiftName = shift?.name || '-';

                if (details.overtimeHours) {
                    results.push({
                        id: a.id,
                        date: a.date,
                        shiftName: shiftName,
                        group: 'EXTRA',
                        groupLabel: 'AJUSTE H.E (ALOC.)',
                        stationLabel: 'AJUSTE',
                        hours: Number(details.overtimeHours)
                    });
                }
                if (details.debtHours) {
                    results.push({
                        id: a.id,
                        date: a.date,
                        shiftName: shiftName,
                        group: 'DÉBITO',
                        groupLabel: 'AJUSTE DÉBITO (ALOC.)',
                        stationLabel: 'AJUSTE',
                        hours: -Number(details.debtHours),
                        isDebit: true
                    });
                }
                return results;
            });

        const reforcoRecords = (emp.history?.records || [])
            .filter(r =>
                (r.type === 'REFORCO' && (r.value === 'REFORCO' || r.value === 'EXTRA')) ||
                (r.type === 'AUSENCIA' && r.value === 'DÉBITO DE HORAS') ||
                (r.type === 'PHTT') ||
                (r.type === 'PHT' && !isNaN(Number(r.value)))
            )
            .filter(r => {
                const d = new Date(r.startDate + 'T00:00:00');
                if (scope === 'MONTH') {
                    return d.getFullYear() === targetYear && d.getMonth() === targetMonth;
                }
                return d.getFullYear() === targetYear;
            })
            .map(r => {
                const parsed = (() => {
                    try {
                        return r.details ? JSON.parse(r.details) : null;
                    } catch (e) {
                        return null;
                    }
                })();

                if (r.type === 'AUSENCIA' && r.value === 'DÉBITO DE HORAS') {
                    const duration = parsed?.duration || 0;
                    const isParada = parsed?.origin === 'PARADA_MANUTENCAO';
                    return {
                        id: r.id,
                        date: r.startDate,
                        shiftName: 'DÉBITO',
                        group: 'DÉBITO',
                        groupLabel: 'DÉBITO DE HORAS' + (isParada ? ' (PARADA)' : ''),
                        stationLabel: isParada ? 'PARADA DE MANUTENÇÃO' : 'DÉBITO',
                        hours: -duration,
                        isDebit: true
                    };
                }

                if (r.type === 'PHTT') {
                    const hours = parsed?.bankHoursValue || 0;
                    return {
                        id: r.id,
                        date: r.startDate,
                        shiftName: 'PHTT',
                        group: 'PHTT',
                        groupLabel: 'BANCO DE HORAS PHTT',
                        stationLabel: 'PHTT',
                        hours: hours,
                        isBankHours: true
                    };
                }

                if (r.type === 'PHT' && !isNaN(Number(r.value))) {
                    const val = Number(r.value);
                    const isDebit = val < 0;
                    return {
                        id: r.id,
                        date: r.startDate,
                        shiftName: 'AJUSTE',
                        group: isDebit ? 'DÉBITO' : 'EXTRA',
                        groupLabel: 'AJUSTE DE SALDO (PHT)',
                        stationLabel: 'AJUSTE',
                        hours: val,
                        isDebit: isDebit
                    };
                }

                const group = parsed?.group || '-';
                // Determinar o nome do turno (DIA/NOITE/ADM)
                let shiftName = '-';
                let shiftIdFound: string | null = null;

                if (group === 'ADM') {
                    shiftName = 'ADM';
                } else {
                    // 1. Tentar obter shiftId dos detalhes
                    if (parsed?.shiftId) {
                        shiftIdFound = parsed.shiftId;
                    }

                    // 2. Se não encontrou, tentar buscar da alocação correspondente
                    if (!shiftIdFound) {
                        const allocation = allocations.find(a =>
                            a.employeeId === employeeId &&
                            a.date === r.startDate &&
                            a.status === 'EXTRA'
                        );
                        if (allocation?.shiftId) {
                            shiftIdFound = allocation.shiftId;
                        }
                    }

                    // 3. Se ainda não encontrou e temos grupo válido, usar a fórmula
                    if (!shiftIdFound && group !== '-') {
                        const dateObj = new Date(r.startDate + 'T00:00:00');
                        shiftIdFound = getShiftIdForGroupOnDate(dateObj, group, shiftCycles);
                    }

                    // 4. Converter shiftId para nome
                    if (shiftIdFound) {
                        const sh = shifts.find(s => s.id === shiftIdFound);
                        shiftName = sh?.name || '-';
                    }

                    // 5. Fallback para valores legados
                    if (shiftName === '-') {
                        shiftName = parsed?.shiftName || parsed?.turno || '-';
                    }
                }

                const stationId = parsed?.stationId || parsed?.admStationId;
                const stationName = parsed?.stationName || parsed?.admStationName;
                const stationLabel = stationName || stationId;
                const hours = getReforcoHours(parsed, group);
                const isParada = parsed?.origin === 'PARADA_MANUTENCAO';

                return {
                    id: r.id,
                    date: r.startDate,
                    shiftName,
                    group,
                    groupLabel: resolveGroupLabel(group, stationId, stationName) + (isParada ? ' (PARADA)' : ''),
                    stationLabel: isParada ? 'PARADA DE MANUTENÇÃO' : stationLabel,
                    hours
                };
            });

        let reforcos = [...allocAjustes, ...reforcoRecords].sort((a, b) => a.date.localeCompare(b.date));

        // Buscar auditoria (usuário que inseriu)
        const recordIds = reforcos.filter(r => r.id).map(r => r.id!) as string[];
        if (recordIds.length > 0) {
            const auditMap = await auditService.fetchLogsByRecordIds(recordIds);
            reforcos = reforcos.map(r => {
                if (r.id && auditMap[r.id]) {
                    return {
                        ...r,
                        createdBy: auditMap[r.id].userName,
                        createdAt: auditMap[r.id].createdAt
                    };
                }
                return r;
            });
        }

        setSelectedEmployeeReforcos({
            employeeId,
            employeeName: emp.shortName,
            reforcos
        });
    };

    // --- ALOCAÇÕES DO MÊS SELECIONADO ---
    // A prop `allocations` cobre apenas a janela de ±15 dias da escala, então buscamos o
    // mês inteiro sob demanda. Usadas para (a) descobrir em que posto cada reforço caiu e
    // (b) alimentar o cálculo de vagas em aberto.
    //
    // IMPORTANTE: sem filtro de status. O reforço nasce com a alocação em 'EXTRA', mas o
    // autoAllocateShift reescreve tudo como 'NORMAL' — filtrar por status perdia a maior
    // parte dos reforços e os jogava no balde "EXTRA".
    const [monthAllocations, setMonthAllocations] = useState<DailyAllocation[]>([]);

    useEffect(() => {
        if (!sectorId) return;
        let cancelled = false;

        const startStr = toLocalISOString(new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1));
        const endStr = toLocalISOString(new Date(selectedDate.getFullYear(), selectedDate.getMonth() + 1, 0));

        const fetchMonthAllocations = async () => {
            const pageSize = 1000;
            let from = 0;
            let hasMore = true;
            const allRows: any[] = [];

            while (hasMore && !cancelled) {
                const { data, error } = await supabase
                    .from('daily_allocations')
                    .select('id, sector_id, date, shift_name, station_id, employee_id, status, position, details, created_at')
                    .eq('sector_id', sectorId)
                    .gte('date', startStr)
                    .lte('date', endStr)
                    .order('date', { ascending: true })
                    .range(from, from + pageSize - 1);

                if (error) {
                    console.error('Erro ao buscar alocações do mês:', error);
                    return;
                }

                const rows = data || [];
                allRows.push(...rows);
                hasMore = rows.length === pageSize;
                from += pageSize;
            }

            if (cancelled) return;

            setMonthAllocations(allRows.map((a: any) => ({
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
            })));
        };

        fetchMonthAllocations();
        return () => { cancelled = true; };
    }, [sectorId, selectedDate]);

    // Alocações efetivas do mês: a busca dedicada como base, sobrescrita pela janela
    // realtime (`allocations`), que reflete edições feitas durante a sessão.
    const monthAllocationsMerged = useMemo(() => {
        const startStr = toLocalISOString(new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1));
        const endStr = toLocalISOString(new Date(selectedDate.getFullYear(), selectedDate.getMonth() + 1, 0));

        const byId = new Map<string, DailyAllocation>();
        monthAllocations.forEach(a => byId.set(a.id, a));
        allocations.forEach(a => {
            if (a.date < startStr || a.date > endStr) return;
            byId.set(a.id, a);
        });
        return Array.from(byId.values());
    }, [monthAllocations, allocations, selectedDate]);

    /**
     * Traduz uma referência de posto (id ou nome, conforme a origem do dado) para o
     * rótulo exibido nos gráficos. Retorna null quando não há posto real associado.
     */
    const resolveStationLabel = (stationRef?: string | null): string | null => {
        if (!stationRef) return null;
        const sysIds = getSectorSystemIds(sectorId);
        if (stationRef === sysIds.STATION_RELEASE_MARKER || stationRef === SYSTEM_IDS.STATION_RELEASE_MARKER) return null;
        if (stationRef === sysIds.STATION_TRAINING || stationRef === sysIds.STATION_ADM_TRAINING
            || stationRef === SYSTEM_IDS.STATION_TRAINING || stationRef === SYSTEM_IDS.STATION_ADM_TRAINING) return STATION_TRAINING_LABEL;
        if (stationRef === sysIds.STATION_EXTRAS || stationRef === SYSTEM_IDS.STATION_EXTRAS
            || stationRef === 'EXTRA' || stationRef === 'AVAILABLE') return STATION_EXTRA_LABEL;
        const station = allStations.find(s => s.id === stationRef || s.name === stationRef);
        if (station) return station.name;
        // Registros antigos guardam o nome do posto; ids órfãos vêm de postos excluídos
        return UUID_PATTERN.test(stationRef) ? STATION_REMOVED_LABEL : stationRef;
    };

    // --- CÁLCULO DE MÉTRICAS ---
    // NOTA: O cálculo de ausências (totalAusencias/totalAbsenceDays) considera apenas a 
    // "ausência efetiva", ou seja, os dias em que o empregado deveria estar trabalhando 
    // mas não trabalhou. Dias de folga durante o período de ausência NÃO são contabilizados.
    const stats = useMemo<StatsData>(() => {
        const year = selectedDate.getFullYear();
        const month = selectedDate.getMonth(); // 0-11

        let totalPermutas = 0;
        let totalAusencias = 0;
        let totalFerias = 0;
        const absencesByType: Record<string, number> = {};

        // 1. Coletar todos os reforços do mês com suas dimensões
        const allMonthReforcos: ReinforcementRecord[] = [];

        // 0.1 Índice empregado|data -> alocações, para descobrir em que posto o reforço caiu.
        const monthSystemIds = getSectorSystemIds(sectorId);
        const allocByEmployeeDate = new Map<string, DailyAllocation[]>();
        monthAllocationsMerged.forEach(a => {
            if (a.stationId === monthSystemIds.STATION_RELEASE_MARKER) return;
            const key = `${a.employeeId}|${a.date}`;
            const list = allocByEmployeeDate.get(key);
            if (list) list.push(a);
            else allocByEmployeeDate.set(key, [a]);
        });

        // Postos de sistema (treinamento/extras) só valem se não houver posto real no dia:
        // quem faz reforço num posto e também aparece em treinamento deve contar pelo posto.
        const isRealStation = (a: DailyAllocation) =>
            a.stationId !== monthSystemIds.STATION_TRAINING &&
            a.stationId !== monthSystemIds.STATION_ADM_TRAINING &&
            a.stationId !== monthSystemIds.STATION_EXTRAS;

        const findAllocatedStation = (employeeId: string, date: string, shiftId?: string | null) => {
            const candidates = allocByEmployeeDate.get(`${employeeId}|${date}`);
            if (!candidates || candidates.length === 0) return null;
            const sameShift = shiftId ? candidates.filter(a => a.shiftId === shiftId) : [];
            const pool = sameShift.length > 0 ? sameShift : candidates;
            return (pool.find(isRealStation) || pool[0]).stationId;
        };

        // 0. Preparar Mapa de Horas de Parada para lookup rápido
        const stopShiftsMap = new Map<string, number>();
        maintenanceStops.forEach(stop => {
            stop.stages?.forEach(stage => {
                stage.shifts?.forEach(shift => {
                    stopShiftsMap.set(shift.id, shift.durationHours);
                });
            });
        });

        employees.filter(e => {
            const sectorSystemIds = getSectorSystemIds(sectorId);
            return e.id !== sectorSystemIds.EMPLOYEE_SYSTEM &&
                e.name !== 'SYSTEM' &&
                e.shortName !== 'SYS' &&
                e.shortName !== 'SYSTEM' &&
                e.status === 'ACTIVE' &&
                !e.isSupport &&
                !isEmployeeRetiredOnDate(e, toLocalISOString(selectedDate));
        }).forEach(emp => {
            // A. Processar Saldo Automático de Parada (Baseado em alocações vs escala original)
            const paradaRecordsInMonth = (emp.history?.records || []).filter(r =>
                (r.type === 'AUSENCIA' && (r.value === 'PARADA' || r.value === 'PARADA DE MANUTENÇÃO'))
            );

            paradaRecordsInMonth.forEach(rec => {
                const start = new Date(rec.startDate + 'T00:00:00');
                const monthStart = new Date(year, month, 1);
                const monthEnd = new Date(year, month + 1, 0);
                const end = rec.endDate ? new Date(rec.endDate + 'T00:00:00') : monthEnd;

                const loopStart = start > monthStart ? start : monthStart;
                const loopEnd = end < monthEnd ? end : monthEnd;

                for (let d = new Date(loopStart); d <= loopEnd; d.setDate(d.getDate() + 1)) {
                    const dateStr = toLocalISOString(d);

                    // Soma horas de todas as alocações do dia nesta parada
                    const dayStopHours = stopAllocations
                        .filter(a => a.employeeId === emp.id && a.date === dateStr)
                        .reduce((sum, a) => {
                            const shift = shifts.find(s => s.id === a.shiftId);
                            // Tenta encontrar em sftMap se não estiver no global shifts
                            const duration = shift?.duration || stopShiftsMap.get(a.shiftId) || 0;
                            return sum + duration;
                        }, 0);

                    const impact = calculateStopWorkImpact(emp, d, dayStopHours, shiftCycles);

                    if (impact.balance !== 0) {
                        allMonthReforcos.push({
                            id: `auto-parada-${emp.id}-${dateStr}`,
                            employeeId: emp.id,
                            employeeName: emp.shortName,
                            date: dateStr,
                            dayOfWeek: d.getDay(),
                            originGroup: impact.group,
                            targetGroup: 'PARADA',
                            shiftId: null,
                            shiftName: 'PARADA',
                            reason: 'SALDO PARADA',
                            hours: impact.balance,
                            origin: 'PARADA_MANUTENCAO'
                        });
                    }
                }
            });

            // B. Processar Horas Extras e Débitos provenientes de Alocações Individuais (Existente)
            allocations.filter(a => a.employeeId === emp.id).forEach(alloc => {
                const aDate = new Date(alloc.date + 'T00:00:00');
                if (aDate.getFullYear() === year && aDate.getMonth() === month) {
                    if (alloc.details) {
                        const details = parseRecordDetails(alloc.details);
                        if (details) {

                            // 1. Horas Extras na Alocação
                            if (details.overtimeHours) {
                                const pht = getPhtVigente(emp.history?.records, alloc.date);
                                const originGroup = pht?.value || '?';
                                const shift = shifts.find(s => s.id === alloc.shiftId);

                                allMonthReforcos.push({
                                    id: `alloc-extra-${alloc.id}`,
                                    employeeId: emp.id,
                                    employeeName: emp.shortName,
                                    date: alloc.date,
                                    dayOfWeek: aDate.getDay(),
                                    originGroup,
                                    targetGroup: 'EXTRA',
                                    shiftId: alloc.shiftId,
                                    shiftName: shift?.name || '-',
                                    reason: 'AJUSTE H.E (ALOC.)',
                                    hours: Number(details.overtimeHours)
                                });
                            }

                            // 2. Débito de Horas na Alocação
                            if (details.debtHours) {
                                const pht = getPhtVigente(emp.history?.records, alloc.date);
                                const originGroup = pht?.value || '?';
                                const shift = shifts.find(s => s.id === alloc.shiftId);

                                allMonthReforcos.push({
                                    id: `alloc-debt-${alloc.id}`,
                                    employeeId: emp.id,
                                    employeeName: emp.shortName,
                                    date: alloc.date,
                                    dayOfWeek: aDate.getDay(),
                                    originGroup,
                                    targetGroup: 'DÉBITO',
                                    shiftId: alloc.shiftId,
                                    shiftName: shift?.name || '-',
                                    reason: 'AJUSTE DÉBITO (ALOC.)',
                                    hours: -Number(details.debtHours),
                                    isDebit: true
                                });
                            }
                        }
                    }
                }
            });

            (emp.history?.records || []).forEach(rec => {
                const recDate = new Date(rec.startDate + 'T00:00:00');
                const inMonth = recDate.getFullYear() === year && recDate.getMonth() === month;

                // Processar Ausências/Férias (Independente de filtros de reforço por enquanto)
                if (rec.type === 'AUSENCIA' && rec.value !== 'DÉBITO DE HORAS' && rec.value !== 'APOSENTADORIA') {
                    const start = new Date(rec.startDate + 'T00:00:00');
                    const monthStart = new Date(year, month, 1);
                    const monthEnd = new Date(year, month + 1, 0);

                    // Se não tiver data fim, considera em aberto (até o fim do mês em exibição)
                    const end = rec.endDate ? new Date(rec.endDate + 'T00:00:00') : monthEnd;

                    // Para Férias, mantemos a contagem de empregados (registros que sobrepõem o mês)
                    if (rec.value === 'FÉRIAS') {
                        const overlap = start <= monthEnd && end >= monthStart;
                        if (overlap) totalFerias++;
                    }

                    // Para Ausências em geral, contamos os dias efetivos de trabalho perdidos
                    // O loop deve considerar apenas os dias que estão dentro do mês e dentro do período da ausência
                    const loopStart = start > monthStart ? start : monthStart;
                    const loopEnd = end < monthEnd ? end : monthEnd;

                    let current = new Date(loopStart);
                    while (current <= loopEnd) {
                        const group = getOriginalGroupOnDate(emp, current);
                        let shouldWork = false;
                        if (group === 'ADM') {
                            shouldWork = !isNonWorkingDay(current, extraHolidays);
                        } else if (group) {
                            const shiftId = getShiftIdForGroupOnDate(current, group, shiftCycles);
                            shouldWork = shiftId !== null;
                        }

                        if (shouldWork) {
                            // Ignorar Parada das estatísticas de Ausência
                            if (rec.value !== 'PARADA' && rec.value !== 'PARADA DE MANUTENÇÃO') {
                                totalAusencias++;
                                absencesByType[rec.value] = (absencesByType[rec.value] || 0) + 1;
                            }
                        }
                        current.setDate(current.getDate() + 1);
                    }
                }

                // Processar Reforços
                if (rec.type === 'REFORCO' && inMonth) {
                    if (rec.value === 'REFORCO' || rec.value === 'EXTRA') {
                        let details: any = null;
                        try { details = rec.details ? JSON.parse(rec.details) : null; } catch (e) { }

                        const targetGroup = details?.group || 'Outros';
                        const justificationId = details?.justification_id;
                        const reason = (reinforcementJustifications.find(j => j.id === justificationId || j.reason === justificationId)?.reason || justificationId || 'NÃO DEFINIDO');

                        const pht = getPhtVigente(emp.history?.records, rec.startDate);
                        const originGroup = pht?.value || '?';

                        let shiftId = details?.shiftId || '';
                        let shiftName = '-';
                        if (targetGroup === 'ADM') {
                            shiftName = 'ADM';
                        } else {
                            if (!shiftId) {
                                const allocation = allocations.find(a => a.employeeId === emp.id && a.date === rec.startDate && a.status === 'EXTRA');
                                if (allocation?.shiftId) shiftId = allocation.shiftId;
                            }
                            if (!shiftId && targetGroup !== '-') {
                                shiftId = getShiftIdForGroupOnDate(recDate, targetGroup, shiftCycles);
                            }
                            if (shiftId) {
                                shiftName = shifts.find(s => s.id === shiftId)?.name || '-';
                            }
                        }

                        const hours = getReforcoHours(details, targetGroup);

                        // Verificar se é uma Parada de Manutenção diretamente (Saldo de Parada)
                        // "COBERTURA PARADA" deve ser tratado como reforço normal, não como saldo de parada
                        const isReasonParada = (reason.includes('PARADA') && !reason.includes('COBERTURA')) || targetGroup === 'PARADA';

                        // Se for parada e não tiver allocation específica, vamos usar o reforço como saldo de parada
                        const effectiveOrigin = isReasonParada ? 'PARADA_MANUTENCAO' : (details?.origin || 'REFORCO');

                        // Posto do reforço: a alocação real tem prioridade (reflete remanejamentos);
                        // os campos de detalhe são o fallback para registros legados/permutas.
                        // Sem nenhum dos dois, o empregado ficou apenas disponível no Diário — é EXTRA.
                        const stationLabel = resolveStationLabel(
                            findAllocatedStation(emp.id, rec.startDate, shiftId)
                        ) || resolveStationLabel(details?.stationId || details?.admStationId)
                            || STATION_EXTRA_LABEL;

                        allMonthReforcos.push({
                            id: rec.id,
                            employeeId: emp.id,
                            employeeName: emp.shortName,
                            date: rec.startDate,
                            dayOfWeek: recDate.getDay(),
                            originGroup,
                            targetGroup: isReasonParada ? 'PARADA' : targetGroup,
                            shiftId,
                            shiftName: isReasonParada ? 'PARADA' : shiftName,
                            reason,
                            hours,
                            stationLabel,
                            origin: effectiveOrigin
                        });
                    } else if (rec.value === 'PERMUTA') {
                        totalPermutas++;
                    }
                }

                // Processar Débitos de Horas (fora do bloco REFORCO)
                if (rec.type === 'AUSENCIA' && rec.value === 'DÉBITO DE HORAS') {
                    let duration = 0;
                    let details: any = null;
                    try {
                        details = rec.details ? JSON.parse(rec.details) : {};
                        duration = details.duration || 0;
                    } catch (e) { }

                    if (duration > 0) {
                        const start = new Date(rec.startDate + 'T00:00:00');
                        const end = rec.endDate ? new Date(rec.endDate + 'T00:00:00') : start;

                        const monthStart = new Date(year, month, 1);
                        const monthEnd = new Date(year, month + 1, 0);

                        // Iterar pelo intervalo do débito
                        for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
                            // Só processar se o dia estiver dentro do mês selecionado
                            if (d.getFullYear() === year && d.getMonth() === month) {
                                const pht = getPhtVigente(emp.history?.records, toLocalISOString(d));
                                const originGroup = pht?.value || 'Outros';

                                allMonthReforcos.push({
                                    id: `${rec.id}-${toLocalISOString(d)}`,
                                    employeeId: emp.id,
                                    employeeName: emp.shortName,
                                    date: toLocalISOString(d),
                                    dayOfWeek: d.getDay(),
                                    originGroup,
                                    targetGroup: 'DÉBITO',
                                    shiftId: null,
                                    shiftName: 'DÉBITO',
                                    reason: 'DÉBITO DE HORAS',
                                    hours: -duration,
                                    isDebit: true,
                                    origin: details?.origin
                                });
                            }
                        }
                    }
                }

                // Processar Banco de Horas PHTT
                if (rec.type === 'PHTT' && inMonth) {
                    let details: any = null;
                    try { details = rec.details ? JSON.parse(rec.details) : null; } catch (e) { }

                    if (details?.isBankHours && details.bankHoursValue) {
                        const pht = getPhtVigente(emp.history?.records, rec.startDate);
                        const originGroup = pht?.value || '?';

                        allMonthReforcos.push({
                            id: rec.id,
                            employeeId: emp.id,
                            employeeName: emp.shortName,
                            date: rec.startDate,
                            dayOfWeek: recDate.getDay(),
                            originGroup,
                            targetGroup: rec.value,
                            shiftId: null,
                            shiftName: 'PHTT',
                            reason: 'PHTT',
                            hours: details.bankHoursValue,
                            isPHTT: true
                        });
                    }
                }

                // Processar Ajustes via PHT (Negativos)
                if (rec.type === 'PHT' && inMonth) {
                    const val = Number(rec.value || 0);
                    if (!isNaN(val) && val < 0) {
                        const pht = getPhtVigente(emp.history?.records, rec.startDate);
                        const originGroup = pht?.value || '?';

                        allMonthReforcos.push({
                            id: rec.id,
                            employeeId: emp.id,
                            employeeName: emp.shortName,
                            date: rec.startDate,
                            dayOfWeek: recDate.getDay(),
                            originGroup,
                            targetGroup: 'DÉBITO',
                            shiftId: null,
                            shiftName: 'AJUSTE PHT',
                            reason: 'AJUSTE SALDO',
                            hours: val,
                            isDebit: true
                        });
                    }
                }
            });
        });

        // 2. Aplicar Filtros (Cross-Filtering)
        const filteredReforcos = allMonthReforcos.filter(r => {
            if (filterOriginGroup && r.originGroup !== filterOriginGroup) return false;
            if (filterTargetGroup && r.targetGroup !== filterTargetGroup) return false;
            if (filterShift && r.shiftName !== filterShift) return false;
            if (filterDayOfWeek !== null && r.dayOfWeek !== filterDayOfWeek) return false;
            if (filterReason && r.reason !== filterReason) return false;
            if (filterStation && r.stationLabel !== filterStation) return false;
            return true;
        });

        // 3. Agregar Dados Filtrados
        let totalReforcos = 0;
        let totalReforcoHours = 0;
        let totalParadaHours = 0;
        let totalParadaCount = 0;
        let totalDiarioHours = 0;
        let totalDebitHours = 0;
        let totalPHTTHours = 0;
        let totalOpenHours = 0;
        const reforcosByGroup: Record<string, number> = {};
        const projectedByGroup: Record<string, number> = {};
        const reforcosByOriginGroup: Record<string, number> = {};
        const projectedByOriginGroup: Record<string, number> = {};
        const reforcosByShift: Record<string, number> = {};
        const projectedByShift: Record<string, number> = {};
        const reforcosByDayOfWeek: Record<number, number> = {};
        const projectedByDayOfWeek: Record<number, number> = {};
        const reforcosByReason: Record<string, number> = {};
        const reforcosByStation: Record<string, number> = {};
        const reforcosByEmployee: Record<string, { id: string, name: string, count: number; hours: number; debitHours: number; phttHours: number; reinforcementHours: number; paradaHours: number; phttAccumulated: number; group: string }> = {};

        // Agregar Dados NÃO Filtrados (apenas para Ranking)
        const unfilteredByEmployee: Record<string, { id: string, name: string, count: number; hours: number; debitHours: number; phttHours: number; reinforcementHours: number; paradaHours: number; phttAccumulated: number; group: string }> = {};
        allMonthReforcos.forEach(r => {
            if (!unfilteredByEmployee[r.employeeId]) {
                const emp = employees.find(e => e.id === r.employeeId);
                const phttAcc = emp ? getYearlyAccumulatedPHTTBankHours(emp, year) : 0;
                unfilteredByEmployee[r.employeeId] = {
                    id: r.employeeId,
                    name: r.employeeName,
                    count: 0,
                    hours: 0,
                    debitHours: 0,
                    phttHours: 0,
                    reinforcementHours: 0,
                    paradaHours: 0,
                    phttAccumulated: phttAcc,
                    group: r.originGroup
                };
            }

            const isParada = r.origin === 'PARADA_MANUTENCAO' || r.origin === 'PARADA';

            if (isParada) {
                // Para Parada, não incrementamos count nem reinforcementHours (coluna de H.E no ranking)
                unfilteredByEmployee[r.employeeId].paradaHours += r.hours;
            } else if ((r as any).isDebit) {
                unfilteredByEmployee[r.employeeId].debitHours += Math.abs(r.hours);
            } else if ((r as any).isPHTT) {
                unfilteredByEmployee[r.employeeId].phttHours += r.hours;
            } else {
                unfilteredByEmployee[r.employeeId].count++;
                unfilteredByEmployee[r.employeeId].reinforcementHours += r.hours;
            }
            unfilteredByEmployee[r.employeeId].hours += r.hours;
        });
        const unfilteredTopEmployees = Object.values(unfilteredByEmployee).sort((a, b) => b.hours - a.hours);

        // Inicializar Grupos para Aggregation Filtrada
        shiftGroups.forEach(g => {
            reforcosByGroup[g.code] = 0;
            reforcosByOriginGroup[g.code] = 0;
            projectedByGroup[g.code] = 0;
            projectedByOriginGroup[g.code] = 0;
        });
        reforcosByGroup['ADM'] = 0;
        reforcosByOriginGroup['ADM'] = 0;
        projectedByGroup['ADM'] = 0;
        projectedByOriginGroup['ADM'] = 0;

        projectedByOriginGroup['PROJETADO'] = 0;
        reforcosByOriginGroup['PROJETADO'] = 0;

        reforcosByReason['PROJETADO'] = 0;

        filteredReforcos.forEach(r => {
            const isParada = r.origin === 'PARADA_MANUTENCAO' || r.origin === 'PARADA';

            // Apenas reforços normais contam para estatísticas gerais (exceto débito, PHTT e PARADA)
            if (r.targetGroup !== 'DÉBITO' && !(r as any).isPHTT && !isParada) {
                totalReforcos++;
                reforcosByGroup[r.targetGroup] = (reforcosByGroup[r.targetGroup] || 0) + 1;
                reforcosByOriginGroup[r.originGroup] = (reforcosByOriginGroup[r.originGroup] || 0) + 1;
                reforcosByShift[r.shiftName] = (reforcosByShift[r.shiftName] || 0) + 1;
                reforcosByDayOfWeek[r.dayOfWeek] = (reforcosByDayOfWeek[r.dayOfWeek] || 0) + 1;
                reforcosByReason[r.reason] = (reforcosByReason[r.reason] || 0) + 1;
                const stationKey = r.stationLabel || STATION_EXTRA_LABEL;
                reforcosByStation[stationKey] = (reforcosByStation[stationKey] || 0) + 1;
            }

            if (isParada) {
                totalParadaCount++;
                totalParadaHours += r.hours;
                // Não adiciona a totalReforcoHours nem a totalDiarioHours
            } else if ((r as any).isDebit) {
                totalReforcoHours += r.hours;
                totalDebitHours += r.hours;
            } else if ((r as any).isPHTT) {
                totalReforcoHours += r.hours;
                totalPHTTHours += r.hours;
            } else {
                totalReforcoHours += r.hours;
                totalDiarioHours += r.hours;
                if (r.reason === 'NÃO DEFINIDO') {
                    totalOpenHours += r.hours;
                }
            }

            if (!reforcosByEmployee[r.employeeId]) {
                const emp = employees.find(e => e.id === r.employeeId);
                const phttAcc = emp ? getYearlyAccumulatedPHTTBankHours(emp, year) : 0;
                reforcosByEmployee[r.employeeId] = {
                    id: r.employeeId,
                    name: r.employeeName,
                    count: 0,
                    hours: 0,
                    debitHours: 0,
                    phttHours: 0,
                    reinforcementHours: 0,
                    paradaHours: 0,
                    phttAccumulated: phttAcc,
                    group: r.originGroup
                };
            }

            if (isParada) {
                // Não incrementa count nem reinforcementHours (coluna de H.E no ranking)
                reforcosByEmployee[r.employeeId].paradaHours += r.hours;
            } else if ((r as any).isDebit) {
                reforcosByEmployee[r.employeeId].debitHours += Math.abs(r.hours);
            } else if ((r as any).isPHTT) {
                reforcosByEmployee[r.employeeId].phttHours += r.hours;
            } else {
                reforcosByEmployee[r.employeeId].count++;
                reforcosByEmployee[r.employeeId].reinforcementHours += r.hours;
            }
            reforcosByEmployee[r.employeeId].hours += r.hours;
        });

        const topEmployees = Object.values(reforcosByEmployee).sort((a, b) => b.hours - a.hours);

        // 4. Calcular Previsão (Forecast) para o restante do mês
        let forecastReforcos = totalReforcos;
        let forecastVagasInternas = 0;
        let forecastReforcoHours = totalReforcoHours;

        const todayStr = getTodayLocal();
        const today = new Date(todayStr + 'T00:00:00');
        const startOfMonth = new Date(year, month, 1);
        const endOfMonth = new Date(year, month + 1, 0);

        // A previsão só faz sentido se o mês selecionado não terminou
        if (endOfMonth >= today) {
            const forecastStart = today > startOfMonth ? today : startOfMonth;

            // Necessidades operacionais reais do restante do mês — MESMO núcleo do card
            // "Vagas em Aberto" e da linha VAGAS REFORÇO do Diário. Antes a previsão de turno
            // usava autoAllocateShift, que preenchia de forma otimista e divergia do Diário;
            // com isto as barras cinzas (projetadas) do "Grupo Solicitante" passam a somar
            // exatamente o denominador do card de vagas.
            const daysToForecast = differenceInDays(forecastStart, endOfMonth) + 1;
            const forecastNeeds = daysToForecast > 0
                ? calculateReinforcementNeeds(employees, workStations as WorkStationWithConfig[], monthAllocationsMerged, shiftCycles, forecastStart, daysToForecast, 0, reinforcementJustifications, undefined, workStationConfigs, { identificarCoberturaInterna: false })
                : [];
            const forecastNeedsByDate: Record<string, ReinforcementNeed[]> = {};
            forecastNeeds.forEach(n => { (forecastNeedsByDate[n.date] = forecastNeedsByDate[n.date] || []).push(n); });

            const currentDay = new Date(forecastStart);

            while (currentDay <= endOfMonth) {
                const dateStr = toLocalISOString(currentDay);
                const isInactiveDay = isNonWorkingDay(currentDay, extraHolidays);
                const dayOfWeek = currentDay.getDay();

                // Aplicar filtros de cross-filtering que fazem sentido para projeção
                if ((filterDayOfWeek === null || dayOfWeek === filterDayOfWeek) && (!filterReason || filterReason === 'PROJETADO') && !filterOriginGroup) {
                    // 4.1 Previsão para Turnos — vagas operacionais REAIS por posto/grupo,
                    // contadas do mesmo núcleo do card "Vagas em Aberto" (need.vacancyDetails =
                    // células vagas da linha VAGAS REFORÇO do Diário). Assim as barras cinzas do
                    // "Grupo Solicitante" (projectedByGroup) somam exatamente o total do card.
                    if (!filterTargetGroup || filterTargetGroup !== 'ADM') {
                        (forecastNeedsByDate[dateStr] || []).forEach(need => {
                            const shiftName = need.shift.name;
                            if (filterShift && shiftName !== filterShift) return;
                            const scheduledGroup = need.scheduledGroup;
                            if (filterTargetGroup && filterTargetGroup !== scheduledGroup) return;

                            // filterStation recorta as vagas abertas naquele posto específico.
                            const vacancies = filterStation
                                ? need.vacancyDetails.filter(name => name === filterStation).length
                                : need.vacancies;
                            if (vacancies <= 0) return;

                            forecastReforcos += vacancies;
                            forecastReforcoHours += vacancies * (need.shift.duration || 8);
                            // A cobertura interna é do turno, não do posto: com filtro de posto não se sabe
                            // qual das vagas ela fecha, então ali tudo conta como necessária.
                            if (!filterStation) forecastVagasInternas += need.vagasInternas;

                            // Agregar dados projetados
                            projectedByGroup[scheduledGroup] = (projectedByGroup[scheduledGroup] || 0) + vacancies;
                            projectedByShift[shiftName] = (projectedByShift[shiftName] || 0) + vacancies;
                            projectedByDayOfWeek[dayOfWeek] = (projectedByDayOfWeek[dayOfWeek] || 0) + vacancies;
                            projectedByOriginGroup['PROJETADO'] = (projectedByOriginGroup['PROJETADO'] || 0) + vacancies;
                            reforcosByReason['PROJETADO'] += vacancies;
                        });
                    }

                    // 4.2 Previsão para ADM
                    if (!isInactiveDay && (!filterTargetGroup || filterTargetGroup === 'ADM')) {
                        if (!filterShift || filterShift === 'ADM') {
                            // Ocupação REAL dos postos ADM (mesma resolução da grade e do card
                            // "Vagas em Aberto"): conta o que falta para o minOperators de cada
                            // posto administrativo. Uma projeção via autoAllocateShift realocava o
                            // pool de forma otimista e zerava postos de fato vazios (ex.: OPMAN U-650).
                            const admByStation = calculateAdmOpenVacanciesForDate(
                                employees,
                                adminStations as WorkStationWithConfig[],
                                monthAllocationsMerged,
                                shiftCycles,
                                currentDay,
                                workStationConfigs
                            );
                            let admVacancies = 0;
                            Object.entries(admByStation).forEach(([name, v]) => {
                                if (filterStation && name !== filterStation) return;
                                admVacancies += v;
                            });

                            forecastReforcos += admVacancies;
                            forecastReforcoHours += admVacancies * (generalSettings?.admin_reinforcement_hours_default || 8);

                            // Agregar dados projetados ADM
                            projectedByGroup['ADM'] = (projectedByGroup['ADM'] || 0) + admVacancies;
                            projectedByShift['ADM'] = (projectedByShift['ADM'] || 0) + admVacancies;
                            projectedByDayOfWeek[dayOfWeek] = (projectedByDayOfWeek[dayOfWeek] || 0) + admVacancies;
                            projectedByOriginGroup['PROJETADO'] = (projectedByOriginGroup['PROJETADO'] || 0) + admVacancies;
                            reforcosByReason['PROJETADO'] += admVacancies;
                        }
                    }
                }
                currentDay.setDate(currentDay.getDate() + 1);
            }
        }

        return {
            totalReforcos: filterReason === 'PROJETADO' ? reforcosByReason['PROJETADO'] : totalReforcos,
            totalReforcoHours: filterReason === 'PROJETADO' ? forecastReforcoHours : totalReforcoHours,
            forecastReforcos,
            forecastVagasInternas,
            forecastReforcoHours,
            totalPermutas,
            totalAusencias,
            totalFerias,
            totalParadaHours,
            totalParadaCount,
            totalDiarioHours,
            totalDebitHours,
            totalPHTTHours,
            totalOpenHours,
            totalProjectedHours: Math.max(0, forecastReforcoHours - totalReforcoHours),
            reforcosByGroup,
            projectedByGroup,
            reforcosByOriginGroup,
            projectedByOriginGroup,
            reforcosByShift,
            projectedByShift,
            reforcosByDayOfWeek,
            projectedByDayOfWeek,
            reforcosByReason,
            reforcosByStation,
            topEmployees,
            unfilteredTopEmployees,
            absencesByType
        };
    }, [employees, selectedDate, shiftGroups, fallbackShiftHours, generalSettings, shifts, reinforcementJustifications, filterOriginGroup, filterTargetGroup, filterShift, filterDayOfWeek, filterReason, filterStation, allocations, monthAllocationsMerged, shiftCycles, sectorId, workStations, adminStations, workStationConfigs]);

    // --- CÁLCULO DE MÉTRICAS DE TREINAMENTO ---
    const trainingData = useMemo(() => {
        // Verificação estrita removida para permitir visualização de registros mesmo sem progresso
        // if (!shiftCycle || !allocations.length || !shifts.length) return [];

        const instances: TrainingInstance[] = [];
        const today = getTodayLocal();
        // Usar alocações completas quando disponíveis; fallback para janela do diário
        const allocs = sectorTrainingAllocsLoaded ? sectorTrainingAllocs : allocations;

        const admTrainingHours = generalSettings?.admin_reinforcement_hours_default || 8;
        employees.forEach(emp => {
            const employeeInstances = calculateTrainingProgress(emp, allocs, shifts, workStations, today, admTrainingHours);
            instances.push(...employeeInstances);
        });

        // Ordenar: Ativos primeiro, depois por nome do empregado alfabeticamente
        return instances.sort((a, b) => {
            if (a.isActive && !b.isActive) return -1;
            if (!a.isActive && b.isActive) return 1;

            // Se ambos são ativos ou ambos são inativos, ordena por nome
            return a.emp.shortName.localeCompare(b.emp.shortName);
        });
    }, [employees, allocations, sectorTrainingAllocs, sectorTrainingAllocsLoaded, shifts, shiftCycles, workStations, generalSettings]);

    // --- DADOS COMPUTADOS PARA A ABA DE TREINAMENTOS ---

    const trainingPostoOptions = useMemo(() => {
        const names = new Set<string>();
        trainingData.forEach(t => { if (t.stationName) names.add(t.stationName); });
        return Array.from(names).sort();
    }, [trainingData]);

    const filteredSortedTrainingData = useMemo(() => {
        const data = trainingData.filter(t => {
            if (!trainingShowCompleted && !t.isActive) return false;
            if (trainingPostoFilter !== 'ALL' && t.stationName !== trainingPostoFilter) return false;
            return true;
        });
        switch (trainingSortOrder) {
            case 'progress-asc': return [...data].sort((a, b) => a.percentageCompleted - b.percentageCompleted);
            case 'progress-desc': return [...data].sort((a, b) => b.percentageCompleted - a.percentageCompleted);
            case 'name': return [...data].sort((a, b) => a.emp.shortName.localeCompare(b.emp.shortName));
            default: return [...data].sort((a, b) => {
                if (a.isActive && !b.isActive) return -1;
                if (!a.isActive && b.isActive) return 1;
                return a.emp.shortName.localeCompare(b.emp.shortName);
            });
        }
    }, [trainingData, trainingPostoFilter, trainingSortOrder, trainingShowCompleted]);

    const trainingSummaryByMonth = useMemo(() => {
        const today = getTodayLocal();
        const todayDate = new Date(today + 'T00:00:00');
        const months: string[] = [];
        for (let i = 11; i >= 0; i--) {
            const d = new Date(todayDate.getFullYear(), todayDate.getMonth() - i, 1);
            months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
        }
        const agg: Record<string, Record<string, number>> = {};
        months.forEach(m => { agg[m] = {}; });
        // Usar Set por (employeeId + date) para horas PHTT, evitando dupla contagem
        // quando um funcionário tem múltiplos registros de treinamento sobrepostos no mês
        const phttCounted = new Set<string>();
        trainingData.forEach(instance => {
            instance.dailyDetails
                .filter(day => day.shiftName !== 'Horas Iniciais')
                .forEach(day => {
                    const month = day.date.slice(0, 7);
                    if (!agg[month]) return;
                    if (day.shiftName === 'PHTT Treinamento ADM') {
                        const key = `${instance.emp.id}_${day.date}`;
                        if (phttCounted.has(key)) return;
                        phttCounted.add(key);
                    }
                    agg[month][instance.stationName] = (agg[month][instance.stationName] || 0) + day.hours;
                });
        });
        return months.map(m => {
            const [year, monthNum] = m.split('-');
            const label = `${MONTHS[parseInt(monthNum) - 1].slice(0, 3)}/${year.slice(2)}`;
            return { month: m, label, totalHours: Object.values(agg[m]).reduce((a, b) => a + b, 0), byPosto: agg[m] };
        });
    }, [trainingData]);

    const { trainingSummaryChartData, trainingSummaryPostos } = useMemo(() => {
        const postoSet = new Set<string>();
        trainingSummaryByMonth.forEach(m => Object.keys(m.byPosto).forEach(p => postoSet.add(p)));
        const trainingSummaryPostos = Array.from(postoSet).sort();
        const trainingSummaryChartData = trainingSummaryByMonth.map(m => ({ label: m.label, ...m.byPosto }));
        return { trainingSummaryChartData, trainingSummaryPostos };
    }, [trainingSummaryByMonth]);

    const trainingByPosto = useMemo(() => {
        const postoMap: Record<string, { stationName: string; active: number; totalCompleted: number; totalScheduled: number; avgProgress: number }> = {};
        trainingData.filter(t => t.isActive).forEach(t => {
            if (!postoMap[t.stationName]) postoMap[t.stationName] = { stationName: t.stationName, active: 0, totalCompleted: 0, totalScheduled: 0, avgProgress: 0 };
            postoMap[t.stationName].active += 1;
            postoMap[t.stationName].totalCompleted += t.hoursCompleted;
            postoMap[t.stationName].totalScheduled += t.hoursScheduled;
        });
        Object.values(postoMap).forEach(p => {
            const instances = trainingData.filter(t => t.isActive && t.stationName === p.stationName);
            p.avgProgress = instances.length > 0 ? instances.reduce((acc, t) => acc + t.percentageCompleted, 0) / instances.length : 0;
        });
        return Object.values(postoMap).sort((a, b) => a.avgProgress - b.avgProgress);
    }, [trainingData]);

    const trainingProjectedCompletions = useMemo(() => {
        const today = getTodayLocal();
        const todayDate = new Date(today + 'T00:00:00');
        const months: string[] = [];
        for (let i = 0; i < 6; i++) {
            const d = new Date(todayDate.getFullYear(), todayDate.getMonth() + i, 1);
            months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
        }
        const entries: Record<string, { name: string; station: string }[]> = {};
        months.forEach(m => { entries[m] = []; });
        trainingData.filter(t => t.isActive && t.projectedCompletionDate).forEach(t => {
            const month = t.projectedCompletionDate!.slice(0, 7);
            if (entries[month]) entries[month].push({ name: t.emp.shortName, station: t.stationName });
        });
        return months.map(m => {
            const [year, monthNum] = m.split('-');
            return { month: m, label: `${MONTHS[parseInt(monthNum) - 1].slice(0, 3)}/${year.slice(2)}`, conclusoes: entries[m].length, employees: entries[m] };
        });
    }, [trainingData]);

    const trainingKpis = useMemo(() => {
        const today = getTodayLocal();
        const currentYear = today.slice(0, 4);
        const active = trainingData.filter(t => t.isActive);
        const hoursThisYear = trainingData.reduce((acc, t) => acc + t.dailyDetails.filter(d => d.date.startsWith(currentYear)).reduce((a, d) => a + d.hours, 0), 0);
        const avgProgress = active.length > 0 ? Math.round(active.reduce((acc, t) => acc + t.percentageCompleted, 0) / active.length) : 0;
        const completionsThisYear = trainingData.filter(t => !t.isActive && t.projectedCompletionDate?.startsWith(currentYear)).length;
        return { active: active.length, hoursThisYear: Math.round(hoursThisYear), avgProgress, completionsThisYear };
    }, [trainingData]);

    // --- DETALHES DO MODAL DE TREINAMENTO (dados completos via consulta dedicada) ---
    const modalDailyDetails = useMemo((): TrainingDay[] => {
        if (!selectedTrainingItem || !modalAllocations) return selectedTrainingItem?.dailyDetails ?? [];

        const sysIds = getSectorSystemIds(selectedTrainingItem.emp.sectorId);
        const admTrainingHours = generalSettings?.admin_reinforcement_hours_default || 8;
        const details: TrainingDay[] = [];

        // Horas iniciais (se existirem)
        const recDetails = parseRecordDetails(
            selectedTrainingItem.emp.history.records.find(r => r.id === selectedTrainingItem.id)?.details ?? null
        );
        const initHours = Number(recDetails?.initialHours || 0);
        if (!isNaN(initHours) && initHours > 0) {
            details.push({ date: selectedTrainingItem.startDate, hours: initHours, shiftName: 'Horas Iniciais' });
        }

        // Alocações reais da consulta
        modalAllocations.forEach(alloc => {
            const shift = shifts.find(s => s.id === alloc.shiftId);
            const isAdm = alloc.stationId === sysIds.STATION_ADM_TRAINING;
            const duration = alloc.details?.trainingHours !== undefined
                ? Number(alloc.details.trainingHours)
                : (isAdm ? admTrainingHours : (shift ? shift.duration : 12));
            details.push({ date: alloc.date, hours: duration, shiftName: shift?.name || 'Turno Indefinido' });
        });

        // PHTT ADM Training (mesma lógica do calculateTrainingProgress)
        const recordStart = selectedTrainingItem.startDate;
        const recordEnd = selectedTrainingItem.endDate || '9999-12-31';
        const phttAdmRecords = (selectedTrainingItem.emp.history?.records || []).filter(r =>
            r.type === 'PHTT' &&
            r.startDate <= recordEnd &&
            (!r.endDate || r.endDate >= recordStart)
        );
        for (const phtt of phttAdmRecords) {
            if (!phtt.details) continue;
            const d = parseRecordDetails(phtt.details);
            if (!d || d.admStationId !== 'ADM_TRAINING') continue;
            const rangeStart = phtt.startDate > recordStart ? phtt.startDate : recordStart;
            const rangeEndDate = (phtt.endDate || '9999-12-31') < recordEnd ? (phtt.endDate || '9999-12-31') : recordEnd;
            const cur = new Date(rangeStart + 'T00:00:00');
            const endDt = new Date(rangeEndDate + 'T00:00:00');
            while (cur <= endDt) {
                if (!isNonWorkingDay(cur)) { // ignora fim de semana e feriados
                    const ds = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`;
                    // Dias de ausência (férias, licença, falta...) não contam horas de treinamento,
                    // e só conta o dia em que ESTE PHTT é o vigente (mesma regra de calculateTrainingProgress)
                    if (getPhttVigente(selectedTrainingItem.emp.history?.records, ds)?.id === phtt.id &&
                        !modalAllocations.some(a => a.date === ds) && !hasAbsenceRecordOnDate(selectedTrainingItem.emp, cur)) {
                        details.push({ date: ds, hours: admTrainingHours, shiftName: 'PHTT Treinamento ADM' });
                    }
                }
                cur.setDate(cur.getDate() + 1);
            }
        }

        return details.sort((a, b) => b.date.localeCompare(a.date));
    }, [selectedTrainingItem, modalAllocations, shifts, generalSettings]);

    const modalProjectedDate = useMemo((): string | undefined => {
        if (!selectedTrainingItem || selectedTrainingItem.totalHours <= 0) return undefined;
        let running = 0;
        const sorted = [...modalDailyDetails].sort((a, b) => a.date.localeCompare(b.date));
        for (const day of sorted) {
            running += day.hours;
            if (running >= selectedTrainingItem.totalHours) return day.date;
        }
        return undefined;
    }, [selectedTrainingItem, modalDailyDetails]);

    // --- CÁLCULO DE ESTATÍSTICAS ANUAIS ---
    const annualStats = useMemo(() => {
        const year = selectedDate.getFullYear();

        // 1. Coletar TODOS os reforços/débitos/ajustes do ano
        const allYearReforcos: ReinforcementRecord[] = [];
        const annualAbsencesByType: Record<string, number> = {};
        const totalAbsencesByReason: Record<string, number> = {};
        let annualTotalFerias = 0;
        let annualTotalPermutas = 0;

        // Mapa de Horas de Parada para lookup rápido
        const stopShiftsMap = new Map<string, number>();
        maintenanceStops.forEach(stop => {
            stop.stages?.forEach(stage => {
                stage.shifts?.forEach(shift => {
                    stopShiftsMap.set(shift.id, shift.durationHours);
                });
            });
        });

        const ABSENCE_COLORS = [
            'bg-blue-500',
            'bg-emerald-500',
            'bg-violet-500',
            'bg-amber-500',
            'bg-rose-500',
            'bg-slate-400' // Para "Outros"
        ];

        const employeesStats: Record<string, {
            id: string;
            name: string;
            photoUrl?: string;
            group: string;
            totalReforcos: number;
            totalReforcoHours: number;
            totalDebitoHours: number;
            totalAbsenceDays: number;
            absenceReasons: Record<string, number>;
        }> = {};

        // Loop principal por empregado para coletar dados brutos
        employees.filter(e => {
            const sectorSystemIds = getSectorSystemIds(sectorId);
            return e.id !== sectorSystemIds.EMPLOYEE_SYSTEM &&
                e.name !== 'SYSTEM' &&
                e.shortName !== 'SYS' &&
                e.shortName !== 'SYSTEM' &&
                e.status === 'ACTIVE' &&
                !e.isSupport;
        }).forEach(emp => {
            const phtLookup = getPhtVigente(emp.history?.records, '9999-12-31');

            if (!employeesStats[emp.id]) {
                employeesStats[emp.id] = {
                    id: emp.id,
                    name: emp.shortName,
                    photoUrl: emp.photoUrl,
                    group: phtLookup?.value || '?',
                    totalReforcos: 0,
                    totalReforcoHours: 0,
                    totalDebitoHours: 0,
                    totalAbsenceDays: 0,
                    absenceReasons: {}
                };
            }

            // A. Saldo Automático de Parada (Ano Inteiro)
            const paradaRecordsInYear = (emp.history?.records || []).filter(r =>
                (r.type === 'AUSENCIA' && (r.value === 'PARADA' || r.value === 'PARADA DE MANUTENÇÃO'))
            );

            paradaRecordsInYear.forEach(rec => {
                const start = new Date(rec.startDate + 'T00:00:00');
                const yearStart = new Date(year, 0, 1);
                const yearEnd = new Date(year, 11, 31);
                const end = rec.endDate ? new Date(rec.endDate + 'T00:00:00') : yearEnd;

                const loopStart = start > yearStart ? start : yearStart;
                const loopEnd = end < yearEnd ? end : yearEnd;

                for (let d = new Date(loopStart); d <= loopEnd; d.setDate(d.getDate() + 1)) {
                    const dateStr = toLocalISOString(d);
                    const dayStopHours = stopAllocations
                        .filter(a => a.employeeId === emp.id && a.date === dateStr)
                        .reduce((sum, a) => sum + (stopShiftsMap.get(a.shiftId) || 0), 0);

                    const impact = calculateStopWorkImpact(emp, d, dayStopHours, shiftCycles);
                    if (impact.balance !== 0) {
                        allYearReforcos.push({
                            id: `auto-parada-annual-${emp.id}-${dateStr}`,
                            employeeId: emp.id,
                            employeeName: emp.shortName,
                            date: dateStr,
                            dayOfWeek: d.getDay(),
                            originGroup: impact.group,
                            targetGroup: 'PARADA',
                            shiftId: null,
                            shiftName: 'PARADA',
                            reason: 'SALDO PARADA',
                            hours: impact.balance,
                            origin: 'PARADA_MANUTENCAO'
                        });
                    }
                }
            });

            // B. H.E / Débitos das Alocações
            allocations.filter(a => a.employeeId === emp.id).forEach(alloc => {
                const aDate = new Date(alloc.date + 'T00:00:00');
                if (aDate.getFullYear() === year && alloc.details) {
                    const details = parseRecordDetails(alloc.details);
                    if (details) {
                        const pht = getPhtVigente(emp.history?.records, alloc.date);
                        const originGroup = pht?.value || '?';
                        const shift = shifts.find(s => s.id === alloc.shiftId);

                        if (details.overtimeHours) {
                            allYearReforcos.push({
                                id: `alloc-extra-yr-${alloc.id}`,
                                employeeId: emp.id,
                                employeeName: emp.shortName,
                                date: alloc.date,
                                dayOfWeek: aDate.getDay(),
                                originGroup,
                                targetGroup: 'EXTRA',
                                shiftId: alloc.shiftId,
                                shiftName: shift?.name || '-',
                                reason: 'AJUSTE H.E (ALOC.)',
                                hours: Number(details.overtimeHours)
                            });
                        }
                        if (details.debtHours) {
                            allYearReforcos.push({
                                id: `alloc-debt-yr-${alloc.id}`,
                                employeeId: emp.id,
                                employeeName: emp.shortName,
                                date: alloc.date,
                                dayOfWeek: aDate.getDay(),
                                originGroup,
                                targetGroup: 'DÉBITO',
                                shiftId: alloc.shiftId,
                                shiftName: shift?.name || '-',
                                reason: 'AJUSTE DÉBITO (ALOC.)',
                                hours: -Number(details.debtHours),
                                isDebit: true
                            });
                        }
                    }
                }
            });

            // C. Registros de Histórico (Ano Inteiro)
            (emp.history?.records || []).forEach(rec => {
                const recDate = new Date(rec.startDate + 'T00:00:00');
                const inYear = recDate.getFullYear() === year;

                // Ausências e Férias
                if (rec.type === 'AUSENCIA' && rec.value !== 'DÉBITO DE HORAS' && rec.value !== 'APOSENTADORIA') {
                    const start = new Date(rec.startDate + 'T00:00:00');
                    const yearStart = new Date(year, 0, 1);
                    const yearEnd = new Date(year, 11, 31);
                    const end = rec.endDate ? new Date(rec.endDate + 'T00:00:00') : yearEnd;

                    if (rec.value === 'FÉRIAS' && start <= yearEnd && end >= yearStart) {
                        annualTotalFerias++;
                    }

                    const loopStart = start > yearStart ? start : yearStart;
                    const loopEnd = end < yearEnd ? end : yearEnd;

                    let current = new Date(loopStart);
                    while (current <= loopEnd) {
                        const group = getOriginalGroupOnDate(emp, current);
                        let shouldWork = false;
                        if (group === 'ADM') {
                            shouldWork = !isNonWorkingDay(current, extraHolidays);
                        } else if (group) {
                            const shiftId = getShiftIdForGroupOnDate(current, group, shiftCycles);
                            shouldWork = shiftId !== null;
                        }

                        if (shouldWork && rec.value !== 'PARADA' && rec.value !== 'PARADA DE MANUTENÇÃO') {
                            annualAbsencesByType[rec.value] = (annualAbsencesByType[rec.value] || 0) + 1;
                            totalAbsencesByReason[rec.value] = (totalAbsencesByReason[rec.value] || 0) + 1;
                            employeesStats[emp.id].totalAbsenceDays++;
                            employeesStats[emp.id].absenceReasons[rec.value] = (employeesStats[emp.id].absenceReasons[rec.value] || 0) + 1;
                        }
                        current.setDate(current.getDate() + 1);
                    }
                }

                // Reforços, PHTT, PHT, Débitos
                if (inYear) {
                    if (rec.type === 'REFORCO') {
                        if (rec.value === 'REFORCO' || rec.value === 'EXTRA') {
                            let details: any = null;
                            try { details = rec.details ? JSON.parse(rec.details) : null; } catch (e) { }
                            const justificationId = details?.justification_id;
                            const reason = reinforcementJustifications.find(j => j.id === justificationId || j.reason === justificationId)?.reason || justificationId || 'NÃO DEFINIDO';

                            const targetGroup = details?.group || 'Outros';
                            const pht = getPhtVigente(emp.history?.records, rec.startDate);
                            const originGroup = pht?.value || '?';

                            let shiftId = details?.shiftId;
                            let shiftName = '-';
                            if (targetGroup === 'ADM') { shiftName = 'ADM'; }
                            else {
                                if (shiftId) { shiftName = shifts.find(s => s.id === shiftId)?.name || '-'; }
                                else {
                                    const alloc = allocations.find(a => a.employeeId === emp.id && a.date === rec.startDate && a.status === 'EXTRA');
                                    shiftId = alloc?.shiftId || getShiftIdForGroupOnDate(recDate, targetGroup, shiftCycles);
                                    if (shiftId) shiftName = shifts.find(s => s.id === shiftId)?.name || '-';
                                }
                            }

                            const isReasonParada = (reason.includes('PARADA') && !reason.includes('COBERTURA')) || targetGroup === 'PARADA';
                            const hours = getReforcoHours(details, targetGroup);

                            allYearReforcos.push({
                                id: rec.id,
                                employeeId: emp.id,
                                employeeName: emp.shortName,
                                date: rec.startDate,
                                dayOfWeek: recDate.getDay(),
                                originGroup,
                                targetGroup: isReasonParada ? 'PARADA' : targetGroup,
                                shiftId: shiftId || null,
                                shiftName: isReasonParada ? 'PARADA' : shiftName,
                                reason,
                                hours,
                                origin: isReasonParada ? 'PARADA_MANUTENCAO' : (details?.origin || 'REFORCO')
                            });
                        } else if (rec.value === 'PERMUTA') {
                            annualTotalPermutas++;
                        }
                    } else if (rec.type === 'AUSENCIA' && rec.value === 'DÉBITO DE HORAS') {
                        let details: any = null;
                        try { details = rec.details ? JSON.parse(rec.details) : {}; } catch (e) { }
                        const duration = details.duration || 0;
                        if (duration > 0) {
                            const pht = getPhtVigente(emp.history?.records, rec.startDate);
                            allYearReforcos.push({
                                id: rec.id,
                                employeeId: emp.id,
                                employeeName: emp.shortName,
                                date: rec.startDate,
                                dayOfWeek: recDate.getDay(),
                                originGroup: pht?.value || 'Outros',
                                targetGroup: 'DÉBITO',
                                shiftId: null,
                                shiftName: 'DÉBITO',
                                reason: 'DÉBITO DE HORAS',
                                hours: -duration,
                                isDebit: true,
                                origin: details.origin
                            });
                        }
                    } else if (rec.type === 'PHTT') {
                        let details: any = null;
                        try { details = rec.details ? JSON.parse(rec.details) : null; } catch (e) { }
                        if (details?.isBankHours) {
                            const pht = getPhtVigente(emp.history?.records, rec.startDate);
                            allYearReforcos.push({
                                id: rec.id,
                                employeeId: emp.id,
                                employeeName: emp.shortName,
                                date: rec.startDate,
                                dayOfWeek: recDate.getDay(),
                                originGroup: pht?.value || '?',
                                targetGroup: 'PHTT',
                                shiftId: null,
                                shiftName: 'PHTT',
                                reason: 'PHTT',
                                hours: details.bankHoursValue || 0,
                                isPHTT: true
                            });
                        }
                    } else if (rec.type === 'PHT') {
                        const val = Number(rec.value || 0);
                        if (!isNaN(val) && val < 0) {
                            const pht = getPhtVigente(emp.history?.records, rec.startDate);
                            allYearReforcos.push({
                                id: rec.id,
                                employeeId: emp.id,
                                employeeName: emp.shortName,
                                date: rec.startDate,
                                dayOfWeek: recDate.getDay(),
                                originGroup: pht?.value || '?',
                                targetGroup: 'DÉBITO',
                                shiftId: null,
                                shiftName: 'AJUSTE PHT',
                                reason: 'AJUSTE SALDO',
                                hours: val,
                                isDebit: true
                            });
                        }
                    }
                }
            });
        });

        // 2. Aplicar Filtros (Cross-Filtering)
        const filteredYearReforcos = allYearReforcos.filter(r => {
            if (filterOriginGroup && r.originGroup !== filterOriginGroup) return false;
            if (filterTargetGroup && r.targetGroup !== filterTargetGroup) return false;
            if (filterShift && r.shiftName !== filterShift) return false;
            if (filterDayOfWeek !== null && r.dayOfWeek !== filterDayOfWeek) return false;
            if (filterReason && r.reason !== filterReason) return false;
            return true;
        });

        // 3. Agregações Finais
        const monthsData = Array.from({ length: 12 }, (_, i) => ({
            monthIndex: i,
            monthName: MONTHS[i],
            totalReforcos: 0,
            totalReforcoHours: 0,
            totalAbsenceDays: 0,
            absencesByReason: {} as Record<string, number>
        }));

        const consolidated = {
            totalReforcos: 0,
            totalReforcoHours: 0,
            totalParadaHours: 0,
            totalPHTTHours: 0,
            totalAbsenceDays: 0,
            totalPermutas: annualTotalPermutas,
            totalFerias: annualTotalFerias,
            totalDiarioHours: 0,
            totalDebitHours: 0,
            topAbsenceReason: { reason: 'Nenhum', days: 0 },
            topReasons: [] as string[],
            reasonColors: {} as Record<string, string>
        };

        const reforcosByGroup: Record<string, number> = {};
        const reforcosByOriginGroup: Record<string, number> = {};
        const reforcosByShift: Record<string, number> = {};
        const reforcosByDayOfWeek: Record<number, number> = {};
        const reforcosByReason: Record<string, number> = {};

        filteredYearReforcos.forEach(r => {
            const date = new Date(r.date + 'T00:00:00');
            const m = date.getMonth();
            const isParada = r.origin === 'PARADA_MANUTENCAO';

            if (isParada) {
                consolidated.totalParadaHours += r.hours;
                if (employeesStats[r.employeeId]) {
                    // Aqui não temos um campo 'paradaHours' no employeesStats original, 
                    // mas podemos adicionar ou simplesmente ignorar se não usado no ranking
                }
            } else if (r.isDebit) {
                consolidated.totalReforcoHours += r.hours;
                consolidated.totalDebitHours += Math.abs(r.hours);
                monthsData[m].totalReforcoHours += r.hours;
                if (employeesStats[r.employeeId]) {
                    employeesStats[r.employeeId].totalReforcoHours += r.hours;
                    employeesStats[r.employeeId].totalDebitoHours += Math.abs(r.hours);
                }
            } else if (r.isPHTT) {
                consolidated.totalReforcoHours += r.hours;
                consolidated.totalPHTTHours += r.hours;
                monthsData[m].totalReforcoHours += r.hours;
                if (employeesStats[r.employeeId]) {
                    employeesStats[r.employeeId].totalReforcoHours += r.hours;
                }
            } else {
                consolidated.totalReforcos++;
                consolidated.totalReforcoHours += r.hours;
                consolidated.totalDiarioHours += r.hours;
                monthsData[m].totalReforcos++;
                monthsData[m].totalReforcoHours += r.hours;

                reforcosByGroup[r.targetGroup] = (reforcosByGroup[r.targetGroup] || 0) + 1;
                reforcosByOriginGroup[r.originGroup] = (reforcosByOriginGroup[r.originGroup] || 0) + 1;
                reforcosByShift[r.shiftName] = (reforcosByShift[r.shiftName] || 0) + 1;
                reforcosByDayOfWeek[r.dayOfWeek] = (reforcosByDayOfWeek[r.dayOfWeek] || 0) + 1;
                reforcosByReason[r.reason] = (reforcosByReason[r.reason] || 0) + 1;

                if (employeesStats[r.employeeId]) {
                    employeesStats[r.employeeId].totalReforcos++;
                    employeesStats[r.employeeId].totalReforcoHours += r.hours;
                }
            }
        });

        // Re-processar ausências por mês (para o gráfico de evolução)
        employees.filter(e => !e.isSupport && e.status === 'ACTIVE').forEach(emp => {
            (emp.history?.records || []).filter(r => r.type === 'AUSENCIA' && r.value !== 'DÉBITO DE HORAS' && r.value !== 'APOSENTADORIA' && r.value !== 'PARADA' && r.value !== 'PARADA DE MANUTENÇÃO').forEach(rec => {
                const start = new Date(rec.startDate + 'T00:00:00');
                const yearStart = new Date(year, 0, 1);
                const yearEnd = new Date(year, 11, 31);
                const end = rec.endDate ? new Date(rec.endDate + 'T00:00:00') : yearEnd;
                const loopStart = start > yearStart ? start : yearStart;
                const loopEnd = end < yearEnd ? end : yearEnd;

                let current = new Date(loopStart);
                while (current <= loopEnd) {
                    const group = getOriginalGroupOnDate(emp, current);
                    let shouldWork = group === 'ADM' ? !isNonWorkingDay(current, extraHolidays) : (group ? getShiftIdForGroupOnDate(current, group, shiftCycles) !== null : false);
                    if (shouldWork) {
                        const m = current.getMonth();
                        monthsData[m].totalAbsenceDays++;
                        monthsData[m].absencesByReason[rec.value] = (monthsData[m].absencesByReason[rec.value] || 0) + 1;
                        consolidated.totalAbsenceDays++;
                    }
                    current.setDate(current.getDate() + 1);
                }
            });
        });

        let maxReason = { reason: 'Nenhum', days: 0 };
        Object.entries(totalAbsencesByReason).forEach(([r, c]) => {
            if (c > maxReason.days) maxReason = { reason: r, days: c };
        });
        consolidated.topAbsenceReason = maxReason;

        const sortedReasons = Object.entries(totalAbsencesByReason).sort((a, b) => b[1] - a[1]);
        const top5Reasons = sortedReasons.slice(0, 5).map(r => r[0]);
        consolidated.topReasons = top5Reasons;
        top5Reasons.forEach((reason, idx) => { consolidated.reasonColors[reason] = ABSENCE_COLORS[idx]; });
        consolidated.reasonColors['Outros'] = ABSENCE_COLORS[5];

        const rankingReforcos = Object.values(employeesStats)
            .filter(e => e.totalReforcos > 0 || e.totalDebitoHours > 0)
            .sort((a, b) => b.totalReforcoHours - a.totalReforcoHours);

        const rankingAbsences = Object.values(employeesStats)
            .filter(e => e.totalAbsenceDays > 0)
            .sort((a, b) => b.totalAbsenceDays - a.totalAbsenceDays);

        return {
            monthsData,
            consolidated,
            rankingReforcos,
            rankingAbsences,
            employeesStats,
            allReasons: Object.keys(totalAbsencesByReason),
            reforcosByGroup,
            reforcosByOriginGroup,
            reforcosByShift,
            reforcosByDayOfWeek,
            reforcosByReason,
            absencesByType: annualAbsencesByType
        };

    }, [employees, selectedDate, fallbackShiftHours, generalSettings, shifts, allocations, reinforcementJustifications, sectorId, shiftCycles, maintenanceStops, stopAllocations, filterDayOfWeek, filterOriginGroup, filterReason, filterShift, filterTargetGroup]);


    // --- CÁLCULO DE TIMELINE DE REFORÇOS ---
    const timelineData = useMemo(() => {
        if (selectedTimelineEmployees.length === 0) return { months: [], series: [] };

        const startYear = timelineStartYear;
        const endYear = timelineEndYear;

        // Gerar lista de meses no período
        const months: { year: number, month: number, label: string }[] = [];
        for (let y = startYear; y <= endYear; y++) {
            for (let m = 0; m < 12; m++) {
                months.push({ year: y, month: m, label: `${MONTHS[m].substring(0, 3)}/${y}` });
            }
        }

        // Calcular dados para cada empregado selecionado
        const series = selectedTimelineEmployees.map(empId => {
            const emp = employees.find(e => e.id === empId);
            const counts = months.map(m => {
                return emp?.history.records.filter(r => {
                    if (r.type !== 'REFORCO' || (r.value !== 'REFORCO' && r.value !== 'EXTRA')) return false;
                    const d = new Date(r.startDate + 'T00:00:00');
                    return d.getFullYear() === m.year && d.getMonth() === m.month;
                }).length || 0;
            });

            return {
                id: empId,
                name: emp?.shortName || '?',
                counts
            };
        });

        return { months: months.map(m => m.label), series };
    }, [employees, selectedTimelineEmployees, timelineStartYear, timelineEndYear]);

    const maxTimelineValue = useMemo(() => {
        let max = 10;
        timelineData.series.forEach(s => {
            s.counts.forEach(c => {
                if (c > max) max = c;
            });
        });
        return Math.ceil(max / 5) * 5;
    }, [timelineData]);

    const saldoAFData = useMemo(() => {
        const yearStr = selectedDate.getFullYear().toString();
        const baseData = employees
            .map(emp => {
                const saldo = getYearlyAccumulatedSaldoAF(emp, selectedDate.getFullYear());
                const banco = getYearlyAccumulatedPHTTBankHours(emp, selectedDate.getFullYear());
                const grupo = getOriginalGroupOnDate(emp, new Date()) || '-';
                const hasPHTT = emp.history?.records?.some(r =>
                    r.type === 'PHTT' && r.startDate.startsWith(yearStr)
                );
                return { emp, saldo, banco, hasPHTT, grupo };
            })
            .filter(item => {
                const hasData = item.hasPHTT || item.saldo !== 0 || item.banco !== 0;
                if (!hasData) return false;
                if (hideZeroSaldo) {
                    return item.saldo !== 0 || item.banco !== 0;
                }
                return true;
            });

        return [...baseData].sort((a, b) => {
            let valA: any;
            let valB: any;

            if (saldoAFSort.key === 'name') {
                valA = a.emp.shortName;
                valB = b.emp.shortName;
            } else if (saldoAFSort.key === 'grupo') {
                valA = a.grupo;
                valB = b.grupo;
            } else if (saldoAFSort.key === 'saldo') {
                valA = a.saldo;
                valB = b.saldo;
            } else {
                valA = a.banco;
                valB = b.banco;
            }

            const modifier = saldoAFSort.direction === 'asc' ? 1 : -1;

            if (typeof valA === 'string') {
                return valA.localeCompare(valB) * modifier;
            }
            return (valA - valB) * modifier;
        });
    }, [employees, selectedDate, saldoAFSort, hideZeroSaldo]);


    // Auxiliares para Gráficos Gerais
    const maxReforcoGroup = Math.max(...Object.keys(stats.reforcosByGroup).map(g => (stats.reforcosByGroup[g] || 0) + (stats.projectedByGroup[g] || 0)), 1);
    const maxReforcoOriginGroup = Math.max(...Object.keys(stats.reforcosByOriginGroup).map(g => (stats.reforcosByOriginGroup[g] || 0) + (stats.projectedByOriginGroup[g] || 0)), 1);
    const maxReforcoShift = Math.max(...Object.keys(stats.reforcosByShift).map(s => (stats.reforcosByShift[s] || 0) + (stats.projectedByShift[s] || 0)), 1);
    const maxReforcoDay = Math.max(...[0, 1, 2, 3, 4, 5, 6].map(d => (stats.reforcosByDayOfWeek[d] || 0) + (stats.projectedByDayOfWeek[d] || 0)), 1);
    const maxEmployeeCount = stats.topEmployees.length > 0 ? stats.topEmployees[0].count : 1;

    // Postos onde os reforços realizados foram alocados, ordenados por volume.
    // Vagas ainda não preenchidas NÃO entram aqui — elas têm gráfico próprio.
    const stationChartRows = useMemo(() => {
        return Object.entries(stats.reforcosByStation)
            .map(([name, count]) => ({ name, count }))
            .filter(row => row.count > 0)
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    }, [stats.reforcosByStation]);

    const maxReforcoStation = Math.max(...stationChartRows.map(r => r.count), 1);
    const totalReforcoStation = stationChartRows.reduce((sum, r) => sum + r.count, 0);

    // Vagas de reforço em aberto no restante do mês, agregadas pelo PRÓPRIO posto vago.
    //
    // Usa o MESMO núcleo da linha "VAGAS REFORÇO" do Diário e da Lista de Reforços
    // (`calculateReinforcementNeeds`), contando cada célula vaga uma vez no posto onde ela
    // está aberta (`vacancyDetails`) — o total do card bate com a soma da linha VAGAS REFORÇO
    // do Diário. (Antes espalhávamos a vaga por todos os `usefulSkills` — o posto vago mais a
    // cadeia que poderia remanejar —, o que inflava cada posto muito além das vagas reais dele.)
    // As vagas ADM entram à parte via calculateAdmOpenVacancies (ver adiante).
    const vacancyStats = useMemo(() => {
        const todayStr = getTodayLocal();
        const monthStart = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1);
        const monthEnd = new Date(selectedDate.getFullYear(), selectedDate.getMonth() + 1, 0);
        const today = new Date(todayStr + 'T00:00:00');

        // Vaga em aberto só existe daqui para frente; dias passados já se resolveram.
        const start = today > monthStart ? today : monthStart;
        const daysToLookAhead = start > monthEnd ? 0 : differenceInDays(start, monthEnd) + 1;

        const byStation: Record<string, { count: number; direct: number; byGroup: Record<string, number> }> = {};
        let totalOpen = 0;
        let internas = 0;

        if (daysToLookAhead > 0) {
            const needs = calculateReinforcementNeeds(
                employees,
                workStations as WorkStationWithConfig[],
                monthAllocationsMerged,
                shiftCycles,
                start,
                daysToLookAhead,
                0,
                reinforcementJustifications,
                undefined,
                workStationConfigs,
                { identificarCoberturaInterna: false }
            );

            needs.forEach(need => {
                // Filtro interativo: o gráfico "Grupo Solicitante" (filterTargetGroup)
                // recorta as vagas em aberto pelo grupo escalado que ficou desfalcado.
                if (filterTargetGroup && need.scheduledGroup !== filterTargetGroup) return;
                totalOpen += need.vacancies;
                internas += need.vagasInternas;
                // Conta a vaga no PRÓPRIO posto vago (vacancyDetails traz uma entrada por vaga,
                // igual às células vazias da linha VAGAS REFORÇO do Diário). Antes espalhávamos
                // need.vacancies por todos os usefulSkills (posto vago + cadeia que poderia
                // remanejar), o que inflava cada posto muito além das vagas reais dele.
                // Cada vaga é atribuída ao grupo escalado (need.scheduledGroup) daquele turno,
                // para colorir a barra do posto proporcionalmente por grupo (ex.: metade G1,
                // metade G5), com as mesmas cores dos grupos no Diário.
                need.vacancyDetails.forEach(stationName => {
                    if (!byStation[stationName]) byStation[stationName] = { count: 0, direct: 0, byGroup: {} };
                    byStation[stationName].count += 1;
                    byStation[stationName].direct += 1;
                    byStation[stationName].byGroup[need.scheduledGroup] = (byStation[stationName].byGroup[need.scheduledGroup] || 0) + 1;
                });
            });

            // Vagas ADM em aberto — os postos administrativos não passam pelo núcleo operacional
            // de calculateReinforcementNeeds (que percorre só os turnos G1..G5) e sua ocupação
            // não está em daily_allocations por stationId: é derivada dos registros do empregado
            // (REFORCO/TROCA_ADM/PHTT/PHT com admStationId). calculateAdmOpenVacancies espelha a
            // mesma resolução da grade do Diário e conta o que falta para o minOperators de cada
            // posto ADM — capturando postos de fato vazios (ex.: OPMAN U-650 sem ninguém escalado).
            // O grupo solicitante dessas vagas é sempre 'ADM', logo só entram sem filtro ou com ADM.
            if (!filterTargetGroup || filterTargetGroup === 'ADM') {
                const admVac = calculateAdmOpenVacancies(
                    employees,
                    adminStations as WorkStationWithConfig[],
                    monthAllocationsMerged,
                    shiftCycles,
                    start,
                    monthEnd,
                    workStationConfigs,
                    extraHolidays
                );
                totalOpen += admVac.total;
                Object.entries(admVac.byStation).forEach(([name, count]) => {
                    if (!byStation[name]) byStation[name] = { count: 0, direct: 0, byGroup: {} };
                    byStation[name].count += count;
                    byStation[name].direct += count; // posto ADM cobre a própria vaga
                });
            }
        }

        // Postos ADM (OPMAN, GPI, ...) são contados por método próprio; marcamos cada linha
        // para separar visualmente "Turno" de "ADM" no card, com subtotais independentes.
        const adminStationNames = new Set((adminStations as WorkStation[]).map(s => s.name));

        const rows = Object.entries(byStation)
            .map(([name, v]) => ({ name, count: v.count, direct: v.direct, byGroup: v.byGroup, isAdm: adminStationNames.has(name) }))
            .filter(row => row.count > 0)
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

        const admTotal = rows.filter(r => r.isAdm).reduce((s, r) => s + r.count, 0);
        const turnoTotal = totalOpen - admTotal;

        return { rows, totalOpen, internas, admTotal, turnoTotal };
    }, [employees, workStations, workStationConfigs, monthAllocationsMerged, shiftCycles, selectedDate, reinforcementJustifications, filterTargetGroup, adminStations, extraHolidays]);

    const vacancyChartRows = vacancyStats.rows;
    const totalOpenVacancies = vacancyStats.totalOpen;
    const vacancyTurnoRows = vacancyChartRows.filter(r => !r.isAdm);
    const vacancyAdmRows = vacancyChartRows.filter(r => r.isAdm);

    // Cor de cada grupo (mesma classe Tailwind configurada no ciclo e usada no Diário),
    // para pintar as barras de vagas de turno proporcionalmente por grupo escalado.
    const groupColorByCode = useMemo(() => {
        const map: Record<string, string> = {};
        (shiftCycles || []).forEach(cycle => {
            (cycle.groups || []).forEach(g => { if (g.code) map[g.code] = g.color; });
        });
        return map;
    }, [shiftCycles]);

    // A cor não codifica o posto (cada barra já é rotulada) — só separa os casos
    // em que o reforço não caiu em um posto real.
    const getStationColor = (name: string) => {
        if (name === STATION_TRAINING_LABEL) return '#0ea5e9';
        if (name === STATION_EXTRA_LABEL) return '#f59e0b';   // âmbar, como a faixa EXTRAS do Diário
        if (name === STATION_REMOVED_LABEL) return '#94a3b8';
        return '#6366f1';
    };

    // Auxiliares para Gráficos Anuais
    const maxAnnualReforcoGroup = Math.max(...Object.values(annualStats.reforcosByGroup), 1);
    const maxAnnualReforcoOriginGroup = Math.max(...Object.values(annualStats.reforcosByOriginGroup), 1);
    const maxAnnualReforcoShift = Math.max(...Object.values(annualStats.reforcosByShift), 1);
    const maxAnnualReforcoDay = Math.max(...[0, 1, 2, 3, 4, 5, 6].map(d => annualStats.reforcosByDayOfWeek[d] || 0), 1);

    /**
     * Retorna a classe CSS de cor de fundo para um grupo específico.
     * @param {string} code O código do grupo.
     * @returns {string} A classe CSS de cor de fundo.
     */
    const getGroupBg = (code: string) => {
        if (code === 'ADM') return 'bg-slate-400';
        const g = shiftGroups.find(sg => sg.code === code);
        if (g) return g.color;
        return 'bg-slate-300';
    };

    /**
     * Retorna a classe CSS para a cor do badge de um grupo, incluindo opacidade e cor do texto.
     * @param {string} code O código do grupo.
     * @returns {string} A classe CSS para a cor do badge.
     */
    const getGroupBadgeColor = (code: string) => {
        const g = shiftGroups.find(sg => sg.code === code);
        if (g) return g.color.replace('bg-', 'bg-opacity-20 text-').replace('200', '700').replace('300', '700').replace('400', '800').replace('500', '800');
        return 'bg-slate-200 text-slate-700';
    };

    /**
     * Renderiza o componente de navegação de data (mês/ano).
     * Permite avançar e retroceder entre os meses.
     * @returns {JSX.Element} O componente de navegação de data.
     */
    const renderDateNavigator = () => (
        <div className="w-full">
            <div className="bg-white rounded-lg shadow-sm border border-slate-200 p-3 flex items-center justify-between w-full">
                <button onClick={handlePrevMonth} className="p-2 hover:bg-slate-100 rounded-full text-slate-600"><ChevronLeft size={20} /></button>
                <div className="text-center flex-1">
                    <div className="text-xs text-slate-400 font-bold uppercase">Mês de Referência</div>
                    <div className="font-bold text-xl text-slate-800">{MONTHS[selectedDate.getMonth()]} {selectedDate.getFullYear()}</div>
                </div>
                <button onClick={handleNextMonth} className="p-2 hover:bg-slate-100 rounded-full text-slate-600"><ChevronRight size={20} /></button>
            </div>
        </div>
    );

    return (
        <div className="flex flex-col h-full bg-slate-100 p-6 overflow-hidden">
            {/* Navegação por Abas (Largura Total) */}
            <div className="mb-4 shrink-0 overflow-x-auto pb-1">
                <div className="flex bg-white rounded-lg p-1 shadow-sm border border-slate-200 w-full min-w-max">
                    <button
                        onClick={() => handleTabChange('RANKING')}
                        className={`px-4 py-2 text-sm font-bold rounded-md transition-all whitespace-nowrap ${activeTab === 'RANKING' ? 'bg-blue-600 text-white shadow' : 'text-slate-500 hover:bg-slate-50'}`}
                    >
                        Ranking Horas Extras
                    </button>
                    <button
                        onClick={() => handleTabChange('GENERAL')}
                        className={`px-4 py-2 text-sm font-bold rounded-md transition-all whitespace-nowrap ${activeTab === 'GENERAL' ? 'bg-blue-600 text-white shadow' : 'text-slate-500 hover:bg-slate-50'}`}
                    >
                        Mensal
                    </button>
                    <button
                        onClick={() => handleTabChange('ANNUAL')}
                        className={`px-4 py-2 text-sm font-bold rounded-md transition-all whitespace-nowrap ${activeTab === 'ANNUAL' ? 'bg-blue-600 text-white shadow' : 'text-slate-500 hover:bg-slate-50'}`}
                    >
                        Anual
                    </button>
                    <button
                        onClick={() => handleTabChange('TRAINING')}
                        className={`px-4 py-2 text-sm font-bold rounded-md transition-all whitespace-nowrap ${activeTab === 'TRAINING' ? 'bg-blue-600 text-white shadow' : 'text-slate-500 hover:bg-slate-50'}`}
                    >
                        Treinamentos
                    </button>
                    <button
                        onClick={() => handleTabChange('SALDO_AF')}
                        className={`px-4 py-2 text-sm font-bold rounded-md transition-all whitespace-nowrap ${activeTab === 'SALDO_AF' ? 'bg-blue-600 text-white shadow' : 'text-slate-500 hover:bg-slate-50'}`}
                    >
                        Saldo AF
                    </button>
                    <button
                        onClick={() => handleTabChange('WORKFORCE')}
                        className={`px-4 py-2 text-sm font-bold rounded-md transition-all whitespace-nowrap ${activeTab === 'WORKFORCE' ? 'bg-blue-600 text-white shadow' : 'text-slate-500 hover:bg-slate-50'}`}
                    >
                        Efetivo
                    </button>
                </div>
            </div>

            <div className="flex-1 overflow-auto">
                {/* ABA MENSAL */}
                {activeTab === 'GENERAL' && (
                    <div className="w-full space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300 p-2">
                        {/* Navegador de Data (Largura Total) */}
                        <div className="flex flex-col md:flex-row justify-between items-center gap-4">
                            {renderDateNavigator()}

                            {(filterOriginGroup || filterTargetGroup || filterShift || filterDayOfWeek !== null || filterReason || filterStation) && (
                                <button
                                    onClick={() => {
                                        setFilterOriginGroup(null);
                                        setFilterTargetGroup(null);
                                        setFilterShift(null);
                                        setFilterDayOfWeek(null);
                                        setFilterReason(null);
                                        setFilterStation(null);
                                    }}
                                    className="flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg text-sm font-bold transition-colors border border-slate-200 shadow-sm"
                                >
                                    <X size={16} /> Limpar Filtros Interativos
                                </button>
                            )}
                        </div>

                        {/* Linha 1: distribuição dos reforços */}
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
                            {/* Gráfico: Grupo Solicitante */}
                            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
                                <div className="flex items-center gap-2 mb-6">
                                    <div className="p-2 bg-green-100 rounded-lg text-green-700"><BarChart2 size={20} /></div>
                                    <h3 className="font-bold text-slate-700 text-sm">Grupo Solicitante</h3>
                                </div>

                                <div className="flex items-end gap-2 h-44 pt-2">
                                    {Object.entries(stats.reforcosByGroup).sort((a, b) => a[0].localeCompare(b[0])).map(([group, count]) => {
                                        const projectedCount = stats.projectedByGroup[group] || 0;
                                        const total = (count as number) + projectedCount;
                                        return (
                                            <div
                                                key={group}
                                                onClick={() => setFilterTargetGroup(filterTargetGroup === group ? null : group)}
                                                className={`flex-1 flex flex-col items-center gap-1 group cursor-pointer h-full justify-end transition-opacity ${filterTargetGroup && filterTargetGroup !== group ? 'opacity-30' : 'opacity-100'}`}
                                            >
                                                <div className={`text-[11px] font-bold mb-0.5 transition-colors ${filterTargetGroup === group ? 'text-blue-600' : total > 0 ? 'text-slate-700' : 'text-transparent'}`}>{total}</div>
                                                <div className="w-full flex flex-col justify-end rounded-sm overflow-hidden" style={{ height: `${Math.max((total / maxReforcoGroup) * 100, 4)}%` }}>
                                                    {projectedCount > 0 && (
                                                        <div
                                                            className={`w-full bg-slate-300 transition-all duration-500 group-hover:brightness-90`}
                                                            style={{ height: `${(projectedCount / total) * 100}%` }}
                                                            title={`Projetado: ${projectedCount}`}
                                                        ></div>
                                                    )}
                                                    {(count as number) > 0 && (
                                                        <div
                                                            className={`w-full transition-all duration-500 group-hover:brightness-90 ${getGroupBg(group)} ${filterTargetGroup === group ? 'ring-2 ring-inset ring-blue-500' : ''}`}
                                                            style={{ height: `${((count as number) / total) * 100}%` }}
                                                            title={`Realizado: ${count}`}
                                                        ></div>
                                                    )}
                                                </div>
                                                <div className={`text-[10px] font-bold mt-1.5 ${filterTargetGroup === group ? 'text-blue-600' : 'text-slate-500'}`}>{group}</div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Gráfico: Quem fez o reforço (Origem) */}
                            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
                                <div className="flex items-center gap-2 mb-6">
                                    <div className="p-2 bg-indigo-100 rounded-lg text-indigo-700"><Users size={20} /></div>
                                    <h3 className="font-bold text-slate-700 text-sm">Grupo que Forneceu</h3>
                                </div>

                                <div className="flex items-end gap-2 h-44 pt-2">
                                    {Object.entries(stats.reforcosByOriginGroup)
                                        .filter(([group, count]) => (count as number) + (stats.projectedByOriginGroup[group] || 0) > 0)
                                        .sort((a, b) => a[0].localeCompare(b[0]))
                                        .map(([group, count]) => {
                                            const projectedCount = stats.projectedByOriginGroup[group] || 0;
                                            const total = (count as number) + projectedCount;
                                            return (
                                                <div
                                                    key={group}
                                                    onClick={() => setFilterOriginGroup(filterOriginGroup === group ? null : group)}
                                                    className={`flex-1 flex flex-col items-center gap-1 group cursor-pointer h-full justify-end transition-opacity ${filterOriginGroup && filterOriginGroup !== group ? 'opacity-30' : 'opacity-100'}`}
                                                >
                                                    <div className={`text-[11px] font-bold mb-0.5 transition-colors ${filterOriginGroup === group ? 'text-blue-600' : total > 0 ? 'text-slate-700' : 'text-transparent'}`}>{total}</div>
                                                    <div className="w-full flex flex-col justify-end rounded-sm overflow-hidden" style={{ height: `${Math.max((total / maxReforcoOriginGroup) * 100, 4)}%` }}>
                                                        {projectedCount > 0 && (
                                                            <div
                                                                className="w-full bg-slate-300 transition-all duration-500 group-hover:brightness-90"
                                                                style={{ height: `${(projectedCount / total) * 100}%` }}
                                                                title={`Projetado: ${projectedCount}`}
                                                            ></div>
                                                        )}
                                                        {(count as number) > 0 && (
                                                            <div
                                                                className={`w-full transition-all duration-500 group-hover:brightness-90 ${getGroupBg(group)} ${filterOriginGroup === group ? 'ring-2 ring-inset ring-blue-500' : ''}`}
                                                                style={{ height: `${((count as number) / total) * 100}%` }}
                                                                title={`Realizado: ${count}`}
                                                            ></div>
                                                        )}
                                                    </div>
                                                    <div className={`text-[10px] font-bold mt-1.5 ${filterOriginGroup === group ? 'text-blue-600' : 'text-slate-500'}`}>{group}</div>
                                                </div>
                                            );
                                        })}
                                </div>
                            </div>

                            {/* Gráfico: Turno das Horas Extras */}
                            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
                                <div className="flex items-center gap-2 mb-6">
                                    <div className="p-2 bg-amber-100 rounded-lg text-amber-700"><TrendingUp size={20} /></div>
                                    <h3 className="font-bold text-slate-700 text-sm">Turno das Horas Extras</h3>
                                </div>

                                <div className="space-y-3">
                                    {(() => {
                                        const allShifts = Array.from(new Set([...Object.keys(stats.reforcosByShift), ...Object.keys(stats.projectedByShift)]));
                                        return allShifts.sort((a, b) => ((stats.reforcosByShift[b] || 0) + (stats.projectedByShift[b] || 0)) - ((stats.reforcosByShift[a] || 0) + (stats.projectedByShift[a] || 0))).map(shift => {
                                            const count = stats.reforcosByShift[shift] || 0;
                                            const projectedCount = stats.projectedByShift[shift] || 0;
                                            const total = count + projectedCount;
                                            const isActive = filterShift === shift;

                                            return (
                                                <div
                                                    key={shift}
                                                    onClick={() => setFilterShift(isActive ? null : shift)}
                                                    className={`cursor-pointer transition-all ${filterShift && !isActive ? 'opacity-30' : 'opacity-100'}`}
                                                >
                                                    <div className="flex justify-between text-[10px] mb-1">
                                                        <span className={`font-bold ${isActive ? 'text-blue-600' : 'text-slate-700'}`}>{shift}</span>
                                                        <span className="text-slate-500">{total}</span>
                                                    </div>
                                                    <div className="w-full bg-slate-100 rounded-full h-1.5 flex overflow-hidden">
                                                        <div className={`h-1.5 transition-all ${isActive ? 'bg-blue-500' : 'bg-amber-400'}`} style={{ width: `${(count / maxReforcoShift) * 100}%` }}></div>
                                                        <div className={`h-1.5 bg-slate-300 transition-all`} style={{ width: `${(projectedCount / maxReforcoShift) * 100}%` }}></div>
                                                    </div>
                                                </div>
                                            );
                                        });
                                    })()}
                                    {Object.keys(stats.reforcosByShift).length === 0 && Object.keys(stats.projectedByShift).length === 0 && (
                                        <div className="text-center text-slate-400 py-4 text-[10px] italic">Nenhum registro.</div>
                                    )}
                                </div>
                            </div>

                            {/* Gráfico: Dia da Semana */}
                            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
                                <div className="flex items-center gap-2 mb-6">
                                    <div className="p-2 bg-purple-100 rounded-lg text-purple-700"><BarChart2 size={20} /></div>
                                    <h3 className="font-bold text-slate-700 text-sm">Dia da Semana</h3>
                                </div>

                                <div className="flex items-end gap-1.5 h-44 pt-2">
                                    {DAYS_OF_WEEK.map((day, idx) => {
                                        const count = stats.reforcosByDayOfWeek[idx] || 0;
                                        const projectedCount = stats.projectedByDayOfWeek[idx] || 0;
                                        const total = count + projectedCount;
                                        const isActive = filterDayOfWeek === idx;
                                        return (
                                            <div
                                                key={day}
                                                onClick={() => setFilterDayOfWeek(isActive ? null : idx)}
                                                className={`flex-1 flex flex-col items-center gap-1 group cursor-pointer h-full justify-end transition-opacity ${filterDayOfWeek !== null && !isActive ? 'opacity-30' : 'opacity-100'}`}
                                            >
                                                <div className={`text-[10px] font-bold mb-0.5 transition-colors ${isActive ? 'text-blue-600' : total > 0 ? 'text-slate-700' : 'text-transparent'}`}>{total}</div>
                                                <div className="w-full flex flex-col justify-end rounded-sm overflow-hidden" style={{ height: `${Math.max((total / maxReforcoDay) * 100, 4)}%` }}>
                                                    {projectedCount > 0 && (
                                                        <div
                                                            className={`w-full bg-slate-300 transition-all duration-500 group-hover:brightness-90`}
                                                            style={{ height: `${(projectedCount / total) * 100}%` }}
                                                            title={`Projetado: ${projectedCount}`}
                                                        ></div>
                                                    )}
                                                    {count > 0 && (
                                                        <div
                                                            className={`w-full transition-all duration-500 group-hover:brightness-90 ${isActive ? 'bg-blue-500' : 'bg-purple-400'}`}
                                                            style={{ height: `${(count / total) * 100}%` }}
                                                            title={`Realizado: ${count}`}
                                                        ></div>
                                                    )}
                                                </div>
                                                <div className={`text-[10px] font-bold mt-1.5 ${isActive ? 'text-blue-600' : 'text-slate-500'}`}>{day.slice(0, 3)}</div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>

                        {/* Linha 2: totais e detalhamentos */}
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-6">
                            {/* Balanço de Horas Extras */}
                            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
                                <PanelHeader
                                    tone="green"
                                    icon={<TrendingUp size={20} />}
                                    title="Balanço de Horas Extras"
                                    value={`${stats.totalReforcoHours + stats.totalParadaHours}h`}
                                    caption={stats.forecastReforcos > stats.totalReforcos ? 'Previsão de fechamento' : 'Neste mês'}
                                />

                                <div className="flex flex-col gap-1">
                                    <div className="flex justify-between items-center gap-3 text-[11px] text-slate-500 font-bold border-b border-slate-100 pb-1">
                                        <span>REFORÇOS:</span>
                                        <span className="text-emerald-700">{stats.totalDiarioHours > 0 ? '+' : ''}{stats.totalDiarioHours}h</span>
                                    </div>
                                    <div className="flex justify-between items-center gap-3 text-[11px] text-slate-500 font-bold border-b border-slate-100 pb-1">
                                        <span>DÉBITOS:</span>
                                        <span className="text-red-600">{stats.totalDebitHours}h</span>
                                    </div>
                                    <div className="flex justify-between items-center gap-3 text-[11px] text-slate-500 font-bold border-b border-slate-100 pb-1">
                                        <span>PHTT:</span>
                                        <span className="text-purple-600">{stats.totalPHTTHours !== 0 ? (stats.totalPHTTHours > 0 ? '+' : '') : ''}{stats.totalPHTTHours}h</span>
                                    </div>
                                    <div className="flex justify-between items-center gap-3 text-[11px] text-slate-500 font-bold border-b border-slate-100 pb-1">
                                        <span>BALANÇO PARADA:</span>
                                        <span className="text-orange-600">{stats.totalParadaHours !== 0 ? (stats.totalParadaHours > 0 ? '+' : '') : ''}{stats.totalParadaHours}h</span>
                                    </div>
                                    <div className="flex justify-between items-center gap-3 text-[11px] text-slate-500 font-bold border-b border-slate-100 pb-1">
                                        <span>PROJETADO/ABERTO:</span>
                                        <span className="text-blue-600 font-black">{(stats.totalOpenHours + stats.totalProjectedHours) > 0 ? '+' : ''}{stats.totalOpenHours + stats.totalProjectedHours}h</span>
                                    </div>
                                    <div className="flex justify-between items-center gap-3 text-[11px] text-slate-800 font-black pt-1.5 mt-0.5 border-t border-slate-200">
                                        <span>TOTAL ESTIMADO:</span>
                                        <span className="text-blue-900">{stats.forecastReforcoHours + stats.totalParadaHours}h</span>
                                    </div>
                                    {/* Permutas não entram na soma de horas — ficam como linha à parte */}
                                    <div className="flex justify-between items-center gap-3 text-[11px] text-slate-500 font-bold pt-1.5 mt-0.5 border-t border-slate-100">
                                        <span className="flex items-center gap-1.5"><ArrowLeftRight size={12} className="text-purple-500" /> PERMUTAS:</span>
                                        <span className="text-purple-700">{stats.totalPermutas} <span className="text-slate-400 font-medium">trocas</span></span>
                                    </div>
                                </div>
                            </div>

                            {/* Ausências: total + motivos */}
                            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 lg:col-span-1">
                                <PanelHeader
                                    tone="red"
                                    icon={<CalendarOff size={20} />}
                                    title="Ausências"
                                    value={stats.totalAusencias}
                                    caption="Dias efetivos (úteis)"
                                />

                                <div className="space-y-3">
                                    {Object.keys(stats.absencesByType).length === 0 ? (
                                        <div className="text-center text-slate-400 py-8 text-sm italic">Nenhuma ausência registrada.</div>
                                    ) : (
                                        Object.entries(stats.absencesByType).sort((a, b) => (b[1] as number) - (a[1] as number)).map(([type, count]) => {
                                            const percent = stats.totalAusencias > 0 ? Math.round(((count as number) / stats.totalAusencias) * 100) : 0;
                                            return (
                                                <div key={type}>
                                                    <div className="flex justify-between items-center text-xs mb-1 gap-2">
                                                        <span className="font-bold text-slate-700 truncate" title={type}>{type}</span>
                                                        <span className="text-slate-500 font-bold whitespace-nowrap">
                                                            {count as number} <span className="text-slate-400 font-medium">({percent}%)</span>
                                                        </span>
                                                    </div>
                                                    <div className="w-full bg-slate-100 rounded-full h-2">
                                                        <div className="bg-red-400 h-2 rounded-full transition-all duration-500" style={{ width: `${((count as number) / stats.totalAusencias) * 100}%` }}></div>
                                                    </div>
                                                </div>
                                            );
                                        })
                                    )}
                                </div>
                            </div>

                            {/* Reforços: total + motivos */}
                            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 lg:col-span-1">
                                <PanelHeader
                                    tone="blue"
                                    icon={<DollarSign size={20} />}
                                    title="Motivo dos reforços"
                                    value={`${stats.totalReforcos} (${stats.totalReforcoHours}h)`}
                                    caption={stats.forecastReforcos > stats.totalReforcos
                                        ? (stats.forecastVagasInternas > 0
                                            ? <span className="inline-flex items-center gap-1" title="Das vagas projetadas, as remanejáveis: fecham cancelando um treinamento ou tirando alguém do Extras">
                                                Total estimado: {stats.forecastReforcos} · <CornerUpLeft size={11} strokeWidth={3} className="text-sky-600" />{stats.forecastVagasInternas} remanejáveis
                                            </span>
                                            : `Total estimado: ${stats.forecastReforcos}`)
                                        : 'Neste mês'}
                                />

                                {Object.keys(stats.reforcosByReason).length === 0 ? (
                                    <div className="text-center text-slate-400 py-8 text-sm italic">Nenhum reforço registrado.</div>
                                ) : (
                                    <div className="flex flex-col items-center gap-4">
                                        {/* Gráfico de Pizza Simples com CSS */}
                                        <div
                                            className="w-24 h-24 rounded-full shadow-inner relative"
                                            style={{
                                                background: `conic-gradient(${(() => {
                                                    let currentPercent = 0;
                                                    const REASON_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316'];
                                                    const entries = Object.entries(stats.reforcosByReason)
                                                        .filter(([_, count]) => count > 0)
                                                        .sort((a, b) => {
                                                            if (a[0] === 'PROJETADO') return -1;
                                                            if (b[0] === 'PROJETADO') return 1;
                                                            return b[1] - a[1];
                                                        });
                                                    const total = entries.reduce((acc, [_, count]) => acc + count, 0);

                                                    return entries.map(([reason, count], idx) => {
                                                        const start = currentPercent;
                                                        const end = start + (count / total) * 100;
                                                        currentPercent = end;
                                                        const color = (reason === 'PROJETADO') ? '#d1d5db' : REASON_COLORS[idx % REASON_COLORS.length];
                                                        return `${color} ${start}% ${end}%`;
                                                    }).join(', ');
                                                })()})`
                                            }}
                                        >
                                            <div className="absolute inset-0 rounded-full border border-black/5"></div>
                                        </div>

                                        {/* Legenda */}
                                        <div className="w-full space-y-2">
                                            {(() => {
                                                const entries = Object.entries(stats.reforcosByReason)
                                                    .filter(([_, count]) => count > 0)
                                                    .sort((a, b) => {
                                                        if (a[0] === 'PROJETADO') return -1;
                                                        if (b[0] === 'PROJETADO') return 1;
                                                        return b[1] - a[1];
                                                    });
                                                const total = entries.reduce((acc, [_, count]) => acc + count, 0);
                                                const REASON_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316'];

                                                return entries.map(([reason, count], idx) => {
                                                    const color = (reason === 'PROJETADO') ? '#d1d5db' : REASON_COLORS[idx % REASON_COLORS.length];
                                                    const percent = Math.round((count / total) * 100);
                                                    const isActive = filterReason === reason;

                                                    return (
                                                        <React.Fragment key={reason}>
                                                            <div
                                                                onClick={() => setFilterReason(isActive ? null : reason)}
                                                                className={`flex items-center justify-between text-xs cursor-pointer hover:bg-slate-50 p-1 rounded transition-all ${filterReason && !isActive ? 'opacity-30' : 'opacity-100'} ${isActive ? 'bg-blue-50 font-bold' : ''}`}
                                                            >
                                                                <div className="flex items-center gap-2">
                                                                    <div className="w-3 h-3 rounded-sm" style={{ backgroundColor: color }}></div>
                                                                    <span className="font-medium text-slate-700 truncate max-w-[150px]" title={reason}>{reason}</span>
                                                                </div>
                                                                <span className="text-slate-500 font-bold">{count} ({percent}%)</span>
                                                            </div>
                                                            {reason === 'PROJETADO' && <div className="border-b border-slate-100 my-1"></div>}
                                                        </React.Fragment>
                                                    );
                                                });
                                            })()}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Posto do Reforço */}
                            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 lg:col-span-1">
                                <PanelHeader
                                    tone="indigo"
                                    icon={<Layout size={20} />}
                                    title="Posto do Reforço"
                                    value={totalReforcoStation}
                                    caption="Reforços realizados"
                                />

                                {stationChartRows.length === 0 ? (
                                    <div className="text-center text-slate-400 py-8 text-sm italic">Nenhum reforço realizado neste mês.</div>
                                ) : (
                                    <div className="space-y-3">
                                        {stationChartRows.map(row => {
                                            const isActive = filterStation === row.name;
                                            const percent = totalReforcoStation > 0 ? Math.round((row.count / totalReforcoStation) * 100) : 0;

                                            return (
                                                <div
                                                    key={row.name}
                                                    onClick={() => setFilterStation(isActive ? null : row.name)}
                                                    className={`cursor-pointer rounded transition-all hover:bg-slate-50 ${filterStation && !isActive ? 'opacity-30' : 'opacity-100'} ${isActive ? 'bg-blue-50 ring-1 ring-blue-200' : ''}`}
                                                >
                                                    <div className="flex justify-between items-center text-xs mb-1 gap-2">
                                                        <span className="font-bold text-slate-700 truncate" title={row.name}>{row.name}</span>
                                                        <span className="text-slate-500 font-bold whitespace-nowrap">
                                                            {row.count} <span className="text-slate-400 font-medium">({percent}%)</span>
                                                        </span>
                                                    </div>
                                                    <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                                                        <div
                                                            className="h-2 rounded-full transition-all duration-500"
                                                            style={{ width: `${(row.count / maxReforcoStation) * 100}%`, backgroundColor: getStationColor(row.name) }}
                                                        ></div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                            {/* Vagas de reforço ainda não preenchidas */}
                            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 lg:col-span-1">
                                <PanelHeader
                                    tone="slate"
                                    icon={<Target size={20} />}
                                    title="Vagas em Aberto"
                                    value={totalOpenVacancies}
                                    caption={<>
                                        {filterTargetGroup
                                            ? <span className="text-blue-600">Grupo solicitante {filterTargetGroup} · restante do mês</span>
                                            : "Vagas por posto · restante do mês"}
                                        {vacancyStats.internas > 0 && (
                                            <span
                                                className="flex items-center gap-1 text-sky-700"
                                                title="Vagas remanejáveis: fecham cancelando um treinamento ou tirando alguém do Extras. Só conta turno que já tem gente alocada no treinamento ou no Extras."
                                            >
                                                {totalOpenVacancies - vacancyStats.internas} necessárias + <CornerUpLeft size={11} strokeWidth={3} />{vacancyStats.internas} remanejáveis
                                            </span>
                                        )}
                                    </>}
                                />

                                {vacancyChartRows.length === 0 ? (
                                    <div className="text-center text-slate-400 py-8 text-sm italic">Nenhuma vaga em aberto no restante do mês.</div>
                                ) : (
                                    <div className="space-y-5">
                                        {[
                                            { label: 'Turno', rows: vacancyTurnoRows, total: vacancyStats.turnoTotal },
                                            { label: 'ADM', rows: vacancyAdmRows, total: vacancyStats.admTotal },
                                        ].filter(section => section.rows.length > 0).map(section => (
                                            <div key={section.label} className="space-y-3">
                                                {/* Cabeçalho da seção com subtotal próprio (ADM e Turno não se misturam). */}
                                                <div className="flex justify-between items-center border-b border-slate-100 pb-1">
                                                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{section.label}</span>
                                                    <span className="text-[11px] font-bold text-slate-700">{section.total} <span className="text-slate-400 font-medium">vaga(s)</span></span>
                                                </div>
                                                {section.label === 'Turno' && (() => {
                                                    // Legenda das cores por grupo escalado presentes nas vagas de turno.
                                                    const codes = Array.from(new Set(section.rows.flatMap(r => Object.keys(r.byGroup)))).sort();
                                                    if (codes.length === 0) return null;
                                                    return (
                                                        <div className="flex flex-wrap gap-x-3 gap-y-1 -mt-1">
                                                            {codes.map(code => (
                                                                <span key={code} className="flex items-center gap-1 text-[10px] font-medium text-slate-500">
                                                                    <span className={`w-2.5 h-2.5 rounded-sm ${groupColorByCode[code] || 'bg-slate-400'}`}></span>
                                                                    {code}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    );
                                                })()}
                                                {section.rows.map(row => {
                                                    const isActive = filterStation === row.name;

                                                    return (
                                                        <div
                                                            key={row.name}
                                                            onClick={() => setFilterStation(isActive ? null : row.name)}
                                                            title={`${row.name}: ${row.count} de ${section.total} vaga(s) de ${section.label} em aberto no restante do mês`}
                                                            className={`cursor-pointer rounded transition-all hover:bg-slate-50 ${filterStation && !isActive ? 'opacity-30' : 'opacity-100'} ${isActive ? 'bg-blue-50 ring-1 ring-blue-200' : ''}`}
                                                        >
                                                            <div className="flex justify-between items-center text-xs mb-1 gap-2">
                                                                <span className="font-bold text-slate-700 truncate" title={row.name}>{row.name}</span>
                                                                <span className="text-slate-500 font-bold whitespace-nowrap">
                                                                    {row.count} <span className="text-slate-400 font-medium">de {section.total}</span>
                                                                </span>
                                                            </div>
                                                            <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden flex">
                                                                {(() => {
                                                                    // Segmenta a barra por grupo escalado (mesmas cores do Diário).
                                                                    // Postos ADM não têm grupo → barra sólida cinza.
                                                                    const groupSegs = Object.entries(row.byGroup).sort((a, b) => a[0].localeCompare(b[0]));
                                                                    if (groupSegs.length === 0) {
                                                                        return (
                                                                            <div
                                                                                className="h-2 bg-slate-400 transition-all duration-500"
                                                                                style={{ width: `${section.total > 0 ? (row.count / section.total) * 100 : 0}%` }}
                                                                            />
                                                                        );
                                                                    }
                                                                    return groupSegs.map(([code, cnt]) => (
                                                                        <div
                                                                            key={code}
                                                                            className={`h-2 transition-all duration-500 ${groupColorByCode[code] || 'bg-slate-400'}`}
                                                                            style={{ width: `${section.total > 0 ? (cnt / section.total) * 100 : 0}%` }}
                                                                            title={`${code}: ${cnt} vaga(s)`}
                                                                        />
                                                                    ));
                                                                })()}
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}

                {/* ABA RANKING HORAS EXTRAS */}
                {activeTab === 'RANKING' && (
                    <div className="w-full max-w-5xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300 p-2 mb-6">
                        {/* Navegador de Data - Sticky */}
                        <div className="sticky top-0 z-30 bg-slate-100 pb-2">
                            {renderDateNavigator()}
                        </div>

                        <div className="bg-white rounded-xl shadow-sm border border-slate-200">
                            <div className="p-6 border-b border-slate-200 flex flex-col sm:flex-row justify-between items-center bg-slate-50 sticky top-[76px] z-20 gap-4">
                                <div className="flex items-center gap-2">
                                    <div className="p-2 bg-amber-100 rounded-lg text-amber-700"><Medal size={20} /></div>
                                    <h3 className="font-bold text-slate-700">Ranking de Horas Extras</h3>
                                </div>

                                <div className="flex items-center gap-3">
                                    <div className="flex items-center gap-2 text-slate-500 text-[10px] font-bold uppercase tracking-wider">
                                        <Filter size={14} />
                                        <span>Filtrar Grupo:</span>
                                    </div>
                                    <select
                                        value={rankingGroupFilter}
                                        onChange={e => setRankingGroupFilter(e.target.value)}
                                        className="border border-slate-300 rounded-md p-1.5 text-sm w-32 bg-white font-bold cursor-pointer hover:border-blue-400 transition-colors"
                                    >
                                        <option value="ALL">TODOS</option>
                                        {shiftGroups.map(g => <option key={g.code} value={g.code}>{g.code}</option>)}
                                        <option value="ADM">ADM</option>
                                    </select>
                                </div>
                            </div>
                            <table className="w-full text-left text-sm">
                                <thead className="bg-white text-slate-500 uppercase text-xs border-b border-slate-100 sticky top-[152px] z-10 shadow-sm">
                                    <tr>
                                        <th className="p-4 font-bold w-16 text-center bg-white">Posição</th>
                                        <th className="p-4 font-bold bg-white">Empregado</th>
                                        <th className="p-4 font-bold bg-white">Grupo</th>
                                        <th className="p-4 font-bold text-right text-emerald-600 bg-white">Horas Extras</th>
                                        <th className="p-4 font-bold text-right text-red-600 bg-white">Débitos</th>
                                        <th className="p-4 font-bold text-right text-purple-700 bg-white">PHTT</th>
                                        <th className="p-4 font-bold text-right text-orange-600 bg-white">Parada</th>
                                        <th className="p-4 font-bold text-right text-blue-800 bg-white">Saldo (Horas)</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {(() => {
                                        const filteredData = stats.unfilteredTopEmployees.filter(item =>
                                            rankingGroupFilter === 'ALL' || item.group === rankingGroupFilter
                                        );

                                        if (filteredData.length === 0) {
                                            return <tr><td colSpan={8} className="p-8 text-center text-slate-400 italic">Nenhum registro para o filtro selecionado.</td></tr>;
                                        }

                                        return filteredData.map((item, idx) => {
                                            let rankIcon = <span className="font-bold text-slate-500">#{idx + 1}</span>;
                                            let rowClass = "hover:bg-slate-50";

                                            if (idx === 0) {
                                                rankIcon = <span className="w-6 h-6 rounded-full bg-yellow-100 text-yellow-700 flex items-center justify-center font-bold text-xs border border-yellow-300 shadow-sm">1º</span>;
                                                rowClass = "bg-yellow-50/30 hover:bg-yellow-50";
                                            } else if (idx === 1) {
                                                rankIcon = <span className="w-6 h-6 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center font-bold text-xs border border-slate-300 shadow-sm">2º</span>;
                                            } else if (idx === 2) {
                                                rankIcon = <span className="w-6 h-6 rounded-full bg-orange-100 text-orange-700 flex items-center justify-center font-bold text-xs border border-orange-300 shadow-sm">3º</span>;
                                            }

                                            return (
                                                <tr
                                                    key={item.id || idx}
                                                    className={`transition-colors ${rowClass} cursor-pointer`}
                                                    onClick={() => buildReforcoDetails(item.id, 'MONTH')}
                                                >
                                                    <td className="p-4 text-center flex justify-center items-center h-full">{rankIcon}</td>
                                                    <td className="p-4 font-bold text-slate-800">{item.name}</td>
                                                    <td className="p-4">
                                                        <span className={`text-xs font-bold px-2 py-1 rounded border border-transparent ${getGroupBadgeColor(item.group)}`}>
                                                            {item.group}
                                                        </span>
                                                    </td>
                                                    <td className="p-4 text-right">
                                                        <span className="text-emerald-600 font-bold text-xs">
                                                            {item.reinforcementHours > 0 ? `+${item.reinforcementHours}h` : '0h'}
                                                        </span>
                                                    </td>
                                                    <td className="p-4 text-right">
                                                        <span className="text-red-600 font-bold text-xs">
                                                            {item.debitHours > 0 ? `-${item.debitHours}h` : '0h'}
                                                        </span>
                                                    </td>
                                                    <td className="p-4 text-right">
                                                        <span className="text-purple-700 font-bold text-xs">
                                                            {item.phttHours !== 0 ? `${item.phttHours > 0 ? '+' : ''}${item.phttHours}h` : '0h'}
                                                        </span>
                                                    </td>
                                                    <td className="p-4 text-right">
                                                        <span className="text-orange-600 font-bold text-xs">
                                                            {item.paradaHours !== 0 ? `${item.paradaHours > 0 ? '+' : ''}${item.paradaHours}h` : '0h'}
                                                        </span>
                                                    </td>
                                                    <td className="p-4 text-right">
                                                        <span className={`${item.hours < 0 ? 'bg-red-100 text-red-800' : 'bg-blue-100 text-blue-800'} font-bold px-3 py-1 rounded-full`}>
                                                            {item.hours}h ({item.count})
                                                        </span>
                                                    </td>
                                                </tr>
                                            );
                                        });
                                    })()}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {/* ABA TREINAMENTOS */}
                {activeTab === 'TRAINING' && (
                    <div className="w-full animate-in fade-in slide-in-from-bottom-4 duration-300 space-y-4 p-2">

                        {/* KPI Cards */}
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 flex items-center gap-3">
                                <div className="p-2 bg-indigo-100 rounded-lg text-indigo-600 shrink-0"><GraduationCap size={18} /></div>
                                <div className="min-w-0">
                                    <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 truncate">Ativos</div>
                                    <div className="text-2xl font-black text-slate-800">{trainingKpis.active}</div>
                                </div>
                            </div>
                            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 flex items-center gap-3">
                                <div className="p-2 bg-amber-100 rounded-lg text-amber-600 shrink-0"><Clock size={18} /></div>
                                <div className="min-w-0">
                                    <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 truncate">Horas no Ano</div>
                                    <div className="text-2xl font-black text-slate-800">{trainingKpis.hoursThisYear}h</div>
                                </div>
                            </div>
                            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 flex items-center gap-3">
                                <div className="p-2 bg-blue-100 rounded-lg text-blue-600 shrink-0"><TrendingUp size={18} /></div>
                                <div className="min-w-0">
                                    <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 truncate">Avanço Médio</div>
                                    <div className="text-2xl font-black text-slate-800">{trainingKpis.avgProgress}%</div>
                                </div>
                            </div>
                            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 flex items-center gap-3">
                                <div className="p-2 bg-emerald-100 rounded-lg text-emerald-600 shrink-0"><Check size={18} /></div>
                                <div className="min-w-0">
                                    <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400 truncate">Conclusões no Ano</div>
                                    <div className="text-2xl font-black text-slate-800">{trainingKpis.completionsThisYear}</div>
                                </div>
                            </div>
                        </div>

                        {/* Charts Row: gráfico mensal + projeção de conclusões */}
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                            {/* Gráfico Mensal Empilhado por Posto */}
                            <div className="lg:col-span-2 bg-white rounded-xl shadow-sm border border-slate-200 p-4">
                                <div className="flex items-center gap-2 mb-4">
                                    <div className="p-1.5 bg-indigo-100 rounded-lg text-indigo-600"><BarChart2 size={16} /></div>
                                    <div>
                                        <div className="font-bold text-slate-700 text-sm">Horas de Treinamento por Mês</div>
                                        <div className="text-[10px] text-slate-400">Últimos 12 meses · Por posto alvo</div>
                                    </div>
                                </div>
                                {!sectorTrainingAllocsLoaded ? (
                                    <div className="flex items-center justify-center h-[240px] text-slate-400 text-xs gap-2">
                                        <div className="w-4 h-4 border-2 border-indigo-300 border-t-indigo-600 rounded-full animate-spin" />
                                        Carregando dados...
                                    </div>
                                ) : trainingSummaryPostos.length === 0 ? (
                                    <div className="flex items-center justify-center h-[240px] text-slate-400 text-xs italic">Nenhum dado de horas encontrado.</div>
                                ) : (
                                    <ResponsiveContainer width="100%" height={240}>
                                        <BarChart data={trainingSummaryChartData} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                                            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                                            <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                                            <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} unit="h" width={38} axisLine={false} tickLine={false} />
                                            <RechartsTooltip
                                                content={({ active, payload, label }) => {
                                                    if (!active || !payload?.length) return null;
                                                    const total = payload.reduce((sum, entry) => sum + ((entry.value as number) || 0), 0);
                                                    return (
                                                        <div className="bg-white border border-slate-200 rounded-xl shadow-lg p-3 text-xs min-w-[160px]">
                                                            <div className="font-black text-slate-700 mb-2">{label}</div>
                                                            {payload.map((entry, i) => (
                                                                <div key={i} className="flex items-center justify-between gap-3 py-0.5">
                                                                    <div className="flex items-center gap-1.5">
                                                                        <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: entry.color }} />
                                                                        <span className="text-slate-600">{entry.name}</span>
                                                                    </div>
                                                                    <span className="font-bold text-slate-800">{entry.value ?? 0}h</span>
                                                                </div>
                                                            ))}
                                                            <div className="flex items-center justify-between gap-3 pt-1.5 mt-1 border-t border-slate-200">
                                                                <span className="font-bold text-slate-500 uppercase tracking-wide">Total</span>
                                                                <span className="font-black text-slate-800">{total}h</span>
                                                            </div>
                                                        </div>
                                                    );
                                                }}
                                            />
                                            <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 10, paddingTop: 8 }} />
                                            {trainingSummaryPostos.map((posto, i) => (
                                                <Bar key={posto} dataKey={posto} stackId="a" fill={POSTO_COLORS[i % POSTO_COLORS.length]} radius={i === trainingSummaryPostos.length - 1 ? [3, 3, 0, 0] : [0, 0, 0, 0]} />
                                            ))}
                                        </BarChart>
                                    </ResponsiveContainer>
                                )}
                            </div>

                            {/* Projeção de Conclusões */}
                            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4">
                                <div className="flex items-center gap-2 mb-4">
                                    <div className="p-1.5 bg-emerald-100 rounded-lg text-emerald-600"><Target size={16} /></div>
                                    <div>
                                        <div className="font-bold text-slate-700 text-sm">Projeção de Conclusões</div>
                                        <div className="text-[10px] text-slate-400">Próximos 6 meses · Treinamentos ativos</div>
                                    </div>
                                </div>
                                {!sectorTrainingAllocsLoaded ? (
                                    <div className="flex items-center justify-center h-[240px] text-slate-400 text-xs gap-2">
                                        <div className="w-4 h-4 border-2 border-emerald-300 border-t-emerald-600 rounded-full animate-spin" />
                                        Carregando dados...
                                    </div>
                                ) : (
                                    <ResponsiveContainer width="100%" height={240}>
                                        <BarChart data={trainingProjectedCompletions} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
                                            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                                            <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                                            <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#94a3b8' }} width={24} axisLine={false} tickLine={false} />
                                            <RechartsTooltip
                                                content={({ active, payload }) => {
                                                    if (!active || !payload?.length) return null;
                                                    const d = payload[0].payload as { label: string; conclusoes: number; employees: { name: string; station: string }[] };
                                                    return (
                                                        <div className="bg-white border border-slate-200 rounded-xl shadow-lg p-3 text-xs max-w-[240px]">
                                                            <div className="font-black text-slate-700 mb-1">{d.label}</div>
                                                            <div className="text-slate-400 mb-2 font-medium">{d.conclusoes} conclusão(ões) prevista(s)</div>
                                                            {d.employees.map((emp, i) => (
                                                                <div key={i} className="flex items-start gap-2 py-1.5 border-t border-slate-100">
                                                                    <div className="w-2 h-2 mt-0.5 rounded-full bg-emerald-500 shrink-0" />
                                                                    <div className="min-w-0">
                                                                        <div className="font-bold text-slate-800 uppercase">{emp.name}</div>
                                                                        <div className="text-slate-400 truncate">{emp.station}</div>
                                                                    </div>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    );
                                                }}
                                            />
                                            <Bar dataKey="conclusoes" fill="#10b981" radius={[4, 4, 0, 0]} name="Conclusões" />
                                        </BarChart>
                                    </ResponsiveContainer>
                                )}
                            </div>
                        </div>

                        {/* Resumo por Posto */}
                        {trainingByPosto.length > 0 && (
                            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                                <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-2 bg-slate-50">
                                    <div className="p-1.5 bg-violet-100 rounded-lg text-violet-600"><Zap size={16} /></div>
                                    <div>
                                        <div className="font-bold text-slate-700 text-sm">Resumo por Posto</div>
                                        <div className="text-[10px] text-slate-400">Métricas dos treinamentos ativos por posto alvo · Eficiência = horas concluídas / horas programadas</div>
                                    </div>
                                </div>
                                <table className="w-full text-sm">
                                    <thead className="bg-white text-slate-400 uppercase text-[10px] font-bold border-b border-slate-100">
                                        <tr>
                                            <th className="px-4 py-2.5 text-left">Posto Alvo</th>
                                            <th className="px-4 py-2.5 text-center">Ativos</th>
                                            <th className="px-4 py-2.5 text-center">Avanço Médio</th>
                                            <th className="px-4 py-2.5 text-left w-1/3">Barra de Avanço</th>
                                            <th className="px-4 py-2.5 text-center">Eficiência</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-50">
                                        {trainingByPosto.map(p => {
                                            const efficiency = p.totalScheduled > 0 ? Math.round(p.totalCompleted / p.totalScheduled * 100) : null;
                                            return (
                                                <tr key={p.stationName} className="hover:bg-slate-50 transition-colors">
                                                    <td className="px-4 py-3 font-bold text-slate-700">{p.stationName}</td>
                                                    <td className="px-4 py-3 text-center font-bold text-indigo-700">{p.active}</td>
                                                    <td className="px-4 py-3 text-center font-bold text-slate-800">{Math.round(p.avgProgress)}%</td>
                                                    <td className="px-4 py-3">
                                                        <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                                                            <div className="bg-indigo-500 h-full rounded-full transition-all" style={{ width: `${Math.min(100, p.avgProgress)}%` }} />
                                                        </div>
                                                    </td>
                                                    <td className="px-4 py-3 text-center">
                                                        {efficiency !== null ? (
                                                            <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${efficiency >= 80 ? 'bg-emerald-100 text-emerald-700' : efficiency >= 50 ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-600'}`}>
                                                                {efficiency}%
                                                            </span>
                                                        ) : (
                                                            <span className="text-slate-300 text-xs">—</span>
                                                        )}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}

                        {/* Tabela Principal com Filtros */}
                        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden flex flex-col" style={{ minHeight: 420 }}>
                            <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50 shrink-0">
                                <div className="flex items-center gap-2">
                                    <div className="p-2 bg-indigo-100 rounded-lg text-indigo-700"><GraduationCap size={18} /></div>
                                    <div>
                                        <h3 className="font-bold text-slate-700 text-sm">Histórico e Acompanhamento de Treinamentos</h3>
                                        <p className="text-xs text-slate-500">Progresso baseado nas alocações diárias durante o período do treinamento.</p>
                                    </div>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <select
                                        value={trainingPostoFilter}
                                        onChange={e => setTrainingPostoFilter(e.target.value)}
                                        className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white text-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-300 cursor-pointer"
                                    >
                                        <option value="ALL">Todos os postos</option>
                                        {trainingPostoOptions.map(p => <option key={p} value={p}>{p}</option>)}
                                    </select>
                                    <select
                                        value={trainingSortOrder}
                                        onChange={e => setTrainingSortOrder(e.target.value as 'active-first' | 'progress-asc' | 'progress-desc' | 'name')}
                                        className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white text-slate-600 focus:outline-none focus:ring-2 focus:ring-indigo-300 cursor-pointer"
                                    >
                                        <option value="active-first">Padrão (ativos primeiro)</option>
                                        <option value="progress-asc">Menos avançados primeiro</option>
                                        <option value="progress-desc">Mais avançados primeiro</option>
                                        <option value="name">Nome A–Z</option>
                                    </select>
                                    <button
                                        onClick={() => setTrainingShowCompleted(v => !v)}
                                        className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border font-bold transition-colors ${trainingShowCompleted ? 'bg-indigo-50 border-indigo-300 text-indigo-700' : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'}`}
                                    >
                                        {trainingShowCompleted ? <Eye size={13} /> : <EyeOff size={13} />}
                                        Concluídos
                                    </button>
                                </div>
                            </div>

                            <div className="overflow-auto flex-1">
                                <table className="w-full text-left text-sm min-w-full relative">
                                    <thead className="bg-white text-slate-500 uppercase text-xs border-b border-slate-100 sticky top-0 z-20">
                                        <tr>
                                            <th className="p-4 font-bold whitespace-nowrap bg-white">Empregado</th>
                                            <th className="p-4 font-bold whitespace-nowrap bg-white">Posto Alvo</th>
                                            <th className="p-4 font-bold text-center whitespace-nowrap bg-white">Período</th>
                                            <th className="p-4 font-bold w-1/3 text-center whitespace-nowrap bg-white">Progresso</th>
                                            <th className="p-4 font-bold text-center whitespace-nowrap bg-white">Status</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {filteredSortedTrainingData.length === 0 ? (
                                            <tr><td colSpan={5} className="p-8 text-center text-slate-400 italic">Nenhum registro de treinamento encontrado.</td></tr>
                                        ) : (
                                            filteredSortedTrainingData.map((item) => (
                                                <tr
                                                    key={item.id}
                                                    className={`hover:bg-indigo-50/30 cursor-pointer transition-colors ${!item.isActive ? 'opacity-60 bg-slate-50 grayscale' : ''}`}
                                                    onClick={() => setSelectedTrainingItem(item)}
                                                >
                                                    <td className="p-4 flex items-center gap-3 whitespace-nowrap">
                                                        <EmployeeAvatar photoUrl={item.emp.photoUrl} name={item.emp.shortName} className="w-8 h-8 rounded-full" />
                                                        <div className="font-bold text-slate-800">{item.emp.shortName}</div>
                                                    </td>
                                                    <td className="p-4 font-bold text-slate-600 whitespace-nowrap">{item.stationName}</td>
                                                    <td className="p-4 text-center font-mono text-xs text-slate-500 whitespace-nowrap">
                                                        {new Date(item.startDate + 'T00:00:00').toLocaleDateString('pt-BR')}
                                                        {item.endDate ? ` até ${new Date(item.endDate + 'T00:00:00').toLocaleDateString('pt-BR')}` : ' (Em aberto)'}
                                                    </td>
                                                    <td className="p-4 w-1/3 align-middle">
                                                        <div className="flex flex-col gap-1 w-full">
                                                            <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden flex">
                                                                {item.initialHours > 0 && (
                                                                    <div className="bg-amber-500 h-full transition-all duration-500" style={{ width: `${item.initialPercentage}%` }} title={`Horas Iniciais: ${item.initialHours}h (${item.initialPercentage.toFixed(0)}%)`} />
                                                                )}
                                                                <div className="bg-indigo-600 h-full transition-all duration-500 border-l border-white/20" style={{ width: `${Math.max(0, item.percentageCompleted - item.initialPercentage)}%` }} title={`Concluído por Alocação: ${(item.hoursCompleted - item.initialHours).toFixed(1)}h`} />
                                                                <div className="bg-indigo-300 h-full transition-all duration-500" style={{ width: `${Math.max(0, item.percentageScheduled - item.percentageCompleted)}%` }} title={`Programado: ${item.percentageScheduled.toFixed(0)}%`} />
                                                            </div>
                                                            <div className="flex flex-col gap-0.5 px-1">
                                                                <div className="flex justify-between text-[10px] font-bold">
                                                                    <span className="text-indigo-700">{item.hoursCompleted}h ({item.percentageCompleted.toFixed(0)}%) Concluído</span>
                                                                    <span className={item.percentageScheduledRaw > 100 ? 'text-amber-500 font-black' : 'text-indigo-400'}>
                                                                        {item.hoursScheduled}h ({item.percentageScheduledRaw > 100 ? `${item.percentageScheduledRaw.toFixed(0)}%! ` : `${item.percentageScheduled.toFixed(0)}% `})Programado
                                                                        {item.percentageScheduledRaw > 100 && <span className="ml-1 text-amber-500">▲</span>}
                                                                    </span>
                                                                </div>
                                                                {item.initialHours > 0 && (
                                                                    <div className="text-[9px] font-black text-amber-600 uppercase flex items-center gap-1">
                                                                        <Clock size={10} /> Inclui {item.initialHours}h iniciais
                                                                    </div>
                                                                )}
                                                            </div>
                                                            <div className="text-[10px] font-bold text-slate-400 text-center tracking-widest -mt-1">
                                                                Carga horária total: {item.totalHours}h
                                                            </div>
                                                            {item.projectedCompletionDate && (
                                                                <div className={`text-[10px] font-bold flex items-center justify-center gap-1 mt-0.5 ${item.projectedCompletionDate <= getTodayLocal() ? 'text-emerald-600' : 'text-blue-500'}`}>
                                                                    <CalendarCheck size={10} />
                                                                    {item.projectedCompletionDate <= getTodayLocal() ? 'Atingiu 100%: ' : 'Previsão 100%: '}
                                                                    {new Date(item.projectedCompletionDate + 'T00:00:00').toLocaleDateString('pt-BR')}
                                                                </div>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td className="p-4 text-center whitespace-nowrap">
                                                        <div className={`px-2 py-1 rounded-full text-xs font-bold ${item.isActive ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-400'}`}>
                                                            {item.isActive ? 'ATIVO' : 'CONCLUÍDO'}
                                                        </div>
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                )}

                {/* ABA ANUAL */}
                {activeTab === 'ANNUAL' && (
                    <div className="w-full space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300 p-2">
                        {/* Navegador de Data (Apenas ANO) */}
                        <div className="flex flex-col md:flex-row justify-between items-center gap-4">
                            <div className="bg-white rounded-lg shadow-sm border border-slate-200 p-3 flex items-center justify-between min-w-[300px]">
                                <button onClick={() => setSelectedDate(new Date(selectedDate.setFullYear(selectedDate.getFullYear() - 1)))} className="p-2 hover:bg-slate-100 rounded-full text-slate-400 hover:text-blue-600 transition-colors" title="Ano Anterior"><ChevronLeft size={20} /></button>
                                <div className="text-center flex-1">
                                    <div className="text-[10px] text-slate-400 font-bold uppercase tracking-widest leading-none mb-1">Ano de Referência</div>
                                    <div className="font-bold text-xl text-slate-800 leading-none">{selectedDate.getFullYear()}</div>
                                </div>
                                <button onClick={() => setSelectedDate(new Date(selectedDate.setFullYear(selectedDate.getFullYear() + 1)))} className="p-2 hover:bg-slate-100 rounded-full text-slate-400 hover:text-blue-600 transition-colors" title="Próximo Ano"><ChevronRight size={20} /></button>
                            </div>

                            {(filterOriginGroup || filterTargetGroup || filterShift || filterDayOfWeek !== null || filterReason) && (
                                <button
                                    onClick={() => {
                                        setFilterOriginGroup(null);
                                        setFilterTargetGroup(null);
                                        setFilterShift(null);
                                        setFilterDayOfWeek(null);
                                        setFilterReason(null);
                                    }}
                                    className="flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg text-sm font-bold transition-colors border border-slate-200 shadow-sm"
                                >
                                    <X size={16} /> Limpar Filtros Interativos
                                </button>
                            )}
                        </div>

                        {/* Cartões KPI Anuais */}
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                            <KPICard
                                title="BALANÇO DE HORAS EXTRAS"
                                value={`${annualStats.consolidated.totalReforcoHours + annualStats.consolidated.totalParadaHours}h`}
                                icon={<TrendingUp className="text-green-600" size={24} />}
                                trend={`Acumulado em ${selectedDate.getFullYear()}`}
                                description={
                                    <div className="flex flex-col gap-0.5">
                                        <div className="flex justify-between items-center text-[10px] text-slate-500 font-bold border-b border-slate-50 pb-0.5">
                                            <span>REFORÇOS:</span>
                                            <span className="text-emerald-700">{annualStats.consolidated.totalDiarioHours > 0 ? '+' : ''}{annualStats.consolidated.totalDiarioHours}h</span>
                                        </div>
                                        <div className="flex justify-between items-center text-[10px] text-slate-500 font-bold border-b border-slate-50 pb-0.5">
                                            <span>DÉBITOS:</span>
                                            <span className="text-red-600">{annualStats.consolidated.totalDebitHours > 0 ? '-' : ''}{Math.abs(annualStats.consolidated.totalDebitHours)}h</span>
                                        </div>
                                        <div className="flex justify-between items-center text-[10px] text-slate-500 font-bold border-b border-slate-50 pb-0.5">
                                            <span>PHTT:</span>
                                            <span className="text-purple-600">{annualStats.consolidated.totalPHTTHours !== 0 ? (annualStats.consolidated.totalPHTTHours > 0 ? '+' : '') : ''}{annualStats.consolidated.totalPHTTHours}h</span>
                                        </div>
                                        <div className="flex justify-between items-center text-[10px] text-slate-500 font-bold border-b border-slate-50 pb-0.5">
                                            <span>BALANÇO PARADA:</span>
                                            <span className="text-orange-600">{annualStats.consolidated.totalParadaHours !== 0 ? (annualStats.consolidated.totalParadaHours > 0 ? '+' : '') : ''}{annualStats.consolidated.totalParadaHours}h</span>
                                        </div>
                                        <div className="flex justify-between items-center text-[10px] text-slate-800 font-black pt-1 mt-0.5 border-t border-slate-200">
                                            <span>TOTAL ACUMULADO:</span>
                                            <span className="text-blue-900">{annualStats.consolidated.totalReforcoHours + annualStats.consolidated.totalParadaHours}h</span>
                                        </div>
                                    </div>
                                }
                                color="green"
                            />
                            <KPICard
                                title="Permutas"
                                value={annualStats.consolidated.totalPermutas}
                                icon={<ArrowLeftRight className="text-purple-600" size={24} />}
                                trend="Trocas de turno"
                                color="purple"
                            />
                            <KPICard
                                title="Ausências"
                                value={annualStats.consolidated.totalAbsenceDays}
                                icon={<CalendarOff className="text-red-600" size={24} />}
                                trend="Dias efetivos (úteis)"
                                color="red"
                            />
                            <KPICard
                                title="Reforços"
                                value={`${annualStats.consolidated.totalReforcos} (${annualStats.consolidated.totalReforcoHours}h)`}
                                icon={<DollarSign className="text-blue-600" size={24} />}
                                trend={`Acumulado em ${selectedDate.getFullYear()}`}
                                color="blue"
                            />
                        </div>

                        {/* Grade de Gráficos Categóricos */}
                        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
                            <div className="lg:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-6">
                                {/* Grupo Solicitante */}
                                <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
                                    <div className="flex items-center gap-2 mb-6">
                                        <div className="p-2 bg-green-100 rounded-lg text-green-700"><BarChart2 size={20} /></div>
                                        <h3 className="font-bold text-slate-700 text-[10px] uppercase tracking-wider">Grupo Solicitante</h3>
                                    </div>
                                    <div className="flex items-end gap-2 h-44 pt-2">
                                        {Object.entries(annualStats.reforcosByGroup).sort((a, b) => a[0].localeCompare(b[0])).map(([group, count]) => {
                                            const total = count as number;
                                            return (
                                                <div
                                                    key={group}
                                                    onClick={() => setFilterTargetGroup(filterTargetGroup === group ? null : group)}
                                                    className={`flex-1 flex flex-col items-center gap-1 group cursor-pointer h-full justify-end transition-opacity ${filterTargetGroup && filterTargetGroup !== group ? 'opacity-30' : 'opacity-100'}`}
                                                >
                                                    <div className={`text-[11px] font-bold mb-0.5 transition-colors ${filterTargetGroup === group ? 'text-blue-600' : total > 0 ? 'text-slate-700' : 'text-transparent'}`}>{total}</div>
                                                    <div className="w-full flex flex-col justify-end rounded-sm overflow-hidden" style={{ height: `${Math.max((total / Math.max(maxAnnualReforcoGroup, 1)) * 100, 4)}%` }}>
                                                        <div className={`w-full transition-all duration-500 group-hover:brightness-90 ${getGroupBg(group)} ${filterTargetGroup === group ? 'ring-2 ring-inset ring-blue-500' : ''}`} style={{ height: '100%' }}></div>
                                                    </div>
                                                    <div className={`text-[10px] font-bold mt-1.5 ${filterTargetGroup === group ? 'text-blue-600' : 'text-slate-500'}`}>{group}</div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* Grupo que Forneceu */}
                                <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
                                    <div className="flex items-center gap-2 mb-6">
                                        <div className="p-2 bg-indigo-100 rounded-lg text-indigo-700"><Users size={20} /></div>
                                        <h3 className="font-bold text-slate-700 text-[10px] uppercase tracking-wider">Grupo que Forneceu</h3>
                                    </div>
                                    <div className="flex items-end gap-2 h-44 pt-2">
                                        {Object.entries(annualStats.reforcosByOriginGroup)
                                            .filter(([_, count]) => (count as number) > 0)
                                            .sort((a, b) => a[0].localeCompare(b[0]))
                                            .map(([group, count]) => {
                                                const total = count as number;
                                                return (
                                                    <div
                                                        key={group}
                                                        onClick={() => setFilterOriginGroup(filterOriginGroup === group ? null : group)}
                                                        className={`flex-1 flex flex-col items-center gap-1 group cursor-pointer h-full justify-end transition-opacity ${filterOriginGroup && filterOriginGroup !== group ? 'opacity-30' : 'opacity-100'}`}
                                                    >
                                                        <div className={`text-[11px] font-bold mb-0.5 transition-colors ${filterOriginGroup === group ? 'text-blue-600' : total > 0 ? 'text-slate-700' : 'text-transparent'}`}>{total}</div>
                                                        <div className="w-full flex flex-col justify-end rounded-sm overflow-hidden" style={{ height: `${Math.max((total / Math.max(maxAnnualReforcoOriginGroup, 1)) * 100, 4)}%` }}>
                                                            <div className={`w-full transition-all duration-500 group-hover:brightness-90 ${getGroupBg(group)} ${filterOriginGroup === group ? 'ring-2 ring-inset ring-blue-500' : ''}`} style={{ height: '100%' }}></div>
                                                        </div>
                                                        <div className={`text-[10px] font-bold mt-1.5 ${filterOriginGroup === group ? 'text-blue-600' : 'text-slate-500'}`}>{group}</div>
                                                    </div>
                                                );
                                            })}
                                    </div>
                                </div>

                                {/* Turno */}
                                <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
                                    <div className="flex items-center gap-2 mb-6">
                                        <div className="p-2 bg-amber-100 rounded-lg text-amber-700"><TrendingUp size={20} /></div>
                                        <h3 className="font-bold text-slate-700 text-[10px] uppercase tracking-wider">Turno das Horas Extras</h3>
                                    </div>
                                    <div className="space-y-3">
                                        {Object.entries(annualStats.reforcosByShift).sort((a, b) => (b[1] as number) - (a[1] as number)).map(([shift, count]) => {
                                            const isActive = filterShift === shift;
                                            return (
                                                <div key={shift} onClick={() => setFilterShift(isActive ? null : shift)} className={`cursor-pointer transition-all ${filterShift && !isActive ? 'opacity-30' : 'opacity-100'}`}>
                                                    <div className="flex justify-between text-[10px] mb-1">
                                                        <span className={`font-bold ${isActive ? 'text-blue-600' : 'text-slate-700'}`}>{shift}</span>
                                                        <span className="text-slate-500 font-bold">{count as number}</span>
                                                    </div>
                                                    <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                                                        <div className={`h-1.5 transition-all ${isActive ? 'bg-blue-500' : 'bg-amber-400'}`} style={{ width: `${((count as number) / Math.max(maxAnnualReforcoShift, 1)) * 100}%` }}></div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* Dia da Semana */}
                                <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
                                    <div className="flex items-center gap-2 mb-6">
                                        <div className="p-2 bg-purple-100 rounded-lg text-purple-700"><BarChart2 size={20} /></div>
                                        <h3 className="font-bold text-slate-700 text-[10px] uppercase tracking-wider">Dia da Semana</h3>
                                    </div>
                                    <div className="flex items-end gap-1.5 h-44 pt-2">
                                        {DAYS_OF_WEEK.map((day, idx) => {
                                            const count = annualStats.reforcosByDayOfWeek[idx] || 0;
                                            const isActive = filterDayOfWeek === idx;
                                            return (
                                                <div key={day} onClick={() => setFilterDayOfWeek(isActive ? null : idx)} className={`flex-1 flex flex-col items-center gap-1 group cursor-pointer h-full justify-end transition-opacity ${filterDayOfWeek !== null && !isActive ? 'opacity-30' : 'opacity-100'}`}>
                                                    <div className={`text-[10px] font-bold mb-0.5 transition-colors ${isActive ? 'text-blue-600' : count > 0 ? 'text-slate-700' : 'text-transparent'}`}>{count}</div>
                                                    <div className="w-full flex flex-col justify-end rounded-sm overflow-hidden" style={{ height: `${Math.max((count / Math.max(maxAnnualReforcoDay, 1)) * 100, 4)}%` }}>
                                                        <div className={`w-full transition-all duration-500 group-hover:brightness-90 ${isActive ? 'bg-blue-500' : 'bg-purple-400'}`} style={{ height: '100%' }}></div>
                                                    </div>
                                                    <div className={`text-[10px] font-bold mt-1.5 ${isActive ? 'text-blue-600' : 'text-slate-500'}`}>{day.slice(0, 3)}</div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>

                            {/* Motivos de Ausência */}
                            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 lg:col-span-1">
                                <div className="flex items-center gap-2 mb-6">
                                    <div className="p-2 bg-red-100 rounded-lg text-red-700"><PieChart size={20} /></div>
                                    <h3 className="font-bold text-slate-700 text-[10px] uppercase tracking-wider">Ausências</h3>
                                </div>
                                <div className="space-y-4">
                                    {Object.entries(annualStats.absencesByType).sort((a, b) => (b[1] as number) - (a[1] as number)).map(([type, count]) => (
                                        <div key={type}>
                                            <div className="flex justify-between text-xs mb-1">
                                                <span className="font-bold text-slate-700">{type}</span>
                                                <span className="text-slate-500 font-bold">{count as number}</span>
                                            </div>
                                            <div className="w-full bg-slate-100 rounded-full h-2">
                                                <div className="bg-red-400 h-2 rounded-full" style={{ width: `${((count as number) / Math.max(annualStats.consolidated.totalAbsenceDays, 1)) * 100}%` }}></div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            {/* Motivo dos reforços */}
                            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 lg:col-span-1">
                                <div className="flex items-center gap-2 mb-6">
                                    <div className="p-2 bg-blue-100 rounded-lg text-blue-700"><PieChart size={20} /></div>
                                    <h3 className="font-bold text-slate-700 text-[10px] uppercase tracking-wider">Motivo dos reforços</h3>
                                </div>
                                <div className="flex flex-col items-center gap-4">
                                    <div className="w-24 h-24 rounded-full shadow-inner relative" style={{
                                        background: `conic-gradient(${(() => {
                                            let currentPercent = 0;
                                            const REASON_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316'];
                                            const entries = Object.entries(annualStats.reforcosByReason).filter(([_, count]) => (count as number) > 0).sort((a, b) => (b[1] as number) - (a[1] as number));
                                            const total = entries.reduce((acc, [_, count]) => acc + (count as number), 0);
                                            return entries.map(([reason, count], idx) => {
                                                const start = currentPercent;
                                                const end = start + ((count as number) / Math.max(total, 1)) * 100;
                                                currentPercent = end;
                                                return `${REASON_COLORS[idx % REASON_COLORS.length]} ${start}% ${end}%`;
                                            }).join(', ');
                                        })()})`
                                    }}><div className="absolute inset-0 rounded-full border border-black/5"></div></div>
                                    <div className="w-full space-y-2">
                                        {Object.entries(annualStats.reforcosByReason).filter(([_, count]) => (count as number) > 0).sort((a, b) => (b[1] as number) - (a[1] as number)).map(([reason, count], idx) => {
                                            const REASON_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316'];
                                            const isActive = filterReason === reason;
                                            return (
                                                <div key={reason} onClick={() => setFilterReason(isActive ? null : reason)} className={`flex items-center justify-between text-[10px] cursor-pointer hover:bg-slate-50 p-1.5 rounded transition-all ${filterReason && !isActive ? 'opacity-30' : 'opacity-100'} ${isActive ? 'bg-blue-50 border border-blue-100' : ''}`}>
                                                    <div className="flex items-center gap-2"><div className="w-2 h-2 rounded-full" style={{ backgroundColor: REASON_COLORS[idx % REASON_COLORS.length] }}></div><span className="font-bold text-slate-700 truncate max-w-[120px]">{reason}</span></div>
                                                    <span className="text-slate-500 font-bold">{count as number}</span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Evolução Mensal */}
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-6 border-t border-slate-100">
                            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
                                <h3 className="font-bold text-slate-700 mb-4 flex items-center gap-2 text-xs uppercase tracking-wider"><BarChart2 size={18} className="text-blue-500" /> Evolução de Reforços</h3>
                                <div className="flex items-end gap-2 h-52 pt-2">
                                    {annualStats.monthsData.map((m, i) => {
                                        const max = Math.max(...annualStats.monthsData.map(d => d.totalReforcos), 1);
                                        const h = (m.totalReforcos / max) * 100;
                                        const isCurrent = m.totalReforcos === max;
                                        return (
                                            <div key={i} className="flex-1 flex flex-col justify-end items-center h-full">
                                                <div className={`text-[10px] font-bold mb-1 ${m.totalReforcos > 0 ? (isCurrent ? 'text-blue-600' : 'text-slate-600') : 'text-transparent'}`}>{m.totalReforcos}</div>
                                                <div className="w-full flex flex-col justify-end rounded-sm overflow-hidden" style={{ height: `${Math.max(h, 4)}%` }}>
                                                    <div className={`w-full transition-colors hover:brightness-90 ${isCurrent ? 'bg-blue-500' : 'bg-blue-300'}`} style={{ height: '100%' }}></div>
                                                </div>
                                                <div className="text-[9px] font-bold text-slate-500 mt-1.5 uppercase">{m.monthName.substring(0, 3)}</div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 flex flex-col">
                                <h3 className="font-bold text-slate-700 mb-4 flex items-center gap-2 text-xs uppercase tracking-wider"><CalendarOff size={18} className="text-red-500" /> Evolução de Ausências</h3>
                                <div className="flex items-end gap-2 h-52 mb-6">
                                    {annualStats.monthsData.map((m, i) => {
                                        const visibleMax = Math.max(...annualStats.monthsData.map(month => Object.entries(month.absencesByReason).reduce((sum, [reason, count]) => {
                                            if (hiddenReasons.has(reason)) return sum;
                                            return sum + (count as number);
                                        }, 0)), 1);
                                        const segments = Object.entries(m.absencesByReason)
                                            .filter(([reason]) => !hiddenReasons.has(reason))
                                            .map(([reason, count]) => ({ reason, count: count as number, color: annualStats.consolidated.reasonColors[reason] || annualStats.consolidated.reasonColors['Outros'] }));
                                        const total = segments.reduce((a, b) => a + b.count, 0);
                                        return (
                                            <div key={i} className="flex-1 flex flex-col justify-end items-center h-full">
                                                <div className={`text-[10px] font-bold mb-1 ${total > 0 ? 'text-slate-600' : 'text-transparent'}`}>{total}</div>
                                                <div className="w-full flex flex-col justify-end rounded-sm overflow-hidden" style={{ height: `${Math.max((total / visibleMax) * 100, 4)}%` }}>
                                                    {segments.map((seg, sIdx) => (
                                                        <div key={sIdx} title={`${seg.reason}: ${seg.count}`} className={`w-full ${seg.color} hover:brightness-110 transition-all`} style={{ height: `${(seg.count / total) * 100}%` }}></div>
                                                    ))}
                                                </div>
                                                <div className="text-[9px] font-bold text-slate-500 mt-1.5 uppercase">{m.monthName.substring(0, 3)}</div>
                                            </div>
                                        );
                                    })}
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    {annualStats.consolidated.topReasons.map(reason => (
                                        <button key={reason} onClick={() => { const n = new Set(hiddenReasons); if (n.has(reason)) n.delete(reason); else n.add(reason); setHiddenReasons(n); }} className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[9px] font-black transition-all ${hiddenReasons.has(reason) ? 'bg-slate-50 text-slate-400 border-slate-200 grayscale' : 'bg-white text-slate-600 border-slate-200 shadow-sm'}`}>
                                            <div className={`w-2 h-2 rounded-full ${annualStats.consolidated.reasonColors[reason]}`}></div>{reason}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>

                        {/* Rankings Anuais */}
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-6 border-t border-slate-100">
                            {/* Banco de Horas + Timeline */}
                            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                                <div className="p-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-2">
                                        <div className="p-1.5 bg-green-100 text-green-700 rounded"><TrendingUp size={16} /></div>
                                        <h3 className="font-bold text-slate-700 text-xs uppercase tracking-wider">Acumulado Banco de horas</h3>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{selectedTimelineEmployees.length} selecionados</span>
                                        <button
                                            onClick={() => setSelectedTimelineEmployees([])}
                                            className="px-2 py-1 text-[10px] font-bold text-slate-500 hover:bg-slate-100 rounded border border-slate-200 transition-colors"
                                        >
                                            Limpar
                                        </button>
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 xl:grid-cols-2">
                                    <div className="max-h-[500px] overflow-y-auto border-b xl:border-b-0 xl:border-r border-slate-100">
                                        <table className="w-full text-xs text-left">
                                            <thead className="text-[10px] text-slate-500 uppercase bg-white border-b border-slate-100 sticky top-0 font-bold z-10">
                                                <tr>
                                                    <th className="px-4 py-2 w-10 text-center">Sel.</th>
                                                    <th className="px-4 py-2 w-12 text-center">#</th>
                                                    <th className="px-4 py-2">Empregado</th>
                                                    <th className="px-4 py-2 text-right">Saldo (H)</th>
                                                    <th className="px-4 py-2 text-center">Ações</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100">
                                                {annualStats.rankingReforcos.map((emp, idx) => {
                                                    const isSelected = selectedTimelineEmployees.includes(emp.id);

                                                    return (
                                                        <tr
                                                            key={emp.id}
                                                            className={`cursor-pointer transition-colors ${isSelected ? 'bg-blue-50/40 hover:bg-blue-50/60' : 'hover:bg-slate-50'}`}
                                                            onClick={() => {
                                                                if (isSelected) {
                                                                    setSelectedTimelineEmployees(selectedTimelineEmployees.filter(id => id !== emp.id));
                                                                } else {
                                                                    setSelectedTimelineEmployees([...selectedTimelineEmployees, emp.id]);
                                                                }
                                                            }}
                                                        >
                                                            <td className="px-4 py-3 text-center">
                                                                <div className={`w-4 h-4 mx-auto rounded border flex items-center justify-center ${isSelected ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-300'}`}>
                                                                    {isSelected && <Check size={10} />}
                                                                </div>
                                                            </td>
                                                            <td className="px-4 py-3 text-center font-bold text-slate-400">{idx + 1}º</td>
                                                            <td className="px-4 py-3 font-bold text-slate-700">
                                                                <div className="flex items-center gap-2">
                                                                    <EmployeeAvatar photoUrl={emp.photoUrl} name={emp.name} className="w-6 h-6 rounded-full shrink-0 shadow-sm" />
                                                                    {emp.name}
                                                                </div>
                                                            </td>
                                                            <td className="px-4 py-3 text-right font-black">
                                                                <span className={`${emp.totalReforcoHours < 0 ? 'bg-red-100 text-red-800' : 'bg-green-100 text-green-800'} px-2 py-0.5 rounded-full`}>{emp.totalReforcoHours}h</span>
                                                            </td>
                                                            <td className="px-4 py-3 text-center">
                                                                <button
                                                                    className="p-1.5 rounded hover:bg-blue-50 text-blue-600"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        buildReforcoDetails(emp.id, 'YEAR');
                                                                    }}
                                                                    title="Ver detalhes"
                                                                >
                                                                    <Eye size={14} />
                                                                </button>
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>

                                    <div className="p-4 space-y-4">
                                        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                                            <div className="flex items-center gap-2">
                                                <span className="text-[10px] font-bold text-slate-500 uppercase">Início:</span>
                                                <select
                                                    value={timelineStartYear}
                                                    onChange={(e) => setTimelineStartYear(Number(e.target.value))}
                                                    className="text-xs border border-slate-200 rounded px-2 py-1 bg-slate-50 font-bold text-slate-700"
                                                >
                                                    {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - 2 + i).map(y => (
                                                        <option key={y} value={y}>{y}</option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <span className="text-[10px] font-bold text-slate-500 uppercase">Fim:</span>
                                                <select
                                                    value={timelineEndYear}
                                                    onChange={(e) => setTimelineEndYear(Number(e.target.value))}
                                                    className="text-xs border border-slate-200 rounded px-2 py-1 bg-slate-50 font-bold text-slate-700"
                                                >
                                                    {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - 2 + i).map(y => (
                                                        <option key={y} value={y}>{y}</option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div className="text-[10px] text-slate-400 italic">Evolução mensal por empregado selecionado.</div>
                                        </div>

                                        {selectedTimelineEmployees.length === 0 ? (
                                            <div className="h-[360px] border border-dashed border-slate-200 rounded-lg flex flex-col items-center justify-center text-slate-400 gap-3">
                                                <Users size={32} className="opacity-20" />
                                                <p className="text-xs italic text-center px-4">Selecione um ou mais empregados na tabela para visualizar a timeline.</p>
                                            </div>
                                        ) : (
                                            <div className="h-[360px] flex flex-col">
                                                <div className="flex-1 relative min-h-[250px] border-l border-b border-slate-200 ml-8 mb-8">
                                                    {[0, 1, 2, 3, 4, 5].map(level => (
                                                        <div
                                                            key={level}
                                                            className="absolute w-full border-t border-slate-100 text-[9px] text-slate-400 flex items-center"
                                                            style={{ bottom: `${level * 20}%` }}
                                                        >
                                                            <span className="absolute -left-8 w-6 text-right">{level * (maxTimelineValue / 5)}</span>
                                                        </div>
                                                    ))}

                                                    <div className="absolute inset-0">
                                                        <svg className="absolute inset-0 w-full h-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
                                                            {timelineData.series.map((s, sIdx) => {
                                                                const colors = ['#3b82f6', '#10b981', '#f59e0b', '#f43f5e', '#6366f1', '#f97316', '#a855f7', '#06b6d4'];
                                                                const color = colors[sIdx % colors.length];
                                                                const numMonths = timelineData.months.length;

                                                                const points = s.counts.map((val, mIdx) => {
                                                                    const x = ((mIdx + 0.5) / numMonths) * 100;
                                                                    const y = 100 - (val / maxTimelineValue) * 100;
                                                                    return `${x},${y}`;
                                                                }).join(' ');

                                                                return (
                                                                    <polyline
                                                                        key={sIdx}
                                                                        points={points}
                                                                        fill="none"
                                                                        stroke={color}
                                                                        strokeWidth="0.5"
                                                                        strokeLinecap="round"
                                                                        strokeLinejoin="round"
                                                                    />
                                                                );
                                                            })}
                                                        </svg>

                                                        <div className="absolute inset-0 flex">
                                                            {timelineData.months.map((month, mIdx) => (
                                                                <div key={mIdx} className="flex-1 flex flex-col items-center group relative h-full justify-end">
                                                                    {timelineData.series.map((s, sIdx) => {
                                                                        const val = s.counts[mIdx];
                                                                        const colors = ['bg-blue-500', 'bg-emerald-500', 'bg-amber-500', 'bg-rose-500', 'bg-indigo-500', 'bg-orange-500', 'bg-purple-500', 'bg-cyan-500'];
                                                                        const color = colors[sIdx % colors.length];
                                                                        const bottom = (val / maxTimelineValue) * 100;

                                                                        return (
                                                                            <div
                                                                                key={sIdx}
                                                                                className={`absolute w-2 h-2 rounded-full ${color} border-2 border-white shadow-sm z-10 hover:scale-150 cursor-pointer group/dot`}
                                                                                style={{ bottom: `calc(${Math.min(bottom, 100)}% - 4px)`, left: '50%', transform: 'translateX(-50%)' }}
                                                                            >
                                                                                <div className="absolute -top-8 left-1/2 -translate-x-1/2 bg-slate-800 text-white text-[9px] px-1.5 py-0.5 rounded opacity-0 group-hover/dot:opacity-100 transition-opacity whitespace-nowrap z-20 shadow-lg pointer-events-none">
                                                                                    {s.name}: {val}
                                                                                </div>
                                                                            </div>
                                                                        );
                                                                    })}

                                                                    <div className="absolute -bottom-8 left-1/2 -translate-x-1/2 rotate-45 origin-left text-[8px] font-bold text-slate-400 whitespace-nowrap">
                                                                        {month}
                                                                    </div>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className="mt-8 flex flex-wrap gap-3 justify-center">
                                                    {timelineData.series.map((s, idx) => {
                                                        const colors = ['bg-blue-500', 'bg-emerald-500', 'bg-amber-500', 'bg-rose-500', 'bg-indigo-500', 'bg-orange-500', 'bg-purple-500', 'bg-cyan-500'];
                                                        return (
                                                            <div key={s.id} className="flex items-center gap-2">
                                                                <div className={`w-2.5 h-2.5 rounded-full ${colors[idx % colors.length]}`}></div>
                                                                <span className="text-[10px] font-bold text-slate-600">{s.name}</span>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>

                            {/* Top Ausências */}
                            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden flex flex-col">
                                <div className="p-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                        <div className="p-1.5 bg-red-100 text-red-700 rounded"><CalendarOff size={16} /></div>
                                        <h3 className="font-bold text-slate-700 text-xs uppercase tracking-wider">Top Ausências</h3>
                                    </div>
                                    <span className="text-[9px] text-slate-400 uppercase font-black tracking-widest italic animate-pulse">Clique para detalhar</span>
                                </div>
                                <div className="flex flex-col md:flex-row h-[400px]">
                                    <div className="flex-1 overflow-y-auto border-r border-slate-100">
                                        <table className="w-full text-xs text-left">
                                            <thead className="text-[10px] text-slate-500 uppercase bg-white border-b border-slate-100 sticky top-0 font-bold">
                                                <tr><th className="px-4 py-2 w-12 text-center">#</th><th className="px-4 py-2">Empregado</th><th className="px-4 py-2 text-right">Dias</th></tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100 border-none">
                                                {annualStats.rankingAbsences.map((emp, idx) => (
                                                    <tr key={emp.id} onClick={() => setSelectedAbsenceEmployeeId(emp.id)} className={`cursor-pointer transition-colors ${selectedAbsenceEmployeeId === emp.id ? 'bg-blue-50' : 'hover:bg-slate-50'}`}>
                                                        <td className="px-4 py-3 text-center font-bold text-slate-400">{idx + 1}º</td>
                                                        <td className="px-4 py-3 font-bold text-slate-700 flex items-center gap-2">
                                                            <EmployeeAvatar photoUrl={emp.photoUrl} name={emp.name} className="w-6 h-6 rounded-full shrink-0 shadow-sm" />{emp.name}
                                                        </td>
                                                        <td className="px-4 py-3 text-right"><span className="bg-red-100 text-red-800 font-black px-2 py-0.5 rounded-full">{emp.totalAbsenceDays}</span></td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                    <div className="flex-1 p-4 bg-slate-50 overflow-y-auto">
                                        {selectedAbsenceEmployeeId && annualStats.employeesStats[selectedAbsenceEmployeeId] ? (
                                            <div className="animate-in fade-in slide-in-from-right-2 duration-300">
                                                <div className="flex items-center gap-3 mb-4 bg-white p-3 rounded-lg border border-slate-200 shadow-sm">
                                                    <EmployeeAvatar
                                                        photoUrl={annualStats.employeesStats[selectedAbsenceEmployeeId].photoUrl}
                                                        name={annualStats.employeesStats[selectedAbsenceEmployeeId].name}
                                                        className="w-12 h-12 rounded-full shadow-sm border-2 border-blue-100 shrink-0"
                                                    />
                                                    <div><div className="text-sm font-black text-slate-800 leading-none mb-1">{annualStats.employeesStats[selectedAbsenceEmployeeId].name}</div><div className="text-[10px] text-slate-500 font-bold uppercase tracking-widest">{annualStats.employeesStats[selectedAbsenceEmployeeId].totalAbsenceDays} dias ausente</div></div>
                                                </div>
                                                <div className="space-y-2">
                                                    {Object.entries(annualStats.employeesStats[selectedAbsenceEmployeeId].absenceReasons).sort((a, b) => (b[1] as number) - (a[1] as number)).map(([r, c]) => (
                                                        <div key={r} className="flex justify-between items-center text-[11px] bg-white p-2.5 rounded-lg border border-slate-100 shadow-sm transition-transform hover:scale-[1.02]"><span className="font-bold text-slate-700">{r}</span><span className="font-black text-red-600 bg-red-50 px-2 py-0.5 rounded border border-red-100">{c as number}d</span></div>
                                                    ))}
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="h-full flex flex-col items-center justify-center text-slate-400 text-center gap-2 p-4">
                                                <PieChart size={32} className="opacity-20 translate-y-2 animate-bounce" /><p className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-300">Selecione para detalhar</p>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Ranking por Motivo e Tabela Detalhada */}
                        <div className="space-y-6 pt-6 border-t border-slate-100">
                            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden flex flex-col">
                                <div className="p-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                        <div className="p-1.5 bg-orange-100 text-orange-700 rounded"><Filter size={16} /></div>
                                        <h3 className="font-bold text-slate-700 text-xs uppercase tracking-wider">Ranking por Motivo da Ausência</h3>
                                    </div>
                                    <select
                                        value={selectedReason}
                                        onChange={(e) => setSelectedReason(e.target.value)}
                                        className="text-[10px] border border-slate-200 rounded-md py-1 px-2 focus:ring-blue-500 focus:border-blue-500 bg-white font-bold"
                                    >
                                        <option value="">SELECIONE UM MOTIVO...</option>
                                        {annualStats.allReasons.map(r => <option key={r} value={r}>{r}</option>)}
                                    </select>
                                </div>
                                <div className="overflow-x-auto max-h-[300px]">
                                    <table className="w-full text-xs text-left">
                                        <thead className="text-[10px] text-slate-500 uppercase bg-white border-b border-slate-100 sticky top-0 z-10 font-bold">
                                            <tr><th className="px-4 py-2 w-12 text-center">#</th><th className="px-4 py-2">Empregado</th><th className="px-4 py-2 text-right">Dias ({selectedReason || '-'})</th></tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {!selectedReason ? (
                                                <tr><td colSpan={3} className="px-4 py-8 text-center text-slate-400 italic font-medium">Selecione um motivo acima para gerar o ranking.</td></tr>
                                            ) : (
                                                (() => {
                                                    const ranking = Object.values(annualStats.employeesStats)
                                                        .filter(emp => (emp.absenceReasons[selectedReason] as number) > 0)
                                                        .sort((a, b) => (b.absenceReasons[selectedReason] as number) - (a.absenceReasons[selectedReason] as number));
                                                    return ranking.length === 0 ? (
                                                        <tr><td colSpan={3} className="px-4 py-8 text-center text-slate-400 italic">Nenhum empregado teve ausência por "{selectedReason}" neste ano.</td></tr>
                                                    ) : (
                                                        ranking.map((emp, idx) => (
                                                            <tr key={emp.id} className="hover:bg-slate-50 transition-colors">
                                                                <td className="px-4 py-3 text-center font-bold text-slate-400">{idx + 1}º</td>
                                                                <td className="px-4 py-3 font-bold text-slate-700 flex items-center gap-2">
                                                                    <EmployeeAvatar photoUrl={emp.photoUrl} name={emp.name} className="w-6 h-6 rounded-full shrink-0 shadow-sm" />{emp.name}
                                                                </td>
                                                                <td className="px-4 py-3 text-right"><span className="bg-orange-100 text-orange-800 font-black px-3 py-1 rounded-full text-[10px] shadow-sm">{emp.absenceReasons[selectedReason] as number} dias</span></td>
                                                            </tr>
                                                        ))
                                                    );
                                                })()
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>

                            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden group">
                                <div className="p-4 bg-slate-50 border-b border-slate-100 font-black text-slate-700 text-xs uppercase tracking-widest flex items-center justify-between">
                                    Resumo Mensal ({selectedDate.getFullYear()})
                                    <TrendingUp size={16} className="text-slate-300" />
                                </div>
                                <div className="overflow-x-auto">
                                    <table className="w-full text-xs text-left uppercase font-bold">
                                        <thead className="text-[10px] text-slate-400 bg-white border-b border-slate-100 font-bold">
                                            <tr><th className="px-4 py-4 font-bold">Mês</th><th className="px-4 py-4 text-center font-bold">Reforços</th><th className="px-4 py-4 text-center font-bold">Dias Ausência</th><th className="px-4 py-4 font-bold">Top Motivos</th></tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {annualStats.monthsData.map((m, i) => (
                                                <tr key={i} className="hover:bg-slate-50 transition-colors">
                                                    <td className="px-4 py-4 font-black text-slate-800">{m.monthName}</td>
                                                    <td className="px-4 py-4 text-center font-mono text-blue-600 font-bold">{m.totalReforcos > 0 ? `${m.totalReforcos} (${m.totalReforcoHours}H)` : '-'}</td>
                                                    <td className="px-4 py-4 text-center font-mono text-red-600 font-bold">{m.totalAbsenceDays > 0 ? `${m.totalAbsenceDays}D` : '-'}</td>
                                                    <td className="px-4 py-4 text-[10px] text-slate-500 lowercase first-letter:uppercase">{Object.entries(m.absencesByReason).sort((a, b) => (b[1] as number) - (a[1] as number)).slice(0, 2).map(([r, c]) => `${r} (${c})`).join(', ') || '-'}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    </div>
                )}

                {/* ABA SALDO AF */}
                {activeTab === 'SALDO_AF' && (
                    <div className="w-full animate-in fade-in slide-in-from-bottom-4 duration-300 space-y-6 p-2 mb-6">
                        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden flex flex-col h-[700px]">
                            {/* Cabeçalho da Aba - Semelhante ao Treinamento */}
                            <div className="p-6 border-b border-slate-200 flex flex-col md:flex-row items-center justify-between bg-slate-50 shrink-0 gap-4">
                                <div className="flex items-center gap-3">
                                    <div className="p-2 bg-blue-100 rounded-lg text-blue-700">
                                        <DollarSign size={20} />
                                    </div>
                                    <div>
                                        <h3 className="font-bold text-slate-700">Controle de Saldo AF e Banco PHTT</h3>
                                        <p className="text-xs text-slate-500">Acompanhamento anual acumulado de horas extras e débitos.</p>
                                    </div>
                                </div>

                                <div className="flex flex-col md:flex-row items-center gap-4 w-full md:w-auto">
                                    {renderDateNavigator()}

                                    <div className="h-8 w-px bg-slate-200 hidden md:block"></div>

                                    <label className="flex items-center gap-2 cursor-pointer group">
                                        <div
                                            onClick={() => setHideZeroSaldo(!hideZeroSaldo)}
                                            className={`w-10 h-5 rounded-full transition-colors relative ${hideZeroSaldo ? 'bg-blue-600' : 'bg-slate-300'}`}
                                        >
                                            <div className={`absolute top-1 w-3 h-3 rounded-full bg-white transition-transform ${hideZeroSaldo ? 'left-6' : 'left-1'}`} />
                                        </div>
                                        <span className="text-xs font-bold text-slate-600 group-hover:text-slate-800 transition-colors whitespace-nowrap">Ocultar Zerados</span>
                                    </label>
                                </div>
                            </div>

                            <div className="overflow-auto flex-1">
                                <table className="w-full text-left text-sm relative">
                                    <thead className="bg-white text-slate-500 uppercase text-[10px] font-bold border-b border-slate-100 sticky top-0 z-20 shadow-sm">
                                        <tr>
                                            <th className="p-4 cursor-pointer hover:bg-slate-50 transition-colors bg-white whitespace-nowrap" onClick={() => toggleSaldoAFSort('name')}>
                                                <div className="flex items-center gap-2">Empregado <ArrowUpDown size={12} /></div>
                                            </th>
                                            <th className="p-4 cursor-pointer hover:bg-slate-50 transition-colors bg-white text-center whitespace-nowrap" onClick={() => toggleSaldoAFSort('grupo')}>
                                                <div className="flex items-center justify-center gap-2">Grupo <ArrowUpDown size={12} /></div>
                                            </th>
                                            <th className="p-4 cursor-pointer hover:bg-slate-50 transition-colors bg-white text-right whitespace-nowrap" onClick={() => toggleSaldoAFSort('saldo')}>
                                                <div className="flex items-center justify-end gap-2 text-blue-700">Saldo AF <ArrowUpDown size={12} /></div>
                                            </th>
                                            <th className="p-4 cursor-pointer hover:bg-slate-50 transition-colors bg-white text-right whitespace-nowrap" onClick={() => toggleSaldoAFSort('banco')}>
                                                <div className="flex items-center justify-end gap-2 text-purple-700">Banco PHTT <ArrowUpDown size={12} /></div>
                                            </th>
                                            <th className="p-4 text-center bg-white whitespace-nowrap">Ações</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {saldoAFData.length === 0 ? (
                                            <tr>
                                                <td colSpan={5} className="p-10 text-center text-slate-400 italic">
                                                    Nenhum registro de PHTT ou Saldo AF encontrado para este ano.
                                                </td>
                                            </tr>
                                        ) : (
                                            saldoAFData.map(({ emp, saldo, banco, grupo }) => (
                                                <tr key={emp.id} className="hover:bg-blue-50/30 transition-colors group cursor-pointer" onClick={() => buildReforcoDetails(emp.id, 'YEAR')}>
                                                    <td className="p-4 whitespace-nowrap">
                                                        <div className="flex items-center gap-3">
                                                            <EmployeeAvatar
                                                                photoUrl={emp.photoUrl}
                                                                name={emp.shortName}
                                                                className="w-8 h-8 rounded-full border border-slate-200"
                                                            />
                                                            <div>
                                                                <div className="font-bold text-slate-700">{emp.shortName}</div>
                                                                <div className="text-[10px] text-slate-400">{emp.name}</div>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td className="p-4 text-center whitespace-nowrap">
                                                        <span className={`text-[10px] font-black px-2 py-0.5 rounded border ${getGroupBadgeColor(grupo)}`}>
                                                            {grupo}
                                                        </span>
                                                    </td>
                                                    <td className={`p-4 text-right font-black text-sm whitespace-nowrap ${saldo > 0 ? 'text-emerald-600' : saldo < 0 ? 'text-red-600' : 'text-slate-400'}`}>
                                                        {saldo > 0 ? `+${saldo}` : saldo}d
                                                    </td>
                                                    <td className={`p-4 text-right font-black text-sm whitespace-nowrap ${banco > 0 ? 'text-purple-700' : 'text-slate-400'}`}>
                                                        {banco > 0 ? `+${banco}` : banco}h
                                                    </td>
                                                    <td className="p-4 text-center whitespace-nowrap">
                                                        <div className="p-2 hover:bg-blue-50 text-blue-600 rounded-lg transition-colors opacity-0 group-hover:opacity-100 flex justify-center">
                                                            <Eye size={16} />
                                                        </div>
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                )}

                {selectedEmployeeReforcos && (
                    <div className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4">
                        <div className="bg-white rounded-xl shadow-2xl w-full max-w-3xl overflow-hidden border border-slate-200">
                            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 bg-slate-50">
                                <div>
                                    <div className="text-xs uppercase text-slate-400 font-bold">Reforços e Débitos Considerados</div>
                                    <div className="text-lg font-bold text-slate-800">{selectedEmployeeReforcos.employeeName}</div>
                                </div>
                                <button onClick={closeReforcosModal} className="text-slate-500 hover:text-slate-700 text-sm font-bold">Fechar</button>
                            </div>

                            <div className="max-h-[60vh] overflow-y-auto">
                                {selectedEmployeeReforcos.reforcos.length === 0 ? (
                                    <div className="p-6 text-center text-slate-500">Nenhum registro encontrado para este período.</div>
                                ) : (
                                    <table className="w-full text-sm text-left">
                                        <thead className="text-xs text-slate-500 uppercase bg-white border-b border-slate-100 sticky top-0">
                                            <tr>
                                                <th className="px-4 py-2 w-28">Data</th>
                                                <th className="px-4 py-2">Turno</th>
                                                <th className="px-4 py-2">Grupo/Posto</th>
                                                <th className="px-4 py-2 text-right">Horas</th>
                                                <th className="px-4 py-2 text-right">Registro</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {selectedEmployeeReforcos.reforcos.map((r, idx) => {
                                                const d = new Date(r.date + 'T00:00:00');
                                                const dateStr = isNaN(d.getTime()) ? r.date : d.toLocaleDateString('pt-BR');
                                                const isDebit = r.isDebit;
                                                const isPHTT = r.isBankHours;
                                                const hasAudit = r.createdBy && r.createdAt;
                                                return (
                                                    <tr key={idx} className="hover:bg-slate-50">
                                                        <td className="px-4 py-2 font-mono text-slate-700">{dateStr}</td>
                                                        <td className={`px-4 py-2 font-bold ${isDebit ? 'text-red-600' : isPHTT ? 'text-purple-700' : 'text-slate-800'}`}>{r.shiftName}</td>
                                                        <td className={`px-4 py-2 ${isDebit ? 'text-red-600 italic' : isPHTT ? 'text-purple-700 font-bold' : 'text-slate-700'}`}>{r.groupLabel || r.group}</td>
                                                        <td className={`px-4 py-2 text-right font-bold ${isDebit ? 'text-red-600' : isPHTT ? 'text-purple-700' : 'text-emerald-600'}`}>
                                                            {r.hours > 0 ? `+${r.hours}` : r.hours}h
                                                        </td>
                                                        <td className="px-4 py-2 text-right">
                                                            {hasAudit ? (
                                                                <div className="leading-tight">
                                                                    <div className="text-[10px] font-bold text-slate-600 uppercase">{r.createdBy}</div>
                                                                    <div className="text-[8px] text-slate-400 font-mono">
                                                                        {new Date(r.createdAt!).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
                                                                    </div>
                                                                </div>
                                                            ) : (
                                                                <span className="text-[10px] text-slate-300 italic whitespace-nowrap">Antigo/Automático</span>
                                                            )}
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                )}
                            </div>
                        </div>
                    </div>
                )
                }

                {
                    selectedTrainingItem && (
                        <div className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4">
                            <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden border border-slate-200 animate-in zoom-in-95 duration-200">
                                <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50">
                                    <div className="flex items-center gap-3">
                                        <div className="w-10 h-10 rounded-full bg-slate-200 overflow-hidden ring-2 ring-indigo-100">
                                            <EmployeeAvatar
                                                photoUrl={selectedTrainingItem.emp.photoUrl}
                                                name={selectedTrainingItem.emp.shortName}
                                                className="w-full h-full"
                                            />
                                        </div>
                                        <div>
                                            <div className="text-[10px] uppercase text-slate-400 font-black tracking-wider leading-none mb-1">Histórico de Alocações em Treinamento</div>
                                            <div className="text-lg font-bold text-slate-800 leading-none">{selectedTrainingItem.emp.name}</div>
                                            <div className="text-xs text-indigo-600 font-bold mt-1">
                                                {selectedTrainingItem.stationName} • {selectedTrainingItem.totalHours}h totais
                                            </div>
                                            {modalProjectedDate && (
                                                <div className={`text-[11px] font-bold flex items-center gap-1 mt-0.5 ${modalProjectedDate <= getTodayLocal() ? 'text-emerald-600' : 'text-blue-500'}`}>
                                                    <CalendarCheck size={11} />
                                                    {modalProjectedDate <= getTodayLocal() ? 'Atingiu 100% em: ' : 'Previsão de 100%: '}
                                                    {new Date(modalProjectedDate + 'T00:00:00').toLocaleDateString('pt-BR')}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                    <button
                                        onClick={() => setSelectedTrainingItem(null)}
                                        className="p-2 hover:bg-slate-200 rounded-full text-slate-400 hover:text-slate-600 transition-colors"
                                    >
                                        <X size={20} />
                                    </button>
                                </div>

                                <div className="max-h-[60vh] overflow-y-auto">
                                    {modalAllocsLoading ? (
                                        <div className="p-12 text-center text-slate-400">
                                            <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin mx-auto mb-4"></div>
                                            <p className="text-sm font-medium">Carregando histórico completo...</p>
                                        </div>
                                    ) : modalDailyDetails.length === 0 ? (
                                        <div className="p-12 text-center text-slate-400">
                                            <GraduationCap size={48} className="mx-auto mb-4 opacity-20" />
                                            <p className="italic font-medium">Nenhuma alocação de treinamento registrada para este período.</p>
                                        </div>
                                    ) : (
                                        (() => {
                                            // Calcular acumulado crescente para exibição (ordem crescente de data)
                                            const sortedAsc = [...modalDailyDetails].sort((a, b) => a.date.localeCompare(b.date));
                                            let running = 0;
                                            const withAccum = sortedAsc.map(day => {
                                                running += day.hours;
                                                return { ...day, accumulated: running };
                                            });
                                            // Reverter para exibição decrescente (mais recentes primeiro)
                                            const sortedDesc = [...withAccum].sort((a, b) => b.date.localeCompare(a.date));
                                            const today = getTodayLocal();
                                            return (
                                                <table className="w-full text-sm text-left border-collapse">
                                                    <thead className="text-[10px] text-slate-500 uppercase bg-white border-b border-slate-100 sticky top-0 z-10">
                                                        <tr>
                                                            <th className="px-4 py-3 font-bold tracking-wider">Data do Treinamento</th>
                                                            <th className="px-4 py-3 font-bold tracking-wider">Turno</th>
                                                            <th className="px-4 py-3 font-bold tracking-wider text-right">Duração</th>
                                                            <th className="px-4 py-3 font-bold tracking-wider text-right">Acumulado</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody className="divide-y divide-slate-50">
                                                        {sortedDesc.map((day, idx) => {
                                                            const isFuture = day.date > today;
                                                            const isOver = selectedTrainingItem.totalHours > 0 && day.accumulated > selectedTrainingItem.totalHours;
                                                            const pct = selectedTrainingItem.totalHours > 0
                                                                ? ((day.accumulated / selectedTrainingItem.totalHours) * 100)
                                                                : 0;
                                                            const d = new Date(day.date + 'T00:00:00');
                                                            return (
                                                                <tr key={idx} className={`transition-colors ${isFuture ? 'bg-blue-50/40' : isOver ? 'bg-amber-50' : 'hover:bg-slate-50'}`}>
                                                                    <td className="px-4 py-3 flex items-center gap-2">
                                                                        <div className={`w-2 h-2 rounded-full flex-shrink-0 ${isFuture ? 'bg-blue-300' : 'bg-indigo-600'}`}></div>
                                                                        <span className="font-mono text-slate-600 text-xs">
                                                                            {d.toLocaleDateString('pt-BR', { weekday: 'short' }).toUpperCase()}, {d.toLocaleDateString('pt-BR')}
                                                                        </span>
                                                                        {isFuture && <span className="text-[9px] font-bold text-blue-400 uppercase">(Programado)</span>}
                                                                    </td>
                                                                    <td className="px-4 py-3 font-medium text-slate-700 text-xs">{day.shiftName}</td>
                                                                    <td className="px-4 py-3 text-right">
                                                                        <span className={`px-2 py-0.5 rounded font-bold text-xs ${isOver ? 'bg-amber-100 text-amber-700' : 'bg-indigo-50 text-indigo-700'}`}>
                                                                            {day.hours}h
                                                                        </span>
                                                                    </td>
                                                                    <td className="px-4 py-3 text-right">
                                                                        <span className={`px-2 py-0.5 rounded font-bold text-xs ${isOver ? 'bg-amber-100 text-amber-700 font-black' : isFuture ? 'text-blue-500' : 'text-slate-600'}`}>
                                                                            {day.accumulated}h
                                                                            {selectedTrainingItem.totalHours > 0 && (
                                                                                <span className="ml-1 opacity-70">({pct.toFixed(0)}%{isOver ? '!' : ''})</span>
                                                                            )}
                                                                        </span>
                                                                    </td>
                                                                </tr>
                                                            );
                                                        })}
                                                    </tbody>
                                                    <tfoot className="bg-slate-50 font-bold text-slate-700 border-t-2 border-slate-100">
                                                        <tr>
                                                            <td colSpan={2} className="px-4 py-3 text-right uppercase text-[10px]">Total Acumulado</td>
                                                            <td className="px-4 py-3 text-right text-indigo-700 text-sm">
                                                                {withAccum[withAccum.length - 1]?.accumulated ?? 0}h concluído
                                                            </td>
                                                            <td className="px-4 py-3 text-right">
                                                                {(() => {
                                                                    const total = withAccum[withAccum.length - 1]?.accumulated ?? 0;
                                                                    const isOver100 = selectedTrainingItem.totalHours > 0 && total > selectedTrainingItem.totalHours;
                                                                    return (
                                                                        <span className={`text-sm font-bold ${isOver100 ? 'text-amber-600' : 'text-slate-500'}`}>
                                                                            {selectedTrainingItem.totalHours > 0
                                                                                ? `${((total / selectedTrainingItem.totalHours) * 100).toFixed(0)}% da meta ${selectedTrainingItem.totalHours}h${isOver100 ? ' ▲' : ''}`
                                                                                : `${total}h`}
                                                                        </span>
                                                                    );
                                                                })()}
                                                            </td>
                                                        </tr>
                                                    </tfoot>
                                                </table>
                                            );
                                        })()
                                    )}
                                </div>

                                <div className="p-4 bg-indigo-50 border-t border-indigo-100 flex justify-between items-center shrink-0">
                                    <div className="text-[10px] text-indigo-600 font-bold flex items-center gap-1 uppercase">
                                        <ShieldCheck size={14} /> Dados validados pelo sistema de alocação
                                    </div>
                                    <button
                                        onClick={() => setSelectedTrainingItem(null)}
                                        className="px-4 py-2 bg-white border border-indigo-200 text-indigo-700 rounded-lg text-xs font-bold hover:bg-indigo-100 transition-colors shadow-sm"
                                    >
                                        Entendido
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                {activeTab === 'WORKFORCE' && (
                    <EmployeeStatusView
                        employees={employees}
                        allocations={allocations}
                        absenceTypes={absenceTypes}
                        assignmentTypes={assignmentTypes}
                        shiftGroups={shiftGroups}
                        shifts={shifts}
                        shiftCycles={shiftCycles}
                        workStations={[...workStations, ...adminStations]}
                        adminStations={adminStations}
                        maintenanceStops={maintenanceStops}
                        stopAllocations={stopAllocations}
                        onBack={() => handleTabChange('GENERAL')}
                        onUpdateEmployee={onUpdateEmployee}
                        currentUser={currentUser}
                        onUpdateAllocations={onUpdateAllocations ?? (() => {})}
                        onNavigateToProfile={onNavigateToProfile}
                        sectorId={sectorId}
                        sectorName={sectorName}
                        generalSettings={generalSettings!}
                        reinforcementJustifications={reinforcementJustifications}
                        embedded={true}
                    />
                )}
            </div>
        </div>
    );
};

/**
 * Cabeçalho dos painéis de detalhe da aba Mensal (Ausências, Motivo dos reforços,
 * Posto do reforço). Concentra o total do indicador no próprio card, evitando um
 * cartão de KPI separado só para repetir o número.
 */
const PANEL_TONES: Record<string, string> = {
    green: 'bg-green-100 text-green-700',
    red: 'bg-red-100 text-red-700',
    blue: 'bg-blue-100 text-blue-700',
    indigo: 'bg-indigo-100 text-indigo-700',
    slate: 'bg-slate-100 text-slate-600'
};

const PanelHeader = ({ icon, title, value, caption, tone }: {
    icon: React.ReactNode;
    title: string;
    value: React.ReactNode;
    caption?: React.ReactNode;
    tone: 'green' | 'red' | 'blue' | 'indigo' | 'slate';
}) => (
    <div className="mb-5">
        <div className="flex items-center gap-2 mb-3">
            <div className={`p-2 rounded-lg ${PANEL_TONES[tone]}`}>{icon}</div>
            <h3 className="font-bold text-slate-700 text-sm">{title}</h3>
        </div>
        <div className="text-2xl font-bold text-slate-800 leading-none">{value}</div>
        {caption && (
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mt-1.5">{caption}</div>
        )}
        <div className="border-b border-slate-100 mt-4"></div>
    </div>
);

const KPICard = ({ title, value, icon, trend, color, description }: { title: string, value: string | number, icon: React.ReactNode, trend: string, color: string, description?: React.ReactNode }) => (
    <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200 flex flex-col h-full">
        <div className="flex items-start justify-between mb-4">
            <div className="flex-1 min-w-0">
                <div className="text-xs text-slate-400 font-bold uppercase mb-1">{title}</div>
                <div className="text-2xl font-bold text-slate-800">{value}</div>
            </div>
            <div className={`p-3 bg-${color}-100 rounded-xl shrink-0 ml-4`}>
                {icon}
            </div>
        </div>

        {description && (
            <div className="mb-4 space-y-0.5">
                {description}
            </div>
        )}

        <div className="mt-auto flex justify-center">
            <div className={`text-[10px] font-bold text-${color}-600 bg-${color}-50 px-2 py-0.5 rounded-full inline-block`}>
                {trend}
            </div>
        </div>
    </div>
);

export default StatisticsView;
