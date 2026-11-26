import React, { useState, useEffect, useMemo, useRef } from 'react';
import EmployeeAvatar from './EmployeeAvatar';
import { useQueryClient } from '@tanstack/react-query';
import { MaintenanceStop, StopStage, StopShift, StopStation, StopAllocation, Sector, SectorUser, Employee, UserRole, DailyAllocation, AbsenceType, GeneralSettings, ShiftCycle } from '../types';
import { stopService } from '../services/StopService';
import { supabase } from '../supabase';
import { useStops, STOPS_QUERY_KEY } from '../hooks/useStops';
import { ALLOCATIONS_QUERY_KEY } from '../hooks/useAllocations';
import { ChevronLeft, Calendar, Users, Clock, Layout, Save, ChevronRight, X, UserPlus, UserMinus, CheckCircle2, AlertCircle, Search, RotateCcw, Menu, Car, MapPin, Copy, ClipboardPaste, Zap, CalendarDays, Plus, UserCheck, ChevronDown, PlusCircle, MinusCircle } from 'lucide-react';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';
import StopAvailabilityModal from './StopAvailabilityModal';
import StopTransportView from './StopTransportView';
import SupportEmployeeModal from './SupportEmployeeModal';
import { getSectorSystemIds } from '../data';
import ConsecutiveDaysIndicator from './ConsecutiveDaysIndicator';
import { calculateConsecutiveStreak, calculateShiftGroup, getOriginalGroupOnDate, isEmployeeRetiredOnDate, isEmployeeAbsentOnDate, calculateStopWorkImpact, getShiftIdForGroupOnDate } from '../utils/scheduleUtils';
import { getTodayLocal, isNonWorkingDay, toLocalISOString } from '../utils/dateUtils';
import { getShiftCycleAt } from '../utils/shiftConfigUtils';

interface StopScheduleViewProps {
    currentSector: Sector;
    employees: Employee[];
    currentUser: SectorUser | null;
    onBack: () => void;
    onNavigateToDaily?: () => void;
    onOpenSidebar?: () => void;
    initialStop?: MaintenanceStop;
    absenceTypes: AbsenceType[];
    currentDate: string;
    onDateChange: (date: string) => void;
    onUpdateEmployees: (newEmployeeList: Employee[], deactivationDateStr?: string, useFullReload?: boolean, reason?: string, skipBroadcast?: boolean) => Promise<void>;
    dailyAllocations: DailyAllocation[];
    stopAllocations: StopAllocation[];
    generalSettings: GeneralSettings;
    shiftCycles: ShiftCycle[];
    sectorChannelRef?: React.MutableRefObject<any>;
}

const StopScheduleView: React.FC<StopScheduleViewProps> = ({
    currentSector,
    employees,
    currentUser,
    onBack,
    onNavigateToDaily,
    onOpenSidebar,
    initialStop,
    absenceTypes,
    currentDate,
    onDateChange,
    onUpdateEmployees,
    dailyAllocations,
    stopAllocations,
    generalSettings,
    shiftCycles,
    sectorChannelRef
}) => {
    const queryClient = useQueryClient();
    const { data: stops = [], isLoading: isLoadingStops } = useStops(currentSector.id);

    // We use the stopAllocations from props, which comes from the unified hook in App
    const allocations = stopAllocations;
    const setAllocations = (newAllocs: any) => {
        // Dummy setter to avoid breaking existing code while we refactor calls to use queryClient
        console.warn("setAllocations called - should be using queryClient invalidation");
    };

    const [clipboard, setClipboard] = useState<{
        allocations: { stationName: string, employeeId: string }[]
    } | null>(null);

    const loading = isLoadingStops;
    // REMOVED local selectedDate state
    const selectedDate = currentDate;
    const handleDateChange = onDateChange;


    const [isSaving, setIsSaving] = useState(false);
    const [isSupportModalOpen, setIsSupportModalOpen] = useState(false);
    const [recruitingStopId, setRecruitingStopId] = useState<string | null>(null);
    const [selectingCell, setSelectingCell] = useState<{ stopId: string, shiftId: string, stationName: string, date: string } | null>(null);
    const [viewingAvailability, setViewingAvailability] = useState<string | null>(null); // date string
    const [viewingTransportDate, setViewingTransportDate] = useState<string | null>(null); // date string
    const [searchTerm, setSearchTerm] = useState('');
    const [hoveredEmployeeId, setHoveredEmployeeId] = useState<string | null>(null);
    const [visibleDays, setVisibleDays] = useState(typeof window !== 'undefined' && window.innerWidth < 768 ? 1 : 5);
    const tableContainerRef = useRef<HTMLDivElement | null>(null);
    const isLocalUpdateRef = useRef(false);
    const fetchTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const stopsRef = useRef<MaintenanceStop[]>([]);

    const toast = useToast();
    const confirm = useConfirm();

    // Controle de gestos (swipe) para mobile
    const touchStartX = useRef<number | null>(null);
    const touchEndX = useRef<number | null>(null);
    const minSwipeDistance = 50;

    // Gerar array com os dias a serem exibidos (iniciando em selectedDate)
    const daysToShow = useMemo(() => {
        const dates: string[] = [];
        const start = new Date(selectedDate + 'T00:00:00');

        for (let i = 0; i < visibleDays; i++) {
            const d = new Date(start);
            d.setDate(d.getDate() + i);
            dates.push(toLocalISOString(d));
        }
        return dates;
    }, [selectedDate, visibleDays]);

    // Handler responsivo baseado em largura real do container
    useEffect(() => {
        const MIN_DAY_WIDTH = 200; // largura mínima desejada por dia
        const MAX_DAYS_DESKTOP = 5;
        const LEFT_LABEL_WIDTH = 140; // largura da primeira coluna (Posto \ Escala)

        const handleResize = () => {
            const container = tableContainerRef.current;
            if (!container) return;

            // Se for mobile (largura < 768px), forçar 1 dia
            if (window.innerWidth < 768) {
                setVisibleDays(1);
                return;
            }

            const availableSpace = container.clientWidth - LEFT_LABEL_WIDTH;
            const maxDaysByWidth = Math.max(1, Math.floor(availableSpace / MIN_DAY_WIDTH));
            const nextVisible = Math.min(MAX_DAYS_DESKTOP, maxDaysByWidth);

            setVisibleDays(nextVisible);
        };

        handleResize();
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    // Mapear qual etapa está ativa em um stop para uma data específica
    const getStageForStopAndDate = (stop: MaintenanceStop, date: string) => {
        if (!stop.stages || stop.stages.length === 0) return null;
        const targetDate = new Date(date + 'T00:00:00');
        const start = new Date(stop.startDate + 'T00:00:00');
        const diffDays = Math.floor((targetDate.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));

        let currentDay = 0;
        for (const stage of stop.stages) {
            if (diffDays >= currentDay && diffDays < currentDay + stage.durationDays) {
                return stage;
            }
            currentDay += stage.durationDays;
        }
        return null;
    };

    // Obter todos os postos únicos que aparecem nas etapas de todas as paradas nos dias visualizados
    const allStationsInView = useMemo(() => {
        const stationsMap = new Map<string, StopStation>();
        stops.forEach(stop => {
            daysToShow.forEach(date => {
                const stage = getStageForStopAndDate(stop, date);
                stage?.stations?.forEach(s => {
                    stationsMap.set(s.name, s);
                });
            });
        });
        return Array.from(stationsMap.values()).sort((a, b) => a.position - b.position);
    }, [daysToShow, stops]);

    useEffect(() => {
        stopsRef.current = stops;
    }, [stops]);

    const handleUpsertAllocation = async (stopId: string, shiftId: string, stationId: string, employeeId: string, date: string, force: boolean = false) => {
        const stop = stops.find(s => s.id === stopId);
        if (!stop) return;
        const stage = getStageForStopAndDate(stop, date);
        if (!stage || !stage.id) return;

        const currentStation = stage.stations?.find(s => s.name === stationId); // stationId here is actually the name passed from setSelectingCell
        if (!currentStation) {
            toast.error('Posto não encontrado nesta etapa da parada.');
            return;
        }

        setIsSaving(true);
        isLocalUpdateRef.current = true;
        try {
            const result = await stopService.upsertAllocation({
                stopId,
                stageId: stage.id,
                shiftId,
                stationId: currentStation.id,
                employeeId,
                date,
                status: 'NORMAL',
                position: getAllocsByCell(stopId, date, shiftId, stationId).length // Use the name to get current count
            }, {
                id: currentUser?.id || '',
                name: currentUser?.name || 'Sistema',
                sectorId: stop.sectorId
            }, force);


            // We must check if it's an error first because 'result' can be an error object { error: string } which is truthy
            const errResult = result as any;

            if (errResult && errResult.error) {
                if (errResult.error === 'DUPLICATE_EMPLOYEE_ON_DATE') {
                    toast.error('Este funcionário já está alocado em outra vaga neste dia.');
                } else if (errResult.error === 'LABOR_LAW_VIOLATION_7_DAYS') {
                    const userRole = (currentUser?.role || '') as string;
                    const isManagerOrAdmin =
                        userRole === 'ADMIN' ||
                        userRole === 'ADMINISTRADOR' ||
                        userRole === 'MANAGER' ||
                        userRole === 'GERENTE';

                    if (isManagerOrAdmin) {
                        const emp = employees.find(e => e.id === employeeId);
                        const empName = emp ? (emp.shortName || emp.name) : 'Funcionário';

                        const confirmed = await confirm({
                            title: 'Violação de Regra Trabalhista',
                            message: `O funcionário ${empName} trabalhará 7 dias consecutivos. \n\n${errResult.details || ''}\n\nDeseja autorizar esta alocação excepcionalmente?`,
                            isDanger: true,
                            confirmLabel: 'Autorizar',
                            cancelLabel: 'Cancelar'
                        });

                        if (confirmed) {
                            // Retry with force=true
                            const forcedResult = await stopService.upsertAllocation({
                                stopId,
                                stageId: stage.id,
                                shiftId,
                                stationId: currentStation.id,
                                employeeId,
                                date,
                                status: 'NORMAL',
                                position: getAllocsByCell(stopId, date, shiftId, stationId).length
                            }, {
                                id: currentUser?.id || '',
                                name: currentUser?.name || 'Sistema',
                                sectorId: stop.sectorId
                            }, true); // force=true

                            if (forcedResult && !(forcedResult as any).error) {
                                toast.success('Alocação autorizada e salva!');

                                // Invalidação imediata e Broadcast
                                queryClient.invalidateQueries({ queryKey: [...STOPS_QUERY_KEY, currentSector.id] });
                                queryClient.invalidateQueries({ queryKey: [ALLOCATIONS_QUERY_KEY[0], currentSector.id] });
                                sectorChannelRef?.current?.send({
                                    type: 'broadcast',
                                    event: 'sync-request',
                                    payload: { table: 'stop_allocations' }
                                });

                                setSelectingCell(null);
                                setSearchTerm('');
                            } else {
                                toast.error('Erro ao para forçar alocação.');
                            }
                        }
                    } else {
                        toast.error('Regra trabalhista: O funcionário não pode trabalhar 7 dias seguidos. Solicite aprovação do Gerente.');
                    }
                } else {
                    toast.error('Erro ao salvar alocação.');
                }
            } else if (result) {
                // Success case
                toast.success('Alocação salva!');

                // Invalidação imediata e Broadcast
                queryClient.invalidateQueries({ queryKey: [...STOPS_QUERY_KEY, currentSector.id] });
                queryClient.invalidateQueries({ queryKey: [ALLOCATIONS_QUERY_KEY[0], currentSector.id] });
                sectorChannelRef?.current?.send({
                    type: 'broadcast',
                    event: 'sync-request',
                    payload: { table: 'stop_allocations' }
                });

                setSelectingCell(null);
                setSearchTerm('');
            }
        } catch (error) {
            console.error(error);
            toast.error('Erro ao salvar alocação.');
        } finally {
            setIsSaving(false);
            isLocalUpdateRef.current = false;
        }
    };

    const handleSaveTransportAllocation = async (allocId: string, data: Partial<StopAllocation>) => {
        const alloc = allocations.find(a => a.id === allocId);
        if (!alloc) return;

        setIsSaving(true);
        isLocalUpdateRef.current = true;
        try {
            const updatedAlloc = {
                ...alloc,
                transport_pickup_override: data.transport_pickup_override,
                transport_return_override: data.transport_return_override,
                transport_notes: data.transport_notes,
                transport_cancelled: data.transport_cancelled,
                transport_pickup_cancelled: data.transport_pickup_cancelled,
                transport_return_cancelled: data.transport_return_cancelled
            };

            const result = await stopService.upsertAllocation(updatedAlloc, {
                id: currentUser?.id || '',
                name: currentUser?.name || 'Sistema',
                sectorId: currentSector.id
            });

            if (result && !(result as any).error) {
                toast.success('Alterações de transporte salvas!');

                // Invalidação imediata e Broadcast
                queryClient.invalidateQueries({ queryKey: [...STOPS_QUERY_KEY, currentSector.id] });
                queryClient.invalidateQueries({ queryKey: [ALLOCATIONS_QUERY_KEY[0], currentSector.id] });
                sectorChannelRef?.current?.send({
                    type: 'broadcast',
                    event: 'sync-request',
                    payload: { table: 'stop_allocations' }
                });
            } else {
                toast.error('Erro ao salvar alterações de transporte.');
            }
        } catch (error) {
            console.error('Error saving transport allocation:', error);
            toast.error('Erro ao salvar transporte.');
        } finally {
            setIsSaving(false);
            isLocalUpdateRef.current = false;
        }
    };

    const handleRemoveAllocation = async (allocationId: string, stopId: string) => {
        const confirmed = await confirm({
            title: 'Remover Alocação',
            message: 'Deseja remover este funcionário da escala desta data?',
            isDanger: true
        });

        if (confirmed) {
            isLocalUpdateRef.current = true;
            try {
                const success = await stopService.deleteAllocation(allocationId, {
                    id: currentUser?.id || '',
                    name: currentUser?.name || 'Sistema',
                    sectorId: currentSector.id
                });

                if (success) {
                    toast.success('Alocação removida.');

                    // Invalidação imediata e Broadcast
                    queryClient.invalidateQueries({ queryKey: [...STOPS_QUERY_KEY, currentSector.id] });
                    queryClient.invalidateQueries({ queryKey: [ALLOCATIONS_QUERY_KEY[0], currentSector.id] });
                    sectorChannelRef?.current?.send({
                        type: 'broadcast',
                        event: 'sync-request',
                        payload: { table: 'stop_allocations' }
                    });
                }
            } finally {
                isLocalUpdateRef.current = false;
            }
        }
    };

    // Filtrar funcionários para alocação baseado na ausência "PARADA" do dia, separados por grupos
    const groupedFilteredEmployees = useMemo(() => {
        const term = searchTerm.toLowerCase();
        if (!selectingCell) return { parada: [], apoio: [] };

        const paradaAbsence = absenceTypes.find(a => a.name === 'PARADA' || a.name === 'PARADA DE MANUTENÇÃO');

        // Filtrar funcionários que JÁ estão alocados neste dia (para evitar duplicação)
        const allocatedIdsOnDate = allocations
            .filter(alloc => alloc.date === selectingCell.date)
            .map(alloc => alloc.employeeId);

        const matchesTerm = (e: Employee) =>
            e.name.toLowerCase().includes(term) ||
            (e.shortName && e.shortName.toLowerCase().includes(term)) ||
            e.matricula.includes(term);

        const parada = employees.filter(emp => {
            if (allocatedIdsOnDate.includes(emp.id)) return false;
            if (!matchesTerm(emp)) return false;

            return (emp.history?.records || []).some(r =>
                r.type === 'AUSENCIA' &&
                (r.value === 'PARADA' || r.value === 'PARADA DE MANUTENÇÃO') &&
                r.startDate <= selectingCell.date &&
                (!r.endDate || r.endDate >= selectingCell.date)
            );
        }).sort((a, b) => (a.shortName || a.name).localeCompare(b.shortName || b.name));

        const apoio = employees.filter(emp => {
            if (allocatedIdsOnDate.includes(emp.id)) return false;
            if (emp.isSupport && matchesTerm(emp)) {
                // Se já estiver na lista de parada, não repetir no apoio (opcional, mas evita redundância)
                return !parada.some(p => p.id === emp.id);
            }
            return false;
        }).sort((a, b) => (a.shortName || a.name).localeCompare(b.shortName || b.name));

        return { parada, apoio };
    }, [employees, searchTerm, selectingCell, absenceTypes, allocations]);

    const currentAllocations = useMemo(() => {
        return allocations.filter(a => daysToShow.includes(a.date));
    }, [allocations, daysToShow]);

    const getAllocsByCell = (stopId: string, date: string, shiftId: string, stationName: string) => {
        const stop = stops.find(s => s.id === stopId);
        if (!stop) return [];
        const stage = getStageForStopAndDate(stop, date);
        const station = stationName !== '' ? stage?.stations?.find(s => s.name === stationName) : null;

        if (stationName !== '' && !station) return [];

        return currentAllocations.filter(a =>
            a.stopId === stopId &&
            a.date === date &&
            a.shiftId === shiftId &&
            (stationName === '' || a.stationId === station?.id)
        ).sort((a, b) => (a.position || 0) - (b.position || 0));
    };




    // Calcular postos por parada para exibição em seções, filtrando apenas os ativos no período
    const stationsPerStop = useMemo(() => {
        const map = new Map<string, StopStation[]>();
        stops.forEach(stop => {
            const activeStagesInPeriod = stop.stages?.filter(stage =>
                daysToShow.some(date => getStageForStopAndDate(stop, date)?.id === stage.id)
            ) || [];

            if (activeStagesInPeriod.length === 0) return;

            const stationsMap = new Map<string, StopStation>();
            activeStagesInPeriod.forEach(stage => {
                stage.stations?.forEach(s => {
                    stationsMap.set(s.name, s);
                });
            });
            map.set(stop.id, Array.from(stationsMap.values()).sort((a, b) => a.position - b.position));
        });
        return map;
    }, [stops, daysToShow]);

    // Filtrar paradas que têm pelo menos uma estação/etapa ativa no período
    const visibleStops = useMemo(() => {
        return stops.filter(stop => stationsPerStop.has(stop.id));
    }, [stops, stationsPerStop]);

    if (loading) {
        return (
            <div className="flex flex-col items-center justify-center h-full bg-slate-50 text-slate-600">
                <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
                <p className="mt-4 text-slate-500 font-medium">Carregando dados da escala...</p>
            </div>
        );
    }

    const handleSaveSupport = async (savedEmp: Employee) => {
        await onUpdateEmployees([...employees, savedEmp]);
        setIsSupportModalOpen(false);
    };

    const handleCopyShift = (stopId: string, date: string, shiftId: string) => {
        const allocationsToCopy = getAllocsByCell(stopId, date, shiftId, ''); // stationName '' gets all stations
        const simplified = allocationsToCopy.map(a => {
            const stop = stops.find(s => s.id === stopId);
            const stage = getStageForStopAndDate(stop!, date);
            const station = stage?.stations?.find(st => st.id === a.stationId);
            return {
                stationName: station?.name || '',
                employeeId: a.employeeId
            };
        }).filter(a => a.stationName !== '');

        if (simplified.length === 0) {
            toast.info('Não há alocações neste turno para copiar.');
            return;
        }

        setClipboard({ allocations: simplified });
        toast.success(`Copiado: ${simplified.length} alocações.`);
    };

    const colandoTurnoRef = useRef(false);
    const handlePasteShift = async (stopId: string, date: string, shiftId: string) => {
        if (!clipboard || clipboard.allocations.length === 0) {
            toast.error('Nada para colar.');
            return;
        }

        const paradaAbsence = absenceTypes.find(a => a.name === 'PARADA' || a.name === 'PARADA DE MANUTENÇÃO');
        let pasteCount = 0;
        let skipCount = 0;

        // Trava contra clique duplo: a checagem de "já alocado no dia" olha o
        // estado de antes da gravação, e duas colagens seguidas passavam as duas.
        if (colandoTurnoRef.current) return;
        colandoTurnoRef.current = true;
        setIsSaving(true);
        try {
            // 1. Filtragem Inicial (Disponibilidade e Duplicidade no Dia)
            const candidates = [];
            for (const item of clipboard.allocations) {
                const emp = employees.find(e => e.id === item.employeeId);
                if (!emp) continue;

                if (paradaAbsence) {
                    const hasParada = (emp.history?.records || []).some(r =>
                        r.type === 'AUSENCIA' &&
                        (r.value === 'PARADA' || r.value === 'PARADA DE MANUTENÇÃO') &&
                        r.startDate <= date &&
                        (!r.endDate || r.endDate >= date)
                    );
                    if (!hasParada) {
                        skipCount++;
                        continue;
                    }
                }

                const isAlreadyAllocated = allocations.some(a => a.employeeId === emp.id && a.date === date);
                if (isAlreadyAllocated) {
                    skipCount++;
                    continue;
                }

                candidates.push(item);
            }

            if (candidates.length === 0) {
                if (skipCount > 0) toast.info(`${skipCount} funcionários ignorados.`);
                return;
            }

            // 2. Validação em Lote da Regra de 7 Dias
            const employeeIds = candidates.map(c => c.employeeId);
            const violations = await stopService.checkLaborLaw7DaysBatch(employeeIds, date);
            let forcedIds = new Set<string>();

            if (violations.size > 0) {
                const userRole = (currentUser?.role || '') as string;
                const isManagerOrAdmin =
                    userRole === 'ADMIN' ||
                    userRole === 'ADMINISTRADOR' ||
                    userRole === 'MANAGER' ||
                    userRole === 'GERENTE';

                const violatorNames = Array.from(violations.keys())
                    .map(id => employees.find(e => e.id === id)?.shortName || id)
                    .join(', ');

                if (isManagerOrAdmin) {
                    const confirmed = await confirm({
                        title: 'Violação de Regra Trabalhista (Cópia)',
                        message: `Os seguintes funcionários completarão 7 dias consecutivos se colados: \n\n${violatorNames}\n\nDeseja autorizar estas alocações excepcionalmente?`,
                        isDanger: true,
                        confirmLabel: 'Autorizar Tudo',
                        cancelLabel: 'Ignorar Violadores'
                    });

                    if (confirmed) {
                        forcedIds = new Set(violations.keys());
                    } else {
                        // Remover violadores da lista de candidatos
                        const safeCandidates = candidates.filter(c => !violations.has(c.employeeId));
                        candidates.length = 0;
                        candidates.push(...safeCandidates);
                    }
                } else {
                    toast.info(`Alguns funcionários foram ignorados por violarem a regra de 7 dias: ${violatorNames}.`);
                    const safeCandidates = candidates.filter(c => !violations.has(c.employeeId));
                    candidates.length = 0;
                    candidates.push(...safeCandidates);
                }
            }

            // 3. Executar Upserts
            for (const item of candidates) {
                const force = forcedIds.has(item.employeeId);

                await handleUpsertAllocation(stopId, shiftId, item.stationName, item.employeeId, date, force);
                pasteCount++;
            }
        } finally {
            colandoTurnoRef.current = false;
            setIsSaving(false);
        }

        if (pasteCount > 0) {
            toast.success(`${pasteCount} alocações processadas!`);
        }
        if (skipCount > 0) {
            toast.info(`${skipCount} funcionários ignorados.`);
        }
    };

    const handleTouchStart = (e: React.TouchEvent) => {
        touchEndX.current = null;
        touchStartX.current = e.targetTouches[0].clientX;
    };

    const handleTouchMove = (e: React.TouchEvent) => {
        touchEndX.current = e.targetTouches[0].clientX;
    };

    const handleTouchEnd = () => {
        if (!touchStartX.current || !touchEndX.current) return;

        const distance = touchStartX.current - touchEndX.current;
        const isLeftSwipe = distance > minSwipeDistance;
        const isRightSwipe = distance < -minSwipeDistance;

        if (isLeftSwipe) {
            // Avançar dia
            const d = new Date(selectedDate + 'T00:00:00');
            d.setDate(d.getDate() + 1);
            handleDateChange(toLocalISOString(d));
        } else if (isRightSwipe) {
            // Voltar dia
            const d = new Date(selectedDate + 'T00:00:00');
            d.setDate(d.getDate() - 1);
            handleDateChange(toLocalISOString(d));
        }

        touchStartX.current = null;
        touchEndX.current = null;
    };

    return (
        <div
            className="flex flex-col h-full bg-slate-50 text-slate-900 overflow-hidden"
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
        >
            <div className="flex items-center justify-between bg-white px-4 py-2 border-b border-slate-200 shadow-sm z-50 md:z-20">
                <div className="flex items-center gap-4">
                    {/* Botão Menu Mobile Integrado */}
                    <button
                        onClick={onOpenSidebar}
                        className="p-1.5 -ml-2 mr-1 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors md:hidden"
                        title="Abrir Menu"
                    >
                        <Menu size={24} />
                    </button>

                    <div className="flex items-center bg-slate-100 rounded-lg p-1 border border-slate-200 ml-2">
                        <button
                            onClick={() => {
                                const d = new Date(selectedDate + 'T00:00:00');
                                d.setDate(d.getDate() - 1);
                                handleDateChange(toLocalISOString(d));
                            }}
                            className="p-1 hover:bg-white hover:shadow-sm rounded transition-all text-slate-500 hover:text-blue-600"
                            title="Anterior"
                        >
                            <ChevronLeft size={16} />
                        </button>
                        <input
                            type="date"
                            value={selectedDate}
                            onChange={(e) => handleDateChange(e.target.value)}
                            className="bg-transparent border-none text-xs font-bold text-slate-700 w-28 text-center focus:ring-0 cursor-pointer outline-none"
                        />
                        <button
                            onClick={() => {
                                const d = new Date(selectedDate + 'T00:00:00');
                                d.setDate(d.getDate() + 1);
                                handleDateChange(toLocalISOString(d));
                            }}
                            className="p-1 hover:bg-white hover:shadow-sm rounded transition-all text-slate-500 hover:text-blue-600"
                            title="Próximo"
                        >
                            <ChevronRight size={16} />
                        </button>

                        <button
                            onClick={() => {
                                const today = toLocalISOString(new Date());
                                handleDateChange(today);
                            }}
                            className="px-2 py-1 ml-1 hover:bg-white hover:shadow-sm rounded transition-all text-slate-500 hover:text-blue-600 border-l border-slate-200 font-bold text-[10px]"
                            title="Ir para Hoje"
                        >
                            HOJE
                        </button>
                    </div>

                </div>

                <div className="flex items-center gap-2">
                    {currentUser?.role !== UserRole.EMPREGADO && (
                        <div className="flex items-center gap-2">
                            {visibleStops.length > 0 && (
                                <div className="relative group/recruit">
                                    <button
                                        onClick={() => {
                                            if (visibleStops.length === 1) {
                                                setRecruitingStopId(visibleStops[0].id);
                                            }
                                        }}
                                        className="flex items-center gap-2 px-3 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-500 transition-all shadow-sm text-xs font-bold"
                                        title="Recrutar empregados para a parada"
                                    >
                                        <UserCheck size={16} />
                                        <span className="hidden sm:inline">Recrutamento</span>
                                        {visibleStops.length > 1 && <ChevronDown size={14} />}
                                    </button>

                                    {visibleStops.length > 1 && (
                                        <div className="absolute right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-50 py-1 min-w-[200px] opacity-0 invisible group-hover/recruit:opacity-100 group-hover/recruit:visible transition-all">
                                            <p className="px-3 py-1.5 text-[10px] font-black text-slate-400 uppercase tracking-widest border-b border-slate-100">Selecionar Parada</p>
                                            {visibleStops.map(s => (
                                                <button
                                                    key={s.id}
                                                    onClick={() => setRecruitingStopId(s.id)}
                                                    className="w-full text-left px-4 py-2 text-xs font-bold text-slate-600 hover:bg-blue-50 hover:text-blue-600 transition-colors"
                                                >
                                                    {s.name}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}
                            <button
                                onClick={() => setIsSupportModalOpen(true)}
                                className="flex items-center gap-2 px-3 py-2 bg-amber-600 text-white rounded-lg hover:bg-amber-500 transition-all shadow-sm text-xs font-bold"
                                title="Cadastrar Empregado de Apoio"
                            >
                                <UserPlus size={16} />
                                <span className="hidden sm:inline">Novo Apoio</span>
                            </button>
                        </div>
                    )}
                    {onNavigateToDaily && (currentUser?.role !== UserRole.EMPREGADO || generalSettings.showStopToggle) && (
                        <button
                            onClick={onNavigateToDaily}
                            className="p-2 bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 transition-all border border-slate-200 group ml-2"
                            title="Ir para Visão Diária"
                        >
                            <Layout size={20} className="text-blue-600 group-hover:scale-110 transition-transform" />
                        </button>
                    )}
                </div>
            </div>

            {/* Main Content: The Grid */}
            <div className="flex-1 overflow-auto custom-scrollbar bg-slate-50 p-0 text-center" ref={tableContainerRef}>
                <div className="inline-block min-w-full align-middle text-left">
                    <div className="bg-white">
                        <table className="w-full border-collapse border border-slate-400" style={{ tableLayout: 'fixed' }}>
                            <thead className="bg-[#f8fafc] border-b border-slate-400 sticky top-0 z-30 shadow-sm">
                                <tr className="border-b border-slate-400">
                                    <th className="bg-slate-200 border-r border-b border-slate-400 p-2 w-[140px] text-center font-bold text-slate-700 h-10 sticky left-0 z-40 text-[11px]">
                                        POSTO \ DATA
                                    </th>
                                    {daysToShow.map(date => {
                                        const d = new Date(date + 'T00:00:00');
                                        const formattedDay = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
                                        const weekDay = d.toLocaleDateString('pt-BR', { weekday: 'short' }).toUpperCase().replace('.', '');

                                        return (
                                            <th key={date} className="px-2 py-1 text-center text-[10px] font-bold text-slate-600 border-r border-slate-400 bg-slate-50 group/header">
                                                <div className="flex flex-col items-center justify-center">
                                                    <div className="flex items-center gap-1">
                                                        {formattedDay} {weekDay}
                                                        <button
                                                            onClick={() => setViewingAvailability(date)}
                                                            className="p-1 text-slate-400 hover:text-blue-600 hover:bg-blue-100 rounded-full transition-all opacity-0 group-hover/header:opacity-100"
                                                            title="Disponibilidade para Parada"
                                                        >
                                                            <Users size={12} />
                                                        </button>
                                                        <button
                                                            onClick={() => setViewingTransportDate(date)}
                                                            className="p-1 text-slate-400 hover:text-amber-600 hover:bg-amber-100 rounded-full transition-all opacity-0 group-hover/header:opacity-100"
                                                            title="Planilha de Transporte (Geral)"
                                                        >
                                                            <Car size={12} />
                                                        </button>
                                                    </div>
                                                </div>
                                            </th>
                                        );

                                    })}
                                </tr>
                            </thead>
                            <tbody className="bg-white">
                                {visibleStops.length === 0 ? (
                                    <tr>
                                        <td colSpan={daysToShow.length + 1} className="py-20 text-center">
                                            <div className="flex flex-col items-center gap-2 text-slate-400">
                                                <Calendar size={32} className="opacity-20" />
                                                <p className="text-sm font-medium">Nenhuma parada ativa programada para este período</p>
                                            </div>
                                        </td>
                                    </tr>
                                ) : (
                                    visibleStops.map(stop => {
                                        const stopStations = stationsPerStop.get(stop.id) || [];

                                        // Helper para pegar turnos ativos de um dia
                                        const getShiftsForDay = (date: string) => {
                                            const stage = getStageForStopAndDate(stop, date);
                                            return stage?.shifts && stage.shifts.length > 0 ? stage.shifts : [];
                                        };

                                        return (
                                            <React.Fragment key={stop.id}>
                                                {/* 1. Nome da Parada (Row Prominente) */}
                                                <tr className="bg-blue-600/20 border-t-2 border-slate-400">
                                                    <td colSpan={daysToShow.length + 1} className="px-4 py-1.5 text-xs font-black text-blue-900 uppercase tracking-widest bg-blue-100/50 sticky left-0 z-20 text-center shadow-sm">
                                                        {stop.name}
                                                    </td>
                                                </tr>

                                                {/* 2. Etapas (Agrupadas) */}
                                                <tr className="bg-blue-50/50 border-b border-slate-400">
                                                    <td className="bg-slate-50 border-r border-b border-slate-400 px-2 py-1 text-center font-normal italic text-[10px] text-slate-500 sticky left-0 z-20 w-[140px]">
                                                        ETAPA
                                                    </td>
                                                    {(() => {
                                                        const stageGroups: { stage?: StopStage, colSpan: number }[] = [];
                                                        daysToShow.forEach(date => {
                                                            const stage = getStageForStopAndDate(stop, date);
                                                            const last = stageGroups[stageGroups.length - 1];

                                                            // Check if it's the same stage (by ID) or both undefined
                                                            const sameStage = (last?.stage?.id === stage?.id) && (last?.stage !== undefined || stage === undefined);

                                                            if (last && sameStage) {
                                                                last.colSpan++;
                                                            } else {
                                                                stageGroups.push({ stage: stage || undefined, colSpan: 1 });
                                                            }
                                                        });

                                                        return stageGroups.map((group, idx) => (
                                                            <td key={idx} colSpan={group.colSpan} className={`px-2 py-1 text-center text-[9px] font-bold border-r border-slate-400 uppercase tracking-tighter ${group.stage ? 'text-blue-700 bg-blue-50/30' : 'text-slate-300 bg-white'}`}>
                                                                {group.stage ? group.stage.name : '-'}
                                                            </td>
                                                        ));
                                                    })()}
                                                </tr>

                                                {/* 3. Turnos (Específicos da Parada) */}
                                                <tr className="bg-white border-b border-slate-400">
                                                    <td className="bg-slate-50 border-r border-b border-slate-400 px-2 py-1 text-center font-normal italic text-[10px] text-slate-500 sticky left-0 z-20 w-[140px]">
                                                        Horário
                                                    </td>
                                                    {daysToShow.map(date => {
                                                        const shifts = getShiftsForDay(date);

                                                        return (
                                                            <td key={date} className="p-0 border-r border-slate-400 align-top h-full">
                                                                <div className="flex w-full h-full min-h-[28px]">
                                                                    {shifts.length > 0 ? (
                                                                        shifts.map((shift, idx) => (
                                                                            <div key={shift.id}
                                                                                className={`flex-1 flex flex-col items-center justify-center p-1 gap-0.5 group/shift ${idx < shifts.length - 1 ? 'border-r border-slate-100' : ''}`}
                                                                            >
                                                                                <div className="flex items-center gap-1">
                                                                                    <button
                                                                                        onClick={() => handleCopyShift(stop.id, date, shift.id)}
                                                                                        className="p-0.5 text-slate-400 hover:text-blue-600 hover:bg-blue-100 rounded transition-all opacity-0 group-hover/shift:opacity-100"
                                                                                        title="Copiar Turno"
                                                                                    >
                                                                                        <Copy size={12} />
                                                                                    </button>
                                                                                    <span className="text-[10px] font-extrabold text-slate-700 uppercase">{shift.name}</span>
                                                                                    <button
                                                                                        onClick={() => handlePasteShift(stop.id, date, shift.id)}
                                                                                        disabled={isSaving}
                                                                                        className="disabled:cursor-wait p-0.5 text-slate-400 hover:text-green-600 hover:bg-green-100 rounded transition-all opacity-0 group-hover/shift:opacity-100"
                                                                                        title="Colar Turno"
                                                                                    >
                                                                                        <ClipboardPaste size={12} />
                                                                                    </button>
                                                                                </div>
                                                                                <span className="text-[8px] text-slate-400 font-medium">{shift.startTime?.substring(0, 5)} ({shift.durationHours}h)</span>
                                                                            </div>
                                                                        ))
                                                                    ) : (
                                                                        <div className="flex-1 flex items-center justify-center text-[9px] text-slate-200">-</div>
                                                                    )}
                                                                </div>
                                                            </td>
                                                        );
                                                    })}
                                                </tr>
                                                {/* Linhas de Postos para esta Parada */}
                                                {stopStations.length === 0 ? (
                                                    <tr>
                                                        <td colSpan={daysToShow.length + 1} className="px-4 py-4 text-[10px] text-slate-400 italic text-center border-b border-slate-100">
                                                            Nenhum posto configurado para esta parada
                                                        </td>
                                                    </tr>
                                                ) : (
                                                    stopStations.map(station => (
                                                        <tr key={`${stop.id}-${station.id}`} className="hover:bg-slate-50/80 transition-colors border-b border-slate-400">
                                                            <td className="px-2 py-3 text-xs font-bold text-slate-700 border-r border-slate-400 bg-slate-50/30 sticky left-0 z-20 text-center break-words w-[140px]">
                                                                {station.name}
                                                            </td>
                                                            {daysToShow.map(date => {
                                                                const shifts = getShiftsForDay(date);
                                                                const stage = getStageForStopAndDate(stop, date);
                                                                const stationInStage = stage?.stations?.find(s => s.name === station.name);

                                                                return (
                                                                    <td key={date} className="p-0 border-r border-slate-400 align-top h-full w-[250px] min-w-[200px]">
                                                                        <div className="flex w-full h-full min-h-[46px]">
                                                                            {!stationInStage ? (
                                                                                <div className="flex-1 flex items-center justify-center p-2 opacity-5 bg-slate-50/5">
                                                                                    <span className="text-[9px] text-slate-300">-</span>
                                                                                </div>
                                                                            ) : shifts.length > 0 ? (
                                                                                shifts.map((shift, idx) => {
                                                                                    const cellAllocations = getAllocsByCell(stop.id, date, shift.id, station.name);

                                                                                    const currentDateObj = new Date(date + 'T00:00:00');

                                                                                    // Determinar turno anterior para detectar Dobra
                                                                                    const prevShiftInStop = idx > 0 ? shifts[idx - 1] : null;
                                                                                    let prevShiftId = prevShiftInStop?.id || '';
                                                                                    let prevShiftDateStr = date;
                                                                                    let prevShiftDateObj = currentDateObj;

                                                                                    if (idx === 0) {
                                                                                        const dPrev = new Date(currentDateObj);
                                                                                        dPrev.setDate(dPrev.getDate() - 1);
                                                                                        const dStr = toLocalISOString(dPrev);
                                                                                        const prevDayShifts = getShiftsForDay(dStr);
                                                                                        if (prevDayShifts.length > 0) {
                                                                                            prevShiftId = prevDayShifts[prevDayShifts.length - 1].id;
                                                                                            prevShiftDateStr = dStr;
                                                                                            prevShiftDateObj = dPrev;
                                                                                        }
                                                                                    }

                                                                                    return (
                                                                                        <div key={shift.id} className={`flex-1 p-1 flex flex-col gap-1 items-stretch justify-start ${idx < shifts.length - 1 ? 'border-r border-slate-100' : ''}`}>
                                                                                            {cellAllocations.map(alloc => {
                                                                                                const emp = employees.find(e => e.id === alloc.employeeId);
                                                                                                if (!emp) return null;

                                                                                                const currentCycle = getShiftCycleAt(shiftCycles, date);
                                                                                                const configShifts = currentCycle?.shiftsConfig || [];

                                                                                                const empGroup = getOriginalGroupOnDate(emp, currentDateObj);

                                                                                                // Calcular total de horas alocadas na parada para este funcionário neste dia
                                                                                                const totalDayStopHours = currentAllocations
                                                                                                    .filter(a => a.employeeId === emp.id && a.date === date)
                                                                                                    .reduce((sum, a) => {
                                                                                                        for (const stp of stops) {
                                                                                                            const stg = getStageForStopAndDate(stp, date);
                                                                                                            const sft = stg?.shifts?.find(s => s.id === a.shiftId);
                                                                                                            if (sft) return sum + sft.durationHours;
                                                                                                        }
                                                                                                        return sum;
                                                                                                    }, 0);

                                                                                                const impact = calculateStopWorkImpact(emp, currentDateObj, totalDayStopHours, shiftCycles);
                                                                                                const balanceText = impact.balance > 0 ? `+${impact.balance}h` : impact.balance < 0 ? `${impact.balance}h` : '';
                                                                                                const balanceColor = impact.balance > 0 ? 'text-green-600' : impact.balance < 0 ? 'text-red-600' : 'text-slate-400';

                                                                                                const previousShiftGroup = prevShiftId ? calculateShiftGroup(prevShiftDateObj, prevShiftId, false, shiftCycles) : '??';

                                                                                                const isDoubleShift = prevShiftId && (
                                                                                                    ((empGroup === previousShiftGroup) ||
                                                                                                        allocations.some(a => a.employeeId === emp.id && a.date === prevShiftDateStr && a.shiftId === prevShiftId) ||
                                                                                                        dailyAllocations.some(a => a.employeeId === emp.id && a.date === prevShiftDateStr && a.shiftId === prevShiftId)) &&
                                                                                                    !isEmployeeAbsentOnDate(emp, prevShiftDateObj, shiftCycles, configShifts, absenceTypes)
                                                                                                );

                                                                                                const streak = calculateConsecutiveStreak(emp, date, dailyAllocations, allocations, shiftCycles, configShifts);
                                                                                                const isCritical = streak >= 7;
                                                                                                const isHighlighted = hoveredEmployeeId === emp.id && generalSettings.showConsecutiveDaysIndicator;

                                                                                                return (
                                                                                                    <div key={alloc.id} className="group relative w-full"
                                                                                                        onMouseEnter={() => setHoveredEmployeeId(emp.id)}
                                                                                                        onMouseLeave={() => setHoveredEmployeeId(null)}
                                                                                                    >
                                                                                                        <div className={`bg-white border p-1 rounded-md flex items-center gap-1.5 shadow-sm group-hover:border-blue-300 group-hover:shadow-md transition-all w-full min-h-[24px] ${isCritical ? 'animate-pulse bg-red-50 border-red-300' : 'border-slate-200'} ${isHighlighted ? 'ring-2 ring-blue-500 shadow-md scale-[1.02] z-10' : ''}`}>
                                                                                                            <div className="w-6 h-6 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center text-[9px] font-bold overflow-hidden border border-blue-100 flex-shrink-0">
                                                                                                                <EmployeeAvatar
                                                                                                                    photoUrl={emp.photoUrl}
                                                                                                                    name={emp.shortName || emp.name}
                                                                                                                    className="w-full h-full"
                                                                                                                    grayscale={isEmployeeRetiredOnDate(emp, getTodayLocal())}
                                                                                                                />
                                                                                                            </div>
                                                                                                            <div className="text-left overflow-hidden flex-1 min-w-0">
                                                                                                                <div className="text-[9px] font-bold text-slate-800 leading-tight truncate flex items-center gap-0.5">
                                                                                                                    {isDoubleShift && (
                                                                                                                        <span title="Dobra de turno">
                                                                                                                            <Zap size={10} className="text-amber-500 fill-amber-500 flex-shrink-0" />
                                                                                                                        </span>
                                                                                                                    )}
                                                                                                                    {emp.shortName || emp.name}
                                                                                                                </div>
                                                                                                                <div className={`text-[8px] font-black ${balanceColor} flex items-center gap-0.5`}>
                                                                                                                    {impact.balance > 0 ? 'Extra' : impact.balance < 0 ? 'Débito' : 'Normal'}: {balanceText || '0h'}
                                                                                                                    <span className="text-slate-400 font-normal">({impact.group})</span>
                                                                                                                </div>
                                                                                                            </div>
                                                                                                            {generalSettings.showConsecutiveDaysIndicator && (
                                                                                                                <ConsecutiveDaysIndicator className="ml-1 mr-0.5" streak={streak} />
                                                                                                            )}
                                                                                                            <button
                                                                                                                onClick={() => handleRemoveAllocation(alloc.id, stop.id)}
                                                                                                                className="absolute -top-1.5 -right-1.5 w-4 h-4 bg-red-500 text-white rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow-lg z-10"
                                                                                                            >
                                                                                                                <X size={10} />
                                                                                                            </button>
                                                                                                        </div>
                                                                                                    </div>
                                                                                                );
                                                                                            })}

                                                                                            <button
                                                                                                onClick={() => setSelectingCell({ stopId: stop.id, shiftId: shift.id, stationName: station.name, date })}
                                                                                                className="w-full min-h-[28px] border border-dashed border-slate-200 rounded-lg text-slate-300 hover:border-blue-400 hover:bg-blue-50 hover:text-blue-500 transition-all flex flex-col items-center justify-center gap-0.5 mt-0.5"
                                                                                                title="Adicionar funcionário"
                                                                                            >
                                                                                                <UserPlus size={12} />
                                                                                            </button>
                                                                                        </div>
                                                                                    );
                                                                                })
                                                                            ) : (
                                                                                <div className="flex-1 flex items-center justify-center p-2 opacity-20 bg-slate-50/10">
                                                                                    <span className="text-[9px] text-slate-300">-</span>
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                    </td>
                                                                );
                                                            })}
                                                        </tr>
                                                    ))
                                                )}
                                                {/* Espaçador entre paradas */}
                                                <tr className="h-4 bg-slate-50/50">
                                                    <td colSpan={daysToShow.length + 1} className="border-b border-slate-200"></td>
                                                </tr>
                                            </React.Fragment>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
            {/* Modal de Seleção de Funcionário */}
            {
                selectingCell && (
                    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
                        <div className="bg-white border border-slate-200 w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200 flex flex-col max-h-[80vh]">
                            <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                                <h3 className="font-bold flex items-center gap-2 text-slate-800">
                                    <Users size={18} className="text-blue-600" />
                                    Selecionar Funcionário
                                </h3>
                                <button onClick={() => setSelectingCell(null)} className="text-slate-400 hover:text-slate-600 transition-colors">
                                    <X size={20} />
                                </button>
                            </div>

                            <div className="p-4 bg-white">
                                <div className="relative">
                                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                                    <input
                                        autoFocus
                                        type="text"
                                        maxLength={100}
                                        placeholder="Buscar por nome ou matrícula..."
                                        className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-10 pr-4 py-2 text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all text-slate-700"
                                        value={searchTerm}
                                        onChange={(e) => setSearchTerm(e.target.value)}
                                    />
                                </div>
                            </div>

                            <div className="flex-1 overflow-y-auto p-2 space-y-4 custom-scrollbar bg-white">
                                {groupedFilteredEmployees.parada.length === 0 && groupedFilteredEmployees.apoio.length === 0 ? (
                                    <p className="text-center p-8 text-slate-400 text-sm italic">Nenhum funcionário encontrado.</p>
                                ) : (
                                    <>
                                        {groupedFilteredEmployees.parada.length > 0 && (
                                            <div>
                                                <h4 className="px-3 py-1 text-[10px] font-bold text-blue-600 uppercase tracking-widest bg-blue-50/50 rounded-md mb-2 flex items-center gap-2">
                                                    <div className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
                                                    Disponíveis em Parada
                                                </h4>
                                                <div className="space-y-1">
                                                    {groupedFilteredEmployees.parada.map(emp => (
                                                        <button
                                                            key={emp.id}
                                                            onClick={() => handleUpsertAllocation(selectingCell.stopId, selectingCell.shiftId, selectingCell.stationName, emp.id, selectingCell.date)}
                                                            disabled={isSaving}
                                                            className="w-full flex items-center gap-3 p-2 hover:bg-blue-50 rounded-xl transition-all group text-left border border-transparent hover:border-blue-100"
                                                        >
                                                            <div className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-xs font-bold overflow-hidden border border-slate-200">
                                                                <EmployeeAvatar
                                                                    photoUrl={emp.photoUrl}
                                                                    name={emp.shortName || emp.name}
                                                                    className="w-full h-full"
                                                                    grayscale={isEmployeeRetiredOnDate(emp, getTodayLocal())}
                                                                />
                                                            </div>
                                                            <div>
                                                                <div className="font-bold text-slate-700 group-hover:text-blue-600 transition-colors text-sm">{emp.shortName || emp.name}</div>
                                                                <div className="text-[10px] text-slate-500 font-medium">{emp.matricula}</div>
                                                            </div>
                                                            <div className="ml-auto opacity-0 group-hover:opacity-100 transition-opacity">
                                                                <UserPlus size={16} className="text-blue-500" />
                                                            </div>
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        {groupedFilteredEmployees.apoio.length > 0 && (
                                            <div>
                                                <h4 className="px-3 py-1 text-[10px] font-bold text-amber-600 uppercase tracking-widest bg-amber-50/50 rounded-md mb-2 flex items-center gap-2">
                                                    <div className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                                                    Empregados de Apoio
                                                </h4>
                                                <div className="space-y-1">
                                                    {groupedFilteredEmployees.apoio.map(emp => (
                                                        <button
                                                            key={emp.id}
                                                            onClick={() => handleUpsertAllocation(selectingCell.stopId, selectingCell.shiftId, selectingCell.stationName, emp.id, selectingCell.date)}
                                                            disabled={isSaving}
                                                            className="w-full flex items-center gap-3 p-2 hover:bg-amber-50 rounded-xl transition-all group text-left border border-transparent hover:border-amber-100"
                                                        >
                                                            <div className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-xs font-bold overflow-hidden border border-slate-200">
                                                                <EmployeeAvatar
                                                                    photoUrl={emp.photoUrl}
                                                                    name={emp.shortName || emp.name}
                                                                    className="w-full h-full"
                                                                    grayscale={isEmployeeRetiredOnDate(emp, getTodayLocal())}
                                                                />
                                                            </div>
                                                            <div>
                                                                <div className="font-bold text-slate-700 group-hover:text-amber-600 transition-colors text-sm">{emp.shortName || emp.name}</div>
                                                                <div className="text-[10px] text-slate-500 font-medium">{emp.matricula}</div>
                                                            </div>
                                                            <div className="ml-auto opacity-0 group-hover:opacity-100 transition-opacity">
                                                                <UserPlus size={16} className="text-amber-500" />
                                                            </div>
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>

                            <div className="p-4 border-t border-slate-100 bg-slate-50 text-center">
                                <button
                                    onClick={() => setSelectingCell(null)}
                                    className="text-xs text-slate-400 hover:text-slate-600 font-bold uppercase tracking-widest transition-colors"
                                >
                                    Cancelar
                                </button>
                            </div>
                        </div>
                    </div>
                )
            }

            {/* Modal de Disponibilidade para Parada */}
            {
                viewingAvailability && (
                    <StopAvailabilityModal
                        date={viewingAvailability}
                        employees={employees}
                        absenceTypes={absenceTypes}
                        currentSector={currentSector}
                        currentUser={currentUser}
                        onUpdateEmployees={onUpdateEmployees}
                        onClose={() => setViewingAvailability(null)}
                    />
                )
            }

            {/* Planilha de Transporte */}
            {
                viewingTransportDate && (
                    <StopTransportView
                        date={viewingTransportDate}
                        allocations={allocations}
                        employees={employees}
                        stops={stops}
                        shifts={stops.flatMap(s => (s.stages || []).flatMap(st => st.shifts || [])) as any}
                        onClose={() => setViewingTransportDate(null)}
                        onSaveAllocation={handleSaveTransportAllocation}
                        onUpdateEmployees={onUpdateEmployees}
                    />
                )
            }

            {/* Modal de Cadastro Completo de Apoio */}
            <SupportEmployeeModal
                isOpen={isSupportModalOpen}
                onClose={() => setIsSupportModalOpen(false)}
                currentSector={currentSector}
                onSave={handleSaveSupport}
            />

            {/* Modal de Recrutamento por Parada */}
            {recruitingStopId && (
                <StopRecruitmentModal
                    stop={stops.find(s => s.id === recruitingStopId)!}
                    stops={stops}
                    employees={employees}
                    absenceTypes={absenceTypes}
                    currentSector={currentSector}
                    currentUser={currentUser}
                    shiftCycles={shiftCycles}
                    stopAllocations={allocations}
                    onUpdateEmployees={onUpdateEmployees}
                    onClose={() => setRecruitingStopId(null)}
                />
            )}
        </div >
    );
};

// --- COMPONENTE DE RECRUTAMENTO ---

interface StopRecruitmentModalProps {
    stop: MaintenanceStop;
    stops: MaintenanceStop[];
    employees: Employee[];
    absenceTypes: AbsenceType[];
    currentSector: Sector;
    currentUser: SectorUser | null;
    shiftCycles: ShiftCycle[];
    stopAllocations: StopAllocation[];
    onUpdateEmployees: (newEmployeeList: Employee[]) => Promise<void>;
    onClose: () => void;
}

const StopRecruitmentModal: React.FC<StopRecruitmentModalProps> = ({
    stop,
    stops,
    employees,
    absenceTypes,
    currentSector,
    currentUser,
    shiftCycles,
    stopAllocations,
    onUpdateEmployees,
    onClose
}) => {
    const [searchTerm, setSearchTerm] = useState('');
    const [isAdding, setIsAdding] = useState(false);

    const toast = useToast();
    const confirm = useConfirm();

    const stopStart = stop.startDate;
    const stopEnd = useMemo(() => {
        const d = new Date(stop.startDate + 'T12:00:00');
        d.setDate(d.getDate() + stop.durationDays - 1);
        return toLocalISOString(d);
    }, [stop]);

    const formatDateBr = (dateStr: string) => {
        if (!dateStr) return '...';
        const [y, m, d] = dateStr.split('-');
        return `${d}/${m}/${y}`;
    };

    // Mapa para busca rápida de turnos de parada
    const stopShiftsMap = useMemo(() => {
        const map = new Map<string, { duration: number }>();
        stops.forEach(s => {
            s.stages?.forEach(stage => {
                stage.shifts?.forEach(shift => {
                    map.set(shift.id, { duration: shift.durationHours });
                });
            });
        });
        return map;
    }, [stops]);

    const calculateEmployeeImpact = (emp: Employee, dates?: string[]) => {
        let targetDates = dates;
        const periodStart = stopStart;
        const periodEnd = stopEnd;

        if (!targetDates) {
            targetDates = [];
            const start = new Date(stopStart + 'T12:00:00');
            const end = new Date(stopEnd + 'T12:00:00');
            const current = new Date(start);
            while (current <= end) {
                targetDates.push(toLocalISOString(current));
                current.setDate(current.getDate() + 1);
            }
        }

        let totalHours = 0;
        let days = 0;
        let allocatedHours = 0;
        let allocatedDaysCount = 0;
        const allocatedDates = new Set<string>();

        targetDates.forEach(dateStr => {
            const dateObj = new Date(dateStr + 'T12:00:00');

            // Buscar alocações apenas em paradas (conforme regra de negócio: se está na parada, está ausente no diário)
            const dayStopAllocs = stopAllocations.filter(a => a.employeeId === emp.id && a.date === dateStr);
            let dayStopHours = 0;

            if (dayStopAllocs.length > 0) {
                dayStopAllocs.forEach(alloc => {
                    const shiftInfo = stopShiftsMap.get(alloc.shiftId);
                    const duration = shiftInfo?.duration || 0;
                    dayStopHours += duration;
                    allocatedHours += duration;
                    allocatedDates.add(dateStr);
                });
            }

            const impact = calculateStopWorkImpact(emp, dateObj, dayStopHours, shiftCycles);
            totalHours += impact.expectedHours;
            if (impact.expectedHours > 0) days++;
        });

        allocatedDaysCount = allocatedDates.size;
        const currentGroup = getOriginalGroupOnDate(emp, new Date());
        return { totalHours, days, group: currentGroup, allocatedHours, allocatedDaysCount };
    };

    // Funcionários que já têm registros de parada que intersectam o período da parada
    const recruitedEmployees = useMemo(() => {
        const term = searchTerm.toLowerCase();
        return employees.filter(emp => {
            const hasRecruitment = (emp.history?.records || []).some(r =>
                r.type === 'AUSENCIA' &&
                (r.value === 'PARADA' || r.value === 'PARADA DE MANUTENÇÃO') &&
                r.startDate <= stopEnd &&
                (!r.endDate || r.endDate >= stopStart)
            );

            if (!hasRecruitment) return false;

            return (
                emp.name.toLowerCase().includes(term) ||
                (emp.shortName && emp.shortName.toLowerCase().includes(term)) ||
                emp.matricula.includes(term)
            );
        }).sort((a, b) => (a.shortName || a.name).localeCompare(b.shortName || b.name));
    }, [employees, stopStart, stopEnd, searchTerm]);

    // Candidatos (quem NÃO tem parada no período)
    const candidates = useMemo(() => {
        const term = searchTerm.toLowerCase();
        return employees.filter(emp => {
            const hasRecruitment = (emp.history?.records || []).some(r =>
                r.type === 'AUSENCIA' &&
                (r.value === 'PARADA' || r.value === 'PARADA DE MANUTENÇÃO') &&
                r.startDate <= stopEnd &&
                (!r.endDate || r.endDate >= stopStart)
            );

            if (hasRecruitment) return false;

            // Verificar se possui ausência que cobre TODO o período da parada
            const isFullyAbsent = (emp.history?.records || []).some(r => {
                const isAbsence = r.type === 'AUSENCIA' || ['FÉRIAS', 'LICENÇA MÉDICA', 'FALTA'].includes(r.type);
                const isNotParada = r.value !== 'PARADA' && r.value !== 'PARADA DE MANUTENÇÃO';
                if (!isAbsence || !isNotParada) return false;

                // Cobre todo o período?
                return r.startDate <= stopStart && (!r.endDate || r.endDate >= stopEnd);
            });

            if (isFullyAbsent) return false;

            // Não recrutar o "SISTEMA" ou aposentados
            if (emp.id.includes('00000000')) return false;

            return (
                emp.name.toLowerCase().includes(term) ||
                (emp.shortName && emp.shortName.toLowerCase().includes(term)) ||
                emp.matricula.includes(term)
            );
        }).sort((a, b) => (a.shortName || a.name).localeCompare(b.shortName || b.name));
    }, [employees, stopStart, stopEnd, searchTerm]);

    const handleRecruit = async (emp: Employee) => {
        const confirmed = await confirm({
            title: 'Confirmar Recrutamento',
            message: `Deseja recrutar ${emp.shortName || emp.name} para a parada "${stop.name}"?\nPeríodo: ${formatDateBr(stopStart)} até ${formatDateBr(stopEnd)}`,
            confirmLabel: 'Recrutar',
            cancelLabel: 'Cancelar'
        });

        if (confirmed) {
            const paradaTypeName = absenceTypes.find(a => a.name === 'PARADA')?.name || 'PARADA';

            const newRecord = {
                id: crypto.randomUUID(),
                sectorId: currentSector.id,
                type: 'AUSENCIA' as const,
                value: paradaTypeName,
                startDate: stopStart,
                endDate: stopEnd,
                comment: `Recrutado para: ${stop.name}`
            };

            const updatedEmployee = {
                ...emp,
                history: {
                    ...emp.history,
                    records: [...(emp.history?.records || []), newRecord]
                }
            };

            await onUpdateEmployees(employees.map(e => e.id === emp.id ? updatedEmployee : e));
            toast.success(`${emp.shortName || emp.name} recrutado!`);
        }
    };

    const handleRemoveRecruitment = async (emp: Employee, recordId: string) => {
        const confirmed = await confirm({
            title: 'Remover Registro de Parada',
            message: `Deseja remover este período de Parada de ${emp.shortName || emp.name}? Isso pode afetar alocações existentes.`,
            isDanger: true,
            confirmLabel: 'Remover',
            cancelLabel: 'Cancelar'
        });

        if (confirmed) {
            const updatedEmployee = {
                ...emp,
                history: {
                    ...emp.history,
                    records: (emp.history?.records || []).filter(r => r.id !== recordId)
                }
            };
            await onUpdateEmployees(employees.map(e => e.id === emp.id ? updatedEmployee : e));
            toast.success(`Registro removido para ${emp.shortName || emp.name}`);
        }
    };

    return (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
            <div className="bg-white w-full max-w-3xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in duration-200">
                <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                    <div>
                        <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                            <UserCheck className="text-blue-600" size={24} />
                            Recrutamento: {stop.name}
                        </h2>
                        <p className="text-sm text-slate-500 font-medium">
                            Período da Parada: {formatDateBr(stopStart)} - {formatDateBr(stopEnd)}
                        </p>
                    </div>
                    <button onClick={onClose} className="p-2 hover:bg-slate-200 rounded-full transition-colors text-slate-400 hover:text-slate-600">
                        <X size={24} />
                    </button>
                </div>

                <div className="p-4 border-b border-slate-100 flex items-center gap-4 bg-white sticky top-0 z-10">
                    <div className="relative flex-1">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                        <input
                            type="text"
                            placeholder="Buscar por nome ou matrícula..."
                            className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-4 py-2.5 text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                        />
                    </div>
                    <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                        <button
                            onClick={() => setIsAdding(false)}
                            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${!isAdding ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                        >
                            Já Recrutados ({recruitedEmployees.length})
                        </button>
                        <button
                            onClick={() => setIsAdding(true)}
                            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${isAdding ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                        >
                            Recrutar Novos ({candidates.length})
                        </button>
                    </div>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-2 custom-scrollbar">
                    {!isAdding && recruitedEmployees.length > 0 && (
                        <div className="px-2 py-1 mb-2">
                            <span className="text-[10px] font-bold text-blue-600 uppercase tracking-widest bg-blue-50 px-2 py-1 rounded">Funcionários Recrutados</span>
                        </div>
                    )}

                    {isAdding ? (
                        candidates.length === 0 ? (
                            <div className="text-center py-12 text-slate-400">
                                <Users size={48} className="mx-auto opacity-10 mb-4" />
                                <p className="font-medium">Nenhum candidato encontrado.</p>
                            </div>
                        ) : (
                            candidates.map(emp => {
                                const { totalHours, days, group, allocatedHours, allocatedDaysCount } = calculateEmployeeImpact(emp);
                                const balance = allocatedHours - totalHours;

                                // Buscar conflitos parciais de ausência
                                const partialAbsences = (emp.history?.records || []).filter(r => {
                                    const isAbsence = r.type === 'AUSENCIA' || ['FÉRIAS', 'LICENÇA MÉDICA', 'FALTA'].includes(r.type);
                                    const isNotParada = r.value !== 'PARADA' && r.value !== 'PARADA DE MANUTENÇÃO';
                                    if (!isAbsence || !isNotParada) return false;

                                    return r.startDate <= stopEnd && (!r.endDate || r.endDate >= stopStart);
                                });

                                return (
                                    <div key={emp.id} className="flex flex-col gap-2 p-3 bg-white border border-slate-200 rounded-xl hover:border-blue-200 hover:shadow-sm transition-all group">
                                        <div className="flex items-center gap-4">
                                            <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-sm font-bold overflow-hidden border border-slate-200">
                                                <EmployeeAvatar
                                                    photoUrl={emp.photoUrl}
                                                    name={emp.shortName || emp.name}
                                                    className="w-full h-full"
                                                />
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <div className="font-bold text-slate-800 text-sm">{emp.shortName || emp.name}</div>
                                                <div className="flex items-center gap-3 mt-0.5">
                                                    <div className="text-[10px] text-slate-500 font-medium bg-slate-50 px-1.5 py-0.5 rounded">MAT: {emp.matricula}</div>
                                                    <div className="text-[10px] text-slate-500 font-bold bg-slate-50 px-1.5 py-0.5 rounded border border-slate-100">GRUPO: {group}</div>
                                                    <div className="text-[10px] text-emerald-600 font-bold flex items-center gap-1">
                                                        <Clock size={10} />
                                                        Capacid. Escala: {totalHours}h ({days} dias)
                                                    </div>
                                                    {allocatedHours > 0 && (
                                                        <div className="text-[10px] text-blue-600 font-bold flex items-center gap-1">
                                                            <Layout size={10} />
                                                            Alocado: {allocatedHours}h ({allocatedDaysCount} dias)
                                                        </div>
                                                    )}
                                                    {balance > 0 && (
                                                        <div className="text-[10px] text-orange-600 font-bold flex items-center gap-1">
                                                            <PlusCircle size={10} />
                                                            Saldo: +{balance}h (HORAS EXTRAS)
                                                        </div>
                                                    )}
                                                    {balance < 0 && (
                                                        <div className="text-[10px] text-slate-500 font-bold flex items-center gap-1">
                                                            <MinusCircle size={10} />
                                                            Saldo: {balance}h (DEBITO DE HORAS)
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                            <button
                                                onClick={() => handleRecruit(emp)}
                                                className="flex items-center gap-2 px-3 py-1.5 bg-blue-50 text-blue-600 rounded-lg hover:bg-blue-600 hover:text-white transition-all text-xs font-bold"
                                            >
                                                <Plus size={14} />
                                                Recrutar
                                            </button>
                                        </div>

                                        {partialAbsences.length > 0 && (
                                            <div className="ml-14 flex flex-wrap gap-1">
                                                {partialAbsences.map(r => (
                                                    <div key={r.id} className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-amber-50 border border-amber-100 rounded text-[9px] font-bold text-amber-700">
                                                        <AlertCircle size={10} />
                                                        {r.value || r.type}: {formatDateBr(r.startDate)} a {formatDateBr(r.endDate || '')}
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                );
                            })
                        )
                    ) : (
                        recruitedEmployees.length === 0 ? (
                            <div className="text-center py-12 text-slate-400">
                                <UserCheck size={48} className="mx-auto opacity-10 mb-4" />
                                <p className="font-medium">Nenhum funcionário recrutado para esta parada.</p>
                            </div>
                        ) : (
                            recruitedEmployees.map(emp => {
                                const relevantRecords = (emp.history?.records || []).filter(r =>
                                    r.type === 'AUSENCIA' &&
                                    (r.value === 'PARADA' || r.value === 'PARADA DE MANUTENÇÃO') &&
                                    r.startDate <= stopEnd &&
                                    (!r.endDate || r.endDate >= stopStart)
                                );

                                // Coletar todas as datas únicas de recrutamento dentro do período desta parada
                                const recruitedDates = new Set<string>();
                                relevantRecords.forEach(r => {
                                    const rStart = r.startDate > stopStart ? r.startDate : stopStart;
                                    const rEnd = (r.endDate && r.endDate < stopEnd) ? r.endDate : stopEnd;

                                    const current = new Date(rStart + 'T12:00:00');
                                    const end = new Date(rEnd + 'T12:00:00');
                                    while (current <= end) {
                                        recruitedDates.add(toLocalISOString(current));
                                        current.setDate(current.getDate() + 1);
                                    }
                                });

                                const { totalHours, days, group, allocatedHours, allocatedDaysCount } = calculateEmployeeImpact(emp, Array.from(recruitedDates));
                                const balance = allocatedHours - totalHours;

                                return (
                                    <div key={emp.id} className="flex flex-col gap-2 p-3 bg-white border border-slate-200 rounded-xl hover:border-blue-200 hover:shadow-sm transition-all group">
                                        <div className="flex items-center gap-4">
                                            <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-sm font-bold overflow-hidden border border-slate-200">
                                                <EmployeeAvatar
                                                    photoUrl={emp.photoUrl}
                                                    name={emp.shortName || emp.name}
                                                    className="w-full h-full"
                                                />
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <div className="font-bold text-slate-800 text-sm">{emp.shortName || emp.name}</div>
                                                <div className="flex items-center gap-3 mt-0.5">
                                                    <div className="text-[10px] text-slate-500 font-bold bg-slate-50 px-1.5 py-0.5 rounded border border-slate-100">GRUPO: {group}</div>
                                                    <div className="text-[10px] text-emerald-600 font-bold flex items-center gap-1">
                                                        <Clock size={10} />
                                                        Capacid. Escala: {totalHours}h ({days} dias)
                                                    </div>
                                                    {allocatedHours > 0 && (
                                                        <div className="text-[10px] text-blue-600 font-bold flex items-center gap-1">
                                                            <Layout size={10} />
                                                            Alocado: {allocatedHours}h ({allocatedDaysCount} dias)
                                                        </div>
                                                    )}
                                                    {balance > 0 && (
                                                        <div className="text-[10px] text-orange-600 font-bold flex items-center gap-1">
                                                            <PlusCircle size={10} />
                                                            Saldo: +{balance}h (HORAS EXTRAS)
                                                        </div>
                                                    )}
                                                    {balance < 0 && (
                                                        <div className="text-[10px] text-slate-500 font-bold flex items-center gap-1">
                                                            <MinusCircle size={10} />
                                                            Saldo: {balance}h (DEBITO DE HORAS)
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        <div className="ml-14 space-y-1">
                                            {relevantRecords.map(record => (
                                                <div key={record.id} className="flex items-center justify-between text-[11px] bg-slate-50/80 p-2 rounded-lg border border-slate-100/50">
                                                    <div className="flex items-center gap-2 text-slate-600 font-medium">
                                                        <CalendarDays size={12} className="text-blue-500" />
                                                        <span>{formatDateBr(record.startDate)} até {formatDateBr(record.endDate || '')}</span>
                                                    </div>
                                                    <button
                                                        onClick={() => handleRemoveRecruitment(emp, record.id)}
                                                        className="text-slate-400 hover:text-red-500 transition-colors p-1"
                                                        title="Remover este período"
                                                    >
                                                        <X size={14} />
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                );
                            })
                        )
                    )}
                </div>

                <div className="p-4 border-t border-slate-100 bg-slate-50 text-right">
                    <button
                        onClick={onClose}
                        className="px-6 py-2 bg-slate-800 text-white rounded-xl font-bold text-sm hover:bg-slate-700 transition-all shadow-md"
                    >
                        Fechar
                    </button>
                </div>
            </div>
        </div>
    );
};

export default StopScheduleView;
