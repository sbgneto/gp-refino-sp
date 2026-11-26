
import React, { useState, useMemo, useEffect } from 'react';
import { supabase } from '../supabase';
import { 
    Employee, 
    DailyAllocation, 
    WorkStation, 
    ShiftConfig, 
    EmployeeRecord,
    SectorUser
} from '../types';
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
    Layout
} from 'lucide-react';
import { formatDate, getTodayLocal, subMonths, startOfMonth, startOfYear, isAfter, isBefore, toLocalISOString } from '../utils/dateUtils';

interface PersonalRecordsModalProps {
    isOpen: boolean;
    onClose: () => void;
    employeeId: string;
    sectorId: string;
    workStations: WorkStation[];
    adminStations?: WorkStation[];
    shifts: ShiftConfig[];
    currentUser: SectorUser | null;
}

type TimeWindow = 'MONTH' | 'YEAR' | 'ALL';

const PersonalRecordsModal: React.FC<PersonalRecordsModalProps> = ({
    isOpen,
    onClose,
    employeeId,
    sectorId,
    workStations,
    adminStations = [],
    shifts,
    currentUser
}) => {
    const [loading, setLoading] = useState(true);
    const [employee, setEmployee] = useState<Employee | null>(null);
    const [allocations, setAllocations] = useState<DailyAllocation[]>([]);
    const [timeWindow, setTimeWindow] = useState<TimeWindow>('YEAR');
    const [activeTab, setActiveTab] = useState<'stats' | 'history' | 'knowledge'>('stats');

    const today = getTodayLocal();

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
        if (isOpen && employeeId) {
            fetchData();
        }
    }, [isOpen, employeeId]);

    const fetchData = async () => {
        setLoading(true);
        try {
            // 1. Fetch Employee and Records
            const { data: empData, error: empError } = await supabase
                .from('employees')
                .select('*, history:employee_records(*)')
                .eq('id', employeeId)
                .single();

            if (empError) throw empError;
            
            // Map records correctly
            const mappedEmployee: Employee = {
                ...empData,
                history: {
                    records: empData.history || []
                }
            };
            setEmployee(mappedEmployee);

            // 2. Fetch ALL allocations for this employee in this sector
            const { data: allocData, error: allocError } = await supabase
                .from('daily_allocations')
                .select('*')
                .eq('employee_id', employeeId)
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
                details: a.details,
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
        // Consider only past allocations (today or earlier) and not absent/off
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
        if (!employee) return [];

        const records = employee.history?.records || [];
        const knowledgeIds = new Set(
            records
                .filter(r => r.type === 'CONHECIMENTO')
                .map(r => r.value)
        );

        const sixMonthsAgo = toLocalISOString(subMonths(new Date(), 6));

        // Get all PHTT records that represent a temporary assignment to a station
        const phttAssignments = records.filter(r => r.type === 'PHTT');

        return allStations
            .filter(ws => knowledgeIds.has(ws.id) || knowledgeIds.has(ws.name))
            .map(ws => {
                // Operation data from Daily Allocations (must be past/today)
                const wsAllocations = pastAllocations.filter(a => a.stationId === ws.id);
                const lastAllocDate = wsAllocations.length > 0 ? wsAllocations[0].date : null;

                // Operation data from PHTT assignments (ADM or elsewhere)
                const wsPhtt = phttAssignments.filter(r => {
                    const matchesId = r.value === ws.id || r.value === ws.name;
                    let matchesDetails = false;
                    if (r.details) {
                        try {
                            const details = JSON.parse(r.details);
                            matchesDetails = details.admStationId === ws.id || details.stationId === ws.id;
                        } catch {}
                    }
                    return matchesId || matchesDetails;
                });

                // Find the latest valid date for PHTT (must not be in the future)
                let lastPhttDate: string | null = null;
                wsPhtt.forEach(r => {
                    // Use endDate if available, else start date.
                    const dateToCheck = r.endDate || r.startDate;
                    // If the record is currently active (endDate is null or in future), 
                    // the "last operation" is effectively Today.
                    const effectiveLastDate = (!r.endDate || !isBefore(r.endDate, today)) ? today : r.endDate;
                    
                    // But we never show a date beyond today for "last operation"
                    const finalizedDate = (isBefore(effectiveLastDate, today) || effectiveLastDate === today) ? effectiveLastDate : today;

                    if (!lastPhttDate || isAfter(finalizedDate, lastPhttDate)) {
                        lastPhttDate = finalizedDate;
                    }
                });

                const finalLastDate = (lastAllocDate && lastPhttDate) 
                    ? (isAfter(lastAllocDate, lastPhttDate) ? lastAllocDate : lastPhttDate)
                    : (lastAllocDate || lastPhttDate);
                
                const isCritical = !finalLastDate || isBefore(finalLastDate, sixMonthsAgo);
                
                // Total hours in filtered window from allocations
                const windowAllocations = filteredAllocations.filter(a => a.stationId === ws.id);
                let totalHours = windowAllocations.reduce((acc, a) => {
                    const shift = shifts.find(s => s.id === a.shiftId || s.name === a.shiftId);
                    return acc + (shift?.duration || 0);
                }, 0);

                // Add hours from PHTT in the selected window
                // (This is an approximation: assuming 8h/day for PHTT assignments in ADM or similar)
                // For simplicity, we'll only count if timeWindow is YEAR or ALL, or we need to calculate overlap.
                // Let's at least mark it.

                return {
                    station: ws,
                    lastDate: finalLastDate,
                    isCritical,
                    hours: totalHours,
                    count: windowAllocations.length + wsPhtt.length // Show count of both
                };
            })
            .sort((a, b) => (b.hours - a.hours));
    }, [employee, allocations, filteredAllocations, allStations, shifts, today, pastAllocations]);

    const totalHoursPeriod = useMemo(() => {
        return filteredAllocations.reduce((acc, a) => {
            const shift = shifts.find(s => s.id === a.shiftId || s.name === a.shiftId);
            return acc + (shift?.duration || 0);
        }, 0);
    }, [filteredAllocations, shifts]);

    // Combined history for the "History" tab
    const combinedHistory = useMemo(() => {
        const hist: any[] = filteredAllocations.map(a => ({
            id: a.id,
            date: a.date,
            stationId: a.stationId,
            shiftId: a.shiftId,
            status: a.status,
            type: 'ALLOCATION',
            createdAt: a.createdAt
        }));

        if (employee) {
            const now = new Date();
            let startDate: string | null = null;
            if (timeWindow === 'MONTH') startDate = toLocalISOString(startOfMonth(now));
            else if (timeWindow === 'YEAR') startDate = toLocalISOString(startOfYear(now));

            (employee.history?.records || [])
                .filter(r => r.type === 'PHTT')
                .forEach(r => {
                    // Check if record overlaps with time window
                    const isAfterStart = !startDate || !r.endDate || !isBefore(r.endDate, startDate);
                    if (!isAfterStart) return;

                    // Extract station from value or details
                    let stationId = r.value;
                    try {
                        const details = r.details ? JSON.parse(r.details) : {};
                        stationId = details.admStationId || details.stationId || stationId;
                    } catch {}

                    hist.push({
                        id: r.id,
                        date: r.startDate,
                        endDate: r.endDate,
                        stationId: stationId,
                        shiftId: 'ADM',
                        status: 'EMPRESTADO',
                        type: 'PHTT',
                        createdAt: r.createdAt
                    });
                });
        }

        return hist.sort((a, b) => b.date.localeCompare(a.date));
    }, [filteredAllocations, employee, timeWindow]);

    const currentPHT = useMemo(() => {
        if (!employee) return null;
        const records = employee.history?.records || [];
        // PHT value can be a string station name/id or number (legacy)
        return records
            .filter(r => r.type === 'PHT')
            .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
    }, [employee]);

    if (!isOpen) return null;

    const currentPHTName = currentPHT ? 
        (allStations.find(ws => ws.id === currentPHT.value || ws.name === currentPHT.value)?.name || currentPHT.value) 
        : 'Não definido';

    return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden border border-slate-200">
                {/* Header */}
                <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex justify-between items-center">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-blue-100 flex items-center justify-center text-blue-600">
                            <History size={24} />
                        </div>
                        <div>
                            <h2 className="text-xl font-bold text-slate-800">Registros Pessoal</h2>
                            <p className="text-sm text-slate-500">{employee?.name || 'Carregando...'}</p>
                        </div>
                    </div>
                    <button 
                        onClick={onClose}
                        className="p-2 hover:bg-slate-200 rounded-full transition-colors text-slate-400 hover:text-slate-600"
                    >
                        <X size={24} />
                    </button>
                </div>

                {/* Tabs & Filters */}
                <div className="px-6 py-2 border-b border-slate-100 flex flex-wrap items-center justify-between gap-4 bg-white">
                    <div className="flex gap-1 p-1 bg-slate-100 rounded-lg">
                        <button 
                            onClick={() => setActiveTab('stats')}
                            className={`px-4 py-1.5 text-sm font-medium rounded-md transition-all ${activeTab === 'stats' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                        >
                            <div className="flex items-center gap-2">
                                <BarChart3 size={16} /> Estatísticas
                            </div>
                        </button>
                        <button 
                            onClick={() => setActiveTab('history')}
                            className={`px-4 py-1.5 text-sm font-medium rounded-md transition-all ${activeTab === 'history' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                        >
                            <div className="flex items-center gap-2">
                                <Clock size={16} /> Histórico
                            </div>
                        </button>
                    </div>
                </div>

                {/* Content */}
                <div className="flex-1 overflow-y-auto p-6 bg-slate-50/30">
                    {loading ? (
                        <div className="flex flex-col items-center justify-center h-64 gap-3">
                            <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
                            <p className="text-slate-500 font-medium">Carregando dados...</p>
                        </div>
                    ) : (
                        <>
                            {activeTab === 'stats' && (
                                <div className="space-y-6">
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
                                                <span className="text-sm font-medium text-slate-500">Posto Atual (PHT)</span>
                                                <div className="p-2 bg-indigo-50 text-indigo-600 rounded-lg">
                                                    <Layout size={18} />
                                                </div>
                                            </div>
                                            <div className="text-lg font-bold text-slate-800 truncate" title={currentPHTName}>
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
                                                                <div className="text-xs text-slate-400">{stat.count} alocações no período</div>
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
                                                                Nenhum conhecimento técnico registrado para este colaborador.
                                                            </td>
                                                        </tr>
                                                    )}
                                                </tbody>
                                            </table>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {activeTab === 'history' && (
                                <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                                    <div className="px-5 py-3 border-b border-slate-100 bg-white">
                                        <h3 className="font-bold text-slate-700">Histórico de Alocações</h3>
                                    </div>
                                    <div className="divide-y divide-slate-100 max-h-[500px] overflow-y-auto">
                                        {combinedHistory.length > 0 ? combinedHistory.map(item => (
                                            <div key={item.id} className="px-5 py-3 flex items-center justify-between hover:bg-slate-50 transition-colors">
                                                <div className="flex items-center gap-4">
                                                    <div className={`w-10 h-10 rounded-lg flex flex-col items-center justify-center text-[10px] font-bold ${
                                                        item.status === 'EXTRA' ? 'bg-amber-100 text-amber-700' : 
                                                        item.status === 'PERMUTA' ? 'bg-purple-100 text-purple-700' : 
                                                        item.status === 'EMPRESTADO' ? 'bg-indigo-100 text-indigo-700' :
                                                        'bg-blue-100 text-blue-700'
                                                    }`}>
                                                        <span>{item.date.split('-')[2]}</span>
                                                        <span className="uppercase">{new Date(item.date + 'T00:00:00').toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}</span>
                                                    </div>
                                                    <div>
                                                        <div className="font-bold text-slate-700">
                                                            {allStations.find(ws => ws.id === item.stationId)?.name || item.stationId || 'Posto Desconhecido'}
                                                        </div>
                                                        <div className="text-xs text-slate-500 flex items-center gap-2">
                                                            <span className="flex items-center gap-1"><Clock size={12} /> {item.shiftId}</span>
                                                            <span className={`px-1.5 py-0.5 rounded font-medium ${
                                                                item.status === 'EMPRESTADO' ? 'bg-indigo-50 text-indigo-600' : 'bg-slate-100 text-slate-600'
                                                            }`}>#{item.status}</span>
                                                            {item.endDate && (
                                                                <span className="text-slate-400">até {formatDate(item.endDate)}</span>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="text-right">
                                                    <div className="text-sm font-medium text-slate-600">
                                                        {item.type === 'PHTT' ? 'Efetivo' : `${shifts.find(s => s.id === item.shiftId || s.name === item.shiftId)?.duration || 0}h trabalhadas`}
                                                    </div>
                                                    <div className="text-[10px] text-slate-400">
                                                        Registrado em {formatDate(item.createdAt?.split('T')[0] || '')}
                                                    </div>
                                                </div>
                                            </div>
                                        )) : (
                                            <div className="px-5 py-12 text-center">
                                                <Calendar size={48} className="mx-auto text-slate-200 mb-3" />
                                                <p className="text-slate-400 italic">Nenhuma alocação confirmada no período selecionado.</p>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}
                        </>
                    )}
                </div>

                {/* Footer */}
                <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-3">
                    <button 
                        onClick={onClose}
                        className="px-6 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg font-bold hover:bg-slate-50 transition-all shadow-sm"
                    >
                        Fechar
                    </button>
                </div>
            </div>
        </div>
    );
};

export default PersonalRecordsModal;
