
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import EmployeeAvatar from './EmployeeAvatar';
import { supabase } from '../supabase';
import { Employee, ShiftGroupConfig, WorkStation, WorkStationWithConfig, EmployeeRecord, AbsenceType, AssignmentType, User, UserRole, Ranking, RankingEntry, DailyAllocation, GeneralSettings, ReinforcementJustification, NotificationPreferences, VacationScoreRule, ShiftConfig, ShiftCycle, MaintenanceStop, StopAllocation, WorkStationConfig } from '../types';
import { Save, MapPin, User as UserIcon, Phone, Search, Camera, Plus, AlertCircle, CheckCircle, History, Trash2, X, Car, ArrowLeftRight, Edit2, CalendarOff, MessageSquare, FileDown, FileUp, Loader2, UserX, UserCheck, GraduationCap, Menu, AlertTriangle, Clock, Calendar, Info, ClipboardList, BookOpen, ShieldCheck, BarChart3, BellRing } from 'lucide-react';
import { hasPermission, Permission, isRoleSuperiorOrEqual, ROLE_LABELS } from '../utils/permissions';
import { carimbarAutorizacao, excecoesPorMudancaDeRegistros, excessoDeHorasExtras, manterAutorizacaoDeHorasExtras } from '../utils/laborCompliance';
import { carimbarAlocacoesDaRemocao, confirmarExcecoesDeRegistro, confirmarHorasExtrasDoPhtt, confirmarHorasExtrasDoReforco, ResultadoConfirmacao } from '../utils/laborComplianceConfirm';
import { getTodayLocal, toLocalISOString } from '../utils/dateUtils';
import { useConfirm } from './ConfirmProvider';
import { useSectorUsers } from '../hooks/useSectorUsers';
import { EMPLOYEES_QUERY_KEY } from '../hooks/useEmployees';
import { SYSTEM_IDS, getSectorSystemIds } from '../data';
import { getFriendlyValue, validatePHTTOverlap, validateAbsenceOverlap, validatePHTTLogic, validateReforcoLogic, validatePHTLogic, validateTrainingOverlap } from '../utils/validationUtils';
import { auditService } from '../services/AuditService';
import { compressImage } from '../utils/imageUtils';
import { calculateMonthReinforcementHours, getShiftIdForGroupOnDate, getOriginalGroupOnDate, isEmployeeRetiredOnDate, calculatePHTTSaldo, getYearlyAccumulatedSaldoAF, calculatePHTTBankHours, getExperienceYears, getPhtVigente } from '../utils/scheduleUtils';
import { getProficiencyLevel, PROFICIENCY_INFO } from '../utils/proficiency';
import { getApplicableRankingForVacation, createRankingPositionResolver, getRegrasVigentes } from '../utils/rankingUtils';
import { removerRegistro } from '../utils/phtExclusao';
import { encerrarRegistrosNaInativacao, getInativacaoProgramada, cancelarInativacao, encerrarInativacaoNaReativacao } from '../utils/inativacao';
import { calculateTrainingProgress, mesclarAlocacoesDeTreinamento, podeEfetivarTreinamento, TrainingInstance } from '../utils/trainingUtils';
import { useTrainingAllocations, inicioDoTreinamentoMaisAntigo } from '../hooks/useTrainingAllocations';
import { useEfetivarTreinamento } from '../hooks/useEfetivarTreinamento';
import TrocaPostoAdmModal from './TrocaPostoAdmModal';
import PushNotificationSettings from './PushNotificationSettings';
import ShiftSwapSelfPanel from './ShiftSwapSelfPanel';
import ReinforcementApplicationSelfPanel from './ReinforcementApplicationSelfPanel';
import { modoCandidatura } from '../utils/candidaturaReforco';
import { useNavigate } from 'react-router-dom';
import { slugify } from '../utils/stringUtils';
import { View, VIEW_SLUGS } from '../utils/viewSlugs';
import CalendarFeedSettings from './CalendarFeedSettings';
import AbsenceTypeSelect from './AbsenceTypeSelect';
import { logger } from '../utils/logger';
import { parseRecordDetails } from '../utils/jsonUtils';
import { exigirOk, mensagemDeFalha } from '../utils/supabaseErro';
import { conhecimentoSobreposto, mensagemConhecimentoDuplicado } from '../utils/conhecimentoDuplicado';
import { alocacoesQueSaemComOConhecimento, apagarAlocacoesPorId } from '../utils/conhecimentoExclusao';

interface EmployeeProfileProps {
    employees: Employee[];
    onUpdateEmployees: (employees: Employee[], deactivationDate?: string) => void;
    shiftGroups: ShiftGroupConfig[];
    workStations: WorkStationWithConfig[];
    adminStations: WorkStationWithConfig[];
    absenceTypes: AbsenceType[];
    assignmentTypes: AssignmentType[];
    currentUser: User & { role: UserRole };
    sectorId: string;
    rankings: Ranking[];
    rankingEntries: RankingEntry[];
    allocations: DailyAllocation[];
    onUpdateAllocations: (allocations: DailyAllocation[]) => Promise<unknown>;
    generalSettings: GeneralSettings;
    /**
     * Regras de pontuação vigentes do setor. Só entram no cálculo da posição
     * para rankings anteriores ao congelamento das regras (`score_rules` nulo);
     * os demais usam as suas próprias. Ver `getRegrasDoRanking`.
     */
    vacationRules: VacationScoreRule[];
    shifts: ShiftConfig[];
    shiftCycles: ShiftCycle[];
    maintenanceStops?: MaintenanceStop[];
    stopAllocations?: StopAllocation[];
    reinforcementJustifications: ReinforcementJustification[];
    initialEmployeeId?: string;
    onEmployeeChange?: (employeeId: string) => void;
    selectedDate?: Date;
    hideSidebar?: boolean;
    /** Contexto de autoatendimento (tela "Meus Dados"): oculta a aba Dados. */
    selfService?: boolean;
    onGenerateReport?: (employeeId: string) => void;
    onViewPersonalRecords?: (employeeId: string) => void;
    workStationConfigs?: WorkStationConfig[];
    /** Nome do setor: monta o link do push de permuta (aba Permutas). */
    sectorName?: string;
    extraHolidays?: { day: number; month: number; name: string }[];
}

// Componente Simples de Notificação Toast
type Tab = 'DATA' | 'HISTORY' | 'DOCS' | 'RECORDS' | 'NOTIFICATIONS' | 'SWAPS' | 'REINFORCEMENTS';

/**
 * Normaliza o rascunho da aba Notificações (mapa solto de checkbox) no formato
 * gravado em `employees.notification_preferences`. As três chaves obrigatórias
 * são opt-in: ausente vale como desligado. `shift_reminder` e `route_reminder`
 * ficam de fora de propósito — são opt-out, e ausente significa ligado (ver types.ts).
 */
const toNotificationPreferences = (prefs: Record<string, boolean | undefined>): NotificationPreferences => ({
    ...prefs,
    record_created: prefs.record_created ?? false,
    record_edited: prefs.record_edited ?? false,
    record_deleted: prefs.record_deleted ?? false
});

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

export const EmployeeProfile = ({
    employees,
    onUpdateEmployees,
    shiftGroups,
    workStations,
    adminStations,
    absenceTypes,
    assignmentTypes,
    currentUser,
    sectorId,
    rankings,
    rankingEntries,
    allocations,
    onUpdateAllocations,
    generalSettings,
    vacationRules,
    shifts,
    shiftCycles,
    maintenanceStops = [],
    stopAllocations = [],
    reinforcementJustifications = [],
    initialEmployeeId,
    onEmployeeChange,
    selectedDate = new Date(),
    hideSidebar,
    selfService = false,
    onGenerateReport,
    onViewPersonalRecords,
    workStationConfigs,
    sectorName,
    extraHolidays
}: EmployeeProfileProps) => {
    const [selectedId, setSelectedId] = useState<string>(initialEmployeeId || '');
    const [formData, setFormData] = useState<Employee | undefined>(undefined);
    // Progresso do treinamento: o histórico inteiro do empregado, não só a
    // janela de ±45 dias da escala (que mostrava 468h de 629h na LOPES).
    const { data: historicoTreinamento } = useTrainingAllocations(sectorId, inicioDoTreinamentoMaisAntigo([formData]), formData?.id);
    const alocacoesDeTreinamento = useMemo(
        () => mesclarAlocacoesDeTreinamento(historicoTreinamento, allocations),
        [historicoTreinamento, allocations],
    );
    const [isCreating, setIsCreating] = useState(false);
    const [activeTab, setActiveTab] = useState<Tab>(selfService ? 'RECORDS' : 'DATA');
    const [showInactiveEmployees, setShowInactiveEmployees] = useState(false);
    const [showRetiredEmployees, setShowRetiredEmployees] = useState(false); // Novo estado

    // Rascunho das preferências de notificação, mantido FORA de `formData`.
    // `formData` é ressincronizado a cada nova referência de `employees` (refetch
    // do TanStack Query, invalidação por Realtime), o que desmarcava as caixas
    // antes de o usuário salvar. `null` = nada pendente, mostra o que veio do banco.
    const [notifDraft, setNotifDraft] = useState<Record<string, boolean | undefined> | null>(null);
    const [isSavingNotif, setIsSavingNotif] = useState(false);

    const confirm = useConfirm();
    const queryClient = useQueryClient();
    const efetivarTreinamento = useEfetivarTreinamento(
        sectorId,
        currentUser.shortName || currentUser.name || 'Usuário',
        hasPermission(currentUser.role, Permission.EDIT_PROFICIENCY, sectorId),
    );

    // PERMISSIONS
    const isSelf = selectedId && (currentUser as any).employeeId === selectedId;
    const navigate = useNavigate();
    const inativacaoProgramada = formData ? getInativacaoProgramada(formData.history.records, getTodayLocal()) : undefined;
    const canEditSensitive = hasPermission(currentUser.role, Permission.MANAGE_EMPLOYEES_SENSITIVE, sectorId);
    // Edição de dados pessoais só na área Pessoal, por Gerente/Admin — não pelo
    // próprio empregado (por isso `isSelf` não entra aqui).
    const canEditPersonal = canEditSensitive;
    // No autoatendimento ("Meus Dados") a aba Dados é removida: a manutenção desses
    // dados acontece apenas na área Pessoal.
    //
    // Na área Pessoal a aba fica com Coordenador/Gerente/Admin ou com o próprio
    // empregado — o MESMO corte que `get_sector_employees` usa para revelar a
    // matrícula (ver sql/DATABASE_SCHEMA.md). Não dá para usar VIEW_EMPLOYEES como
    // porteiro: ela é a primeira permissão de TODOS os papéis (Empregado inclusive)
    // e é o que abre a própria view PESSOAL, cuja barra lateral lista o setor
    // inteiro — bastaria clicar num colega. Nem MANAGE_EMPLOYEES_SENSITIVE, que
    // Coordenador não tem e tiraria dele uma aba que sempre teve.
    //
    // O corte importa porque a aba não é uniformemente protegida: a matrícula sai
    // mascarada do banco, mas o e-mail vem da conta vinculada via `useSectorUsers`,
    // sem máscara equivalente — quem vê a aba, vê o e-mail.
    const canViewPersonalData = isRoleSuperiorOrEqual(currentUser.role, UserRole.COORDENADOR);
    const showDataTab = !selfService && (canViewPersonalData || !!isSelf);

    // E-mail exibido no perfil vem da conta de usuário vinculada, não de um campo
    // próprio do empregado. O login costuma estar em profiles.username (é o que a
    // lista de Membros mostra); profiles.email pode estar vazio — por isso o fallback.
    const { data: sectorUsers } = useSectorUsers(sectorId);
    const linkedUserEmail = useMemo(() => {
        const linked = sectorUsers?.find(u => u.employeeId === selectedId);
        return linked?.email || linked?.username || '';
    }, [sectorUsers, selectedId]);
    const canManageLifecycle = hasPermission(currentUser.role, Permission.MANAGE_EMPLOYEES_LIFECYCLE, sectorId);
    const canAuthorizeLaborExceptions = hasPermission(currentUser.role, Permission.AUTHORIZE_LABOR_EXCEPTIONS, sectorId);

    /**
     * Mudança de registro que gera interstício < 11h ou 7º dia — mesma
     * conferência do histórico da Escala Diária (EmployeeHistoryModal).
     */
    const conferirMudancaDeRegistros = async (antes: Employee, recordsDepois: EmployeeRecord[], operacao: 'salvar' | 'excluir' = 'salvar'): Promise<ResultadoConfirmacao> =>
        confirmarExcecoesDeRegistro({
            confirm,
            avisar: msg => showToast(msg, 'error'),
            podeAutorizar: canAuthorizeLaborExceptions,
            excecoes: excecoesPorMudancaDeRegistros({
                antes,
                depois: { ...antes, history: { ...antes.history, records: recordsDepois } },
                dailyAllocations: allocations,
                stopAllocations,
                shiftCycles,
                shifts,
                hoje: getTodayLocal(),
                absenceTypes,
                adminStations,
            }),
            nome: antes.shortName || antes.name,
            operacao,
        });

    /** "Lançar ausência primeiro": abre o formulário de AUSÊNCIA na data do turno em conflito. */
    const abrirAusenciaNaData = (data: string) => {
        setEditingRecordId(null);
        setNewRecordType('AUSENCIA');
        setNewRecordData({ startDate: data, endDate: data, value: '' });
        setNewRecordExtra('');
        setNewRecordAdmStationId('');
        setNewRecordComment('');
        setIsRecordModalOpen(true);
        showToast('Lance a ausência deste turno e depois salve de novo a mudança anterior.', 'success');
    };
    const canEditRecords = hasPermission(currentUser.role, Permission.MANAGE_EMPLOYEES_RECORDS, sectorId);
    const canModifyRecords = hasPermission(currentUser.role, Permission.MANAGE_EMPLOYEES_RECORDS, sectorId); // Same as canEditRecords
    const canManageClosedRecords = hasPermission(currentUser.role, Permission.MANAGE_CLOSED_RECORDS, sectorId);
    const canManageFixedPosition = hasPermission(currentUser.role, Permission.MANAGE_FIXED_POSITION, sectorId);

    // --- PREFERÊNCIAS DE NOTIFICAÇÃO (aba Notificações) ---
    // Preferência é dado pessoal: quem edita é sempre o próprio empregado, e por
    // isso não pode depender de MANAGE_EMPLOYEES_* (que o botão "Salvar" do topo
    // exige). Ver `handleSaveNotificationPrefs`.
    const storedNotifPrefs = useMemo(
        () => employees.find(e => e.id === selectedId)?.notification_preferences as Record<string, boolean | undefined> | undefined,
        [employees, selectedId]
    );
    const notifPrefs: Record<string, boolean | undefined> = notifDraft ?? storedNotifPrefs ?? {};
    const notifDirty = notifDraft !== null
        && JSON.stringify(notifDraft) !== JSON.stringify(storedNotifPrefs ?? {});

    // Trocar de empregado descarta o rascunho — ele pertence à pessoa selecionada.
    useEffect(() => {
        setNotifDraft(null);
    }, [selectedId]);

    useEffect(() => {
        if (initialEmployeeId) {
            setSelectedId(initialEmployeeId);
            setIsCreating(false);
            setActiveTab(selfService ? 'RECORDS' : 'DATA');
        }
    }, [initialEmployeeId, selfService]);

    // Se a aba "Dados" está oculta (autoatendimento ou sem permissão de ver dados
    // pessoais) e não se está criando, garante que o conteúdo caia em "Registros".
    useEffect(() => {
        if (!showDataTab && !isCreating && activeTab === 'DATA') {
            setActiveTab('RECORDS');
        }
    }, [showDataTab, isCreating, activeTab]);

    // Sincroniza seleção com a URL através do callback
    useEffect(() => {
        if (selectedId && onEmployeeChange && selectedId !== initialEmployeeId) {
            onEmployeeChange(selectedId);
        }
    }, [selectedId, onEmployeeChange, initialEmployeeId]);

    const [searchTerm, setSearchTerm] = useState(''); // Estado de busca
    const [isUploading, setIsUploading] = useState(false);
    const [isSidebarOpen, setIsSidebarOpen] = useState(false); // Mobile Sidebar State

    // --- ESTADO DO MODAL DE REGISTRO ---
    const [isRecordModalOpen, setIsRecordModalOpen] = useState(false);
    const [trocaAdmModalOpen, setTrocaAdmModalOpen] = useState(false);
    const [trocaAdmEditingRecord, setTrocaAdmEditingRecord] = useState<EmployeeRecord | undefined>(undefined);
    const [editingRecordId, setEditingRecordId] = useState<string | null>(null);
    const [newRecordType, setNewRecordType] = useState<EmployeeRecord['type']>('PHT');
    const [selectedRecordTypeFilter, setSelectedRecordTypeFilter] = useState<string>('PHT'); // Novo estado para filtro

    const [newRecordData, setNewRecordData] = useState<{ startDate: string, endDate: string, value: string }>({
        startDate: getTodayLocal(),
        endDate: '',
        value: ''
    });
    const [newRecordExtra, setNewRecordExtra] = useState<string>(''); // Para Grupo em Reforço/Permuta
    const [newRecordAdmStationId, setNewRecordAdmStationId] = useState<string>(''); // Para Posto ADM
    const [newRecordComment, setNewRecordComment] = useState<string>(''); // Comentário geral

    // Novo estado para detalhes de Férias
    const [newRecordRound, setNewRecordRound] = useState<string>('1');
    const [newRecordGroup, setNewRecordGroup] = useState<string>('');

    // Novo estado para detalhes de Treinamento
    const [newRecordTrainingStationId, setNewRecordTrainingStationId] = useState<string>('');

    const [newRecordDuration, setNewRecordDuration] = useState<number>(12);
    const [newRecordTotalHours, setNewRecordTotalHours] = useState<number>(0);
    const [newRecordInitialHours, setNewRecordInitialHours] = useState<number>(0);
    const [newRecordPriority, setNewRecordPriority] = useState<boolean>(false);
    const [newRecordEffectuated, setNewRecordEffectuated] = useState<boolean>(false);
    const [newRecordJustificationId, setNewRecordJustificationId] = useState<string>('');

    // Resumo de alocações para conhecimento (horas no posto)
    const [knowledgeAllocSummary, setKnowledgeAllocSummary] = useState<{ stationId: string; count: number }[]>([]);

    // Novos estados para Saldo AF e Banco de Horas
    const [phttSaldoMode, setPhttSaldoMode] = useState<'NONE' | 'SALDO_AF' | 'BANK_HOURS'>('BANK_HOURS');
    const [calculatedSaldo, setCalculatedSaldo] = useState(0);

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
                        generalSettings.admin_reinforcement_hours_default || 8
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
    }, [newRecordType, newRecordData.startDate, newRecordData.endDate, newRecordData.value, formData, shiftCycles, editingRecordId, phttSaldoMode, generalSettings.admin_reinforcement_hours_default]);

    const maxDebitDuration = useMemo(() => {
        if (newRecordType === 'AUSENCIA' && newRecordData.value === 'DÉBITO DE HORAS' && newRecordData.startDate && formData) {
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
                .filter((row: any) => row.employee_id === formData?.id)
                .map((row: any) => ({
                    stationId: row.station_id,
                    count: Number(row.alloc_count) || 0,
                }));

            const byStation: Record<string, number> = {};
            empSummary.forEach((s: any) => { byStation[s.stationId] = (byStation[s.stationId] || 0) + s.count; });
            setKnowledgeAllocSummary(Object.entries(byStation).map(([stationId, count]) => ({ stationId, count: count as number })));
        };

        fetchSummary();
        return () => { cancelled = true; };
    }, [isRecordModalOpen, newRecordType, sectorId, formData?.id]);

    // Informações calculadas para o CONHECIMENTO selecionado
    const knowledgeInfo = useMemo(() => {
        if (newRecordType !== 'CONHECIMENTO' || !newRecordData.value) return null;

        const station = [...workStations, ...adminStations].find(s => s.name === newRecordData.value || s.id === newRecordData.value);
        if (!station) return null;

        let durationMonths = 0;
        if (newRecordData.startDate) {
            const start = new Date(newRecordData.startDate + 'T00:00:00');
            const now = new Date();
            durationMonths = (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth());
            if (now.getDate() < start.getDate()) durationMonths--;
            if (durationMonths < 0) durationMonths = 0;
        }

        const summary = knowledgeAllocSummary.find(s => s.stationId === station.id);
        const allocCount = summary?.count || 0;
        const avgShiftHours = shifts.length > 0 ? shifts.reduce((sum, s) => sum + (s.duration || 8), 0) / shifts.length : 8;
        const totalHours = Math.round(allocCount * avgShiftHours);

        const reqYears = station.requiredExperienceYears ?? 3;
        const reqMonths = reqYears * 12;
        const expYears = newRecordData.startDate ? getExperienceYears(newRecordData.startDate) : 0;
        const isEffectuatedByTime = expYears >= reqYears;

        return { station, durationMonths, totalHours, allocCount, reqYears, reqMonths, isEffectuatedByTime };
    }, [newRecordType, newRecordData.value, newRecordData.startDate, workStations, adminStations, knowledgeAllocSummary, shifts]);

    const [isDeactivationModalOpen, setIsDeactivationModalOpen] = useState(false);
    const [deactivationDate, setDeactivationDate] = useState(toLocalISOString(new Date()));
    const [isActivationModalOpen, setIsActivationModalOpen] = useState(false); // Novo: para ativação de funcionário
    const [conflictingRecords, setConflictingRecords] = useState<EmployeeRecord[]>([]);
    const [isConflictModalOpen, setIsConflictModalOpen] = useState(false);
    const [recordToDelete, setRecordToDelete] = useState<{
        id: string,
        message: string,
        allocationIdsToDelete?: string[],
        stopAllocationIds?: string[],
        trainingCleanup?: { startDate: string, endDate: string, stationIds: string[] }
    } | null>(null);

    // ... estado existente
    const [loadingCep, setLoadingCep] = useState(false);
    const [toast, setToast] = useState<{ message: string, type: 'success' | 'error' } | null>(null);
    const [fieldErrors, setFieldErrors] = useState<Record<string, boolean>>({});

    // --- AUDIT LOGS ---
    const [auditMap, setAuditMap] = useState<Record<string, { userName: string, createdAt: string }>>({});

    useEffect(() => {
        const fetchAuditLogs = async () => {
            if (formData?.history?.records) {
                const recordIds = formData.history.records.map(r => r.id);
                if (recordIds.length > 0) {
                    const logs = await auditService.fetchLogsByRecordIds(recordIds);
                    setAuditMap(logs);
                }
            }
        };
        fetchAuditLogs();
    }, [formData?.history?.records]);

    const fileInputRef = useRef<HTMLInputElement>(null);

    // Sincronizar formData quando a seleção muda
    useEffect(() => {
        if (selectedId && !isCreating) {
            const emp = employees.find(e => e.id === selectedId);
            if (emp) {
                setFormData({ ...emp });
                setFieldErrors({});
            }
        } else if (employees.length > 0 && !selectedId && !isCreating) {
            const validEmployees = employees.filter(e => {
                const sectorSystemIds = getSectorSystemIds(sectorId);
                return e.id !== sectorSystemIds.EMPLOYEE_SYSTEM &&
                    e.name !== 'SYSTEM' &&
                    e.shortName !== 'SYS' &&
                    e.shortName !== 'SYSTEM' &&
                    e.status === 'ACTIVE' &&
                    !e.isSupport;
            });
            validEmployees.sort((a, b) => a.shortName.localeCompare(b.shortName));

            if (validEmployees.length > 0) setSelectedId(validEmployees[0].id);
            else setFormData(undefined); // Nenhum funcionário ativo para selecionar
        } else if (employees.length === 0 && !isCreating) {
            setFormData(undefined);
        }
    }, [selectedId, employees, isCreating]);

    /**
     * Mapa de horas extras mensais para cada funcionário.
     */
    const overtimeHoursMap = useMemo(() => {
        const currentMonth = selectedDate.getMonth();
        const currentYear = selectedDate.getFullYear();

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
                sectorId,
                emp.id,
                stopAllocations,
                shiftCycles,
                emp,
                maintenanceStops
            );
        });
        return map;
    }, [employees, shifts, allocations, generalSettings, sectorId, reinforcementJustifications, stopAllocations, shiftCycles, maintenanceStops, selectedDate]);

    // Posição no ranking recalculada, a mesma da tela de Ranking. O resolvedor
    // calcula sob demanda: aqui só o ranking que cobre a férias da linha.
    const resolveRankingPosition = useMemo(() => {
        return createRankingPositionResolver(
            rankings,
            rankingEntries,
            employees,
            getRegrasVigentes(vacationRules, generalSettings),
        );
    }, [rankings, rankingEntries, employees, vacationRules, generalSettings.rankingDays, generalSettings.rankingDefaultScore]);

    const sortedEmployees = employees
        .filter(e => {
            const sectorSystemIds = getSectorSystemIds(sectorId);
            return e.id !== sectorSystemIds.EMPLOYEE_SYSTEM &&
                e.name !== 'SYSTEM' &&
                e.shortName !== 'SYS' &&
                e.shortName !== 'SYSTEM' &&
                !e.isSupport;
        })
        .filter(e => {
            const isRetired = isEmployeeRetiredOnDate(e, getTodayLocal());
            if (showRetiredEmployees) return isRetired;
            if (showInactiveEmployees) return e.status === 'INACTIVE' && !isRetired;
            return e.status === 'ACTIVE' && !isRetired;
        })
        .filter(e => { // Filtrar por termo de busca
            if (!searchTerm) return true;
            const term = searchTerm.toLowerCase();
            return (
                e.name.toLowerCase().includes(term) ||
                e.shortName.toLowerCase().includes(term) ||
                e.key.toLowerCase().includes(term) ||
                e.matricula.includes(term)
            );
        })
        .sort((a, b) => {
            if (a.status === 'ACTIVE' && b.status === 'INACTIVE') return -1;
            if (a.status === 'INACTIVE' && b.status === 'ACTIVE') return 1;
            return a.shortName.localeCompare(b.shortName);
        });

    // --- AUXILIARES ---
    const showToast = (message: string, type: 'success' | 'error') => {
        setToast({ message, type });
    };

    const getCurrentPHTGroup = () => {
        if (!formData) return '';
        const today = getTodayLocal();
        const pht = getPhtVigente(formData.history.records, today);
        return pht ? pht.value : '';
    };



    const checkAbsencePermission = (rec: EmployeeRecord) => {
        if (rec.type !== 'AUSENCIA') return true;
        const absenceType = absenceTypes.find(a => a.name === rec.value);
        if (!absenceType) return true;
        return isRoleSuperiorOrEqual(currentUser.role, absenceType.creationRole as UserRole);
    };

    // --- HANDLERS ---

    const handleInputChange = (field: keyof Employee, value: any) => {
        if (!formData) return;
        let finalValue = value;
        if (typeof value === 'string' && (field === 'name' || field === 'shortName')) {
            finalValue = value.toUpperCase();
        }
        setFormData(prev => prev ? ({ ...prev, [field]: finalValue }) : undefined);
    };

    const handlePrepareNew = () => {
        setIsCreating(true);
        setActiveTab('DATA');
        setSelectedId('');
        setFieldErrors({});

        setFormData({
            id: '', sectorId: sectorId, name: '', shortName: '', key: '', matricula: '',
            history: { absences: [], swaps: [], reinforcements: [], records: [] },
            status: 'ACTIVE' // Status padrão para novo funcionário
        });
    };

    const handleSave = () => {
        if (!formData) return;
        if (!formData.key.trim() || formData.key.length !== 4) {
            showToast("Chave inválida (4 caracteres).", 'error'); return;
        }
        if (!formData.matricula.trim() || formData.matricula.length !== 7) {
            showToast("Matrícula inválida (7 dígitos).", 'error'); return;
        }
        if (!formData.shortName.trim()) {
            showToast("Nome de Guerra obrigatório.", 'error'); return;
        }

        // Nome completo foi removido: o "nome" do empregado passa a ser o nome de guerra.
        // O rascunho da aba Notificações entra junto: quem tem o botão do topo
        // espera que ele salve tudo o que está na tela.
        const finalData: Employee = {
            ...formData,
            name: formData.shortName,
            ...(notifDraft ? { notification_preferences: toNotificationPreferences(notifDraft) } : {})
        };

        if (isCreating) {
            // USAR UUID VÁLIDO
            const newId = crypto.randomUUID();
            const newEmployee = { ...finalData, id: newId, status: 'ACTIVE' as const }; // Garantir que status seja do tipo literal 'ACTIVE'
            onUpdateEmployees([...employees, newEmployee]);
            setIsCreating(false);
            setSelectedId(newId);
            showToast('Empregado cadastrado!', 'success');
        } else {
            const updatedEmployees = employees.map(emp =>
                emp.id === finalData.id ? finalData : emp
            );
            onUpdateEmployees(updatedEmployees);
            setNotifDraft(null);
            showToast('Alterações salvas!', 'success');
        }
    };

    /**
     * Grava SOMENTE `notification_preferences`, com UPDATE direto na linha do
     * empregado.
     *
     * Não passa por `onUpdateEmployees` de propósito: aquele caminho faz `upsert`
     * da linha inteira de `employees`, e `INSERT ... ON CONFLICT` exige policy de
     * INSERT — que o autoatendimento não tem. A policy que vale aqui é
     * "Empregados podem editar dados próprios", que é UPDATE.
     *
     * Erro vira toast: o upsert em lote de App.tsx apenas loga no console, e uma
     * preferência que não grava em silêncio é indistinguível de push que não chega.
     */
    const handleSaveNotificationPrefs = async () => {
        if (!selectedId || !notifDraft) return;
        const prefs = toNotificationPreferences(notifDraft);
        setIsSavingNotif(true);
        try {
            const { error } = await supabase
                .from('employees')
                .update({ notification_preferences: prefs })
                .eq('id', selectedId);
            if (error) throw error;

            // Mantém o cache coerente sem refetch: a mesma lista alimenta esta tela
            // e a decisão de enviar push em App.tsx (`handleUpdateEmployees`).
            queryClient.setQueryData<Employee[]>(
                [...EMPLOYEES_QUERY_KEY, sectorId],
                (old) => old?.map(e => (
                    e.id === selectedId
                        ? { ...e, notification_preferences: prefs }
                        : e
                ))
            );
            setNotifDraft(null);
            showToast('Preferências de notificação salvas!', 'success');
        } catch (err: any) {
            logger.error('Falha ao salvar preferências de notificação', { error: err?.message });
            showToast('Não foi possível salvar as preferências de notificação.', 'error');
        } finally {
            setIsSavingNotif(false);
        }
    };

    const handleDeactivateEmployee = () => {
        if (!formData) return;
        setDeactivationDate(getTodayLocal());
        setIsDeactivationModalOpen(true);
    };

    const confirmDeactivate = async () => {
        if (!formData) return;
        const hoje = getTodayLocal();
        if (!deactivationDate) {
            showToast('Escolha a data da inativação.', 'error');
            return;
        }
        const programada = deactivationDate > hoje;

        try {
            // Alocações a partir da data saem pelo banco, e não só pela
            // sanitização: ela alcança só a janela carregada (±45 dias da data
            // aberta), e a inativação programada pode estar meses à frente.
            await exigirOk(supabase.from('daily_allocations').delete()
                .eq('employee_id', formData.id).gte('date', deactivationDate), 'remover as alocações a partir da inativação');
            await exigirOk(supabase.from('stop_allocations').delete()
                .eq('employee_id', formData.id).gte('date', deactivationDate), 'remover as alocações de parada a partir da inativação');
        } catch (error) {
            showToast(mensagemDeFalha(error, 'Não foi possível remover as alocações; nada foi inativado.'), 'error');
            return;
        }

        const { registros: updatedRecords } = encerrarRegistrosNaInativacao(formData.history.records, deactivationDate, crypto.randomUUID(), sectorId);
        const updatedEmployee = {
            ...formData,
            // Programada: segue ATIVA até a data (o registro INATIVACAO tira da
            // escala a partir dela, e a leitura passa a INACTIVE quando chegar).
            status: programada ? formData.status : 'INACTIVE' as const,
            history: { ...formData.history, records: updatedRecords }
        };

        await onUpdateEmployees(employees.map(e => e.id === updatedEmployee.id ? updatedEmployee : e), deactivationDate);
        await onUpdateAllocations(allocations.filter(a => !(a.employeeId === formData.id && a.date >= deactivationDate)));
        setFormData(updatedEmployee);
        setIsDeactivationModalOpen(false);
        if (programada) {
            showToast(`Inativação programada para ${new Date(deactivationDate + 'T00:00:00').toLocaleDateString('pt-BR')}.`, 'success');
            return;
        }
        showToast('Empregado inativado com sucesso!', 'success');
        const nextActive = sortedEmployees.find(e => e.status === 'ACTIVE' && e.id !== updatedEmployee.id);
        setSelectedId(nextActive?.id || '');
    };

    const handleCancelarInativacao = async () => {
        if (!formData) return;
        const programada = getInativacaoProgramada(formData.history.records, getTodayLocal());
        if (!programada) return;
        const ok = await confirm({
            title: 'Cancelar inativação',
            message: `Cancelar a inativação programada para ${new Date(programada.startDate + 'T00:00:00').toLocaleDateString('pt-BR')}? Os registros encerrados ou apagados por ela voltam como estavam. As alocações removidas não voltam — refaça a escala dos dias afetados.`,
            confirmLabel: 'Cancelar inativação',
            cancelLabel: 'Voltar',
        });
        if (!ok) return;
        const updatedEmployee = { ...formData, history: { ...formData.history, records: cancelarInativacao(formData.history.records, programada) } };
        await onUpdateEmployees(employees.map(e => e.id === updatedEmployee.id ? updatedEmployee : e));
        setFormData(updatedEmployee);
        showToast('Inativação programada cancelada.', 'success');
    };

    const handleActivateEmployee = () => {
        if (!formData) return;
        setIsActivationModalOpen(true);
    };

    const confirmActivate = () => {
        if (!formData) return;
        // A inativação deixa de valer hoje; senão a leitura (`comStatusDaInativacao`)
        // devolveria INACTIVE e o registro seguiria tirando a pessoa da escala.
        const updatedEmployee = {
            ...formData,
            status: 'ACTIVE' as const,
            history: { ...formData.history, records: encerrarInativacaoNaReativacao(formData.history.records, getTodayLocal()) },
        };
        onUpdateEmployees(employees.map(e => e.id === updatedEmployee.id ? updatedEmployee : e));
        setFormData(updatedEmployee);
        // Correção: Corrigido erro de digitação no nome do setter de estado
        setIsActivationModalOpen(false); // Fechar modal de ativação
        showToast('Empregado ativado com sucesso!', 'success');
    };

    // --- HANDLERS DE REGISTRO ---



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
                    await onUpdateEmployees(employees.map(e => e.id === atualizado.id ? atualizado : e));
                },
            });
            if (resultado === 'ok') showToast('Treinamento efetivado e Conhecimento (VO) registrado!', 'success');
            else if (resultado === 'sem_vo') showToast('Conhecimento registrado, mas a avaliação VE/VB segue valendo: grave VO no Mapa de Proficiência.', 'error');
        } catch (error: any) {
            logger.error('Falha ao efetivar treinamento', { error: String(error) });
            showToast('Erro ao efetivar treinamento.', 'error');
        }
    };

    const handleEditRecord = (record: EmployeeRecord) => {
        if (record.type === 'TROCA_ADM') {
            setTrocaAdmEditingRecord(record);
            setTrocaAdmModalOpen(true);
            return;
        }
        if (!checkAbsencePermission(record)) {
            showToast('Sem permissão para editar este tipo de ausência.', 'error');
            return;
        }

        setEditingRecordId(record.id);
        setNewRecordType(record.type);

        // --- RESOLUÇÃO DE ID PARA NOME (RETROCOMPATIBILIDADE) ---
        let resolvedValue = record.value;
        if (record.type === 'CONHECIMENTO' && record.value) {
            const station = workStations.find(s => s.id === record.value);
            if (station) resolvedValue = station.name;
        }

        setNewRecordData({
            startDate: record.startDate,
            endDate: record.endDate || '',
            value: resolvedValue,
        });

        setNewRecordExtra('');
        setNewRecordAdmStationId('');
        setNewRecordComment(record.comment || '');

        setNewRecordRound('1');
        setNewRecordGroup('');
        setNewRecordDuration(12);
        setNewRecordTotalHours(0);
        setNewRecordJustificationId('');
        setPhttSaldoMode('BANK_HOURS');
        setCalculatedSaldo(0);

        let initialTrainingStationId = '';
        let resolvedAdmStationId = '';

        if (record.details) {
            const d = parseRecordDetails(record.details);
            if (d) {
                if (record.type === 'REFORCO') {
                    if (d.group) setNewRecordExtra(d.group || '');
                    setNewRecordDuration(d.duration || 12);
                    if (d.justification_id) {
                        const justification = reinforcementJustifications.find(j => j.id === d.justification_id || j.reason === d.justification_id);
                        setNewRecordJustificationId(justification ? justification.reason : d.justification_id);
                    }
                }

                // Carregar Saldo AF / Banco de Horas
                if (record.type === 'PHTT') {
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

                resolvedAdmStationId = d.admStationId || '';
                // Se for ID, resolve para Nome
                if (resolvedAdmStationId && resolvedAdmStationId !== 'EXTRA') {
                    const station = adminStations.find(s => s.id === resolvedAdmStationId);
                    if (station) resolvedAdmStationId = station.name;
                }

                if (d.round) setNewRecordRound(String(d.round));
                if (d.group && record.type !== 'REFORCO') setNewRecordGroup(d.group);

                if (record.type === 'TREINAMENTO') {
                    setNewRecordTotalHours(d.totalHours || 0);
                    setNewRecordInitialHours(d.initialHours || 0);
                }

                initialTrainingStationId = d.stationId || d.station_id || '';
                // Se for Nome, resolve para ID para manter consistência
                if (initialTrainingStationId) {
                    const station = workStations.find(s => s.id === initialTrainingStationId || s.name === initialTrainingStationId);
                    if (station) initialTrainingStationId = station.id;
                }
            }
        }

        // Fallback para Treinamento se station_id estiver vazio mas value tiver o nome
        if (!initialTrainingStationId && record.type === 'TREINAMENTO' && record.value) {
            const station = workStations.find(s => s.name === record.value || s.id === record.value);
            if (station) initialTrainingStationId = station.id;
            else initialTrainingStationId = record.value;
        }

        setNewRecordAdmStationId(resolvedAdmStationId);
        setNewRecordTrainingStationId(initialTrainingStationId);

        // Carregar horas iniciais
        if (record.type === 'TREINAMENTO' && record.details) {
            const d = parseRecordDetails(record.details);
            if (d) {
                setNewRecordInitialHours(Number(d.initialHours || 0));
                setNewRecordPriority(!!d.priority);
            }
        } else {
            setNewRecordInitialHours(0);
            setNewRecordPriority(false);
        }

        // Carregar flag de efetivação para CONHECIMENTO
        if (record.type === 'CONHECIMENTO' && record.details) {
            const d = parseRecordDetails(record.details);
            setNewRecordEffectuated(!!d?.effectuated);
        } else {
            setNewRecordEffectuated(false);
        }

        setIsRecordModalOpen(true);
    };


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
        if (!formData) return;
        // Validações
        if (!newRecordData.value) { showToast("Selecione um valor.", 'error'); return; }
        if (!newRecordData.startDate) { showToast("Data obrigatória.", 'error'); return; }
        if (newRecordType === 'PHTT' && !newRecordData.endDate) { showToast("Data final obrigatória para PHTT.", 'error'); return; }
        if (newRecordType === 'AUSENCIA' && absenceTypes.find(at => at.name === newRecordData.value)?.noEndDate && newRecordData.endDate) { showToast("Aposentadoria não permite data final.", 'error'); return; }
        if (newRecordType === 'REFORCO' && !newRecordExtra) { showToast("Selecione o Grupo/ADM alvo.", 'error'); return; }
        if (newRecordType === 'REFORCO' && newRecordData.value !== 'PERMUTA' && !newRecordJustificationId) {
            showToast("Selecione uma justificativa para o reforço.", 'error');
            return;
        }
        if (['PHT', 'PHTT', 'REFORCO'].includes(newRecordType) && (newRecordData.value === 'ADM' || newRecordExtra === 'ADM') && !newRecordAdmStationId) {
            showToast("Selecione um Posto ADM ou EXTRA.", 'error');
            return;
        }
        if (newRecordType === 'TREINAMENTO' && !newRecordTrainingStationId) { showToast("Selecione o Posto de Treinamento.", 'error'); return; }

        if (newRecordType === 'POSICAO_FIXA') {
            if (!canManageFixedPosition) { showToast("Sem permissão para definir Posição Fixa.", 'error'); return; }
            if (!newRecordData.endDate) { showToast("Data final é obrigatória para Posição Fixa.", 'error'); return; }
            if (!newRecordComment.trim()) { showToast("Comentário/motivo é obrigatório para Posição Fixa.", 'error'); return; }
        }

        // --- VALIDAÇÃO: SEM CONHECIMENTO DUPLICADO ---
        if (newRecordType === 'CONHECIMENTO') {
            const existente = conhecimentoSobreposto(
                formData.history.records,
                { value: newRecordData.value, startDate: newRecordData.startDate, endDate: newRecordData.endDate || undefined },
                [...workStations, ...adminStations],
                editingRecordId,
            );
            if (existente) { showToast(mensagemConhecimentoDuplicado(existente), 'error'); return; }
        }

        // --- VALIDAÇÃO: TREINAMENTO SIMULTÂNEO ---
        if (newRecordType === 'TREINAMENTO') {
            const validation = validateTrainingOverlap(
                formData.history.records,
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

        // --- VALIDAÇÃO: PHT vs PHTT ---
        if (newRecordType === 'PHT') {
            const validation = validatePHTLogic(
                formData.history.records,
                newRecordData.startDate,
                newRecordData.value,
                shiftGroups,
                workStations,
                adminStations
            );

            if (!validation.isValid) {
                showToast(validation.message || 'Erro de validação.', 'error');
                return;
            }
        }

        // --- VALIDAÇÃO: SEM PHTT SIMULTÂNEO E VERIFICAÇÃO DE REDUNDÂNCIA ---
        if (newRecordType === 'PHTT') {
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
                showToast(validation.message || 'Erro de validação.', 'error');
                return;
            }
        }

        // --- VALIDAÇÃO: SEM AUSÊNCIA SIMULTÂNEA ---
        // --- VALIDAÇÃO: SEM AUSÊNCIA SIMULTÂNEA ---
        if (newRecordType === 'AUSENCIA') {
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

            // Validar sobreposição de ausências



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
                showToast(validation.message || 'Erro de validação.', 'error');
                return;
            }
        }

        // --- VALIDAÇÃO: REFORÇO AUTO-EMPRÉSTIMO ---
        if (newRecordType === 'REFORCO') {
            // Validar limite de dias no futuro
            const maxDaysFuture = generalSettings.max_days_future_reinforcement || 30;
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const recordDate = new Date(newRecordData.startDate + 'T00:00:00');
            const maxAllowedDate = new Date(today);
            maxAllowedDate.setDate(maxAllowedDate.getDate() + maxDaysFuture);

            if (recordDate > maxAllowedDate) {
                showToast(`Não é permitido adicionar reforços/permutas com data superior a ${maxDaysFuture} dias no futuro.`, 'error');
                return;
            }

            // Verificar se o grupo alvo é o mesmo que o grupo atual
            if (newRecordExtra && newRecordExtra !== 'ADM') {
                const validation = validateReforcoLogic(
                    formData.history.records,
                    newRecordData.startDate,
                    newRecordExtra,
                    shiftGroups,
                    shiftCycles
                );

                if (!validation.isValid) {
                    showToast(validation.message || 'Erro de validação.', 'error');
                    return;
                }
            }
        }

        // Tratamento especial para Férias (FERIAS) - REMOVIDO, agora usa AUSENCIA + valor
        let recordType = newRecordType;

        let startDate = newRecordData.startDate;
        let endDate = newRecordData.endDate || undefined;
        let details: string | undefined = undefined;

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
            endDate = startDate;
            detailsObj.group = newRecordExtra;
            detailsObj.duration = newRecordDuration;
            detailsObj.justification_id = newRecordJustificationId;
            if (newRecordExtra === 'ADM' && newRecordAdmStationId) {
                detailsObj.admStationId = newRecordAdmStationId;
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
            detailsObj.stationId = newRecordTrainingStationId;
            if (newRecordTotalHours > 0) {
                detailsObj.totalHours = newRecordTotalHours;
            }
            if (newRecordInitialHours > 0) {
                detailsObj.initialHours = newRecordInitialHours;
            }
            if (newRecordPriority) detailsObj.priority = true;
        }
        if (recordType === 'CONHECIMENTO') {
            if (newRecordEffectuated) detailsObj.effectuated = true;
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
                const sectorSystemIds = getSectorSystemIds(formData.sectorId);
                await exigirOk(supabase
                    .from('daily_allocations')
                    .delete()
                    .eq('employee_id', formData.id)
                    .gt('date', todayStr)
                    .neq('station_id', sectorSystemIds.STATION_TRAINING), 'remover as alocações afetadas da escala');
            }
        }

        // --- LÓGICA DE LIMPEZA DE ALOCAÇÃO (APOSENTADORIA) ---
        if (recordType === 'AUSENCIA' && newRecordData.value === 'APOSENTADORIA') {
            const start = startDate;

            // 1. Verificar alocações diárias
            const { count: dailyCount } = await supabase
                .from('daily_allocations')
                .select('*', { count: 'exact', head: true })
                .eq('employee_id', formData.id)
                .gte('date', start);

            // 2. Verificar alocações em paradas
            const { count: stopCount } = await supabase
                .from('stop_allocations')
                .select('*', { count: 'exact', head: true })
                .eq('employee_id', formData.id)
                .gte('date', start);

            const totalCount = (dailyCount || 0) + (stopCount || 0);

            if (totalCount > 0) {
                const confirmAlloc = await confirm({
                    title: 'Confirmar Aposentadoria',
                    message: `Atenção: O lançamento desta APOSENTADORIA removerá o empregado de ${totalCount} alocações futuras (diárias e paradas) a partir de ${new Date(start).toLocaleDateString('pt-BR')}. Deseja continuar?`,
                    confirmLabel: 'Sim, remover e aposentar',
                    cancelLabel: 'Cancelar'
                });
                if (!confirmAlloc) return;

                // Remover alocações diárias
                await exigirOk(supabase
                    .from('daily_allocations')
                    .delete()
                    .eq('employee_id', formData.id)
                    .gte('date', start), 'remover as alocações afetadas da escala');

                // Remover alocações em paradas
                await exigirOk(supabase
                    .from('stop_allocations')
                    .delete()
                    .eq('employee_id', formData.id)
                    .gte('date', start), 'remover as alocações de parada afetadas');

                const updatedAllocations = allocations.filter(a => !(
                    a.employeeId === formData.id &&
                    a.date >= start
                ));
                await onUpdateAllocations(updatedAllocations);
                showToast(`${totalCount} alocações futuras removidas.`, 'success');
            }
        }

        if (Object.keys(detailsObj).length > 0) {
            details = JSON.stringify(detailsObj);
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
                            title: 'Confirmar Alteração',
                            message: `Atenção: A definição de data fim para este conhecimento removerá ${count} alocações futuras (após ${new Date(endDate).toLocaleDateString('pt-BR')}). Deseja continuar?`,
                            confirmLabel: 'Sim, remover',
                            cancelLabel: 'Cancelar'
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
                        await onUpdateAllocations(updatedAllocations);
                        showToast(`${count} alocações futuras removidas.`, 'success');
                    }
                }

                // 2. Se alterou a data de início para uma posterior
                if (startDate > originalRecord.startDate) {
                    const { count } = await supabase
                        .from('daily_allocations')
                        .select('*', { count: 'exact', head: true })
                        .eq('employee_id', formData.id)
                        .eq('station_id', stationId)
                        .gte('date', originalRecord.startDate)
                        .lt('date', startDate);

                    if (count && count > 0) {
                        const confirmAlloc = await confirm({
                            title: 'Confirmar Alteração',
                            message: `Atenção: A nova data de início é posterior à original. Isso removerá ${count} alocações anteriores a ${new Date(startDate).toLocaleDateString('pt-BR')}. Deseja continuar?`,
                            confirmLabel: 'Sim, remover',
                            cancelLabel: 'Cancelar'
                        });
                        if (!confirmAlloc) return;

                        await exigirOk(supabase
                            .from('daily_allocations')
                            .delete()
                            .eq('employee_id', formData.id)
                            .eq('station_id', stationId)
                            .gte('date', originalRecord.startDate)
                            .lt('date', startDate), 'remover as alocações afetadas da escala');

                        const updatedAllocations = allocations.filter(a => !(
                            a.employeeId === formData.id &&
                            a.stationId === stationId &&
                            a.date >= originalRecord.startDate &&
                            a.date < startDate
                        ));
                        await onUpdateAllocations(updatedAllocations);
                        showToast(`${count} alocações anteriores removidas.`, 'success');
                    }
                }
            }
        }

        // --- LÓGICA DE LIMPEZA DE ALOCAÇÃO (EDIÇÃO DE TREINAMENTO) ---
        if (editingRecordId && recordType === 'TREINAMENTO') {
            const originalRecord = formData.history.records.find(r => r.id === editingRecordId);
            const sectorSystemIds = getSectorSystemIds(sectorId);
            const trainingStationIds = [sectorSystemIds.STATION_TRAINING, sectorSystemIds.STATION_ADM_TRAINING];

            if (originalRecord && originalRecord.type === 'TREINAMENTO') {
                const newStart = startDate;
                const newEnd = endDate || '9999-12-31';
                const oldStart = originalRecord.startDate;
                const oldEnd = originalRecord.endDate || '9999-12-31';

                // 1. Se a nova data de início é posterior à original, remover alocações que ficaram "para trás"
                if (newStart > oldStart) {
                    const { count } = await supabase
                        .from('daily_allocations')
                        .select('*', { count: 'exact', head: true })
                        .eq('employee_id', formData.id)
                        .in('station_id', trainingStationIds)
                        .gte('date', oldStart)
                        .lt('date', newStart);

                    if (count && count > 0) {
                        const confirmAlloc = await confirm({
                            title: 'Confirmar Alteração',
                            message: `Atenção: A nova data de início do treinamento é posterior à original. Isso removerá ${count} alocações de treinamento anteriores a ${new Date(newStart).toLocaleDateString('pt-BR')}. Deseja continuar?`,
                            confirmLabel: 'Sim, remover',
                            cancelLabel: 'Cancelar'
                        });
                        if (!confirmAlloc) return;

                        await exigirOk(supabase
                            .from('daily_allocations')
                            .delete()
                            .eq('employee_id', formData.id)
                            .in('station_id', trainingStationIds)
                            .gte('date', oldStart)
                            .lt('date', newStart), 'remover as alocações afetadas da escala');

                        const updatedAllocations = allocations.filter(a => !(
                            a.employeeId === formData.id &&
                            trainingStationIds.includes(a.stationId) &&
                            a.date >= oldStart &&
                            a.date < newStart
                        ));
                        await onUpdateAllocations(updatedAllocations);
                        showToast(`${count} alocações de treinamento anteriores removidas.`, 'success');
                    }
                }

                // 2. Se a nova data de fim é anterior à original
                if (newEnd < oldEnd) {
                    const { count } = await supabase
                        .from('daily_allocations')
                        .select('*', { count: 'exact', head: true })
                        .eq('employee_id', formData.id)
                        .in('station_id', trainingStationIds)
                        .gt('date', newEnd)
                        .lte('date', oldEnd);

                    if (count && count > 0) {
                        const confirmAlloc = await confirm({
                            title: 'Confirmar Alteração',
                            message: `Atenção: A nova data de fim do treinamento é anterior à original. Isso removerá ${count} alocações de treinamento após ${new Date(newEnd).toLocaleDateString('pt-BR')}. Deseja continuar?`,
                            confirmLabel: 'Sim, remover',
                            cancelLabel: 'Cancelar'
                        });
                        if (!confirmAlloc) return;

                        await exigirOk(supabase
                            .from('daily_allocations')
                            .delete()
                            .eq('employee_id', formData.id)
                            .in('station_id', trainingStationIds)
                            .gt('date', newEnd)
                            .lte('date', oldEnd), 'remover as alocações afetadas da escala');

                        const updatedAllocations = allocations.filter(a => !(
                            a.employeeId === formData.id &&
                            trainingStationIds.includes(a.stationId) &&
                            a.date > newEnd &&
                            a.date <= oldEnd
                        ));
                        await onUpdateAllocations(updatedAllocations);
                        showToast(`${count} alocações de treinamento posteriores removidas.`, 'success');
                    }
                }
            }
        }

        // --- LÓGICA DE LIMPEZA DE ALOCAÇÕES (POSIÇÃO FIXA) ---
        // Ao criar/atualizar uma Posição Fixa, remove alocações do empregado em outros postos
        // a partir de hoje até a data final do registro.
        if (recordType === 'POSICAO_FIXA' && !editingRecordId) {
            const sysIds = getSectorSystemIds(sectorId);
            const fixedStation = workStations.find(s => s.name === newRecordData.value);
            const fixedStationId = fixedStation?.id ?? (newRecordData.value === 'EXTRAS' ? sysIds.STATION_EXTRAS : '__none__');
            const todayStr = toLocalISOString(new Date());
            const periodEnd = endDate || '9999-12-31';

            const { count: allocCount } = await supabase
                .from('daily_allocations')
                .select('*', { count: 'exact', head: true })
                .eq('employee_id', formData.id)
                .gte('date', todayStr)
                .lte('date', periodEnd)
                .neq('station_id', fixedStationId);

            if ((allocCount || 0) > 0) {
                const confirmCleanup = await confirm({
                    title: 'Confirmar Posição Fixa',
                    message: `Ao definir a posição fixa, ${allocCount} alocação(ões) deste empregado em outros postos (de hoje até ${new Date(periodEnd + 'T00:00:00').toLocaleDateString('pt-BR')}) serão removidas. Deseja continuar?`,
                    confirmLabel: 'Sim, definir posição fixa',
                    cancelLabel: 'Cancelar'
                });
                if (!confirmCleanup) return;

                await exigirOk(supabase
                    .from('daily_allocations')
                    .delete()
                    .eq('employee_id', formData.id)
                    .gte('date', todayStr)
                    .lte('date', periodEnd)
                    .neq('station_id', fixedStationId), 'remover as alocações afetadas da escala');

                const updatedAllocs = allocations.filter(a => !(
                    a.employeeId === formData.id &&
                    a.date >= todayStr &&
                    a.date <= periodEnd &&
                    a.stationId !== fixedStationId
                ));
                await onUpdateAllocations(updatedAllocs);
                showToast(`${allocCount} alocações removidas. Posição fixa definida.`, 'success');
            }
        }

        // --- INTERSTÍCIO / 7º DIA GERADO PELO REGISTRO ---
        if (recordType === 'PHTT' || recordType === 'PHT' || recordType === 'REFORCO') {
            const previa: EmployeeRecord = {
                id: editingRecordId || '__previa__', sectorId: formData.sectorId, type: recordType,
                startDate, endDate, value: newRecordData.value, details,
            };
            let recordsPrevia = editingRecordId
                ? formData.history.records.map(r => r.id === editingRecordId ? { ...r, ...previa } : r)
                : [...formData.history.records, previa];
            if (recordType === 'PHT' && !editingRecordId) {
                const vespera = new Date(startDate); vespera.setDate(vespera.getDate() - 1);
                recordsPrevia = recordsPrevia.map(r => r.type === 'PHT' && r.id !== previa.id && (!r.endDate || r.endDate >= startDate)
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
                        antes: formData, recordsDepois: recordsPrevia, data: startDate,
                        dailyAllocations: allocations, stopAllocations, shiftCycles, shifts,
                        limiteHorasExtras: generalSettings.max_reinforcement_hours_per_month || 40,
                        horasReforcoAdm: generalSettings.admin_reinforcement_hours_default || 8,
                    }),
                });
                if (he.acao === 'cancelado') return;
                if (he.acao === 'usarSaldoAF') {
                    setPhttSaldoMode('SALDO_AF');
                    showToast('Opção trocada para Saldo AF. Confira o impacto e salve de novo.', 'success');
                    return;
                }
                if (he.autorizado) {
                    const atual = details ? (() => { try { return JSON.parse(details as string); } catch { return {}; } })() : {};
                    details = JSON.stringify(carimbarAutorizacao(atual, ['horasExtras'], currentUser));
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
                        antes: formData, recordsDepois: recordsPrevia, data: startDate,
                        dailyAllocations: allocations, stopAllocations, shiftCycles, shifts,
                        limiteHorasExtras: generalSettings.max_reinforcement_hours_per_month || 40,
                        horasReforcoAdm: generalSettings.admin_reinforcement_hours_default || 8,
                    }),
                });
                if (he.acao === 'cancelado') return;
                if (he.autorizado) {
                    const atual = details ? (() => { try { return JSON.parse(details as string); } catch { return {}; } })() : {};
                    details = JSON.stringify(carimbarAutorizacao(atual, ['horasExtras'], currentUser));
                } else if (editingRecordId) {
                    details = manterAutorizacaoDeHorasExtras(details, formData.history.records.find(r => r.id === editingRecordId)?.details);
                }
            }
            const conferencia = await conferirMudancaDeRegistros(formData, recordsPrevia);
            if (conferencia.acao === 'cancelado') return;
            if (conferencia.acao === 'lancarAusencia') { abrirAusenciaNaData(conferencia.data); return; }
            if (conferencia.tipos.length > 0) {
                const atual = details ? (() => { try { return JSON.parse(details as string); } catch { return {}; } })() : {};
                details = JSON.stringify(carimbarAutorizacao(atual, conferencia.tipos, currentUser, new Date(), conferencia.datas));
            }
        }

        let updatedRecords;

        if (editingRecordId) { // ATUALIZAR
            updatedRecords = formData.history.records.map(rec => {
                if (rec.id === editingRecordId) {
                    return {
                        ...rec,
                        type: recordType, // Permitir alteração de tipo na edição
                        startDate: startDate,
                        endDate: endDate,
                        value: newRecordData.value,
                        details: details,
                        comment: newRecordComment,
                        createdAt: rec.createdAt || new Date().toISOString()
                    };
                }
                return rec;
            });
            showToast('Registro atualizado!', 'success');
        } else { // ADICIONAR
            const newRecord: EmployeeRecord = {
                id: crypto.randomUUID(),
                sectorId: formData.sectorId,
                type: recordType,
                startDate: startDate,
                endDate: endDate,
                value: newRecordData.value,
                details: details,
                comment: newRecordComment,
                createdAt: new Date().toISOString()
            };
            updatedRecords = [...formData.history.records, newRecord];
            if (recordType === 'PHT') {
                updatedRecords = updatedRecords.map(r => {
                    if (r.type === 'PHT' && r.id !== newRecord.id && (!r.endDate || r.endDate >= newRecord.startDate)) {
                        const d = new Date(newRecord.startDate);
                        d.setDate(d.getDate() - 1);
                        return { ...r, endDate: toLocalISOString(d) };
                    }
                    return r;
                });
            }
            showToast('Registro adicionado!', 'success');
        }

        const updatedEmployee = { ...formData, history: { ...formData.history, records: updatedRecords } };
        setFormData(updatedEmployee);
        const updatedList = employees.map(e => e.id === updatedEmployee.id ? updatedEmployee : e);
        onUpdateEmployees(updatedList);

        setIsRecordModalOpen(false);
        setEditingRecordId(null);
        setNewRecordData({ startDate: getTodayLocal(), endDate: '', value: '' });
        setNewRecordExtra('');
        setNewRecordAdmStationId('');
        setNewRecordComment('');
        setNewRecordRound('1');
        setNewRecordGroup('');
        setNewRecordTrainingStationId('');
        setNewRecordPriority(false);
        setNewRecordEffectuated(false);
        setPhttSaldoMode('BANK_HOURS');
        setCalculatedSaldo(0);
    };

    const handleRequestDelete = async (recordId: string) => {
        if (!selectedId) return;
        const currentEmployee = employees.find(e => e.id === selectedId);
        if (!currentEmployee) return;

        const record = currentEmployee.history.records.find(r => r.id === recordId);
        if (!record) return;

        if (!checkAbsencePermission(record)) {
            showToast('Sem permissão para excluir este tipo de ausência.', 'error');
            return;
        }

        let message = 'Deseja realmente excluir este registro? Esta ação não pode ser desfeita.';
        let allocationIdsToDelete: string[] | undefined = undefined;
        let stopAllocationIds: string[] | undefined = undefined;

        // --- LÓGICA DE LIMPEZA DE ALOCAÇÃO PARA CONHECIMENTO ---
        // O registro guarda o posto pelo nome (antigos, pelo id). Só saem as
        // alocações que nenhum outro CONHECIMENTO do mesmo posto cobre: apagar
        // um duplicado não tira ninguém da escala.
        if (record.type === 'CONHECIMENTO') {
            const ids = await alocacoesQueSaemComOConhecimento(currentEmployee.id, currentEmployee.history.records, record, [...workStations, ...adminStations]);
            if (ids.length > 0) {
                message = `Atenção: A remoção deste conhecimento removerá o empregado de ${ids.length} alocações (passadas e futuras) neste posto. Deseja continuar?`;
                allocationIdsToDelete = ids;
            }
        }

        // --- LÓGICA DE LIMPEZA PARA REGISTROS DE PARADA ---
        if (record.type === 'AUSENCIA' && (record.value === 'PARADA' || record.value === 'PARADA DE MANUTENÇÃO')) {
            const { data: affectedAllocations } = await supabase
                .from('stop_allocations')
                .select(`
                    id, 
                    date,
                    maintenance_stops ( name )
                `)
                .eq('employee_id', currentEmployee.id)
                .gte('date', record.startDate)
                .lte('date', record.endDate || '9999-12-31');

            if (affectedAllocations && affectedAllocations.length > 0) {
                const stops = Array.from(new Set(affectedAllocations.map((a: any) => a.maintenance_stops?.name || 'Parada')));
                message = `Atenção: A remoção deste registro de ${record.value} removerá ${affectedAllocations.length} alocações deste funcionário nas seguintes paradas: ${stops.join(', ')}. Deseja continuar?`;
                stopAllocationIds = affectedAllocations.map(a => a.id);
            }
        }

        // --- LÓGICA DE LIMPEZA DE ALOCAÇÃO PARA TREINAMENTO ---
        let trainingCleanup = undefined;
        if (record.type === 'TREINAMENTO') {
            const sectorSystemIds = getSectorSystemIds(sectorId);
            const trainingStationIds = [sectorSystemIds.STATION_TRAINING, sectorSystemIds.STATION_ADM_TRAINING];

            const { count } = await supabase
                .from('daily_allocations')
                .select('*', { count: 'exact', head: true })
                .eq('employee_id', currentEmployee.id)
                .in('station_id', trainingStationIds)
                .gte('date', record.startDate)
                .lte('date', record.endDate || '9999-12-31');

            if (count && count > 0) {
                message = `Atenção: A remoção deste treinamento removerá o empregado de ${count} alocações nos postos de treinamento. Deseja continuar?`;
                trainingCleanup = {
                    startDate: record.startDate,
                    endDate: record.endDate || '9999-12-31',
                    stationIds: trainingStationIds
                };
            }
        }

        setRecordToDelete({ id: recordId, message, allocationIdsToDelete, stopAllocationIds, trainingCleanup });
    };

    const handleConfirmDelete = async () => {
        if (!recordToDelete || !selectedId) return;
        const currentEmployee = employees.find(e => e.id === selectedId);
        if (!currentEmployee) return;

        const recordId = recordToDelete.id;

        // Remover uma ausência pode recriar interstício ou 7º dia (ver EmployeeHistoryModal).
        const conferencia = await conferirMudancaDeRegistros(currentEmployee, removerRegistro(currentEmployee.history.records, recordToDelete.id).registros, 'excluir');
        if (conferencia.acao === 'cancelado') { setRecordToDelete(null); return; }
        if (conferencia.acao === 'lancarAusencia') { setRecordToDelete(null); abrirAusenciaNaData(conferencia.data); return; }
        const carimbadas = carimbarAlocacoesDaRemocao(allocations, currentEmployee.id, conferencia, currentUser);
        if (carimbadas) await onUpdateAllocations(carimbadas);

        // Delete maintenance stop allocations if needed
        if (recordToDelete.stopAllocationIds) {
            const { error } = await supabase
                .from('stop_allocations')
                .delete()
                .in('id', recordToDelete.stopAllocationIds);

            if (!error) {
                showToast(`${recordToDelete.stopAllocationIds.length} alocações de parada removidas.`, 'success');
            }
        }

        // --- LÓGICA DE LIMPEZA DE ALOCAÇÃO PARA CONHECIMENTO ---
        if (recordToDelete.allocationIdsToDelete) {
            await apagarAlocacoesPorId(recordToDelete.allocationIdsToDelete);
            const saem = new Set(recordToDelete.allocationIdsToDelete);
            await onUpdateAllocations(allocations.filter(a => !saem.has(a.id)));
        }

        // --- LÓGICA DE LIMPEZA DE ALOCAÇÃO PARA TREINAMENTO ---
        if (recordToDelete.trainingCleanup) {
            const { startDate, endDate, stationIds } = recordToDelete.trainingCleanup;
            const { error } = await supabase
                .from('daily_allocations')
                .delete()
                .eq('employee_id', currentEmployee.id)
                .in('station_id', stationIds)
                .gte('date', startDate)
                .lte('date', endDate);

            if (!error) {
                const updatedAllocations = allocations.filter(a => !(
                    a.employeeId === currentEmployee.id &&
                    stationIds.includes(a.stationId) &&
                    a.date >= startDate &&
                    a.date <= endDate
                ));
                await onUpdateAllocations(updatedAllocations);
            }
        }

        // --- EXECUÇÃO DA EXCLUSÃO ---
        // Apagar um PHT reabre o que ele tinha encerrado na véspera (`removerRegistro`).
        const { registros: updatedRecords, reaberto } = removerRegistro(currentEmployee.history.records, recordId);
        if (reaberto) showToast(`PHT ${reaberto.value} reaberto${reaberto.endDate ? ` até ${new Date(reaberto.endDate + 'T00:00:00').toLocaleDateString('pt-BR')}` : ''}.`, 'success');


        const updatedEmployee = { ...currentEmployee, history: { ...currentEmployee.history, records: updatedRecords } };
        const updatedList = employees.map(e => e.id === updatedEmployee.id ? updatedEmployee : e);
        onUpdateEmployees(updatedList);
        setFormData(updatedEmployee);

        showToast('Registro excluído!', 'success');
        setRecordToDelete(null);
    };

    // --- AUXILIARES DE RENDERIZAÇÃO ---
    const renderSelectedRecords = () => {
        const type = selectedRecordTypeFilter as EmployeeRecord['type'];
        // Mostrar FERIAS dentro da seção AUSENCIA nesta representação de UI
        const records = formData?.history.records.filter(r => {
            if (type === 'AUSENCIA') {
                return r.type === 'AUSENCIA';
            }
            return r.type === type;
        }).sort((a, b) => b.startDate.localeCompare(a.startDate)) || [];

        const today = getTodayLocal();

        if (records.length === 0) {
            return (
                <div className="flex flex-col items-center justify-center py-12 text-slate-400 bg-white rounded border border-slate-200">
                    <div className="bg-slate-100 p-4 rounded-full mb-3">
                        {getRecordTypeIcon(type)}
                    </div>
                    <span className="text-sm">Nenhum registro encontrado para este tipo.</span>
                </div>
            );
        }

        return (
            <div className="flex flex-col gap-2">
                {records.map(rec => {
                    const isAbsence = rec.type === 'AUSENCIA';
                    const isFuture = rec.startDate > today;
                    const isPast = rec.endDate && rec.endDate < today;

                    let borderColor = 'border-slate-200';
                    let bgColor = 'bg-white';
                    let textColor = 'text-slate-600';
                    let statusLabel = null;

                    if (isPast) {
                        bgColor = 'bg-slate-50';
                        textColor = 'text-slate-400';
                        statusLabel = <span className="text-slate-400 text-[10px] font-bold uppercase bg-slate-200/50 px-1 rounded">Encerrado</span>;
                    } else if (isFuture) {
                        borderColor = 'border-indigo-200';
                        bgColor = 'bg-indigo-50/30';
                        textColor = 'text-indigo-700';
                        statusLabel = <span className="text-indigo-600 text-[10px] font-bold uppercase bg-indigo-100 px-1 rounded">Futuro</span>;
                    } else {
                        // Ativo
                        if (isAbsence) {
                            borderColor = 'border-red-200';
                            bgColor = 'bg-red-50/30';
                            textColor = 'text-red-800';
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
                                statusLabel = <span className="text-red-600 font-bold uppercase text-[10px]">Ativo</span>;
                            }
                        } else {
                            borderColor = 'border-green-200';
                            bgColor = 'bg-green-50/30';
                            textColor = 'text-green-800';
                            if (!rec.endDate && rec.type !== 'REFORCO') {
                                statusLabel = <span className="text-green-600 font-bold uppercase text-[10px]">Ativo</span>;
                            } else if (rec.type === 'REFORCO') {
                                statusLabel = <span className="text-green-600 font-bold uppercase text-[10px]">Hoje</span>;
                            }
                        }
                    }

                    const isClosed = !!rec.endDate && rec.endDate < today;

                    return (
                        <div key={rec.id} className={`text-sm flex flex-col p-3 rounded border ${borderColor} ${bgColor} ${textColor} shadow-sm hover:shadow transition-shadow`}>
                            <div className="flex items-center justify-between">
                                <div className="flex flex-col gap-1">
                                    <span className={`font-bold ${textColor} text-base`}>
                                        {getFriendlyValue(rec.type, rec.value, rec.details, shiftGroups, workStations, adminStations)}
                                        {(rec.type === 'AUSENCIA' && rec.value === 'FÉRIAS') && (() => {
                                            const vacStart = rec.startDate;
                                            const applicableRanking = getApplicableRankingForVacation(vacStart, rankings);

                                            if (applicableRanking) {
                                                // Posição recalculada, a mesma da tela de Ranking. Não há
                                                // fallback para `ranking_entries.rank_position`: aquele número
                                                // é o da geração, e voltar a ele traria de volta a divergência
                                                // entre esta tela e a de Ranking.
                                                const computedPosition = resolveRankingPosition(applicableRanking.id, formData?.id || '');

                                                if (computedPosition) {
                                                    return <span className="ml-2 text-sm font-normal text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">#{computedPosition}</span>;
                                                }
                                            }
                                            return null;
                                        })()}
                                    </span>
                                    <div className="text-xs flex gap-3 items-center text-slate-500">
                                        <span className="flex items-center gap-1"><CalendarOff size={12} /> Início: {new Date(rec.startDate + 'T00:00:00').toLocaleDateString('pt-BR')}</span>
                                        {rec.endDate && rec.startDate !== rec.endDate && (
                                            <span className="flex items-center gap-1"><CalendarOff size={12} /> Fim: {new Date(rec.endDate + 'T00:00:00').toLocaleDateString('pt-BR')}</span>
                                        )}
                                        {statusLabel}
                                    </div>
                                </div>
                                {rec.type === 'PHTT' && (() => {
                                    try {
                                        const d = JSON.parse(rec.details || '{}');
                                        const impacts = [];

                                        if (d.isBankHours) {
                                            const val = d.bankHoursValue || 0;
                                            impacts.push(
                                                <div key="bank" className="px-2 py-0.5 rounded border border-amber-200 bg-amber-50/50 flex items-center gap-1.5 shadow-sm">
                                                    <span className="text-[9px] font-bold text-slate-500 uppercase tracking-tight">Banco de Horas:</span>
                                                    <span className={`text-[11px] font-black ${val >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                                                        {val > 0 ? `+${val}` : val} h
                                                    </span>
                                                </div>
                                            );
                                        }

                                        if (d.isSaldoAF) {
                                            const val = d.saldoAFValue || 0;
                                            impacts.push(
                                                <div key="af" className="px-2 py-0.5 rounded border border-blue-200 bg-blue-50/50 flex items-center gap-1.5 shadow-sm">
                                                    <span className="text-[9px] font-bold text-slate-500 uppercase tracking-tight">Saldo AF:</span>
                                                    <span className={`text-[11px] font-black ${val >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                                                        {val > 0 ? `+${val}` : val} d
                                                    </span>
                                                </div>
                                            );
                                        }

                                        if (impacts.length > 0) {
                                            return (
                                                <div className="mr-auto ml-4 flex flex-col gap-1 items-start">
                                                    {impacts}
                                                </div>
                                            );
                                        }
                                    } catch (e) { }
                                    return null;
                                })()}
                                {canModifyRecords && (
                                    <div className="flex items-center gap-1">
                                        {canEditRecords && checkAbsencePermission(rec) && (!isClosed || canManageClosedRecords) && (
                                            <button onClick={() => handleEditRecord(rec)} className="text-slate-500 hover:text-blue-600 p-1 bg-white/50 rounded"><Edit2 size={12} /></button>
                                        )}
                                        {canEditRecords && checkAbsencePermission(rec) && (!isClosed || canManageClosedRecords) && (
                                            <button onClick={() => handleRequestDelete(rec.id)} className="text-slate-500 hover:text-red-600 p-1 bg-white/50 rounded"><Trash2 size={12} /></button>
                                        )}
                                        {rec.type === 'TROCA_ADM' && canEditRecords && !isClosed && !rec.endDate && (
                                            <button
                                                onClick={() => {
                                                    const yesterday = new Date();
                                                    yesterday.setDate(yesterday.getDate() - 1);
                                                    const endDateStr = toLocalISOString(yesterday);
                                                    const updatedRecs = formData!.history.records.map(r =>
                                                        r.id === rec.id ? { ...r, endDate: endDateStr } : r
                                                    );
                                                    const updatedEmp = { ...formData!, history: { ...formData!.history, records: updatedRecs } };
                                                    setFormData(updatedEmp);
                                                    onUpdateEmployees(employees.map(e => e.id === updatedEmp.id ? updatedEmp : e));
                                                    showToast('Rodízio encerrado. Funcionário retorna ao posto original a partir de hoje.', 'success');
                                                }}
                                                className="text-orange-600 hover:text-orange-800 text-[10px] px-1.5 py-0.5 bg-orange-50 hover:bg-orange-100 rounded border border-orange-200 font-bold whitespace-nowrap"
                                            >
                                                Encerrar
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>
                            {rec.comment && (
                                <div className="mt-2 pt-2 border-t border-slate-200/50 flex gap-2 items-start text-slate-500 italic text-xs">
                                    <MessageSquare size={12} className="mt-0.5 shrink-0 opacity-70" />
                                    <span>{rec.comment}</span>
                                </div>
                            )}
                            {auditMap[rec.id] && (
                                <div className="mt-2 pt-2 border-t border-slate-200/50 flex gap-2 items-center text-[10px] text-slate-400">
                                    <span>Criado por {auditMap[rec.id].userName} em {new Date(auditMap[rec.id].createdAt).toLocaleString('pt-BR')}</span>
                                </div>
                            )}
                            {rec.type === 'TREINAMENTO' && (() => {
                                if (!formData) return null;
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
                                    <div className="mt-3 p-3 bg-indigo-50/50 rounded-lg border border-indigo-100/50">
                                        <div className="flex justify-between items-center mb-1">
                                            <span className="text-[10px] font-bold text-indigo-500 uppercase">Progresso do Treinamento</span>
                                            <span className="text-xs font-black text-indigo-700">{progress.hoursCompleted}h / {progress.totalHours}h</span>
                                        </div>
                                        <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden flex relative border border-slate-200">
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
                                                className="mt-3 w-full bg-indigo-600 hover:bg-indigo-700 text-white py-1.5 rounded text-xs font-bold shadow-sm transition-all flex items-center justify-center gap-2"
                                            >
                                                <CheckCircle size={14} /> Efetivar Conhecimento (VO)
                                            </button>
                                        )}
                                    </div>
                                );
                            })()}
                        </div>
                    );
                })}
            </div>
        );
    };

    const getRecordTypeIcon = (type: string) => {
        switch (type) {
            case 'PHT': return <History size={20} />;
            case 'PHTT': return <Car size={20} />;
            case 'REFORCO': return <ArrowLeftRight size={20} />;
            case 'AUSENCIA': return <CalendarOff size={20} />;
            case 'CONHECIMENTO': return <CheckCircle size={20} />;
            case 'ATRIBUICAO': return <AlertCircle size={20} />;
            case 'TREINAMENTO': return <GraduationCap size={20} />;
            case 'TROCA_ADM': return <ArrowLeftRight size={20} />;
            case 'POSICAO_FIXA': return <MapPin size={20} />;
            case 'INATIVACAO': return <UserX size={20} />;
            default: return <History size={20} />;
        }
    };

    const getRecordTypeLabel = (type: string) => {
        switch (type) {
            case 'PHT': return 'Histórico de Grupo (PHT)';
            case 'PHTT': return 'Movimentação Temporária (PHTT)';
            case 'REFORCO': return 'Reforços / Permutas';
            case 'AUSENCIA': return 'Ausências';
            case 'CONHECIMENTO': return 'Conhecimento de Postos';
            case 'ATRIBUICAO': return 'Atribuições Especiais';
            case 'TREINAMENTO': return 'Treinamentos';
            case 'TROCA_ADM': return 'Rodízios de Posto (ADM)';
            case 'POSICAO_FIXA': return 'Posição Fixa';
            case 'INATIVACAO': return 'Inativação';
            default: return type;
        }
    };

    // ... (Handlers de entrada existentes)
    const handleKeyChange = (e: React.ChangeEvent<HTMLInputElement>) => handleInputChange('key', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4));
    const handleMatriculaChange = (e: React.ChangeEvent<HTMLInputElement>) => handleInputChange('matricula', e.target.value.replace(/\D/g, '').slice(0, 7));
    const handleShortNameChange = (e: React.ChangeEvent<HTMLInputElement>) => handleInputChange('shortName', e.target.value.toUpperCase().slice(0, 20));

    return (
        <div className="flex h-full bg-slate-200 p-2 gap-2 overflow-hidden relative">
            {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}

            {/* Mobile Sidebar Overlay */}
            {!hideSidebar && isSidebarOpen && (
                <div
                    className="fixed inset-0 bg-black/50 z-20 md:hidden"
                    onClick={() => setIsSidebarOpen(false)}
                />
            )}

            {!hideSidebar && (
                <div className={`fixed inset-y-0 left-0 z-30 w-72 bg-white border-r border-slate-400 flex flex-col shadow-xl transform transition-transform duration-300 md:relative md:translate-x-0 md:w-64 md:border md:shadow-sm ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
                    <div className="p-3 bg-slate-100 border-b border-slate-400 font-bold text-slate-700 flex flex-col gap-2">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2"><UserIcon size={18} /> Pessoal</div>
                            {canManageLifecycle && (
                                <button
                                    onClick={handlePrepareNew}
                                    className={`p-1 rounded transition-colors ${isCreating ? 'bg-blue-800 text-blue-200' : 'bg-blue-600 text-white hover:bg-blue-700'}`}
                                    title="Novo Empregado"
                                >
                                    <Plus size={16} />
                                </button>
                            )}
                        </div>
                        <div className="relative">
                            <input
                                type="text"
                                placeholder="Buscar nome, chave..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="w-full pl-8 pr-2 py-1 text-xs border border-slate-300 rounded focus:outline-none focus:border-blue-500"
                            />
                            <Search size={14} className="absolute left-2 top-1.5 text-slate-400" />
                        </div>
                        <div className="flex items-center gap-4 px-1">
                            <label className="flex items-center text-xs text-slate-600 gap-1 cursor-pointer font-normal">
                                <input type="checkbox" checked={showInactiveEmployees} onChange={e => { setShowInactiveEmployees(e.target.checked); if (e.target.checked) setShowRetiredEmployees(false); }} className="form-checkbox h-3 w-3 text-blue-600 rounded" />
                                Inativos
                            </label>
                            <label className="flex items-center text-xs text-slate-600 gap-1 cursor-pointer font-normal">
                                <input type="checkbox" checked={showRetiredEmployees} onChange={e => { setShowRetiredEmployees(e.target.checked); if (e.target.checked) setShowInactiveEmployees(false); }} className="form-checkbox h-3 w-3 text-blue-600 rounded" />
                                Aposentados
                            </label>
                        </div>
                    </div>
                    <div className="flex-1 overflow-y-auto">
                        {sortedEmployees.map(emp => (
                            <button
                                key={emp.id}
                                onClick={() => { setSelectedId(emp.id); setIsCreating(false); setIsSidebarOpen(false); }}
                                className={`w-full text-left px-4 py-3 border-b border-slate-100 text-sm hover:bg-blue-50 transition-colors flex items-center gap-3 ${selectedId === emp.id && !isCreating ? 'bg-blue-600 text-white hover:bg-blue-700 font-bold shadow-inner' : 'text-slate-700'
                                    } ${emp.status === 'INACTIVE' ? 'opacity-60 italic' : ''}`}
                            >
                                <EmployeeAvatar
                                    photoUrl={emp.photoUrl}
                                    name={emp.shortName}
                                    className={`w-8 h-8 rounded-full border-2 shrink-0 ${selectedId === emp.id && !isCreating ? 'border-white' : 'border-slate-200'}`}
                                    grayscale={isEmployeeRetiredOnDate(emp, getTodayLocal())}
                                />
                                <div className="flex-1 truncate">
                                    <div className="leading-tight text-base uppercase">{emp.shortName}</div>
                                    {emp.status === 'INACTIVE' && <span className="text-[10px] text-red-200 font-semibold uppercase -mt-0.5 block">Inativo</span>}
                                    {isEmployeeRetiredOnDate(emp, getTodayLocal()) && <span className="text-[10px] text-amber-200 font-semibold uppercase -mt-0.5 block">Aposentado</span>}

                                    {/* Barra de Saldo Mensal */}
                                    {emp.status === 'ACTIVE' && (
                                        <div className="mt-1">
                                            <div className="flex justify-between items-center text-[9px] mb-0.5">
                                                <span className={selectedId === emp.id && !isCreating ? 'text-blue-100' : 'text-slate-500'}>Saldo (Horas)</span>
                                                <span className={`font-bold ${overtimeHoursMap[emp.id] >= (generalSettings.max_reinforcement_hours_per_month || 40)
                                                    ? (selectedId === emp.id && !isCreating ? 'text-red-200' : 'text-red-600')
                                                    : (selectedId === emp.id && !isCreating ? 'text-white' : 'text-slate-700')
                                                    }`}>
                                                    {overtimeHoursMap[emp.id]}h / {generalSettings.max_reinforcement_hours_per_month || 40}h
                                                </span>
                                            </div>
                                            <div className={`w-full h-1 rounded-full overflow-hidden border ${selectedId === emp.id && !isCreating ? 'bg-blue-800 border-blue-700' : 'bg-slate-100 border-slate-200'
                                                }`}>
                                                <div
                                                    className={`h-full transition-all duration-500 ${overtimeHoursMap[emp.id] >= (generalSettings.max_reinforcement_hours_per_month || 40)
                                                        ? 'bg-red-400'
                                                        : overtimeHoursMap[emp.id] >= (generalSettings.max_reinforcement_hours_per_month || 40) * 0.8
                                                            ? 'bg-amber-400'
                                                            : (selectedId === emp.id && !isCreating ? 'bg-blue-300' : 'bg-blue-500')
                                                        }`}
                                                    style={{ width: `${Math.max(0, Math.min(100, (overtimeHoursMap[emp.id] / (generalSettings.max_reinforcement_hours_per_month || 40)) * 100))}%` }}
                                                />
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </button>
                        ))}
                    </div>
                </div>
            )}

            <div className="flex-1 bg-white border border-slate-400 shadow-sm flex flex-col overflow-hidden">
                {(formData || isCreating) ? (
                    <>
                        <div className="bg-slate-100 p-4 border-b border-slate-300 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                            <div className="flex items-center gap-4 w-full">
                                {!hideSidebar && (
                                    <button className="md:hidden text-slate-500 hover:text-slate-800" onClick={() => setIsSidebarOpen(true)}>
                                        <Menu size={24} />
                                    </button>
                                )}
                                <div className="w-16 h-16 shrink-0">
                                    <div className="w-16 h-16 bg-white border-2 border-slate-300 shadow-sm overflow-hidden rounded-md">
                                        <EmployeeAvatar
                                            name={formData?.shortName || formData?.name || ''}
                                            className="w-full h-full"
                                            grayscale={!!(formData && isEmployeeRetiredOnDate(formData, getTodayLocal()))}
                                        />
                                    </div>
                                </div>
                                <div>
                                    <h1 className="text-2xl font-bold text-slate-800 uppercase">
                                        {isCreating ? 'NOVO CADASTRO' : (formData?.shortName || 'SEM NOME')}
                                        {formData?.status === 'INACTIVE' && <span className="ml-2 text-red-500 text-base"> (INATIVO)</span>}
                                        {formData && isEmployeeRetiredOnDate(formData, getTodayLocal()) && <span className="ml-2 text-amber-600 text-base"> (APOSENTADO)</span>}
                                    </h1>
                                </div>
                            </div>
                            <div className="flex flex-wrap gap-2 w-full md:w-auto mt-2 md:mt-0">
                                {!isCreating && (
                                    <div className="flex bg-white rounded border border-slate-300 overflow-hidden mr-0 md:mr-4 w-full md:w-auto">
                                        {showDataTab && <button onClick={() => setActiveTab('DATA')} className={`px-4 py-1 text-sm font-bold ${activeTab === 'DATA' ? 'bg-blue-100 text-blue-800' : 'text-slate-600 hover:bg-slate-50'}`}>Dados</button>}
                                        <button onClick={() => setActiveTab('RECORDS')} className={`px-4 py-1 text-sm font-bold ${activeTab === 'RECORDS' ? 'bg-blue-100 text-blue-800' : 'text-slate-600 hover:bg-slate-50'}`}>Registros</button>
                                        <button onClick={() => setActiveTab('NOTIFICATIONS')} className={`px-4 py-1 text-sm font-bold ${activeTab === 'NOTIFICATIONS' ? 'bg-blue-100 text-blue-800' : 'text-slate-600 hover:bg-slate-50'}`}>Notificações</button>
                                        {isSelf && <button onClick={() => setActiveTab('SWAPS')} className={`px-4 py-1 text-sm font-bold ${activeTab === 'SWAPS' ? 'bg-blue-100 text-blue-800' : 'text-slate-600 hover:bg-slate-50'}`}>Permutas</button>}
                                        {isSelf && <button onClick={() => setActiveTab('REINFORCEMENTS')} className={`px-4 py-1 text-sm font-bold ${activeTab === 'REINFORCEMENTS' ? 'bg-orange-100 text-orange-800' : 'text-slate-600 hover:bg-slate-50'}`}>🙋🏽 Reforços</button>}
                                    </div>
                                )}

                                {onGenerateReport && formData?.id && (
                                    <button
                                        onClick={() => onGenerateReport(formData.id)}
                                        className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 rounded shadow font-bold flex items-center gap-2 text-sm"
                                        title="Gerar Relatório Mensal"
                                    >
                                        <Calendar size={18} /> Relatório
                                    </button>
                                )}

                                {formData?.status === 'ACTIVE' && !isCreating && canManageLifecycle && inativacaoProgramada && (
                                    <button
                                        onClick={handleCancelarInativacao}
                                        className="bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 px-3 py-2 rounded shadow font-bold flex items-center gap-2 text-sm"
                                        title="Cancelar a inativação programada"
                                    >
                                        <UserX size={18} /> Sai em {new Date(inativacaoProgramada.startDate + 'T00:00:00').toLocaleDateString('pt-BR')} · Cancelar
                                    </button>
                                )}
                                {formData?.status === 'ACTIVE' && !isCreating && canManageLifecycle && !inativacaoProgramada && (
                                    <button onClick={handleDeactivateEmployee} className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded shadow font-bold flex items-center gap-2 text-sm">
                                        <UserX size={18} /> Inativar
                                    </button>
                                )}
                                {formData?.status === 'INACTIVE' && !isCreating && canManageLifecycle && (
                                    <button onClick={handleActivateEmployee} className="bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded shadow font-bold flex items-center gap-2 text-sm">
                                        <UserCheck size={18} /> Ativar
                                    </button>
                                )}
                                {(canEditPersonal || canEditRecords) && (
                                    <button onClick={handleSave} className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded shadow font-bold flex items-center gap-2 text-sm">
                                        <Save size={18} /> Salvar
                                    </button>
                                )}
                            </div>
                        </div>

                        <div className="flex-1 overflow-y-auto p-6 bg-slate-50/50">
                            {activeTab === 'DATA' && (showDataTab || isCreating) && (
                                <>
                                    <div className="mb-6 bg-white p-4 border border-slate-200 rounded shadow-sm">
                                        <h3 className="text-sm font-bold text-slate-500 uppercase border-b border-slate-200 pb-1 mb-4 flex items-center gap-2"><UserIcon size={16} /> Identificação</h3>
                                        <div className="grid grid-cols-4 gap-4 mb-4">
                                            <div>
                                                <label className="block text-xs font-bold uppercase mb-1 text-slate-600">Chave *</label>
                                                <input type="text" value={formData?.key || ''} onChange={handleKeyChange} className="w-full border p-2 rounded bg-white font-mono font-bold uppercase disabled:bg-slate-100 disabled:text-slate-500" maxLength={4} disabled={!canEditSensitive} />
                                            </div>
                                            <div>
                                                <label className="block text-xs font-bold uppercase mb-1 text-slate-600">Matrícula *</label>
                                                <input type="text" value={formData?.matricula || ''} onChange={handleMatriculaChange} className="w-full border p-2 rounded bg-white font-mono font-bold disabled:bg-slate-100 disabled:text-slate-500" maxLength={7} disabled={!canEditSensitive} />
                                            </div>
                                            <div className="col-span-2">
                                                <label className="block text-xs font-bold uppercase mb-1 text-slate-600">Nome de Guerra *</label>
                                                <input type="text" value={formData?.shortName || ''} onChange={handleShortNameChange} className="w-full border p-2 rounded bg-white font-bold uppercase disabled:bg-slate-100 disabled:text-slate-500" maxLength={20} disabled={!canEditSensitive} />
                                            </div>
                                        </div>
                                    </div>

                                    <div className="mb-6 bg-white p-4 border border-slate-200 rounded shadow-sm">
                                        <h3 className="text-sm font-bold text-slate-500 uppercase border-b border-slate-200 pb-1 mb-4 flex items-center gap-2"><Phone size={16} /> Contato</h3>
                                        <div>
                                            <label className="block text-xs font-bold uppercase mb-1 text-slate-600">E-mail (conta de usuário)</label>
                                            <input
                                                type="email"
                                                value={linkedUserEmail}
                                                readOnly
                                                placeholder="Sem usuário vinculado"
                                                className="w-full border p-2 rounded bg-slate-100 text-slate-500 lowercase"
                                            />
                                            <p className="text-[10px] text-slate-400 mt-1 italic">
                                                O e-mail vem da conta de usuário vinculada e não é editável aqui.
                                            </p>
                                        </div>
                                    </div>

                                    <div className="mt-8 pt-4 border-t border-slate-200">
                                        <div className="bg-slate-100 p-3 rounded-lg border border-slate-200 flex items-start gap-3">
                                            <AlertCircle size={18} className="text-slate-500 mt-0.5 shrink-0" />
                                            <div>
                                                <h4 className="text-[10px] font-bold text-slate-700 uppercase mb-1">Aviso de Privacidade (LGPD)</h4>
                                                <p className="text-[10px] text-slate-500 leading-relaxed">
                                                    Os dados aqui exibidos (matrícula e e-mail da conta de usuário) são usados exclusivamente para gestão operacional e escalas de trabalho. A matrícula só é revelada a Coordenador, Gerente e Administrador — restrição aplicada no próprio banco. O tratamento segue a Lei Geral de Proteção de Dados (LGPD), com uso restrito ao ambiente profissional.
                                                </p>
                                            </div>
                                        </div>
                                    </div>
                                </>
                            )}

                            {/* ABA: REGISTROS (HISTÓRICO) */}
                            {activeTab === 'RECORDS' && (
                                <div className="flex flex-col h-full">
                                    <div className="bg-blue-50 p-3 rounded text-xs text-blue-800 border border-blue-200 mb-4 flex items-center justify-between">
                                        <div className="flex items-center gap-2">
                                            <InfoIcon /> Os registros definem onde o empregado trabalha e suas competências no dia a dia.
                                        </div>
                                        {selectedRecordTypeFilter === 'PHTT' && formData && (
                                            <div className="flex items-center gap-2 px-3 py-1 bg-white rounded-full border border-blue-200 shadow-sm">
                                                <span className="font-bold text-slate-500 uppercase tracking-tight" style={{ fontSize: '10px' }}>Saldo AF {new Date().getFullYear()}:</span>
                                                <span className={`text-sm font-black ${getYearlyAccumulatedSaldoAF(formData, new Date().getFullYear()) >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                                                    {getYearlyAccumulatedSaldoAF(formData, new Date().getFullYear()) > 0 ? `+${getYearlyAccumulatedSaldoAF(formData, new Date().getFullYear())}` : getYearlyAccumulatedSaldoAF(formData, new Date().getFullYear())} d
                                                </span>
                                            </div>
                                        )}
                                    </div>

                                    <div className="flex items-center gap-2 mb-4">
                                        <div className="relative flex-1">
                                            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                                                {getRecordTypeIcon(selectedRecordTypeFilter)}
                                            </div>
                                            <select
                                                value={selectedRecordTypeFilter}
                                                onChange={(e) => setSelectedRecordTypeFilter(e.target.value)}
                                                className="w-full pl-10 pr-4 py-2 border border-slate-300 rounded-lg shadow-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white text-slate-700 font-bold appearance-none"
                                            >
                                                <option value="PHT">HISTÓRICO DE GRUPO (PHT)</option>
                                                <option value="PHTT">MOVIMENTAÇÃO TEMPORÁRIA (PHTT)</option>
                                                <option value="REFORCO">REFORÇOS / PERMUTAS</option>
                                                <option value="AUSENCIA">AUSÊNCIAS</option>
                                                <option value="CONHECIMENTO">CONHECIMENTO DE POSTOS</option>
                                                <option value="ATRIBUICAO">ATRIBUIÇÕES ESPECIAIS</option>
                                                <option value="TREINAMENTO">TREINAMENTOS</option>
                                                <option value="TROCA_ADM">RODÍZIOS DE POSTO (ADM)</option>
                                                <option value="POSICAO_FIXA" disabled={!canManageFixedPosition}>POSIÇÃO FIXA{!canManageFixedPosition ? ' (sem permissão)' : ''}</option>
                                            </select>
                                            <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none text-slate-500">
                                                <svg className="h-4 w-4 fill-current" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M9.293 12.95l.707.707L15.657 8l-1.414-1.414L10 10.828 5.757 6.586 4.343 8z" /></svg>
                                            </div>
                                        </div>
                                        {canEditRecords && selectedRecordTypeFilter !== 'REFORCO' && selectedRecordTypeFilter !== 'TROCA_ADM' && (
                                            <button
                                                onClick={() => {
                                                    if (selectedRecordTypeFilter === 'TROCA_ADM') {
                                                        setTrocaAdmEditingRecord(undefined);
                                                        setTrocaAdmModalOpen(true);
                                                        return;
                                                    }
                                                    setEditingRecordId(null);
                                                    const type = selectedRecordTypeFilter as EmployeeRecord['type'];
                                                    setNewRecordType(type);

                                                    // Preencher data final para tipos que exigem intervalos (PHTT, Ausências, Posição Fixa)
                                                    const today = getTodayLocal();
                                                    const defaultEndDate = ['PHTT', 'AUSENCIA', 'POSICAO_FIXA'].includes(type) ? today : '';

                                                    setNewRecordData({ startDate: today, endDate: defaultEndDate, value: '' });
                                                    setNewRecordExtra('');
                                                    setNewRecordAdmStationId('');
                                                    setNewRecordComment('');

                                                    // Padrões para férias
                                                    setNewRecordRound('1');
                                                    setNewRecordGroup(getCurrentPHTGroup());
                                                    setNewRecordTrainingStationId('');
                                                    setPhttSaldoMode('BANK_HOURS');
                                                    setCalculatedSaldo(0);

                                                    setIsRecordModalOpen(true);
                                                }}
                                                className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg shadow font-bold flex items-center gap-2 whitespace-nowrap transition-colors"
                                            >
                                                <Plus size={18} />
                                                <span>Adicionar {getRecordTypeLabel(selectedRecordTypeFilter).split('(')[0].trim()}</span>
                                            </button>
                                        )}
                                    </div>

                                    <div className="flex-1 overflow-y-auto pr-1">
                                        {renderSelectedRecords()}
                                    </div>
                                </div>
                            )}

                            {activeTab === 'SWAPS' && isSelf && formData && (
                                <ShiftSwapSelfPanel
                                    sectorId={sectorId}
                                    sectorName={sectorName}
                                    employee={formData}
                                    employees={employees}
                                    workStations={workStations}
                                    shifts={shifts}
                                    shiftCycles={shiftCycles}
                                    generalSettings={generalSettings}
                                    currentUser={currentUser}
                                    extraHolidays={extraHolidays}
                                />
                            )}

                            {activeTab === 'REINFORCEMENTS' && isSelf && formData && (
                                <div className="bg-white p-4 sm:p-6 h-full overflow-y-auto">
                                    <ReinforcementApplicationSelfPanel
                                        sectorId={sectorId}
                                        employee={formData}
                                        currentUser={currentUser}
                                        modo={modoCandidatura(generalSettings)}
                                        onIrParaLista={sectorName ? () => navigate(`/${slugify(sectorName)}/${VIEW_SLUGS[View.REINFORCEMENT_LIST]}`) : undefined}
                                    />
                                </div>
                            )}

                            {activeTab === 'NOTIFICATIONS' && (
                                <div className="flex flex-col h-full bg-white p-6">
                                    {isSelf && (
                                        <div className="bg-emerald-50 p-4 rounded-lg border border-emerald-200 mb-6">
                                            <h3 className="text-emerald-900 font-bold mb-2 flex items-center gap-2">
                                                <BellRing size={20} /> Notificações no Celular (Push)
                                            </h3>
                                            <p className="text-sm text-emerald-800 mb-3">
                                                Receba neste dispositivo o lembrete de início de turno (com o posto alocado) e os
                                                alertas de eventos escolhidos abaixo. A ativação vale apenas para este aparelho/navegador.
                                            </p>
                                            <PushNotificationSettings compact sectorId={sectorId} />
                                        </div>
                                    )}

                                    {isSelf && <CalendarFeedSettings sectorId={sectorId} />}

                                    <div className={`p-4 rounded-lg border mb-6 ${isSelf ? 'bg-blue-50 border-blue-200' : 'bg-slate-50 border-slate-200'}`}>
                                        <h3 className={`font-bold mb-2 flex items-center gap-2 ${isSelf ? 'text-blue-900' : 'text-slate-700'}`}>
                                            <MessageSquare size={20} /> Alertas de Eventos
                                        </h3>
                                        <p className={`text-sm ${isSelf ? 'text-blue-800' : 'text-slate-500'}`}>
                                            {isSelf
                                                ? 'Escolha abaixo quais eventos geram notificação push nos seus dispositivos. Para recebê-las, ative as notificações deste aparelho no bloco acima e salve as opções no botão ao final da lista.'
                                                : 'Cada empregado gerencia as próprias notificações no seu aparelho. Abaixo, somente para consulta, as opções que este empregado deixou marcadas.'}
                                        </p>
                                        {isSelf && (
                                            <p className="text-xs text-blue-700 mt-2">
                                                Alterações que você mesmo faz não geram alerta para você — só o Lembrete de Turno,
                                                que é enviado pelo sistema.
                                            </p>
                                        )}
                                    </div>
                                    {[
                                        { key: 'record_created', label: 'Evento Criado', desc: 'Receber alerta quando um novo evento (férias, falta, etc.) for registrado.' },
                                        { key: 'record_edited', label: 'Evento Alterado', desc: 'Receber alerta quando a data ou detalhes de um evento forem modificados.' },
                                        { key: 'record_deleted', label: 'Evento Removido', desc: 'Receber alerta quando um evento for excluído do histórico.' },
                                        { key: 'allocation_created', label: 'Nova Alocação', desc: 'Receber alerta quando for escalado para um posto.' },
                                        { key: 'allocation_edited', label: 'Alocação Alterada', desc: 'Receber alerta quando seu posto ou turno for alterado na escala.' },
                                        { key: 'allocation_deleted', label: 'Alocação Removida', desc: 'Receber alerta quando for removido da escala.' },
                                        { key: 'profile_updated', label: 'Perfil Atualizado', desc: 'Receber alerta quando outros usuários atualizarem seus dados cadastrais.' },
                                        // `padrao: true` porque o lembrete já chegava a todo mundo
                                        // antes de virar opção — ver NotificationPreferences em types.ts.
                                        { key: 'shift_reminder', label: 'Lembrete de Turno', desc: 'Receber alerta pouco antes do início do seu turno, quando o setor tiver essa antecedência configurada.', padrao: true },
                                        // Também opt-out: é aviso operacional do sistema para quem
                                        // está no posto, não eco de ação de outro usuário.
                                        { key: 'route_reminder', label: 'Rota de Inspeção', desc: 'Receber alerta no início do turno quando o posto em que você está alocado tiver rota de inspeção com ativos pendentes.', padrao: true }
                                    ].map((opt: { key: string; label: string; desc: string; padrao?: boolean }) => (
                                        <div key={opt.key} className={`flex items-start gap-2 p-2 rounded ${isSelf ? 'hover:bg-slate-50' : ''}`}>
                                            <input
                                                type="checkbox"
                                                id={`notif_${opt.key}`}
                                                checked={notifPrefs[opt.key] ?? opt.padrao ?? false}
                                                onChange={(e) => setNotifDraft({ ...notifPrefs, [opt.key]: e.target.checked })}
                                                className="mt-1 w-5 h-5 text-blue-600 rounded border-slate-300 focus:ring-blue-500 disabled:opacity-70"
                                                // Preferências de notificação são pessoais: só o próprio empregado edita.
                                                // Para o gestor a tela é apenas leitura (verificar o que foi marcado).
                                                disabled={!isSelf}
                                            />
                                            <label htmlFor={`notif_${opt.key}`} className={isSelf ? 'cursor-pointer' : 'cursor-default'}>
                                                <span className="block font-bold text-slate-700">{opt.label}</span>
                                                <span className="text-xs text-slate-500">{opt.desc}</span>
                                            </label>
                                        </div>
                                    ))}

                                    {/* Botão próprio: o "Salvar" do topo só existe para quem tem
                                        MANAGE_EMPLOYEES_SENSITIVE/RECORDS, e sem ele o empregado
                                        marcava as caixas sem nunca gravar nada. */}
                                    {isSelf && (
                                        <div className="mt-4 pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
                                            {notifDirty && (
                                                <span className="text-xs font-bold text-amber-700">Alterações não salvas</span>
                                            )}
                                            <button
                                                type="button"
                                                onClick={handleSaveNotificationPrefs}
                                                disabled={!notifDirty || isSavingNotif}
                                                className="bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white px-4 py-2 rounded shadow font-bold flex items-center gap-2 text-sm transition-colors"
                                            >
                                                {isSavingNotif
                                                    ? <Loader2 size={18} className="animate-spin" />
                                                    : <Save size={18} />}
                                                Salvar preferências
                                            </button>
                                        </div>
                                    )}
                                </div>

                            )}

                        </div>
                    </>
                ) : (
                    <div className="flex items-center justify-center h-full flex-col gap-4 text-slate-400">
                        <UserIcon size={64} className="text-slate-300" />
                        <div className="text-lg">Selecione um empregado.</div>
                    </div>
                )}


                {/* MODAL ADICIONAR/EDITAR REGISTRO */}
                {
                    isRecordModalOpen && (
                        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
                            <div className="bg-white rounded shadow-lg w-96 overflow-hidden max-h-[90vh] flex flex-col">
                                <div className="bg-slate-100 p-3 border-b border-slate-200 flex justify-between items-center">
                                    <h3 className="font-bold text-slate-700 flex items-center gap-2">
                                    {newRecordType === 'POSICAO_FIXA' && <MapPin size={16} className="text-orange-500" />}
                                    {editingRecordId ? 'Editar' : 'Adicionar'} {getRecordTypeLabel(newRecordType)}
                                </h3>
                                    <button onClick={() => setIsRecordModalOpen(false)}><X size={18} className="text-slate-500" /></button>
                                </div>
                                <div className="p-4 flex flex-col gap-4 overflow-y-auto">
                                    {newRecordType === 'PHT' && !editingRecordId && (
                                        <div className="text-xs text-amber-600 bg-amber-50 p-2 rounded border border-amber-100">
                                            Atenção: Adicionar um novo PHT fechará automaticamente o registro anterior.
                                        </div>
                                    )}

                                    {newRecordType === 'POSICAO_FIXA' && (
                                        <div className="text-xs text-orange-700 bg-orange-50 p-3 rounded-lg border border-orange-200 flex flex-col gap-1">
                                            <span className="font-black uppercase tracking-wide flex items-center gap-1"><MapPin size={12} /> O que é Posição Fixa?</span>
                                            <span>Define um <strong>posto prioritário</strong> para este empregado no período informado. As alocações existentes em outros postos (de hoje até a data final) serão removidas. Na escala diária, o sistema indicará com 📌 o empregado e destacará quando ele estiver fora do posto fixo.</span>
                                        </div>
                                    )}

                                    <div>
                                        <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
                                            {newRecordType === 'REFORCO' ? 'Modo' : (newRecordType === 'AUSENCIA' ? 'Motivo' : 'Valor')}
                                        </label>

                                        {/* ENTRADA DINÂMICA BASEADA NO TIPO */}
                                        {(newRecordType === 'PHT' || newRecordType === 'PHTT') && (
                                            <select className="w-full border p-2 rounded bg-white" value={newRecordData.value} onChange={e => setNewRecordData({ ...newRecordData, value: e.target.value })}>
                                                <option value="">Selecione o Grupo</option>
                                                {shiftGroups.map(g => <option key={g.code} value={g.code}>{g.name}</option>)}
                                                <option value="ADM">ADMINISTRATIVO</option>
                                            </select>
                                        )}

                                        {(newRecordType === 'PHT' || newRecordType === 'PHTT' || newRecordType === 'REFORCO') && (newRecordData.value === 'ADM' || newRecordExtra === 'ADM') && (
                                            <div className="mt-3">
                                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Posto ADM / Extra</label>
                                                <select className="w-full border p-2 rounded bg-white" value={newRecordAdmStationId} onChange={e => setNewRecordAdmStationId(e.target.value)}>
                                                    <option value="">Selecione o Posto</option>
                                                    {adminStations.map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
                                                    <option value="EXTRA">EXTRA</option>
                                                </select>
                                            </div>
                                        )}

                                        {newRecordType === 'PHTT' && (
                                            <div className="mt-3 p-2 bg-blue-50 rounded border border-blue-100">
                                                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Impacto no Saldo</label>
                                                <select
                                                    className="w-full border p-2 rounded bg-white text-xs font-bold text-slate-700 mb-2"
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
                                                    .map(s => <option key={s.id} value={s.name}>{s.name}</option>)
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
                                                    {formData?.proficiency === undefined ? (<>
<div className="flex items-center justify-between bg-white/50 p-2 rounded-md border border-emerald-100/50">
                                                        <span className="text-[9px] font-bold text-slate-500 uppercase tracking-wider">Exp. Requerida:</span>
                                                        <span className={`text-xs font-black ${knowledgeInfo.isEffectuatedByTime ? 'text-emerald-600' : 'text-amber-600'}`}>
                                                            {knowledgeInfo.durationMonths} / {knowledgeInfo.reqMonths} meses ({knowledgeInfo.reqYears} {knowledgeInfo.reqYears === 1 ? 'ano' : 'anos'})
                                                        </span>
                                                    </div>
                                                    {(currentUser.role === UserRole.ADMIN || currentUser.role === UserRole.GERENTE) && (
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
                                                            const nivel = getProficiencyLevel(formData!, knowledgeInfo.station.name, toLocalISOString(new Date()));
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

                                        {newRecordType === 'ATRIBUICAO' && (
                                            <select className="w-full border p-2 rounded bg-white" value={newRecordData.value} onChange={e => setNewRecordData({ ...newRecordData, value: e.target.value })}>
                                                <option value="">Selecione a Atribuição</option>
                                                {assignmentTypes
                                                    .filter(a => isRoleSuperiorOrEqual(currentUser.role, a.creationRole as UserRole))
                                                    .map(a => <option key={a.id} value={a.name}>{a.name}</option>)
                                                }
                                            </select>
                                        )}

                                        {newRecordType === 'POSICAO_FIXA' && (
                                            <select className="w-full border p-2 rounded bg-white" value={newRecordData.value} onChange={e => setNewRecordData({ ...newRecordData, value: e.target.value })}>
                                                <option value="">Selecione o Posto Fixo</option>
                                                <option value="EXTRAS">EXTRA</option>
                                                {workStations
                                                    .filter(s => !s.id.startsWith('SYSTEM_') && (s.trainingDurationHours ?? 0) >= 0)
                                                    .sort((a, b) => a.name.localeCompare(b.name))
                                                    .map(s => <option key={s.id} value={s.name}>{s.name}</option>)
                                                }
                                            </select>
                                        )}

                                        {newRecordType === 'AUSENCIA' && (
                                            <AbsenceTypeSelect
                                                value={newRecordData.value}
                                                onChange={(val) => {
                                                    const selType = absenceTypes.find(at => at.name === val);
                                                    const newEndDate = selType?.noEndDate ? '' : (newRecordData.endDate || newRecordData.startDate);
                                                    setNewRecordData({ ...newRecordData, value: val, endDate: newEndDate });
                                                    if (val === 'DÉBITO DE HORAS' && formData) {
                                                        const date = new Date(newRecordData.startDate + 'T00:00:00');
                                                        const group = getOriginalGroupOnDate(formData, date);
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
                                                currentUserRole={currentUser.role}
                                                extraFilter={(a) => a.name !== 'FOLGA BRIGADISTA' || !!formData?.history.records.some(r =>
                                                    r.type === 'ATRIBUICAO' && r.value === 'BRIGADISTA' &&
                                                    new Date(r.startDate + 'T00:00:00') <= new Date(newRecordData.startDate + 'T00:00:00') &&
                                                    (!r.endDate || new Date(r.endDate + 'T00:00:00') >= new Date(newRecordData.startDate + 'T00:00:00'))
                                                )}
                                            />
                                        )}

                                        {newRecordType === 'AUSENCIA' && newRecordData.value === 'DÉBITO DE HORAS' && (
                                            <div className="mt-3 p-2 bg-red-50 rounded border border-red-100">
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
                                            <>
                                                <select className="w-full border p-2 rounded bg-white mb-2" value={newRecordData.value} onChange={e => setNewRecordData({ ...newRecordData, value: e.target.value })}>
                                                    <option value="">Selecione o Modo</option>
                                                    <option value="REFORCO">REFORÇO</option>
                                                    <option value="PERMUTA">PERMUTA</option>
                                                </select>
                                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1 mt-3">
                                                    Grupo / ADM Alvo
                                                </label>
                                                <select className="w-full border p-2 rounded bg-white" value={newRecordExtra} onChange={e => setNewRecordExtra(e.target.value)}>
                                                    <option value="">Selecione onde será o reforço</option>
                                                    {shiftGroups.map(g => <option key={g.code} value={g.code}>{g.name}</option>)}
                                                    <option value="ADM">ADMINISTRATIVO</option>
                                                </select>

                                                <div className={`grid ${newRecordData.value === 'PERMUTA' ? 'grid-cols-1' : 'grid-cols-2'} gap-2 mt-3`}>
                                                    <div>
                                                        <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
                                                            Duração (Horas)
                                                        </label>
                                                        <input
                                                            type="number"
                                                            className="w-full border p-2 rounded bg-white"
                                                            value={newRecordDuration}
                                                            onChange={e => setNewRecordDuration(parseInt(e.target.value) || 0)}
                                                            min={1}
                                                            max={24}
                                                        />
                                                    </div>
                                                    {newRecordData.value !== 'PERMUTA' && (
                                                        <div>
                                                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
                                                                Justificativa
                                                            </label>
                                                            <select
                                                                className="w-full border p-2 rounded bg-white"
                                                                value={newRecordJustificationId}
                                                                onChange={e => setNewRecordJustificationId(e.target.value)}
                                                            >
                                                                <option value="">Selecione...</option>
                                                                {reinforcementJustifications.map(j => (
                                                                    <option key={j.id} value={j.reason} className="uppercase">{j.reason.toUpperCase()}</option>
                                                                ))}
                                                            </select>
                                                        </div>
                                                    )}
                                                </div>
                                            </>
                                        )}

                                        {newRecordType === 'TREINAMENTO' && (
                                            <div className="space-y-3">
                                                <select
                                                    className="w-full border p-2.5 rounded-xl bg-white font-bold text-slate-700 focus:ring-2 focus:ring-blue-500/20 transition-all outline-none"
                                                    value={newRecordTrainingStationId}
                                                    onChange={e => {
                                                        const stationId = e.target.value;
                                                        setNewRecordTrainingStationId(stationId);
                                                        const station = workStations.find(s => s.id === stationId);
                                                        setNewRecordData({ ...newRecordData, value: station ? station.name : stationId });
                                                        if (station) {
                                                            const hours = station.trainingDurationHours ||
                                                                workStationConfigs?.find(c => c.workStationId === station.id)?.trainingDurationHours || 0;
                                                            setNewRecordTotalHours(hours);
                                                        }
                                                    }}
                                                >
                                                    <option value="">Selecione o Posto de Treinamento</option>
                                                    {workStations
                                                        .filter(s => {
                                                            const today = toLocalISOString(new Date());
                                                            if (s.endDate && s.endDate < today) return false;
                                                            if ((s.trainingDurationHours ?? 0) > 0) return true;
                                                            return workStationConfigs?.some(c => c.workStationId === s.id && (c.trainingDurationHours ?? 0) > 0) ?? false;
                                                        })
                                                        .sort((a, b) => a.name.localeCompare(b.name))
                                                        .map(s => <option key={s.id} value={s.id}>{s.name}</option>)
                                                    }
                                                </select>

                                                {newRecordTrainingStationId && (
                                                    <div className="bg-indigo-50/50 p-4 rounded-xl border border-indigo-100 animate-in fade-in slide-in-from-top-2 duration-300">
                                                        <div className="grid grid-cols-1 gap-4 items-center">
                                                            <div className="flex items-center justify-between bg-white/50 p-3 rounded-lg border border-indigo-100/50 overflow-hidden">
                                                                <div className="space-y-1.5 flex-1">
                                                                    <div className="flex items-center gap-1.5">
                                                                        <span className="text-[10px] font-bold text-indigo-400 uppercase tracking-wider block">Carga Total (Técnica)</span>
                                                                        <Info size={14} className="text-indigo-300" />
                                                                    </div>
                                                                    <div className="relative">
                                                                        <input
                                                                            type="number"
                                                                            min="1"
                                                                            max={workStations.find(s => s.id === newRecordTrainingStationId)?.trainingDurationHours ||
                                                                                workStationConfigs?.find(c => c.workStationId === newRecordTrainingStationId)?.trainingDurationHours || 0}
                                                                            className="w-full pl-9 pr-3 py-2 border border-indigo-200 rounded-xl bg-white font-black text-indigo-700 focus:ring-2 focus:ring-indigo-500 transition-all outline-none"
                                                                            value={newRecordTotalHours || workStations.find(s => s.id === newRecordTrainingStationId)?.trainingDurationHours ||
                                                                                workStationConfigs?.find(c => c.workStationId === newRecordTrainingStationId)?.trainingDurationHours || 0}
                                                                            onChange={e => setNewRecordTotalHours(Math.max(1, Number(e.target.value)))}
                                                                        />
                                                                        <BookOpen size={16} className="absolute left-3 top-2.5 text-indigo-400" />
                                                                    </div>
                                                                </div>
                                                            </div>

                                                            <div className="space-y-1.5">
                                                                <label className="block text-[10px] font-bold text-indigo-600 uppercase tracking-wider ml-1">Horas Iniciais (Opcional)</label>
                                                                <div className="relative">
                                                                    <input
                                                                        type="number"
                                                                        min="0"
                                                                        className="w-full pl-9 pr-3 py-2.5 border border-indigo-200 rounded-xl bg-white font-bold text-indigo-700 focus:ring-2 focus:ring-indigo-500 transition-all outline-none"
                                                                        value={newRecordInitialHours}
                                                                        onChange={e => setNewRecordInitialHours(Math.max(0, Number(e.target.value)))}
                                                                        placeholder="0"
                                                                    />
                                                                    <Clock size={16} className="absolute left-3 top-3 text-indigo-400" />
                                                                </div>
                                                                <p className="text-[9px] text-indigo-400 mt-1 italic leading-tight ml-1">
                                                                    * Importe horas de planilhas/externo.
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
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    {/* CAMPOS EXTRAS DE FÉRIAS */}
                                    {newRecordType === 'AUSENCIA' && newRecordData.value === 'FÉRIAS' && (
                                        <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200">
                                            <div>
                                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Grupo</label>
                                                <input type="text" className="w-full border p-2 rounded bg-slate-50" value={newRecordGroup} onChange={e => setNewRecordGroup(e.target.value)} placeholder={getCurrentPHTGroup()} />
                                            </div>
                                            <div>
                                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Rodada</label>
                                                <input type="number" className="w-full border p-2 rounded bg-white" value={newRecordRound} onChange={e => setNewRecordRound(e.target.value)} />
                                            </div>
                                        </div>
                                    )}

                                    <div className="grid grid-cols-2 gap-2">
                                        <div>
                                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
                                                {newRecordType === 'REFORCO' ? 'Data' : 'Início'}
                                            </label>
                                            <input
                                                type="date"
                                                className="w-full border p-2 rounded bg-white"
                                                value={newRecordData.startDate}
                                                onChange={e => setNewRecordData({ ...newRecordData, startDate: e.target.value })}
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
                                                    onChange={e => setNewRecordData({ ...newRecordData, endDate: e.target.value })}
                                                    style={{ colorScheme: 'light' }}
                                                />
                                            </div>
                                        )}
                                    </div>

                                    {/* CAMPO DE COMENTÁRIO GENÉRICO */}
                                    <div className="pt-2 border-t border-slate-200">
                                        <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Observação / Comentário (Máx 200)</label>
                                        <textarea
                                            className="w-full border p-2 rounded bg-white h-20 text-sm"
                                            value={newRecordComment}
                                            onChange={e => setNewRecordComment(e.target.value)}
                                            maxLength={200}
                                            placeholder="Informações adicionais..."
                                        />
                                    </div>
                                </div>
                                <div className="p-3 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
                                    <button onClick={() => setIsRecordModalOpen(false)} className="text-slate-500 px-3 py-1 text-sm">Cancelar</button>
                                    <button onClick={handleSaveRecord} disabled={salvandoRegistro} className="bg-blue-600 text-white px-3 py-1 rounded text-sm font-bold disabled:opacity-50 disabled:cursor-wait">
                                        {editingRecordId ? 'Salvar Alterações' : 'Adicionar'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    )
                }





                {/* MODAL DE RESOLUÇÃO DE CONFLITOS (AUSENCIA vs REFORCO) - ADICIONADO AGORA */}
                {
                    isConflictModalOpen && (
                        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 backdrop-blur-sm">
                            <div className="bg-white rounded p-6 shadow-xl w-[500px] border border-amber-200 max-h-[80vh] flex flex-col">
                                <h3 className="font-bold text-lg text-amber-800 mb-2 flex items-center gap-2"><AlertCircle size={20} /> Conflitos Detectados</h3>
                                <p className="text-slate-600 text-sm mb-4">
                                    Não é possível adicionar esta ausência pois existem registros de Reforço/Permuta no período solicitado.
                                    Resolva os conflitos abaixo para continuar.
                                </p>

                                <div className="flex-1 overflow-y-auto mb-4 border border-slate-200 rounded">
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
                                                    if (!formData || !formData.id) return;

                                                    const updatedRecords = formData.history.records.filter(r => r.id !== rec.id);
                                                    const updatedEmployee = { ...formData, history: { ...formData.history, records: updatedRecords } };

                                                    // Atualizar estados
                                                    setFormData(updatedEmployee);
                                                    setConflictingRecords(prev => prev.filter(r => r.id !== rec.id));

                                                    // Atualizar lista global
                                                    const updatedList = employees.map(e => e.id === updatedEmployee.id ? updatedEmployee : e);
                                                    onUpdateEmployees(updatedList);

                                                    showToast('Registro conflitante removido.', 'success');

                                                    // Audit log se possível (opcional aqui pois não temos fácil acesso ao service de audit da mesma forma que no hook, mas validações ja passaram)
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
                    )
                }

                {/* MODAL DE CONFIRMAÇÃO DE INATIVAÇÃO DE FUNCIONÁRIO */}
                {
                    isDeactivationModalOpen && formData && (
                        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm">
                            <div className="bg-white rounded p-6 shadow-xl w-96 border border-red-200">
                                <h3 className="font-bold text-lg text-red-800 mb-2 flex items-center gap-2"><UserX size={20} /> Confirmar Inativação</h3>
                                <p className="text-slate-600 text-sm mb-4">
                                    Deseja realmente inativar o empregado <span className="font-bold">{formData.shortName}</span>?
                                </p>
                                <label className="block text-xs font-bold text-slate-600 uppercase mb-1" htmlFor="data-inativacao">
                                    Inativo a partir de
                                </label>
                                <input
                                    id="data-inativacao"
                                    type="date"
                                    value={deactivationDate}
                                    onChange={e => setDeactivationDate(e.target.value)}
                                    className="w-full mb-4 px-3 py-2 border border-slate-300 rounded text-sm"
                                />
                                <div className="text-xs bg-red-50 p-3 rounded border border-red-200 text-red-800 mb-6">
                                    <ul className="list-disc list-inside space-y-1">
                                        <li>Ele sai das alocações a partir dessa data.</li>
                                        <li>Registros que começam nessa data ou depois serão apagados.</li>
                                        <li>Registros em andamento serão encerrados no dia anterior.</li>
                                        <li>Registros anteriores serão mantidos.</li>
                                    </ul>
                                    {deactivationDate && deactivationDate > getTodayLocal() && (
                                        <p className="mt-2 font-medium">
                                            Data futura: o empregado segue ativo e escalável até a véspera, e some do Diário a partir dessa data. A inativação pode ser cancelada no perfil até lá.
                                        </p>
                                    )}
                                </div>
                                <div className="flex justify-end gap-2">
                                    <button
                                        onClick={() => setIsDeactivationModalOpen(false)}
                                        className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded text-sm"
                                    >
                                        Cancelar
                                    </button>
                                    <button
                                        onClick={confirmDeactivate}
                                        className="px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700 text-sm font-bold flex items-center gap-2"
                                    >
                                        <UserX size={16} /> Confirmar Inativação
                                    </button>
                                </div>
                            </div>
                        </div>
                    )
                }

                {/* MODAL DE CONFIRMAÇÃO DE ATIVAÇÃO DE FUNCIONÁRIO */}
                {
                    isActivationModalOpen && formData && (
                        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm">
                            <div className="bg-white rounded p-6 shadow-xl w-96 border border-green-200">
                                <h3 className="font-bold text-lg text-green-800 mb-2 flex items-center gap-2"><UserCheck size={20} /> Confirmar Ativação</h3>
                                <p className="text-slate-600 text-sm mb-4">
                                    Deseja realmente ativar o empregado <span className="font-bold">{formData.shortName}</span>?
                                    Ele voltará a aparecer nas listas de alocação e ranking.
                                </p>
                                <div className="flex justify-end gap-2">
                                    <button
                                        onClick={() => setIsActivationModalOpen(false)}
                                        className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded text-sm"
                                    >
                                        Cancelar
                                    </button>
                                    <button
                                        onClick={confirmActivate}
                                        className="px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700 text-sm font-bold flex items-center gap-2"
                                    >
                                        <UserCheck size={16} /> Confirmar Ativação
                                    </button>
                                </div>
                            </div>
                        </div>
                    )
                }

                {/* MODAL DE CONFIRMAÇÃO DE EXCLUSÃO - ESTILO PADRÃO */}
                {
                    recordToDelete && (
                        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 backdrop-blur-sm">
                            <div className="bg-white rounded p-6 shadow-xl w-96 flex flex-col border border-red-200">
                                <h3 className="font-bold text-lg text-slate-800 mb-2 border-b border-red-100 pb-2">Confirmar Exclusão</h3>
                                <p className="text-slate-600 text-sm mb-6">{recordToDelete.message}</p>
                                <div className="flex justify-end gap-2">
                                    <button onClick={() => setRecordToDelete(null)} className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded text-sm font-medium">Cancelar</button>
                                    <button onClick={handleConfirmDelete} className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded shadow font-bold text-sm flex items-center gap-2">
                                        <Trash2 size={16} /> Excluir
                                    </button>
                                </div>
                            </div>
                        </div>
                    )
                }

                {/* MODAL DE RODÍZIO DE POSTO ADM */}
                {trocaAdmModalOpen && formData && (
                    <TrocaPostoAdmModal
                        employee={formData}
                        adminStations={adminStations}
                        sectorId={formData.sectorId}
                        editingRecord={trocaAdmEditingRecord}
                        onClose={() => { setTrocaAdmModalOpen(false); setTrocaAdmEditingRecord(undefined); }}
                        onSave={(updatedEmployee) => {
                            setFormData(updatedEmployee);
                            onUpdateEmployees(employees.map(e => e.id === updatedEmployee.id ? updatedEmployee : e));
                        }}
                    />
                )}
            </div >
        </div >
    );
};

const InfoIcon = () => <div className="w-4 h-4 bg-blue-600 rounded-full text-white flex items-center justify-center text-[10px] font-bold">i</div>;

export default EmployeeProfile;
