
import React, { useMemo, useState, useEffect, useCallback } from 'react';
import EmployeeAvatar from './EmployeeAvatar';
import EmployeeIdentifiers from './EmployeeIdentifiers';
import ReinforcementOpportunityPush from './PushAdmin/ReinforcementOpportunityPush';
import { Employee, EmployeeRecord, ShiftConfig, DailyAllocation, StopAllocation, ShiftCycle, WorkStation, WorkStationWithConfig, GeneralSettings, User, UserRole, SectorUser, ReinforcementJustification, WorkStationConfig, MaintenanceStop, AbsenceType } from '../types';
import { X, Check, UserPlus, ArrowLeftRight, FileText, User as UserIcon, Lightbulb, Unlock, Lock, Trash2, AlertTriangle, GraduationCap, Edit2, Plus, ChevronDown, ChevronUp, CalendarOff, CalendarRange } from 'lucide-react';
import { supabase } from '../supabase';
import {
    calculateShiftGroup,
    isEmployeeAvailableForGroup,
    getEmployeeStatusOnDate,
    getUsefulReinforcementSkills,
    getEffectiveGroupOnDate,
    isEmployeeAbsentOnDate,
    getOriginalGroupOnDate,
    checkConsecutiveWorkDays,
    calculateMonthReinforcementHours,
    isIntervalGreaterThan11Hours,
    isEmployeeRetiredOnDate,
    getPhttVigente,
    getPhtVigente
} from '../utils/scheduleUtils';
import { autoAllocateShift } from '../utils/autoAllocation';
import { getBrazilianHoliday, getTodayLocal, isNonWorkingDay, isDateInRange, toLocalISOString } from '../utils/dateUtils';
import { getShiftCycleAt } from '../utils/shiftConfigUtils';
import { calculateTrainingProgress, mesclarAlocacoesDeTreinamento } from '../utils/trainingUtils';
import { useTrainingAllocations, inicioDoTreinamentoMaisAntigo } from '../hooks/useTrainingAllocations';
import { isTeamExclusivelyInexperiencedAfterChange } from '../utils/validationUtils';

import { useConfirm } from './ConfirmProvider';
import { SYSTEM_IDS, getSectorSystemIds } from '../data';
import { hasPermission, Permission } from '../utils/permissions';
import { carimbarAutorizacao, excecoesPorMudancaDeRegistros, excessoDeHorasExtras } from '../utils/laborCompliance';
import { confirmarExcecoesDeRegistro, confirmarHorasExtrasDoReforco } from '../utils/laborComplianceConfirm';

interface AllocationModalProps {
    /** Setor da alocação — usado pela divulgação de oportunidade de reforço. */
    sectorId?: string;
    sectorSlug?: string;
    /** true quando o usuário tem MANAGE_SCHEDULE (mesma permissão exigida no servidor). */
    canManageSchedule?: boolean;
    isOpen: boolean;
    onClose: () => void;
    selectedCell: { date: string, shiftId: string, stationId: string, stationName: string, rowIndex: number, type: 'SHIFT' | 'ADM', employeeId?: string } | null;
    employees: Employee[];
    shifts: ShiftConfig[];
    allocations: DailyAllocation[];
    stopAllocations: StopAllocation[];
    shiftCycles?: ShiftCycle[];
    onAllocate: (employeeId: string, status: 'NORMAL' | 'EXTRA' | 'PERMUTA' | 'ABSENT' | 'OFF', details?: any) => void;
    onRemoveAllocation: () => void;
    onOpenHistory?: (employeeId: string, date?: string, initialRecordType?: string) => void;
    onOpenReport?: (employeeId: string) => void;
    /** `false` = recusado (ex.: 7º dia sem autorização); nada foi gravado. */
    onCreateReforco?: (employeeId: string, date: string, details: any, stationId?: string) => Promise<boolean | void>;
    onCreatePermuta?: (employeeId: string, date: string, details: any, originEmployeeId: string, shouldAllocate?: boolean, positionIndex?: number) => Promise<boolean | void>;
    workStations?: WorkStationWithConfig[];
    adminStations?: WorkStationWithConfig[];
    isReleased?: boolean;
    isManualRelease?: boolean;
    onToggleRelease?: (date: string, shiftId: string) => void;
    onDeleteRecord?: (employeeId: string, recordId: string) => void;
    onAutoAllocate?: (date: Date, shiftId: string) => Promise<void | false>;
    generalSettings: GeneralSettings;
    currentUser: SectorUser | null;
    workStationConfigs?: WorkStationConfig[];
    maintenanceStops?: MaintenanceStop[];
    reinforcementJustifications: ReinforcementJustification[];
    extraHolidays?: { day: number; month: number; name: string }[];
    /** Para a conferência de 7º dia/interstício ao editar o reforço (mesma da sanitização). */
    absenceTypes?: AbsenceType[];
    /**
     * Pedido de permuta em análise: abre direto no painel de Permuta com este
     * colega no topo e em destaque. Confirmar a permuta com ele aprova o pedido
     * (quem fecha o pedido é a DailySchedule, no onCreatePermuta).
     */
    permutaSugeridaId?: string;
}

/**
 * Modal de Alocação: O coração da gestão diária.
 * Permite alocar funcionários em postos, gerenciar reforços, permutas e visualizar status.
 */
const AllocationModal: React.FC<AllocationModalProps> = ({
    sectorId, sectorSlug, canManageSchedule,
    isOpen, onClose, selectedCell, employees, shifts, allocations, stopAllocations = [], shiftCycles = [], onAllocate, onRemoveAllocation, onOpenHistory, onOpenReport, onCreateReforco, onCreatePermuta, workStations = [], adminStations = [], isReleased, isManualRelease, onToggleRelease, onDeleteRecord, onAutoAllocate, generalSettings, currentUser, workStationConfigs = [], maintenanceStops = [], reinforcementJustifications = [],
    extraHolidays,
    absenceTypes = [],
    permutaSugeridaId
}) => {
    // Se o modal estiver fechado ou os dados da célula estiverem faltando, não renderiza nada
    if (!isOpen || !selectedCell) return null;

    // Data alvo da alocação (garantindo o fuso horário local)
    const targetDate = useMemo(() => selectedCell ? new Date(selectedCell.date + 'T00:00:00') : new Date(), [selectedCell]);

    // Combina postos de turno e administrativos para buscas rápidas
    const allStations = useMemo(() => [...workStations, ...adminStations], [workStations, adminStations]);
    // Progresso do treinamento sobre o histórico inteiro, não só a janela de
    // ±45 dias da escala (que deixava de fora o começo de um treinamento longo).
    const inicioDosTreinamentos = useMemo(() => inicioDoTreinamentoMaisAntigo(employees), [employees]);
    const { data: historicoTreinamento } = useTrainingAllocations((sectorId && (selectedCell.stationId === getSectorSystemIds(sectorId).STATION_TRAINING || selectedCell.stationId === getSectorSystemIds(sectorId).STATION_ADM_TRAINING)) ? sectorId : undefined, inicioDosTreinamentos);
    const alocacoesDeTreinamento = useMemo(
        () => mesclarAlocacoesDeTreinamento(historicoTreinamento, allocations),
        [historicoTreinamento, allocations],
    );

    // Validação de limite futuro para criação de eventos (reforços/permutas)
    const maxDaysFuture = generalSettings.max_days_future_reinforcement || 30;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const isDateBeyondLimit = useMemo(() => {
        if (!selectedCell) return false;
        // Gerentes e administradores podem inserir reforços/permutas sem restrição de data futura
        if (currentUser && (currentUser.role === UserRole.GERENTE || currentUser.role === UserRole.ADMIN)) return false;
        const maxAllowedDate = new Date(today);
        maxAllowedDate.setDate(maxAllowedDate.getDate() + maxDaysFuture);
        return targetDate > maxAllowedDate;
    }, [targetDate, today, maxDaysFuture, selectedCell, currentUser]);

    // Estados para controlar a exibição dos painéis de Reforço e Permuta
    const [showReforco, setShowReforco] = useState(false);
    const [showPermuta, setShowPermuta] = useState(false);
    const [isUnpaidReinforcement, setIsUnpaidReinforcement] = useState(false);
    const [isReinforcementDetailsExpanded, setIsReinforcementDetailsExpanded] = useState(true);

    // Estados para os filtros de reforço - Todos marcados por padrão
    const [filterKnowsUseful, setFilterKnowsUseful] = useState(true);
    const [filterDoubleShift, setFilterDoubleShift] = useState(true);
    const [filterOvertimeLimit, setFilterOvertimeLimit] = useState(true);

    /**
     * Mapa de horas extras mensais para cada funcionário.
     */
    const overtimeHoursMap = useMemo(() => {
        if (!selectedCell) return {};
        const date = new Date(selectedCell.date + 'T00:00:00');
        const currentMonth = date.getMonth();
        const currentYear = date.getFullYear();

        const map: Record<string, number> = {};
        employees.forEach(emp => {
            map[emp.id] = calculateMonthReinforcementHours(
                (emp.history?.records || []),
                shifts,
                currentMonth,
                currentYear,
                generalSettings.admin_reinforcement_hours_default || 8,
                allocations,
                reinforcementJustifications,
                emp.sectorId,
                emp.id,
                stopAllocations,
                shiftCycles,
                emp,
                maintenanceStops
            );
        });
        return map;
    }, [employees, selectedCell, generalSettings, shifts, allocations, reinforcementJustifications, stopAllocations, shiftCycles, maintenanceStops]);

    useEffect(() => {
        if (isOpen) {
            setIsUnpaidReinforcement(false);
            setIsReinforcementDetailsExpanded(true);
        }
    }, [isOpen]);

    // Efeito para inicializar o estado do modal com base na célula selecionada
    useEffect(() => {
        if (isOpen && selectedCell) {
            // Se clicou em "Disponíveis", verifica se já é um reforço existente
            if (selectedCell.stationId === 'AVAILABLE') {
                if (!selectedCell.employeeId) {
                    setShowReforco(true);
                } else {
                    const emp = employees.find(e => e.id === selectedCell.employeeId);
                    const contextGroup = selectedCell.type === 'ADM' ? 'ADM' : calculateShiftGroup(targetDate, selectedCell.shiftId, false, shiftCycles);
                    const isRef = emp ? (emp.history?.records || []).some(r => {
                        if (r.type !== 'REFORCO' || r.startDate !== selectedCell.date) return false;
                        try {
                            const d = r.details ? JSON.parse(r.details) : { group: '' };
                            const originalGroup = getOriginalGroupOnDate(emp, targetDate);
                            return d.group === contextGroup && originalGroup !== contextGroup;
                        } catch (e) { return false; }
                    }) : false;
                    setShowReforco(isRef);
                }
            } else if (selectedCell.type === 'ADM' && !selectedCell.employeeId) {
                // Postos ADM vazios abrem por padrão no modo reforço, exceto Treinamento (não-ADM) que usa lógica normal
                const sectorId = employees[0]?.sectorId || '1';
                const sIds = getSectorSystemIds(sectorId);

                if (selectedCell.stationId === sIds.STATION_TRAINING) {
                    setShowReforco(false); // Começa mostrando os empregados disponíveis
                } else if (selectedCell.stationId === sIds.STATION_ADM_TRAINING) {
                    setShowReforco(false); // Começa mostrando os empregados disponíveis (extras)
                } else {
                    setShowReforco(true);
                }
            } else {
                setShowReforco(false);
            }
        } else if (!isOpen) {
            // Limpa estados ao fechar
            setShowReforco(false);
            setShowPermuta(false);
            setIsEditingExistingReforco(false);
        }
    }, [isOpen, selectedCell, employees, targetDate, shiftCycles]);

    // Pedido de permuta em análise: já abre no painel de Permuta.
    useEffect(() => {
        if (isOpen && permutaSugeridaId) {
            setShowReforco(false);
            setShowPermuta(true);
        }
    }, [isOpen, permutaSugeridaId, selectedCell]);

    const confirm = useConfirm();
    const [isEditingExistingReforco, setIsEditingExistingReforco] = useState(false);
    // Tipo escolhido na edição do reforço existente: REFORCO (remunerado, conta HE)
    // ou PERMUTA (não remunerado). Trocar converte o registro ao salvar.
    const [editReforcoUnpaid, setEditReforcoUnpaid] = useState(false);

    // Verifica se o usuário pode editar/excluir reforços na data selecionada.
    // Se a data cair dentro da metade do período de liberação automática,
    // apenas quem tem MANAGE_HALF_PERIOD_RECORDS pode agir.
    const canEditReforcoOnDate = useMemo(() => {
        if (!currentUser) return false;
        const autoReleaseDays = generalSettings.autoReleaseReinforcementDays || 0;
        const halfPeriodDays = autoReleaseDays > 0 ? Math.floor(autoReleaseDays / 2) : 0;
        if (halfPeriodDays <= 0) return true;
        const todayDate = new Date();
        todayDate.setHours(0, 0, 0, 0);
        const target = new Date(selectedCell.date + 'T00:00:00');
        target.setHours(0, 0, 0, 0);
        const diffDays = Math.ceil((target.getTime() - todayDate.getTime()) / (1000 * 60 * 60 * 24));
        if (diffDays >= 0 && diffDays <= halfPeriodDays) {
            const sectorId = employees[0]?.sectorId || '1';
            return hasPermission(currentUser.role, Permission.MANAGE_HALF_PERIOD_RECORDS, sectorId);
        }
        return true;
    }, [currentUser, generalSettings.autoReleaseReinforcementDays, selectedCell.date, employees]);

    // Informações sobre a restrição para exibir aviso quando edição for bloqueada.
    const reforcoRestrictionInfo = useMemo(() => {
        const autoReleaseDays = generalSettings.autoReleaseReinforcementDays || 0;
        const halfPeriodDays = autoReleaseDays > 0 ? Math.floor(autoReleaseDays / 2) : 0;
        if (halfPeriodDays <= 0) return null;
        const sectorId = employees[0]?.sectorId || '1';
        const rolesInOrder: { role: UserRole; label: string }[] = [
            { role: UserRole.SUPERVISOR, label: 'Supervisor' },
            { role: UserRole.COORDENADOR, label: 'Coordenador' },
            { role: UserRole.GERENTE, label: 'Gerente' },
            { role: UserRole.ADMIN, label: 'Administrador' },
        ];
        const minRole = rolesInOrder.find(r => hasPermission(r.role, Permission.MANAGE_HALF_PERIOD_RECORDS, sectorId));
        return { halfPeriodDays, minRoleLabel: minRole?.label || 'Gerente' };
    }, [generalSettings.autoReleaseReinforcementDays, employees]);

    /**
     * Valida se a alocação resultará em uma equipe sem veteranos no posto.
     * Retorna true se puder prosseguir, false se for bloqueado.
     */
    const validateExperienceConstraint = async (candidateEmployeeId: string) => {
        // Ignorar se não for um posto real (SHIFT ou ADM real)
        const sectorId = employees[0]?.sectorId || '1';
        const systemIds = getSectorSystemIds(sectorId);
        if (selectedCell.stationId === 'AVAILABLE' || selectedCell.stationId === systemIds.STATION_TRAINING || selectedCell.stationId === systemIds.STATION_ADM_TRAINING || selectedCell.stationId === systemIds.STATION_EXTRAS) return true;

        const station = allStations.find(s => s.id === selectedCell.stationId);
        if (!station) return true;

        // A exigência de experiência (e se ela existe) é decidida pela versão da
        // configuração vigente na data, dentro de isTeamExclusivelyInexperiencedAfterChange.
        const candidateEmp = employees.find(e => e.id === candidateEmployeeId);
        if (!candidateEmp) return false;

        const isCritical = isTeamExclusivelyInexperiencedAfterChange({
            candidateEmployee: candidateEmp,
            station,
            dateStr: selectedCell.date,
            shiftId: selectedCell.shiftId,
            allocations,
            employees,
            workStationConfigs,
            replacedEmployeeId: selectedCell.employeeId,
        });

        if (isCritical) {
            const isManager = currentUser?.role === UserRole.ADMIN || currentUser?.role === UserRole.GERENTE;
            if (!isManager) {
                await confirm({
                    message: `Bloqueio: O posto "${station.name}" não pode ficar sem ninguém com Visão Sistêmica (VS) ou Plena (VP). Apenas Gerentes podem autorizar esta configuração.`,
                    confirmOnly: true,
                    confirmLabel: 'Entendi',
                    isDanger: true
                });
                return false;
            } else {
                const proceed = await confirm({
                    message: `Atenção: A equipe alocada no posto "${station.name}" ficará sem ninguém com Visão Sistêmica (VS) ou Plena (VP). Deseja autorizar esta configuração de risco?`,
                    confirmLabel: 'Autorizar',
                    cancelLabel: 'Cancelar',
                    isDanger: true
                });
                return proceed;
            }
        }

        return true;
    };

    /**
     * Alterna a visualização do painel de Reforço.
     */
    const handleOpenExtra = () => {
        if (!showReforco) {
            setIsReinforcementDetailsExpanded(true);
        }
        setShowReforco(!showReforco);
        setShowPermuta(false);
    };

    // IDs de sistema (ex: funcionário 'SYSTEM') para o setor atual
    const sectorSystemIds = useMemo(() => {
        const sId = employees[0]?.sectorId || '1';
        return getSectorSystemIds(sId);
    }, [employees]);

    /**
     * Alterna a visualização do painel de Permuta.
     */
    const handleOpenPermuta = (employeeId: string) => {
        setShowPermuta(!showPermuta);
        setShowReforco(false);
    };

    // Ciclo de turno vigente na data selecionada
    const currentCycle = useMemo(() => {
        if (!shiftCycles || shiftCycles.length === 0) return null;
        return getShiftCycleAt(shiftCycles, selectedCell.date);
    }, [shiftCycles, selectedCell.date]);

    // Grupo de turno que deveria estar trabalhando originalmente nesta data/turno
    const shiftGroup = calculateShiftGroup(targetDate, selectedCell.shiftId, false, shiftCycles);

    // Verifica se este turno é um turno de reforço (ex: turno extra de parada)
    const reinforcementGroup = calculateShiftGroup(targetDate, selectedCell.shiftId, true, shiftCycles);
    const isReinforcementShift = reinforcementGroup !== '??' && reinforcementGroup !== '-';

    // 1. Identifica o funcionário que já está alocado nesta célula
    const currentOccupant = useMemo(() =>
        selectedCell.employeeId ? employees.find(e => e.id === selectedCell.employeeId) : null
        , [selectedCell.employeeId, employees]);

    const isTrainingStation = useMemo(() => {
        if (!selectedCell || !sectorSystemIds) return false;
        return selectedCell.stationId === sectorSystemIds.STATION_TRAINING ||
            selectedCell.stationId === sectorSystemIds.STATION_ADM_TRAINING;
    }, [selectedCell, sectorSystemIds]);

    const currentOccupantTrainingProgress = useMemo(() => {
        if (!currentOccupant || !isTrainingStation) return null;
        const progress = calculateTrainingProgress(currentOccupant, alocacoesDeTreinamento, shifts, allStations, selectedCell.date, generalSettings?.admin_reinforcement_hours_default || 8);
        if (progress.length > 0) {
            const active = progress.find(p => p.isActive) || progress[0];
            return { completed: active.hoursCompleted, total: active.totalHours };
        }
        return null;
    }, [currentOccupant, isTrainingStation, allocations, shifts, allStations, selectedCell, generalSettings, alocacoesDeTreinamento]);

    const currentAllocation = useMemo(() => {
        if (!selectedCell || !selectedCell.employeeId) return null;
        return allocations.find(a =>
            a.date === selectedCell.date &&
            a.shiftId === selectedCell.shiftId &&
            a.stationId === selectedCell.stationId &&
            a.employeeId === selectedCell.employeeId
        ) || null;
    }, [allocations, selectedCell]);

    const [allocationComment, setAllocationComment] = useState('');
    const [overtimeHours, setOvertimeHours] = useState<number>(0);
    const [debtHours, setDebtHours] = useState<number>(0);

    useEffect(() => {
        if (currentAllocation && currentAllocation.details) {
            setAllocationComment(currentAllocation.details.comment || '');
            setOvertimeHours(currentAllocation.details.overtimeHours || 0);
            setDebtHours(currentAllocation.details.debtHours || 0);
        } else {
            setAllocationComment('');
            setOvertimeHours(0);
            setDebtHours(0);
        }
    }, [currentAllocation]);

    // Verifica se os valores foram modificados (para habilitar o botão de salvar)
    const isAllocationModified = useMemo(() => {
        if (!currentAllocation) return false;
        const details = currentAllocation.details || {};
        return (
            allocationComment !== (details.comment || '') ||
            overtimeHours !== (details.overtimeHours || 0) ||
            debtHours !== (details.debtHours || 0)
        );
    }, [currentAllocation, allocationComment, overtimeHours, debtHours]);

    // Grupo do contexto desta célula (ADM ou o grupo escalado no turno)
    const cellContextGroup = selectedCell.type === 'ADM' ? 'ADM' : shiftGroup;

    // Verifica se um registro de reforço pertence a ESTA célula (mesma data e mesmo grupo).
    // Escopar por grupo é essencial: um empregado pode ter reforço/permuta em um turno
    // e continuar sendo o ocupante original de outro turno no mesmo dia.
    const isReforcoInThisCell = useCallback((r: EmployeeRecord) => {
        if (r.type !== 'REFORCO' || r.startDate !== selectedCell.date) return false;
        try {
            const d = r.details ? JSON.parse(r.details) : {};
            return d.group === cellContextGroup;
        } catch (e) { return false; }
    }, [selectedCell.date, cellContextGroup]);

    // Verifica se o ocupante atual está lá por motivo de permuta
    const currentOccupantHasPermuta = useMemo(() => {
        if (!currentOccupant) return false;
        return currentOccupant.history.records.some(r => r.value === 'PERMUTA' && isReforcoInThisCell(r));
    }, [currentOccupant, isReforcoInThisCell]);

    // Reforço do ocupante atual nesta mesma célula (bloqueia nova permuta a partir dela)
    const currentOccupantHasReforcoInCell = useMemo(() => {
        if (!currentOccupant) return false;
        return currentOccupant.history.records.some(isReforcoInThisCell);
    }, [currentOccupant, isReforcoInThisCell]);

    // Registro de reforço ativo para o ocupante atual (se houver)
    const currentOccupantReforcoRecord = useMemo(() => {
        if (!currentOccupant) return null;
        return currentOccupant.history.records.find(r => {
            if (r.type !== 'REFORCO' || r.startDate !== selectedCell.date) return false;
            try {
                const d = r.details ? JSON.parse(r.details) : { group: '' };
                const contextGroup = selectedCell.type === 'ADM' ? 'ADM' : shiftGroup;
                const originalGroup = getOriginalGroupOnDate(currentOccupant, targetDate);
                return d.group === contextGroup && originalGroup !== contextGroup;
            } catch (e) { return false; }
        }) || null;
    }, [currentOccupant, selectedCell.date, selectedCell.type, shiftGroup, targetDate]);

    // 2. Lógica para identificar quem deveria estar no posto ADM (baseado em PHT/PHTT)
    let admOccupant: Employee | null = null;
    if (selectedCell.type === 'ADM') {
        if (currentOccupant) {
            admOccupant = currentOccupant;
        } else {
            admOccupant = employees.find(emp => {
                const dateStr = selectedCell.date;
                const isInactiveDay = isNonWorkingDay(targetDate, extraHolidays);

                // Verifica se há um reforço manual para este posto ADM
                const reforcoRecord = (emp.history?.records || []).find(r => r.type === 'REFORCO' && r.startDate === dateStr);
                if (reforcoRecord) {
                    if (reforcoRecord.details) {
                        try {
                            const d = JSON.parse(reforcoRecord.details);
                            if (d.group === 'ADM' && (d.admStationId === selectedCell.stationId || d.admStationId === selectedCell.stationName)) return true;
                        } catch (e) { }
                    }
                    return false;
                }

                if (isInactiveDay) return false;

                // Verifica o regime de trabalho (PHT/PHTT) do funcionário
                const phttRecord = getPhttVigente(emp.history?.records, dateStr);
                const phtRecord = getPhtVigente(emp.history?.records, dateStr);

                if (phttRecord && phttRecord.value === 'ADM' && phttRecord.details) {
                    try {
                        const d = JSON.parse(phttRecord.details);
                        return d.admStationId === selectedCell.stationId || d.admStationId === selectedCell.stationName;
                    } catch (e) { return false; }
                }
                if (!phttRecord && phtRecord && phtRecord.value === 'ADM' && phtRecord.details) {
                    try {
                        const d = JSON.parse(phtRecord.details);
                        return d.admStationId === selectedCell.stationId || d.admStationId === selectedCell.stationName;
                    } catch (e) { return false; }
                }
                return false;
            }) || null;
        }
    }

    /**
     * Calcula sugestões de reforço baseadas nas competências úteis para o turno.
     * Analisa quais postos estão vazios e quais funcionários têm as habilidades necessárias.
     */
    const reinforcementSuggestions = useMemo(() => {
        if (selectedCell.type !== 'SHIFT' || workStations.length === 0) return [];

        // 1. Identifica funcionários do grupo que estão disponíveis mas não alocados
        // Excluir empregados alocados no posto SUPERVISOR: não podem sair do posto
        const supervisorStationForModal = workStations.find(ws => ws.name.toUpperCase() === 'SUPERVISOR');
        const supervisorEmpIdsForModal = new Set(
            supervisorStationForModal
                ? allocations
                    .filter(a =>
                        a.date === selectedCell.date &&
                        a.shiftId === selectedCell.shiftId &&
                        a.stationId === supervisorStationForModal.id
                    )
                    .map(a => a.employeeId)
                : []
        );

        const availableGroupEmployees = employees.filter(emp => {
            if (emp.isSupport) return false;

            // Empregado alocado como SUPERVISOR não pode ser considerado para outros postos
            if (supervisorEmpIdsForModal.has(emp.id)) return false;

            const isAllocatedToTraining = allocations.some(a =>
                a.date === selectedCell.date &&
                a.shiftId === selectedCell.shiftId &&
                a.employeeId === emp.id &&
                (a.stationId === sectorSystemIds?.STATION_TRAINING || a.stationId === sectorSystemIds?.STATION_ADM_TRAINING)
            );

            if (isAllocatedToTraining) return false;

            const isAllocatedToExtras = allocations.some(a =>
                a.date === selectedCell.date &&
                a.shiftId === selectedCell.shiftId &&
                a.employeeId === emp.id &&
                a.stationId === sectorSystemIds?.STATION_EXTRAS
            );

            if (isAllocatedToExtras) return false;

            const empGroup = getEffectiveGroupOnDate(emp, targetDate, selectedCell.shiftId);
            const isAvailable = isEmployeeAvailableForGroup(emp, targetDate, shiftGroup, selectedCell.shiftId, shiftCycles, shifts);

            // Considera funcionários em treinamento como parte do grupo original para simulação
            const hasTrainingReinforcement = (emp.history?.records || []).some(r => {
                if (r.type !== 'REFORCO' || r.startDate !== selectedCell.date) return false;
                let details: any = null;
                try { details = r.details ? JSON.parse(r.details) : null; } catch (e) { }
                const justificationId = details?.justification_id;
                const reason = reinforcementJustifications.find(j => j.id === justificationId)?.reason || r.comment || '';
                return reason.toLowerCase().includes('treinamento');
            });

            if (hasTrainingReinforcement && !isAllocatedToTraining) {
                const originalGroup = getOriginalGroupOnDate(emp, targetDate);
                return originalGroup === shiftGroup && !isEmployeeAbsentOnDate(emp, targetDate, shiftCycles, shifts);
            }

            return empGroup === shiftGroup && isAvailable;
        }).map(emp => {
            // Remove temporariamente o status de trainee para simulação de preenchimento de postos
            const isAllocatedToTraining = allocations.some(a =>
                a.date === selectedCell.date &&
                a.shiftId === selectedCell.shiftId &&
                a.employeeId === emp.id &&
                (a.stationId === sectorSystemIds?.STATION_TRAINING || a.stationId === sectorSystemIds?.STATION_ADM_TRAINING)
            );

            if (!isAllocatedToTraining) {
                return {
                    ...emp,
                    history: {
                        ...emp.history,
                        records: (emp.history?.records || []).filter(r => r.type !== 'TREINAMENTO' && r.type !== 'REFORCO')
                    }
                };
            }
            return emp;
        });

        // 2. Simula a alocação automática para identificar quais postos ficariam vazios
        // Pre-seed com as alocações reais do SUPERVISOR para que ele não seja movido
        const supervisorSeedAllocsForModal = supervisorStationForModal
            ? allocations.filter(a =>
                a.date === selectedCell.date &&
                a.shiftId === selectedCell.shiftId &&
                a.stationId === supervisorStationForModal.id
              )
            : [];

        const virtualAllocations = autoAllocateShift(
            targetDate,
            selectedCell.shiftId,
            availableGroupEmployees,
            workStations,
            [...allocations, ...supervisorSeedAllocsForModal],
            shiftCycles
        );

        const combinedAllocations = [...allocations, ...virtualAllocations];

        // 3. Identifica as vagas reais (onde o mínimo de operadores não foi atingido)
        // O posto SUPERVISOR é ignorado se já tiver pelo menos 1 alocado
        const vacancies = workStations.filter(ws => {
            if (supervisorStationForModal && ws.id === supervisorStationForModal.id && supervisorSeedAllocsForModal.length > 0) {
                return false; // Supervisor já está coberto
            }
            const count = combinedAllocations.filter(a =>
                a.date === selectedCell.date &&
                a.shiftId === selectedCell.shiftId &&
                a.stationId === ws.id
            ).length;
            return count < (ws.minOperators || 1);
        });

        // Se o grupo já está completo, não sugere reforços por competência
        if (vacancies.length === 0) return [];

        // 4. Mapeia quais competências seriam úteis para preencher essas vagas
        // Excluir supervisor das alocações e empregados para não aparecer na cadeia de dependências
        const targetIds = vacancies.map(v => v.id);
        const combinedAllocsWithoutSupervisor = combinedAllocations.filter(a =>
            !supervisorStationForModal || a.stationId !== supervisorStationForModal.id
        );
        const employeesWithoutSupervisor = employees.filter(emp => !supervisorEmpIdsForModal.has(emp.id));

        const suggestions = getUsefulReinforcementSkills(
            targetIds,
            selectedCell.date,
            selectedCell.shiftId,
            combinedAllocsWithoutSupervisor,
            employeesWithoutSupervisor,
            workStations
        );

        // Filtro especial para a lista de "Disponíveis"
        if (selectedCell.stationId === 'AVAILABLE') {
            const availableEmpIds = new Set(employees.filter(emp => {
                const sectorSystemIds = getSectorSystemIds(emp.sectorId);
                if (emp.id === sectorSystemIds.EMPLOYEE_SYSTEM) return false;
                if (isEmployeeAbsentOnDate(emp, targetDate, shiftCycles, shifts, undefined, shiftGroup)) return false;
                const isAlreadyAllocated = allocations.some(a => a.date === selectedCell.date && a.employeeId === emp.id);
                if (isAlreadyAllocated) return false;
                const empGroup = getEffectiveGroupOnDate(emp, targetDate);
                if (empGroup === shiftGroup) return false;
                return true;
            }).map(e => e.id));

            return suggestions.filter(s => {
                return employees.some(emp => {
                    if (!availableEmpIds.has(emp.id)) return false;
                    const sIds = getSectorSystemIds(emp.sectorId);
                    if (s.stationId === sIds.STATION_TRAINING || s.stationId === sIds.STATION_ADM_TRAINING) {
                        return (emp.history?.records || []).some(r => r.type === 'TREINAMENTO' && r.startDate <= selectedCell.date && (!r.endDate || r.endDate >= selectedCell.date));
                    }
                    return (emp.history?.records || []).some(r =>
                        r.type === 'CONHECIMENTO' &&
                        r.value === s.stationId &&
                        r.startDate <= selectedCell.date &&
                        (!r.endDate || r.endDate >= selectedCell.date)
                    );
                });
            });
        }

        return suggestions;
    }, [selectedCell, allocations, employees, workStations, targetDate, shiftGroup, shiftCycles, reinforcementJustifications]);

    /**
     * Determina qual grupo trabalhou no turno imediatamente anterior.
     * Útil para identificar situações de "Dobra" (trabalho consecutivo).
     */
    const previousShiftGroup = useMemo(() => {
        if (!selectedCell || !shifts.length) return null;
        const currentShiftIndex = shifts.findIndex(s => s.id === selectedCell.shiftId);
        if (currentShiftIndex === -1) return null;

        let prevShiftId = '';
        let prevShiftDate = new Date(targetDate);

        if (currentShiftIndex > 0) {
            prevShiftId = shifts[currentShiftIndex - 1].id;
        } else {
            // Se é o primeiro turno do dia, busca o último turno do dia anterior
            prevShiftId = shifts[shifts.length - 1].id;
            prevShiftDate.setDate(prevShiftDate.getDate() - 1);
        }

        return calculateShiftGroup(prevShiftDate, prevShiftId, false, shiftCycles);
    }, [selectedCell, shifts, targetDate, shiftCycles]);

    /**
     * Filtra e prepara a lista de candidatos para reforço.
     * Aplica regras de disponibilidade, competência e restrições de grupo.
     */
    const reforcoCandidates = useMemo(() => {
        if (!showReforco) return [];

        const usefulStationsIds = reinforcementSuggestions.map(s => s.stationId);
        const station = allStations.find(s => s.id === selectedCell.stationId);

        const candidates = employees
            .filter(emp => {
                const sectorId = emp.sectorId;
                const sectorSystemIds = getSectorSystemIds(sectorId);

                // Filtros básicos de sistema e status
                if (
                    emp.id === sectorSystemIds.EMPLOYEE_SYSTEM ||
                    emp.name === 'SYSTEM' ||
                    emp.shortName === 'SYS' ||
                    emp.shortName === 'SYSTEM' ||
                    emp.isSupport ||
                    emp.status === 'INACTIVE'
                ) return false;

                if (currentOccupant && emp.id === currentOccupant.id) return false;

                const originalGroup = getOriginalGroupOnDate(emp, targetDate);

                if (isEmployeeAbsentOnDate(emp, targetDate, shiftCycles, shifts, undefined, shiftGroup)) {
                    return false;
                }

                const empGroup = getEffectiveGroupOnDate(emp, targetDate);
                const reforcoRecord = (emp.history?.records || []).find(r => r.type === 'REFORCO' && r.startDate === selectedCell.date);
                if (reforcoRecord) return false;

                // Restrição de grupo de reforço (se o botão de liberação não estiver ativo)
                if (!isReleased && reinforcementGroup) {
                    if (selectedCell.stationId !== sectorSystemIds.STATION_TRAINING && selectedCell.stationId !== sectorSystemIds.STATION_ADM_TRAINING && selectedCell.type !== 'ADM') {
                        if (empGroup !== reinforcementGroup) return false;
                    }
                }

                // Não sugere quem já é do grupo original do turno
                if (empGroup === shiftGroup) return false;

                // Restrição para funcionários ADM em dias úteis
                const isWeekendOrHoliday = isNonWorkingDay(targetDate, extraHolidays);
                if (empGroup === 'ADM' && !isWeekendOrHoliday) return false;

                // Não sugere quem já está alocado em outro lugar
                const isAlreadyAllocated = allocations.some(a => a.date === selectedCell.date && a.employeeId === emp.id);
                if (isAlreadyAllocated) return false;

                // Regras específicas para alocação em postos ADM
                if (selectedCell.type === 'ADM') {
                    const restrictedGroups = new Set<string>();
                    shifts.forEach(s => {
                        const g = calculateShiftGroup(targetDate, s.id, false, shiftCycles);
                        if (g) restrictedGroups.add(g);
                    });
                    if (empGroup && restrictedGroups.has(empGroup)) return false;
                }

                // Verificação de competência para o posto selecionado
                if (selectedCell.stationId === sectorSystemIds.STATION_TRAINING || selectedCell.stationId === sectorSystemIds.STATION_ADM_TRAINING) {
                    if (selectedCell.stationId === sectorSystemIds.STATION_ADM_TRAINING) {
                        return true;
                    }

                    const hasTraining = (emp.history?.records || []).some(r => r.type === 'TREINAMENTO' && r.startDate <= selectedCell.date && (!r.endDate || r.endDate >= selectedCell.date));
                    if (!hasTraining) return false;
                    return true;
                }

                // Se o posto não exige treinamento (0h), qualquer um serve
                if (station && (station.trainingDurationHours ?? 0) === 0) {
                    return true;
                }

                // Verifica se o funcionário tem alguma habilidade útil para o turno atual
                let knowsAnyUseful = false;
                for (const suggestion of reinforcementSuggestions) {
                    if (suggestion.stationId === sectorSystemIds.STATION_TRAINING || suggestion.stationId === sectorSystemIds.STATION_ADM_TRAINING) {
                        if ((emp.history?.records || []).some(r => r.type === 'TREINAMENTO' && r.startDate <= selectedCell.date && (!r.endDate || r.endDate >= selectedCell.date))) {
                            knowsAnyUseful = true; break;
                        }
                    } else {
                        if ((emp.history?.records || []).some(r => r.type === 'CONHECIMENTO' && r.value === suggestion.stationName && r.startDate <= selectedCell.date && (!r.endDate || r.endDate >= selectedCell.date))) {
                            knowsAnyUseful = true; break;
                        }
                    }
                }

                // Para "Disponíveis" ou ADM, basta estar disponível
                if (selectedCell.stationId === 'AVAILABLE' || selectedCell.type === 'ADM') knowsAnyUseful = true;

                if (knowsAnyUseful) return true;

                // Se liberado, permite listar mesmo sem habilidade específica
                if (isReleased || !reinforcementGroup) return true;
                if (reinforcementGroup && empGroup === reinforcementGroup) return true;

                return false;
            })
            .map(emp => {
                const empGroup = getEffectiveGroupOnDate(emp, targetDate) || '?';

                let knowsDirect = false;
                const sectorId = emp.sectorId;
                const sectorSystemIds = getSectorSystemIds(sectorId);
                if (station && (station.trainingDurationHours ?? 0) === 0) {
                    knowsDirect = true;
                } else if (selectedCell.stationId === sectorSystemIds.STATION_TRAINING || selectedCell.stationId === sectorSystemIds.STATION_ADM_TRAINING) {
                    knowsDirect = true;
                } else {
                    knowsDirect = getEmployeeStatusOnDate(emp, targetDate, station?.name).hasKnowledge;
                }

                const knowsAnyUseful = (selectedCell.stationId === 'AVAILABLE' || selectedCell.type === 'ADM')
                    ? true
                    : reinforcementSuggestions.some(s => s.stationId === selectedCell.stationId ? knowsDirect : (emp.history?.records || []).some(r => r.type === 'CONHECIMENTO' && r.value === s.stationName && r.startDate <= selectedCell.date && (!r.endDate || r.endDate >= selectedCell.date)));
                const reforcoRecord = (emp.history?.records || []).find(r => {
                    if (r.type !== 'REFORCO' || r.startDate !== selectedCell.date) return false;
                    try {
                        const d = r.details ? JSON.parse(r.details) : { group: '' };
                        const contextGroup = selectedCell.type === 'ADM' ? 'ADM' : shiftGroup;
                        const originalGroup = getOriginalGroupOnDate(emp, targetDate);
                        return d.group === contextGroup && originalGroup !== contextGroup;
                    } catch (e) { return false; }
                });
                let allocationStatus: 'NORMAL' | 'EXTRA' | 'PERMUTA' = 'NORMAL';
                if (reforcoRecord) {
                    if (reforcoRecord.value === 'REFORCO') allocationStatus = 'EXTRA';
                    else if (reforcoRecord.value === 'PERMUTA') allocationStatus = 'PERMUTA';
                }

                // Verifica se o funcionário vem do turno anterior (Dobra)
                // Comparamos o grupo efetivo ou verificamos alocações reais no turno anterior.
                let isFromPreviousShift = false;
                if (shifts.length > 0) {
                    const currentShiftIndex = shifts.findIndex(s => s.id === selectedCell.shiftId);
                    let prevShiftId = '';
                    let prevShiftDate = new Date(selectedCell.date + 'T00:00:00');

                    if (currentShiftIndex > 0) {
                        prevShiftId = shifts[currentShiftIndex - 1].id;
                    } else {
                        prevShiftId = shifts[shifts.length - 1].id;
                        prevShiftDate.setDate(prevShiftDate.getDate() - 1);
                    }

                    const prevShiftDateStr = toLocalISOString(prevShiftDate);
                    const sectorSystemIds = getSectorSystemIds(sectorId);
                    const hasAllocationInPrevShift = allocations.some(a =>
                        a.date === prevShiftDateStr &&
                        a.shiftId === prevShiftId &&
                        a.employeeId === emp.id &&
                        a.stationId !== sectorSystemIds.STATION_RELEASE_MARKER
                    );

                    // Considera dobra se o grupo for o mesmo ou se houve alocação real, respeitando o intervalo de 11h
                    // Não é dobra se o empregado estava ausente no turno anterior
                    const wasAbsentInPrevShift = isEmployeeAbsentOnDate(emp, prevShiftDate, shiftCycles, shifts);
                    isFromPreviousShift = !wasAbsentInPrevShift &&
                        ((empGroup === previousShiftGroup) || hasAllocationInPrevShift) &&
                        !(prevShiftId && isIntervalGreaterThan11Hours(prevShiftDate, prevShiftId, targetDate, selectedCell.shiftId, shiftCycles));
                }

                // Calcula o total de horas de reforço acumuladas no mês para o ranking
                const targetMonth = targetDate.getMonth();
                const targetYear = targetDate.getFullYear();
                const monthReinforcements = calculateMonthReinforcementHours(
                    (emp.history?.records || []),
                    shifts,
                    targetMonth,
                    targetYear,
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

                // Verifica a regra de dias consecutivos de trabalho
                const consecutiveDays = checkConsecutiveWorkDays(emp, selectedCell.date, allocations, stopAllocations, shiftCycles || [], shifts);

                // Obtém a data da última atividade (Reforço ou Rejeição) para o ranking de prioridade
                // Não deve considerar registros de REFORCO com valor 'PERMUTA' para efeito de ranking
                const relevantRecords = (emp.history?.records || [])
                    .filter(r => (r.type === 'REFORCO' && r.value !== 'PERMUTA') || r.type === 'REJEICAO')
                    .sort((a, b) => {
                        const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
                        const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
                        return dateB - dateA;
                    });

                const latestActivityCreatedAt = relevantRecords[0]?.createdAt;

                // Informação de treinamento (se for posto de treinamento)
                let trainingProgress = null;
                if (isTrainingStation) {
                    const progress = calculateTrainingProgress(emp, alocacoesDeTreinamento, shifts, allStations, selectedCell.date, generalSettings?.admin_reinforcement_hours_default || 8);
                    if (progress.length > 0) {
                        const active = progress.find(p => p.isActive) || progress[0];
                        trainingProgress = { completed: active.hoursCompleted, total: active.totalHours };
                    }
                }

                return { emp, group: empGroup, knowsDirect, knowsAnyUseful, allocationStatus, isFromPreviousShift, monthReinforcements, consecutiveDays, latestActivityCreatedAt, trainingProgress };
            })
            .sort((a, b) => {
                return a.emp.shortName.localeCompare(b.emp.shortName);
            });
        return candidates;
    }, [showReforco, isReinforcementShift, reinforcementSuggestions, employees, currentOccupant, isReleased, reinforcementGroup, targetDate, selectedCell.date, previousShiftGroup, shiftGroup, allStations, shifts, generalSettings, allocations, reinforcementJustifications, stopAllocations, shiftCycles, maintenanceStops, alocacoesDeTreinamento]);

    /**
     * Aplica os filtros selecionados à lista de candidatos de reforço.
     */
    const filteredReforcoCandidates = useMemo(() => {
        let list = reforcoCandidates;

        if (filterKnowsUseful) {
            list = list.filter(c => c.knowsAnyUseful);
        }

        if (filterDoubleShift) {
            // Evita dobra de turno: filtra quem NÃO vem do turno anterior
            list = list.filter(c => !c.isFromPreviousShift);
        }

        if (filterOvertimeLimit) {
            // Possui limite de HE: filtra apenas quem está ABAIXO do limite
            list = list.filter(c => c.monthReinforcements < (generalSettings.max_reinforcement_hours_per_month || 40));
        }

        return list;
    }, [reforcoCandidates, filterKnowsUseful, filterDoubleShift, filterOvertimeLimit, generalSettings.max_reinforcement_hours_per_month]);

    /**
     * Prepara a lista de candidatos para Permuta.
     * Permuta ocorre entre funcionários de grupos diferentes que trocam de turno.
     */
    const permutaCandidates = useMemo(() => {
        if (!currentOccupant) return [];

        const station = allStations.find(s => s.id === selectedCell.stationId);

        return employees
            .filter(emp => {
                const sectorId = emp.sectorId;
                const sectorSystemIds = getSectorSystemIds(sectorId);
                if (
                    emp.id === sectorSystemIds.EMPLOYEE_SYSTEM ||
                    emp.name === 'SYSTEM' ||
                    emp.shortName === 'SYS' ||
                    emp.shortName === 'SYSTEM' ||
                    emp.status === 'INACTIVE'
                ) return false;
                if (emp.id === currentOccupant.id) return false;
                if (isEmployeeAbsentOnDate(emp, targetDate, shiftCycles, shifts, undefined, shiftGroup)) return false;
                const empGroup = getEffectiveGroupOnDate(emp, targetDate);
                if (!empGroup) return false;
                if (empGroup === shiftGroup) return false;
                // Bloqueia ADM apenas em dias úteis (mesma regra do reforço)
                if (empGroup === 'ADM' && !isNonWorkingDay(targetDate, extraHolidays)) return false;

                // Evita duplicidade de registros de permuta
                if ((emp.history?.records || []).some(r => r.type === 'REFORCO' && r.startDate === selectedCell.date && r.value === 'PERMUTA')) return false;
                return true;
            })
            .map(emp => {
                const empGroup = getEffectiveGroupOnDate(emp, targetDate) || '?';

                let knowsDirect = false;
                if (station && (station.trainingDurationHours ?? 0) === 0) {
                    knowsDirect = true;
                } else {
                    knowsDirect = getEmployeeStatusOnDate(emp, targetDate, station?.name).hasKnowledge;
                }

                const consecutiveDays = checkConsecutiveWorkDays(emp, selectedCell.date, allocations, stopAllocations, shiftCycles || [], shifts);

                // Verifica se a permuta resultaria em uma dobra de turno
                let isFromPreviousShift = false;
                if (shifts.length > 0) {
                    const currentShiftIndex = shifts.findIndex(s => s.id === selectedCell.shiftId);
                    let prevShiftId = '';
                    let prevShiftDate = new Date(selectedCell.date + 'T00:00:00');

                    if (currentShiftIndex > 0) {
                        prevShiftId = shifts[currentShiftIndex - 1].id;
                    } else {
                        prevShiftId = shifts[shifts.length - 1].id;
                        prevShiftDate.setDate(prevShiftDate.getDate() - 1);
                    }

                    const prevShiftDateStr = toLocalISOString(prevShiftDate);
                    const hasAllocationInPrevShift = allocations.some(a =>
                        a.date === prevShiftDateStr &&
                        a.shiftId === prevShiftId &&
                        a.employeeId === emp.id &&
                        a.stationId !== SYSTEM_IDS.STATION_RELEASE_MARKER
                    );

                    // Não é dobra se o empregado estava ausente no turno anterior
                    const wasAbsentInPrevShift = isEmployeeAbsentOnDate(emp, prevShiftDate, shiftCycles, shifts);
                    isFromPreviousShift = !wasAbsentInPrevShift &&
                        ((empGroup === previousShiftGroup) || hasAllocationInPrevShift) &&
                        !(prevShiftId && isIntervalGreaterThan11Hours(prevShiftDate, prevShiftId, targetDate, selectedCell.shiftId, shiftCycles));
                }

                // Calcula o total de horas de reforço acumuladas no mês
                const targetMonth = targetDate.getMonth();
                const targetYear = targetDate.getFullYear();
                const sectorId = emp.sectorId;
                const monthReinforcements = calculateMonthReinforcementHours(
                    (emp.history?.records || []),
                    shifts,
                    targetMonth,
                    targetYear,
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

                // Informação de treinamento (se for posto de treinamento)
                let trainingProgress = null;
                if (isTrainingStation) {
                    const progress = calculateTrainingProgress(emp, alocacoesDeTreinamento, shifts, allStations, selectedCell.date, generalSettings?.admin_reinforcement_hours_default || 8);
                    if (progress.length > 0) {
                        const active = progress.find(p => p.isActive) || progress[0];
                        trainingProgress = { completed: active.hoursCompleted, total: active.totalHours };
                    }
                }

                return { emp, group: empGroup, knowsDirect, consecutiveDays, isFromPreviousShift, monthReinforcements, trainingProgress };
            })
            // O colega de um pedido de permuta em análise vem primeiro.
            .sort((a, b) =>
                Number(b.emp.id === permutaSugeridaId) - Number(a.emp.id === permutaSugeridaId) ||
                a.emp.shortName.localeCompare(b.emp.shortName));
    }, [permutaSugeridaId, employees, currentOccupant, targetDate, shiftGroup, selectedCell.stationId, selectedCell.date, allStations, shifts, generalSettings, allocations, reinforcementJustifications, previousShiftGroup, shiftCycles, maintenanceStops, stopAllocations, alocacoesDeTreinamento]);

    /**
     * Prepara a lista de candidatos disponíveis (do próprio grupo) para alocação.
     */
    const availableCandidates = useMemo(() => {
        const station = allStations.find(s => s.id === selectedCell.stationId);

        const candidates = employees
            .map(emp => {
                const sectorId = emp.sectorId;
                const sectorSystemIds = getSectorSystemIds(sectorId);
                if (
                    emp.id === sectorSystemIds.EMPLOYEE_SYSTEM ||
                    emp.name === 'SYSTEM' ||
                    emp.shortName === 'SYS' ||
                    emp.shortName === 'SYSTEM' ||
                    emp.status === 'INACTIVE'
                ) return null;
                if (currentOccupant && emp.id === currentOccupant.id) return null;

                const targetGroupForAvailability = selectedCell.type === 'ADM' ? 'ADM' : shiftGroup;
                const isAvailable = isEmployeeAvailableForGroup(emp, targetDate, targetGroupForAvailability, selectedCell.shiftId, shiftCycles, shifts, extraHolidays);
                const isAlreadyInStation = allocations.some(a => a.date === selectedCell.date && a.shiftId === selectedCell.shiftId && a.stationId === selectedCell.stationId && a.employeeId === emp.id);

                const isWorkingInADM = allocations.some(a =>
                    a.date === selectedCell.date &&
                    a.shiftId === 'ADM' &&
                    a.employeeId === emp.id &&
                    a.stationId !== sectorSystemIds.STATION_RELEASE_MARKER
                );

                const empGroup = getOriginalGroupOnDate(emp, targetDate);

                // Restrição: ADM em dia útil não pode ser alocado em turnos operacionais
                if ((isWorkingInADM || empGroup === 'ADM') && !isNonWorkingDay(targetDate, extraHolidays) && selectedCell.type !== 'ADM') return null;

                // Para Treinamento ADM: Filtrar apenas ADM com posto EXTRA
                if (selectedCell.stationId === sectorSystemIds.STATION_ADM_TRAINING) {
                    const effectiveGroup = getEffectiveGroupOnDate(emp, targetDate);
                    if (effectiveGroup === 'ADM') {
                        // Verificar TROCA_ADM primeiro (prioridade máxima)
                        const trocaAdmRecord = (emp.history?.records || []).find(r =>
                            r.type === 'TROCA_ADM' && r.startDate <= selectedCell.date && (!r.endDate || r.endDate >= selectedCell.date)
                        );
                        if (trocaAdmRecord) {
                            try {
                                const d = trocaAdmRecord.details ? JSON.parse(trocaAdmRecord.details) : {};
                                // Se já direcionado para ADM_TRAINING via TROCA_ADM, excluir (já aparece automaticamente)
                                if (d.admStationId === 'ADM_TRAINING') return null;
                            } catch {}
                        }

                        // Verificar o posto ADM definido no registro PHT/PHTT
                        const admRecord = (emp.history?.records || []).find(r =>
                            (r.type === 'PHT' || r.type === 'PHTT') &&
                            (r.value === 'ADM' || r.value === 'ADMINISTRATIVO') &&
                            r.startDate <= selectedCell.date && (!r.endDate || r.endDate >= selectedCell.date)
                        );

                        if (admRecord) {
                            try {
                                const d = admRecord.details ? JSON.parse(admRecord.details) : {};
                                // Se já direcionado para ADM_TRAINING via PHT/PHTT, excluir (já aparece automaticamente)
                                if (d.admStationId === 'ADM_TRAINING') return null;
                                // Se tem admStationId fixo (exceto EXTRA), excluir da lista
                                if (d.admStationId && d.admStationId !== 'EXTRA') {
                                    return null;
                                }
                            } catch (e) {
                                // Se não conseguir parsear, incluir por padrão
                            }
                        }
                    }
                }

                let hasKnowledge = false;
                if (selectedCell.stationId === sectorSystemIds.STATION_EXTRAS) {
                    // Extras: qualquer empregado disponível pode ser alocado, sem requisito de conhecimento
                    hasKnowledge = true;
                } else if (station && (station.trainingDurationHours ?? 0) === 0) {
                    hasKnowledge = true;
                } else if (selectedCell.stationId === sectorSystemIds.STATION_TRAINING || selectedCell.stationId === sectorSystemIds.STATION_ADM_TRAINING) {
                    const hasTraining = (emp.history?.records || []).some(r => r.type === 'TREINAMENTO' && r.startDate <= selectedCell.date && (!r.endDate || r.endDate >= selectedCell.date));
                    const empGroup = getEffectiveGroupOnDate(emp, targetDate);

                    if (selectedCell.stationId === sectorSystemIds.STATION_ADM_TRAINING) {
                        const isAdm = empGroup === 'ADM';
                        // Qualquer empregado em ADM pode ser alocado no posto treinamento ADM.
                        // Empregados com registro TREINAMENTO ativo terão suas horas contabilizadas automaticamente.
                        hasKnowledge = isAdm;
                    } else {
                        if (selectedCell.type === 'ADM') {
                            hasKnowledge = hasTraining && empGroup === 'ADM';
                        } else {
                            hasKnowledge = hasTraining;
                        }
                    }
                } else {
                    hasKnowledge = getEmployeeStatusOnDate(emp, targetDate, station?.name).hasKnowledge;
                }

                const activeRecords = (emp.history?.records || []).filter(r => r.startDate <= selectedCell.date).sort((a, b) => b.startDate.localeCompare(a.startDate));
                const displayGroup = activeRecords.find(r => r.type === 'PHT')?.value || '?';

                if (!isAvailable || isAlreadyInStation || !hasKnowledge) return null;

                const reforcoRecord = (emp.history?.records || []).find(r => {
                    if (r.type !== 'REFORCO' || r.startDate !== selectedCell.date) return false;
                    try {
                        const d = r.details ? JSON.parse(r.details) : { group: '' };
                        const contextGroup = selectedCell.type === 'ADM' ? 'ADM' : shiftGroup;
                        const originalGroup = getOriginalGroupOnDate(emp, targetDate);
                        return d.group === contextGroup && originalGroup !== contextGroup;
                    } catch (e) { return false; }
                });

                let allocationStatus: 'NORMAL' | 'EXTRA' | 'PERMUTA' = 'NORMAL';
                if (reforcoRecord) {
                    if (reforcoRecord.value === 'REFORCO') allocationStatus = 'EXTRA';
                    else if (reforcoRecord.value === 'PERMUTA') allocationStatus = 'PERMUTA';
                }

                let isDoubleShift = false;
                if (shifts.length > 0) {
                    const currentShiftIndex = shifts.findIndex(s => s.id === selectedCell.shiftId);
                    let prevShiftId = '';
                    let prevShiftDate = new Date(selectedCell.date + 'T00:00:00');

                    if (currentShiftIndex > 0) {
                        prevShiftId = shifts[currentShiftIndex - 1].id;
                    } else {
                        prevShiftId = shifts[shifts.length - 1].id;
                        prevShiftDate.setDate(prevShiftDate.getDate() - 1);
                    }

                    const prevShiftDateStr = toLocalISOString(prevShiftDate);
                    const hasAllocationInPrevShift = allocations.some(a =>
                        a.date === prevShiftDateStr &&
                        a.shiftId === prevShiftId &&
                        a.employeeId === emp.id &&
                        a.stationId !== sectorSystemIds.STATION_RELEASE_MARKER
                    );

                    isDoubleShift = ((empGroup === previousShiftGroup) || hasAllocationInPrevShift) &&
                        !(prevShiftId && isIntervalGreaterThan11Hours(prevShiftDate, prevShiftId, targetDate, selectedCell.shiftId, shiftCycles)) &&
                        !isEmployeeAbsentOnDate(emp, prevShiftDate, shiftCycles, shifts);
                }
                const consecutiveDays = checkConsecutiveWorkDays(emp, selectedCell.date, allocations, stopAllocations, shiftCycles, shifts);

                // Calcula o total de horas de reforço acumuladas no mês
                const targetMonth = targetDate.getMonth();
                const targetYear = targetDate.getFullYear();
                const monthReinforcements = calculateMonthReinforcementHours(
                    (emp.history?.records || []),
                    shifts,
                    targetMonth,
                    targetYear,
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

                // Informação de treinamento (se for posto de treinamento)
                let trainingProgress = null;
                if (isTrainingStation) {
                    const progress = calculateTrainingProgress(emp, alocacoesDeTreinamento, shifts, allStations, selectedCell.date, generalSettings?.admin_reinforcement_hours_default || 8);
                    if (progress.length > 0) {
                        const active = progress.find(p => p.isActive) || progress[0];
                        trainingProgress = { completed: active.hoursCompleted, total: active.totalHours };
                    }
                }

                return { emp, group: displayGroup, hasKnowledge, allocationStatus, isDoubleShift, consecutiveDays, monthReinforcements, trainingProgress };
            })
            .filter(Boolean) as any[];
        return candidates.sort((a, b) => a.emp.shortName.localeCompare(b.emp.shortName));
    }, [employees, currentOccupant, targetDate, shiftGroup, allocations, stopAllocations, selectedCell.date, selectedCell.shiftId, allStations, selectedCell.stationId, shifts, generalSettings, reinforcementJustifications, previousShiftGroup, shiftCycles, maintenanceStops, alocacoesDeTreinamento]);

    const shift = shifts.find(s => s.id === selectedCell.shiftId);
    const defaultDuration = selectedCell.type === 'ADM'
        ? (generalSettings?.admin_reinforcement_hours_default || 8)
        : (shift ? shift.duration : 12);

    // Estados para controle de horas e justificativas
    const [trainingHours, setTrainingHours] = useState<number>(defaultDuration);
    const [reinforcementHours, setReinforcementHours] = useState<number>(defaultDuration);
    const [reinforcementJustificationId, setReinforcementJustificationId] = useState<string>('');
    const [reinforcementComment, setReinforcementComment] = useState<string>('');

    /**
     * Efeito para carregar horas de treinamento existentes ao abrir o modal.
     */
    useEffect(() => {
        const sectorId = employees[0]?.sectorId;
        const sIds = sectorId ? getSectorSystemIds(sectorId) : null;
        if (isOpen && sIds && (selectedCell.stationId === sIds.STATION_TRAINING || selectedCell.stationId === sIds.STATION_ADM_TRAINING)) {
            const currentAlloc = allocations.find(a =>
                a.date === selectedCell.date &&
                a.shiftId === selectedCell.shiftId &&
                a.stationId === selectedCell.stationId &&
                a.position === selectedCell.rowIndex
            );

            if (currentAlloc?.details?.trainingHours !== undefined) {
                setTrainingHours(Number(currentAlloc.details.trainingHours));
            } else {
                setTrainingHours(defaultDuration);
            }
        }
    }, [isOpen, selectedCell.stationId, selectedCell.date, selectedCell.shiftId, selectedCell.employeeId, selectedCell.rowIndex, defaultDuration, allocations]);

    /**
     * Atualiza as horas de treinamento de uma alocação existente.
     */
    const handleUpdateTrainingHours = () => {
        if (!currentOccupant || !selectedCell) return;

        const currentAlloc = allocations.find(a =>
            a.date === selectedCell.date &&
            a.shiftId === selectedCell.shiftId &&
            a.stationId === selectedCell.stationId &&
            a.employeeId === currentOccupant.id
        );

        if (currentAlloc) {
            onAllocate(currentOccupant.id, currentAlloc.status, {
                ...(currentAlloc.details || {}),
                trainingHours
            });
            handleClose();
        } else if (isTrainingStation) {
            // Empregado virtual (PHTT sem alocação real): cria alocação com as horas informadas
            onAllocate(currentOccupant.id, 'NORMAL', { trainingHours });
            handleClose();
        }
    };

    const handleClose = () => {
        setShowReforco(false);
        setReinforcementComment('');
        onClose();
    };

    /**
     * Alterna o estado de liberação manual de reforço para o turno.
     */
    const handleToggleReleaseAction = () => {
        if (onToggleRelease) {
            onToggleRelease(selectedCell.date, selectedCell.shiftId);
        }
    };

    /**
     * Verifica se o ocupante atual é um reforço administrativo.
     */
    const isAdmReinforcement = useMemo(() => {
        if (selectedCell.type !== 'ADM' || !currentOccupant) return false;
        return currentOccupant.history.records.some(r => {
            if (r.type !== 'REFORCO' || r.startDate !== selectedCell.date) return false;
            try {
                const d = r.details ? JSON.parse(r.details) : {};
                return d.group === 'ADM';
            } catch (e) { return false; }
        });
    }, [selectedCell.type, currentOccupant, selectedCell.date]);

    // Lógica para Exibição do Botão de Liberação
    // Se estiver liberado automaticamente (por prazo), o comportamento é apenas informativo.
    const isAutoReleased = isReleased && !isManualRelease;

    // Relatório mensal do empregado: quem tem VIEW_EMPLOYEES na matriz de
    // permissões do setor (a mesma que libera a tela de relatório no menu).
    const podeVerRelatorio = !!onOpenReport && !!currentUser &&
        hasPermission(currentUser.role, Permission.VIEW_EMPLOYEES, sectorId || currentOccupant?.sectorId || admOccupant?.sectorId);
    const botaoRelatorio = (employeeId: string) => podeVerRelatorio && (
        <button
            onClick={() => { onOpenReport!(employeeId); onClose(); }}
            className="bg-white border border-blue-300 text-blue-700 px-3 py-1.5 rounded text-xs font-bold hover:bg-blue-50 flex items-center gap-1 shadow-sm"
            title="Ver o relatório mensal do empregado"
        >
            <CalendarRange size={12} /> Relatório
        </button>
    );

    return (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 backdrop-blur-sm p-2 sm:p-4">
            <div className="flex min-h-full items-start justify-center sm:items-center">
                <div className="bg-white rounded shadow-lg w-full max-w-[400px] overflow-hidden flex flex-col max-h-[calc(100dvh-1rem)] sm:max-h-[90vh] my-0 sm:my-4">
                {/* Cabeçalho do Modal */}
                <div className="bg-slate-100 p-3 border-b border-slate-200 flex justify-between items-center">
                    <h3 className="font-bold text-slate-700">
                        {selectedCell.stationId === 'AVAILABLE' ? selectedCell.stationName : `Alocar: ${selectedCell.stationName}`}
                    </h3>
                    <div className="flex items-center gap-2">
                        <button onClick={onClose}><X size={20} className="text-slate-500 hover:text-red-500" /></button>
                    </div>
                </div>

                {/* Informações do Turno e Data */}
                <div className="p-3 bg-blue-50 border-b border-blue-100 flex flex-col items-center justify-center gap-1">
                    <span className="text-xs text-blue-800 capitalize font-medium">
                        {targetDate.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })}
                    </span>
                    <div className="flex items-center gap-2 text-sm font-bold text-blue-900">
                        {selectedCell.type === 'ADM' ? (
                            <span>ADMINISTRATIVO</span>
                        ) : (
                            <>
                                <span>{shifts.find(s => s.id === selectedCell.shiftId)?.name}</span>
                                <span className="w-1 h-1 bg-blue-400 rounded-full"></span>
                                <span className={shiftGroup === '??' ? 'text-red-600' : ''}>
                                    {shiftGroup === '??' ? 'Sem Escala' : `Grupo ${shiftGroup}`}
                                </span>
                            </>
                        )}
                    </div>
                </div>

                {/* AÇÕES GLOBAIS (APENAS SE VAZIO) */}
                {!currentOccupant && !admOccupant && (
                    <div className="p-2 border-b border-slate-200 bg-white space-y-1.5">
                        {(() => {
                            const sectorId = employees[0]?.sectorId;
                            const sectorSystemIds = sectorId ? getSectorSystemIds(sectorId) : null;
                            if (!sectorSystemIds) return null;

                            const canShowReleaseButton = selectedCell.stationId !== 'AVAILABLE' && selectedCell.stationId !== sectorSystemIds.STATION_TRAINING && selectedCell.type !== 'ADM' && isReinforcementShift && onToggleRelease && !isDateBeyondLimit && currentCycle?.hasReinforcement;
                            const canShowReforcoButton = selectedCell.stationId !== 'AVAILABLE' && (!showReforco || selectedCell.type !== 'ADM');

                            return (
                                <>
                                    {/* ALERTA DE DATA ALÉM DO LIMITE */}
                                    {isDateBeyondLimit && (
                                        <div className="w-full flex items-center justify-center gap-2 bg-red-100 text-red-800 py-2 px-3 rounded shadow-sm font-bold text-xs border border-red-200 text-center">
                                            <AlertTriangle size={16} /> Reforços/Permutas bloqueados: Data além de {maxDaysFuture} dias no futuro
                                        </div>
                                    )}

                                    {(canShowReleaseButton || canShowReforcoButton) && (
                                        <div className="flex flex-row flex-wrap gap-2">
                                            {/* BOTÃO DE LIBERAÇÃO DE REFORÇO */}
                                            {canShowReleaseButton && (
                                                <>
                                                    {isAutoReleased ? (
                                                        <div className="flex-1 min-w-[150px] flex items-center justify-center gap-2 bg-yellow-100 text-yellow-800 py-2 px-2 rounded shadow-sm font-bold text-[11px] border border-yellow-200 cursor-default opacity-80 text-center">
                                                            <Unlock size={15} /> Reforço Aberto (Prazo)
                                                        </div>
                                                    ) : (
                                                        isManualRelease ? (
                                                            <button
                                                                onClick={handleToggleReleaseAction}
                                                                className="flex-1 min-w-[150px] flex items-center justify-center gap-2 bg-slate-100 border border-slate-300 hover:bg-slate-200 text-slate-700 py-2 px-2 rounded shadow-sm font-bold text-[11px] transition-colors"
                                                            >
                                                                <Lock size={15} /> Fechar Reforço
                                                            </button>
                                                        ) : (
                                                            <button
                                                                onClick={handleToggleReleaseAction}
                                                                className="flex-1 min-w-[150px] flex items-center justify-center gap-2 bg-amber-100 border border-amber-300 hover:bg-amber-200 text-amber-900 py-2 px-2 rounded shadow-sm font-bold text-[11px] transition-colors"
                                                            >
                                                                <Unlock size={15} /> Abrir para todos
                                                            </button>
                                                        )
                                                    )}
                                                </>
                                            )}

                                            {/* Botão para alternar entre lista do grupo e lista de reforço */}
                                            {canShowReforcoButton && (
                                                <button
                                                    onClick={handleOpenExtra}
                                                    disabled={isDateBeyondLimit}
                                                    className="flex-1 min-w-[150px] flex items-center justify-center gap-2 bg-green-600 hover:bg-green-700 text-white py-2 px-2 rounded shadow-sm font-bold text-[11px] transition-colors disabled:bg-slate-400 disabled:cursor-not-allowed"
                                                >
                                                    <UserPlus size={15} /> {showReforco ? 'Voltar ao Grupo' : 'Selecionar Reforço'}
                                                </button>
                                            )}
                                        </div>
                                    )}
                                </>
                            );
                        })()}

                        {/* SUGESTÕES DE REFORÇO INTELIGENTE */}
                        {showReforco && reinforcementSuggestions.length > 0 && (
                            <div className="bg-yellow-50 border border-yellow-200 rounded p-2 text-xs">
                                <div className="flex items-center gap-1 text-yellow-800 font-bold mb-1">
                                    <Lightbulb size={12} />
                                    <span>Competências Úteis para Reforço:</span>
                                </div>
                                <div className="flex flex-wrap gap-1">
                                    {reinforcementSuggestions.map(s => (
                                        <span
                                            key={s.stationId}
                                            className={`px-1.5 py-0.5 rounded border text-[10px] flex items-center gap-1 ${s.isDirect
                                                ? 'bg-green-100 text-green-800 border-green-300 font-bold'
                                                : 'bg-white text-slate-600 border-slate-300'
                                                }`}
                                            title={s.isDirect ? "Resolve a vaga diretamente" : "Resolve via troca interna (Cadeia de Movimentação)"}
                                        >
                                            {!s.isDirect && <ArrowLeftRight size={8} className="text-slate-400" />}
                                            {s.stationName}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {/* Configurações fixas (não rolam com a lista de empregados) */}
                {!(selectedCell.type === 'ADM' && selectedCell.stationId !== 'AVAILABLE' && selectedCell.stationId !== sectorSystemIds?.STATION_TRAINING && selectedCell.stationId !== sectorSystemIds?.STATION_ADM_TRAINING && !showReforco && !isAdmReinforcement) && (
                    <div className="flex flex-col gap-1 px-3 pt-2 shrink-0">
                        {/* Configuração de Horas de Treinamento (Se for posto de treinamento) */}
                        {(() => {
                            const sectorId = employees[0]?.sectorId;
                            const sectorSystemIds = sectorId ? getSectorSystemIds(sectorId) : null;
                            if (sectorSystemIds && (selectedCell.stationId === sectorSystemIds.STATION_TRAINING || selectedCell.stationId === sectorSystemIds.STATION_ADM_TRAINING)) {
                                return (
                                    <div className="mb-2 bg-indigo-50 p-3 rounded-lg border border-indigo-100">
                                        <div className="flex items-center gap-2 mb-2 text-indigo-800 font-bold text-xs uppercase">
                                            <GraduationCap size={16} /> Horas de Treinamento
                                        </div>
                                        <div className="flex items-center gap-3">
                                            <input
                                                type="number"
                                                min={1}
                                                max={defaultDuration + (overtimeHours || 0)}
                                                value={trainingHours}
                                                onChange={(e) => {
                                                    let val = Number(e.target.value);
                                                    const maxVal = defaultDuration + (overtimeHours || 0);
                                                    if (val > maxVal) val = maxVal;
                                                    if (val < 1) val = 1;
                                                    setTrainingHours(val);
                                                }}
                                                className="w-20 p-2 border border-indigo-300 rounded text-sm font-bold focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                                            />
                                            {overtimeHours > 0 && trainingHours < defaultDuration + overtimeHours && (
                                                <button
                                                    onClick={() => setTrainingHours(prev => Math.min(defaultDuration + overtimeHours, prev + overtimeHours))}
                                                    className="text-[10px] bg-indigo-600 text-white px-2 py-1 rounded hover:bg-indigo-700 transition-colors font-bold flex items-center gap-1 shadow-sm"
                                                    title={`Somar ${overtimeHours}h extras ao treinamento`}
                                                >
                                                    <Plus size={10} /> {overtimeHours}h Extras
                                                </button>
                                            )}
                                            <div className="text-[10px] text-indigo-600 italic">
                                                Duração recomendada pelo turno: <strong>{defaultDuration}h</strong>
                                            </div>
                                        </div>
                                        <div className="mt-1 text-[9px] text-slate-500">
                                            As horas efetivas serão usadas para totalizar o progresso do treinamento.
                                        </div>
                                    </div>
                                );
                            }
                            return null;
                        })()}

                        {/* Configuração de Detalhes do Reforço */}
                        {showReforco && !currentOccupantReforcoRecord && !(selectedCell.type === 'ADM' && selectedCell.stationId === sectorSystemIds?.STATION_TRAINING) && (
                            <div className={`mb-2 rounded-lg border transition-colors ${isUnpaidReinforcement ? 'bg-purple-50 border-purple-100' : 'bg-green-50 border-green-100'}`}>
                                <div className="flex items-start justify-between gap-2 p-3">
                                    <div className="min-w-0">
                                        <div className={`flex items-center gap-2 font-bold text-xs uppercase ${isUnpaidReinforcement ? 'text-purple-800' : 'text-green-800'}`}>
                                            <span className="text-xs">{isUnpaidReinforcement ? '🔄' : '💰'}</span> {isUnpaidReinforcement ? 'Detalhes da Permuta' : 'Detalhes do Reforço'}
                                        </div>
                                        {!isReinforcementDetailsExpanded && (
                                            <div className="mt-1 text-[10px] text-slate-600 leading-tight">
                                                {reinforcementHours}h
                                                {!isUnpaidReinforcement && reinforcementJustificationId && (
                                                    <span> • {(reinforcementJustifications.find(j => j.id === reinforcementJustificationId)?.reason || 'Justificativa').toUpperCase()}</span>
                                                )}
                                                {reinforcementComment.trim() && <span> • Com observação</span>}
                                            </div>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                        <button
                                            onClick={() => setIsUnpaidReinforcement(!isUnpaidReinforcement)}
                                            className={`w-10 h-5 rounded-full transition-colors relative flex items-center px-1 ${isUnpaidReinforcement ? 'bg-purple-500 shadow-[0_0_8px_rgba(168,85,247,0.4)]' : 'bg-slate-300'}`}
                                            title={isUnpaidReinforcement ? "Atualmente: Não Remunerado (Permuta)" : "Atualmente: Remunerado (HE)"}
                                        >
                                            <div className={`w-3 h-3 bg-white rounded-full transition-transform ${isUnpaidReinforcement ? 'translate-x-5' : 'translate-x-0'}`} />
                                        </button>
                                        <span className={`hidden sm:inline text-[9px] font-bold uppercase ${isUnpaidReinforcement ? 'text-purple-700' : 'text-slate-500'}`}>
                                            {isUnpaidReinforcement ? 'Não Remunerado' : 'Remunerado'}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => setIsReinforcementDetailsExpanded(prev => !prev)}
                                            className="p-1.5 rounded-md border border-current/15 text-slate-600 hover:bg-white/70 transition-colors"
                                            title={isReinforcementDetailsExpanded ? 'Minimizar detalhes' : 'Expandir detalhes'}
                                        >
                                            {isReinforcementDetailsExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                        </button>
                                    </div>
                                </div>

                                {isReinforcementDetailsExpanded && (
                                    <div className="px-3 pb-3">
                                        <div className="flex flex-col gap-3">
                                            <div>
                                                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Duração (Horas)</label>
                                                <input
                                                    type="number"
                                                    min={1}
                                                    max={defaultDuration}
                                                    value={reinforcementHours}
                                                    onChange={(e) => {
                                                        let val = Number(e.target.value);
                                                        if (val > defaultDuration) val = defaultDuration;
                                                        if (val < 1) val = 1;
                                                        setReinforcementHours(val);
                                                    }}
                                                    className={`w-full p-2 border rounded text-sm font-bold focus:ring-2 focus:outline-none transition-colors ${isUnpaidReinforcement ? 'border-purple-300 focus:ring-purple-500' : 'border-green-300 focus:ring-green-500'}`}
                                                />
                                            </div>
                                            {!isUnpaidReinforcement && (
                                                <div>
                                                    <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Justificativa</label>
                                                    <select
                                                        value={reinforcementJustificationId}
                                                        onChange={(e) => setReinforcementJustificationId(e.target.value)}
                                                        className="w-full p-2 border border-green-300 rounded text-sm font-bold focus:ring-2 focus:ring-green-500 focus:outline-none bg-white"
                                                    >
                                                        <option value="">Selecione...</option>
                                                        {reinforcementJustifications.map(j => (
                                                            <option key={j.id} value={j.id} className="uppercase">{j.reason.toUpperCase()}</option>
                                                        ))}
                                                    </select>
                                                </div>
                                            )}
                                            <div>
                                                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Comentário (Máx 200)</label>
                                                <input
                                                    type="text"
                                                    maxLength={200}
                                                    value={reinforcementComment}
                                                    onChange={(e) => setReinforcementComment(e.target.value)}
                                                    placeholder="Observação opcional..."
                                                    className={`w-full p-2 border rounded text-sm font-bold focus:ring-2 focus:outline-none transition-colors font-normal ${isUnpaidReinforcement ? 'border-purple-300 focus:ring-purple-500' : 'border-green-300 focus:ring-green-500'}`}
                                                />
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Filtros de Seleção de Reforço */}
                        {showReforco && !selectedCell.employeeId && !currentOccupantReforcoRecord && (
                            <div className="mb-2 p-2 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap gap-x-4 gap-y-2">
                                {selectedCell.stationId !== sectorSystemIds?.STATION_ADM_TRAINING && selectedCell.stationId !== 'AVAILABLE' && (
                                    <label className="flex items-center gap-2 cursor-pointer group">
                                        <input
                                            type="checkbox"
                                            checked={filterKnowsUseful}
                                            onChange={(e) => setFilterKnowsUseful(e.target.checked)}
                                            className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                        />
                                        <span className={`text-[10px] font-bold uppercase transition-colors ${filterKnowsUseful ? 'text-blue-700' : 'text-slate-500 group-hover:text-slate-700'}`}>Sabe postos úteis</span>
                                    </label>
                                )}

                                {selectedCell.stationId !== sectorSystemIds?.STATION_ADM_TRAINING && (
                                    <label className="flex items-center gap-2 cursor-pointer group">
                                        <input
                                            type="checkbox"
                                            checked={filterDoubleShift}
                                            onChange={(e) => setFilterDoubleShift(e.target.checked)}
                                            className="w-4 h-4 rounded border-slate-300 text-purple-600 focus:ring-purple-500 cursor-pointer"
                                        />
                                        <span className={`text-[10px] font-bold uppercase transition-colors ${filterDoubleShift ? 'text-purple-700' : 'text-slate-500 group-hover:text-slate-700'}`}>Evite dobra de turno</span>
                                    </label>
                                )}

                                <label className="flex items-center gap-2 cursor-pointer group">
                                    <input
                                        type="checkbox"
                                        checked={filterOvertimeLimit}
                                        onChange={(e) => setFilterOvertimeLimit(e.target.checked)}
                                        className="w-4 h-4 rounded border-slate-300 text-red-600 focus:ring-red-500 cursor-pointer"
                                    />
                                    <span className={`text-[10px] font-bold uppercase transition-colors ${filterOvertimeLimit ? 'text-red-700' : 'text-slate-500 group-hover:text-slate-700'}`}>Possui limite de HE</span>
                                </label>
                            </div>
                        )}

                        {/*
                          Divulgação da oportunidade para os candidatos elegíveis.
                          O público é exatamente `filteredReforcoCandidates`, com os
                          filtros acima já aplicados — não há segmentação separada.

                          `canManageSchedule` precisa estar aqui, e não só na prop
                          `canManage`: o componente consulta a audiência de push num
                          hook, que roda antes de ele poder devolver null. Montar sem
                          permissão já dispara a consulta.
                        */}
                        {showReforco && !selectedCell.employeeId && !currentOccupantReforcoRecord
                            && sectorId && sectorSlug && canManageSchedule === true && (
                            <ReinforcementOpportunityPush
                                sectorId={sectorId}
                                sectorSlug={sectorSlug}
                                date={selectedCell.date}
                                shiftId={selectedCell.shiftId}
                                shiftName={shifts.find(sh => sh.id === selectedCell.shiftId)?.name || selectedCell.shiftId}
                                stationId={selectedCell.stationId}
                                stationName={selectedCell.stationName}
                                position={selectedCell.rowIndex}
                                usefulStationNames={reinforcementSuggestions.map(sg => sg.stationName)}
                                group={selectedCell.type === 'ADM' ? 'ADM' : shiftGroup}
                                hours={defaultDuration}
                                candidateEmployeeIds={filteredReforcoCandidates.map(c => c.emp.id)}
                                remunerado={!isUnpaidReinforcement}
                                currentUser={currentUser}
                                canManage={canManageSchedule === true}
                            />
                        )}
                    </div>
                )}

                <div className="flex-1 overflow-y-auto p-2 min-h-0">
                    {/* VISÃO ESPECÍFICA ADM */}
                    {selectedCell.type === 'ADM' && selectedCell.stationId !== 'AVAILABLE' && selectedCell.stationId !== sectorSystemIds?.STATION_TRAINING && selectedCell.stationId !== sectorSystemIds?.STATION_ADM_TRAINING && !showReforco && !isAdmReinforcement ? (
                        <div className="flex flex-col gap-4 p-2">
                            <div className="text-xs text-slate-500 text-center italic">
                                A alocação neste posto ADM é automática baseada nos registros de PHT/PHTT.
                            </div>

                            {admOccupant ? (
                                <div className="bg-slate-50 border border-slate-200 rounded p-4 flex flex-col items-center gap-3">
                                    <EmployeeAvatar
                                        photoUrl={admOccupant.photoUrl}
                                        name={admOccupant.shortName}
                                        className="w-16 h-16 rounded-full border-2 border-white shadow-sm"
                                        grayscale={isEmployeeRetiredOnDate(admOccupant, selectedCell.date)}
                                    />
                                    <div className="text-center">
                                        <div className="font-bold text-slate-800">{admOccupant.shortName}</div>
                                        <EmployeeIdentifiers matricula={admOccupant.matricula} chave={admOccupant.key} className="text-[10px] justify-center mt-0.5" />
                                    </div>
                                    <button
                                        onClick={() => onOpenHistory && onOpenHistory(admOccupant!.id, selectedCell.date)}
                                        className="mt-2 bg-white border border-slate-300 text-slate-700 px-4 py-2 rounded text-xs font-bold hover:bg-slate-100 flex items-center gap-2 shadow-sm"
                                    >
                                        <FileText size={14} /> Ver/Alterar Histórico (PHT/PHTT)
                                    </button>
                                    {botaoRelatorio(admOccupant.id)}
                                </div>
                            ) : (
                                <div className="flex flex-col items-center justify-center py-6 text-slate-400 gap-2 border-2 border-dashed border-slate-200 rounded bg-slate-50">
                                    <UserIcon size={32} />
                                    <span className="text-xs">Nenhum ocupante automático definido.</span>
                                </div>
                            )}
                        </div>
                    ) : (
                        /* VISÃO DE TURNO / REFORÇO */
                        <div className="flex flex-col gap-2">

                            {/* CARTÃO DO OCUPANTE ATUAL (Se houver alguém alocado) */}
                            {currentOccupant && (
                                <div className="bg-slate-50 border border-slate-200 rounded p-4 flex flex-col items-center gap-3 mb-2">
                                    <EmployeeAvatar
                                        photoUrl={currentOccupant.photoUrl}
                                        name={currentOccupant.shortName}
                                        className="w-14 h-14 rounded-full border-2 border-white shadow-sm"
                                        grayscale={isEmployeeRetiredOnDate(currentOccupant, selectedCell.date)}
                                    />
                                    <div className="text-center">
                                        <div className="font-bold text-slate-800 text-sm">{currentOccupant.shortName}</div>
                                        <EmployeeIdentifiers matricula={currentOccupant.matricula} chave={currentOccupant.key} className="text-[10px] justify-center mt-0.5" />
                                    </div>

                                    <div className="flex flex-wrap justify-center gap-2 mt-1">
                                        {onOpenHistory && (
                                            <button
                                                onClick={() => onOpenHistory(currentOccupant.id, selectedCell.date)}
                                                className="bg-white border border-slate-300 text-slate-700 px-3 py-1.5 rounded text-xs font-bold hover:bg-slate-100 flex items-center gap-1 shadow-sm"
                                            >
                                                <FileText size={12} /> Registros
                                            </button>
                                        )}
                                        {botaoRelatorio(currentOccupant.id)}
                                        {onOpenHistory && (
                                            <button
                                                onClick={() => onOpenHistory(currentOccupant.id, selectedCell.date, 'AUSENCIA')}
                                                className="bg-red-50 border border-red-300 text-red-700 px-3 py-1.5 rounded text-xs font-bold hover:bg-red-100 flex items-center gap-1 shadow-sm"
                                            >
                                                <CalendarOff size={12} /> Ausência
                                            </button>
                                        )}
                                        {(() => {
                                            const sectorId = currentOccupant.sectorId;
                                            const sectorSystemIds = getSectorSystemIds(sectorId);
                                            if (!currentOccupantHasPermuta && selectedCell.type !== 'ADM' && selectedCell.stationId !== sectorSystemIds.STATION_TRAINING && !currentOccupantHasReforcoInCell) {
                                                return (
                                                    <button
                                                        onClick={() => showPermuta ? setShowPermuta(false) : handleOpenPermuta(currentOccupant.id)}
                                                        disabled={isDateBeyondLimit}
                                                        className={`${showPermuta ? 'bg-amber-600 hover:bg-amber-700' : 'bg-cyan-600 hover:bg-cyan-700'} text-white px-3 py-1.5 rounded text-xs font-bold flex items-center gap-1 shadow-sm disabled:bg-slate-400 disabled:cursor-not-allowed transition-colors`}
                                                        title={isDateBeyondLimit ? `Permutas bloqueadas: Data além de ${maxDaysFuture} dias no futuro` : ''}
                                                    >
                                                        {showPermuta ? <X size={12} /> : <ArrowLeftRight size={12} />}
                                                        {showPermuta ? 'Cancelar Permuta' : 'Permuta'}
                                                    </button>
                                                );
                                            }
                                            return null;
                                        })()}
                                    </div>

                                    {/* COMENTÁRIO E AJUSTES DA ALOCAÇÃO */}
                                    {currentAllocation && (
                                        <div className="w-full mt-3 p-3 bg-blue-50 border border-blue-200 rounded-lg">
                                            <div className="flex items-center justify-between mb-2">
                                                <label className="text-[10px] font-bold text-blue-800 uppercase flex items-center gap-1">
                                                    <Edit2 size={12} /> Observação da Alocação
                                                </label>
                                                <span className={`text-[9px] font-medium ${allocationComment.length > 300 ? 'text-red-600' : 'text-blue-600'}`}>
                                                    {allocationComment.length}/300
                                                </span>
                                            </div>
                                            <textarea
                                                value={allocationComment}
                                                onChange={(e) => setAllocationComment(e.target.value)}
                                                maxLength={300}
                                                placeholder="Adicione uma observação pontual para esta alocação..."
                                                className="w-full p-2 text-xs border border-blue-200 rounded bg-white focus:ring-2 focus:ring-blue-300 focus:border-transparent outline-none resize-none h-16 transition-all"
                                            />

                                            {currentAllocation.status !== 'PERMUTA' && (
                                                <div className="grid grid-cols-2 gap-3 mt-3">
                                                    <div>
                                                        <label className="block text-[9px] font-bold text-green-700 uppercase mb-1">Horas Extras</label>
                                                        <div className="flex items-center gap-1">
                                                            <input
                                                                type="number"
                                                                min={0}
                                                                max={Math.floor(defaultDuration / 2)}
                                                                step={1}
                                                                value={overtimeHours}
                                                                onChange={(e) => setOvertimeHours(Math.max(0, Math.min(Math.floor(defaultDuration / 2), parseInt(e.target.value) || 0)))}
                                                                className="w-full p-1.5 border border-green-200 rounded text-xs font-bold focus:ring-2 focus:ring-green-300 outline-none"
                                                            />
                                                            <span className="text-[10px] text-green-600 font-bold">h</span>
                                                        </div>
                                                    </div>
                                                    <div>
                                                        <label className="block text-[9px] font-bold text-orange-700 uppercase mb-1">Débito Horas</label>
                                                        <div className="flex items-center gap-1">
                                                            <input
                                                                type="number"
                                                                min={0}
                                                                max={Math.floor(defaultDuration / 2)}
                                                                step={1}
                                                                value={debtHours}
                                                                onChange={(e) => setDebtHours(Math.max(0, Math.min(Math.floor(defaultDuration / 2), parseInt(e.target.value) || 0)))}
                                                                className="w-full p-1.5 border border-orange-200 rounded text-xs font-bold focus:ring-2 focus:ring-orange-300 outline-none"
                                                            />
                                                            <span className="text-[10px] text-orange-600 font-bold">h</span>
                                                        </div>
                                                    </div>
                                                </div>
                                            )}

                                            {isAllocationModified && (
                                                <div className="mt-2 flex justify-end">
                                                    <button
                                                        onClick={() => {
                                                            const newDetails = {
                                                                ...(currentAllocation.details || {}),
                                                                comment: allocationComment.trim(),
                                                                overtimeHours: overtimeHours || undefined,
                                                                debtHours: debtHours || undefined,
                                                                ...(isTrainingStation ? { trainingHours } : {})
                                                            };
                                                            // Limpar campos indesejados se forem 0
                                                            if (!overtimeHours) delete newDetails.overtimeHours;
                                                            if (!debtHours) delete newDetails.debtHours;

                                                            onAllocate(currentOccupant.id, currentAllocation.status, newDetails);
                                                        }}
                                                        disabled={allocationComment.length > 300}
                                                        className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1 rounded text-[10px] font-bold shadow-sm transition-colors flex items-center gap-1 disabled:bg-slate-400"
                                                    >
                                                        <Check size={12} /> Salvar Ajustes
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {/* DETALHES DE REFORÇO / PERMUTA ATIVOS */}
                                    {currentOccupantReforcoRecord && (() => {
                                        const reforcoRecord = currentOccupantReforcoRecord;
                                        const isPermuta = reforcoRecord.value === 'PERMUTA';
                                        const label = isPermuta ? 'Permuta' : 'Reforço';
                                        const colorClass = isPermuta ? 'bg-purple-100 text-purple-800 border-purple-200' : 'bg-green-100 text-green-800 border-green-200';

                                        let duration = defaultDuration;
                                        let justificationId = '';
                                        let commentFromDetails = '';
                                        if (reforcoRecord.details) {
                                            try {
                                                const d = JSON.parse(reforcoRecord.details);
                                                if (d.duration) duration = d.duration;
                                                const justificationKey = d.justification_id || d.reason;
                                                if (justificationKey) {
                                                    const justification = reinforcementJustifications.find(j => j.id === justificationKey || j.reason === justificationKey);
                                                    justificationId = justification ? justification.id : justificationKey;
                                                }
                                                if (d.comment) commentFromDetails = d.comment;
                                            } catch (e) { }
                                        }

                                        const justificationLabel = (reinforcementJustifications.find(j => j.id === justificationId || j.reason === justificationId)?.reason || justificationId || 'NÃO DEFINIDO').toUpperCase();

                                        return (
                                            <div className={`mt-2 w-full flex flex-col gap-2 p-3 rounded border ${colorClass}`}>
                                                <div className="flex items-center justify-between">
                                                    <span className="text-xs font-bold flex items-center gap-1">
                                                        {isPermuta ? <ArrowLeftRight size={12} /> : <span className="text-xs">💰</span>}
                                                        {label} Ativo
                                                    </span>
                                                    <div className="flex gap-1">
                                                        {canEditReforcoOnDate && (
                                                            <button
                                                                onClick={() => {
                                                                    setReinforcementHours(duration);
                                                                    setReinforcementJustificationId(justificationId);
                                                                    setReinforcementComment(reforcoRecord.comment || commentFromDetails || '');
                                                                    setEditReforcoUnpaid(isPermuta);
                                                                    setIsEditingExistingReforco(!isEditingExistingReforco);
                                                                }}
                                                                className="text-blue-600 hover:text-blue-800 p-1 rounded hover:bg-blue-50 transition-colors"
                                                                title="Editar Reforço"
                                                            >
                                                                <Edit2 size={14} />
                                                            </button>
                                                        )}
                                                        {onDeleteRecord && canEditReforcoOnDate && (
                                                            <button
                                                                onClick={async () => {
                                                                    if (await confirm({ message: `Tem certeza que deseja excluir este registro de ${label}?` })) {
                                                                        onDeleteRecord(currentOccupant.id, reforcoRecord.id);
                                                                        onClose();
                                                                    }
                                                                }}
                                                                className="text-red-600 hover:text-red-800 p-1 rounded hover:bg-red-50 transition-colors"
                                                                title={`Excluir ${label}`}
                                                            >
                                                                <Trash2 size={14} />
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                                <div className="text-[10px] font-medium opacity-80 flex flex-col gap-0.5">
                                                    <span>Duração: <strong>{duration}h</strong></span>
                                                    {!isPermuta && (
                                                        <>
                                                            {justificationLabel !== 'NÃO DEFINIDO' && (
                                                                <span className="whitespace-normal leading-tight">Justificativa: <strong>{justificationLabel}</strong></span>
                                                            )}
                                                            {reforcoRecord.comment && <span className="italic opacity-90 border-t border-current/10 pt-0.5 mt-0.5 whitespace-normal">Obs: {reforcoRecord.comment}</span>}
                                                        </>
                                                    )}
                                                    {isPermuta && reforcoRecord.comment && (
                                                        <span className="italic opacity-90 border-t border-current/10 pt-0.5 mt-0.5 whitespace-normal">Obs: {reforcoRecord.comment}</span>
                                                    )}
                                                </div>

                                                {/* Barra de Saldo ou Treinamento */}
                                                {!isPermuta && (
                                                    isTrainingStation ? (
                                                        currentOccupantTrainingProgress ? (
                                                        <div className="mt-1 flex flex-col gap-0.5">
                                                            <div className="flex justify-between items-center text-[9px]">
                                                                <span className="text-slate-500 font-medium">Horas de Treinamento</span>
                                                                <span className="font-bold text-indigo-600">
                                                                    {currentOccupantTrainingProgress.completed}h / {currentOccupantTrainingProgress.total}h
                                                                </span>
                                                            </div>
                                                            <div className="w-full h-1 bg-indigo-50 rounded-full overflow-hidden border border-indigo-200">
                                                                <div
                                                                    className="h-full bg-indigo-500 transition-all duration-500 shadow-[0_0_8px_rgba(99,102,241,0.3)]"
                                                                    style={{ width: `${Math.max(0, Math.min(100, (currentOccupantTrainingProgress.completed / currentOccupantTrainingProgress.total) * 100))}%` }}
                                                                />
                                                            </div>
                                                        </div>
                                                        ) : null
                                                    ) : (
                                                        <div className="mt-1 flex flex-col gap-0.5">
                                                            <div className="flex justify-between items-center text-[9px]">
                                                                <span className="text-slate-500">Saldo (Horas)</span>
                                                                <span className={`font-bold ${overtimeHoursMap[currentOccupant.id] >= (generalSettings.max_reinforcement_hours_per_month || 40) ? 'text-red-600' : ''}`}>
                                                                    {overtimeHoursMap[currentOccupant.id]}h / {generalSettings.max_reinforcement_hours_per_month || 40}h
                                                                </span>
                                                            </div>
                                                            <div className={`w-full h-1 rounded-full overflow-hidden border bg-green-50 border-green-200`}>
                                                                <div
                                                                    className={`h-full transition-all duration-500 ${overtimeHoursMap[currentOccupant.id] >= (generalSettings.max_reinforcement_hours_per_month || 40)
                                                                        ? 'bg-red-500'
                                                                        : overtimeHoursMap[currentOccupant.id] >= (generalSettings.max_reinforcement_hours_per_month || 40) * 0.8
                                                                            ? 'bg-amber-500'
                                                                            : 'bg-blue-500'
                                                                        }`}
                                                                    style={{ width: `${Math.max(0, Math.min(100, (overtimeHoursMap[currentOccupant.id] / (generalSettings.max_reinforcement_hours_per_month || 40)) * 100))}%` }}
                                                                />
                                                            </div>
                                                        </div>
                                                    )
                                                )}

                                                {/* Formulário de Edição de Reforço */}
                                                {/* Aviso de período restrito quando edição está bloqueada */}
                                                {!canEditReforcoOnDate && reforcoRestrictionInfo && (
                                                    <div className="mt-2 flex items-start gap-1.5 text-[9px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1.5">
                                                        <Lock size={10} className="mt-0.5 shrink-0 text-amber-600" />
                                                        <span>
                                                            <span className="font-bold">Período restrito</span> — esta data está dentro dos próximos {reforcoRestrictionInfo.halfPeriodDays} {reforcoRestrictionInfo.halfPeriodDays === 1 ? 'dia' : 'dias'}. Edição e exclusão permitidas apenas a <span className="font-bold">{reforcoRestrictionInfo.minRoleLabel}</span> ou superior.
                                                        </span>
                                                    </div>
                                                )}

                                                {isEditingExistingReforco && (
                                                    <div className="mt-2 pt-2 border-t border-current/20 flex flex-col gap-2">
                                                        <div className="flex items-center justify-between gap-2">
                                                            <label className="block text-[9px] font-bold uppercase">Tipo</label>
                                                            <div className="flex items-center gap-2">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setEditReforcoUnpaid(!editReforcoUnpaid)}
                                                                    className={`w-10 h-5 rounded-full transition-colors relative flex items-center px-1 ${editReforcoUnpaid ? 'bg-purple-500 shadow-[0_0_8px_rgba(168,85,247,0.4)]' : 'bg-slate-300'}`}
                                                                    title={editReforcoUnpaid ? "Não Remunerado (Permuta)" : "Remunerado (HE)"}
                                                                    aria-pressed={editReforcoUnpaid}
                                                                >
                                                                    <div className={`w-3 h-3 bg-white rounded-full transition-transform ${editReforcoUnpaid ? 'translate-x-5' : 'translate-x-0'}`} />
                                                                </button>
                                                                <span className={`text-[9px] font-bold uppercase ${editReforcoUnpaid ? 'text-purple-700' : 'text-slate-500'}`}>
                                                                    {editReforcoUnpaid ? 'Não Remunerado' : 'Remunerado'}
                                                                </span>
                                                            </div>
                                                        </div>
                                                        <div className="flex flex-col gap-2">
                                                            <div>
                                                                <label className="block text-[9px] font-bold uppercase mb-1">Horas</label>
                                                                <input
                                                                    type="number"
                                                                    min={1}
                                                                    max={defaultDuration}
                                                                    value={reinforcementHours}
                                                                    onChange={(e) => {
                                                                        let val = Number(e.target.value);
                                                                        if (val > defaultDuration) val = defaultDuration;
                                                                        if (val < 1) val = 1;
                                                                        setReinforcementHours(val);
                                                                    }}
                                                                    className="w-full p-1 border border-current/30 rounded text-xs font-bold bg-white/50"
                                                                />
                                                            </div>
                                                            {!editReforcoUnpaid && (
                                                                <>
                                                                    <div>
                                                                        <label className="block text-[9px] font-bold uppercase mb-1">Justificativa</label>
                                                                        <select
                                                                            value={reinforcementJustificationId}
                                                                            onChange={(e) => setReinforcementJustificationId(e.target.value)}
                                                                            className="w-full p-1 border border-current/30 rounded text-xs font-bold bg-white/50"
                                                                        >
                                                                            <option value="">Selecione...</option>
                                                                            {reinforcementJustifications.map(j => (
                                                                                <option key={j.id} value={j.id} className="uppercase">{j.reason.toUpperCase()}</option>
                                                                            ))}
                                                                        </select>
                                                                    </div>
                                                                    <div>
                                                                        <label className="block text-[9px] font-bold uppercase mb-1">Comentário (Máx 200)</label>
                                                                        <input
                                                                            type="text"
                                                                            maxLength={200}
                                                                            value={reinforcementComment}
                                                                            onChange={(e) => setReinforcementComment(e.target.value)}
                                                                            placeholder="Opcional..."
                                                                            className="w-full p-1 border border-current/30 rounded text-xs font-bold bg-white/50"
                                                                        />
                                                                    </div>
                                                                </>
                                                            )}
                                                        </div>
                                                        <button
                                                            onClick={async () => {
                                                                const details = reforcoRecord.details ? JSON.parse(reforcoRecord.details) : {};
                                                                details.duration = reinforcementHours;
                                                                details.justification_id = reinforcementJustificationId;
                                                                details.comment = reinforcementComment;

                                                                if (selectedCell.stationId === sectorSystemIds?.STATION_TRAINING || selectedCell.stationId === sectorSystemIds?.STATION_ADM_TRAINING) {
                                                                    details.trainingHours = trainingHours;
                                                                }

                                                                if (editReforcoUnpaid) {
                                                                    // Não remunerado não tem justificativa de HE.
                                                                    delete details.justification_id;
                                                                } else if (!details.justification_id && reinforcementJustifications.length > 0) {
                                                                    // Validação de justificativa obrigatória
                                                                    await confirm({
                                                                        title: 'Justificativa Obrigatória',
                                                                        message: 'Por favor, selecione uma justificativa para o reforço.',
                                                                        confirmOnly: true,
                                                                        confirmLabel: 'Entendi'
                                                                    });
                                                                    return;
                                                                }

                                                                // Conformidade da edição, com a mesma conta dos formulários de registro:
                                                                // o registro como ficará (tipo e horas) contra o atual. As horas e o
                                                                // tipo mudam a HE do mês; 7º dia e interstício vêm do turno, e a
                                                                // conferência fica como rede caso a regra do período passe a usá-las.
                                                                const podeAutorizar = !!currentUser && hasPermission(currentUser.role, Permission.AUTHORIZE_LABOR_EXCEPTIONS, sectorId);
                                                                const nome = currentOccupant.shortName || currentOccupant.name;
                                                                const { comment: _comentario, ...detailsDoRegistro } = details;
                                                                const recordsDepois = (currentOccupant.history?.records || []).map(r => r.id === reforcoRecord.id
                                                                    ? { ...r, value: editReforcoUnpaid ? 'PERMUTA' : 'REFORCO', details: JSON.stringify(detailsDoRegistro) }
                                                                    : r);
                                                                if (!editReforcoUnpaid) {
                                                                    const he = await confirmarHorasExtrasDoReforco({
                                                                        confirm,
                                                                        avisar: msg => { void confirm({ message: msg, confirmOnly: true, confirmLabel: 'Entendi' }); },
                                                                        podeAutorizar,
                                                                        nome,
                                                                        excesso: excessoDeHorasExtras({
                                                                            antes: currentOccupant, recordsDepois, data: selectedCell.date,
                                                                            dailyAllocations: allocations, stopAllocations, shiftCycles, shifts,
                                                                            limiteHorasExtras: generalSettings.max_reinforcement_hours_per_month || 40,
                                                                            horasReforcoAdm: generalSettings.admin_reinforcement_hours_default || 8,
                                                                        }),
                                                                    });
                                                                    if (he.acao === 'cancelado') return;
                                                                    if (he.autorizado && currentUser) Object.assign(details, carimbarAutorizacao(details, ['horasExtras'], currentUser));
                                                                }
                                                                const conferencia = await confirmarExcecoesDeRegistro({
                                                                    confirm,
                                                                    avisar: msg => { void confirm({ message: msg, confirmOnly: true, confirmLabel: 'Entendi' }); },
                                                                    podeAutorizar,
                                                                    nome,
                                                                    semSugestaoDeAusencia: !onOpenHistory,
                                                                    excecoes: excecoesPorMudancaDeRegistros({
                                                                        antes: currentOccupant,
                                                                        depois: { ...currentOccupant, history: { ...currentOccupant.history, records: recordsDepois } },
                                                                        dailyAllocations: allocations,
                                                                        stopAllocations,
                                                                        shiftCycles,
                                                                        shifts,
                                                                        extraHolidays,
                                                                        hoje: getTodayLocal(),
                                                                        absenceTypes,
                                                                        adminStations,
                                                                    }),
                                                                });
                                                                if (conferencia.acao === 'cancelado') return;
                                                                if (conferencia.acao === 'lancarAusencia') {
                                                                    onOpenHistory?.(currentOccupant.id, conferencia.data, 'AUSENCIA');
                                                                    return;
                                                                }
                                                                if (conferencia.tipos.length > 0 && currentUser) {
                                                                    Object.assign(details, carimbarAutorizacao(details, conferencia.tipos, currentUser, new Date(), conferencia.datas));
                                                                }

                                                                if (editReforcoUnpaid) {
                                                                    const ok = await onCreatePermuta!(currentOccupant.id, selectedCell.date, details, '', false); // false = não re-alocar
                                                                    // Convertido de reforço: a alocação acompanha o tipo do registro.
                                                                    if (ok !== false && !isPermuta && currentAllocation && currentAllocation.status !== 'PERMUTA') {
                                                                        onAllocate(currentOccupant.id, 'PERMUTA', currentAllocation.details);
                                                                    }
                                                                } else {
                                                                    const ok = await onCreateReforco!(currentOccupant.id, selectedCell.date, details, selectedCell.stationId);
                                                                    // Em Disponíveis o reforço não recria a alocação: ajusta o status aqui.
                                                                    if (ok !== false && isPermuta && selectedCell.stationId === 'AVAILABLE' && currentAllocation && currentAllocation.status === 'PERMUTA') {
                                                                        onAllocate(currentOccupant.id, 'EXTRA', currentAllocation.details);
                                                                    }
                                                                }
                                                                setIsEditingExistingReforco(false);
                                                            }}
                                                            className="bg-white/80 hover:bg-white text-[10px] font-bold py-1 rounded shadow-sm transition-colors"
                                                        >
                                                            Salvar Alterações
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })()}
                                </div>
                            )}

                            {/* LISTA DE CANDIDATOS (Excluindo Ocupante Atual) */}
                            {currentOccupant && selectedCell.stationId !== 'AVAILABLE' && !isAdmReinforcement && (
                                <div className={`text-[10px] font-bold uppercase px-1 mt-1 transition-colors ${showPermuta ? 'text-cyan-600 animate-pulse flex items-center gap-1' : 'text-slate-400'}`}>
                                    {showPermuta && <ArrowLeftRight size={10} />}
                                    {showPermuta ? 'Selecione Empregado para Permuta:' : 'Outros Disponíveis para o posto:'}
                                </div>
                            )}

                            <div className={`flex flex-col gap-1 ${showPermuta ? 'bg-cyan-50/50 p-1 rounded-lg border-2 border-cyan-200 border-dashed animate-in fade-in zoom-in duration-300' : ''}`}>
                                {/* Renderização da Lista de Candidatos (Apenas se não clicamos em um funcionário específico) */}
                                {showReforco && !selectedCell.employeeId && !currentOccupantReforcoRecord ? (
                                    filteredReforcoCandidates.length > 0 ? (
                                        filteredReforcoCandidates.map(item => (
                                            <div key={item.emp.id} className="flex items-center justify-between p-2 border rounded hover:bg-slate-50 cursor-pointer group transition-colors">
                                                <div>
                                                    <div className="font-bold text-slate-800 text-sm flex items-center gap-2">
                                                        {item.emp.shortName}
                                                        {item.isFromPreviousShift && (
                                                            <span className="text-[9px] bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded border border-purple-200 font-bold flex items-center gap-0.5">
                                                                ⚡ Dobra
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="text-[10px] text-slate-500">
                                                        Grupo: {item.group}
                                                        {selectedCell.type !== 'ADM' && (selectedCell.stationId !== sectorSystemIds?.STATION_TRAINING && selectedCell.stationId !== sectorSystemIds?.STATION_ADM_TRAINING) && (
                                                            item.knowsAnyUseful ? (
                                                                <span className="ml-2 text-emerald-600 font-bold flex items-center gap-0.5 inline-flex">
                                                                    <Lightbulb size={10} /> (Sabe postos úteis)
                                                                </span>
                                                            ) : (
                                                                selectedCell.stationId !== 'AVAILABLE' && <span className="ml-2 text-amber-600">(Sem conhecimento nos postos úteis)</span>
                                                            )
                                                        )}
                                                        {item.consecutiveDays >= 7 && (
                                                            <span className="ml-2 text-red-600 font-bold flex items-center gap-1" title={`Alerta: A alocação resultará em ${item.consecutiveDays} dias consecutivos de trabalho!`}>
                                                                <AlertTriangle size={12} /> {item.consecutiveDays} dias seguidos
                                                            </span>
                                                        )}
                                                    </div>
                                                    {/* Barra de Saldo ou Treinamento */}
                                                    {isTrainingStation ? (
                                                        item.trainingProgress ? (
                                                        <div className="mt-1 flex flex-col gap-0.5">
                                                            <div className="flex justify-between items-center text-[9px]">
                                                                <span className="text-slate-500 font-medium">Horas de Treinamento</span>
                                                                <span className="font-bold text-indigo-600">
                                                                    {item.trainingProgress.completed}h / {item.trainingProgress.total}h
                                                                </span>
                                                            </div>
                                                            <div className="w-full h-1 bg-indigo-50 rounded-full overflow-hidden border border-indigo-100">
                                                                <div
                                                                    className="h-full bg-indigo-500 transition-all duration-500 shadow-[0_0_8px_rgba(99,102,241,0.3)]"
                                                                    style={{ width: `${Math.max(0, Math.min(100, (item.trainingProgress.completed / item.trainingProgress.total) * 100))}%` }}
                                                                />
                                                            </div>
                                                        </div>
                                                        ) : null
                                                    ) : (
                                                        <div className="mt-1 flex flex-col gap-0.5">
                                                            <div className="flex justify-between items-center text-[9px]">
                                                                <span className="text-slate-500">Saldo (Horas)</span>
                                                                <span className={`font-bold ${item.monthReinforcements >= (generalSettings.max_reinforcement_hours_per_month || 40) ? 'text-red-600' : 'text-slate-500'}`}>
                                                                    {item.monthReinforcements}h / {generalSettings.max_reinforcement_hours_per_month || 40}h
                                                                </span>
                                                            </div>
                                                            <div className="w-full h-1 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
                                                                <div
                                                                    className={`h-full transition-all duration-500 ${item.monthReinforcements >= (generalSettings.max_reinforcement_hours_per_month || 40)
                                                                        ? 'bg-red-500'
                                                                        : item.monthReinforcements >= (generalSettings.max_reinforcement_hours_per_month || 40) * 0.8
                                                                            ? 'bg-amber-500'
                                                                            : 'bg-blue-500'
                                                                        }`}
                                                                    style={{ width: `${Math.max(0, Math.min(100, (item.monthReinforcements / (generalSettings.max_reinforcement_hours_per_month || 40)) * 100))}%` }}
                                                                />
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                                    <button onClick={async () => {
                                                        // VERIFICAÇÃO DE LIMITE DE HORAS DE REFORÇO
                                                        const currentShift = shifts.find(s => s.id === selectedCell.shiftId);
                                                        const newHours = selectedCell.type === 'ADM' ? (generalSettings.admin_reinforcement_hours_default || 8) : (currentShift?.duration || 8);
                                                        const maxHours = generalSettings.max_reinforcement_hours_per_month || 40;
                                                        const projectedTotal = item.monthReinforcements + newHours;

                                                        let autorizouHorasExtras = false;
                                                        if (!isUnpaidReinforcement && projectedTotal > maxHours) {
                                                            const isAuthorized = !!currentUser && hasPermission(currentUser.role, Permission.AUTHORIZE_LABOR_EXCEPTIONS, sectorId);

                                                            if (!isAuthorized) {
                                                                await confirm({
                                                                    message: `Este empregado atingirá ${projectedTotal}h de reforço neste mês (limite: ${maxHours}h). Só quem tem permissão para autorizar exceções trabalhistas pode lançar reforço acima do limite.`,
                                                                    confirmOnly: true,
                                                                    confirmLabel: 'Entendi'
                                                                });
                                                                return;
                                                            } else {
                                                                const proceeding = await confirm({
                                                                    message: `Este empregado atingirá ${projectedTotal}h de reforço neste mês (limite: ${maxHours}h, já possui ${item.monthReinforcements}h). Deseja autorizar a alocação mesmo assim? A autorização fica registrada em seu nome.`
                                                                });
                                                                if (!proceeding) return;
                                                                autorizouHorasExtras = true;
                                                            }
                                                        }
                                                        const comAutorizacaoHE = (d: Record<string, unknown> | undefined) =>
                                                            autorizouHorasExtras && currentUser ? carimbarAutorizacao(d, ['horasExtras'], currentUser) : d;

                                                        // Lógica de criação de reforço e alocação
                                                        if (onCreateReforco) {
                                                            const details: any = comAutorizacaoHE({});
                                                            details.shiftId = selectedCell.shiftId;
                                                            const shift = shifts.find(s => s.id === selectedCell.shiftId);
                                                            if (shift) {
                                                                details.shiftName = shift.name;
                                                            }

                                                            // VERIFICAÇÃO DE RANKING DE ATIVIDADE
                                                            if (generalSettings.considerReinforcementRanking) {
                                                                const firstOption = reforcoCandidates.find(c => {
                                                                    if (c.group !== item.group) return false;
                                                                    if (selectedCell.stationId === 'AVAILABLE' || selectedCell.type === 'ADM') return true;
                                                                    return c.knowsAnyUseful;
                                                                });

                                                                if (firstOption && firstOption.emp.id !== item.emp.id) {
                                                                    const proceed = await confirm({
                                                                        title: 'Ignorar Ranking de Reforço?',
                                                                        message: `Atenção: O colaborador ${item.emp.shortName} não é a primeira opção da lista de reforços. A primeira opção disponível é ${firstOption.emp.shortName}. Deseja ignorar a ordem de prioridade e prosseguir?`,
                                                                        confirmLabel: 'Ignorar e Prosseguir',
                                                                        cancelLabel: 'Cancelar',
                                                                        isDanger: true
                                                                    });
                                                                    if (!proceed) return;
                                                                    details.ignoredRanking = true;
                                                                    details.rankingFirstOption = firstOption.emp.shortName;
                                                                    details.rankingFirstOptionId = firstOption.emp.id;
                                                                } else {
                                                                    details.ignoredRanking = false;
                                                                }
                                                            }

                                                            if (selectedCell.type === 'ADM') {
                                                                details.group = 'ADM';
                                                                if (selectedCell.stationId !== 'AVAILABLE') {
                                                                    details.admStationId = selectedCell.stationName;
                                                                } else {
                                                                    details.admStationId = 'EXTRA';
                                                                }
                                                            } else {
                                                                details.group = shiftGroup;
                                                            }
                                                            details.duration = reinforcementHours;
                                                            details.justification_id = reinforcementJustificationId;
                                                            details.comment = reinforcementComment;

                                                            const sectorSystemIds = getSectorSystemIds(item.emp.sectorId);

                                                            if (selectedCell.stationId === sectorSystemIds?.STATION_TRAINING || selectedCell.stationId === sectorSystemIds?.STATION_ADM_TRAINING) {
                                                                details.trainingHours = trainingHours;
                                                            }

                                                            // Validação de justificativa obrigatória (apenas para reforço remunerado)
                                                            if (!isUnpaidReinforcement && !details.justification_id && reinforcementJustifications.length > 0) {
                                                                await confirm({
                                                                    title: 'Justificativa Obrigatória',
                                                                    message: 'Por favor, selecione uma justificativa para o reforço.',
                                                                    confirmOnly: true,
                                                                    confirmLabel: 'Entendi'
                                                                });
                                                                return;
                                                            }

                                                            const isSpecialStation = selectedCell.stationId === sectorSystemIds?.STATION_TRAINING || selectedCell.stationId === sectorSystemIds?.STATION_ADM_TRAINING || selectedCell.stationId === 'AVAILABLE';

                                                            if (!item.knowsDirect && !isSpecialStation && onAutoAllocate) {
                                                                const proceed = await confirm({
                                                                    title: 'Requisito de Conhecimento',
                                                                    message: `O colaborador ${item.emp.shortName} não possui conhecimento técnico para o posto "${selectedCell.stationName}".\n\nDeseja realizar uma alocação automática de todo o turno para posicioná-lo corretamente?`,
                                                                    confirmLabel: 'Sim, alocar automaticamente',
                                                                    cancelLabel: 'Cancelar',
                                                                    isDanger: false
                                                                });

                                                                if (!proceed) return;

                                                                // Fecha antes de gravar: o DailySchedule mostra o aviso de
                                                                // salvamento, e não sobra ✓ na tela para um segundo toque.
                                                                onClose();

                                                                // Criar reforço/permuta sem alocação fixa no posto (inserir como EXTRA)
                                                                let criado: boolean | void = undefined;
                                                                if (isUnpaidReinforcement && onCreatePermuta) {
                                                                    criado = await onCreatePermuta(item.emp.id, selectedCell.date, details, '', false, selectedCell.rowIndex);
                                                                } else if (onCreateReforco) {
                                                                    // Ao passar 'AVAILABLE' ou undefined, handleCreateReforco/WithAllocation insere no pool
                                                                    criado = await onCreateReforco(item.emp.id, selectedCell.date, details, 'AVAILABLE');
                                                                }
                                                                // Recusado (ex.: 7º dia sem autorização): não há reforço para posicionar.
                                                                if (criado === false) return;

                                                                // Na sequência, realiza a alocação automática conforme solicitado
                                                                await onAutoAllocate(targetDate, selectedCell.shiftId);
                                                                return;
                                                            }

                                                            onClose();
                                                            if (isUnpaidReinforcement && onCreatePermuta) {
                                                                await onCreatePermuta(
                                                                    item.emp.id,
                                                                    selectedCell.date,
                                                                    details,
                                                                    '', // Sem funcionário de origem (auto-permuta/reforço não remunerado)
                                                                    true,
                                                                    selectedCell.rowIndex
                                                                );
                                                            } else if (onCreateReforco) {
                                                                await onCreateReforco(item.emp.id, selectedCell.date, details, selectedCell.stationId);
                                                            }

                                                            return; // Retornar após criar reforço com alocação
                                                        }

                                                        if (item.knowsDirect) {
                                                            // VALIDAÇÃO DE EXPERIÊNCIA NO POSTO
                                                            if (selectedCell.stationId !== 'AVAILABLE' && !(await validateExperienceConstraint(item.emp.id))) return;

                                                            // 7 dias consecutivos: quem grava confere (DailySchedule.resolverSetimoDia),
                                                            // com a mesma conta da sanitização e o carimbo de quem autorizou.
                                                            if (onAllocate && selectedCell.stationId !== 'AVAILABLE') {
                                                                const details = comAutorizacaoHE((selectedCell.stationId === sectorSystemIds?.STATION_TRAINING || selectedCell.stationId === sectorSystemIds?.STATION_ADM_TRAINING) ? { trainingHours } : undefined);
                                                                onAllocate(item.emp.id, isUnpaidReinforcement ? 'PERMUTA' : 'EXTRA', details);
                                                            }
                                                            onClose();
                                                        }
                                                    }} className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white text-xs rounded font-bold shadow-sm flex items-center gap-1" title="Alocar no posto">
                                                        <Check size={14} />
                                                    </button>
                                                    {onOpenHistory && (
                                                        <button onClick={(e) => { e.stopPropagation(); onOpenHistory(item.emp.id, selectedCell.date); }} className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-300 text-xs rounded font-bold shadow-sm flex items-center gap-1" title="Ver/Editar Registros">
                                                            <FileText size={14} />
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        ))
                                    ) : (
                                        <div className="text-center text-slate-400 p-4 text-xs italic">Nenhum candidato de reforço disponível.</div>
                                    )
                                ) : (showPermuta) ? (
                                    <>{permutaSugeridaId && !permutaCandidates.some(c => c.emp.id === permutaSugeridaId) && (
                                        <div className="mb-2 p-2 text-xs rounded border border-amber-300 bg-amber-50 text-amber-800">
                                            O colega do pedido não aparece entre os candidatos (mesmo grupo do turno, ausente na data ou já com permuta). Recuse o pedido na lista de Permutas.
                                        </div>
                                    )}{permutaCandidates.length > 0 ? (
                                        permutaCandidates.map(item => (
                                            <div key={item.emp.id} className={`flex items-center justify-between p-2 border rounded hover:bg-slate-50 cursor-pointer group transition-colors ${item.emp.id === permutaSugeridaId ? 'border-cyan-500 ring-2 ring-cyan-200 bg-cyan-50/50' : ''}`}>
                                                <div>
                                                    <div className="font-bold text-slate-800 text-sm flex items-center gap-2">
                                                        {item.emp.shortName}
                                                        {item.emp.id === permutaSugeridaId && (
                                                            <span className="text-[9px] bg-cyan-600 text-white px-1.5 py-0.5 rounded font-bold">Pedido</span>
                                                        )}
                                                        {item.isFromPreviousShift && (
                                                            <span className="text-[9px] bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded border border-purple-200 font-bold flex items-center gap-0.5">
                                                                ⚡ Dobra
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="text-[10px] text-slate-500">
                                                        Grupo: {item.group} {item.knowsDirect ? <span className="ml-2 text-emerald-600">(Sabe o posto)</span> : <span className="ml-2 text-amber-600">(Sem conhecimento direto)</span>}
                                                        {item.consecutiveDays >= 7 && (
                                                            <span className="ml-2 text-red-600 font-bold flex items-center gap-1" title={`Alerta: A alocação resultará em ${item.consecutiveDays} dias consecutivos de trabalho!`}>
                                                                <AlertTriangle size={12} /> {item.consecutiveDays} dias seguidos
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                                <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                                    <button onClick={async () => {
                                                        // VALIDAÇÃO DE EXPERIÊNCIA NO POSTO
                                                        if (item.knowsDirect && !(await validateExperienceConstraint(item.emp.id))) return;

                                                        const details: any = {};
                                                        details.shiftId = selectedCell.shiftId;
                                                        if (selectedCell.type === 'ADM') {
                                                            details.group = 'ADM';
                                                            details.admStationId = selectedCell.stationName;
                                                        } else {
                                                            details.group = shiftGroup;
                                                            details.stationId = selectedCell.stationName;
                                                        }
                                                        details.duration = reinforcementHours;
                                                        details.justification_id = reinforcementJustificationId;
                                                        details.comment = reinforcementComment;

                                                        if (selectedCell.stationId === sectorSystemIds?.STATION_TRAINING || selectedCell.stationId === sectorSystemIds?.STATION_ADM_TRAINING) {
                                                            details.trainingHours = trainingHours;
                                                        }

                                                        // 7 dias consecutivos: quem grava confere (DailySchedule.resolverSetimoDia),
                                                        // com a mesma conta da sanitização e o carimbo de quem autorizou.
                                                        if (!item.knowsDirect && onAutoAllocate) {
                                                            const proceed = await confirm({
                                                                title: 'Requisito de Conhecimento',
                                                                message: `O colaborador ${item.emp.shortName} não possui conhecimento técnico para o posto "${selectedCell.stationName}".\n\nDeseja realizar uma alocação automática de todo o turno para posicioná-lo corretamente?`,
                                                                confirmLabel: 'Sim, alocar automaticamente',
                                                                cancelLabel: 'Cancelar',
                                                                isDanger: false
                                                            });

                                                            if (!proceed) return;

                                                            // Fecha antes de gravar (ver o ✓ do reforço).
                                                            onClose();
                                                            if (onCreatePermuta) {
                                                                const criado = await onCreatePermuta(
                                                                    item.emp.id,
                                                                    selectedCell.date,
                                                                    details,
                                                                    currentOccupant?.id || '',
                                                                    false,
                                                                    selectedCell.rowIndex
                                                                );
                                                                if (criado === false) return;
                                                            }
                                                            await onAutoAllocate(targetDate, selectedCell.shiftId);
                                                            return;
                                                        }

                                                        setShowPermuta(false);
                                                        onClose();
                                                        if (onCreatePermuta) {
                                                            await onCreatePermuta(
                                                                item.emp.id,
                                                                selectedCell.date,
                                                                details,
                                                                currentOccupant?.id || '',
                                                                item.knowsDirect,
                                                                selectedCell.rowIndex
                                                            );
                                                        }
                                                    }} className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white text-xs rounded font-bold shadow-sm flex items-center gap-1" title="Solicitar permuta e alocar">
                                                        <Check size={14} />
                                                    </button>
                                                    {onOpenHistory && (
                                                        <button onClick={(e) => { e.stopPropagation(); onOpenHistory(item.emp.id, selectedCell.date); }} className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-300 text-xs rounded font-bold shadow-sm flex items-center gap-1" title="Ver/Editar Registros">
                                                            <FileText size={14} />
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        ))
                                    ) : (
                                        <div className="text-center text-slate-400 p-4 text-xs italic">Nenhum candidato de permuta disponível.</div>
                                    )}</>
                                ) : (!selectedCell.employeeId || (currentOccupant && ((selectedCell.type === 'SHIFT' && selectedCell.stationId !== 'AVAILABLE' && selectedCell.stationId !== sectorSystemIds?.STATION_TRAINING && selectedCell.stationId !== sectorSystemIds?.STATION_ADM_TRAINING) || (selectedCell.type === 'ADM' && (selectedCell.stationId === sectorSystemIds?.STATION_TRAINING || selectedCell.stationId === sectorSystemIds?.STATION_ADM_TRAINING) && !selectedCell.employeeId))) && !showReforco) || (selectedCell.stationId === sectorSystemIds?.STATION_ADM_TRAINING && !selectedCell.employeeId && !showReforco) ? (
                                    /* Lista de Candidatos do Grupo (Alocação Normal ou Troca Rápida) */
                                    availableCandidates.length > 0 ? (
                                        availableCandidates.map((item) => (
                                            <div key={item.emp.id} className="flex items-center justify-between p-2 border rounded hover:bg-slate-50 cursor-pointer group transition-colors">
                                                <div>
                                                    <div className="font-bold text-slate-800 text-sm flex items-center gap-1">
                                                        {item.allocationStatus === 'EXTRA' && <span>💰{item.isDoubleShift ? '⚡' : ''}</span>}
                                                        {item.allocationStatus === 'PERMUTA' && <span>🔄</span>}
                                                        {item.emp.shortName}
                                                    </div>
                                                    <div className="text-[10px] text-slate-500">
                                                        Grupo: {item.group}
                                                        {item.consecutiveDays >= 7 && (
                                                            <span className="ml-2 text-red-600 font-bold flex items-center gap-1" title={`Alerta: A alocação resultará em ${item.consecutiveDays} dias consecutivos de trabalho!`}>
                                                                <AlertTriangle size={12} /> {item.consecutiveDays} dias seguidos
                                                            </span>
                                                        )}
                                                    </div>
                                                    {/* Barra de Saldo ou Treinamento */}
                                                    {isTrainingStation ? (
                                                        item.trainingProgress ? (
                                                        <div className="mt-1 flex flex-col gap-0.5">
                                                            <div className="flex justify-between items-center text-[9px]">
                                                                <span className="text-slate-500 font-medium">Horas de Treinamento</span>
                                                                <span className="font-bold text-indigo-600">
                                                                    {item.trainingProgress.completed}h / {item.trainingProgress.total}h
                                                                </span>
                                                            </div>
                                                            <div className="w-full h-1 bg-indigo-50 rounded-full overflow-hidden border border-indigo-100">
                                                                <div
                                                                    className="h-full bg-indigo-500 transition-all duration-500 shadow-[0_0_8px_rgba(99,102,241,0.3)]"
                                                                    style={{ width: `${Math.max(0, Math.min(100, (item.trainingProgress.completed / item.trainingProgress.total) * 100))}%` }}
                                                                />
                                                            </div>
                                                        </div>
                                                        ) : null
                                                    ) : (
                                                        <div className="mt-1 flex flex-col gap-0.5">
                                                            <div className="flex justify-between items-center text-[9px]">
                                                                <span className="text-slate-500">Saldo (Horas)</span>
                                                                <span className={`font-bold ${item.monthReinforcements >= (generalSettings.max_reinforcement_hours_per_month || 40) ? 'text-red-600' : 'text-slate-500'}`}>
                                                                    {item.monthReinforcements}h / {generalSettings.max_reinforcement_hours_per_month || 40}h
                                                                </span>
                                                            </div>
                                                            <div className="w-full h-1 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
                                                                <div
                                                                    className={`h-full transition-all duration-500 ${item.monthReinforcements >= (generalSettings.max_reinforcement_hours_per_month || 40)
                                                                        ? 'bg-red-500'
                                                                        : item.monthReinforcements >= (generalSettings.max_reinforcement_hours_per_month || 40) * 0.8
                                                                            ? 'bg-amber-500'
                                                                            : 'bg-blue-500'
                                                                        }`}
                                                                    style={{ width: `${Math.max(0, Math.min(100, (item.monthReinforcements / (generalSettings.max_reinforcement_hours_per_month || 40)) * 100))}%` }}
                                                                />
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                                    {selectedCell.stationId !== 'AVAILABLE' && (
                                                        <button onClick={async () => {
                                                            // VALIDAÇÃO DE EXPERIÊNCIA NO POSTO (Exceto para postos de Treinamento)
                                                            const isTrainingPost = selectedCell.stationId === sectorSystemIds?.STATION_TRAINING || selectedCell.stationId === sectorSystemIds?.STATION_ADM_TRAINING;
                                                            if (!isTrainingPost && !(await validateExperienceConstraint(item.emp.id))) return;

                                                            // 7 dias consecutivos: quem grava confere (DailySchedule.resolverSetimoDia),
                                                            // com a mesma conta da sanitização e o carimbo de quem autorizou.
                                                            const details = (selectedCell.stationId === sectorSystemIds?.STATION_TRAINING || selectedCell.stationId === sectorSystemIds?.STATION_ADM_TRAINING) ? { trainingHours } : undefined;
                                                            onAllocate(item.emp.id, item.allocationStatus, details);
                                                            onClose();
                                                        }} className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white text-xs rounded font-bold shadow-sm flex items-center gap-1" title="Alocar no posto">
                                                            <Check size={14} />
                                                        </button>
                                                    )}
                                                    {onOpenHistory && (
                                                        <button onClick={(e) => { e.stopPropagation(); onOpenHistory(item.emp.id, selectedCell.date); }} className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-300 text-xs rounded font-bold shadow-sm flex items-center gap-1" title="Ver/Editar Registros">
                                                            <FileText size={14} />
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        ))
                                    ) : (
                                        !currentOccupant && !isAdmReinforcement && (
                                            <div className="text-center text-slate-400 p-4 text-xs italic">
                                                {(selectedCell.stationId === sectorSystemIds?.STATION_TRAINING || selectedCell.stationId === sectorSystemIds?.STATION_ADM_TRAINING)
                                                    ? "Nenhum empregado que atenda aos requisitos de treinamento ativo."
                                                    : "Nenhum candidato disponível."}
                                            </div>
                                        )
                                    )
                                ) : null}
                            </div>
                        </div>
                    )}
                </div>

                {/* Rodapé do Modal com Ações de Remoção e Salvar */}
                <div className="p-3 border-t border-slate-200 bg-slate-50 flex justify-between">
                    {currentOccupant && selectedCell.stationId !== 'AVAILABLE' ? (
                        <div className="flex gap-2">
                            <button onClick={onRemoveAllocation} className="text-red-600 text-xs font-bold flex items-center gap-1 hover:bg-red-50 px-2 py-1 rounded"><X size={14} /> Remover Alocação</button>
                            {(selectedCell.stationId === sectorSystemIds?.STATION_TRAINING || selectedCell.stationId === sectorSystemIds?.STATION_ADM_TRAINING) && (
                                <button
                                    onClick={handleUpdateTrainingHours}
                                    className="px-3 py-1 bg-indigo-600 hover:bg-indigo-700 text-white text-xs rounded font-bold shadow-sm flex items-center gap-1"
                                >
                                    <Check size={14} /> Salvar Horas
                                </button>
                            )}
                        </div>
                    ) : (
                        <div></div>
                    )}
                    <button onClick={handleClose} className="text-slate-500 text-xs">Cancelar</button>
                </div>
                </div>
            </div>
        </div>
    );
};

export default AllocationModal;
