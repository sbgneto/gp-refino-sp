
import React, { useState, useEffect, useMemo, useRef } from 'react';
import EmployeeAvatar from './EmployeeAvatar';
import { supabase } from '../supabase';
import { Employee, EmployeeRecord, ShiftGroupConfig, WorkStation, WorkStationWithConfig, AbsenceType, AssignmentType, SectorUser, UserRole, DailyAllocation, ShiftConfig, ShiftCycle, ReinforcementJustification, GeneralSettings, WorkStationConfig, StopAllocation } from '../types';
import { carimbarAutorizacao, excecoesPorMudancaDeRegistros, excessoDeHorasExtras, manterAutorizacaoDeHorasExtras } from '../utils/laborCompliance';
import { carimbarAlocacoesDaRemocao, confirmarExcecoesDeRegistro, confirmarHorasExtrasDoPhtt, confirmarHorasExtrasDoReforco, ResultadoConfirmacao } from '../utils/laborComplianceConfirm';
import { X, Plus, Trash2, Edit2, Save, History, Plane, ArrowLeftRight, CalendarOff, CheckCircle, AlertCircle, MessageSquare, GraduationCap, Clock, PlusCircle, BookOpen, Users, ExternalLink, Info, ShieldCheck, BarChart3, MapPin } from 'lucide-react';
import TrocaPostoAdmModal from './TrocaPostoAdmModal';
import AbsenceTypeSelect from './AbsenceTypeSelect';
import { getTodayLocal, formatDate, toLocalISOString } from '../utils/dateUtils';
import { useConfirm } from './ConfirmProvider';
import { isRoleSuperiorOrEqual, hasPermission, Permission } from '../utils/permissions';
import { getFriendlyValue, validatePHTTOverlap, validateAbsenceOverlap, validatePHTTLogic, validateReforcoLogic, validatePHTLogic, validateTrainingOverlap } from '../utils/validationUtils';
import { getShiftIdForGroupOnDate, getOriginalGroupOnDate, calculatePHTTSaldo, getYearlyAccumulatedSaldoAF, calculatePHTTBankHours, getExperienceYears, getPhtVigente } from '../utils/scheduleUtils';
import { getProficiencyLevel, PROFICIENCY_INFO } from '../utils/proficiency';
import { auditService } from '../services/AuditService';
import { getSectorSystemIds } from '../data';
import { removerRegistro } from '../utils/phtExclusao';
import { conhecimentoSobreposto, mensagemConhecimentoDuplicado } from '../utils/conhecimentoDuplicado';
import { alocacoesQueSaemComOConhecimento, apagarAlocacoesPorId } from '../utils/conhecimentoExclusao';
import { calculateTrainingProgress, mesclarAlocacoesDeTreinamento, podeEfetivarTreinamento, TrainingInstance } from '../utils/trainingUtils';
import { useTrainingAllocations, inicioDoTreinamentoMaisAntigo } from '../hooks/useTrainingAllocations';
import { useEfetivarTreinamento } from '../hooks/useEfetivarTreinamento';
import { parseRecordDetails } from '../utils/jsonUtils';
import { exigirOk, mensagemDeFalha } from '../utils/supabaseErro';
import { logger } from '../utils/logger';

interface EmployeeHistoryModalProps {
    isOpen: boolean;
    onClose: () => void;
    employee: Employee;
    onSave: (updatedEmployee: Employee) => void;
    shiftGroups: ShiftGroupConfig[];
    workStations: WorkStationWithConfig[];
    adminStations: WorkStationWithConfig[];
    absenceTypes: AbsenceType[];
    assignmentTypes: AssignmentType[];
    shifts?: ShiftConfig[];
    shiftCycles?: ShiftCycle[];
    initialDate?: string;
    initialRecordType?: EmployeeRecord['type'];
    /** Abre já editando este registro (ex.: o que gerou uma não conformidade trabalhista). */
    initialRecordId?: string;
    currentUser: SectorUser | null;
    sectorId: string;
    onRecordDeleted?: (record: EmployeeRecord) => void;
    allocations: DailyAllocation[];
    onUpdateAllocations: (allocations: DailyAllocation[]) => void;
    onNavigateToProfile?: (employeeId: string) => void;
    generalSettings?: GeneralSettings;
    workStationConfigs?: WorkStationConfig[];
    /** Alocações de parada (data YYYY-MM-DD), para a conferência de 7º dia/interstício contar as paradas. */
    stopAllocations?: StopAllocation[];
    /** Feriados extras do setor (7º dia do ADM). */
    extraHolidays?: { day: number; month: number; name: string }[];
}

// Componente Simples de Notificação Toast
const Toast = ({ message, type, onClose }: { message: string, type: 'success' | 'error', onClose: () => void }) => {
    useEffect(() => {
        const timer = setTimeout(onClose, 3000);
        return () => clearTimeout(timer);
    }, [onClose]);

    return (
        <div className={`fixed top-4 right-4 z-[100] flex items-center gap-2 px-4 py-3 rounded shadow-lg text-white font-bold animate-in slide-in-from-right duration-300 ${type === 'success' ? 'bg-green-600' : 'bg-red-600'}`}>
            {type === 'success' ? <CheckCircle size={20} /> : <AlertCircle size={20} />}
            <span>{message}</span>
        </div>
    );
};

/**
 * Modal para gerenciar o histórico de um funcionário (PHT, PHTT, Ausências, Reforços, etc.)
 */
const EmployeeHistoryModal: React.FC<EmployeeHistoryModalProps> = ({
    isOpen, onClose, employee, onSave, shiftGroups, workStations, adminStations, absenceTypes, assignmentTypes, initialDate, initialRecordType, initialRecordId, currentUser, sectorId, onRecordDeleted, allocations, onUpdateAllocations, shifts = [], shiftCycles = [], onNavigateToProfile, generalSettings, workStationConfigs, stopAllocations = [], extraHolidays
}) => {
    const [formData, setFormData] = useState<Employee>(employee);
    // Progresso do treinamento: o histórico inteiro do empregado, não só a
    // janela de ±45 dias da escala.
    const { data: historicoTreinamento } = useTrainingAllocations(sectorId, inicioDoTreinamentoMaisAntigo([formData]), formData?.id);
    const alocacoesDeTreinamento = useMemo(
        () => mesclarAlocacoesDeTreinamento(historicoTreinamento, allocations),
        [historicoTreinamento, allocations],
    );
    const canEditRecords = currentUser ? hasPermission(currentUser.role, Permission.MANAGE_EMPLOYEES_RECORDS, sectorId) : false;
    const canManageClosedRecords = currentUser ? hasPermission(currentUser.role, Permission.MANAGE_CLOSED_RECORDS, sectorId) : false;
    const canManageFixedPosition = currentUser ? hasPermission(currentUser.role, Permission.MANAGE_FIXED_POSITION, sectorId) : false;
    const canAuthorizeLaborExceptions = currentUser ? hasPermission(currentUser.role, Permission.AUTHORIZE_LABOR_EXCEPTIONS, sectorId) : false;

    /**
     * Mudança de registro que gera interstício < 11h ou 7º dia (utils/laborCompliance.ts):
     * um PHTT, um reforço ou uma ausência removida mudam os turnos da pessoa
     * sem passar por alocação nenhuma — a trava da Escala Diária não os vê.
     */
    const conferirMudancaDeRegistros = async (recordsDepois: EmployeeRecord[], operacao: 'salvar' | 'excluir' = 'salvar'): Promise<ResultadoConfirmacao> => {
        const excecoes = excecoesPorMudancaDeRegistros({
            antes: formData,
            depois: { ...formData, history: { ...formData.history, records: recordsDepois } },
            dailyAllocations: allocations,
            stopAllocations,
            shiftCycles,
            shifts,
            extraHolidays,
            hoje: getTodayLocal(),
            absenceTypes,
            adminStations,
        });
        return confirmarExcecoesDeRegistro({
            confirm,
            avisar: msg => showToast(msg, 'error'),
            podeAutorizar: canAuthorizeLaborExceptions,
            excecoes,
            nome: formData.shortName || formData.name,
            operacao,
        });
    };

    /** "Lançar ausência primeiro": troca o formulário aberto por um de AUSÊNCIA na data do turno em conflito. */
    const abrirAusenciaNaData = (data: string) => {
        setEditingRecordId(null);
        handlePrepareForm('AUSENCIA');
        setNewRecordData({ startDate: data, endDate: data, value: '' });
        setIsRecordModalOpen(true);
        showToast('Lance a ausência deste turno e depois salve de novo a mudança anterior.', 'success');
    };

    /**
     * Verifica se o usuário tem permissão para criar/editar um tipo específico de ausência
     */
    const checkAbsencePermission = (rec: EmployeeRecord) => {
        if (rec.type !== 'AUSENCIA') return true;
        const absenceType = absenceTypes.find(a => a.name === rec.value);
        if (!absenceType) return true;

        if (!currentUser) return false;
        return isRoleSuperiorOrEqual(currentUser.role, absenceType.creationRole as UserRole);
    };

    // --- ESTADO DO MODAL DE REGISTRO ---
    const [isRecordModalOpen, setIsRecordModalOpen] = useState(false);
    const [editingRecordId, setEditingRecordId] = useState<string | null>(null);
    const [newRecordType, setNewRecordType] = useState<EmployeeRecord['type']>('PHT');

    const [newRecordData, setNewRecordData] = useState<{ startDate: string, endDate: string, value: string }>({
        startDate: initialDate || getTodayLocal(),
        endDate: '',
        value: ''
    });
    const [newRecordExtra, setNewRecordExtra] = useState<string>('');
    const [newRecordAdmStationId, setNewRecordAdmStationId] = useState<string>('');
    const [newRecordComment, setNewRecordComment] = useState<string>('');
    const [newRecordRound, setNewRecordRound] = useState<string>('1');
    const [newRecordGroup, setNewRecordGroup] = useState<string>('');
    const [newRecordTrainingStation, setNewRecordTrainingStation] = useState<string>(''); // Para Treinamento
    const [newRecordDuration, setNewRecordDuration] = useState<number>(12);
    const [newRecordTotalHours, setNewRecordTotalHours] = useState<number>(0);
    const [newRecordJustificationId, setNewRecordJustificationId] = useState<string>('');
    const [newRecordInitialHours, setNewRecordInitialHours] = useState<number>(0);
    const [newRecordPriority, setNewRecordPriority] = useState<boolean>(false);
    const [newRecordEffectuated, setNewRecordEffectuated] = useState<boolean>(false);
    const [reinforcementJustifications, setReinforcementJustifications] = useState<ReinforcementJustification[]>([]);

    // Resumo de alocações para conhecimento (horas no posto)
    const [knowledgeAllocSummary, setKnowledgeAllocSummary] = useState<{ stationId: string; count: number }[]>([]);

    const [phttSaldoMode, setPhttSaldoMode] = useState<'NONE' | 'SALDO_AF' | 'BANK_HOURS'>('BANK_HOURS');
    const [calculatedSaldo, setCalculatedSaldo] = useState(0);

    const [conflictingRecords, setConflictingRecords] = useState<EmployeeRecord[]>([]);
    const [isConflictModalOpen, setIsConflictModalOpen] = useState(false);

    // --- ESTADO TROCA_ADM ---
    const [trocaAdmModalOpen, setTrocaAdmModalOpen] = useState(false);
    const [trocaAdmEditingRecord, setTrocaAdmEditingRecord] = useState<EmployeeRecord | undefined>(undefined);

    // --- ESTADO DE EXCLUSÃO ---
    const [recordToDelete, setRecordToDelete] = useState<string | null>(null);
    const confirm = useConfirm();
    const efetivarTreinamento = useEfetivarTreinamento(
        sectorId,
        currentUser?.shortName || currentUser?.name || 'Usuário',
        currentUser ? hasPermission(currentUser.role, Permission.EDIT_PROFICIENCY, sectorId) : false,
    );
    const [toast, setToast] = useState<{ message: string, type: 'success' | 'error' } | null>(null);

    const showToast = (message: string, type: 'success' | 'error') => {
        setToast({ message, type });
    };

    const halfPeriodDays = React.useMemo(() => {
        const days = generalSettings?.autoReleaseReinforcementDays || 0;
        return days > 0 ? Math.floor(days / 2) : 0;
    }, [generalSettings?.autoReleaseReinforcementDays]);

    const canManageHalfPeriod = currentUser
        ? hasPermission(currentUser.role as import('../types').UserRole, Permission.MANAGE_HALF_PERIOD_RECORDS, sectorId)
        : false;

    // --- LOGS DE AUDITORIA ---
    const [auditMap, setAuditMap] = useState<Record<string, { userName: string, createdAt: string }>>({});

    const maxDebitDuration = React.useMemo(() => {
        if (newRecordType === 'AUSENCIA' && newRecordData.value === 'DÉBITO DE HORAS' && newRecordData.startDate) {
            const date = new Date(newRecordData.startDate + 'T00:00:00');
            const group = getOriginalGroupOnDate(formData, date);
            if (group) {
                const shiftId = getShiftIdForGroupOnDate(date, group, shiftCycles);
                const shift = shifts.find(s => s.id === shiftId);
                return shift?.duration || 12;
            }
        }
        return 12;
    }, [newRecordType, newRecordData.value, newRecordData.startDate, formData, shiftCycles, shifts]);

    // Busca justificativas de reforço ao montar o componente
    useEffect(() => {
        const fetchJustifications = async () => {
            const { data } = await supabase
                .from('reinforcement_justifications')
                .select('*')
                .order('reason');
            if (data) {
                setReinforcementJustifications(data);
            }
        };
        fetchJustifications();
    }, []);

    // Busca logs de auditoria quando os registros mudam
    useEffect(() => {
        const fetchAuditLogs = async () => {
            const recordIds = formData.history.records.map(r => r.id);
            if (recordIds.length > 0) {
                const logs = await auditService.fetchLogsByRecordIds(recordIds);
                setAuditMap(logs);
            }
        };
        fetchAuditLogs();
    }, [formData.history.records]);

    useEffect(() => {
        setFormData(employee);
    }, [employee]);

    // --- CÁLCULO DE SALDO AF / BANCO DE HORAS EM TEMPO REAL ---
    useEffect(() => {
        if (newRecordType === 'PHTT' && newRecordData.startDate && newRecordData.endDate && newRecordData.value && formData) {
            const date = new Date(newRecordData.startDate + 'T00:00:00');
            const origGroup = getOriginalGroupOnDate(formData, date, editingRecordId || undefined);
            if (origGroup) {
                if (phttSaldoMode === 'SALDO_AF') {
                    const saldo = calculatePHTTSaldo(
                        newRecordData.startDate,
                        newRecordData.endDate,
                        origGroup,
                        newRecordData.value,
                        shiftCycles
                    );
                    setCalculatedSaldo(saldo);
                } else if (phttSaldoMode === 'BANK_HOURS') {
                    const saldo = calculatePHTTBankHours(
                        newRecordData.startDate,
                        newRecordData.endDate,
                        origGroup,
                        newRecordData.value,
                        shiftCycles,
                        generalSettings?.admin_reinforcement_hours_default || 8
                    );
                    setCalculatedSaldo(saldo);
                } else {
                    setCalculatedSaldo(0);
                }
            } else {
                setCalculatedSaldo(0);
            }
        } else {
            setCalculatedSaldo(0);
        }
    }, [newRecordType, newRecordData.startDate, newRecordData.endDate, newRecordData.value, formData, shiftCycles, editingRecordId, phttSaldoMode, generalSettings?.admin_reinforcement_hours_default]);

    // --- BUSCA DE RESUMO DE ALOCAÇÕES PARA CONHECIMENTO ---
    useEffect(() => {
        if (!isRecordModalOpen || newRecordType !== 'CONHECIMENTO' || !sectorId) return;
        let cancelled = false;

        const fetchSummary = async () => {
            const { data, error } = await supabase.rpc('get_knowledge_allocation_summary', {
                p_sector_id: sectorId,
            });
            if (cancelled || error) return;

            const empSummary = (data || [])
                .filter((row: any) => row.employee_id === formData.id)
                .map((row: any) => ({
                    stationId: row.station_id,
                    count: Number(row.alloc_count) || 0,
                }));

            // Agregar por stationId (soma de turnos diferentes)
            const byStation: Record<string, number> = {};
            empSummary.forEach((s: any) => { byStation[s.stationId] = (byStation[s.stationId] || 0) + s.count; });
            setKnowledgeAllocSummary(Object.entries(byStation).map(([stationId, count]) => ({ stationId, count: count as number })));
        };

        fetchSummary();
        return () => { cancelled = true; };
    }, [isRecordModalOpen, newRecordType, sectorId, formData.id]);

    // Informações calculadas para o CONHECIMENTO selecionado
    const knowledgeInfo = useMemo(() => {
        if (newRecordType !== 'CONHECIMENTO' || !newRecordData.value) return null;

        const station = [...workStations, ...adminStations].find(s => s.name === newRecordData.value || s.id === newRecordData.value);
        if (!station) return null;

        // Duração em meses do conhecimento
        let durationMonths = 0;
        if (newRecordData.startDate) {
            const start = new Date(newRecordData.startDate + 'T00:00:00');
            const now = new Date();
            durationMonths = (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth());
            if (now.getDate() < start.getDate()) durationMonths--;
            if (durationMonths < 0) durationMonths = 0;
        }

        // Horas acumuladas no posto (baseado em alocações)
        const summary = knowledgeAllocSummary.find(s => s.stationId === station.id);
        const allocCount = summary?.count || 0;
        // Estimar horas: cada alocação corresponde a um turno (usar duração média do setor, ~8h como fallback)
        const avgShiftHours = shifts.length > 0 ? shifts.reduce((sum, s) => sum + (s.duration || 8), 0) / shifts.length : 8;
        const totalHours = Math.round(allocCount * avgShiftHours);

        // Experiência requerida
        const reqYears = station.requiredExperienceYears ?? 3;
        const reqMonths = reqYears * 12;

        // Já efetivado pelo tempo?
        const expYears = newRecordData.startDate ? getExperienceYears(newRecordData.startDate) : 0;
        const isEffectuatedByTime = expYears >= reqYears;

        return { station, durationMonths, totalHours, allocCount, reqYears, reqMonths, isEffectuatedByTime };
    }, [newRecordType, newRecordData.value, newRecordData.startDate, workStations, adminStations, knowledgeAllocSummary, shifts]);

    if (!isOpen) return null;



    // --- AUXILIARES ---
    /**
     * Obtém o grupo PHT atual do funcionário
     */
    const getCurrentPHTGroup = () => {
        const today = getTodayLocal();
        const pht = getPhtVigente(formData.history.records, today);
        return pht ? pht.value : '';
    };



    // --- HANDLERS ---

    /**
     * Prepara o formulário para criar ou editar um registro
     */
    const handleCommitTraining = async (record: EmployeeRecord, progress: TrainingInstance) => {
        if (!formData) return;
        const d = parseRecordDetails(record.details);
        try {
            const resultado = await efetivarTreinamento({
                employee: formData,
                record,
                progress,
                stationId: d?.station_id || d?.stationId,
                sectorId,
                rotulo: getFriendlyValue(record.type, record.value, record.details, shiftGroups, workStations, adminStations),
                salvar: async (atualizado) => {
                    setFormData(atualizado);
                    await onSave(atualizado);
                },
            });
            if (resultado === 'ok') showToast('Treinamento efetivado e Conhecimento (VO) registrado!', 'success');
            else if (resultado === 'sem_vo') showToast('Conhecimento registrado, mas a avaliação VE/VB segue valendo: grave VO no Mapa de Proficiência.', 'error');
        } catch (error: any) {
            logger.error('Falha ao efetivar treinamento', { error: String(error) });
            showToast('Erro ao efetivar treinamento.', 'error');
        }
    };

    const handlePrepareForm = (type: EmployeeRecord['type'], record?: EmployeeRecord) => {
        if (type === 'TROCA_ADM' || record?.type === 'TROCA_ADM') {
            setTrocaAdmEditingRecord(record);
            setTrocaAdmModalOpen(true);
            return;
        }
        if (record && !checkAbsencePermission(record)) {
            showToast('Sem permissão para editar este tipo de ausência.', 'error');
            return;
        }

        setNewRecordType(type);
        if (record) {
            setEditingRecordId(record.id);
            setNewRecordData({
                startDate: record.startDate,
                endDate: record.endDate || '',
                value: record.value,
            });
            setNewRecordExtra('');
            setNewRecordAdmStationId('');
            setNewRecordRound('1');
            setNewRecordGroup('');
            setNewRecordTrainingStation('');
            setNewRecordDuration(12);
            setNewRecordTotalHours(0);
            setNewRecordJustificationId('');
            setPhttSaldoMode('BANK_HOURS');
            setCalculatedSaldo(0);
            setNewRecordEffectuated(false);

            const d: any = parseRecordDetails(record.details) || {};
            if (record.details && d) {
                    if (d.group) setNewRecordExtra(d.group);

                    // Resolver admStationId (pode ser ID ou Nome)
                    if (d.admStationId) {
                        if (d.admStationId === 'EXTRA') {
                            setNewRecordAdmStationId('EXTRA');
                        } else {
                            const station = adminStations.find(s => s.id === d.admStationId || s.name === d.admStationId);
                            setNewRecordAdmStationId(station ? station.name : d.admStationId);
                        }
                    }

                    if (d.round) setNewRecordRound(String(d.round));
                    if (d.group && type === 'AUSENCIA' && record.value === 'FÉRIAS') setNewRecordGroup(d.group);

                    // Resolver stationId para TREINAMENTO (pode ser ID ou Nome)
                    const sId = d.stationId || d.station_id;
                    if (sId && type === 'TREINAMENTO') {
                        const station = workStations.find(s => s.id === sId || s.name === sId);
                        setNewRecordTrainingStation(station ? station.id : sId);
                    }

                    if (d.duration) setNewRecordDuration(d.duration);
                    if (d.totalHours) setNewRecordTotalHours(d.totalHours);
                    if (d.initialHours) setNewRecordInitialHours(d.initialHours);
                    if (d.priority) setNewRecordPriority(!!d.priority);
                    if (d.effectuated) setNewRecordEffectuated(!!d.effectuated);

                    const justificationKey = d.justification_id || d.reason;
                    if (justificationKey) {
                        const justification = reinforcementJustifications.find(j => j.id === justificationKey || j.reason === justificationKey);
                        setNewRecordJustificationId(justification ? justification.id : '');
                    }

                    // Carregar Saldo AF / Banco de Horas
                    if (type === 'PHTT') {
                        if (d.isBankHours) {
                            setPhttSaldoMode('BANK_HOURS');
                            setCalculatedSaldo(d.bankHoursValue || 0);
                        } else if (d.isSaldoAF) {
                            setPhttSaldoMode('SALDO_AF');
                            setCalculatedSaldo(d.saldoAFValue || 0);
                        } else {
                            setPhttSaldoMode('BANK_HOURS');
                            setCalculatedSaldo(0);
                        }
                    }
                }

            setNewRecordComment(record.comment || d.comment || '');

            // Fallback para CONHECIMENTO (value pode ser ID ou Nome)
            if (type === 'CONHECIMENTO' && record.value) {
                const station = [...workStations, ...adminStations].find(s => s.id === record.value || s.name === record.value);
                if (station) setNewRecordData(prev => ({ ...prev, value: station.name }));
            }

            // Fallback legado para TREINAMENTO
            if (!newRecordTrainingStation && type === 'TREINAMENTO' && record.value) {
                const station = workStations.find(s => s.name === record.value || s.id === record.value);
                if (station) setNewRecordTrainingStation(station.id);
            }
        } else {
            setEditingRecordId(null);
            // Usar initialDate se fornecido, caso contrário hoje
            const startD = initialDate || getTodayLocal();
            // Se o tipo requer data final, o padrão é a mesma data de início inicialmente.
            // TREINAMENTO NÃO tem data final padrão (em aberto).
            const defaultEndDate = ['PHTT', 'AUSENCIA'].includes(type) ? startD : '';

            setNewRecordData({ startDate: startD, endDate: defaultEndDate, value: type === 'TREINAMENTO' ? 'TREINAMENTO' : '' });
            setNewRecordExtra('');
            setNewRecordAdmStationId('');
            setNewRecordComment('');
            setNewRecordRound('1');
            setNewRecordGroup(getCurrentPHTGroup());
            setNewRecordTrainingStation('');
            setNewRecordDuration(12);
            setNewRecordJustificationId('');
            setNewRecordPriority(false);
            setNewRecordEffectuated(false);
            setPhttSaldoMode('BANK_HOURS');
            setCalculatedSaldo(0);
        }
        setIsRecordModalOpen(true);
    };

    // Auto-abre o formulário de inserção se initialRecordType for fornecido
    const initialRecordTypeRef = React.useRef(initialRecordType);
    useEffect(() => {
        if (initialRecordTypeRef.current && isOpen && canEditRecords) {
            handlePrepareForm(initialRecordTypeRef.current);
            initialRecordTypeRef.current = undefined;
        }
    }, [isOpen]);

    // Auto-abre a edição do registro pedido (initialRecordId), uma vez por abertura.
    const initialRecordIdRef = React.useRef(initialRecordId);
    useEffect(() => {
        if (!initialRecordIdRef.current || !isOpen) return;
        const record = formData.history.records.find(r => r.id === initialRecordIdRef.current);
        initialRecordIdRef.current = undefined;
        if (!record) {
            showToast('O registro que gerou a não conformidade não foi encontrado — pode ter sido alterado ou excluído.', 'error');
            return;
        }
        if (!canEditRecords) {
            showToast('Sem permissão para editar registros: confira o registro na lista.', 'error');
            return;
        }
        handlePrepareForm(record.type, record);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen]);

    // --- HANDLERS DE SINCRONIZAÇÃO DE DATA ---
    /**
     * Atualiza a data de início
     */
    const handleStartDateChange = (val: string) => {
        setNewRecordData(prev => ({ ...prev, startDate: val }));
    };

    /**
     * Valida as datas após a inserção completa (perda de foco)
     */
    const handleStartDateBlur = () => {
        setNewRecordData(prev => {
            const newState = { ...prev };
            // Se a data final existir e for ANTERIOR à nova data de início, atualizar data final para coincidir com data de início
            if (newState.endDate && newState.startDate > newState.endDate) {
                newState.endDate = newState.startDate;
            }
            return newState;
        });
    };

    /**
     * Atualiza a data final
     */
    const handleEndDateChange = (val: string) => {
        setNewRecordData(prev => ({ ...prev, endDate: val }));
    };

    /**
     * Valida as datas após a inserção completa (perda de foco)
     */
    const handleEndDateBlur = () => {
        setNewRecordData(prev => {
            const newState = { ...prev };
            // Se a nova data final for ANTERIOR à data de início, atualizar data de início para coincidir com data final
            if (newState.endDate && newState.endDate < newState.startDate) {
                newState.startDate = newState.endDate;
            }
            return newState;
        });
    };

    /**
     * Prepara a exclusão de um registro
     */
    const handleDeleteRecord = (recordId: string) => {
        const record = formData.history.records.find(r => r.id === recordId);
        if (record && !checkAbsencePermission(record)) {
            showToast('Sem permissão para excluir este tipo de ausência.', 'error');
            return;
        }
        // Verificar restrição de período restrito para registros de REFORCO
        if (record && record.type === 'REFORCO' && halfPeriodDays > 0 && !canManageHalfPeriod) {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const target = new Date(record.startDate + 'T00:00:00');
            target.setHours(0, 0, 0, 0);
            const diffDays = Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
            if (diffDays >= 0 && diffDays <= halfPeriodDays) {
                showToast(`Sem permissão para remover reforço dentro do período restrito (${halfPeriodDays} dias).`, 'error');
                return;
            }
        }
        setRecordToDelete(recordId);
    };

    /**
     * Confirma e executa a exclusão de um registro
     */
    const confirmDeleteRecord = async () => {
        try {
            await excluirRegistro();
        } catch (erro: any) {
            logger.error('Falha ao excluir registro', { operation: 'excluirRegistro', code: erro?.code, detalhe: erro?.message });
            showToast(mensagemDeFalha(erro, 'excluir o registro'), 'error');
        }
    };

    const excluirRegistro = async () => {
        if (!recordToDelete) return;
        const record = formData.history.records.find(r => r.id === recordToDelete);

        // --- LÓGICA DE LIMPEZA DE ALOCAÇÃO PARA CONHECIMENTO ---
        // Só saem as alocações que nenhum outro CONHECIMENTO do mesmo posto
        // cobre: apagar um duplicado não tira ninguém da escala.
        if (record && record.type === 'CONHECIMENTO') {
            const ids = await alocacoesQueSaemComOConhecimento(employee.id, formData.history.records, record, [...workStations, ...adminStations]);
            if (ids.length > 0) {
                const confirmAlloc = await confirm({
                    message: `Atenção: A remoção deste conhecimento removerá o empregado de ${ids.length} alocações (passadas e futuras) neste posto. Deseja continuar?`,
                    confirmLabel: 'Sim, remover tudo',
                    cancelLabel: 'Cancelar',
                    isDanger: true
                });
                if (!confirmAlloc) return;

                await apagarAlocacoesPorId(ids);
                const saem = new Set(ids);
                onUpdateAllocations(allocations.filter(a => !saem.has(a.id)));
                showToast(`${ids.length} alocações removidas.`, 'success');
            }
        }

        // --- LÓGICA DE LIMPEZA DE ALOCAÇÃO PARA TREINAMENTO ---
        if (record && record.type === 'TREINAMENTO') {
            const sectorSystemIds = getSectorSystemIds(employee.sectorId);
            const trainingStationId = sectorSystemIds.STATION_TRAINING;

            // 1. Contar alocações no posto de treinamento para este empregado no período do treinamento
            const { count } = await supabase
                .from('daily_allocations')
                .select('*', { count: 'exact', head: true })
                .eq('employee_id', employee.id)
                .eq('station_id', trainingStationId)
                .gte('date', record.startDate)
                .lte('date', record.endDate || '9999-12-31');

            if (count && count > 0) {
                const confirmAlloc = await confirm({
                    message: `Atenção: A remoção deste treinamento removerá o empregado de ${count} alocações no posto de treinamento. Deseja continuar?`,
                    confirmLabel: 'Sim, remover alocações',
                    cancelLabel: 'Cancelar',
                    isDanger: true
                });
                if (!confirmAlloc) return;

                await exigirOk(supabase
                    .from('daily_allocations')
                    .delete()
                    .eq('employee_id', employee.id)
                    .eq('station_id', trainingStationId)
                    .gte('date', record.startDate)
                    .lte('date', record.endDate || '9999-12-31'), 'remover as alocações afetadas da escala');

                const updatedAllocations = allocations.filter(a => !(
                    a.employeeId === employee.id &&
                    a.stationId === trainingStationId &&
                    a.date >= record.startDate &&
                    a.date <= (record.endDate || '9999-12-31')
                ));
                onUpdateAllocations(updatedAllocations);
                showToast(`${count} alocações de treinamento removidas.`, 'success');
            }
        }

        // Apagar um PHT reabre o que ele tinha encerrado na véspera (`removerRegistro`).
        const { registros: updatedRecords, reaberto } = removerRegistro(formData.history.records, recordToDelete);

        // Remover uma ausência (ou um registro que protegia um turno) pode
        // recriar interstício ou 7º dia. Autorizado, o carimbo vai nas
        // alocações da pessoa nas datas — o registro removido não guarda nada.
        const conferencia = await conferirMudancaDeRegistros(updatedRecords, 'excluir');
        if (conferencia.acao === 'cancelado') { setRecordToDelete(null); return; }
        if (conferencia.acao === 'lancarAusencia') { setRecordToDelete(null); abrirAusenciaNaData(conferencia.data); return; }
        // O carimbo é aplicado no fim, junto com a restauração de status abaixo:
        // duas gravações seguidas sobre a mesma lista desfariam uma à outra.
        const carimbarRemocao = (lista: DailyAllocation[]): DailyAllocation[] | null =>
            currentUser ? carimbarAlocacoesDaRemocao(lista, employee.id, conferencia, currentUser) : null;
        if (conferencia.tipos.length > 0 && currentUser) {
            auditService.logDataAction('RECORD_DELETE', { id: currentUser.id, name: currentUser.name, sectorId }, 'employee_records', record?.id, {
                employeeId: employee.id,
                description: 'Remoção de registro com exceção trabalhista autorizada',
                autorizacaoTrabalhista: { tipos: conferencia.tipos, datas: conferencia.datas, porUserId: currentUser.id, porNome: currentUser.name },
            });
        }

        const updatedEmployee = { ...formData, history: { ...formData.history, records: updatedRecords } };
        setFormData(updatedEmployee);
        onSave(updatedEmployee);
        if (reaberto) showToast(`PHT ${reaberto.value} reaberto${reaberto.endDate ? ` até ${new Date(reaberto.endDate + 'T00:00:00').toLocaleDateString('pt-BR')}` : ''}.`, 'success');

        if (record && onRecordDeleted) {
            onRecordDeleted(record);
        }

        if (record) {
            // Se for remoção de ausência ou PHTT, restaurar status NORMAL nas alocações do período
            if (record.type === 'AUSENCIA' || record.type === 'PHTT') {
                const startDate = record.startDate;
                const endDate = record.endDate || record.startDate;

                const { error: allocError } = await supabase
                    .from('daily_allocations')
                    .update({ status: 'NORMAL' })
                    .eq('employee_id', employee.id)
                    .gte('date', startDate)
                    .lte('date', endDate)
                    .in('status', ['ABSENT', 'OFF']);

                if (!allocError) {
                    const updatedAllocations = allocations.map(a => {
                        if (a.employeeId === employee.id && a.date >= startDate && a.date <= endDate && (a.status === 'ABSENT' || a.status === 'OFF')) {
                            return { ...a, status: 'NORMAL' as const };
                        }
                        return a;
                    });
                    onUpdateAllocations(carimbarRemocao(updatedAllocations) || updatedAllocations);
                    setRecordToDelete(null);
                    return;
                }
            }
        }

        const carimbadas = carimbarRemocao(allocations);
        if (carimbadas) onUpdateAllocations(carimbadas);

        setRecordToDelete(null);
    };

    /**
     * Salva um registro novo ou editado
     */
    // Trava de clique repetido. Salvar um registro passa por perguntas
    // (conferência trabalhista, limpeza de alocações) e pode levar segundos; sem
    // a trava, cada clique gerava um registro com id novo e um salvamento
    // concorrente — em 21/09/2026 dez cliques deixaram o mesmo DÉBITO DE HORAS
    // gravado dez vezes (a exclusão da cópia anterior chegava antes da inserção).
    const salvandoRegistroRef = useRef(false);
    const [salvandoRegistro, setSalvandoRegistro] = useState(false);
    const handleSaveRecord = async () => {
        if (salvandoRegistroRef.current) return;
        salvandoRegistroRef.current = true;
        setSalvandoRegistro(true);
        try {
            await salvarRegistro();
        } catch (erro: any) {
            // Uma gravação no meio do caminho falhou (exigirOk): o registro não foi
            // salvo, porque a limpeza das alocações vem antes do onSave.
            logger.error('Falha ao salvar registro', { operation: 'salvarRegistro', code: erro?.code, detalhe: erro?.message });
            showToast(mensagemDeFalha(erro, 'salvar o registro'), 'error');
        } finally {
            salvandoRegistroRef.current = false;
            setSalvandoRegistro(false);
        }
    };

    const salvarRegistro = async () => {
        if (!newRecordData.value) {
            let msg = 'Selecione um valor.';
            if (newRecordType === 'PHTT') msg = 'Selecione o destino.';
            else if (newRecordType === 'AUSENCIA') msg = 'Selecione um motivo.';

            await confirm({ message: msg, confirmOnly: true, confirmLabel: 'OK' });
            return;
        }
        if (!newRecordData.startDate) { await confirm({ message: 'Data obrigatória.', confirmOnly: true, confirmLabel: 'OK' }); return; }

        if (newRecordType === 'PHTT' && !newRecordData.endDate) {
            await confirm({ message: 'Data final é obrigatória para PHTT.', confirmOnly: true, confirmLabel: 'OK' });
            return;
        }

        if (newRecordType === 'PHTT' && newRecordData.value === 'ADM' && !newRecordAdmStationId) {
            await confirm({ message: 'Selecione um Posto ADM ou EXTRA para PHTT Administrativo.', confirmOnly: true, confirmLabel: 'OK' });
            return;
        }

        if (newRecordType === 'AUSENCIA' && !newRecordData.endDate) {
            const confirmed = await confirm({
                message: 'Você não definiu uma data final. Esta ausência permanecerá ativa indefinidamente até que seja encerrada. Deseja continuar?',
                confirmLabel: 'Sim, continuar',
                cancelLabel: 'Cancelar'
            });
            if (!confirmed) return;
        }

        if (newRecordType === 'AUSENCIA' && !editingRecordId && halfPeriodDays > 0 && newRecordData.startDate) {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const target = new Date(newRecordData.startDate + 'T00:00:00');
            target.setHours(0, 0, 0, 0);
            const diffDays = Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
            if (diffDays >= 0 && diffDays <= halfPeriodDays && !canManageHalfPeriod) {
                showToast(`Sem permissão para inserir ausência dentro do período restrito (${halfPeriodDays} dias).`, 'error');
                return;
            }
        }

        if (newRecordType === 'POSICAO_FIXA') {
            if (!newRecordData.value) { await confirm({ message: 'Selecione o posto fixo.', confirmOnly: true, confirmLabel: 'OK' }); return; }
            if (!newRecordData.endDate) { await confirm({ message: 'Data final é obrigatória para Posição Fixa.', confirmOnly: true, confirmLabel: 'OK' }); return; }
            if (!newRecordComment?.trim()) { await confirm({ message: 'O motivo (comentário) é obrigatório para Posição Fixa.', confirmOnly: true, confirmLabel: 'OK' }); return; }
        }

        if (newRecordType === 'TREINAMENTO' && !newRecordTrainingStation) { await confirm({ message: 'Selecione o posto de treinamento.', confirmOnly: true, confirmLabel: 'OK' }); return; }

        if (newRecordType === 'REFORCO' && newRecordData.value !== 'PERMUTA' && !newRecordJustificationId) {
            await confirm({ message: 'Selecione uma justificativa para o reforço.', confirmOnly: true, confirmLabel: 'OK' });
            return;
        }

        let recordType = newRecordType;

        // --- VALIDAÇÃO: SEM CONHECIMENTO DUPLICADO ---
        if (recordType === 'CONHECIMENTO') {
            const existente = conhecimentoSobreposto(
                formData.history.records,
                { value: newRecordData.value, startDate: newRecordData.startDate, endDate: newRecordData.endDate || undefined },
                [...workStations, ...adminStations],
                editingRecordId,
            );
            if (existente) {
                await confirm({ message: mensagemConhecimentoDuplicado(existente), confirmOnly: true, confirmLabel: 'OK' });
                return;
            }
        }

        // --- VALIDAÇÃO: SEM POSIÇÃO FIXA SIMULTÂNEA ---
        if (recordType === 'POSICAO_FIXA') {
            const startDate = newRecordData.startDate;
            const endDate = newRecordData.endDate || '9999-12-31';

            const conflicting = formData.history.records.find(r => {
                if (r.type !== 'POSICAO_FIXA') return false;
                if (editingRecordId && r.id === editingRecordId) return false;
                const rStart = r.startDate;
                const rEnd = r.endDate || '9999-12-31';
                return (startDate <= rEnd) && (endDate >= rStart);
            });

            if (conflicting) {
                const period = conflicting.endDate
                    ? `de ${new Date(conflicting.startDate + 'T00:00:00').toLocaleDateString('pt-BR')} até ${new Date(conflicting.endDate + 'T00:00:00').toLocaleDateString('pt-BR')}`
                    : `a partir de ${new Date(conflicting.startDate + 'T00:00:00').toLocaleDateString('pt-BR')}`;
                await confirm({
                    message: `O empregado já possui um registro de Posição Fixa (${conflicting.value}) com período concorrente (${period}). Encerre ou ajuste o registro anterior antes de criar um novo.`,
                    confirmOnly: true,
                    confirmLabel: 'OK'
                });
                return;
            }
        }

        // --- VALIDAÇÃO: SEM TREINAMENTO SIMULTÂNEO ---
        if (recordType === 'TREINAMENTO') {
            const startDate = newRecordData.startDate;
            const endDate = newRecordData.endDate || '9999-12-31'; // Tratar em aberto como futuro distante para verificação de sobreposição

            const hasOverlap = formData.history.records.some(r => {
                if (r.type !== 'TREINAMENTO') return false;
                if (editingRecordId && r.id === editingRecordId) return false; // Pular a si mesmo

                const rStart = r.startDate;
                const rEnd = r.endDate || '9999-12-31';

                // Verificar sobreposição: (InicioA <= FimB) e (FimA >= InicioB)
                return (startDate <= rEnd) && (endDate >= rStart);
            });

            if (hasOverlap) {
                await confirm({ message: "O empregado já possui um registro de treinamento ativo neste período. Encerre o anterior antes de iniciar um novo.", confirmOnly: true, confirmLabel: 'OK' });
                return;
            }
        }

        // --- VALIDAÇÃO: PHT vs PHTT ---
        if (recordType === 'PHT') {
            const validation = validatePHTLogic(
                formData.history.records,
                newRecordData.startDate,
                newRecordData.value,
                shiftGroups,
                workStations,
                adminStations
            );

            if (!validation.isValid) {
                await confirm({
                    message: validation.message || 'Erro de validação.',
                    confirmOnly: true,
                    confirmLabel: 'Entendi'
                });
                return;
            }
        }

        // --- VALIDAÇÃO: SEM PHTT SIMULTÂNEO E VERIFICAÇÃO DE REDUNDÂNCIA ---
        if (recordType === 'PHTT') {
            const validation = validatePHTTLogic(
                formData.history.records,
                newRecordData.startDate,
                newRecordData.endDate,
                newRecordData.value,
                editingRecordId,
                shiftGroups,
                workStations,
                adminStations
            );

            if (!validation.isValid) {
                await confirm({
                    message: validation.message || 'Erro de validação.',
                    confirmOnly: true,
                    confirmLabel: 'Entendi'
                });
                return;
            }
        }

        // --- VALIDAÇÃO: TREINAMENTO SIMULTÂNEO ---
        if (newRecordType === 'TREINAMENTO') {
            const validation = validateTrainingOverlap(
                employee.history.records,
                newRecordData.startDate,
                newRecordData.endDate,
                editingRecordId,
                workStations,
                adminStations
            );

            if (!validation.isValid) {
                showToast(validation.message || 'Erro de validação.', 'error');
                return;
            }
        }

        // --- VALIDAÇÃO: SEM AUSÊNCIA SIMULTÂNEA ---
        if (recordType === 'AUSENCIA') {
            // --- VALIDAÇÃO: COLISÃO DE AUSÊNCIA COM REFORÇO/PERMUTA ---
            const start = newRecordData.startDate;
            const end = newRecordData.endDate || start;

            const conflicts = formData.history.records.filter(r => {
                if (r.type !== 'REFORCO') return false;
                const rStart = r.startDate;
                const rEnd = r.endDate || rStart;
                return (start <= rEnd && end >= rStart);
            });

            if (conflicts.length > 0) {
                setConflictingRecords(conflicts);
                setIsConflictModalOpen(true);
                return;
            }

            // --- LÓGICA DE APOSENTADORIA ---
            if (newRecordData.value === 'APOSENTADORIA') {
                const confirmed = await confirm({
                    title: 'Confirmar Aposentadoria',
                    message: `Ao registrar a APOSENTADORIA a partir de ${formatDate(newRecordData.startDate)}, todas as alocações futuras deste empregado serão removidas permanentemente. Deseja continuar?`,
                    confirmLabel: 'Confirmar e Limpar Alocações',
                    cancelLabel: 'Cancelar'
                });

                if (!confirmed) return;

                try {
                    // Remover alocações diárias futuras
                    const { error: dailyError } = await supabase
                        .from('daily_allocations')
                        .delete()
                        .eq('employee_id', employee.id)
                        .gte('date', newRecordData.startDate);

                    if (dailyError) throw dailyError;

                    // Remover alocações de parada futuras
                    const { error: stopError } = await supabase
                        .from('stop_allocations')
                        .delete()
                        .eq('employee_id', employee.id)
                        .gte('date', newRecordData.startDate);

                    if (stopError) throw stopError;

                    showToast('Alocações futuras removidas com sucesso.', 'success');
                } catch (error) {
                    console.error('Erro ao remover alocações futuras:', error);
                    showToast('Erro ao remover alocações futuras. O registro será salvo, mas verifique as alocações manualmente.', 'error');
                }
            } else {
                // PARA QUALQUER OUTRA AUSÊNCIA (Férias, Licença, etc.)
                // Verificar se existem alocações no período da ausência para remoção GLOBAL
                const start = newRecordData.startDate;
                const end = newRecordData.endDate || start;
                const sectorSystemIds = getSectorSystemIds(sectorId);

                try {
                    let dailyDel = supabase
                        .from('daily_allocations')
                        .delete()
                        .eq('employee_id', employee.id)
                        .gte('date', start)
                        .lte('date', end);

                    const stopDel = supabase
                        .from('stop_allocations')
                        .delete()
                        .eq('employee_id', employee.id)
                        .gte('date', start)
                        .lte('date', end);

                    await Promise.all([dailyDel, stopDel]);

                    // Atualizar Estado Local (Otimista para o que está em cache)
                    const updatedAllocations = allocations.filter(a => {
                        const isAffected = a.employeeId === employee.id && a.date >= start && a.date <= end;
                        return !isAffected;
                    });
                    onUpdateAllocations(updatedAllocations);
                } catch (error) {
                    console.error('Erro ao remover alocações na ausência:', error);
                    showToast('Erro ao sincronizar alocações. Verifique manualmente.', 'error');
                }
            }

            const validation = validateAbsenceOverlap(
                formData.history.records,
                newRecordData.startDate,
                newRecordData.endDate,
                editingRecordId,
                shiftGroups,
                workStations,
                adminStations
            );

            if (!validation.isValid) {
                await confirm({
                    message: validation.message || 'Erro de validação.',
                    confirmOnly: true,
                    confirmLabel: 'Entendi'
                });
                return;
            }
        }

        // --- VALIDAÇÃO: REFORÇO AUTO-EMPRÉSTIMO ---
        if (recordType === 'REFORCO') {
            // Verificar se o grupo alvo é o mesmo que o grupo atual
            // Nota: newRecordExtra contém o grupo alvo para REFORCO
            if (newRecordExtra && newRecordExtra !== 'ADM') {
                const validation = validateReforcoLogic(
                    formData.history.records,
                    newRecordData.startDate,
                    newRecordExtra,
                    shiftGroups,
                    shiftCycles
                );

                if (!validation.isValid) {
                    await confirm({
                        message: validation.message || 'Erro de validação.',
                        confirmOnly: true,
                        confirmLabel: 'Entendi'
                    });
                    return;
                }
            }
        }

        const detailsObj: any = {};
        if (['PHT', 'PHTT'].includes(recordType) && newRecordData.value === 'ADM' && newRecordAdmStationId) {
            detailsObj.admStationId = newRecordAdmStationId;
        }

        if (recordType === 'PHTT') {
            detailsObj.isSaldoAF = phttSaldoMode === 'SALDO_AF';
            detailsObj.saldoAFValue = phttSaldoMode === 'SALDO_AF' ? calculatedSaldo : 0;
            detailsObj.isBankHours = phttSaldoMode === 'BANK_HOURS';
            detailsObj.bankHoursValue = phttSaldoMode === 'BANK_HOURS' ? calculatedSaldo : 0;
        }

        if (recordType === 'REFORCO') {
            detailsObj.group = newRecordExtra;
            if (newRecordExtra === 'ADM' && newRecordAdmStationId) detailsObj.admStationId = newRecordAdmStationId;

            // Adicionar duração e justificativa
            detailsObj.duration = newRecordDuration;
            if (newRecordJustificationId) detailsObj.justification_id = newRecordJustificationId;

            // Adicionar shiftName para reforços não-ADM
            if (newRecordExtra && newRecordExtra !== 'ADM') {
                const dateObj = new Date(newRecordData.startDate + 'T00:00:00');
                const shiftId = getShiftIdForGroupOnDate(dateObj, newRecordExtra, shiftCycles);
                if (shiftId) {
                    const shift = shifts.find(s => s.id === shiftId);
                    if (shift) {
                        detailsObj.shiftId = shiftId;
                        detailsObj.shiftName = shift.name;
                    }
                }
            }
        }
        if (recordType === 'AUSENCIA' && newRecordData.value === 'FÉRIAS') {
            detailsObj.round = parseInt(newRecordRound) || 1;
            detailsObj.group = newRecordGroup || getCurrentPHTGroup();
        }
        if (recordType === 'AUSENCIA' && newRecordData.value === 'DÉBITO DE HORAS') {
            detailsObj.duration = newRecordDuration;
        }
        if (recordType === 'TREINAMENTO') {
            detailsObj.stationId = newRecordTrainingStation;
            if (newRecordTotalHours > 0) detailsObj.totalHours = newRecordTotalHours;
            detailsObj.initialHours = newRecordInitialHours;
            if (newRecordPriority) detailsObj.priority = true;
        }
        if (recordType === 'CONHECIMENTO') {
            if (newRecordEffectuated) detailsObj.effectuated = true;
            // Preservar stationId se já existir no registro original
            if (editingRecordId) {
                const origRec = formData.history.records.find(r => r.id === editingRecordId);
                const origDetails = parseRecordDetails(origRec?.details);
                if (origDetails?.stationId) detailsObj.stationId = origDetails.stationId;
                if (origDetails?.totalHours) detailsObj.totalHours = origDetails.totalHours;
                if (origDetails?.initialHours) detailsObj.initialHours = origDetails.initialHours;
            }
        }

        // --- LÓGICA DE LIMPEZA DE ALOCAÇÕES FUTURAS (TREINAMENTO PRIORITÁRIO) ---
        if (recordType === 'TREINAMENTO' && newRecordPriority) {
            const wasPriority = editingRecordId
                ? (() => { const orig = formData.history.records.find(r => r.id === editingRecordId); const od = parseRecordDetails(orig?.details); return od?.priority === true; })()
                : false;

            if (!wasPriority) {
                const confirmed = await confirm({
                    message: 'Ao ativar treinamento prioritário, todas as alocações futuras deste empregado serão removidas e ele será direcionado exclusivamente para o posto de treinamento. Deseja continuar?',
                    confirmLabel: 'Sim, ativar',
                    cancelLabel: 'Cancelar'
                });
                if (!confirmed) return;

                const todayStr = toLocalISOString(new Date());
                const sectorSystemIds = getSectorSystemIds(employee.sectorId);
                await exigirOk(supabase
                    .from('daily_allocations')
                    .delete()
                    .eq('employee_id', formData.id)
                    .gt('date', todayStr)
                    .neq('station_id', sectorSystemIds.STATION_TRAINING), 'remover as alocações afetadas da escala');
            }
        }

        let details = Object.keys(detailsObj).length > 0 ? JSON.stringify(detailsObj) : undefined;
        const endDate = recordType === 'REFORCO' ? newRecordData.startDate : (newRecordData.endDate || undefined);

        // --- INTERSTÍCIO / 7º DIA GERADO PELO REGISTRO ---
        // Antes de qualquer escrita que dependa do registro (limpeza de
        // alocações do PHT). Só os tipos que acrescentam ou movem trabalho.
        if (recordType === 'PHTT' || recordType === 'PHT' || recordType === 'REFORCO') {
            const previa: EmployeeRecord = {
                id: editingRecordId || '__previa__', sectorId: employee.sectorId, type: recordType,
                startDate: newRecordData.startDate, endDate, value: newRecordData.value, details,
            };
            let recordsPrevia = editingRecordId
                ? formData.history.records.map(r => r.id === editingRecordId ? { ...r, ...previa } : r)
                : [...formData.history.records, previa];
            if (recordType === 'PHT' && !editingRecordId) {
                // Mesmo fechamento do PHT anterior que o salvamento faz abaixo.
                const vespera = new Date(previa.startDate); vespera.setDate(vespera.getDate() - 1);
                recordsPrevia = recordsPrevia.map(r => r.type === 'PHT' && r.id !== previa.id && (!r.endDate || r.endDate >= previa.startDate)
                    ? { ...r, endDate: toLocalISOString(vespera) } : r);
            }
            // PHTT em Banco de Horas acima do limite de HE: sugere Saldo AF antes de
            // qualquer outra pergunta — trocando, o resto da conferência muda.
            if (recordType === 'PHTT' && phttSaldoMode === 'BANK_HOURS') {
                const he = await confirmarHorasExtrasDoPhtt({
                    confirm,
                    avisar: msg => showToast(msg, 'error'),
                    podeAutorizar: canAuthorizeLaborExceptions,
                    nome: formData.shortName || formData.name,
                    excesso: excessoDeHorasExtras({
                        antes: formData, recordsDepois: recordsPrevia, data: newRecordData.startDate,
                        dailyAllocations: allocations, stopAllocations, shiftCycles, shifts,
                        limiteHorasExtras: generalSettings?.max_reinforcement_hours_per_month || 40,
                        horasReforcoAdm: generalSettings?.admin_reinforcement_hours_default || 8,
                    }),
                });
                if (he.acao === 'cancelado') return;
                if (he.acao === 'usarSaldoAF') {
                    setPhttSaldoMode('SALDO_AF');
                    showToast('Opção trocada para Saldo AF. Confira o impacto e salve de novo.', 'success');
                    return;
                }
                if (he.autorizado && currentUser) {
                    details = JSON.stringify(carimbarAutorizacao(parseRecordDetails(details) || {}, ['horasExtras'], currentUser));
                }
                if (!he.autorizado && editingRecordId) {
                    details = manterAutorizacaoDeHorasExtras(details, formData.history.records.find(r => r.id === editingRecordId)?.details);
                }
            }
            // REFORCO remunerado acima do limite de HE do mês (criado ou editado
            // aqui): mesma trava da criação do reforço na Escala Diária.
            if (recordType === 'REFORCO' && newRecordData.value !== 'PERMUTA') {
                const he = await confirmarHorasExtrasDoReforco({
                    confirm,
                    avisar: msg => showToast(msg, 'error'),
                    podeAutorizar: canAuthorizeLaborExceptions,
                    nome: formData.shortName || formData.name,
                    excesso: excessoDeHorasExtras({
                        antes: formData, recordsDepois: recordsPrevia, data: newRecordData.startDate,
                        dailyAllocations: allocations, stopAllocations, shiftCycles, shifts,
                        limiteHorasExtras: generalSettings?.max_reinforcement_hours_per_month || 40,
                        horasReforcoAdm: generalSettings?.admin_reinforcement_hours_default || 8,
                    }),
                });
                if (he.acao === 'cancelado') return;
                if (he.autorizado) {
                    if (currentUser) details = JSON.stringify(carimbarAutorizacao(parseRecordDetails(details) || {}, ['horasExtras'], currentUser));
                } else if (editingRecordId) {
                    details = manterAutorizacaoDeHorasExtras(details, formData.history.records.find(r => r.id === editingRecordId)?.details);
                }
            }
            const conferencia = await conferirMudancaDeRegistros(recordsPrevia);
            if (conferencia.acao === 'cancelado') return;
            if (conferencia.acao === 'lancarAusencia') { abrirAusenciaNaData(conferencia.data); return; }
            if (conferencia.tipos.length > 0 && currentUser) {
                details = JSON.stringify(carimbarAutorizacao(parseRecordDetails(details) || {}, conferencia.tipos, currentUser, new Date(), conferencia.datas));
            }
        }

        // --- LÓGICA DE LIMPEZA DE ALOCAÇÃO (EDIÇÃO DE CONHECIMENTO) ---
        if (editingRecordId && recordType === 'CONHECIMENTO') {
            const originalRecord = formData.history.records.find(r => r.id === editingRecordId);

            if (originalRecord) {
                let stationId = originalRecord.value;
                // Se for nome, resolve para ID para deletar alocações
                const station = [...workStations, ...adminStations].find(s => s.name === stationId || s.id === stationId);
                if (station) stationId = station.id;

                // 1. Se adicionou uma data fim ou alterou a data fim para uma anterior
                if (endDate && (!originalRecord.endDate || endDate < originalRecord.endDate)) {
                    // Verificar alocações APÓS o novo fim
                    const { count } = await supabase
                        .from('daily_allocations')
                        .select('*', { count: 'exact', head: true })
                        .eq('employee_id', formData.id)
                        .eq('station_id', stationId)
                        .gt('date', endDate);

                    if (count && count > 0) {
                        const confirmAlloc = await confirm({
                            message: `Atenção: A definição de data fim para este conhecimento removerá ${count} alocações futuras (após ${new Date(endDate).toLocaleDateString('pt-BR')}). Deseja continuar?`,
                            confirmLabel: 'Sim, remover futuras',
                            cancelLabel: 'Cancelar',
                            isDanger: true
                        });
                        if (!confirmAlloc) return;

                        await exigirOk(supabase
                            .from('daily_allocations')
                            .delete()
                            .eq('employee_id', formData.id)
                            .eq('station_id', stationId)
                            .gt('date', endDate), 'remover as alocações afetadas da escala');

                        const updatedAllocations = allocations.filter(a => !(
                            a.employeeId === formData.id &&
                            a.stationId === stationId &&
                            a.date > endDate!
                        ));
                        onUpdateAllocations(updatedAllocations);
                        showToast(`${count} alocações futuras removidas.`, 'success');
                    }
                }

                // 2. Se alterou a data de início para uma posterior
                if (newRecordData.startDate > originalRecord.startDate) {
                    const { count } = await supabase
                        .from('daily_allocations')
                        .select('*', { count: 'exact', head: true })
                        .eq('employee_id', formData.id)
                        .eq('station_id', stationId)
                        .gte('date', originalRecord.startDate)
                        .lt('date', newRecordData.startDate);

                    if (count && count > 0) {
                        const confirmAlloc = await confirm({
                            message: `Atenção: A nova data de início é posterior à original. Isso removerá ${count} alocações anteriores a ${new Date(newRecordData.startDate).toLocaleDateString('pt-BR')}. Deseja continuar?`,
                            confirmLabel: 'Sim, remover anteriores',
                            cancelLabel: 'Cancelar',
                            isDanger: true
                        });
                        if (!confirmAlloc) return;

                        await exigirOk(supabase
                            .from('daily_allocations')
                            .delete()
                            .eq('employee_id', formData.id)
                            .eq('station_id', stationId)
                            .gte('date', originalRecord.startDate)
                            .lt('date', newRecordData.startDate), 'remover as alocações afetadas da escala');

                        const updatedAllocations = allocations.filter(a => !(
                            a.employeeId === formData.id &&
                            a.stationId === stationId &&
                            a.date >= originalRecord.startDate &&
                            a.date < newRecordData.startDate
                        ));
                        onUpdateAllocations(updatedAllocations);
                        showToast(`${count} alocações anteriores removidas.`, 'success');
                    }
                }
            }
        }

        // --- LÓGICA DE LIMPEZA DE ALOCAÇÃO (EDIÇÃO DE TREINAMENTO) ---
        if (editingRecordId && recordType === 'TREINAMENTO') {
            const originalRecord = formData.history.records.find(r => r.id === editingRecordId);
            const sectorSystemIds = getSectorSystemIds(employee.sectorId);
            const trainingStationId = sectorSystemIds.STATION_TRAINING;

            if (originalRecord) {
                // 1. Se a nova data de início é posterior à original, remover alocações que ficaram "para trás"
                if (newRecordData.startDate > originalRecord.startDate) {
                    const { count } = await supabase
                        .from('daily_allocations')
                        .select('*', { count: 'exact', head: true })
                        .eq('employee_id', formData.id)
                        .eq('station_id', trainingStationId)
                        .gte('date', originalRecord.startDate)
                        .lt('date', newRecordData.startDate);

                    if (count && count > 0) {
                        const confirmAlloc = await confirm({
                            message: `Atenção: A nova data de início do treinamento é posterior à original. Isso removerá ${count} alocações de treinamento anteriores a ${new Date(newRecordData.startDate).toLocaleDateString('pt-BR')}. Deseja continuar?`,
                            confirmLabel: 'Sim, remover anteriores',
                            cancelLabel: 'Cancelar',
                            isDanger: true
                        });
                        if (!confirmAlloc) return;

                        await exigirOk(supabase
                            .from('daily_allocations')
                            .delete()
                            .eq('employee_id', formData.id)
                            .eq('station_id', trainingStationId)
                            .gte('date', originalRecord.startDate)
                            .lt('date', newRecordData.startDate), 'remover as alocações afetadas da escala');

                        const updatedAllocations = allocations.filter(a => !(
                            a.employeeId === formData.id &&
                            a.stationId === trainingStationId &&
                            a.date >= originalRecord.startDate &&
                            a.date < newRecordData.startDate
                        ));
                        onUpdateAllocations(updatedAllocations);
                        showToast(`${count} alocações de treinamento anteriores removidas.`, 'success');
                    }
                }

                // 2. Se a nova data de fim é anterior à original (ou se agora tem data fim e antes não tinha)
                const newEndDate = endDate || '9999-12-31';
                const oldEndDate = originalRecord.endDate || '9999-12-31';

                if (newEndDate < oldEndDate) {
                    const { count } = await supabase
                        .from('daily_allocations')
                        .select('*', { count: 'exact', head: true })
                        .eq('employee_id', formData.id)
                        .eq('station_id', trainingStationId)
                        .gt('date', newEndDate)
                        .lte('date', oldEndDate);

                    if (count && count > 0) {
                        const confirmAlloc = await confirm({
                            message: `Atenção: A nova data de fim do treinamento é anterior à original. Isso removerá ${count} alocações de treinamento após ${new Date(newEndDate).toLocaleDateString('pt-BR')}. Deseja continuar?`,
                            confirmLabel: 'Sim, remover posteriores',
                            cancelLabel: 'Cancelar',
                            isDanger: true
                        });
                        if (!confirmAlloc) return;

                        await exigirOk(supabase
                            .from('daily_allocations')
                            .delete()
                            .eq('employee_id', formData.id)
                            .eq('station_id', trainingStationId)
                            .gt('date', newEndDate)
                            .lte('date', oldEndDate), 'remover as alocações afetadas da escala');

                        const updatedAllocations = allocations.filter(a => !(
                            a.employeeId === formData.id &&
                            a.stationId === trainingStationId &&
                            a.date > newEndDate &&
                            a.date <= oldEndDate
                        ));
                        onUpdateAllocations(updatedAllocations);
                        showToast(`${count} alocações de treinamento posteriores removidas.`, 'success');
                    }
                }
            }
        }

        let updatedRecords = [...formData.history.records];

        if (editingRecordId) {
            updatedRecords = updatedRecords.map(r => r.id === editingRecordId ? {
                ...r,
                type: recordType,
                startDate: newRecordData.startDate,
                endDate,
                value: newRecordData.value,
                details,
                comment: newRecordComment,
                sectorId: employee.sectorId,
                createdAt: r.createdAt || new Date().toISOString()
            } : r);
        } else {
            const newRecord: EmployeeRecord = {
                id: crypto.randomUUID(),
                sectorId: employee.sectorId,
                type: recordType,
                startDate: newRecordData.startDate,
                endDate,
                value: newRecordData.value,
                details,
                comment: newRecordComment,
                createdAt: new Date().toISOString()
            };
            updatedRecords.push(newRecord);

            // Fechar automaticamente PHT anterior
            if (recordType === 'PHT') {
                updatedRecords = updatedRecords.map(r => {
                    if (r.type === 'PHT' && r.id !== newRecord.id && (!r.endDate || r.endDate >= newRecord.startDate)) {
                        const d = new Date(newRecord.startDate);
                        d.setDate(d.getDate() - 1);
                        return { ...r, endDate: toLocalISOString(d) };
                    }
                    return r;
                });

                // Limpar alocações futuras do empregado a partir da data do novo PHT,
                // pois o grupo mudou e as alocações do grupo anterior ficam órfãs.
                try {
                    const sectorSystemIds = getSectorSystemIds(sectorId);
                    const trainingStationIds = [sectorSystemIds.STATION_TRAINING, sectorSystemIds.STATION_ADM_TRAINING];

                    const { count } = await supabase
                        .from('daily_allocations')
                        .select('*', { count: 'exact', head: true })
                        .eq('employee_id', formData.id)
                        .gte('date', newRecord.startDate);

                    if (count && count > 0) {
                        const { count: trainingCount } = await supabase
                            .from('daily_allocations')
                            .select('*', { count: 'exact', head: true })
                            .eq('employee_id', formData.id)
                            .gte('date', newRecord.startDate)
                            .in('station_id', trainingStationIds);

                        const trainingAllocations = trainingCount || 0;
                        const nonTrainingAllocations = Math.max(0, count - trainingAllocations);

                        const confirmAlloc = await confirm({
                            title: 'Limpar Alocações do Grupo Anterior',
                            message: `O empregado possui ${count} alocação(ões) a partir de ${new Date(newRecord.startDate + 'T00:00:00').toLocaleDateString('pt-BR')} que pertencem ao grupo anterior (${getCurrentPHTGroup() || 'anterior'}). Com a mudança para ${newRecord.value}, essas alocações ficam incorretas.\n\nDetalhamento do impacto:\n- Treinamento: ${trainingAllocations}\n- Demais postos: ${nonTrainingAllocations}\n\nDeseja removê-las agora?`,
                            confirmLabel: 'Sim, remover alocações',
                            cancelLabel: 'Não, manter',
                            isDanger: true
                        });

                        if (confirmAlloc) {
                            await exigirOk(supabase
                                .from('daily_allocations')
                                .delete()
                                .eq('employee_id', formData.id)
                                .gte('date', newRecord.startDate), 'remover as alocações afetadas da escala');

                            const updatedAllocations = allocations.filter(a => !(
                                a.employeeId === formData.id &&
                                a.date >= newRecord.startDate
                            ));
                            onUpdateAllocations(updatedAllocations);
                            showToast(`${count} alocações removidas com sucesso.`, 'success');
                        }
                    }
                } catch (err) {
                    console.error('Erro ao verificar alocações após mudança de PHT:', err);
                }
            }
        }

        const updatedEmployee = { ...formData, history: { ...formData.history, records: updatedRecords } };
        setFormData(updatedEmployee);
        onSave(updatedEmployee);


        setIsRecordModalOpen(false);
    };

    return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={(e) => e.stopPropagation()}>
            {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
            <div className="bg-white rounded shadow-xl w-[650px] max-h-[90vh] flex flex-col overflow-hidden">
                <div className="bg-slate-100 p-3 border-b border-slate-200 flex justify-between items-center">
                    <div className="flex items-center gap-3">
                        <EmployeeAvatar
                            photoUrl={formData.photoUrl}
                            name={formData.shortName || formData.name}
                            className="w-10 h-10 rounded-full border-2 border-white shadow-sm shrink-0"
                        />
                        <div>
                            <h3 className="font-bold text-slate-700 leading-none text-base">{formData.shortName}</h3>
                            <span className="text-[11px] text-slate-500 uppercase">{formData.name}</span>
                        </div>
                    </div>
                    <button onClick={onClose}><X size={20} className="text-slate-500 hover:text-red-500" /></button>
                </div>

                <div className="flex-1 overflow-y-auto p-4 bg-slate-100/50 flex flex-col gap-4">
                    <div className="bg-blue-50 p-2 rounded text-xs text-blue-800 border border-blue-200 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                            <span className="w-4 h-4 bg-blue-600 rounded-full text-white flex items-center justify-center text-[10px] font-bold">i</span>
                            <span>Gerenciamento rápido de registros.</span>
                        </div>
                        <div className="flex items-center gap-4">
                            <div className="flex items-center gap-1.5 px-2 py-0.5 bg-white rounded-full border border-blue-200 shadow-sm">
                                <span className="font-bold text-slate-500 uppercase tracking-tight" style={{ fontSize: '9px' }}>Saldo AF {new Date().getFullYear()}:</span>
                                <span className={`text-xs font-black ${getYearlyAccumulatedSaldoAF(formData, new Date().getFullYear()) >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                                    {getYearlyAccumulatedSaldoAF(formData, new Date().getFullYear()) > 0 ? `+${getYearlyAccumulatedSaldoAF(formData, new Date().getFullYear())}` : getYearlyAccumulatedSaldoAF(formData, new Date().getFullYear())} d
                                </span>
                            </div>
                            {onNavigateToProfile && (
                                <button
                                    onClick={() => {
                                        onClose();
                                        onNavigateToProfile(employee.id);
                                    }}
                                    className="flex items-center gap-1.5 text-blue-700 font-bold hover:underline bg-blue-100/50 px-2 py-1 rounded border border-blue-200"
                                >
                                    <Users size={12} />
                                    Acessar Perfil Completo
                                    <ExternalLink size={10} />
                                </button>
                            )}
                        </div>
                    </div>

                    {/* BOTÕES DE AÇÃO */}
                    {canEditRecords && (
                        <div className="flex flex-col gap-2">
                            {/* Linha 1 */}
                            <div className="flex gap-2">
                                <button
                                    onClick={() => handlePrepareForm('PHTT')}
                                    className="flex-1 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 py-2 rounded shadow-sm font-bold text-[11px] flex items-center justify-center gap-2"
                                >
                                    <Plane size={14} className="text-amber-600" />
                                    Inserir PHTT
                                </button>
                                <button
                                    onClick={() => handlePrepareForm('AUSENCIA')}
                                    className="flex-1 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 py-2 rounded shadow-sm font-bold text-[11px] flex items-center justify-center gap-2"
                                >
                                    <CalendarOff size={14} className="text-red-600" />
                                    Inserir AUSÊNCIA
                                </button>
                                <button
                                    onClick={() => handlePrepareForm('ATRIBUICAO')}
                                    className="flex-1 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 py-2 rounded shadow-sm font-bold text-[11px] flex items-center justify-center gap-2"
                                >
                                    <PlusCircle size={14} className="text-emerald-600" />
                                    Inserir ATRIBUIÇÃO
                                </button>
                            </div>

                            {/* Linha 2 */}
                            <div className="flex gap-2">
                                <button
                                    onClick={() => handlePrepareForm('TREINAMENTO')}
                                    className="flex-1 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 py-2 rounded shadow-sm font-bold text-[11px] flex items-center justify-center gap-2"
                                >
                                    <GraduationCap size={14} className="text-indigo-600" />
                                    Iniciar TREINAMENTO
                                </button>
                                <button
                                    onClick={() => handlePrepareForm('CONHECIMENTO')}
                                    className="flex-1 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 py-2 rounded shadow-sm font-bold text-[11px] flex items-center justify-center gap-2"
                                >
                                    <BookOpen size={14} className="text-blue-600" />
                                    Inserir CONHECIMENTO
                                </button>
                            </div>

                            {/* Linha 3 - Posição Fixa */}
                            {canManageFixedPosition && (
                                <div className="flex gap-2">
                                    <button
                                        onClick={() => handlePrepareForm('POSICAO_FIXA')}
                                        className="flex-1 bg-orange-50 border border-orange-300 hover:bg-orange-100 text-orange-800 py-2 rounded shadow-sm font-bold text-[11px] flex items-center justify-center gap-2"
                                    >
                                        <MapPin size={14} className="text-orange-600" />
                                        Definir POSIÇÃO FIXA
                                    </button>
                                </div>
                            )}
                        </div>
                    )}

                    {/* EVENTOS ATIVOS */}
                    <div className="bg-white border border-slate-200 rounded-md overflow-hidden shadow-sm">
                        <div className="bg-slate-50 px-3 py-2 border-b border-slate-200 font-bold text-xs text-slate-700 uppercase flex items-center gap-2">
                            <CheckCircle size={14} className="text-green-600" /> Eventos Ativos
                            {initialDate && initialDate !== getTodayLocal() && (
                                <span className="normal-case font-semibold text-slate-500">em {formatDate(initialDate)}</span>
                            )}
                        </div>
                        <div className="p-2 flex flex-col gap-2 max-h-60 overflow-y-auto">
                            {formData.history.records.filter(r => {
                                const refDate = initialDate || getTodayLocal();
                                const isFuture = r.startDate > refDate;
                                const isPast = r.endDate && r.endDate < refDate;
                                return !isFuture && !isPast;
                            }).sort((a, b) => b.startDate.localeCompare(a.startDate)).length === 0 ? (
                                <div className="text-xs text-slate-400 italic text-center py-2">Nenhum evento ativo.</div>
                            ) : (
                                formData.history.records.filter(r => {
                                    const refDate = initialDate || getTodayLocal();
                                    const isFuture = r.startDate > refDate;
                                    const isPast = r.endDate && r.endDate < refDate;
                                    return !isFuture && !isPast;
                                }).sort((a, b) => b.startDate.localeCompare(a.startDate)).map(rec => {
                                    const isAbsence = rec.type === 'AUSENCIA';
                                    let borderColor = 'border-green-400';
                                    let bgColor = 'bg-green-50';
                                    let textColor = 'text-green-800';
                                    let icon = <CheckCircle size={14} />;
                                    let statusLabel: React.ReactNode = null;

                                    if (isAbsence) {
                                        borderColor = 'border-red-400';
                                        bgColor = 'bg-red-50';
                                        textColor = 'text-red-800';
                                        icon = <CalendarOff size={14} />;
                                        if (!rec.endDate) {
                                            borderColor = 'border-red-500 border-2';
                                            bgColor = 'bg-red-100';
                                            statusLabel = (
                                                <div className="flex items-center gap-1 text-red-700 font-bold uppercase text-[9px] bg-red-200 px-2 py-0.5 rounded-full animate-pulse">
                                                    <AlertCircle size={12} />
                                                    <span>Atenção: Sem data final</span>
                                                </div>
                                            );
                                        } else {
                                            statusLabel = <span className="text-red-600 font-bold uppercase text-[9px]">Ativo</span>;
                                        }
                                    } else if (rec.type === 'TREINAMENTO') {
                                        borderColor = 'border-indigo-400';
                                        bgColor = 'bg-indigo-50';
                                        textColor = 'text-indigo-800';
                                        icon = <GraduationCap size={14} />;
                                        statusLabel = <span className="text-indigo-600 font-bold uppercase text-[9px]">Treinando</span>;
                                    } else if (rec.type === 'PHTT') {
                                        borderColor = 'border-amber-400';
                                        bgColor = 'bg-amber-50';
                                        textColor = 'text-amber-900';
                                        icon = <Plane size={14} />;
                                    } else if (rec.type === 'REFORCO') {
                                        borderColor = 'border-green-400';
                                        bgColor = 'bg-green-50';
                                        textColor = 'text-green-800';
                                        icon = <ArrowLeftRight size={14} />;
                                        // A lista é relativa ao dia aberto na escala (initialDate), não a hoje:
                                        // aberto no dia 22, o reforço do dia 22 é "ativo" mas não é de hoje.
                                        const hoje = getTodayLocal();
                                        statusLabel = rec.startDate === hoje
                                            ? <span className="text-green-600 font-bold uppercase text-[9px]">Hoje</span>
                                            : rec.startDate > hoje
                                                ? <span className="text-indigo-600 font-bold uppercase text-[9px]">Futuro</span>
                                                : <span className="text-slate-500 font-bold uppercase text-[9px]">Realizado</span>;
                                    } else {
                                        // Padrão ativo
                                        if (!rec.endDate) {
                                            statusLabel = <span className="text-green-600 font-bold uppercase text-[9px]">Ativo</span>;
                                        }
                                    }

                                    let displayLabel = rec.type === 'PHT' ? 'GRUPO (PHT)' : rec.type;
                                    let displayValue = getFriendlyValue(rec.type, rec.value, rec.details, shiftGroups, workStations, adminStations);

                                    if (rec.type === 'TREINAMENTO') {
                                        displayLabel = '';
                                    } else if (rec.type === 'REFORCO') {
                                        if (rec.value === 'REFORCO') {
                                            displayLabel = 'REFORÇO';
                                            displayValue = displayValue.replace('REFORCO', '').replace(/[()]/g, '').trim();
                                        } else if (rec.value === 'PERMUTA') {
                                            displayLabel = 'PERMUTA';
                                            displayValue = displayValue.replace('PERMUTA', '').replace(/[()]/g, '').trim();
                                        }

                                        // Adicionar duração e justificativa se existirem
                                        const details = parseRecordDetails(rec.details);
                                        if (details?.duration) {
                                            displayValue += ` [${details.duration}h]`;
                                        }
                                        if (details?.justification_id && rec.value !== 'PERMUTA') {
                                            const justification = reinforcementJustifications.find(j => j.id === details.justification_id || j.reason === details.justification_id);
                                            if (justification) {
                                                displayValue += ` \n↳ ${justification.reason}`;
                                            } else {
                                                displayValue += ` \n↳ ${details.justification_id}`;
                                            }
                                        }
                                    }

                                    const isSingleDay = rec.startDate === rec.endDate;
                                    const today = getTodayLocal();
                                    const isClosed = !!rec.endDate && rec.endDate < today;

                                    return (
                                        <div key={rec.id} className={`text-xs flex flex-col p-2 rounded border ${borderColor} ${bgColor} ${textColor}`}>
                                            <div className="flex items-center justify-between">
                                                <div className="flex flex-col">
                                                    <span className={`font-bold ${textColor} flex items-center gap-1 whitespace-pre-line`}>
                                                        {icon}
                                                        {displayLabel ? `${displayLabel}: ` : ''}{displayValue}
                                                    </span>
                                                    <div className="text-[10px] flex gap-2 items-center mt-0.5 opacity-80">
                                                        {isSingleDay ? (
                                                            <span>Data: {new Date(rec.startDate + 'T00:00:00').toLocaleDateString('pt-BR')}</span>
                                                        ) : (
                                                            <>
                                                                <span>Início: {new Date(rec.startDate + 'T00:00:00').toLocaleDateString('pt-BR')}</span>
                                                                {rec.endDate && (
                                                                    <span>Fim: {new Date(rec.endDate + 'T00:00:00').toLocaleDateString('pt-BR')}</span>
                                                                )}
                                                            </>
                                                        )}
                                                        {statusLabel}
                                                    </div>

                                                    {rec.type === 'TREINAMENTO' && (() => {
                                                        const instances = calculateTrainingProgress(
                                                            formData,
                                                            alocacoesDeTreinamento,
                                                            shifts,
                                                            workStations,
                                                            undefined,
                                                            generalSettings?.admin_reinforcement_hours_default || 8
                                                        );

                                                        const progress = instances.find(i => i.id === rec.id);

                                                        if (!progress) return null;

                                                        return (
                                                            <div className="mt-2 p-2 bg-indigo-50/50 rounded border border-indigo-100/50">
                                                                <div className="flex justify-between items-center mb-1">
                                                                    <span className="text-[9px] font-bold text-indigo-500 uppercase">Progresso</span>
                                                                    <span className="text-[10px] font-black text-indigo-700">{progress.hoursCompleted}h / {progress.totalHours}h</span>
                                                                </div>
                                                                <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden flex relative border border-slate-200">
                                                                    {progress.initialHours > 0 && (
                                                                        <div
                                                                            className="bg-amber-500 h-full transition-all duration-500"
                                                                            style={{ width: `${progress.initialPercentage}%` }}
                                                                            title={`Iniciais: ${progress.initialHours}h`}
                                                                        ></div>
                                                                    )}
                                                                    <div
                                                                        className="bg-indigo-600 h-full transition-all duration-500"
                                                                        style={{ width: `${Math.max(0, progress.percentageCompleted - progress.initialPercentage)}%` }}
                                                                        title={`Concluído: ${progress.hoursCompleted - progress.initialHours}h`}
                                                                    ></div>
                                                                </div>

                                                                {canEditRecords && podeEfetivarTreinamento(formData, rec, progress, getTodayLocal()) && (
                                                                    <button
                                                                        onClick={() => handleCommitTraining(rec, progress)}
                                                                        className="mt-2 w-full bg-indigo-600 hover:bg-indigo-700 text-white py-1 rounded text-[9px] font-bold shadow-sm transition-all flex items-center justify-center gap-1.5"
                                                                    >
                                                                        <CheckCircle size={10} /> Efetivar Conhecimento (VO)
                                                                    </button>
                                                                )}
                                                            </div>
                                                        );
                                                    })()}
                                                </div>
                                                {rec.type === 'PHTT' && (() => {
                                                    try {
                                                        const d = JSON.parse(rec.details || '{}');
                                                        const impacts = [];

                                                        if (d.isBankHours) {
                                                            const val = d.bankHoursValue || 0;
                                                            impacts.push(
                                                                <div key="bank" className="px-1.5 py-0.5 rounded border border-amber-200 bg-amber-50/50 flex items-center gap-1 shadow-sm">
                                                                    <span className="text-[8px] font-bold text-slate-500 uppercase tracking-tight">Banco de Horas:</span>
                                                                    <span className={`text-[10px] font-black ${val >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                                                                        {val > 0 ? `+${val}` : val} h
                                                                    </span>
                                                                </div>
                                                            );
                                                        }

                                                        if (d.isSaldoAF) {
                                                            const val = d.saldoAFValue || 0;
                                                            impacts.push(
                                                                <div key="af" className="px-1.5 py-0.5 rounded border border-blue-200 bg-blue-50/50 flex items-center gap-1 shadow-sm">
                                                                    <span className="text-[8px] font-bold text-slate-500 uppercase tracking-tight">Saldo AF:</span>
                                                                    <span className={`text-[10px] font-black ${val >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                                                                        {val > 0 ? `+${val}` : val} d
                                                                    </span>
                                                                </div>
                                                            );
                                                        }

                                                        if (impacts.length > 0) {
                                                            return (
                                                                <div className="mr-auto ml-2 flex flex-col gap-1 items-start">
                                                                    {impacts}
                                                                </div>
                                                            );
                                                        }
                                                    } catch (e) { }
                                                    return null;
                                                })()}
                                                <div className="flex items-center gap-1">
                                                    {canEditRecords && checkAbsencePermission(rec) && (!isClosed || canManageClosedRecords) && (
                                                        <button onClick={() => handlePrepareForm(rec.type, rec)} className="text-slate-500 hover:text-blue-600 p-1 bg-white/50 rounded"><Edit2 size={12} /></button>
                                                    )}
                                                    {canEditRecords && checkAbsencePermission(rec) && (!isClosed || canManageClosedRecords) && (
                                                        <button onClick={() => handleDeleteRecord(rec.id)} className="text-slate-500 hover:text-red-600 p-1 bg-white/50 rounded"><Trash2 size={12} /></button>
                                                    )}
                                                </div>
                                            </div>
                                            {rec.comment && (
                                                <div className="mt-1 pt-1 border-t border-black/10 flex gap-1 items-start italic opacity-80 text-[10px]">
                                                    <MessageSquare size={10} className="mt-0.5 shrink-0" />
                                                    <span>{rec.comment}</span>
                                                </div>
                                            )}
                                            {auditMap[rec.id] && (
                                                <div className="mt-1 pt-1 border-t border-black/10 flex gap-1 items-center text-[9px] text-slate-400">
                                                    <span>Criado por {auditMap[rec.id].userName} em {new Date(auditMap[rec.id].createdAt).toLocaleString('pt-BR')}</span>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>

                    {/* EVENTOS FUTUROS */}
                    <div className="bg-white border border-slate-200 rounded-md overflow-hidden shadow-sm">
                        <div className="bg-slate-50 px-3 py-2 border-b border-slate-200 font-bold text-xs text-slate-700 uppercase flex items-center gap-2">
                            <History size={14} className="text-indigo-600" /> Eventos Futuros
                            {initialDate && initialDate !== getTodayLocal() && (
                                <span className="normal-case font-semibold text-slate-500">após {formatDate(initialDate)}</span>
                            )}
                        </div>
                        <div className="p-2 flex flex-col gap-2 max-h-60 overflow-y-auto">
                            {formData.history.records.filter(r => {
                                const refDate = initialDate || getTodayLocal();
                                return r.startDate > refDate;
                            }).sort((a, b) => a.startDate.localeCompare(b.startDate)).length === 0 ? (
                                <div className="text-xs text-slate-400 italic text-center py-2">Nenhum evento futuro.</div>
                            ) : (
                                formData.history.records.filter(r => {
                                    const refDate = initialDate || getTodayLocal();
                                    return r.startDate > refDate;
                                }).sort((a, b) => a.startDate.localeCompare(b.startDate)).map(rec => {
                                    const isAbsence = rec.type === 'AUSENCIA';
                                    let icon = <CheckCircle size={14} />;
                                    if (isAbsence) icon = <CalendarOff size={14} />;
                                    else if (rec.type === 'TREINAMENTO') icon = <GraduationCap size={14} />;
                                    else if (rec.type === 'PHTT') icon = <Plane size={14} />;
                                    else if (rec.type === 'REFORCO') icon = <ArrowLeftRight size={14} />;

                                    let displayLabel = rec.type === 'PHT' ? 'GRUPO (PHT)' : rec.type;
                                    let displayValue = getFriendlyValue(rec.type, rec.value, rec.details, shiftGroups, workStations, adminStations);

                                    if (rec.type === 'TREINAMENTO') {
                                        displayLabel = '';
                                    } else if (rec.type === 'REFORCO') {
                                        if (rec.value === 'REFORCO') {
                                            displayLabel = 'REFORÇO';
                                            displayValue = displayValue.replace('REFORCO', '').replace(/[()]/g, '').trim();
                                        } else if (rec.value === 'PERMUTA') {
                                            displayLabel = 'PERMUTA';
                                            displayValue = displayValue.replace('PERMUTA', '').replace(/[()]/g, '').trim();
                                        }

                                        // Adicionar duração e justificativa se existirem
                                        const details = parseRecordDetails(rec.details);
                                        if (details?.duration) {
                                            displayValue += ` [${details.duration}h]`;
                                        }
                                        if (details?.justification_id && rec.value !== 'PERMUTA') {
                                            const justification = reinforcementJustifications.find(j => j.id === details.justification_id || j.reason === details.justification_id);
                                            if (justification) {
                                                displayValue += ` \n↳ ${justification.reason}`;
                                            } else {
                                                displayValue += ` \n↳ ${details.justification_id}`;
                                            }
                                        }
                                    }

                                    const isSingleDay = rec.startDate === rec.endDate;
                                    const today = getTodayLocal();
                                    const isClosed = !!rec.endDate && rec.endDate < today;

                                    return (
                                        <div key={rec.id} className="text-xs flex flex-col p-2 rounded border border-indigo-200 bg-indigo-50 text-indigo-800">
                                            <div className="flex items-center justify-between">
                                                <div className="flex flex-col">
                                                    <span className="font-bold flex items-center gap-1 whitespace-pre-line">
                                                        {icon}
                                                        {displayLabel ? `${displayLabel}: ` : ''}{displayValue}
                                                    </span>
                                                    {rec.comment && (
                                                        <div className="mt-1 pt-1 border-t border-indigo-200/50 flex gap-1 items-start italic opacity-80 text-[10px]">
                                                            <MessageSquare size={10} className="mt-0.5 shrink-0" />
                                                            <span>{rec.comment}</span>
                                                        </div>
                                                    )}
                                                    <div className="text-[10px] flex gap-2 items-center mt-0.5 opacity-80">
                                                        {isSingleDay ? (
                                                            <span>Data: {new Date(rec.startDate + 'T00:00:00').toLocaleDateString('pt-BR')}</span>
                                                        ) : (
                                                            <>
                                                                <span>Início: {new Date(rec.startDate + 'T00:00:00').toLocaleDateString('pt-BR')}</span>
                                                                {rec.endDate ? (
                                                                    <span>Fim: {new Date(rec.endDate + 'T00:00:00').toLocaleDateString('pt-BR')}</span>
                                                                ) : (isAbsence && (
                                                                    <span className="flex items-center gap-1 text-amber-700 bg-amber-200 px-1 rounded text-[9px] font-bold uppercase border border-amber-300">
                                                                        <AlertCircle size={10} />
                                                                        Sem data final
                                                                    </span>
                                                                ))}
                                                            </>
                                                        )}
                                                        <span className="bg-indigo-200 text-indigo-800 px-1 rounded text-[9px] font-bold uppercase">Futuro</span>
                                                    </div>

                                                    {rec.type === 'TREINAMENTO' && (() => {
                                                        const instances = calculateTrainingProgress(
                                                            formData,
                                                            alocacoesDeTreinamento,
                                                            shifts,
                                                            workStations,
                                                            undefined,
                                                            generalSettings?.admin_reinforcement_hours_default || 8
                                                        );

                                                        const progress = instances.find(i => i.id === rec.id);

                                                        if (!progress) return null;

                                                        return (
                                                            <div className="mt-2 p-2 bg-indigo-50/50 rounded border border-indigo-100/50">
                                                                <div className="flex justify-between items-center mb-1">
                                                                    <span className="text-[9px] font-bold text-indigo-500 uppercase">Progresso</span>
                                                                    <span className="text-[10px] font-black text-indigo-700">{progress.hoursCompleted}h / {progress.totalHours}h</span>
                                                                </div>
                                                                <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden flex relative border border-slate-200">
                                                                    {progress.initialHours > 0 && (
                                                                        <div
                                                                            className="bg-amber-500 h-full transition-all duration-500"
                                                                            style={{ width: `${progress.initialPercentage}%` }}
                                                                            title={`Iniciais: ${progress.initialHours}h`}
                                                                        ></div>
                                                                    )}
                                                                    <div
                                                                        className="bg-indigo-600 h-full transition-all duration-500"
                                                                        style={{ width: `${Math.max(0, progress.percentageCompleted - progress.initialPercentage)}%` }}
                                                                        title={`Concluído: ${progress.hoursCompleted - progress.initialHours}h`}
                                                                    ></div>
                                                                </div>
                                                            </div>
                                                        );
                                                    })()}
                                                </div>
                                                {rec.type === 'PHTT' && (() => {
                                                    try {
                                                        const d = JSON.parse(rec.details || '{}');
                                                        const impacts = [];

                                                        if (d.isBankHours) {
                                                            const val = d.bankHoursValue || 0;
                                                            impacts.push(
                                                                <div key="bank" className="px-1.5 py-0.5 rounded border border-amber-200 bg-amber-50/50 flex items-center gap-1 shadow-sm">
                                                                    <span className="text-[8px] font-bold text-slate-500 uppercase tracking-tight">Banco de Horas:</span>
                                                                    <span className={`text-[10px] font-black ${val >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                                                                        {val > 0 ? `+${val}` : val} h
                                                                    </span>
                                                                </div>
                                                            );
                                                        }

                                                        if (d.isSaldoAF) {
                                                            const val = d.saldoAFValue || 0;
                                                            impacts.push(
                                                                <div key="af" className="px-1.5 py-0.5 rounded border border-blue-200 bg-blue-50/50 flex items-center gap-1 shadow-sm">
                                                                    <span className="text-[8px] font-bold text-slate-500 uppercase tracking-tight">Saldo AF:</span>
                                                                    <span className={`text-[10px] font-black ${val >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                                                                        {val > 0 ? `+${val}` : val} d
                                                                    </span>
                                                                </div>
                                                            );
                                                        }

                                                        if (impacts.length > 0) {
                                                            return (
                                                                <div className="mr-auto ml-2 flex flex-col gap-1 items-start">
                                                                    {impacts}
                                                                </div>
                                                            );
                                                        }
                                                    } catch (e) { }
                                                    return null;
                                                })()}
                                                <div className="flex items-center gap-1">
                                                    {canEditRecords && checkAbsencePermission(rec) && (!isClosed || canManageClosedRecords) && (
                                                        <button onClick={() => handlePrepareForm(rec.type, rec)} className="text-slate-500 hover:text-blue-600 p-1 bg-white/50 rounded"><Edit2 size={12} /></button>
                                                    )}
                                                    {canEditRecords && checkAbsencePermission(rec) && (!isClosed || canManageClosedRecords) && (
                                                        <button onClick={() => handleDeleteRecord(rec.id)} className="text-slate-500 hover:text-red-600 p-1 bg-white/50 rounded"><Trash2 size={12} /></button>
                                                    )}
                                                </div>
                                            </div>
                                            {auditMap[rec.id] && (
                                                <div className="mt-1 pt-1 border-t border-indigo-200/50 flex gap-1 items-center text-[9px] text-indigo-400">
                                                    <span>Criado por {auditMap[rec.id].userName} em {new Date(auditMap[rec.id].createdAt).toLocaleString('pt-BR')}</span>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                </div>

                {/* MODAL DE SOBREPOSIÇÃO ADICIONAR/EDITAR */}
                {isRecordModalOpen && (
                    <div className="absolute inset-0 z-[70] bg-black/30 flex items-center justify-center backdrop-blur-[1px]">
                        <div className="bg-white rounded-lg shadow-2xl w-96 overflow-hidden flex flex-col max-h-[85vh] border border-slate-300">
                            <div className="bg-blue-50 p-3 border-b border-blue-100 flex justify-between items-center">
                                <h4 className="font-bold text-blue-800 flex items-center gap-2">
                                    {newRecordType === 'POSICAO_FIXA' && <MapPin size={15} className="text-orange-500" />}
                                    {editingRecordId ? 'Editar' : 'Novo'} Registro:{' '}
                                    {newRecordType === 'POSICAO_FIXA' ? 'Posição Fixa'
                                        : newRecordType === 'AUSENCIA' ? 'Ausência'
                                        : newRecordType === 'CONHECIMENTO' ? 'Conhecimento'
                                        : newRecordType === 'TREINAMENTO' ? 'Treinamento'
                                        : newRecordType === 'ATRIBUICAO' ? 'Atribuição'
                                        : newRecordType}
                                </h4>
                                <button onClick={() => setIsRecordModalOpen(false)}><X size={18} className="text-blue-400 hover:text-blue-700" /></button>
                            </div>
                            <div className="p-4 flex-1 overflow-y-auto flex flex-col gap-4">
                                <div>
                                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
                                        {newRecordType === 'PHTT' ? 'Destino' : newRecordType === 'AUSENCIA' ? 'Motivo' : newRecordType === 'POSICAO_FIXA' ? 'Posto Fixo' : 'Valor / Motivo'}
                                    </label>
                                    {newRecordType === 'POSICAO_FIXA' && (
                                        <>
                                            <div className="mb-2 text-xs text-orange-700 bg-orange-50 p-2 rounded border border-orange-200 flex items-start gap-1.5">
                                                <MapPin size={12} className="mt-0.5 shrink-0" />
                                                <span>Define um <strong>posto prioritário</strong> para este empregado. As alocações em outros postos (de hoje até a data final) serão removidas.</span>
                                            </div>
                                            <select className="w-full border p-2 rounded bg-white" value={newRecordData.value} onChange={e => setNewRecordData({ ...newRecordData, value: e.target.value })}>
                                                <option value="">Selecione o Posto Fixo</option>
                                                <option value="EXTRAS">EXTRA</option>
                                                {workStations
                                                    .filter(s => !s.id.startsWith('SYSTEM_'))
                                                    .sort((a, b) => a.name.localeCompare(b.name))
                                                    .map(s => <option key={s.id} value={s.name}>{s.name}</option>)
                                                }
                                            </select>
                                        </>
                                    )}
                                    {(newRecordType === 'PHT' || newRecordType === 'PHTT') && (
                                        <select className="w-full border p-2 rounded bg-white" value={newRecordData.value} onChange={e => setNewRecordData({ ...newRecordData, value: e.target.value })}>
                                            <option value="">Selecione o Grupo</option>
                                            {shiftGroups.map(g => <option key={g.code} value={g.code}>{g.name}</option>)}
                                            <option value="ADM">ADMINISTRATIVO</option>
                                        </select>
                                    )}

                                    {(['PHT', 'PHTT', 'REFORCO'].includes(newRecordType)) && (newRecordData.value === 'ADM' || newRecordExtra === 'ADM') && (
                                        <div className="mt-3">
                                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Posto ADM / Extra</label>
                                            <select className="w-full border p-2 rounded bg-white" value={newRecordAdmStationId} onChange={e => setNewRecordAdmStationId(e.target.value)}>
                                                <option value="">Selecione o Posto</option>
                                                {adminStations.map(s => <option key={s.name} value={s.name}>{s.name}</option>)}
                                                {newRecordType === 'PHTT' && (
                                                    <option value="ADM_TRAINING">TREINAMENTO ADM</option>
                                                )}
                                                <option value="EXTRA">EXTRA</option>
                                            </select>
                                        </div>
                                    )}

                                    {newRecordType === 'PHTT' && (
                                        <div className="mt-3 p-2 bg-blue-50 rounded border border-blue-100">
                                            <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Impacto no Saldo</label>
                                            <select
                                                className="w-full border p-2 rounded bg-white text-xs font-bold text-slate-700 mb-2 focus:ring-2 focus:ring-blue-500 outline-none"
                                                value={phttSaldoMode}
                                                onChange={e => setPhttSaldoMode(e.target.value as any)}
                                            >
                                                <option value="SALDO_AF" title="Para alterações de grupo com registro no CSP">CONSIDERAR SALDO AF</option>
                                                <option value="BANK_HOURS" title="Para alterações de grupo sem registro no CSP">BANCO DE HORAS</option>
                                            </select>

                                            {phttSaldoMode !== 'NONE' && (
                                                <div className="flex items-center justify-between bg-white p-2 rounded border border-blue-200">
                                                    <span className="text-[10px] text-slate-500 font-bold uppercase">
                                                        {phttSaldoMode === 'SALDO_AF' ? 'Impacto Estimado:' : 'Horas Estimadas:'}
                                                    </span>
                                                    <span className={`text-sm font-black ${calculatedSaldo >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                                                        {calculatedSaldo > 0 ? `+${calculatedSaldo}` : calculatedSaldo} {phttSaldoMode === 'SALDO_AF' ? 'd' : 'h'}
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                    {newRecordType === 'AUSENCIA' && (
                                        <AbsenceTypeSelect
                                            value={newRecordData.value}
                                            onChange={(val) => {
                                                const selType = absenceTypes.find(at => at.name === val);
                                                const newEndDate = selType?.noEndDate ? '' : (newRecordData.endDate || newRecordData.startDate);
                                                setNewRecordData({ ...newRecordData, value: val, endDate: newEndDate });
                                                if (val === 'DÉBITO DE HORAS') {
                                                    const date = new Date(newRecordData.startDate + 'T00:00:00');
                                                    const group = getOriginalGroupOnDate(employee, date);
                                                    if (group) {
                                                        const shiftId = getShiftIdForGroupOnDate(date, group, shiftCycles);
                                                        const shift = shifts.find(s => s.id === shiftId);
                                                        setNewRecordDuration(shift?.duration || 12);
                                                    } else {
                                                        setNewRecordDuration(12);
                                                    }
                                                }
                                            }}
                                            absenceTypes={absenceTypes}
                                            currentUserRole={currentUser?.role || 'EMPREGADO'}
                                            extraFilter={(a) => a.name !== 'FOLGA BRIGADISTA' || formData.history.records.some(r =>
                                                r.type === 'ATRIBUICAO' && r.value === 'BRIGADISTA' &&
                                                new Date(r.startDate + 'T00:00:00') <= new Date(newRecordData.startDate + 'T00:00:00') &&
                                                (!r.endDate || new Date(r.endDate + 'T00:00:00') >= new Date(newRecordData.startDate + 'T00:00:00'))
                                            )}
                                        />
                                    )}
                                    {newRecordType === 'CONHECIMENTO' && (
                                        <select className="w-full border p-2 rounded bg-white" value={newRecordData.value} onChange={e => setNewRecordData({ ...newRecordData, value: e.target.value })}>
                                            <option value="">Selecione o Posto</option>
                                            {[...workStations, ...adminStations]
                                                .filter(s => {
                                                    const today = toLocalISOString(new Date());
                                                    if (s.endDate && s.endDate < today) return false;
                                                    if ((s.trainingDurationHours ?? 0) > 0) return true;
                                                    return workStationConfigs?.some(c => c.workStationId === s.id && (c.trainingDurationHours ?? 0) > 0) ?? false;
                                                })
                                                .map(s => <option key={s.name} value={s.name}>{s.name}</option>)
                                            }
                                        </select>
                                    )}
                                    {newRecordType === 'CONHECIMENTO' && knowledgeInfo && newRecordData.startDate && (
                                        <div className="mt-3 bg-emerald-50/50 p-3 rounded-lg border border-emerald-100 animate-in fade-in slide-in-from-top-2 duration-300">
                                            <div className="space-y-3">
                                                <div className="grid grid-cols-2 gap-3">
                                                    <div className="flex flex-col gap-1">
                                                        <span className="text-[9px] font-bold text-emerald-500 uppercase tracking-wider ml-1">Duração do Conhecimento</span>
                                                        <div className="flex items-center gap-1.5 bg-white/50 p-2 rounded-md border border-emerald-100/50">
                                                            <Clock size={14} className="text-emerald-400" />
                                                            <span className="text-sm font-black text-emerald-700">{knowledgeInfo.durationMonths} {knowledgeInfo.durationMonths === 1 ? 'mês' : 'meses'}</span>
                                                        </div>
                                                    </div>
                                                    <div className="flex flex-col gap-1">
                                                        <span className="text-[9px] font-bold text-emerald-500 uppercase tracking-wider ml-1">Horas no Posto</span>
                                                        <div className="flex items-center gap-1.5 bg-white/50 p-2 rounded-md border border-emerald-100/50">
                                                            <BarChart3 size={14} className="text-emerald-400" />
                                                            <span className="text-sm font-black text-emerald-700">{knowledgeInfo.totalHours}h</span>
                                                            <span className="text-[9px] text-emerald-400 ml-auto">({knowledgeInfo.allocCount} turnos)</span>
                                                        </div>
                                                    </div>
                                                </div>
                                                {formData.proficiency === undefined ? (<>
<div className="flex items-center justify-between bg-white/50 p-2 rounded-md border border-emerald-100/50">
                                                    <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Exp. Requerida:</span>
                                                    <span className={`text-xs font-black ${knowledgeInfo.isEffectuatedByTime ? 'text-emerald-600' : 'text-amber-600'}`}>
                                                        {knowledgeInfo.durationMonths} / {knowledgeInfo.reqMonths} meses ({knowledgeInfo.reqYears} {knowledgeInfo.reqYears === 1 ? 'ano' : 'anos'})
                                                    </span>
                                                </div>
                                                {currentUser && (currentUser.role === UserRole.ADMIN || currentUser.role === UserRole.GERENTE) && (
                                                    <div className={`p-2 rounded-md border ${newRecordEffectuated ? 'bg-emerald-100 border-emerald-300' : 'bg-white/50 border-emerald-100/50'} transition-colors`}>
                                                        <label className="flex items-center gap-2 cursor-pointer select-none">
                                                            <div className="relative">
                                                                <input type="checkbox" className="sr-only" checked={newRecordEffectuated} onChange={e => setNewRecordEffectuated(e.target.checked)} />
                                                                <div className={`w-9 h-5 rounded-full transition-colors ${newRecordEffectuated ? 'bg-emerald-500' : 'bg-slate-300'}`}></div>
                                                                <div className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${newRecordEffectuated ? 'translate-x-4' : ''}`}></div>
                                                            </div>
                                                            <ShieldCheck size={14} className={newRecordEffectuated ? 'text-emerald-600' : 'text-slate-400'} />
                                                            <span className="text-[10px] font-bold text-slate-600 uppercase tracking-wider">Efetivar Conhecimento</span>
                                                        </label>
                                                        {newRecordEffectuated && (
                                                            <p className="text-[9px] text-emerald-600 font-medium leading-tight ml-1 mt-1.5">
                                                                O conhecimento será considerado efetivado independente do tempo de experiência requerido pelo posto.
                                                            </p>
                                                        )}
                                                        {!newRecordEffectuated && !knowledgeInfo.isEffectuatedByTime && (
                                                            <p className="text-[9px] text-amber-500 font-medium leading-tight ml-1 mt-1.5">
                                                                Faltam {knowledgeInfo.reqMonths - knowledgeInfo.durationMonths} meses para efetivação automática.
                                                            </p>
                                                        )}
                                                    </div>
                                                )}
</>) : (
                                                    <div className="flex items-center justify-between gap-2 bg-white/50 p-2 rounded-md border border-emerald-100/50">
                                                        <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Nível de proficiência:</span>
                                                        {(() => {
                                                            const nivel = getProficiencyLevel(formData, knowledgeInfo.station.name, toLocalISOString(new Date()));
                                                            return nivel
                                                                ? <span title={PROFICIENCY_INFO[nivel].pratica} className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${PROFICIENCY_INFO[nivel].classe}`}>{nivel} · {PROFICIENCY_INFO[nivel].nome}</span>
                                                                : <span className="text-[10px] text-slate-500">VO ao gravar</span>;
                                                        })()}
                                                        <span className="w-full text-[9px] text-slate-500 leading-tight">VS/VP (referência da equipe) é definido pela avaliação no Mapa de Proficiência.</span>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                    {newRecordType === 'TREINAMENTO' && (
                                        <div className="space-y-3">
                                            <div>
                                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Posto de Treinamento</label>
                                                <select className="w-full border p-2 rounded bg-white" value={newRecordTrainingStation} onChange={e => {
                                                    const sId = e.target.value;
                                                    setNewRecordTrainingStation(sId);
                                                    const station = workStations.find(s => s.id === sId);
                                                    if (station) {
                                                        setNewRecordData(prev => ({ ...prev, value: station.name }));
                                                        const hours = station.trainingDurationHours ||
                                                            workStationConfigs?.find(c => c.workStationId === station.id)?.trainingDurationHours || 0;
                                                        setNewRecordTotalHours(hours);
                                                    }
                                                }}>
                                                    <option value="">Selecione o Posto</option>
                                                    {workStations.filter(s => {
                                                        const today = toLocalISOString(new Date());
                                                        if (s.endDate && s.endDate < today) return false;
                                                        if ((s.trainingDurationHours ?? 0) > 0) return true;
                                                        return workStationConfigs?.some(c => c.workStationId === s.id && (c.trainingDurationHours ?? 0) > 0) ?? false;
                                                    }).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                                                </select>
                                            </div>

                                            {newRecordTrainingStation && (() => {
                                                const s = workStations.find(ws => ws.id === newRecordTrainingStation);
                                                const effectiveTrainingHours = s?.trainingDurationHours ||
                                                    workStationConfigs?.find(c => c.workStationId === s?.id)?.trainingDurationHours;
                                                if (s && effectiveTrainingHours) {
                                                    return (
                                                        <div className="bg-indigo-50/50 p-3 rounded-lg border border-indigo-100 animate-in fade-in slide-in-from-top-2 duration-300">
                                                            <div className="space-y-3">
                                                                <div className="grid grid-cols-2 gap-3 items-center">
                                                                    <div className="flex flex-col gap-1">
                                                                        <label className="block text-[9px] font-bold text-indigo-400 uppercase tracking-wider ml-1">Duração Total (h)</label>
                                                                        <div className="flex items-center justify-between bg-white/50 p-2 rounded-md border border-indigo-100/50">
                                                                            <input
                                                                                type="number"
                                                                                className="w-full bg-transparent border-none text-sm font-black text-indigo-700 leading-none focus:ring-0 outline-none p-0"
                                                                                value={newRecordTotalHours || effectiveTrainingHours}
                                                                                onChange={e => setNewRecordTotalHours(Math.max(1, Number(e.target.value)))}
                                                                                max={effectiveTrainingHours}
                                                                                min={1}
                                                                            />
                                                                            <BookOpen size={14} className="text-indigo-300" />
                                                                        </div>
                                                                    </div>

                                                                    <div className="flex flex-col gap-1">
                                                                        <label className="block text-[9px] font-bold text-indigo-600 uppercase tracking-wider ml-1">Horas Iniciais</label>
                                                                        <input
                                                                            type="number"
                                                                            className="w-full px-2 py-1.5 border border-indigo-200 rounded-md bg-white text-xs font-bold text-indigo-700 focus:ring-2 focus:ring-indigo-500 transition-all outline-none"
                                                                            value={newRecordInitialHours}
                                                                            onChange={e => setNewRecordInitialHours(Number(e.target.value))}
                                                                            min={0}
                                                                            max={newRecordTotalHours || effectiveTrainingHours}
                                                                            placeholder="0"
                                                                        />
                                                                    </div>
                                                                </div>
                                                                <p className="text-[9px] text-indigo-400 italic leading-tight ml-1">
                                                                    * A duração total pode ser personalizada para este registro.
                                                                </p>
                                                                {/* Toggle Treinamento Prioritário */}
                                                                <label className="flex items-center gap-2 mt-2 cursor-pointer select-none">
                                                                    <div className="relative">
                                                                        <input type="checkbox" className="sr-only" checked={newRecordPriority} onChange={e => setNewRecordPriority(e.target.checked)} />
                                                                        <div className={`w-9 h-5 rounded-full transition-colors ${newRecordPriority ? 'bg-orange-500' : 'bg-slate-300'}`}></div>
                                                                        <div className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${newRecordPriority ? 'translate-x-4' : ''}`}></div>
                                                                    </div>
                                                                    <span className="text-[10px] font-bold text-slate-600 uppercase tracking-wider">🔶 Treinamento Prioritário</span>
                                                                </label>
                                                                {newRecordPriority && (
                                                                    <p className="text-[9px] text-orange-500 font-medium leading-tight ml-1 mt-1">
                                                                        Ao ativar, o empregado será direcionado exclusivamente para o posto de treinamento. Alocações futuras existentes serão removidas.
                                                                    </p>
                                                                )}
                                                            </div>
                                                        </div>
                                                    );
                                                }
                                                return null;
                                            })()}
                                        </div>
                                    )}
                                    {newRecordType === 'ATRIBUICAO' && (
                                        <select className="w-full border p-2 rounded bg-white" value={newRecordData.value} onChange={e => setNewRecordData({ ...newRecordData, value: e.target.value })}>
                                            <option value="">Selecione a Atribuição</option>
                                            {assignmentTypes
                                                .filter(a => !currentUser || isRoleSuperiorOrEqual(currentUser.role, a.creationRole as UserRole))
                                                .map(a => <option key={a.id} value={a.name}>{a.name}</option>)
                                            }
                                        </select>
                                    )}
                                    {newRecordType === 'REFORCO' && (
                                        <div className="space-y-2">
                                            <select className="w-full border p-2 rounded bg-white" value={newRecordData.value} onChange={e => setNewRecordData({ ...newRecordData, value: e.target.value })}>
                                                <option value="">Selecione o Modo</option>
                                                <option value="REFORCO">REFORÇO</option>
                                                <option value="PERMUTA">PERMUTA</option>
                                            </select>
                                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Onde?</label>
                                            <select className="w-full border p-2 rounded bg-white" value={newRecordExtra} onChange={e => setNewRecordExtra(e.target.value)}>
                                                <option value="">Selecione o Destino</option>
                                                {shiftGroups.map(g => <option key={g.code} value={g.code}>{g.name}</option>)}
                                                <option value="ADM">ADMINISTRATIVO</option>
                                            </select>
                                        </div>
                                    )}
                                </div>

                                {newRecordType === 'AUSENCIA' && newRecordData.value === 'FÉRIAS' && (
                                    <div className="grid grid-cols-2 gap-2 p-2 bg-amber-50 rounded border border-amber-100">
                                        <div>
                                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Grupo (PHT)</label>
                                            <input
                                                type="text"
                                                className="w-full border p-2 rounded bg-white uppercase"
                                                value={newRecordGroup}
                                                onChange={e => setNewRecordGroup(e.target.value.toUpperCase())}
                                                maxLength={10}
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Rodada</label>
                                            <input
                                                type="number"
                                                className="w-full border p-2 rounded bg-white"
                                                value={newRecordRound}
                                                onChange={e => {
                                                    const val = parseInt(e.target.value);
                                                    setNewRecordRound(isNaN(val) ? '1' : Math.min(10, Math.max(1, val)).toString());
                                                }}
                                                min={1}
                                                max={10}
                                            />
                                        </div>
                                    </div>
                                )}

                                {newRecordType === 'AUSENCIA' && newRecordData.value === 'DÉBITO DE HORAS' && (
                                    <div className="p-2 bg-red-50 rounded border border-red-100">
                                        <label className="block text-xs font-bold text-slate-500 uppercase mb-1 flex items-center gap-1">
                                            <Clock size={12} /> Duração do Débito (h)
                                        </label>
                                        <input
                                            type="number"
                                            className="w-full border p-2 rounded bg-white"
                                            value={newRecordDuration}
                                            onChange={e => {
                                                const val = Number(e.target.value);
                                                setNewRecordDuration(val > maxDebitDuration ? maxDebitDuration : val);
                                            }}
                                            min={1}
                                            max={maxDebitDuration}
                                            step={1}
                                        />
                                        <p className="text-[10px] text-red-600 mt-1 italic">
                                            * Este valor será subtraído do banco de horas de reforço.
                                        </p>
                                    </div>
                                )}

                                {newRecordType === 'REFORCO' && (
                                    <div className="flex flex-col gap-2 p-2 bg-green-50 rounded border border-green-100">
                                        <div className={`grid ${newRecordData.value === 'PERMUTA' ? 'grid-cols-1' : 'grid-cols-2'} gap-2`}>
                                            <div>
                                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1 flex items-center gap-1">
                                                    <Clock size={12} /> Duração (h)
                                                </label>
                                                <input
                                                    type="number"
                                                    className="w-full border p-2 rounded bg-white font-bold"
                                                    value={newRecordDuration}
                                                    onChange={e => setNewRecordDuration(Number(e.target.value))}
                                                    min={1}
                                                    max={24}
                                                />
                                            </div>
                                            {newRecordData.value !== 'PERMUTA' && (
                                                <div>
                                                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1 flex items-center gap-1">
                                                        <MessageSquare size={12} /> Justificativa
                                                    </label>
                                                    <select
                                                        className="w-full border p-2 rounded bg-white font-bold"
                                                        value={newRecordJustificationId}
                                                        onChange={e => setNewRecordJustificationId(e.target.value)}
                                                    >
                                                        <option value="">Selecione...</option>
                                                        {reinforcementJustifications.map(j => (
                                                            <option key={j.id} value={j.id}>{j.reason}</option>
                                                        ))}
                                                    </select>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )}

                                <div className="grid grid-cols-2 gap-2">
                                    <div className={`${newRecordType === 'REFORCO' ? 'col-span-2' : ''}`}>
                                        <label className="block text-xs font-bold text-slate-500 uppercase mb-1">{newRecordType === 'REFORCO' ? 'Data' : 'Início / Data'}</label>
                                        <input
                                            type="date"
                                            className="w-full border p-2 rounded bg-white"
                                            value={newRecordData.startDate}
                                            onChange={e => handleStartDateChange(e.target.value)}
                                            onBlur={handleStartDateBlur}
                                            style={{ colorScheme: 'light' }}
                                        />
                                    </div>
                                    {newRecordType !== 'PHT' && newRecordType !== 'REFORCO' &&
                                     !(newRecordType === 'AUSENCIA' && absenceTypes.find(at => at.name === newRecordData.value)?.noEndDate) && (
                                        <div>
                                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
                                                Fim {newRecordType === 'PHTT' || newRecordType === 'POSICAO_FIXA' ? '(Obrigatório)' : ''}
                                            </label>
                                            <input
                                                type="date"
                                                className="w-full border p-2 rounded bg-white"
                                                value={newRecordData.endDate}
                                                onChange={e => handleEndDateChange(e.target.value)}
                                                onBlur={handleEndDateBlur}
                                                style={{ colorScheme: 'light' }}
                                            />
                                        </div>
                                    )}
                                </div>

                                <div>
                                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Comentário</label>
                                    <input
                                        type="text"
                                        className="w-full border p-2 rounded bg-white"
                                        value={newRecordComment}
                                        onChange={e => setNewRecordComment(e.target.value)}
                                        maxLength={200}
                                        placeholder="Opcional"
                                    />
                                </div>
                            </div>
                            <div className="p-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
                                <button onClick={() => setIsRecordModalOpen(false)} className="px-3 py-1 text-slate-500 hover:bg-slate-200 rounded text-sm">Cancelar</button>
                                <button onClick={handleSaveRecord} disabled={salvandoRegistro} className="px-4 py-1 bg-blue-600 text-white rounded font-bold flex items-center gap-2 text-sm disabled:opacity-50 disabled:cursor-wait"><Save size={16} /> Salvar Registro</button>
                            </div>
                        </div>
                    </div>
                )}

                {/* MODAL DE CONFIRMAÇÃO DE EXCLUSÃO */}
                {recordToDelete && (
                    <div className="absolute inset-0 z-[80] flex items-center justify-center bg-black/40 backdrop-blur-[1px]">
                        <div className="bg-white rounded p-6 shadow-xl w-72 border border-slate-200">
                            <h3 className="font-bold text-base text-slate-800 mb-2">Confirmar Exclusão</h3>
                            <p className="text-slate-600 text-xs mb-6">Deseja realmente excluir este registro? Esta ação não pode ser desfeita.</p>
                            <div className="flex justify-end gap-2">
                                <button
                                    onClick={() => setRecordToDelete(null)}
                                    className="px-3 py-1.5 text-slate-600 hover:bg-slate-100 rounded text-xs"
                                >
                                    Cancelar
                                </button>
                                <button
                                    onClick={confirmDeleteRecord}
                                    className="px-3 py-1.5 bg-red-600 text-white rounded hover:bg-red-700 text-xs font-bold"
                                >
                                    Excluir
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* MODAL DE RESOLUÇÃO DE CONFLITOS (AUSENCIA vs REFORCO) */}
                {isConflictModalOpen && (
                    <div className="absolute inset-0 z-[80] flex items-center justify-center bg-black/40 backdrop-blur-[1px]">
                        <div className="bg-white rounded p-6 shadow-xl w-[500px] border border-amber-200 max-h-[80vh] flex flex-col">
                            <h3 className="font-bold text-lg text-amber-800 mb-2 flex items-center gap-2"><AlertCircle size={20} /> Conflitos Detectados</h3>
                            <p className="text-slate-600 text-sm mb-4">
                                Não é possível adicionar esta ausência pois existem registros de Reforço/Permuta no período solicitado.
                                Resolva os conflitos abaixo para continuar.
                            </p>

                            <div className="flex-1 overflow-y-auto mb-4 border border-slate-200 rounded max-h-60">
                                {conflictingRecords.map(rec => (
                                    <div key={rec.id} className="flex items-center justify-between p-3 border-b border-slate-100 last:border-0 hover:bg-slate-50">
                                        <div className="flex flex-col">
                                            <span className="font-bold text-slate-700 text-sm">
                                                {getFriendlyValue(rec.type, rec.value, rec.details, shiftGroups, workStations, adminStations)}
                                            </span>
                                            <span className="text-xs text-slate-500">
                                                {new Date(rec.startDate + 'T00:00:00').toLocaleDateString('pt-BR')}
                                            </span>
                                        </div>
                                        <button
                                            onClick={async () => {
                                                // Exclusão direta sem confirmação
                                                const updatedRecords = formData.history.records.filter(r => r.id !== rec.id);
                                                const updatedEmployee = { ...formData, history: { ...formData.history, records: updatedRecords } };
                                                setFormData(updatedEmployee);
                                                onSave(updatedEmployee);
                                                setConflictingRecords(prev => prev.filter(r => r.id !== rec.id));

                                            }}
                                            className="text-red-500 hover:text-red-700 hover:bg-red-50 p-2 rounded transition-colors text-xs font-bold flex items-center gap-1"
                                        >
                                            <Trash2 size={14} /> Remover
                                        </button>
                                    </div>
                                ))}
                                {conflictingRecords.length === 0 && (
                                    <div className="p-8 text-center text-slate-400 text-sm italic">
                                        Todos os conflitos foram resolvidos.
                                    </div>
                                )}
                            </div>

                            <div className="flex justify-end gap-2">
                                <button
                                    onClick={() => {
                                        setIsConflictModalOpen(false);
                                        setConflictingRecords([]);
                                    }}
                                    className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded text-sm"
                                >
                                    Cancelar
                                </button>
                                <button
                                    onClick={() => {
                                        setIsConflictModalOpen(false);
                                        setConflictingRecords([]);
                                    }}
                                    disabled={conflictingRecords.length > 0}
                                    className={`px-4 py-2 rounded text-white text-sm font-bold flex items-center gap-2 ${conflictingRecords.length > 0 ? 'bg-slate-400 cursor-not-allowed' : 'bg-blue-600 hover:bg-blue-700'}`}
                                >
                                    <CheckCircle size={16} /> Continuar
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {trocaAdmModalOpen && formData && (
                <TrocaPostoAdmModal
                    employee={formData}
                    adminStations={adminStations}
                    sectorId={sectorId}
                    initialDate={initialDate}
                    editingRecord={trocaAdmEditingRecord}
                    onClose={() => { setTrocaAdmModalOpen(false); setTrocaAdmEditingRecord(undefined); }}
                    onSave={(updatedEmployee) => {
                        setFormData(updatedEmployee);
                        onSave(updatedEmployee);
                        setTrocaAdmModalOpen(false);
                        setTrocaAdmEditingRecord(undefined);
                        showToast(trocaAdmEditingRecord ? 'Rodízio atualizado!' : 'Rodízio registrado!', 'success');
                    }}
                />
            )}
        </div>
    );
};

export default EmployeeHistoryModal;
