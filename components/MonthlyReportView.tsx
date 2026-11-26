import React, { useState, useMemo } from 'react';
import { Employee, DailyAllocation, ShiftConfig, ShiftCycle, ShiftGroupConfig, AbsenceType, WorkStation, MaintenanceStop, StopAllocation, GeneralSettings } from '../types';
import { ChevronLeft, ChevronRight, Calendar, User, Briefcase, Clock, AlertCircle, CheckCircle2, Info, BookOpen, HardHat, ArrowLeft, Download, Printer, PlusCircle, MinusCircle } from 'lucide-react';
import { getTodayLocal, toLocalISOString, isNonWorkingDay, formatTime } from '../utils/dateUtils';
import { getShiftIdForGroupOnDate, getOriginalGroupOnDate, calculateStopWorkImpact, getPhttVigente, getAdmStationRecordOnDate } from '../utils/scheduleUtils';
import { getSectorSystemIds, MONTHS, ADM_EXTRA_STATION_ID, ADM_EXTRA_STATION_LABEL } from '../data';
import { parseRecordDetails } from '../utils/jsonUtils';

interface MonthlyReportViewProps {
    employee: Employee;
    allocations: DailyAllocation[];
    shifts: ShiftConfig[];
    shiftCycles: ShiftCycle[];
    shiftGroups: ShiftGroupConfig[];
    absenceTypes: AbsenceType[];
    workStations: WorkStation[];
    adminStations: WorkStation[];
    maintenanceStops?: MaintenanceStop[];
    stopAllocations?: StopAllocation[];
    /** Origem do horário do ADM — ver o bloco `originalGroup === 'ADM'` abaixo. */
    generalSettings?: GeneralSettings;
    onBack: () => void;
    onPrint?: () => void;
}



/** Almoço do ADM: não conta como trabalhada, mas conta na permanência. */
const ADM_ALMOCO_HORAS = 1;

const getEndTime = (startTime: string, duration: number) => {
    if (!startTime || duration === undefined) return '-';
    const [h, m] = startTime.split(':').map(Number);
    const endH = (h + duration) % 24;
    return `${String(endH).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

const MonthlyReportView: React.FC<MonthlyReportViewProps> = ({
    employee,
    allocations,
    shifts,
    shiftCycles,
    shiftGroups,
    absenceTypes,
    workStations,
    adminStations,
    maintenanceStops = [],
    stopAllocations = [],
    generalSettings,
    onBack,
    onPrint
}) => {
    const [selectedDate, setSelectedDate] = useState(new Date());

    const daysInMonth = useMemo(() => {
        const year = selectedDate.getFullYear();
        const month = selectedDate.getMonth();
        const date = new Date(year, month, 1);
        const days = [];
        while (date.getMonth() === month) {
            days.push(new Date(date));
            date.setDate(date.getDate() + 1);
        }
        return days;
    }, [selectedDate]);

    const reportData = useMemo(() => {
        const sectorSystemIds = getSectorSystemIds(employee.sectorId);

        return daysInMonth.map(date => {
            const dateStr = toLocalISOString(date);
            const dateObj = new Date(dateStr + 'T00:00:00');

            // 1. Encontrar Alocação
            const allocation = allocations.find(a => a.employeeId === employee.id && a.date === dateStr);

            // 2. Encontrar Grupo Original (PHT)
            const originalGroup = getOriginalGroupOnDate(employee, dateObj);

            // 3. Encontrar Registros (Ausência, Reforço, Permuta, Emprestado/PHTT)
            const records = (employee.history?.records || []).filter(r =>
                r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr)
            ).sort((a, b) => b.startDate.localeCompare(a.startDate)); // Mais recente primeiro

            const absence = records.find(r => r.type === 'AUSENCIA');
            const reinforcement = records.find(r => r.type === 'REFORCO' && (r.value === 'REFORCO' || r.value === 'EXTRA'));
            // PHT/PHTT que valem na data, pela precedência da escala (getPhttVigente):
            // `records.find` pegava o de início mais recente e, empatado, o primeiro do
            // array — e contava PHTT de banco de horas como empréstimo.
            const phtt = getPhttVigente(employee.history?.records, dateStr);

            // 4. Treinamento (Só mostra se estiver alocado no posto de treinamento)
            const isAllocatedToTraining = allocation?.stationId === sectorSystemIds.STATION_TRAINING || allocation?.stationId === sectorSystemIds.STATION_ADM_TRAINING;

            // Prioriza registros de TREINAMENTO (ativo), depois CONHECIMENTO
            const trainingRecord = records.find(r => r.type === 'TREINAMENTO') || records.find(r => r.type === 'CONHECIMENTO');

            // 5. Posto/Localização
            let location = '-';
            let currentShiftId = allocation?.shiftId;

            if (allocation) {
                if (isAllocatedToTraining) {
                    if (trainingRecord) {
                        const details = parseRecordDetails(trainingRecord.details) || {};
                        const sId = details.station_id || details.stationId || trainingRecord.value;

                        if (sId) {
                            const station = [...workStations, ...adminStations].find(s => s.id === sId || s.name === sId);
                            location = station ? station.name : (trainingRecord.value || 'Treinamento');
                        } else {
                            location = 'Treinamento';
                        }
                    } else {
                        location = 'Treinamento';
                    }
                } else {
                    const station = [...workStations, ...adminStations].find(s => s.id === allocation.stationId);
                    location = station?.name || 'Posto Desconhecido';
                }
            } else if (originalGroup === 'ADM') {
                // Tenta encontrar o posto ADM específico nos registros
                // Prioridade: TROCA_ADM > PHTT > PHT (getAdmStationRecordOnDate, a mesma da
                // grade e do calendário) > Reforço ADM
                const admSource = getAdmStationRecordOnDate(employee.history?.records || [], dateStr) ||
                    (reinforcement?.details && JSON.parse(reinforcement.details)?.group === 'ADM' ? reinforcement : null);
                const details = parseRecordDetails(admSource?.details);
                const stationId = details?.admStationId || details?.stationId ||
                    (admSource && !['ADM', 'G1', 'G2', 'G3', 'G4', 'G5'].includes(admSource.value) ? admSource.value : null);

                const station = [...workStations, ...adminStations].find(s => s.id === stationId || s.name === stationId);
                if (station) {
                    location = station.name;
                } else if (stationId) {
                    const admStationLabels: Record<string, string> = {
                        'ADM_TRAINING': 'TREINAMENTO ADM',
                        [ADM_EXTRA_STATION_ID]: ADM_EXTRA_STATION_LABEL
                    };
                    location = admStationLabels[stationId] || stationId;
                } else {
                    // Fallback: Procura se o empregado tem conhecimento de algum posto ADMIN
                    const adminKnowledge = (employee.history?.records || [])
                        .filter(r => r.type === 'CONHECIMENTO' || r.type === 'TREINAMENTO')
                        .map(r => [...workStations, ...adminStations].find(s => (s.id === r.value || s.name === r.value) && s.type === 'ADMIN'))
                        .find(s => !!s);

                    location = adminKnowledge?.name || 'ADM / Escritório';
                }
            }

            // 6. Turno e Horários
            let shiftName = '-';
            let startTime = '-';
            let endTime = '-';

            let shiftObj: ShiftConfig | undefined = undefined;

            if (currentShiftId) {
                shiftObj = shifts.find(s => s.id === currentShiftId);
                shiftName = shiftObj?.name || currentShiftId;
            } else if (originalGroup) {
                const derivedShiftId = getShiftIdForGroupOnDate(dateObj, originalGroup, shiftCycles);
                if (derivedShiftId) {
                    shiftObj = shifts.find(s => s.id === derivedShiftId);
                    shiftName = shiftObj?.name || derivedShiftId;
                } else if (originalGroup === 'ADM') {
                    const isWeekend = dateObj.getDay() === 0 || dateObj.getDay() === 6;
                    const hasWorkRecord = reinforcement || records.some(r => r.type === 'REFORCO' && r.value === 'PERMUTA');

                    if (!isWeekend || hasWorkRecord) {
                        shiftName = 'ADM';
                        // Vinha fixo em 07:30–16:30 e estava errado: o horário real é
                        // 07:45–16:45. Agora sai da configuração do setor, a mesma que
                        // o lembrete de turno usa — dois lugares lendo a mesma fonte.
                        //
                        // A saída soma 1h de almoço às horas trabalhadas: são 8h de
                        // trabalho em 9h de permanência, e é por isso que
                        // admin_reinforcement_hours_default não bate com a diferença
                        // entre entrada e saída.
                        startTime = (generalSettings?.admin_shift_start_time || '07:45').slice(0, 5);
                        endTime = getEndTime(startTime, (generalSettings?.admin_reinforcement_hours_default || 8) + ADM_ALMOCO_HORAS);
                    } else {
                        shiftName = 'FOLGA';
                    }
                } else {
                    shiftName = 'FOLGA';
                }
            }

            if (shiftObj) {
                startTime = shiftObj.startTime;
                endTime = getEndTime(startTime, shiftObj.duration);
            }

            // Sobrescrever se estiver ausente conforme pedido do usuário (Exceto PARADA)
            const isAbsentDay = !!absence && absence.value !== 'PARADA';
            if (isAbsentDay) {
                shiftName = 'AUSENTE';
                startTime = '';
                endTime = '';
                location = '-';
            }

            // 6.1 Treinamento do dia — duas origens, mesma regra de calculateTrainingProgress:
            //   a) alocação manual no posto de treinamento (turno ou ADM);
            //   b) dia útil de PHTT direcionado ao ADM de treinamento, dentro de um registro
            //      TREINAMENTO vigente (esse caso não gera alocação).
            // Horas: ajuste pontual da alocação > padrão ADM das configurações > duração do turno.
            // Dia de ausência não conta treinamento; feriado e fim de semana também não (caso b).
            const admTrainingHoursDefault = generalSettings?.admin_reinforcement_hours_default || 8;
            const isPhttAdmTrainingDay = !allocation &&
                !isNonWorkingDay(dateObj) &&
                records.some(r => r.type === 'TREINAMENTO') &&
                parseRecordDetails(phtt?.details)?.admStationId === 'ADM_TRAINING';

            const isTrainingDay = !isAbsentDay && (isAllocatedToTraining || isPhttAdmTrainingDay);
            let trainingDuration = 0;
            if (isTrainingDay) {
                if (isAllocatedToTraining) {
                    const override = Number(allocation?.details?.trainingHours);
                    trainingDuration = !isNaN(override) && allocation?.details?.trainingHours !== undefined
                        ? override
                        : (allocation?.stationId === sectorSystemIds.STATION_ADM_TRAINING
                            ? admTrainingHoursDefault
                            : (shiftObj?.duration || 0));
                } else {
                    trainingDuration = admTrainingHoursDefault;
                }
            }

            // 7. Grupo (Prioriza reforço/permuta se houver)
            let displayGroup = originalGroup || '-';
            const workRecord = reinforcement || records.find(r => r.type === 'REFORCO' && r.value === 'PERMUTA');
            if (workRecord?.details) {
                try {
                    const details = JSON.parse(workRecord.details);
                    if (details.group) {
                        displayGroup = details.group;
                    }
                } catch (e) { }
            }

            // 8. Stop Allocation (Parada de Manutenção)
            const stopAllocation = (stopAllocations || []).find(a => a.employeeId === employee.id && a.date === dateStr);
            let stopInfo = null;

            if (stopAllocation) {
                // Soma TODAS as alocações do dia para calcular o impacto total
                const dayStopAllocs = (stopAllocations || []).filter(a => a.employeeId === employee.id && a.date === dateStr);
                const dayStopHours = dayStopAllocs.reduce((sum, a) => {
                    const stop = (maintenanceStops || []).find(s => s.id === a.stopId);
                    const stage = stop?.stages?.find(st => st.id === a.stageId);
                    const stopShift = stage?.shifts?.find(ss => ss.id === a.shiftId);
                    const sShift = shifts.find(s => s.id === a.shiftId) || (stopShift ? {
                        duration: stopShift.durationHours
                    } : undefined);
                    return sum + (sShift?.duration || 0);
                }, 0);

                const stop = (maintenanceStops || []).find(s => s.id === stopAllocation.stopId);
                const stage = stop?.stages?.find(st => st.id === stopAllocation.stageId);
                const stopShift = stage?.shifts?.find(ss => ss.id === stopAllocation.shiftId);

                const sShift = shifts.find(s => s.id === stopAllocation.shiftId) || (stopShift ? {
                    id: stopShift.id,
                    name: stopShift.name,
                    startTime: stopShift.startTime,
                    duration: stopShift.durationHours
                } : undefined);

                const impact = calculateStopWorkImpact(employee, dateObj, dayStopHours, shiftCycles);

                stopInfo = {
                    stopName: stop?.name || 'Parada',
                    shiftName: sShift?.name || '-',
                    balance: impact.balance,
                    allocatedHours: dayStopHours,
                    capacityHours: impact.expectedHours
                };

                // Sobrescrever informações se estiver em parada (mesmo que haja registro de ausência tipo PARADA)
                if (!absence || absence.value === 'PARADA') {
                    shiftName = sShift?.name || 'PARADA';

                    // Busca o posto da parada (globais ou específicos da etapa)
                    const sStation = stage?.stations?.find(st => st.id === stopAllocation.stationId);
                    const stopStation = [...workStations, ...adminStations].find(s => s.id === stopAllocation.stationId);

                    location = stopStation?.name || sStation?.name || (stop?.name || 'PARADA');

                    if (sShift) {
                        startTime = sShift.startTime;
                        endTime = getEndTime(startTime, sShift.duration);
                    }
                }
            }

            // 9. Horas Extras/Débitos Manuais no Diário
            const diaryAllocation = (allocations || []).find(a => a.employeeId === employee.id && a.date === dateStr);
            let diaryOvertime = 0;
            let diaryDebt = 0;
            if (diaryAllocation?.details) {
                const details = parseRecordDetails(diaryAllocation.details);
                if (details) {
                    diaryOvertime = Number(details.overtimeHours) || 0;
                    diaryDebt = Number(details.debtHours) || 0;
                }
            }

            // Final adjustment for non-working days
            const isWorking = shiftName !== 'FOLGA' && shiftName !== 'AUSENTE' && shiftName !== '-';
            const finalLocation = isWorking ? location : '-';
            const finalStartTime = isWorking ? formatTime(startTime) : '-';
            const finalEndTime = isWorking ? endTime : '-';

            return {
                date: dateStr,
                dayName: date.toLocaleDateString('pt-BR', { weekday: 'short' }),
                shift: shiftName,
                startTime: finalStartTime,
                endTime: finalEndTime,
                group: displayGroup,
                absence: absence?.value || null,
                reinforcement: reinforcement ? 'SIM' : null,
                reinforcementDuration: (() => {
                    if (stopInfo) return 0; // Se for parada, o saldo é tratado separadamente ou a duração é a alocada
                    if (!reinforcement) return 0;
                    try {
                        const details = JSON.parse(reinforcement.details || '{}');
                        return details.duration || (shiftObj?.duration || 0);
                    } catch {
                        return shiftObj?.duration || 0;
                    }
                })(),
                duration: stopInfo ? stopInfo.allocatedHours : (shiftObj ? shiftObj.duration : (shiftName === 'ADM' ? 9 : 0)),
                stopInfo,
                diaryOvertime,
                diaryDebt,
                isBorrowed: !!phtt,
                isExchange: records.some(r => r.type === 'REFORCO' && r.value === 'PERMUTA'),
                training: isTrainingDay ? 'TREINAMENTO' : null,
                trainingDuration,
                location: finalLocation,
                isWeekend: date.getDay() === 0 || date.getDay() === 6
            };
        });
    }, [daysInMonth, employee, allocations, shifts, shiftCycles, workStations, adminStations, maintenanceStops, stopAllocations, generalSettings]);

    const summary = useMemo(() => {
        const workDays = reportData.filter(d => (d.shift !== 'FOLGA' && d.shift !== '-' && !d.absence) || d.absence === 'PARADA').length;
        const absences = reportData.filter(d => d.absence && d.absence !== 'PARADA').length;
        const reinforcements = reportData.filter(d => d.reinforcement === 'SIM').length;

        // Reforços = Horas de registros de Reforço + Horas extras manuais do diário
        const refHours = reportData.reduce((acc, d) => acc + (Number((d as any).reinforcementDuration) || 0), 0);
        const manualOvertime = reportData.reduce((acc, d) => acc + (Number((d as any).diaryOvertime) || 0), 0);
        const reinforcementHours = refHours + manualOvertime;

        const manualDebtHours = reportData.reduce((acc, d) => acc + (Number((d as any).diaryDebt) || 0), 0);

        const stopNetBalance = reportData.reduce((acc, d) => {
            const balance = (d as any).stopInfo?.balance || 0;
            return acc + balance;
        }, 0);

        const stopExtraHours = stopNetBalance > 0 ? stopNetBalance : 0;
        const stopDebtHours = stopNetBalance < 0 ? Math.abs(stopNetBalance) : 0;

        const exchanges = reportData.filter(d => d.isExchange).length;
        const trainingCount = reportData.filter(d => d.training).length;
        const trainingHours = reportData.reduce((acc, d) => acc + (d.training ? (Number((d as any).trainingDuration) || 0) : 0), 0);

        const totalWorkedHours = reportData.reduce((acc, d) => {
            if (d.absence && d.absence !== 'PARADA') return acc;
            // Se for parada, usamos allocatedHours.
            const stopInfo = (d as any).stopInfo;
            if (stopInfo) return acc + (stopInfo.allocatedHours || 0);

            // Se for reforço, usamos reinforcementDuration. Se for dia normal trabalhado, usamos duration.
            const h = (Number((d as any).reinforcementDuration) || 0) || (d.shift !== 'FOLGA' && d.shift !== '-' ? (Number((d as any).duration) || 0) : 0);
            return acc + h + (Number((d as any).diaryOvertime) || 0) - (Number((d as any).diaryDebt) || 0);
        }, 0);

        return {
            totalDays: reportData.length,
            workDays,
            totalWorkedHours,
            absences,
            reinforcements,
            reinforcementHours,
            manualDebtHours,
            stopExtraHours,
            stopDebtHours,
            exchanges,
            trainingCount,
            trainingHours
        };
    }, [reportData]);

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

    const handlePrint = () => {
        const originalTitle = document.title;
        const month = MONTHS[selectedDate.getMonth()];
        const year = selectedDate.getFullYear();
        // Sugestão de nome para o PDF: Nome_Colaborador_Mes_Ano
        document.title = `Relatorio_${employee.name.replace(/\s+/g, '_')}_${month}_${year}`;
        window.print();
        document.title = originalTitle;
        onPrint?.();
    };

    return (
        <div className="flex flex-col h-full bg-slate-50 overflow-hidden animate-in fade-in duration-500">
            <style>
                {`
                    @media print {
                        @page { size: portrait; margin: 1mm 10mm; }
                        body * { visibility: hidden; }
                        .print-container, .print-container * { visibility: visible; }
                        .print-container { 
                            position: absolute; 
                            left: 0; 
                            top: 0; 
                            width: 100%; 
                            font-size: 10px; 
                            zoom: 1.18;
                        }
                        header, .no-print { display: none !important; }
                        .flex-1 { overflow: visible !important; display: block !important; padding: 0 !important; }
                        .max-w-6xl { max-width: 100% !important; margin: 0 !important; }
                        .rounded-2xl { border-radius: 4px !important; border: 1px solid #e2e8f0 !important; }
                        .shadow-sm { box-shadow: none !important; }
                        .bg-slate-50 { background-color: white !important; }
                        .p-6 { padding: 0 !important; }
                        .space-y-6 > * + * { margin-top: 6px !important; }
                        
                        /* Print Header */
                        .print-header { display: block !important; margin-bottom: 6px; border-bottom: 2px solid #334155; padding-bottom: 2px; }
                        .print-header h1 { display: none !important; }
                        .print-header p { font-size: 12px; font-weight: 800; color: #1e293b; margin: 0; text-transform: uppercase; }

                        /* Compact Summary Grid */
                        .summary-print-container { 
                            display: flex !important;
                            flex-direction: row !important;
                            flex-wrap: nowrap !important;
                            gap: 3px !important;
                            margin-bottom: 2px !important;
                            width: 100% !important;
                        }
                        .summary-print-container > div { 
                            flex: 1 !important; 
                            min-width: 0 !important;
                            padding: 2px 5px !important; 
                            border: 1px solid #cbd5e1 !important;
                            border-radius: 4px !important;
                            background-color: white !important;
                            display: flex !important;
                            flex-direction: row !important;
                            align-items: center !important;
                            justify-content: space-between !important;
                            gap: 4px !important;
                        }
                        /* Hide icons in print */
                        .summary-print-container > div > div:first-child { display: none !important; }
                        
                        .summary-print-container p.text-xs { 
                            font-size: 8px !important; 
                            color: #475569 !important; 
                            text-transform: uppercase !important; 
                            font-weight: 800 !important; 
                            margin: 0 !important;
                            flex-shrink: 0 !important;
                        }
                        .summary-print-container p.text-2xl { 
                            font-size: 11px !important; 
                            font-weight: 900 !important; 
                            margin: 0 !important; 
                            line-height: 1 !important;
                            color: #1e293b !important;
                        }
                        
                        /* Table Optimization */
                        table { width: 100% !important; border-spacing: 0 !important; }
                        th { padding: 3px 3px !important; font-size: 9px !important; background-color: #f1f5f9 !important; -webkit-print-color-adjust: exact; border-bottom: 2px solid #e2e8f0 !important; }
                        td { padding: 2px 3px !important; font-size: 10px !important; vertical-align: middle !important; border-bottom: 1px solid #f1f5f9 !important; }
                        
                        /* Date Cell */
                        td:first-child > div:first-child { display: inline-block !important; margin-right: 4px !important; font-size: 10px !important; }
                        td:first-child > div:last-child { display: inline-block !important; font-size: 8px !important; }

                        /* Badge adjustments */
                        span[style], .rounded-full { -webkit-print-color-adjust: exact; padding: 2px 6px !important; font-size: 8px !important; border-radius: 4px !important; }
                        /* Print Footer */
                        .print-footer { display: block !important; text-align: right; margin-top: 8px; color: #94a3b8; font-size: 7px; font-style: italic; }
                    }
                    .print-header, .print-footer { display: none; }
                `}
            </style>

            {/* Header */}
            <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between shadow-sm shrink-0 no-print">
                <div className="flex items-center gap-4">
                    <button onClick={onBack} className="p-2 hover:bg-slate-100 rounded-full transition-colors">
                        <ChevronLeft size={20} className="text-slate-600" />
                    </button>
                    <div>
                        <h1 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                            <Calendar size={22} className="text-blue-600" />
                            Relatório Mensal
                        </h1>
                        <p className="text-sm text-slate-500 font-medium">Visualizando a atuação de <span className="text-blue-600">{employee.name}</span></p>
                    </div>
                </div>

                <div className="flex items-center gap-3">
                    <div className="flex items-center gap-3 bg-slate-100 p-1 rounded-xl border border-slate-200">
                        <button onClick={handlePrevMonth} className="p-2 hover:bg-white hover:shadow-sm rounded-lg transition-all text-slate-600"><ChevronLeft size={18} /></button>
                        <div className="px-4 py-1 text-center min-w-[140px]">
                            <span className="text-sm font-bold text-slate-700 block leading-tight">{MONTHS[selectedDate.getMonth()]}</span>
                            <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">{selectedDate.getFullYear()}</span>
                        </div>
                        <button onClick={handleNextMonth} className="p-2 hover:bg-white hover:shadow-sm rounded-lg transition-all text-slate-600"><ChevronRight size={18} /></button>
                    </div>

                    <button
                        onClick={handlePrint}
                        className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-xl text-sm font-bold transition-all shadow-md shadow-blue-200"
                    >
                        <Printer size={18} />
                        Imprimir
                    </button>
                </div>
            </header>

            {/* Content */}
            <div className="flex-1 overflow-auto p-6 print-container">
                <div className="max-w-6xl mx-auto space-y-6">

                    {/* Print-only Header */}
                    <div className="print-header">
                        <p>Colaborador: <strong>{employee.name}</strong> | Período: <strong>{MONTHS[selectedDate.getMonth()]} / {selectedDate.getFullYear()}</strong></p>
                    </div>

                    {/* Summary Cards */}
                    <div className="summary-print-container grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
                        <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 flex items-center gap-4">
                            <div className="bg-blue-50 p-3 rounded-xl text-blue-600"><Briefcase size={24} /></div>
                            <div>
                                <p className="text-xs font-bold text-slate-500 uppercase text-[9px] sm:text-xs">Dias Trab.</p>
                                <p className="text-xl sm:text-2xl font-black text-slate-800">
                                    {summary.workDays} <span className="text-xs text-slate-400 font-bold">({summary.totalWorkedHours}h)</span>
                                </p>
                            </div>
                        </div>
                        <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 flex items-center gap-4">
                            <div className="bg-rose-50 p-3 rounded-xl text-rose-600"><AlertCircle size={24} /></div>
                            <div>
                                <p className="text-xs font-bold text-slate-500 uppercase text-[9px] sm:text-xs">Ausências</p>
                                <p className="text-xl sm:text-2xl font-black text-slate-800">{summary.absences}</p>
                            </div>
                        </div>
                        <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 flex items-center gap-4">
                            <div className="bg-emerald-50 p-3 rounded-xl text-emerald-600"><CheckCircle2 size={24} /></div>
                            <div>
                                <p className="text-xs font-bold text-slate-500 uppercase text-[9px] sm:text-xs">Reforços</p>
                                <div className="flex items-center gap-1">
                                    <span className="text-xl sm:text-2xl font-black text-emerald-600">+{summary.reinforcementHours}h</span>
                                    {summary.manualDebtHours > 0 && <span className="text-xs font-bold text-slate-400">-{summary.manualDebtHours}h</span>}
                                </div>
                            </div>
                        </div>
                        <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 flex items-center gap-4">
                            <div className="bg-orange-50 p-3 rounded-xl text-orange-600"><HardHat size={24} /></div>
                            <div>
                                <p className="text-xs font-bold text-slate-500 uppercase text-[9px] sm:text-xs">Parada</p>
                                <div className="flex items-center gap-2">
                                    <span className="text-md sm:text-lg font-black text-orange-600">+{summary.stopExtraHours}h</span>
                                    {summary.stopDebtHours > 0 && <span className="text-xs font-bold text-slate-400">-{summary.stopDebtHours}h</span>}
                                </div>
                            </div>
                        </div>
                        <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 flex items-center gap-4">
                            <div className="bg-amber-50 p-3 rounded-xl text-amber-600"><Clock size={24} /></div>
                            <div>
                                <p className="text-xs font-bold text-slate-500 uppercase text-[9px] sm:text-xs">Permutas</p>
                                <p className="text-xl sm:text-2xl font-black text-slate-800">{summary.exchanges}</p>
                            </div>
                        </div>
                        <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 flex items-center gap-4">
                            <div className="bg-indigo-50 p-3 rounded-xl text-indigo-600"><BookOpen size={24} /></div>
                            <div>
                                <p className="text-xs font-bold text-slate-500 uppercase text-[9px] sm:text-xs">Treinamento</p>
                                <p className="text-xl sm:text-2xl font-black text-slate-800">
                                    {summary.trainingCount} <span className="text-xs text-slate-400 font-bold">({summary.trainingHours}h)</span>
                                </p>
                            </div>
                        </div>
                    </div>

                    {/* Table */}
                    <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="bg-slate-50/50 border-b border-slate-200 text-slate-500 uppercase text-[10px] font-black tracking-widest">
                                    <th className="px-4 py-3 text-center w-20">Data</th>
                                    <th className="px-4 py-3 text-center">Turno</th>
                                    <th className="px-4 py-3 text-center">Início</th>
                                    <th className="px-4 py-3 text-center">Fim</th>
                                    <th className="px-4 py-3 text-center">Grupo</th>
                                    <th className="px-4 py-3 text-center">Situação</th>
                                    <th className="px-4 py-3 text-center">Posto</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {reportData.map((day) => (
                                    <tr
                                        key={day.date}
                                        className={`hover:bg-blue-50/30 transition-colors ${day.shift === 'FOLGA'
                                                ? 'bg-slate-200/40'
                                                : day.isWeekend
                                                    ? 'bg-slate-50/40'
                                                    : ''
                                            }`}
                                    >
                                        <td className="px-4 py-3 text-center shrink-0">
                                            <div className={`text-sm font-black ${day.isWeekend ? 'text-slate-400' : 'text-slate-800'}`}>
                                                {day.date.split('-')[2]}
                                            </div>
                                            <div className="text-[10px] font-bold text-slate-400 uppercase leading-none">
                                                {day.dayName}
                                            </div>
                                        </td>
                                        <td className="px-4 py-3 text-center">
                                            <span className={`text-xs font-bold ${day.shift === 'FOLGA' || day.shift === 'AUSENTE' ? 'text-slate-400' : 'text-slate-700'}`}>
                                                {day.shift}
                                            </span>
                                        </td>
                                        <td className="px-4 py-3 text-center text-xs font-bold text-slate-600">
                                            {day.startTime}
                                        </td>
                                        <td className="px-4 py-3 text-center text-xs font-bold text-slate-600">
                                            {day.endTime}
                                        </td>
                                        <td className="px-4 py-3 text-center">
                                            {(() => {
                                                const groupCfg = shiftGroups.find(g => g.code === day.group || g.id === day.group);
                                                const color = groupCfg?.color || (day.group === 'ADM' ? '#64748b' : '#94a3b8');
                                                const isDash = day.group === '-';
                                                const isTailwind = color.startsWith('bg-');

                                                return (
                                                    <span
                                                        style={!isTailwind ? { backgroundColor: color, color: '#fff' } : { color: '#fff' }}
                                                        className={`text-[10px] font-black uppercase px-2 py-0.5 rounded shadow-sm border border-black/10 ${isTailwind ? color : ''} ${isDash ? 'bg-slate-100 !text-slate-400 border-slate-200 shadow-none' : ''}`}
                                                    >
                                                        {day.group}
                                                    </span>
                                                );
                                            })()}
                                        </td>
                                        <td className="px-4 py-3 text-center">
                                            <div className="flex flex-wrap gap-1 justify-center">
                                                {day.absence && (
                                                    <span className="bg-rose-100 text-rose-700 px-2 py-0.5 rounded-full text-[10px] font-black uppercase shadow-sm border border-rose-200">
                                                        {day.absence}
                                                    </span>
                                                )}
                                                {day.stopInfo && (
                                                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase shadow-sm border flex items-center gap-1 ${day.stopInfo.balance > 0
                                                            ? 'bg-orange-100 text-orange-700 border-orange-200'
                                                            : day.stopInfo.balance < 0
                                                                ? 'bg-slate-100 text-slate-700 border-slate-200'
                                                                : 'bg-indigo-100 text-indigo-700 border-indigo-200'
                                                        }`}>
                                                        <HardHat size={10} />
                                                        {day.stopInfo.stopName}
                                                        {day.stopInfo.balance !== 0 && (
                                                            <span className="ml-1 opacity-75">
                                                                {day.stopInfo.balance > 0 ? `+${day.stopInfo.balance}h` : `${day.stopInfo.balance}h`}
                                                            </span>
                                                        )}
                                                    </span>
                                                )}
                                                {day.reinforcement && (
                                                    <span className="bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full text-[10px] font-black uppercase shadow-sm border border-emerald-200">
                                                        Reforço
                                                    </span>
                                                )}
                                                {day.isExchange && (
                                                    <span className="bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full text-[10px] font-black uppercase shadow-sm border border-amber-200">
                                                        Permuta
                                                    </span>
                                                )}
                                                {day.isBorrowed && (
                                                    <span className="bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full text-[10px] font-black uppercase shadow-sm border border-purple-200">
                                                        Emprestado
                                                    </span>
                                                )}
                                                {day.training && (
                                                    <span className="bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full text-[10px] font-black uppercase shadow-sm border border-blue-200 flex items-center gap-1">
                                                        <BookOpen size={10} />
                                                        {day.training}
                                                    </span>
                                                )}
                                                {day.diaryOvertime > 0 && (
                                                    <span className="bg-emerald-50 text-emerald-600 px-2 py-0.5 rounded-full text-[10px] font-black uppercase shadow-sm border border-emerald-100">
                                                        +{day.diaryOvertime}h
                                                    </span>
                                                )}
                                                {day.diaryDebt > 0 && (
                                                    <span className="bg-rose-50 text-rose-600 px-2 py-0.5 rounded-full text-[10px] font-black uppercase shadow-sm border border-rose-100">
                                                        -{day.diaryDebt}h
                                                    </span>
                                                )}
                                                {!day.absence && !day.stopInfo && !day.reinforcement && !day.isExchange && !day.isBorrowed && !day.training && !day.diaryOvertime && !day.diaryDebt && (
                                                    <span className="text-[10px] text-slate-400 font-bold italic">Normal</span>
                                                )}
                                            </div>
                                        </td>
                                        <td className="px-4 py-3 text-center">
                                            <div className="text-xs font-bold text-slate-700">
                                                {day.location}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    {/* Print-only Footer */}
                    <div className="print-footer">
                        Relatório gerado em: {new Date().toLocaleString('pt-BR')}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default MonthlyReportView;
