
import React, { useState, useMemo, useEffect } from 'react';
import { supabase } from '../supabase';
import { 
    Employee, 
    DailyAllocation, 
    WorkStation, 
    ShiftConfig, 
    EmployeeRecord,
    SectorUser,
    ShiftCycle,
    ShiftGroupConfig,
    AbsenceType,
    MaintenanceStop,
    StopAllocation
} from '../types';
import MonthlyReportView from './MonthlyReportView';
import { auditService } from '../services/AuditService';
import { 
    X, 
    Calendar, 
    Clock, 
    Award, 
    AlertTriangle, 
    CheckCircle, 
    BarChart3,
    History,
    Search,
    ChevronRight,
    Filter,
    Layout,
    ArrowLeft,
    FileText
} from 'lucide-react';
import { formatDate, getTodayLocal, subMonths, startOfMonth, startOfYear, isAfter, isBefore, toLocalISOString, isNonWorkingDay } from '../utils/dateUtils';
import { getOriginalGroupOnDate } from '../utils/scheduleUtils';
import { calculateEmployeeKnowledgeStats, KnowledgeStat } from '../utils/trainingUtils';

interface PersonalRecordsViewProps {
    employee: Employee;
    sectorId: string;
    workStations: WorkStation[];
    adminStations?: WorkStation[];
    shifts: ShiftConfig[];
    shiftCycles: ShiftCycle[];
    shiftGroups: ShiftGroupConfig[];
    absenceTypes: AbsenceType[];
    maintenanceStops?: MaintenanceStop[];
    stopAllocations?: StopAllocation[];
    generalSettings?: any;
    /** Feriados do setor: dia sem expediente no ADM nas horas por posto. */
    extraHolidays?: { day: number; month: number; name: string }[];
    currentUser: SectorUser | null;
    onBack: () => void;
    initialTab?: string;
    onTabChange?: (tab: string) => void;
}

type TimeWindow = 'MONTH' | 'YEAR' | 'ALL';

const PersonalRecordsView: React.FC<PersonalRecordsViewProps> = ({
    employee: initialEmployee,
    sectorId,
    workStations,
    adminStations = [],
    shifts,
    shiftCycles,
    shiftGroups,
    absenceTypes,
    maintenanceStops = [],
    stopAllocations = [],
    generalSettings,
    extraHolidays,
    currentUser,
    onBack,
    initialTab = 'stats',
    onTabChange
}) => {
    const [loading, setLoading] = useState(true);
    const [employee, setEmployee] = useState<Employee>(initialEmployee);
    const [allocations, setAllocations] = useState<DailyAllocation[]>([]);
    const [timeWindow, setTimeWindow] = useState<TimeWindow>('YEAR');
    const [activeTab, setActiveTab] = useState<'stats' | 'report'>('stats');

    useEffect(() => {
        if (initialTab && (initialTab === 'stats' || initialTab === 'report')) {
            setActiveTab(initialTab as any);
        }
    }, [initialTab]);

    const handleTabSwitch = (tab: 'stats' | 'report') => {
        setActiveTab(tab);
        if (onTabChange) onTabChange(tab);
    };

    const today = getTodayLocal();

    const daysInWindow = useMemo(() => {
        if (timeWindow === 'ALL') return [];
        const days = [];
        const now = new Date();
        let startDate: Date;
        if (timeWindow === 'MONTH') startDate = startOfMonth(now);
        else startDate = startOfYear(now);

        const current = new Date(startDate);
        const endLimit = new Date(today + 'T00:00:00');

        while (current <= endLimit) {
            days.push(new Date(current));
            current.setDate(current.getDate() + 1);
        }
        return days;
    }, [timeWindow, today]);

    const allStations = useMemo(() => [
        ...(workStations || []),
        ...(adminStations || [])
    ], [workStations, adminStations]);

    // All past confirmed allocations
    const pastAllocations = useMemo(() => {
        return allocations.filter(a => 
            (a.status === 'NORMAL' || a.status === 'EXTRA' || a.status === 'PERMUTA') &&
            (isBefore(a.date, today) || a.date === today)
        );
    }, [allocations, today]);

    useEffect(() => {
        if (initialEmployee.id) {
            fetchData();
        }
    }, [initialEmployee.id]);

    const fetchData = async () => {
        setLoading(true);
        try {
            // 1. Fetch Employee and Records
            const { data: empData, error: empError } = await supabase
                .from('employees')
                .select('*, history:employee_records(*)')
                .eq('id', initialEmployee.id)
                .single();

            if (empError) throw empError;
            
            // Map records correctly (Snake to Camel)
            const mappedEmployee: Employee = {
                ...empData,
                sectorId: empData.sector_id,
                shortName: empData.short_name,
                isSupport: empData.is_support,
                history: {
                    records: (empData.history || []).map((r: any) => ({
                        id: r.id,
                        type: r.type,
                        startDate: r.start_date,
                        endDate: r.end_date,
                        value: r.value,
                        details: r.details ? (typeof r.details === 'string' ? r.details : JSON.stringify(r.details)) : undefined,
                        comment: r.comment,
                        createdAt: r.created_at,
                        sectorId: r.sector_id
                    })),
                    absences: [],
                    swaps: [],
                    reinforcements: []
                }
            };
            setEmployee(mappedEmployee);

            // 2. Fetch ALL allocations for this employee in this sector
            const { data: allocData, error: allocError } = await supabase
                .from('daily_allocations')
                .select('*')
                .eq('employee_id', initialEmployee.id)
                .eq('sector_id', sectorId)
                .order('date', { ascending: false });

            if (allocError) throw allocError;

            const mappedAllocations: DailyAllocation[] = (allocData || []).map(a => ({
                id: a.id,
                sectorId: a.sector_id,
                date: a.date ? a.date.split('T')[0].split(' ')[0] : '',
                shiftId: a.shift_id || a.shift_name || '',
                stationId: a.station_id,
                employeeId: a.employee_id,
                status: a.status,
                position: a.position,
                details: a.details ? (typeof a.details === 'string' ? a.details : JSON.stringify(a.details)) : undefined,
                createdAt: a.created_at
            }));

            setAllocations(mappedAllocations);
        } catch (error) {
            console.error('Error fetching personal records:', error);
        } finally {
            setLoading(false);
        }
    };

    // Filter allocations by time window
    const filteredAllocations = useMemo(() => {
        const baseAllocations = allocations.filter(a => 
            (a.status === 'NORMAL' || a.status === 'EXTRA' || a.status === 'PERMUTA') &&
            (isBefore(a.date, today) || a.date === today)
        );

        if (timeWindow === 'ALL') return baseAllocations;

        const now = new Date();
        let startDate: string;

        if (timeWindow === 'MONTH') {
            const start = startOfMonth(now);
            startDate = toLocalISOString(start);
        } else {
            const start = startOfYear(now);
            startDate = toLocalISOString(start);
        }

        return baseAllocations.filter(a => isAfter(a.date, startDate) || a.date === startDate);
    }, [allocations, timeWindow, today]);

    // Calculate knowledge and last operated info
    const knowledgeStats = useMemo(() => {
        return calculateEmployeeKnowledgeStats(
            employee,
            filteredAllocations,
            allStations,
            shifts,
            generalSettings,
            daysInWindow,
            undefined,
            extraHolidays
        );
    }, [employee, filteredAllocations, allStations, shifts, today, pastAllocations, daysInWindow, generalSettings, extraHolidays]);

    const totalHoursPeriod = useMemo(() => {
        return knowledgeStats.reduce((acc, stat) => acc + stat.hours, 0);
    }, [knowledgeStats]);

    const currentPHT = useMemo(() => {
        const records = employee.history?.records || [];
        return records
            .filter(r => r.type === 'PHT')
            .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
    }, [employee]);

    const currentPHTName = useMemo(() => {
        if (!currentPHT) return 'Não definido';
        return currentPHT.value;
    }, [currentPHT]);

    return (
        <div className="flex flex-col h-full bg-slate-50 overflow-hidden">
            {/* Header */}
            <div className="px-6 py-4 bg-white border-b border-slate-200 flex justify-between items-center shrink-0">
                <div className="flex items-center gap-4">
                    <button 
                        onClick={onBack}
                        className="p-2 hover:bg-slate-100 rounded-full transition-all text-slate-500 hover:text-slate-700"
                        title="Voltar"
                    >
                        <ArrowLeft size={20} />
                    </button>
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-blue-100 flex items-center justify-center text-blue-600">
                            <History size={24} />
                        </div>
                        <div>
                            <h2 className="text-xl font-bold text-slate-800">Registros Pessoal</h2>
                            <p className="text-sm text-slate-500 uppercase font-semibold tracking-tight">{employee.name}</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Tabs */}
            <div className="px-6 py-2 border-b border-slate-200 bg-white shrink-0">
                <div className="flex gap-2">
                    <button 
                        onClick={() => handleTabSwitch('stats')}
                        className={`px-4 py-2 text-sm font-bold rounded-lg transition-all ${activeTab === 'stats' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-500 hover:bg-slate-100'}`}
                    >
                        <div className="flex items-center gap-2">
                            <BarChart3 size={16} /> Estatísticas
                        </div>
                    </button>
                    <button 
                        onClick={() => handleTabSwitch('report')}
                        className={`px-4 py-2 text-sm font-bold rounded-lg transition-all ${activeTab === 'report' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-500 hover:bg-slate-100'}`}
                    >
                        <div className="flex items-center gap-2">
                            <FileText size={16} /> Relatório Mensal
                        </div>
                    </button>
                </div>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-6">
                {loading ? (
                    <div className="flex flex-col items-center justify-center h-64 gap-3">
                        <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
                        <p className="text-slate-500 font-medium">Carregando dados profissionais...</p>
                    </div>
                ) : (
                    <div className="max-w-6xl mx-auto space-y-6">
                        {activeTab === 'stats' && (
                            <div className="animate-in fade-in slide-in-from-bottom-2 duration-300 space-y-6">
                                <div className="flex justify-end">
                                    <div className="flex items-center gap-2 bg-white px-3 py-1.5 rounded-lg border border-slate-200 shadow-sm">
                                        <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                                            <Filter size={14} /> Janela:
                                        </label>
                                        <select 
                                            value={timeWindow}
                                            onChange={(e) => setTimeWindow(e.target.value as TimeWindow)}
                                            className="text-sm border-none bg-transparent focus:ring-0 outline-none transition-all cursor-pointer font-bold text-slate-700 p-0"
                                        >
                                            <option value="MONTH">Mês Atual</option>
                                            <option value="YEAR">Ano Atual</option>
                                            <option value="ALL">Todo Histórico</option>
                                        </select>
                                    </div>
                                </div>

                                {/* Overview Cards */}
                                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                                    <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                                        <div className="flex items-center justify-between mb-2">
                                            <span className="text-sm font-medium text-slate-500">Grupo Atual (PHT)</span>
                                            <div className="p-2 bg-indigo-50 text-indigo-600 rounded-lg">
                                                <Layout size={18} />
                                            </div>
                                        </div>
                                        <div className="text-2xl font-bold text-slate-800 truncate" title={currentPHTName}>
                                            {currentPHTName}
                                        </div>
                                        <div className="text-xs text-slate-400 mt-1">
                                            {currentPHT ? `Desde ${formatDate(currentPHT.startDate)}` : 'Nenhum registro'}
                                        </div>
                                    </div>
                                    <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                                        <div className="flex items-center justify-between mb-2">
                                            <span className="text-sm font-medium text-slate-500">Total de Horas</span>
                                            <div className="p-2 bg-blue-50 text-blue-600 rounded-lg">
                                                <Clock size={18} />
                                            </div>
                                        </div>
                                        <div className="text-2xl font-bold text-slate-800">{totalHoursPeriod}h</div>
                                        <div className="text-xs text-slate-400 mt-1">No período selecionado</div>
                                    </div>
                                    <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                                        <div className="flex items-center justify-between mb-2">
                                            <span className="text-sm font-medium text-slate-500">Postos Conhecidos</span>
                                            <div className="p-2 bg-purple-50 text-purple-600 rounded-lg">
                                                <Award size={18} />
                                            </div>
                                        </div>
                                        <div className="text-2xl font-bold text-slate-800">{knowledgeStats.length}</div>
                                        <div className="text-xs text-slate-400 mt-1">Com treinamento validado</div>
                                    </div>
                                    <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                                        <div className="flex items-center justify-between mb-2">
                                            <span className="text-sm font-medium text-slate-500">Reciclagens Pendentes</span>
                                            <div className="p-2 bg-amber-50 text-amber-600 rounded-lg">
                                                <AlertTriangle size={18} />
                                            </div>
                                        </div>
                                        <div className="text-2xl font-bold text-slate-800">
                                            {knowledgeStats.filter(s => s.isCritical).length}
                                        </div>
                                        <div className="text-xs text-slate-400 mt-1">Há mais de 6 meses sem operar</div>
                                    </div>
                                </div>

                                {/* Stations Stats */}
                                <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                                    <div className="px-5 py-3 border-b border-slate-100 bg-white">
                                        <h3 className="font-bold text-slate-700">Horas por Posto de Trabalho</h3>
                                    </div>
                                    <div className="overflow-x-auto">
                                        <table className="w-full text-left border-collapse">
                                            <thead>
                                                <tr className="bg-slate-50/50">
                                                    <th className="px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">Posto</th>
                                                    <th className="px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">Última Operação</th>
                                                    <th className="px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Horas</th>
                                                    <th className="px-5 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wider">Reciclagem</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100">
                                                {knowledgeStats.length > 0 ? knowledgeStats.map((stat, idx) => (
                                                    <tr key={stat.station.id} className="hover:bg-slate-50/80 transition-colors">
                                                        <td className="px-5 py-3">
                                                            <div className="font-semibold text-slate-700">{stat.station.name}</div>
                                                            <div className="text-xs text-slate-400">{stat.count} registros no período</div>
                                                        </td>
                                                        <td className="px-5 py-3">
                                                            {stat.lastDate ? (
                                                                <div className="flex items-center gap-2 text-sm text-slate-600">
                                                                    <Calendar size={14} className="text-slate-400" />
                                                                    {formatDate(stat.lastDate)}
                                                                </div>
                                                            ) : (
                                                                <span className="text-xs text-slate-400 italic">Nunca operado</span>
                                                            )}
                                                        </td>
                                                        <td className="px-5 py-3">
                                                            <div className="flex items-center gap-3">
                                                                <div className="font-bold text-slate-700 w-12">{stat.hours}h</div>
                                                                <div className="flex-1 h-2 bg-slate-100 rounded-full max-w-[100px] overflow-hidden">
                                                                    <div 
                                                                        className="h-full bg-blue-500 rounded-full" 
                                                                        style={{ width: `${Math.min(100, (stat.hours / (totalHoursPeriod || 1)) * 100)}%` }}
                                                                    ></div>
                                                                </div>
                                                            </div>
                                                        </td>
                                                        <td className="px-5 py-3">
                                                            {stat.isCritical ? (
                                                                <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-amber-50 text-amber-700 text-xs font-bold border border-amber-100">
                                                                    <AlertTriangle size={12} /> NECESSÁRIA
                                                                </div>
                                                            ) : (
                                                                <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-100">
                                                                    <CheckCircle size={12} /> EM DIA
                                                                </div>
                                                            )}
                                                        </td>
                                                    </tr>
                                                )) : (
                                                    <tr>
                                                        <td colSpan={4} className="px-5 py-8 text-center text-slate-400 italic">
                                                            Nenhum registro de atividade ou treinamento encontrado para este colaborador.
                                                        </td>
                                                    </tr>
                                                )}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            </div>
                        )}

                        {activeTab === 'report' && (
                            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden animate-in fade-in slide-in-from-bottom-2 duration-300">
                                <MonthlyReportView
                                    employee={employee}
                                    allocations={allocations}
                                    shifts={shifts}
                                    shiftCycles={shiftCycles}
                                    shiftGroups={shiftGroups}
                                    absenceTypes={absenceTypes}
                                    workStations={workStations}
                                    adminStations={adminStations}
                                    maintenanceStops={maintenanceStops}
                                    stopAllocations={stopAllocations}
                                    generalSettings={generalSettings}
                                    onBack={() => {}} // No-op as back is handled by header
                                    onPrint={() => {
                                        if (!currentUser) return;
                                        auditService.logUsability('CLICK', { id: currentUser.id, name: currentUser.name, sectorId }, {
                                            feature: 'report_generate'
                                        });
                                    }}
                                />
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

export default PersonalRecordsView;
