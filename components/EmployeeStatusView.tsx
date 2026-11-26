import React, { useState, useMemo, useEffect } from 'react';
import EmployeeAvatar from './EmployeeAvatar';
import { ArrowLeft, Search, Calendar, User as UserIcon, Printer, AlertTriangle, FileSpreadsheet } from 'lucide-react';
import type ExcelJS from 'exceljs';
import { Employee, DailyAllocation, AbsenceType, AssignmentType, ShiftGroupConfig, ShiftConfig, WorkStation, ShiftCycle, SectorUser, GeneralSettings, MaintenanceStop, StopAllocation, ReinforcementJustification, WorkStationConfig } from '../types';
import { formatDate, getTodayLocal, toLocalISOString, isNonWorkingDay } from '../utils/dateUtils';
import { calculateTrainingProgress, mesclarAlocacoesDeTreinamento } from '../utils/trainingUtils';
import { useTrainingAllocations, inicioDoTreinamentoMaisAntigo } from '../hooks/useTrainingAllocations';
import EmployeeHistoryModal from './EmployeeHistoryModal';
import { SYSTEM_IDS, getSectorSystemIds } from '../data';
import { useActiveEmployees } from '../hooks/useActiveEmployees';
import DailySituationPrintView from './DailySituationPrintView';
import { calculateMonthReinforcementHours, isEmployeeRetiredOnDate, getOriginalGroupOnDate, getShiftIdForGroupOnDate, getAdmStationIdOnDate, getReforcoAdmOnDate, getPhtVigente, getPhttVigente } from '../utils/scheduleUtils';
import { supabase } from '../supabase';
import { auditService } from '../services/AuditService';

interface EmployeeStatusViewProps {
    employees: Employee[];
    allocations: DailyAllocation[];
    absenceTypes: AbsenceType[];
    assignmentTypes: AssignmentType[];
    shiftGroups: ShiftGroupConfig[];
    shifts: ShiftConfig[];
    shiftCycles: ShiftCycle[];
    workStations: WorkStation[];
    adminStations: WorkStation[];
    maintenanceStops?: MaintenanceStop[];
    stopAllocations?: StopAllocation[];
    onBack: () => void;
    onUpdateEmployee?: (employee: Employee) => void;
    currentUser: SectorUser | null;
    onUpdateAllocations: (allocations: DailyAllocation[]) => void;
    onNavigateToProfile?: (employeeId: string) => void;
    sectorId: string;
    sectorName?: string;
    generalSettings: GeneralSettings;
    reinforcementJustifications: ReinforcementJustification[];
    embedded?: boolean;
    workStationConfigs?: WorkStationConfig[];
    /** Feriados do setor (sectors.extra_holidays): o posto do ADM só aparece em dia útil. */
    extraHolidays?: { day: number; month: number; name: string }[];
}

const EmployeeStatusView: React.FC<EmployeeStatusViewProps> = ({
    employees,
    allocations,
    absenceTypes,
    assignmentTypes,
    shiftGroups,
    shifts,
    shiftCycles,
    workStations,
    adminStations,
    maintenanceStops = [],
    stopAllocations = [],
    onBack,
    onUpdateEmployee,
    currentUser,
    onUpdateAllocations,
    onNavigateToProfile,
    sectorId,
    sectorName,
    generalSettings,
    reinforcementJustifications = [],
    embedded = false,
    workStationConfigs,
    extraHolidays
}) => {
    // Progresso do treinamento sobre o histórico inteiro, não só a janela de
    // ±45 dias da escala (que deixava de fora o começo de um treinamento longo).
    const inicioDosTreinamentos = useMemo(() => inicioDoTreinamentoMaisAntigo(employees), [employees]);
    const { data: historicoTreinamento } = useTrainingAllocations(sectorId, inicioDosTreinamentos);
    const alocacoesDeTreinamento = useMemo(
        () => mesclarAlocacoesDeTreinamento(historicoTreinamento, allocations),
        [historicoTreinamento, allocations],
    );
    const getLocalDateString = () => {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    };

    const [selectedDate, setSelectedDate] = useState<string>(getLocalDateString());
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
    const [isPrintViewOpen, setIsPrintViewOpen] = useState(false);
    const [isExporting, setIsExporting] = useState(false);

    const handleExportSpreadsheet = async () => {
        if (isExporting) return;
        setIsExporting(true);
        try {
            // Import dinâmico: mantém o exceljs fora do chunk desta view.
            // O nome local evita sombrear o `ExcelJS` das anotações de tipo.
            const Excel = await import('exceljs');
            const workbook = new Excel.Workbook();
            const worksheet = workbook.addWorksheet('Efetivo');

            const adminIds = new Set(adminStations.map(s => s.id));
            const allStations = workStations.filter(s => !adminIds.has(s.id));
            // Discover active assignment types from employee records
            const activeAssignmentNames = new Set<string>();
            activeEmployees.forEach(emp => {
                (emp.history?.records || []).forEach(r => {
                    if (r.type === 'ATRIBUICAO' && r.startDate <= selectedDate && (!r.endDate || r.endDate >= selectedDate)) {
                        activeAssignmentNames.add(r.value);
                    }
                });
            });
            const assignmentCols = Array.from(activeAssignmentNames).sort();

            // Columns
            const columns: Partial<ExcelJS.Column>[] = [
                { header: 'NOME_GUERRA', key: 'shortName', width: 18 },
                { header: 'MATRICULA', key: 'matricula', width: 14 },
                { header: 'CHAVE', key: 'key', width: 10 },
                { header: 'NOME_COMPLETO', key: 'name', width: 40 },
                { header: 'GRUPO', key: 'group', width: 10 },
                ...assignmentCols.map(a => ({ header: a, key: `assign_${a}`, width: 14 })),
                ...allStations.map(s => ({ header: s.name, key: `st_${s.id}`, width: 14 })),
            ];
            worksheet.columns = columns;

            // Header styling
            const headerRow = worksheet.getRow(1);
            headerRow.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
            headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
            headerRow.height = 40;
            headerRow.eachCell((cell, colNum) => {
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4472C4' } };
                cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
            });

            // Sort employees alphabetically
            const sorted = [...activeEmployees].sort((a, b) => a.shortName.localeCompare(b.shortName));

            sorted.forEach(emp => {
                const group = getOriginalGroupOnDate(emp, new Date(selectedDate + 'T00:00:00'), undefined, true) || 'ADM';
                const records = emp.history?.records || [];

                // Active knowledge records
                const knowledgeValues = new Set(
                    records
                        .filter(r => r.type === 'CONHECIMENTO' && r.startDate <= selectedDate && (!r.endDate || r.endDate >= selectedDate))
                        .map(r => r.value)
                );

                // Active assignments
                const activeAssignments = new Set(
                    records
                        .filter(r => r.type === 'ATRIBUICAO' && r.startDate <= selectedDate && (!r.endDate || r.endDate >= selectedDate))
                        .map(r => r.value)
                );

                const rowData: Record<string, any> = {
                    shortName: emp.shortName,
                    matricula: emp.matricula,
                    key: emp.key,
                    name: emp.name,
                    group,
                };

                assignmentCols.forEach(a => {
                    rowData[`assign_${a}`] = activeAssignments.has(a) ? 'SIM' : '';
                });

                allStations.forEach(s => {
                    rowData[`st_${s.id}`] = (knowledgeValues.has(s.id) || knowledgeValues.has(s.name)) ? 'X' : '';
                });

                const row = worksheet.addRow(rowData);

                // Color knowledge cells green
                const fixedCols = 5 + assignmentCols.length;
                allStations.forEach((s, idx) => {
                    const cell = row.getCell(fixedCols + idx + 1);
                    if (cell.value === 'X') {
                        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF92D050' } };
                        cell.font = { bold: true, color: { argb: 'FF375623' } };
                        cell.alignment = { horizontal: 'center' };
                    }
                });

                // Color assignment cells
                assignmentCols.forEach((_, idx) => {
                    const cell = row.getCell(6 + idx);
                    if (cell.value === 'SIM') {
                        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFC000' } };
                        cell.font = { bold: true };
                        cell.alignment = { horizontal: 'center' };
                    }
                });

                row.eachCell((cell) => {
                    cell.border = { top: { style: 'thin', color: { argb: 'FFD9D9D9' } }, left: { style: 'thin', color: { argb: 'FFD9D9D9' } }, bottom: { style: 'thin', color: { argb: 'FFD9D9D9' } }, right: { style: 'thin', color: { argb: 'FFD9D9D9' } } };
                });
            });

            // Auto-filter
            worksheet.autoFilter = { from: 'A1', to: { row: 1, column: columns.length } };

            // Freeze first row
            worksheet.views = [{ state: 'frozen', ySplit: 1 }];

            const buffer = await workbook.xlsx.writeBuffer();
            const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
            const url = window.URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = `Efetivo_${selectedDate}.xlsx`;
            anchor.click();
            window.URL.revokeObjectURL(url);

            if (currentUser) {
                auditService.logUsability('CLICK', { id: currentUser.id, name: currentUser.name, sectorId }, {
                    feature: 'export_excel',
                    screen: 'employee_status'
                });
            }
        } catch (err) {
            console.error('Erro ao exportar planilha:', err);
        } finally {
            setIsExporting(false);
        }
    };

    // Filtrar empregados ativos (hook no nível do componente)
    const activeEmployees = useActiveEmployees(employees, sectorId, selectedDate);

    /** Nome do posto ADM para exibição (admStationId é gravado com o nome, ou id em registros antigos). */
    const rotuloPostoAdm = (admStationId: string | null): string => {
        if (!admStationId) return '';
        if (admStationId === 'ADM_TRAINING') return 'Treinamento ADM';
        if (admStationId === 'EXTRA') return 'Extra';
        const station = [...workStations, ...adminStations].find(ws => ws.id === admStationId || ws.name === admStationId);
        return station?.name || admStationId;
    };

    // --- LOGIC: Determine Status for each Employee on Selected Date ---
    const employeeStatusMap = useMemo(() => {
        const statusMap = new Map<string, {
            status: 'ABSENT' | 'ALLOCATED' | 'AVAILABLE' | 'OFF' | 'LOANED';
            detail: string;
            subDetail?: string;
            group: string; // Primary group (Absence reason or PHT)
            absenceCategory?: string; // Specific absence category (e.g., Férias, Licença)
            pht: string | null; // Store PHT specifically
            phtt: string | null; // Store PHTT specifically
            comment?: string; // Comment from record
            color: string;
            isBrigadista: boolean;
            monthlyOvertimeHours: number;
            training?: {
                stationName: string;
                progress: number;
                percentageScheduled: number;
                totalHours: number;
                completedHours: number;
                initialHours: number;
                initialPercentage: number;
            };
        }>();


        const admDiaUtil = !isNonWorkingDay(new Date(selectedDate + 'T00:00:00'), extraHolidays);

        activeEmployees.forEach(emp => {
            let phtValue: string | null = null;

            // Verificar Brigadista (ATRIBUICAO)
            const isBrigadista = (emp.history?.records || []).some(r =>
                r.type === 'ATRIBUICAO' &&
                r.value === 'BRIGADISTA' &&
                r.startDate <= selectedDate &&
                (!r.endDate || r.endDate >= selectedDate)
            );

            // Calcula horas extras mensais
            const selDate = new Date(selectedDate + 'T00:00:00');
            const monthlyOvertimeHours = calculateMonthReinforcementHours(
                emp.history?.records || [],
                shifts,
                selDate.getMonth(),
                selDate.getFullYear(),
                generalSettings.admin_reinforcement_hours_default || 8,
                allocations,
                reinforcementJustifications,
                sectorId,
                emp.id,
                stopAllocations,
                shiftCycles,
                emp,
                maintenanceStops
            );

            // Verificar Treinamento (TREINAMENTO)
            let trainingInfo: {
                stationName: string;
                progress: number;
                percentageScheduled: number;
                totalHours: number;
                completedHours: number;
                initialHours: number;
                initialPercentage: number;
            } | undefined;
            const trainingRecord = (emp.history?.records || []).find(r =>
                r.type === 'TREINAMENTO' &&
                r.startDate <= selectedDate &&
                (!r.endDate || r.endDate >= selectedDate)
            );

            if (trainingRecord) {
                const progressList = calculateTrainingProgress(emp, alocacoesDeTreinamento, shifts, workStations, selectedDate, generalSettings?.admin_reinforcement_hours_default || 8);
                const progress = progressList.length > 0 ? progressList[0] : null;

                if (progress) {
                    trainingInfo = {
                        stationName: progress.stationName,
                        progress: progress.percentageCompleted,
                        percentageScheduled: progress.percentageScheduled,
                        totalHours: progress.totalHours,
                        completedHours: progress.hoursCompleted,
                        initialHours: progress.initialHours,
                        initialPercentage: progress.initialPercentage
                    };
                }
            }

            // 2. Verificar PHT (Posto Habitual de Trabalho) - Sempre necessário para "Formação"
            // Mesma precedência da escala: com mais de um PHT, o `find` pegava o
            // primeiro do array, não o que vale na data.
            const phtRecord = getPhtVigente(emp.history?.records, selectedDate);
            if (phtRecord) phtValue = phtRecord?.value || '';

            // 1. Verificar Ausências (Dinâmico baseado em absenceTypes)
            const absenceRecord = (emp.history?.records || []).find(r => {
                const type = r.type as string;
                // Verificar se o tipo é um dos padrões ou corresponde a um nome de tipo de ausência personalizado
                const isStandardAbsence = ['AUSENCIA', 'FERIAS', 'LICENCA', 'ATESTADO', 'FOLGA'].includes(type);
                const isCustomAbsence = absenceTypes.some(at => at.name.toUpperCase() === type.toUpperCase());

                return (isStandardAbsence || isCustomAbsence) &&
                    r.startDate <= selectedDate &&
                    (!r.endDate || r.endDate >= selectedDate);
            });

            if (absenceRecord) {
                let groupName = 'Outros';
                let color = 'bg-gray-100 text-gray-800';
                const recordType = absenceRecord.type as string;
                const recordValue = (absenceRecord.value || '').toUpperCase();

                // Try to find the absence type config for color/grouping
                const absenceConfig = absenceTypes.find(at =>
                    at.name.toUpperCase() === recordType.toUpperCase() ||
                    at.name.toUpperCase() === recordValue
                );

                if (recordType === 'FERIAS' || recordValue.includes('FÉRIAS') || recordValue.includes('FERIAS')) {
                    groupName = 'Férias';
                    color = 'bg-yellow-100 text-yellow-800';
                } else if (['LICENCA', 'ATESTADO'].includes(recordType) || recordValue.includes('LICENÇA') || recordValue.includes('LICENCA') || recordValue.includes('ATESTADO') || recordValue.includes('SAÚDE') || recordValue.includes('SAUDE')) {
                    groupName = 'Licença / Saúde';
                    color = 'bg-red-100 text-red-800';
                } else if (recordType === 'FOLGA' || recordValue.includes('FOLGA')) {
                    groupName = 'Folga';
                    color = 'bg-green-100 text-green-800';
                } else if (absenceConfig) {
                    groupName = absenceConfig.name;
                    color = 'bg-red-100 text-red-800'; // Default for other absences
                } else {
                    groupName = absenceRecord?.value || absenceRecord?.type || 'Ausência';
                    color = 'bg-red-100 text-red-800';
                }

                statusMap.set(emp.id, {
                    status: 'ABSENT',
                    detail: absenceRecord?.type === 'AUSENCIA' ? (absenceRecord?.value || 'Ausência') : absenceRecord?.type,
                    subDetail: absenceRecord?.startDate === absenceRecord?.endDate
                        ? formatDate(absenceRecord?.startDate || '')
                        : `${formatDate(absenceRecord?.startDate || '')} - ${absenceRecord?.endDate ? formatDate(absenceRecord?.endDate) : '...'}`,
                    group: 'AUSENTES', // Consolidated group
                    absenceCategory: groupName, // Specific category
                    pht: phtValue,
                    phtt: null,
                    comment: absenceRecord?.comment,
                    color,
                    isBrigadista,
                    monthlyOvertimeHours,
                    training: trainingInfo
                });
                return;
            }

            // 3. Verificar PHTT (Posto Habitual de Trabalho Temporário) - Determina Empréstimos
            const phttRecord = getPhttVigente(emp.history?.records, selectedDate);

            // 4. Verificar REFORÇO (Reforços/Permutas)
            const reforcoRecord = (emp.history?.records || []).find(r =>
                r.type === 'REFORCO' &&
                r.startDate <= selectedDate &&
                (!r.endDate || r.endDate >= selectedDate)
            );

            // Posto ADM do dia, na prioridade da grade: reforço no ADM > rodízio
            // (TROCA_ADM) > PHTT ADM > PHT ADM. O ADM não tem alocação, então sem
            // isto a tela só mostrava o posto de quem tinha. Só em dia útil, ou em
            // dia de reforço no ADM: fim de semana e feriado (nacional ou do setor)
            // o ADM não está no posto, a menos que tenha reforço lançado.
            const reforcoAdm = getReforcoAdmOnDate(emp.history?.records || [], selectedDate);
            const admTrabalha = admDiaUtil || !!reforcoAdm;
            const admPostoNome = rotuloPostoAdm(
                reforcoAdm?.admStationId ??
                (admTrabalha ? getAdmStationIdOnDate(emp.history?.records || [], selectedDate) : null)
            );
            const rodizioAdm = (emp.history?.records || []).find(r =>
                r.type === 'TROCA_ADM' &&
                r.startDate <= selectedDate &&
                (!r.endDate || r.endDate >= selectedDate)
            );
            const periodoRodizio = rodizioAdm && admTrabalha && !reforcoAdm?.admStationId
                ? `Rodízio: ${rodizioAdm.startDate === rodizioAdm.endDate
                    ? formatDate(rodizioAdm.startDate)
                    : `${formatDate(rodizioAdm.startDate)} - ${rodizioAdm.endDate ? formatDate(rodizioAdm.endDate) : '...'}`}`
                : '';

            if (phtRecord) {
                const groupName = phtRecord.value; // e.g., "G1", "ADM"
                let detail = 'Disponível';
                let subDetail = '';
                let color = 'bg-slate-100 text-slate-600';
                let status: 'AVAILABLE' | 'LOANED' | 'ALLOCATED' = 'AVAILABLE';

                // Check Allocation
                const allocation = allocations.find(a => a.employeeId === emp.id && a.date === selectedDate);
                let stationName = '';
                if (allocation) {
                    const s = workStations.find(ws => ws.id === allocation.stationId);
                    if (s) stationName = s.name;

                    detail = 'Escalado';
                    // No ADM, o posto do dia vem do rodízio/PHTT/PHT; senão, o da alocação
                    if (groupName === 'ADM' || groupName.includes('ADM')) {
                        detail = admPostoNome || stationName || 'Escalado (ADM)';
                    }

                    color = 'bg-blue-100 text-blue-800';
                    status = 'ALLOCATED';
                } else if (groupName === 'ADM' && admPostoNome) {
                    detail = admPostoNome;
                    subDetail = periodoRodizio;
                }

                // Verificar PHTT (Empréstimo)
                if (phttRecord) {
                    detail = `Empréstimo -> ${phttRecord.value}`;
                    color = 'bg-orange-100 text-orange-800';
                    status = 'LOANED';
                    subDetail = phttRecord.startDate === phttRecord.endDate
                        ? formatDate(phttRecord.startDate)
                        : `${formatDate(phttRecord.startDate)} - ${phttRecord.endDate ? formatDate(phttRecord.endDate) : '...'}`;

                    // Se emprestado para ADM, mostrar grupo de origem -> ADM ou -> Nome da estação
                    if (phttRecord.value === 'ADM' || phttRecord.value.includes('ADM')) {
                        const originGroup = phtValue || '?';

                        detail = `${originGroup} -> ${admPostoNome || (allocation && stationName) || 'ADM'}`;
                        if (periodoRodizio) subDetail = periodoRodizio;
                    }
                }

                // Verificar Reforço (Reforço/Permuta)
                if (reforcoRecord) {
                    let targetGroup = reforcoRecord.value || 'Outro';
                    try {
                        if (reforcoRecord.details) {
                            const details = JSON.parse(reforcoRecord.details);
                            if (details.group) {
                                targetGroup = details.group;
                                if (targetGroup === 'ADM' && admPostoNome) {
                                    targetGroup = `ADM (${admPostoNome})`;
                                }
                            }
                        }
                    } catch (e) {
                        console.error('Error parsing reforco details', e);
                    }

                    if (status === 'LOANED') {
                        subDetail = `Reforço em ${targetGroup}`;
                    } else {
                        detail = `Reforço em ${targetGroup}`;
                        color = 'bg-purple-100 text-purple-800';
                        if (allocation) {
                            detail = 'Escalado';
                            subDetail = `Reforço em ${targetGroup}`;
                        }
                    }
                }

                statusMap.set(emp.id, {
                    status,
                    detail,
                    subDetail,
                    group: groupName,
                    pht: phtValue,
                    phtt: phttRecord ? phttRecord.value : null,
                    color,
                    isBrigadista,
                    monthlyOvertimeHours,
                    training: trainingInfo
                });
                return;
            }

            // 5. No PHT -> "Sem Atribuição"
            statusMap.set(emp.id, {
                status: 'OFF',
                detail: 'Sem PHT',
                group: 'Sem Atribuição',
                pht: null,
                phtt: null,
                color: 'bg-gray-50 text-gray-400',
                isBrigadista,
                monthlyOvertimeHours,
                training: trainingInfo
            });
        });

        return statusMap;
    }, [employees, allocations, selectedDate, shifts, workStations, adminStations, extraHolidays, absenceTypes, generalSettings, reinforcementJustifications, sectorId, stopAllocations, shiftCycles, alocacoesDeTreinamento]);

    // --- GROUPING ---
    const groupedEmployees = useMemo(() => {
        const groups: Record<string, Employee[]> = {};

        employees.filter(e => e.status === 'ACTIVE').forEach(emp => {
            if (searchTerm && !emp.name.toLowerCase().includes(searchTerm.toLowerCase())) return;

            const status = employeeStatusMap.get(emp.id);
            if (!status) return;

            // 1. Adicionar ao Grupo Primário (Motivo da Ausência ou PHT)
            const primaryGroup = status.group || 'Outros';
            if (!groups[primaryGroup]) groups[primaryGroup] = [];
            groups[primaryGroup].push(emp);

            // 2. Se Ausente E tem PHT, TAMBÉM adicionar ao grupo PHT
            if (status.status === 'ABSENT' && status.pht) {
                const phtGroup = status.pht;
                if (!groups[phtGroup]) groups[phtGroup] = [];
                // Verificar se já foi adicionado (improvável a menos que PHT == Nome do Grupo de Ausência, o que é impossível)
                if (!groups[phtGroup].includes(emp)) {
                    groups[phtGroup].push(emp);
                }
            }

            // 3. Se tem PHTT (Emprestado), TAMBÉM adicionar ao grupo PHTT (Destino)
            if (status.phtt) {
                const phttGroup = status.phtt;
                if (!groups[phttGroup]) groups[phttGroup] = [];
                if (!groups[phttGroup].includes(emp)) {
                    groups[phttGroup].push(emp);
                }
            }
        });

        return groups;
    }, [employees, employeeStatusMap, searchTerm]);

    const sortedGroupKeys = useMemo(() => {
        const keys = Object.keys(groupedEmployees);
        const shiftGroupCodes = shiftGroups.map(sg => (sg.code || sg.id || '').toUpperCase());

        return keys.sort((a, b) => {
            const upperA = a.toUpperCase();
            const upperB = b.toUpperCase();

            // Priority order: Shift Groups -> ADM -> Sem Atribuição -> AUSENTES -> Others
            const getPriority = (key: string) => {
                const upperKey = key.toUpperCase();
                const shiftIdx = shiftGroupCodes.indexOf(upperKey);
                if (shiftIdx !== -1) return shiftIdx;
                if (upperKey === 'ADM' || upperKey.includes('ADMINISTRATIVO')) return 100;
                if (upperKey === 'SEM ATRIBUIÇÃO') return 200;
                if (upperKey === 'AUSENTES') return 300;
                return 400;
            };

            const prioA = getPriority(upperA);
            const prioB = getPriority(upperB);

            if (prioA !== prioB) return prioA - prioB;
            return upperA.localeCompare(upperB);
        });
    }, [groupedEmployees, shiftGroups]);

    return (
        <div className={`flex flex-col bg-slate-50 ${embedded ? '' : 'h-full'}`}>
            {/* HEADER */}
            {/* HEADER */}
            <div className="bg-white border-b border-slate-200 px-4 md:px-6 py-4 flex flex-col md:flex-row md:items-center gap-4 md:gap-8 sticky top-0 z-10 shadow-sm">

                {/* 1. ROW: Back Button + Summary Counts (Mobile Optimized) */}
                <div className="flex flex-col md:flex-row md:items-center gap-4 w-full md:w-auto">

                    {/* Back Button + Title (Hidden on Desktop inside this View usually, but good for context) */}
                    <div className="flex items-center gap-4">
                        {!embedded && (
                        <button
                            onClick={onBack}
                            className="p-2 hover:bg-slate-100 rounded-full transition-colors text-slate-600"
                            title="Voltar"
                        >
                            <ArrowLeft size={20} />
                        </button>
                        )}
                        {/* REMOVING TEXT BLOCK AS REQUESTED: "Situação do Efetivo / Visão geral por data" */}
                    </div>

                    {/* SUMMARY COUNTS - Grid on Mobile, Flex on Desktop */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:flex md:flex-row gap-2 md:gap-4 w-full md:w-auto">
                        {(() => {
                            let totalPresent = 0;
                            let totalAbsent = 0;
                            let totalLoaned = 0;
                            let totalTraining = 0;

                            employeeStatusMap.forEach(status => {
                                if (status.status === 'AVAILABLE' || status.status === 'ALLOCATED') totalPresent++;
                                else if (status.status === 'ABSENT') totalAbsent++;
                                else if (status.status === 'LOANED') totalLoaned++;

                                if (status.training) totalTraining++;
                            });

                            return (
                                <>
                                    <div className="flex flex-col items-center px-3 py-1 bg-slate-50 rounded-lg border border-slate-200">
                                        <span className="text-[10px] md:text-xs font-bold text-slate-500 uppercase">Total</span>
                                        <span className="text-base md:text-lg font-bold text-slate-800">{employees.filter(e => e.status === 'ACTIVE').length}</span>
                                    </div>
                                    <div className="flex flex-col items-center px-3 py-1 bg-blue-50 rounded-lg border border-blue-100">
                                        <span className="text-[10px] md:text-xs font-bold text-blue-400 uppercase">Disp.</span>
                                        <span className="text-base md:text-lg font-bold text-blue-700">{totalPresent}</span>
                                    </div>
                                    <div className="flex flex-col items-center px-3 py-1 bg-red-50 rounded-lg border border-red-100">
                                        <span className="text-[10px] md:text-xs font-bold text-red-400 uppercase">Ausentes</span>
                                        <span className="text-base md:text-lg font-bold text-red-700">{totalAbsent}</span>
                                    </div>
                                    <div className="flex flex-col items-center px-3 py-1 bg-orange-50 rounded-lg border border-orange-100">
                                        <span className="text-[10px] md:text-xs font-bold text-orange-400 uppercase">Emprest.</span>
                                        <span className="text-base md:text-lg font-bold text-orange-700">{totalLoaned}</span>
                                    </div>
                                    {totalTraining > 0 && (
                                        <div className="flex flex-col items-center px-3 py-1 bg-purple-50 rounded-lg border border-purple-100 col-span-2 sm:col-span-1">
                                            <span className="text-[10px] md:text-xs font-bold text-purple-400 uppercase">Treinamento</span>
                                            <span className="text-base md:text-lg font-bold text-purple-700">{totalTraining}</span>
                                        </div>
                                    )}
                                </>
                            );
                        })()}
                    </div>
                </div>

                {/* 2. ROW: Filter & Date (Full width on mobile) */}
                <div className="flex items-center gap-2 md:ml-auto w-full md:w-auto">
                    <div className="relative flex-1 md:flex-none">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                        <input
                            type="text"
                            maxLength={100}
                            placeholder="Buscar..."
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="pl-9 pr-4 py-1.5 md:py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 w-full"
                        />
                    </div>
                    <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-lg px-2 py-1.5 md:py-2 shrink-0">
                        <Calendar size={16} className="text-slate-500" />
                        <input
                            type="date"
                            value={selectedDate}
                            onChange={(e) => setSelectedDate(e.target.value)}
                            className="text-sm text-slate-700 focus:outline-none w-28 md:w-auto"
                        />
                    </div>
                    <button
                        onClick={handleExportSpreadsheet}
                        disabled={isExporting}
                        className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-3 py-1.5 md:py-2 rounded-lg text-sm font-medium transition-colors shrink-0"
                        title="Exportar Planilha"
                    >
                        <FileSpreadsheet size={18} />
                        <span className="hidden sm:inline">{isExporting ? 'Exportando...' : 'Planilha'}</span>
                    </button>
                    <button
                        onClick={() => setIsPrintViewOpen(true)}
                        className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 md:py-2 rounded-lg text-sm font-medium transition-colors shrink-0"
                        title="Imprimir Dashboard"
                    >
                        <Printer size={18} />
                        <span className="hidden sm:inline">Imprimir</span>
                    </button>
                </div>
            </div>

            {/* CONTENT */}
            <div className={`${embedded ? '' : 'flex-1 overflow-y-auto '}p-6`}>
                <div className="max-w-7xl mx-auto space-y-8">
                    {sortedGroupKeys.map(group => (
                        <div key={group} className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                            <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 flex justify-between items-center">
                                <h2 className="font-semibold text-slate-700 flex items-center gap-2">
                                    {group}
                                    <span className="bg-slate-200 text-slate-600 text-xs px-2 py-0.5 rounded-full">
                                        {groupedEmployees[group].length}
                                    </span>
                                </h2>
                            </div>
                            <div className="p-6">
                                {(() => {
                                    const groupEmps = groupedEmployees[group];

                                    const renderEmployeeCard = (emp: Employee, showOrigin = false) => {
                                        const status = employeeStatusMap.get(emp.id);
                                        return (
                                            <div
                                                key={emp.id}
                                                className="flex flex-col gap-2 p-3 rounded-lg border border-slate-100 hover:border-blue-200 hover:shadow-md transition-all bg-white relative overflow-hidden cursor-pointer"
                                                onClick={() => setSelectedEmployee(emp)}
                                            >
                                                <div className="flex items-start gap-3 relative z-10">
                                                    <div className="w-10 h-10 rounded-full bg-slate-100 overflow-hidden flex-shrink-0 border border-slate-200 relative">
                                                        <EmployeeAvatar
                                                            photoUrl={emp.photoUrl}
                                                            name={emp.shortName || emp.name}
                                                            className="w-full h-full"
                                                            grayscale={isEmployeeRetiredOnDate(emp, selectedDate)}
                                                        />
                                                    </div>
                                                    <div className="flex-1 min-w-0">
                                                        <div className="flex items-center gap-1">
                                                            <h3 className="font-medium text-slate-800 text-sm truncate" title={emp.name}>
                                                                {emp.shortName || emp.name}
                                                            </h3>
                                                            {status?.isBrigadista && (
                                                                <span title="Brigadista" className="text-lg leading-none cursor-help">👨‍🚒</span>
                                                            )}
                                                            {showOrigin && status?.pht && (
                                                                <span className="text-[9px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 font-semibold ml-1">
                                                                    {status.pht}
                                                                </span>
                                                            )}
                                                        </div>
                                                        {status && (
                                                            <div className={`inline-flex flex-col items-start mt-1`}>
                                                                <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${status.color}`}>
                                                                    {status.detail}
                                                                </span>
                                                                {status.subDetail && (
                                                                    <span className="text-[10px] text-slate-400 mt-0.5">
                                                                        {status.subDetail}
                                                                    </span>
                                                                )}
                                                                {status.comment && (
                                                                    <span className="text-[10px] text-slate-500 italic mt-0.5 max-w-full truncate" title={status.comment}>
                                                                        "{status.comment}"
                                                                    </span>
                                                                )}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Monthly Saldo Progress Bar */}
                                                {status && (
                                                    <div className="mt-1 pt-2 border-t border-slate-50">
                                                        <div className="flex justify-between items-center text-[9px] text-slate-500 mb-1">
                                                            <span className="font-medium">Saldo (Horas)</span>
                                                            <span className={`font-bold ${status.monthlyOvertimeHours < 0 ? 'text-red-600' : status.monthlyOvertimeHours >= (generalSettings.max_reinforcement_hours_per_month || 40) ? 'text-red-600' : ''}`}>
                                                                {status.monthlyOvertimeHours}h / {generalSettings.max_reinforcement_hours_per_month || 40}h
                                                            </span>
                                                        </div>
                                                        <div className="w-full h-1 bg-slate-100 rounded-full overflow-hidden border border-slate-200/50">
                                                            <div
                                                                className={`h-full transition-all duration-500 ${status.monthlyOvertimeHours < 0
                                                                    ? 'bg-red-600'
                                                                    : status.monthlyOvertimeHours >= (generalSettings.max_reinforcement_hours_per_month || 40)
                                                                        ? 'bg-red-500'
                                                                        : status.monthlyOvertimeHours >= (generalSettings.max_reinforcement_hours_per_month || 40) * 0.8
                                                                            ? 'bg-amber-500'
                                                                            : 'bg-blue-500'
                                                                    }`}
                                                                style={{ width: `${Math.max(0, Math.min(100, (status.monthlyOvertimeHours / (generalSettings.max_reinforcement_hours_per_month || 40)) * 100))}%` }}
                                                            />
                                                        </div>
                                                    </div>
                                                )}

                                                {/* Training Progress Bar */}
                                                {status?.training && (
                                                    <div className="mt-1 pt-2 border-t border-slate-100">
                                                        <div className="flex justify-between items-center text-[10px] text-slate-500 mb-1">
                                                            <span className="truncate max-w-[120px]" title={status.training.stationName}>{status.training.stationName}</span>
                                                            <span className="font-bold">{Math.round(status.training.progress)}%</span>
                                                        </div>
                                                        <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden flex relative border border-slate-200/50">
                                                            {status.training.initialHours > 0 && (
                                                                <div
                                                                    className="h-full bg-amber-500 transition-all duration-500"
                                                                    style={{ width: `${status.training.initialPercentage}%` }}
                                                                    title={`Iniciais: ${status.training.initialHours}h`}
                                                                />
                                                            )}
                                                            <div
                                                                className="h-full bg-indigo-600 transition-all duration-500"
                                                                style={{ width: `${Math.max(0, status.training.progress - status.training.initialPercentage)}%` }}
                                                                title={`Concluído: ${status.training.completedHours - status.training.initialHours}h`}
                                                            />
                                                            <div
                                                                className="h-full bg-indigo-200 transition-all duration-500"
                                                                style={{ width: `${Math.max(0, status.training.percentageScheduled - status.training.progress)}%` }}
                                                                title={`Programado: ${Math.round(status.training.percentageScheduled)}%`}
                                                            />
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    };

                                    // --- SPECIAL RENDERING FOR "AUSENTES" GROUP ---
                                    if (group === 'AUSENTES') {
                                        // Group by absenceCategory
                                        const absenceCategories: Record<string, Employee[]> = {};
                                        groupEmps.forEach(emp => {
                                            const cat = employeeStatusMap.get(emp.id)?.absenceCategory || 'Outros';
                                            if (!absenceCategories[cat]) absenceCategories[cat] = [];
                                            absenceCategories[cat].push(emp);
                                        });

                                        const sortedCategories = Object.keys(absenceCategories).sort();

                                        return (
                                            <div className="flex flex-col gap-8">
                                                {sortedCategories.map(cat => (
                                                    <div key={cat} className="flex flex-col gap-4">
                                                        <div className="relative">
                                                            <div className="absolute inset-0 flex items-center" aria-hidden="true">
                                                                <div className="w-full border-t border-slate-200"></div>
                                                            </div>
                                                            <div className="relative flex justify-center">
                                                                <span className="bg-white px-2 text-xs text-slate-400 uppercase tracking-wider font-bold">{cat} ({absenceCategories[cat].length})</span>
                                                            </div>
                                                        </div>
                                                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                                                            {absenceCategories[cat].map(emp => renderEmployeeCard(emp))}
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        );
                                    }

                                    // --- STANDARD RENDERING FOR PHT GROUPS ---
                                    const present = groupEmps.filter(e => {
                                        const s = employeeStatusMap.get(e.id)?.status;
                                        const status = employeeStatusMap.get(e.id);
                                        // Presente se disponível/alocado E não emprestado
                                        return (s === 'AVAILABLE' || s === 'ALLOCATED') && status?.pht === group;
                                    });

                                    const absent = groupEmps.filter(e => {
                                        const status = employeeStatusMap.get(e.id);
                                        // Ausente por motivo que não seja empréstimo
                                        return status?.status === 'ABSENT';
                                    });

                                    // Cedidos: empregados DO grupo (PHT = group) emprestados PARA outro grupo
                                    const loanedOut = groupEmps.filter(e => {
                                        const status = employeeStatusMap.get(e.id);
                                        return status?.status === 'LOANED' && status?.pht === group;
                                    });

                                    // Recebidos: empregados de OUTRO grupo (PHT != group) emprestados PARA este grupo
                                    const loanedIn = groupEmps.filter(e => {
                                        const status = employeeStatusMap.get(e.id);
                                        return status?.phtt === group && status?.pht !== group;
                                    });

                                    // Sort absent by detail (reason)
                                    absent.sort((a, b) => {
                                        const sa = employeeStatusMap.get(a.id);
                                        const sb = employeeStatusMap.get(b.id);
                                        return (sa?.detail || '').localeCompare(sb?.detail || '');
                                    });

                                    return (
                                        <div className="flex flex-col gap-6">
                                            {/* --- 1. DISPONÍVEIS --- */}
                                            {present.length > 0 && (
                                                <>
                                                    <div className="relative">
                                                        <div className="absolute inset-0 flex items-center" aria-hidden="true">
                                                            <div className="w-full border-t border-blue-100"></div>
                                                        </div>
                                                        <div className="relative flex justify-center">
                                                            <span className="bg-white px-3 py-1 text-sm text-blue-600 uppercase tracking-wider font-bold border border-blue-200 rounded">
                                                                Disponíveis ({present.length})
                                                            </span>
                                                        </div>
                                                    </div>
                                                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                                                        {present.map(emp => renderEmployeeCard(emp))}
                                                    </div>
                                                </>
                                            )}

                                            {/* --- 2. AUSENTES --- */}
                                            {absent.length > 0 && (
                                                <>
                                                    <div className="relative">
                                                        <div className="absolute inset-0 flex items-center" aria-hidden="true">
                                                            <div className="w-full border-t border-slate-200"></div>
                                                        </div>
                                                        <div className="relative flex justify-center">
                                                            <span className="bg-white px-3 py-1 text-sm text-slate-500 uppercase tracking-wider font-bold border border-slate-200 rounded">
                                                                Ausentes ({absent.length})
                                                            </span>
                                                        </div>
                                                    </div>
                                                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 opacity-75">
                                                        {absent.map(emp => renderEmployeeCard(emp))}
                                                    </div>
                                                </>
                                            )}

                                            {/* --- 3. MOVIMENTAÇÕES --- */}
                                            {(loanedOut.length > 0 || loanedIn.length > 0) && (
                                                <>
                                                    <div className="relative">
                                                        <div className="absolute inset-0 flex items-center" aria-hidden="true">
                                                            <div className="w-full border-t border-orange-200"></div>
                                                        </div>
                                                        <div className="relative flex justify-center">
                                                            <span className="bg-white px-3 py-1 text-sm text-orange-600 uppercase tracking-wider font-bold border border-orange-200 rounded">
                                                                Movimentações ({loanedOut.length + loanedIn.length})
                                                            </span>
                                                        </div>
                                                    </div>

                                                    {/* Cedidos Sub-Section */}
                                                    {loanedOut.length > 0 && (
                                                        <div className="flex flex-col gap-3 ml-4">
                                                            <div className="relative">
                                                                <div className="absolute inset-0 flex items-center" aria-hidden="true">
                                                                    <div className="w-full border-t border-orange-100"></div>
                                                                </div>
                                                                <div className="relative flex justify-start">
                                                                    <span className="bg-white pr-2 text-xs text-orange-500 uppercase tracking-wider font-semibold">
                                                                        → Cedidos ({loanedOut.length})
                                                                    </span>
                                                                </div>
                                                            </div>
                                                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 opacity-90">
                                                                {loanedOut.map(emp => renderEmployeeCard(emp))}
                                                            </div>
                                                        </div>
                                                    )}

                                                    {/* Recebidos Sub-Section */}
                                                    {loanedIn.length > 0 && (
                                                        <div className="flex flex-col gap-3 ml-4">
                                                            <div className="relative">
                                                                <div className="absolute inset-0 flex items-center" aria-hidden="true">
                                                                    <div className="w-full border-t border-orange-100"></div>
                                                                </div>
                                                                <div className="relative flex justify-start">
                                                                    <span className="bg-white pr-2 text-xs text-orange-500 uppercase tracking-wider font-semibold">
                                                                        ← Recebidos ({loanedIn.length})
                                                                    </span>
                                                                </div>
                                                            </div>
                                                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 opacity-90">
                                                                {loanedIn.map(emp => renderEmployeeCard(emp, true))}
                                                            </div>
                                                        </div>
                                                    )}
                                                </>
                                            )}
                                        </div>
                                    );
                                })()}
                            </div>
                        </div>
                    ))}

                    {sortedGroupKeys.length === 0 && (
                        <div className="text-center py-12 text-slate-400">
                            <UserIcon size={48} className="mx-auto mb-4 opacity-20" />
                            <p>Nenhum empregado encontrado para esta data.</p>
                        </div>
                    )}
                </div>
            </div>

            {/* Employee History Modal */}
            {selectedEmployee && onUpdateEmployee && (
                <EmployeeHistoryModal
                    isOpen={true}
                    employee={selectedEmployee}
                    onClose={() => setSelectedEmployee(null)}
                    onSave={onUpdateEmployee}
                    absenceTypes={absenceTypes}
                    assignmentTypes={assignmentTypes}
                    workStations={workStations}
                    adminStations={adminStations}
                    shiftGroups={shiftGroups}
                    shifts={shifts}
                    shiftCycles={shiftCycles}
                    currentUser={currentUser}
                    allocations={allocations}
                    onUpdateAllocations={onUpdateAllocations}
                    onNavigateToProfile={onNavigateToProfile}
                    sectorId={sectorId}
                    generalSettings={generalSettings}
                    workStationConfigs={workStationConfigs}
                />
            )}

            {/* Print View Modal */}
            {isPrintViewOpen && (
                <DailySituationPrintView
                    isOpen={isPrintViewOpen}
                    onClose={() => setIsPrintViewOpen(false)}
                    selectedDate={selectedDate}
                    groupedEmployees={groupedEmployees}
                    employeeStatusMap={employeeStatusMap}
                    sectorId={sectorId}
                    sectorName={sectorName}
                    workStations={workStations}
                    adminStations={adminStations}
                    allocations={allocations}
                    shifts={shifts}
                    shiftGroups={shiftGroups}
                    absenceTypes={absenceTypes}
                    generalSettings={generalSettings}
                    extraHolidays={extraHolidays}
                />
            )}
        </div>
    );
};

export default EmployeeStatusView;
