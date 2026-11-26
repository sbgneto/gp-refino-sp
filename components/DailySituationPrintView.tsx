import React, { useMemo } from 'react';
import EmployeeAvatar from './EmployeeAvatar';
import { Employee, WorkStation, ShiftConfig, ShiftCycle, DailyAllocation, ShiftGroupConfig, AbsenceType, GeneralSettings, EmployeeRecord } from '../types';
import { Printer, X, User as UserIcon } from 'lucide-react';
import { formatDate, getTodayLocal, isNonWorkingDay } from '../utils/dateUtils';
import { calculateTrainingProgress, mesclarAlocacoesDeTreinamento } from '../utils/trainingUtils';
import { useTrainingAllocations, inicioDoTreinamentoMaisAntigo } from '../hooks/useTrainingAllocations';
import { getAdmStationIdOnDate, getReforcoAdmOnDate, isEmployeeRetiredOnDate } from '../utils/scheduleUtils';

interface DailySituationPrintViewProps {
    isOpen: boolean;
    onClose: () => void;
    selectedDate: string;
    groupedEmployees: Record<string, Employee[]>;
    employeeStatusMap: Map<string, any>;
    sectorId: string;
    sectorName?: string;
    workStations: WorkStation[];
    adminStations: WorkStation[];
    allocations: DailyAllocation[];
    shifts: ShiftConfig[];
    shiftGroups: ShiftGroupConfig[];
    absenceTypes: AbsenceType[];
    /** Origem das horas de um dia de treinamento ADM. Sem ela, usa o padrão de 8h. */
    generalSettings?: GeneralSettings;
    /** Feriados do setor: o posto do ADM só vale em dia útil. */
    extraHolidays?: { day: number; month: number; name: string }[];
}

const DailySituationPrintView: React.FC<DailySituationPrintViewProps> = ({
    isOpen,
    onClose,
    selectedDate,
    groupedEmployees,
    employeeStatusMap,
    sectorId,
    sectorName,
    workStations,
    adminStations,
    allocations,
    shifts,
    shiftGroups,
    absenceTypes,
    generalSettings,
    extraHolidays
}) => {
    // Progresso do treinamento sobre o histórico inteiro, não só a janela de
    // ±45 dias da escala (que deixava de fora o começo de um treinamento longo).
    const inicioDosTreinamentos = useMemo(() => inicioDoTreinamentoMaisAntigo(Object.values(groupedEmployees).flat()), [groupedEmployees]);
    const { data: historicoTreinamento } = useTrainingAllocations(isOpen ? sectorId : undefined, inicioDosTreinamentos);
    const alocacoesDeTreinamento = useMemo(
        () => mesclarAlocacoesDeTreinamento(historicoTreinamento, allocations),
        [historicoTreinamento, allocations],
    );
    if (!isOpen) return null;

    // Posto do ADM: reforço no ADM > rodízio > PHTT > PHT, como na grade. Só em
    // dia útil ou em dia de reforço no ADM (fim de semana e feriado, nacional ou
    // do setor, o ADM não está no posto sem reforço).
    const admDiaUtil = !isNonWorkingDay(new Date(selectedDate + 'T00:00:00'), extraHolidays);
    const postoAdmDoDia = (records: EmployeeRecord[]): string | null => {
        const reforcoAdm = getReforcoAdmOnDate(records, selectedDate);
        if (reforcoAdm?.admStationId) return reforcoAdm.admStationId;
        return admDiaUtil || reforcoAdm ? getAdmStationIdOnDate(records, selectedDate) : null;
    };

    // Map Tailwind classes to hex for reliable printing
    const tailwindToHex: Record<string, string> = {
        'bg-blue-50': '#eff6ff', 'bg-blue-100': '#dbeafe', 'bg-blue-200': '#bfdbfe', 'bg-blue-300': '#93c5fd', 'bg-blue-400': '#60a5fa', 'bg-blue-500': '#3b82f6', 'bg-blue-600': '#2563eb', 'bg-blue-700': '#1d4ed8', 'bg-blue-800': '#1e40af', 'bg-blue-900': '#1e3a8a',
        'bg-green-50': '#f0fdf4', 'bg-green-100': '#dcfce7', 'bg-green-200': '#bbf7d0', 'bg-green-300': '#86efac', 'bg-green-400': '#4ade80', 'bg-green-500': '#22c55e', 'bg-green-600': '#16a34a', 'bg-green-700': '#15803d', 'bg-green-800': '#166534', 'bg-green-900': '#14532d',
        'bg-yellow-50': '#fefce8', 'bg-yellow-100': '#fef9c3', 'bg-yellow-200': '#fef08a', 'bg-yellow-300': '#fde047', 'bg-yellow-400': '#facc15', 'bg-yellow-500': '#eab308', 'bg-yellow-600': '#ca8a04', 'bg-yellow-700': '#a16207', 'bg-yellow-800': '#854d0e', 'bg-yellow-900': '#713f12',
        'bg-purple-50': '#faf5ff', 'bg-purple-100': '#f3e8ff', 'bg-purple-200': '#e9d5ff', 'bg-purple-300': '#d8b4fe', 'bg-purple-400': '#c084fc', 'bg-purple-500': '#a855f7', 'bg-purple-600': '#9333ea', 'bg-purple-700': '#7e22ce', 'bg-purple-800': '#6b21a8', 'bg-purple-900': '#581c87',
        'bg-orange-50': '#fff7ed', 'bg-orange-100': '#ffedd5', 'bg-orange-200': '#fed7aa', 'bg-orange-300': '#fdba74', 'bg-orange-400': '#fb923c', 'bg-orange-500': '#f97316', 'bg-orange-600': '#ea580c', 'bg-orange-700': '#c2410c', 'bg-orange-800': '#9a3412', 'bg-orange-900': '#7c2d12',
        'bg-red-50': '#fef2f2', 'bg-red-100': '#fee2e2', 'bg-red-200': '#fecaca', 'bg-red-300': '#fca5a5', 'bg-red-400': '#f87171', 'bg-red-500': '#ef4444', 'bg-red-600': '#dc2626', 'bg-red-700': '#b91c1c', 'bg-red-800': '#991b1b', 'bg-red-900': '#7f1d1d',
        'bg-pink-50': '#fdf2f8', 'bg-pink-100': '#fce7f3', 'bg-pink-200': '#fbcfe8', 'bg-pink-300': '#f9a8d4', 'bg-pink-400': '#f472b6', 'bg-pink-500': '#ec4899', 'bg-pink-600': '#db2777', 'bg-pink-700': '#be185d', 'bg-pink-800': '#9d174d', 'bg-pink-900': '#831843',
        'bg-slate-50': '#f8fafc', 'bg-slate-100': '#f1f5f9', 'bg-slate-200': '#e2e8f0', 'bg-slate-300': '#cbd5e1', 'bg-slate-400': '#94a3b8', 'bg-slate-500': '#64748b', 'bg-slate-600': '#475569', 'bg-slate-700': '#334155', 'bg-slate-800': '#1e293b', 'bg-slate-900': '#0f172a',
        'bg-indigo-50': '#eef2ff', 'bg-indigo-100': '#e0e7ff', 'bg-indigo-200': '#c7d2fe', 'bg-indigo-300': '#a5b4fc', 'bg-indigo-400': '#818cf8', 'bg-indigo-500': '#6366f1', 'bg-indigo-600': '#4f46e5', 'bg-indigo-700': '#4338ca', 'bg-indigo-800': '#3730a3', 'bg-indigo-900': '#312e81',
        'bg-violet-50': '#f5f3ff', 'bg-violet-100': '#ede9fe', 'bg-violet-200': '#ddd6fe', 'bg-violet-300': '#c4b5fd', 'bg-violet-400': '#a78bfa', 'bg-violet-500': '#8b5cf6', 'bg-violet-600': '#7c3aed', 'bg-violet-700': '#6d28d9', 'bg-violet-800': '#5b21b6', 'bg-violet-900': '#4c1d95',
        'bg-emerald-50': '#ecfdf5', 'bg-emerald-100': '#d1fae5', 'bg-emerald-200': '#a7f3d0', 'bg-emerald-300': '#6ee7b7', 'bg-emerald-400': '#34d399', 'bg-emerald-500': '#10b981', 'bg-emerald-600': '#059669', 'bg-emerald-700': '#047857', 'bg-emerald-800': '#065f46', 'bg-emerald-900': '#064e3b',
        'bg-teal-50': '#f0fdfa', 'bg-teal-100': '#ccfbf1', 'bg-teal-200': '#99f6e4', 'bg-teal-300': '#5eead4', 'bg-teal-400': '#2dd4bf', 'bg-teal-500': '#14b8a6', 'bg-teal-600': '#0d9488', 'bg-teal-700': '#0f766e', 'bg-teal-800': '#115e59', 'bg-teal-900': '#134e4a',
        'bg-cyan-50': '#ecfeff', 'bg-cyan-100': '#cffafe', 'bg-cyan-200': '#a5f3fc', 'bg-cyan-300': '#67e8f9', 'bg-cyan-400': '#22d3ee', 'bg-cyan-500': '#06b6d4', 'bg-cyan-600': '#0891b2', 'bg-cyan-700': '#0e7490', 'bg-cyan-800': '#155e75', 'bg-cyan-900': '#164e63',
        'bg-sky-50': '#f0f9ff', 'bg-sky-100': '#e0f2fe', 'bg-sky-200': '#bae6fd', 'bg-sky-300': '#7dd3fc', 'bg-sky-400': '#38bdf8', 'bg-sky-500': '#0ea5e9', 'bg-sky-600': '#0284c7', 'bg-sky-700': '#0369a1', 'bg-sky-800': '#075985', 'bg-sky-900': '#0c4a6e',
        'bg-fuchsia-50': '#fdf4ff', 'bg-fuchsia-100': '#fae8ff', 'bg-fuchsia-200': '#f5d0fe', 'bg-fuchsia-300': '#f0abfc', 'bg-fuchsia-400': '#e879f9', 'bg-fuchsia-500': '#d946ef', 'bg-fuchsia-600': '#c026d3', 'bg-fuchsia-700': '#a21caf', 'bg-fuchsia-800': '#86198f', 'bg-fuchsia-900': '#701a75',
        'bg-rose-50': '#fff1f2', 'bg-rose-100': '#ffe4e6', 'bg-rose-200': '#fecdd3', 'bg-rose-300': '#fda4af', 'bg-rose-400': '#fb7185', 'bg-rose-500': '#f43f5e', 'bg-rose-600': '#e11d48', 'bg-rose-700': '#be123c', 'bg-rose-800': '#9f1239', 'bg-rose-900': '#881337',
        'bg-lime-50': '#f7fee7', 'bg-lime-100': '#ecfccb', 'bg-lime-200': '#d9f99d', 'bg-lime-300': '#bef264', 'bg-lime-400': '#a3e635', 'bg-lime-500': '#84cc16', 'bg-lime-600': '#65a30d', 'bg-lime-700': '#4d7c0f', 'bg-lime-800': '#3f6212', 'bg-lime-900': '#365314',
        'bg-amber-50': '#fffbeb', 'bg-amber-100': '#fef3c7', 'bg-amber-200': '#fde68a', 'bg-amber-300': '#fcd34d', 'bg-amber-400': '#fbbf24', 'bg-amber-500': '#f59e0b', 'bg-amber-600': '#d97706', 'bg-amber-700': '#b45309', 'bg-amber-800': '#92400e', 'bg-amber-900': '#78350f',
    };

    const handlePrint = () => {
        window.print();
    };

    // Get all shift groups from config (excluding ADM which has its own column)
    const shiftGroupCodes = shiftGroups
        .filter(sg => {
            const code = (sg.code || sg.id || '').toUpperCase();
            return code !== 'ADM' && !code.includes('ADMINISTRATIVO');
        })
        .map(sg => (sg.code || sg.id))
        .filter(Boolean);
    
    const displayGroups = [...shiftGroupCodes];
    
    // Check if ADM column should be shown
    const admGroup = shiftGroups.find(sg => {
        const code = (sg.code || sg.id || '').toUpperCase();
        return code === 'ADM' || code.includes('ADMINISTRATIVO');
    });

    const hasAdm = !!admGroup || Object.values(groupedEmployees).flat().some(emp => {
        const status = employeeStatusMap.get(emp.id);
        if (!status) return false;
        const group = (status.group || '').toUpperCase();
        const pht = (status.pht || '').toUpperCase();
        const phtt = (status.phtt || '').toUpperCase();
        return group.includes('ADM') || pht.includes('ADM') || phtt.includes('ADM');
    });

    const admGroupName = admGroup ? (admGroup.code || admGroup.id) : 'ADM';
    const mainGroups = hasAdm ? [...displayGroups, admGroupName] : displayGroups;
    
    // Collect absent employees who don't have a PHT and are not ADM (orphans)
    const orphanedAbsentEmps = (groupedEmployees['AUSENTES'] || []).filter(emp => {
        const status = employeeStatusMap.get(emp.id);
        const group = (status?.group || '').toUpperCase();
        const pht = (status?.pht || '').toUpperCase();
        const phtt = (status?.phtt || '').toUpperCase();
        const isAdm = group === admGroupName.toUpperCase() || group.includes('ADM') || group.includes('ADMINISTRATIVO') ||
                     pht === admGroupName.toUpperCase() || pht.includes('ADM') || pht.includes('ADMINISTRATIVO') ||
                     phtt === admGroupName.toUpperCase() || phtt.includes('ADM') || phtt.includes('ADMINISTRATIVO');
        return !status?.pht && !isAdm;
    });

    const bottomGroups = ['Sem Atribuição', 'Outros'].filter(g => {
        const hasEmps = groupedEmployees[g] && groupedEmployees[g].length > 0;
        const hasOrphans = g === 'Outros' && orphanedAbsentEmps.length > 0;
        const isAdm = g === admGroupName || g === 'ADM' || g.toUpperCase().includes('ADMINISTRATIVO');
        return (hasEmps || hasOrphans) && !isAdm;
    });

    const getAdmStructure = () => {
        // Aggregate all employees who belong to ADM
        const allEmps = Object.values(groupedEmployees).flat();
        const admEmps = allEmps.filter(emp => {
            const status = employeeStatusMap.get(emp.id);
            if (!status) return false;
            const group = (status.group || '').toUpperCase();
            const pht = (status.pht || '').toUpperCase();
            const phtt = (status.phtt || '').toUpperCase();
            const isAdmGroup = group === admGroupName.toUpperCase() || group.includes('ADM') || group.includes('ADMINISTRATIVO');
            const isAdmPht = pht === admGroupName.toUpperCase() || pht.includes('ADM') || pht.includes('ADMINISTRATIVO');
            const isAdmPhtt = phtt === admGroupName.toUpperCase() || phtt.includes('ADM') || phtt.includes('ADMINISTRATIVO');
            return isAdmGroup || isAdmPht || isAdmPhtt;
        }).reduce((acc, emp) => {
            if (!acc.find(e => e.id === emp.id)) acc.push(emp);
            return acc;
        }, [] as Employee[]);
        
        const manager = admEmps.find(e => {
            const status = employeeStatusMap.get(e.id);
            return status?.status !== 'ABSENT' && e.history.records.some(r => 
                r.type === 'ATRIBUICAO' && r.value === 'GERENTE' && 
                r.startDate <= selectedDate && (!r.endDate || r.endDate >= selectedDate)
            );
        });

        const coordinator = admEmps.find(e => {
            const status = employeeStatusMap.get(e.id);
            return status?.status !== 'ABSENT' && e.history.records.some(r => 
                r.type === 'ATRIBUICAO' && r.value === 'COORDENADOR' && 
                r.startDate <= selectedDate && (!r.endDate || r.endDate >= selectedDate)
            );
        });

        const categorizedIds = new Set([manager?.id, coordinator?.id].filter(Boolean));

        // Separate Absent employees who belong to ADM
        const absentEmps = admEmps.filter(e => {
            const status = employeeStatusMap.get(e.id);
            return status?.status === 'ABSENT';
        });
        absentEmps.forEach(e => categorizedIds.add(e.id));

        // Other ADM stations - Reverse order as requested
        const stationMap: Record<string, Employee[]> = {};
        [...adminStations].reverse().forEach(ws => {
            const emps = admEmps.filter(e => {
                if (categorizedIds.has(e.id)) return false;

                const status = employeeStatusMap.get(e.id);
                
                // Posto ADM do dia mesmo sem estar "no posto" (ex: disponível):
                // rodízio (TROCA_ADM) > PHTT > PHT. admStationId é gravado com o nome.
                const admStationId = postoAdmDoDia(e.history.records);

                const isAtStation = status?.detail === ws.name || 
                                   allocations.some(a => a.employeeId === e.id && a.date === selectedDate && a.stationId === ws.id) ||
                                   (!!admStationId && (admStationId === ws.id || admStationId === ws.name));
                
                return isAtStation;
            });
            if (emps.length > 0) {
                stationMap[ws.name] = emps;
                emps.forEach(e => categorizedIds.add(e.id));
            }
        });

        // Any ADM employee not yet categorized
        const others = admEmps.filter(e => !categorizedIds.has(e.id));

        return { manager, coordinator, stationMap, others, absentEmps, totalCount: admEmps.length };
    };

    const sortEmployees = (emps: Employee[]) => {
        return [...emps].sort((a, b) => {
            const statusA = employeeStatusMap.get(a.id);
            const statusB = employeeStatusMap.get(b.id);

            // Category scores: 0 = Present, 1 = Loaned, 2 = Absent
            const getCategory = (status: any) => {
                if (status?.status === 'ABSENT') return 2;
                if (status?.phtt) return 1;
                return 0;
            };

            const catA = getCategory(statusA);
            const catB = getCategory(statusB);

            if (catA !== catB) return catA - catB;

            // Within same category, sort by name
            const nameA = (a.shortName || a.name).toLowerCase();
            const nameB = (b.shortName || b.name).toLowerCase();
            return nameA.localeCompare(nameB);
        });
    };

    const renderEmployeeCard = (emp: Employee, isAdmColumn = false) => {
        const status = employeeStatusMap.get(emp.id);
        
        // Get Knowledge (CONHECIMENTO) - Map ID to Name if possible
        const knowledge = (emp.history?.records || []).filter(r => 
            r.type === 'CONHECIMENTO' && 
            r.startDate <= selectedDate && (!r.endDate || r.endDate >= selectedDate)
        ).map(r => {
            // Try to find station name if value is an ID
            const station = workStations.find(ws => ws.id === r.value);
            return station ? station.name : r.value;
        });

        // Get Training (TREINAMENTO)
        const trainingInstances = calculateTrainingProgress(emp, alocacoesDeTreinamento, shifts, workStations, selectedDate, generalSettings?.admin_reinforcement_hours_default || 8);
        const activeTrainings = trainingInstances.filter(t => t.isActive);

        // Get Absence Record for the footer (Dynamic based on absenceTypes)
        const absenceRecord = (emp.history?.records || []).find(r => {
            const type = r.type as string;
            const isStandardAbsence = ['AUSENCIA', 'FERIAS', 'LICENCA', 'ATESTADO', 'FOLGA'].includes(type);
            const isCustomAbsence = absenceTypes.some(at => at.name.toUpperCase() === type.toUpperCase());
            return (isStandardAbsence || isCustomAbsence) &&
                r.startDate <= selectedDate && (!r.endDate || r.endDate >= selectedDate);
        });

        let admStationName = '';
        if (isAdmColumn) {
            // Posto do dia: rodízio (TROCA_ADM) > PHTT > PHT
            const admStationId = postoAdmDoDia(emp.history?.records || []);
            if (admStationId) {
                const station = [...workStations, ...adminStations].find(ws => ws.id === admStationId || ws.name === admStationId);
                admStationName = station ? station.name : admStationId;
            }
            // Fallback to status detail if it looks like a station name
            if (!admStationName && status?.detail && !['Disponível', 'Escalado', 'Folga', 'Férias'].includes(status.detail)) {
                admStationName = status.detail.includes('->') ? status.detail.split('->')[1].trim() : status.detail;
            }
        }

        return (
            <div key={emp.id} className="flex flex-col bg-white border border-slate-400 rounded-lg shadow-sm overflow-hidden">
                <div className="flex items-stretch min-h-[54px]">
                    {/* Left Side: Photo and War Name */}
                    <div className="flex flex-col items-center p-1 bg-slate-50/50 border-r border-slate-100 w-16 shrink-0">
                        <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-400 overflow-hidden mb-0.5">
                            <EmployeeAvatar
                                photoUrl={emp.photoUrl}
                                name={emp.shortName || emp.name}
                                className="w-full h-full"
                                grayscale={isEmployeeRetiredOnDate(emp, selectedDate)}
                            />
                        </div>
                        <span className="text-[8px] font-black text-slate-800 text-center uppercase leading-tight break-words w-full">
                            {emp.shortName || emp.name}
                        </span>
                        {status?.isBrigadista && (
                            <div className="mt-0.5 bg-red-600 text-white text-[6px] font-black px-1 py-0.5 rounded w-full text-center uppercase leading-none">
                                BRIGADISTA
                            </div>
                        )}
                    </div>

                    {/* Right Side: Knowledge and Training in 2 columns */}
                    <div className="flex-1 p-1 grid grid-cols-2 gap-0.5 content-start bg-slate-50/10">
                        {knowledge.map((k, idx) => (
                            <span key={idx} className="text-[6px] font-bold bg-blue-50 text-blue-600 px-1 py-0.5 rounded border border-blue-100 truncate" title={k}>
                                {k}
                            </span>
                        ))}
                        {activeTrainings.map((t, idx) => (
                            <span key={`t-${idx}`} className="text-[6px] font-bold bg-purple-50 text-purple-600 px-1 py-0.5 rounded border border-purple-100 truncate" title={`${t.stationName} (${Math.round(t.percentageCompleted)}%)`}>
                                {t.stationName} {Math.round(t.percentageCompleted)}%
                            </span>
                        ))}
                    </div>
                </div>

                {/* Card Footer: Absence Info */}
                {absenceRecord && (
                    <div className={`px-1 py-0.5 border-t border-slate-100 flex flex-col items-center justify-center ${status?.color || 'bg-slate-50'}`}>
                        <span className="text-[6.5px] font-black uppercase text-center leading-none">
                            {status?.detail || absenceRecord?.value}
                        </span>
                        <span className="text-[5.5px] font-bold opacity-70 leading-none mt-0.5">
                            {formatDate(absenceRecord?.startDate || '')} {absenceRecord?.endDate ? `- ${formatDate(absenceRecord?.endDate)}` : ''}
                        </span>
                    </div>
                )}
                
                {/* Card Footer: Loan Info (PHTT) */}
                {!absenceRecord && status?.phtt && (
                    <div className="px-1 py-0.5 border-t border-slate-100 bg-orange-50 flex flex-col items-center justify-center">
                        <span className="text-[6.5px] text-orange-600 font-black uppercase text-center leading-none">
                            {isAdmColumn && admStationName 
                                ? admStationName 
                                : `DESLOCADO PARA ${status.phtt === admGroupName || status.phtt === 'ADM' ? 'ADMINISTRATIVO' : status.phtt}`
                            }
                        </span>
                        {status.subDetail && (
                            <span className="text-[5.5px] text-orange-400 font-bold leading-none mt-0.5">
                                {status.subDetail}
                            </span>
                        )}
                    </div>
                )}

                {/* ADM Permanent Station in footer if in ADM column and no loan/absence */}
                {isAdmColumn && !absenceRecord && !status?.phtt && admStationName && (
                    <div className="px-1 py-0.5 border-t border-slate-100 bg-blue-50 flex items-center justify-center">
                        <span className="text-[6.5px] text-blue-600 font-black uppercase truncate leading-none">
                            {admStationName}
                        </span>
                    </div>
                )}
            </div>
        );
    };

    const renderGroup = (group: string) => {
        const isAdm = group === admGroupName || group.toUpperCase().includes('ADMINISTRATIVO') || group.toUpperCase() === 'ADM';
        const admStructure = isAdm ? getAdmStructure() : null;
        const groupConfig = shiftGroups.find(sg => 
            (sg.code || sg.id || '').toUpperCase() === group.toUpperCase()
        );
        
        // Resolve color: check if it's a tailwind class or hex
        const rawColor = groupConfig?.color || (isAdm ? '#2563eb' : '#1e293b');
        const bgColor = tailwindToHex[rawColor] || (rawColor.startsWith('bg-') ? '#1e293b' : rawColor);

        return (
            <div key={group} className="flex flex-col border border-slate-400 rounded-xl overflow-hidden bg-slate-50/30">
                <div 
                    className="text-white px-2 py-1.5 flex items-center relative"
                    style={{ backgroundColor: bgColor }}
                >
                    <div className="flex-1 text-center">
                        <h2 className="text-base font-black uppercase tracking-tight">
                            {isAdm ? 'ADMINISTRATIVO' : (groupConfig?.name || group)}
                        </h2>
                    </div>
                    <span className="absolute right-2 bg-white/20 px-1.5 py-0.5 rounded text-[10px] font-bold">
                        {isAdm ? admStructure?.totalCount : (
                            (groupedEmployees[group]?.length || 0) + (group === 'Outros' ? orphanedAbsentEmps.length : 0)
                        )}
                    </span>
                </div>
                <div className="p-2 flex flex-col gap-2">
                    {isAdm ? (
                        <>
                            {admStructure?.manager && (
                                <div className="flex flex-col gap-1">
                                    <span className="text-[8px] font-black text-blue-600 uppercase tracking-widest ml-1">Gerência</span>
                                    {renderEmployeeCard(admStructure.manager, true)}
                                </div>
                            )}
                            {admStructure?.coordinator && (
                                <div className="flex flex-col gap-1">
                                    <span className="text-[8px] font-black text-blue-600 uppercase tracking-widest ml-1">Coordenação</span>
                                    {renderEmployeeCard(admStructure.coordinator, true)}
                                </div>
                            )}
                            {Object.entries(admStructure?.stationMap || {}).map(([station, emps]) => (
                                <div key={station} className="flex flex-col gap-1">
                                    <span className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">{station}</span>
                                    {sortEmployees(emps).map(emp => renderEmployeeCard(emp, true))}
                                </div>
                            ))}
                            {admStructure?.others && admStructure.others.length > 0 && (
                                <div className="flex flex-col gap-1">
                                    <span className="text-[8px] font-black text-slate-400 uppercase tracking-widest ml-1">Demais Integrantes</span>
                                    {sortEmployees(admStructure.others).map(emp => renderEmployeeCard(emp, true))}
                                </div>
                            )}
                            {admStructure?.absentEmps && admStructure.absentEmps.length > 0 && (
                                <div className="flex flex-col gap-1 mt-2 pt-2 border-t border-dashed border-slate-400">
                                    <span className="text-[8px] font-black text-red-400 uppercase tracking-widest ml-1">Ausentes</span>
                                    <div className="opacity-70 flex flex-col gap-1">
                                        {sortEmployees(admStructure.absentEmps).map(emp => renderEmployeeCard(emp, true))}
                                    </div>
                                </div>
                            )}
                        </>
                    ) : (
                        <>
                            {sortEmployees(groupedEmployees[group] || []).map(emp => renderEmployeeCard(emp, false))}
                            {group === 'Outros' && sortEmployees(orphanedAbsentEmps).map(emp => renderEmployeeCard(emp, false))}
                        </>
                    )}
                </div>
            </div>
        );
    };

    return (
        <div className="fixed inset-0 z-[100] bg-slate-900/80 backdrop-blur-sm flex flex-col items-center overflow-y-auto p-4 md:p-8 print:p-0 print:bg-white print:overflow-visible">
            {/* Toolbar - Hidden on Print */}
            <div className="w-full max-w-[1123px] flex justify-between items-center mb-6 bg-white p-4 rounded-xl shadow-lg print:hidden">
                <div className="flex items-center gap-3">
                    <div className="bg-blue-100 p-2 rounded-lg">
                        <Printer className="text-blue-600" size={24} />
                    </div>
                    <div>
                        <h3 className="text-lg font-bold text-slate-800">Visualização de Impressão</h3>
                        <p className="text-slate-500 text-xs">Ajuste para "A2" e "Paisagem" nas configurações da impressora.</p>
                    </div>
                </div>
                <div className="flex items-center gap-3">
                    <button
                        onClick={handlePrint}
                        className="flex items-center gap-2 px-6 py-2.5 bg-blue-600 text-white rounded-xl font-bold hover:bg-blue-700 transition-all shadow-lg shadow-blue-900/20"
                    >
                        <Printer size={20} />
                        Imprimir
                    </button>
                    <button
                        onClick={onClose}
                        className="p-2.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition-all"
                    >
                        <X size={24} />
                    </button>
                </div>
            </div>

            {/* A2 Page Container */}
            <div 
                className="bg-white shadow-2xl print:shadow-none w-full max-w-[2245px] min-h-[1587px] p-8 flex flex-col gap-6 print:p-8 print:w-[594mm] print:h-[420mm] print:max-w-none print:min-h-0 overflow-hidden"
                style={{ 
                    aspectRatio: '1.414 / 1', // A2 Landscape ratio
                }}
            >
                {/* Main Groups Grid (Dynamic columns based on groups) */}
                <div 
                    className="grid gap-4"
                    style={{ 
                        gridTemplateColumns: `repeat(${Math.min(mainGroups.length, 6)}, minmax(0, 1fr))` 
                    }}
                >
                    {mainGroups.map(group => renderGroup(group))}
                </div>

                {/* Bottom Groups (AUSENTES, etc) */}
                <div className="grid grid-cols-3 gap-4">
                    {bottomGroups.map(group => renderGroup(group))}
                </div>

                {/* Footer / Legend */}
                <div className="mt-auto pt-6 border-t-2 border-slate-100 flex justify-between items-center text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                    <div className="flex gap-8">
                        <div className="flex items-center gap-2">
                            <div className="w-4 h-4 rounded-full bg-blue-100 border border-blue-200"></div>
                            <span>Conhecimento</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <div className="w-4 h-4 rounded-full bg-purple-100 border border-purple-200"></div>
                            <span>Em Treinamento</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <div className="w-4 h-4 rounded-full bg-red-100 border border-red-200"></div>
                            <span>Ausente / Licença</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <div className="w-4 h-4 rounded-full bg-yellow-100 border border-yellow-200"></div>
                            <span>Férias</span>
                        </div>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                        <div className="flex items-center gap-4">
                            <span className="text-slate-800 font-black text-lg">{(sectorName || sectorId).toUpperCase()}</span>
                        </div>
                        <div>GP-REFINO • SISTEMA DE GESTÃO DE PESSOAL • GERADO EM {new Date().toLocaleString('pt-BR')}</div>
                    </div>
                </div>
            </div>

            <style>{`
                @media print {
                    @page {
                        size: A2 landscape;
                        margin: 0;
                    }
                    body {
                        margin: 0;
                        -webkit-print-color-adjust: exact;
                    }
                    .print\\:hidden {
                        display: none !important;
                    }
                }
            `}</style>
        </div>
    );
};

export default DailySituationPrintView;
