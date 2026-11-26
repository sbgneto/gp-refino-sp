
import React, { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
    ClipboardList, Search, Filter, Calendar, ChevronLeft, ChevronRight,
    Download, User, ArrowRight, ExternalLink, Info, AlertCircle,
    HardHat, Plane, Clock, ShieldCheck, HeartPulse, UserPlus, UserMinus, FileText,
    TrendingUp, TrendingDown, Minus, BookOpen, Clock3, CalendarDays, Key,
    ArrowUpDown, ChevronUp, ChevronDown, X, Pencil, Trash2, AlertTriangle,
    Scale, MessageSquare, Check, MapPin
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { EMPLOYEES_QUERY_KEY } from '../hooks/useEmployees';
import { Employee, EmployeeRecord, Sector, SectorUser, ShiftGroupConfig, ShiftCycle, ShiftConfig, WorkStationWithConfig, GeneralSettings, AssignmentType, UserRole, DailyAllocation, StopAllocation, AbsenceType } from '../types';
import { carimbarAutorizacao, excecoesPorMudancaDeRegistros, excessoDeHorasExtras } from '../utils/laborCompliance';
import { carimbarAlocacoesDaRemocao, confirmarExcecoesDeRegistro, confirmarHorasExtrasDoPhtt, confirmarHorasExtrasDoReforco, ResultadoConfirmacao } from '../utils/laborComplianceConfirm';
import { getTodayLocal } from '../utils/dateUtils';
import { toLocalISOString } from '../utils/dateUtils';
import { getUserDisplayName } from '../utils/userUtils';
import { useSectorUsers } from '../hooks/useSectorUsers';
import { auditService } from '../services/AuditService';
import { getOriginalGroupOnDate, getShiftCycleAt, getShiftIdForGroupOnDate, calculatePHTTSaldo, calculatePHTTBankHours } from '../utils/scheduleUtils';
import { useShiftCycles } from '../hooks/useShiftCycles';
import { useSettings } from '../hooks/useSettings';
import { Permission, hasPermission, isRoleSuperiorOrEqual } from '../utils/permissions';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';
import { validatePHTTOverlap, validateAbsenceOverlap, validatePHTTLogic, validatePHTLogic } from '../utils/validationUtils';
import { exportPermutasToPAF } from '../utils/excelExportUtils';
import { buildRecordPushExtras, notifyRecordChange } from '../utils/recordPushNotification';
import { parseRecordDetails } from '../utils/jsonUtils';
import { removerRegistro } from '../utils/phtExclusao';
import { conhecimentoSobreposto, mensagemConhecimentoDuplicado } from '../utils/conhecimentoDuplicado';
import { exigirOk } from '../utils/supabaseErro';

interface RecordsViewProps {
    currentSector: Sector;
    employees: Employee[];
    onNavigateToProfile: (employeeId: string) => void;
    shiftGroups: ShiftGroupConfig[];
    currentUser: SectorUser | null;
    adminStations: WorkStationWithConfig[];
    workStations: WorkStationWithConfig[];
    generalSettings?: GeneralSettings;
    shifts?: ShiftConfig[];
    assignmentTypes: AssignmentType[];
    initialTypeSlug?: string;
    /** Janela de alocações da escala (App), para a conferência de 7º dia/interstício. */
    allocations?: DailyAllocation[];
    stopAllocations?: StopAllocation[];
    onUpdateAllocations?: (allocations: DailyAllocation[]) => void | Promise<unknown>;
    /**
     * Chamado depois de editar ou excluir, com o empregado já com os registros
     * como ficaram: a tela grava direto no banco, fora de `handleUpdateEmployees`,
     * e sem isto a escala não saneava as alocações que o registro tira dela.
     */
    onRegistrosAlterados?: (empregadoAtualizado: Employee) => void | Promise<void>;
    extraHolidays?: { day: number; month: number; name: string }[];
    /** A conferência trabalhista tira da conta as alocações que a ausência apaga. */
    absenceTypes: AbsenceType[];
}

import { MONTHS } from '../data';


/**
 * Linha crua de `employee_records` (snake_case) no formato `EmployeeRecord` que
 * os utilitários de notificação esperam.
 */
const toEmployeeRecord = (raw: any): EmployeeRecord => ({
    id: raw.id,
    sectorId: raw.sector_id,
    type: raw.type,
    startDate: raw.start_date,
    endDate: raw.end_date,
    value: raw.value,
    comment: raw.comment,
    details: typeof raw.details === 'string' ? raw.details : JSON.stringify(raw.details)
});

const RECORD_TYPES_MAP: Record<string, { label: string, icon: React.ReactNode, color: string }> = {
    'RECENTES': { label: 'Recentes', icon: <Clock3 size={16} />, color: 'slate' },
    'PHTT': { label: 'PHTT', icon: <Clock size={16} />, color: 'blue' },
    'PHT': { label: 'PHT (Escala)', icon: <HardHat size={16} />, color: 'slate' },
    'AUSENCIA': { label: 'Ausência', icon: <Plane size={16} />, color: 'red' },
    'REFORCO': { label: 'Reforço', icon: <TrendingUp size={16} />, color: 'emerald' },
    'TREINAMENTO': { label: 'Treinamento', icon: <BookOpen size={16} />, color: 'amber' },
    'CONHECIMENTO': { label: 'Conhecimento', icon: <ShieldCheck size={16} />, color: 'indigo' },
    'ATRIBUICAO': { label: 'Atribuição', icon: <UserPlus size={16} />, color: 'purple' },
    'REJEICAO': { label: 'Rejeição', icon: <UserMinus size={16} />, color: 'rose' },
    'PERMUTA': { label: 'Permuta', icon: <ArrowUpDown size={16} />, color: 'violet' },
    'POSICAO_FIXA': { label: 'Posição Fixa', icon: <MapPin size={16} />, color: 'orange' },
};

const TAB_TO_SLUG: Record<string, string> = {
    'RECENTES': 'recentes',
    'PHTT': 'phtt',
    'PHT': 'pht',
    'AUSENCIA': 'ausencia',
    'REFORCO': 'reforco',
    'TREINAMENTO': 'treinamento',
    'CONHECIMENTO': 'conhecimento',
    'ATRIBUICAO': 'atribuicao',
    'REJEICAO': 'rejeicao',
    'PERMUTA': 'permuta',
    'POSICAO_FIXA': 'posicao-fixa',
};

const SLUG_TO_TAB: Record<string, string> = Object.entries(TAB_TO_SLUG).reduce((acc, [tab, slug]) => {
    acc[slug] = tab;
    return acc;
}, {} as Record<string, string>);

interface HeaderCellProps {
    label: string;
    sortKey?: string;
    sortConfig: { key: string, direction: 'asc' | 'desc' } | null;
    onSort: (config: { key: string, direction: 'asc' | 'desc' } | null) => void;
    width?: string;
    textAlign?: 'left' | 'center' | 'right';
    filterValue?: string;
    onFilterChange?: (val: string) => void;
    filterOptions?: { label: string, value: string }[];
}

const HeaderCell: React.FC<HeaderCellProps> = ({
    label, sortKey, sortConfig, onSort, width, textAlign = 'center',
    filterValue, onFilterChange, filterOptions
}) => {
    const isSorted = !!(sortKey && sortConfig?.key === sortKey);

    return (
        <th
            className="px-4 py-3 group/header border-r border-slate-200/50 last:border-0 sticky top-0 bg-inherit z-20"
            style={{ width, textAlign }}
        >
            <div className={`flex flex-col gap-1.5 ${textAlign === 'center' ? 'items-center' : textAlign === 'right' ? 'items-end' : 'items-start'}`}>
                <button
                    onClick={() => {
                        if (!sortKey) return;
                        if (isSorted && sortConfig) {
                            if (sortConfig.direction === 'asc') {
                                onSort({ key: sortKey, direction: 'desc' });
                            } else {
                                onSort(null);
                            }
                        } else {
                            onSort({ key: sortKey, direction: 'asc' });
                        }
                    }}
                    disabled={!sortKey}
                    className={`flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest transition-colors ${sortKey ? 'hover:text-blue-600' : 'cursor-default'} ${isSorted ? 'text-blue-600' : 'text-slate-500'}`}
                >
                    {label}
                    {sortKey && (
                        <span className={`transition-opacity ${isSorted ? 'opacity-100' : 'opacity-0 group-hover/header:opacity-100'}`}>
                            {!isSorted ? <ArrowUpDown size={10} /> : sortConfig?.direction === 'asc' ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
                        </span>
                    )}
                </button>

                {filterOptions && onFilterChange && (
                    <select
                        value={filterValue || ''}
                        onChange={(e) => onFilterChange(e.target.value)}
                        className="w-full text-[9px] font-bold bg-white border border-slate-300 rounded px-1.5 py-1 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all cursor-pointer uppercase text-slate-700 shadow-sm"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <option value="">TODOS</option>
                        {filterOptions.map(opt => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                        ))}
                    </select>
                )}
            </div>
        </th>
    );
};

const RecordsView: React.FC<RecordsViewProps> = ({
    currentSector,
    employees,
    onNavigateToProfile,
    shiftGroups,
    currentUser,
    adminStations,
    workStations,
    generalSettings,
    shifts = [],
    assignmentTypes,
    initialTypeSlug,
    allocations = [],
    stopAllocations = [],
    onUpdateAllocations,
    onRegistrosAlterados,
    extraHolidays,
    absenceTypes,
}) => {
    const navigate = useNavigate();
    const { sectorSlug } = useParams();

    const [selectedDate, setSelectedDate] = useState(new Date());
    const [typeFilter, setTypeFilter] = useState<string>(() => {
        if (initialTypeSlug && SLUG_TO_TAB[initialTypeSlug]) {
            return SLUG_TO_TAB[initialTypeSlug];
        }
        return 'PHTT';
    });

    // Sincronizar quando a URL mudar
    useEffect(() => {
        if (initialTypeSlug && SLUG_TO_TAB[initialTypeSlug]) {
            setTypeFilter(SLUG_TO_TAB[initialTypeSlug]);
        }
    }, [initialTypeSlug]);

    const handleTabChange = (type: string) => {
        setTypeFilter(type);
        const slug = TAB_TO_SLUG[type];
        if (sectorSlug && slug) {
            navigate(`/${sectorSlug}/registros/${slug}`);
        }
    };

    const [searchTerm, setSearchTerm] = useState('');
    const [loading, setLoading] = useState(false);
    const [rawRecords, setRawRecords] = useState<any[]>([]);
    const [recentRange, setRecentRange] = useState<'DAY' | 'WEEK' | 'MONTH'>('WEEK');
    const [recentLogs, setRecentLogs] = useState<any[]>([]);
    const [justifications, setJustifications] = useState<any[]>([]);
    const [auditMap, setAuditMap] = useState<Record<string, { userName: string, createdAt: string }>>({});
    const [sortConfig, setSortConfig] = useState<{ key: string, direction: 'asc' | 'desc' } | null>(null);
    const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});

    const queryClient = useQueryClient();
    const [showOnlyOpen, setShowOnlyOpen] = useState(false);

    const [editingRecord, setEditingRecord] = useState<any | null>(null);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isSaving, setIsSaving] = useState(false);

    // Estados para o formulário de edição
    const [editType, setEditType] = useState<string>('');
    const [editValue, setEditValue] = useState('');
    const [editStartDate, setEditStartDate] = useState('');
    const [editEndDate, setEditEndDate] = useState('');
    const [editComment, setEditComment] = useState('');
    const [editJustificationId, setEditJustificationId] = useState('');
    const [editDuration, setEditDuration] = useState<number>(0);
    const [editTotalHours, setEditTotalHours] = useState<number>(0);
    const [editAdmStationId, setEditAdmStationId] = useState('');
    const [editInitialHours, setEditInitialHours] = useState<number>(0);
    const [editTrainingStationId, setEditTrainingStationId] = useState('');
    const [phttSaldoMode, setPhttSaldoMode] = useState<'NONE' | 'SALDO_AF' | 'BANK_HOURS'>('BANK_HOURS');
    const [calculatedSaldo, setCalculatedSaldo] = useState(0);

    // Estados para exportação e multi-seleção
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [dateRangeMode, setDateRangeMode] = useState<'MONTH' | 'EXTENDED'>('MONTH');
    const [isExporting, setIsExporting] = useState(false);

    const { success, error: toastError } = useToast();
    const confirm = useConfirm();

    /**
     * Mudança de registro que gera interstício < 11h ou 7º dia (utils/laborCompliance.ts).
     * Esta tela grava direto no banco, fora do histórico e do Perfil — sem isto
     * editar um PHTT ou apagar uma ausência aqui passaria calado.
     */
    const conferirMudanca = async (
        employee: Employee,
        recordsDepois: EmployeeRecord[],
        operacao: 'salvar' | 'excluir',
    ): Promise<ResultadoConfirmacao> => confirmarExcecoesDeRegistro({
        confirm,
        avisar: msg => toastError(msg),
        podeAutorizar: !!currentUser && hasPermission(currentUser.role, Permission.AUTHORIZE_LABOR_EXCEPTIONS, currentSector.id),
        excecoes: excecoesPorMudancaDeRegistros({
            antes: employee,
            depois: { ...employee, history: { ...employee.history, records: recordsDepois } },
            dailyAllocations: allocations,
            stopAllocations,
            shiftCycles,
            shifts,
            extraHolidays,
            hoje: getTodayLocal(),
            absenceTypes,
            adminStations,
        }),
        nome: employee.shortName || employee.name,
        operacao,
        // Esta tela não cria registro: o aviso de turno próprio vai só como texto.
        semSugestaoDeAusencia: true,
    });

    /**
     * Confere a edição antes do `update`. `null` = desistir; senão, o `details`
     * a gravar (com o carimbo e as datas, quando autorizado).
     */
    const conferirEdicao = async (registro: EmployeeRecord, details: any): Promise<any | null> => {
        const employee = employees.find(e => e.id === editingRecord?.employee_id);
        if (!employee || !['PHTT', 'PHT', 'REFORCO', 'AUSENCIA'].includes(registro.type)) return details;
        const recordsDepois = (employee.history?.records || []).map(r => r.id === registro.id ? registro : r);
        // PHTT em Banco de Horas acima do limite de HE: sugere Saldo AF antes de
        // qualquer outra pergunta — trocando, o resto da conferência muda.
        if (registro.type === 'PHTT' && phttSaldoMode === 'BANK_HOURS') {
            const he = await confirmarHorasExtrasDoPhtt({
                confirm,
                avisar: msg => toastError(msg),
                podeAutorizar: !!currentUser && hasPermission(currentUser.role, Permission.AUTHORIZE_LABOR_EXCEPTIONS, currentSector.id),
                nome: employee.shortName || employee.name,
                excesso: excessoDeHorasExtras({
                    antes: employee, recordsDepois, data: registro.startDate,
                    dailyAllocations: allocations, stopAllocations, shiftCycles, shifts,
                    limiteHorasExtras: generalSettings?.max_reinforcement_hours_per_month || 40,
                    horasReforcoAdm: generalSettings?.admin_reinforcement_hours_default || 8,
                }),
            });
            if (he.acao === 'cancelado') return null;
            if (he.acao === 'usarSaldoAF') {
                setPhttSaldoMode('SALDO_AF');
                success('Opção trocada para Saldo AF. Confira o impacto e salve de novo.');
                return null;
            }
            if (he.autorizado && currentUser) details = carimbarAutorizacao(details || {}, ['horasExtras'], currentUser);
        }
        // REFORCO remunerado acima do limite de HE do mês (horas aumentadas, ou
        // permuta virando remunerado): mesma trava da criação na Escala Diária.
        if (registro.type === 'REFORCO' && registro.value !== 'PERMUTA') {
            const he = await confirmarHorasExtrasDoReforco({
                confirm,
                avisar: msg => toastError(msg),
                podeAutorizar: !!currentUser && hasPermission(currentUser.role, Permission.AUTHORIZE_LABOR_EXCEPTIONS, currentSector.id),
                nome: employee.shortName || employee.name,
                excesso: excessoDeHorasExtras({
                    antes: employee, recordsDepois, data: registro.startDate,
                    dailyAllocations: allocations, stopAllocations, shiftCycles, shifts,
                    limiteHorasExtras: generalSettings?.max_reinforcement_hours_per_month || 40,
                    horasReforcoAdm: generalSettings?.admin_reinforcement_hours_default || 8,
                }),
            });
            if (he.acao === 'cancelado') return null;
            if (he.autorizado && currentUser) details = carimbarAutorizacao(details || {}, ['horasExtras'], currentUser);
        }
        const conferencia = await conferirMudanca(employee, recordsDepois, 'salvar');
        if (conferencia.acao !== 'autorizado') return null;
        if (conferencia.tipos.length === 0 || !currentUser) return details;
        return carimbarAutorizacao(details || {}, conferencia.tipos, currentUser, new Date(), conferencia.datas);
    };

    const { data: shiftCycles = [] } = useShiftCycles(currentSector.id);
    const { data: sectorUsers = [] } = useSectorUsers(currentSector.id);

    // Nome exibido na coluna "Inserção": SEMPRE o nome de guerra (short_name) do
    // empregado associado ao usuário que lançou o registro. Nunca o profiles.name.
    // Sem empregado associado, cai no login (username); sem usuário encontrado,
    // mantém o que foi registrado no log (último recurso).
    const resolveInserter = (key?: string): string => {
        if (!key) return '-';
        const su = sectorUsers.find(u => u.id === key || u.name === key || u.username === key);
        if (su?.employeeId) {
            const emp = employees.find(e => e.id === su.employeeId);
            if (emp?.shortName) return emp.shortName;
        }
        return su?.username || key;
    };

    const handleOpenEditModal = (rec: any) => {
        setEditingRecord(rec);
        const effectiveType = (rec.type === 'REFORCO' && rec.value === 'PERMUTA') ? 'PERMUTA' : (rec.type || '');
        setEditType(effectiveType);

        let details: any = {};
        try {
            details = typeof rec.details === 'string' ? JSON.parse(rec.details) : (rec.details || {});
            // Proteção contra double-encoding
            if (typeof details === 'string') {
                try { details = JSON.parse(details); } catch (e) { }
            }
        } catch (e) { }

        if (effectiveType === 'PERMUTA') {
            setEditValue(details.group || '');
        } else {
            setEditValue(rec.value || '');
        }

        setEditStartDate(rec.start_date || '');
        setEditEndDate(rec.end_date || '');

        setEditComment(rec.comment || details.comment || '');

        if (rec.type === 'REFORCO') {
            const justificationKey = details.justification_id || details.reason;
            if (justificationKey) {
                const justification = justifications.find(j => j.id === justificationKey || j.reason === justificationKey);
                setEditJustificationId(justification ? justification.id : '');
            } else {
                setEditJustificationId('');
            }
        } else {
            setEditJustificationId('');
        }

        setEditDuration(details.duration || 0);

        // Campos para PHTT
        if (rec.type === 'PHTT') {
            setEditTotalHours(0);
            if (details.isBankHours) {
                setPhttSaldoMode('BANK_HOURS');
                setCalculatedSaldo(details.bankHoursValue || 0);
            } else if (details.isSaldoAF) {
                setPhttSaldoMode('SALDO_AF');
                setCalculatedSaldo(details.saldoAFValue || 0);
            } else {
                setPhttSaldoMode('BANK_HOURS');
                setCalculatedSaldo(0);
            }

            if (details.admStationId) {
                if (details.admStationId === 'EXTRA') {
                    setEditAdmStationId('EXTRA');
                } else {
                    const station = adminStations.find(s => s.id === details.admStationId || s.name === details.admStationId);
                    setEditAdmStationId(station ? station.name : details.admStationId);
                }
            } else {
                setEditAdmStationId('');
            }
        }

        // Campos para TREINAMENTO
        if (rec.type === 'TREINAMENTO') {
            setEditTotalHours(details.totalHours || 0);
            setEditInitialHours(details.initialHours || 0);
            const sId = details.stationId || details.station_id;
            if (sId) {
                const station = workStations.find(s => s.id === sId || s.name === sId);
                setEditTrainingStationId(station ? station.id : sId);
            } else {
                setEditTrainingStationId('');
            }
        } else {
            setEditInitialHours(0);
            setEditTrainingStationId('');
        }

        setIsModalOpen(true);
    };

    const fetchRecords = async () => {
        setLoading(true);
        try {
            if (typeFilter === 'RECENTES') {
                const now = new Date();
                let startDate = new Date();
                if (recentRange === 'DAY') startDate.setHours(0, 0, 0, 0);
                else if (recentRange === 'WEEK') startDate.setDate(now.getDate() - 7);
                else if (recentRange === 'MONTH') startDate.setMonth(now.getMonth() - 1);

                const { data: cLogs } = await auditService.fetchLogs({
                    sectorId: currentSector.id,
                    actionType: 'RECORD_CREATE',
                    startDate: startDate.toISOString(),
                    limit: 200
                });

                const { data: uLogs } = await auditService.fetchLogs({
                    sectorId: currentSector.id,
                    actionType: 'RECORD_UPDATE',
                    startDate: startDate.toISOString(),
                    limit: 200
                });

                const combined = [...(cLogs || []), ...(uLogs || [])]
                    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
                    .slice(0, 200);

                const recordIds = combined.map(l => l.record_id).filter(Boolean);
                let recs: any[] = [];
                if (recordIds.length > 0) {
                    const { data } = await supabase
                        .from('employee_records')
                        .select('*')
                        .in('id', recordIds);
                    if (data) recs = data;
                }

                setRecentLogs(combined);
                setRawRecords(recs);
                return;
            }

            const year = selectedDate.getFullYear();
            const month = selectedDate.getMonth();
            const firstDay = toLocalISOString(new Date(year, month, 1));
            const lastDay = toLocalISOString(new Date(year, month + 1, 0));

            // Filtra registros que estejam ativos de alguma forma dentro do mês selecionado
            // Se o modo for EXTENDED e o filtro for PERMUTA, busca um intervalo maior (ou todos)
            let query = supabase
                .from('employee_records')
                .select('*')
                .eq('sector_id', currentSector.id);

            if (typeFilter === 'PERMUTA' && dateRangeMode === 'EXTENDED') {
                // No modo estendido para permutas, não limitamos por mês
                // Mas limitamos o tipo para evitar carregar tudo desnecessariamente
                query = query.in('value', ['PERMUTA', 'FOLGA POR PERMUTA']);
            } else {
                query = query
                    .lte('start_date', lastDay)
                    .or(`end_date.gte.${firstDay},end_date.is.null`);
            }

            const { data, error } = await query
                .order('start_date', { ascending: false })
                .limit(5000);

            if (data) {
                setRawRecords(data);
                const recordIds = data.map(r => r.id);
                if (recordIds.length > 0) {
                    const logs = await auditService.fetchLogsByRecordIds(recordIds);
                    setAuditMap(logs);
                }
            }
        } catch (error) {
            console.error('Erro ao buscar registros:', error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchRecords();
    }, [selectedDate, currentSector.id, typeFilter, recentRange, dateRangeMode]);

    useEffect(() => {
        setColumnFilters({});
        setSortConfig(null);
        setShowOnlyOpen(false);
        setSelectedIds(new Set());
    }, [typeFilter, dateRangeMode]);

    // --- CÁLCULO DE SALDO AF / BANCO DE HORAS EM TEMPO REAL ---
    useEffect(() => {
        if (editType === 'PHTT' && editStartDate && editEndDate && editValue && editingRecord) {
            const employee = employees.find(e => e.id === editingRecord.employee_id);
            if (!employee) return;

            const date = new Date(editStartDate + 'T00:00:00');
            const origGroup = getOriginalGroupOnDate(employee, date, editingRecord.id);
            if (origGroup) {
                if (phttSaldoMode === 'SALDO_AF') {
                    const saldo = calculatePHTTSaldo(
                        editStartDate,
                        editEndDate,
                        origGroup,
                        editValue,
                        shiftCycles
                    );
                    setCalculatedSaldo(saldo);
                } else if (phttSaldoMode === 'BANK_HOURS') {
                    const saldo = calculatePHTTBankHours(
                        editStartDate,
                        editEndDate,
                        origGroup,
                        editValue,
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
    }, [editType, editStartDate, editEndDate, editValue, editingRecord, shiftCycles, phttSaldoMode, generalSettings?.admin_reinforcement_hours_default, employees]);

    useEffect(() => {
        const fetchJustifications = async () => {
            const { data } = await supabase
                .from('reinforcement_justifications')
                .select('*')
                .eq('sector_id', currentSector.id);
            if (data) setJustifications(data);
        };
        fetchJustifications();
    }, [currentSector.id]);

    const handleDeleteRecord = async (record: any) => {
        if (!currentUser) return;
        if (record.type === 'POSICAO_FIXA' && !canManageFixedPosition) {
            toastError('Sem permissão para excluir registros de Posição Fixa.');
            return;
        }

        // Apagar uma ausência (ou o registro que protegia um turno) pode
        // recriar interstício ou 7º dia: pergunta ANTES de apagar.
        const donoDoRegistro = employees.find(e => e.id === record.employee_id);
        let carimbadas: DailyAllocation[] | null = null;
        if (donoDoRegistro) {
            const conferencia = await conferirMudanca(
                donoDoRegistro,
                removerRegistro(donoDoRegistro.history?.records || [], record.id).registros,
                'excluir',
            );
            if (conferencia.acao !== 'autorizado') return;
            // Aplicado só depois que o registro saiu de fato (abaixo).
            carimbadas = carimbarAlocacoesDaRemocao(allocations, donoDoRegistro.id, conferencia, currentUser);
        }

        try {
            const { error } = await supabase
                .from('employee_records')
                .delete()
                .eq('id', record.id);

            if (error) throw error;
            if (carimbadas && onUpdateAllocations) await onUpdateAllocations(carimbadas);

            const employee = employees.find(e => e.id === record.employee_id);
            // Apagar um PHT reabre o que ele tinha encerrado na véspera (`removerRegistro`).
            const { registros: restantes, reaberto } = removerRegistro(employee?.history?.records || [], record.id);
            if (reaberto) {
                await exigirOk(supabase.from('employee_records').update({ end_date: reaberto.endDate ?? null }).eq('id', reaberto.id),
                    'reabrir o PHT anterior');
                success(`PHT ${reaberto.value} reaberto${reaberto.endDate ? ` até ${new Date(reaberto.endDate + 'T00:00:00').toLocaleDateString('pt-BR')}` : ''}.`);
            }
            if (employee && onRegistrosAlterados) {
                await onRegistrosAlterados({
                    ...employee,
                    history: { ...employee.history, records: restantes },
                });
            }
            const authorName = currentUser.name || 'Sistema';

            // Esta tela grava direto no Supabase, sem passar pelo diff de
            // `handleUpdateEmployees` — o rastro e o aviso ao empregado precisam
            // sair daqui, senão a exclusão fica invisível nos dois lugares.
            auditService.log({
                action_type: 'RECORD_DELETE',
                category: 'DATA',
                table_name: 'employee_records',
                record_id: record.id,
                user_id: currentUser.id,
                user_name: authorName,
                sector_id: currentSector.id,
                details: {
                    employee_id: record.employee_id,
                    employeeName: employee?.name,
                    employee_name: employee?.name,
                    type: record.type,
                    value: record.value,
                    date: record.start_date,
                    details: record.details
                }
            });

            if (employee) {
                const details = parseRecordDetails(record.details);
                notifyRecordChange({
                    kind: 'DELETE',
                    record: toEmployeeRecord(record),
                    employee,
                    sector: currentSector,
                    authorName,
                    // Mesmo recorte do caminho de App.tsx: o template de exclusão
                    // já traz tipo e valor no corpo.
                    detailsExtras: details?.group ? `Grupo: ${details.group}` : ''
                });
            }

            success('Registro excluído com sucesso.');


            setRawRecords(prev => prev.filter(r => r.id !== record.id));
            setIsModalOpen(false);
            setEditingRecord(null);
        } catch (err: any) {
            toastError('Erro ao excluir registro: ' + err.message);
        }
    };

    const handleUpdateRecord = async () => {
        if (!editingRecord) return;

        // --- VALIDAÇÕES ---
        const employee = employees.find(e => e.id === editingRecord.employee_id);
        if (employee) {
            // Converter rawRecords para o formato EmployeeRecord esperado pelas validações
            // Note: rawRecords tem snake_case do banco, EmployeeRecord tem camelCase
            const employeeRecords: EmployeeRecord[] = rawRecords
                .filter(r => r.employee_id === employee.id)
                .map(r => ({
                    id: r.id,
                    sectorId: r.sector_id,
                    type: r.type,
                    startDate: r.start_date,
                    endDate: r.end_date,
                    value: r.value,
                    comment: r.comment,
                    details: typeof r.details === 'string' ? r.details : JSON.stringify(r.details)
                }));

            if (editType === 'PHTT') {
                if (!editEndDate) {
                    toastError('Data Fim é obrigatória para PHTT.');
                    return;
                }
                if (editValue === 'ADM' && !editAdmStationId) {
                    toastError('Selecione um Posto ADM ou EXTRA.');
                    return;
                }
                const overlap = validatePHTTOverlap(employeeRecords, editStartDate, editEndDate, editingRecord.id, shiftGroups, workStations, adminStations);
                if (!overlap.isValid) {
                    toastError(overlap.message || 'Sobreposição detectada para este PHTT.');
                    return;
                }
            }

            if (editType === 'PHT') {
                const logic = validatePHTLogic(employeeRecords, editStartDate, editValue, shiftGroups, workStations, adminStations);
                if (!logic.isValid) {
                    toastError(logic.message || 'Erro na lógica do PHT.');
                    return;
                }
            }

            if (editType === 'AUSENCIA') {
                const overlap = validateAbsenceOverlap(employeeRecords, editStartDate, editEndDate, editingRecord.id, shiftGroups, workStations, adminStations);
                if (!overlap.isValid) {
                    toastError(overlap.message || 'Sobreposição detectada para esta Ausência.');
                    return;
                }
            }

            if (editType === 'CONHECIMENTO') {
                // Lista completa do empregado: `rawRecords` vem recortado pelos filtros da tela.
                const existente = conhecimentoSobreposto(
                    employee.history?.records || [],
                    { value: editValue, startDate: editStartDate, endDate: editEndDate || undefined },
                    [...workStations, ...adminStations],
                    editingRecord.id,
                );
                if (existente) {
                    toastError(mensagemConhecimentoDuplicado(existente));
                    return;
                }
            }

            if (editType === 'POSICAO_FIXA') {
                if (!canManageFixedPosition) {
                    toastError('Sem permissão para editar registros de Posição Fixa.');
                    return;
                }
                if (!editEndDate) {
                    toastError('Data Fim é obrigatória para Posição Fixa.');
                    return;
                }
                if (!editComment.trim()) {
                    toastError('Comentário/motivo é obrigatório para Posição Fixa.');
                    return;
                }
            }
        }

        setIsSaving(true);
        try {
            let updatedDetails: any = {};
            try {
                updatedDetails = typeof editingRecord.details === 'string' ? JSON.parse(editingRecord.details) : (editingRecord.details || {});
                // Proteção contra double-encoding
                if (typeof updatedDetails === 'string') {
                    try { updatedDetails = JSON.parse(updatedDetails); } catch (e) { }
                }
            } catch (e) { }

            if (editType === 'REFORCO' || editType === 'PERMUTA') {
                const effectiveType = 'REFORCO';
                const isPermuta = editType === 'PERMUTA';
                const effectiveValue = isPermuta ? 'PERMUTA' : 'REFORCO';

                updatedDetails = {
                    ...updatedDetails,
                    justification_id: isPermuta ? undefined : editJustificationId,
                    reason: isPermuta ? undefined : editValue,
                    duration: Number(editDuration),
                    group: isPermuta ? editValue : (updatedDetails as any).group,
                    admStationId: ((isPermuta && editValue === 'ADM') || (!isPermuta && (updatedDetails as any).group === 'ADM')) ? (editAdmStationId || undefined) : undefined
                };

                const detailsConferido = await conferirEdicao({
                    id: editingRecord.id, sectorId: editingRecord.sector_id, type: effectiveType, value: effectiveValue,
                    startDate: editStartDate, endDate: editStartDate, details: JSON.stringify(updatedDetails),
                }, updatedDetails);
                if (detailsConferido === null) return;
                updatedDetails = detailsConferido;

                const { error } = await supabase
                    .from('employee_records')
                    .update({
                        type: effectiveType,
                        value: effectiveValue,
                        start_date: editStartDate,
                        end_date: editStartDate, // Forçado para ser igual à data de início em reforços
                        comment: editComment || null,
                        details: updatedDetails
                    })
                    .eq('id', editingRecord.id);

                if (error) throw error;
            } else {
                const { justification_id, duration, ...rest } = updatedDetails as any;
                updatedDetails = rest;

                // Lógica específica para PHTT e ADM
                if (editType === 'PHTT') {
                    updatedDetails = {
                        ...updatedDetails,
                        isSaldoAF: phttSaldoMode === 'SALDO_AF',
                        isBankHours: phttSaldoMode === 'BANK_HOURS',
                        saldoAFValue: phttSaldoMode === 'SALDO_AF' ? calculatedSaldo : undefined,
                        bankHoursValue: phttSaldoMode === 'BANK_HOURS' ? calculatedSaldo : undefined,
                    };
                }

                if (['PHT', 'PHTT', 'REFORCO'].includes(editType) && editValue === 'ADM') {
                    updatedDetails = {
                        ...updatedDetails,
                        admStationId: editAdmStationId || undefined
                    };
                } else {
                    // Limpar admStationId se não for mais ADM
                    const { admStationId, ...rest } = updatedDetails as any;
                    updatedDetails = rest;
                }

                if (editType === 'TREINAMENTO') {
                    updatedDetails = {
                        ...updatedDetails,
                        stationId: editTrainingStationId,
                        totalHours: editTotalHours > 0 ? editTotalHours : undefined,
                        initialHours: editInitialHours
                    };
                }

                const detailsConferido = await conferirEdicao({
                    id: editingRecord.id, sectorId: editingRecord.sector_id, type: editType as EmployeeRecord['type'], value: editValue,
                    startDate: editStartDate, endDate: editEndDate || undefined, details: JSON.stringify(updatedDetails),
                }, updatedDetails);
                if (detailsConferido === null) return;
                updatedDetails = detailsConferido;

                const { error } = await supabase
                    .from('employee_records')
                    .update({
                        type: editType,
                        value: editValue,
                        start_date: editStartDate,
                        end_date: editEndDate || null,
                        comment: editComment || null,
                        details: updatedDetails
                    })
                    .eq('id', editingRecord.id);

                if (error) throw error;
            }

            success('Registro atualizado com sucesso.');

            // `editType` é string livre no formulário; a permuta é gravada como REFORCO.
            const savedType = (editType === 'PERMUTA' ? 'REFORCO' : editType) as EmployeeRecord['type'];
            const savedValue = (editType === 'PERMUTA' ? 'PERMUTA' : editValue);
            const savedEndDate = (editType === 'REFORCO' || editType === 'PERMUTA')
                ? editStartDate
                : (editEndDate || null);
            const savedRecord: EmployeeRecord = {
                ...toEmployeeRecord(editingRecord),
                type: savedType,
                value: savedValue,
                startDate: editStartDate,
                endDate: savedEndDate || undefined,
                comment: editComment || undefined,
                details: JSON.stringify(updatedDetails)
            };

            if (employee && onRegistrosAlterados) {
                const anteriores = employee.history?.records || [];
                const records = anteriores.some(r => r.id === savedRecord.id)
                    ? anteriores.map(r => r.id === savedRecord.id ? savedRecord : r)
                    : [...anteriores, savedRecord];
                await onRegistrosAlterados({ ...employee, history: { ...employee.history, records } });
            }

            // Esta tela grava direto no Supabase, fora do diff de
            // `handleUpdateEmployees` — sem isto a alteração não aparece na
            // auditoria nem chega ao aparelho do empregado.
            // (`employee` vem das validações acima.)
            if (currentUser) {
                const authorName = currentUser.name || 'Sistema';

                auditService.log({
                    action_type: 'RECORD_UPDATE',
                    category: 'DATA',
                    table_name: 'employee_records',
                    record_id: editingRecord.id,
                    user_id: currentUser.id,
                    user_name: authorName,
                    sector_id: currentSector.id,
                    details: {
                        employee_id: editingRecord.employee_id,
                        employeeName: employee?.name,
                        employee_name: employee?.name,
                        type: savedType,
                        value: savedValue,
                        date: editStartDate,
                        end_date: savedEndDate,
                        comment: editComment || null,
                        meta_details: updatedDetails
                    }
                });

                if (employee) {
                    notifyRecordChange({
                        kind: 'UPDATE',
                        record: savedRecord,
                        employee,
                        sector: currentSector,
                        authorName,
                        detailsExtras: buildRecordPushExtras(savedRecord, updatedDetails, adminStations)
                    });
                }
            }

            // Invalidar cache global de empregados para refletir mudanças em outras telas (Estatísticas, Dashboard)
            queryClient.invalidateQueries({ queryKey: EMPLOYEES_QUERY_KEY });

            // Atualização local
            setRawRecords(prev => prev.map(r => r.id === editingRecord.id ? {
                ...r,
                type: editType,
                value: editValue,
                start_date: editStartDate,
                end_date: editEndDate || null,
                comment: editComment || null,
                details: updatedDetails
            } : r));

            setIsModalOpen(false);
            setEditingRecord(null);
        } catch (err: any) {
            toastError('Erro ao atualizar registro: ' + err.message);
        } finally {
            setIsSaving(false);
        }
    };

    const getGroupName = (code: string) => {
        if (code === 'ADM') return 'ADMINISTRATIVO';
        const group = shiftGroups.find(g => g.code === code);
        return group ? group.name : code;
    };

    const getWeekDay = (dateStr: string) => {
        const days = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'];
        const date = new Date(dateStr + 'T00:00:00');
        return days[date.getDay()];
    };

    const getReinforcementNumberInMonth = (employeeId: string, dateStr: string, recordId: string) => {
        const date = new Date(dateStr + 'T00:00:00');
        const month = date.getMonth();
        const year = date.getFullYear();

        const monthlyRecords = rawRecords
            .filter(r =>
                r.employee_id === employeeId &&
                r.type === 'REFORCO' &&
                r.value === 'REFORCO'
            )
            .map(r => ({ ...r, dateObj: new Date(r.start_date + 'T00:00:00') }))
            .filter(r => r.dateObj.getMonth() === month && r.dateObj.getFullYear() === year)
            // Sort by date and then by creation date to have a stable order
            .sort((a, b) => a.dateObj.getTime() - b.dateObj.getTime() || (a.created_at || '').localeCompare(b.created_at || ''));

        const index = monthlyRecords.findIndex(r => r.id === recordId);
        return index !== -1 ? index + 1 : '-';
    };

    const groupOptions = useMemo(() => {
        const groups = shiftGroups.map(g => ({ label: g.name, value: g.code }));
        if (!groups.find(g => g.value === 'ADM')) {
            groups.push({ label: 'ADMINISTRATIVO', value: 'ADM' });
        }
        return groups;
    }, [shiftGroups]);

    const shiftOptions = useMemo(() => {
        const shiftNames = new Set<string>();
        shiftCycles.forEach(c => {
            c.shiftsConfig.forEach(s => shiftNames.add(s.name));
        });
        return Array.from(shiftNames).sort().map(name => ({ label: name, value: name }));
    }, [shiftCycles]);

    const justificationOptions = useMemo(() => {
        return Array.from(new Set(justifications.map(j => j.reason)))
            .sort()
            .map(reason => ({ label: reason, value: reason }));
    }, [justifications]);

    const absenceReasonOptions = useMemo(() => {
        const reasons = new Set<string>();
        rawRecords.forEach(r => {
            if (r.type === 'AUSENCIA' && r.value) {
                reasons.add(r.value);
            }
        });
        return Array.from(reasons).sort().map(r => ({ label: r, value: r }));
    }, [rawRecords]);

    const filteredRecords = useMemo(() => {
        if (typeFilter === 'RECENTES') {
            const mapped = recentLogs
                .map(log => {
                    const rec = rawRecords.find(r => r.id === log.record_id);
                    if (!rec) return null;

                    const employeeId = rec.employee_id;
                    const employee = employeeId ? employees.find(e => e.id === employeeId) : null;

                    return {
                        id: log.id,
                        record_id: log.record_id,
                        employee_id: employeeId,
                        type: rec.type || 'REGISTRO',
                        value: rec.value || '-',
                        start_date: rec.start_date,
                        end_date: rec.end_date,
                        comment: rec.comment,
                        details: rec.details,
                        created_at: log.created_at,
                        audit_user_name: log.user_name,
                        action_type: log.action_type,
                        is_log: true
                    };
                })
                .filter((item): item is NonNullable<typeof item> => item !== null);

            let result = mapped.filter(item => {
                const employee = employees.find(e => e.id === item.employee_id);
                const employeeName = employee?.shortName || employee?.name || 'Desconhecido';
                const matchesSearch = searchTerm === '' ||
                    employeeName.toLowerCase().includes(searchTerm.toLowerCase()) ||
                    (item.value || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
                    (item.audit_user_name || '').toLowerCase().includes(searchTerm.toLowerCase());
                return matchesSearch;
            });

            if (sortConfig) {
                result.sort((a, b) => {
                    let valA: any = '';
                    let valB: any = '';

                    const empA = employees.find(e => e.id === a.employee_id);
                    const empB = employees.find(e => e.id === b.employee_id);

                    if (sortConfig.key === 'employee') {
                        valA = empA?.shortName || empA?.name || '';
                        valB = empB?.shortName || empB?.name || '';
                    } else if (sortConfig.key === 'date' || sortConfig.key === 'period') {
                        valA = a.start_date || '';
                        valB = b.start_date || '';
                    } else if (sortConfig.key === 'type') {
                        valA = a.type || '';
                        valB = b.type || '';
                    } else if (sortConfig.key === 'audit') {
                        valA = a.created_at || '';
                        valB = b.created_at || '';
                    }

                    if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
                    if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
                    return 0;
                });
            }
            return result;
        }

        let result = rawRecords.filter(rec => {
            let matchesType = false;

            if (typeFilter === 'PERMUTA') {
                matchesType = (rec.type === 'REFORCO' && rec.value === 'PERMUTA') || (rec.type === 'AUSENCIA' && rec.value === 'FOLGA POR PERMUTA');
            } else if (typeFilter === 'REFORCO') {
                matchesType = rec.type === 'REFORCO' && rec.value === 'REFORCO';
            } else {
                matchesType = rec.type === typeFilter;
            }

            const employee = employees.find(e => e.id === rec.employee_id);
            const employeeName = employee?.shortName || employee?.name || 'Desconhecido';
            const matchesSearch = searchTerm === '' ||
                employeeName.toLowerCase().includes(searchTerm.toLowerCase()) ||
                (rec.value || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
                (rec.comment || '').toLowerCase().includes(searchTerm.toLowerCase());

            if (!matchesType || !matchesSearch) return false;

            // Filtro de registros abertos (apenas para tipos específicos)
            if (showOnlyOpen && ['TREINAMENTO', 'CONHECIMENTO', 'ATRIBUICAO'].includes(typeFilter)) {
                if (rec.end_date) return false;
            }

            // Filtros de Coluna
            if (Object.keys(columnFilters).length > 0) {
                let details: any = {};
                try { details = typeof rec.details === 'string' ? JSON.parse(rec.details) : rec.details; } catch (e) { }

                for (const [key, val] of Object.entries(columnFilters)) {
                    if (!val) continue;

                    if (key === 'origin' && typeFilter === 'REFORCO') {
                        const origin = employee ? getOriginalGroupOnDate(employee, new Date(rec.start_date + 'T00:00:00')) : '-';
                        if ((origin || '-') !== val) return false;
                    }
                    if (key === 'priority' && typeFilter === 'REFORCO') {
                        const priority = employee ? getOriginalGroupOnDate(employee, new Date()) : '-';
                        if ((priority || '-') !== val) return false;
                    }
                    if (key === 'shift' && typeFilter === 'REFORCO') {
                        const dateObj = new Date(rec.start_date + 'T00:00:00');
                        let sId = details?.shiftName || details?.shiftId;
                        if (!sId && details?.group && details.group !== '-') {
                            sId = getShiftIdForGroupOnDate(dateObj, details.group, shiftCycles);
                        }

                        let shiftNameResult = sId || '-';
                        if (sId && sId !== '-') {
                            const cycle = getShiftCycleAt(shiftCycles, dateObj);
                            const sConf = cycle?.shiftsConfig.find(s => s.id === sId || s.name === sId);
                            if (sConf) shiftNameResult = sConf.name;
                        }
                        if (shiftNameResult !== val) return false;
                    }
                    if (key === 'group' && typeFilter === 'REFORCO') {
                        const gVal = details?.group || '-';
                        if (gVal !== val) return false;
                    }
                    if (key === 'justification' && typeFilter === 'REFORCO') {
                        const justification = justifications.find(j => j.id === details?.justification_id || j.reason === details?.justification_id);
                        const jText = justification ? justification.reason : (details?.justification_id || '-');
                        if (jText !== val) return false;
                    }

                    if (key === 'value' && typeFilter === 'AUSENCIA') {
                        if (rec.value !== val) return false;
                    }
                }
            }

            return true;
        });

        // Ordenação
        if (sortConfig) {
            result.sort((a, b) => {
                let valA: any = '';
                let valB: any = '';

                const empA = employees.find(e => e.id === a.employee_id);
                const empB = employees.find(e => e.id === b.employee_id);

                if (sortConfig.key === 'employee') {
                    valA = empA?.shortName || empA?.name || '';
                    valB = empB?.shortName || empB?.name || '';
                } else if (sortConfig.key === 'date' || sortConfig.key === 'period') {
                    valA = a.start_date;
                    valB = b.start_date;
                } else if (sortConfig.key === 'value') {
                    valA = (a.type === 'PHTT' || a.type === 'PHT') ? getGroupName(a.value) : a.value;
                    valB = (b.type === 'PHTT' || b.type === 'PHT') ? getGroupName(b.value) : b.value;
                } else if (sortConfig.key === 'type') {
                    valA = a.type;
                    valB = b.type;
                } else if (typeFilter === 'REFORCO') {
                    let detA: any = {}, detB: any = {};
                    try { detA = typeof a.details === 'string' ? JSON.parse(a.details) : a.details; } catch (e) { }
                    try { detB = typeof b.details === 'string' ? JSON.parse(b.details) : b.details; } catch (e) { }

                    if (sortConfig.key === 'origin') {
                        valA = empA ? getOriginalGroupOnDate(empA, new Date(a.start_date + 'T00:00:00')) : '';
                        valB = empB ? getOriginalGroupOnDate(empB, new Date(b.start_date + 'T00:00:00')) : '';
                    } else if (sortConfig.key === 'priority') {
                        valA = empA ? getOriginalGroupOnDate(empA, new Date()) : '';
                        valB = empB ? getOriginalGroupOnDate(empB, new Date()) : '';
                    } else if (sortConfig.key === 'shift') {
                        const getRefShift = (rec: any, det: any) => {
                            let sName = det?.shiftName || det?.shiftId;
                            if (!sName && det?.group && det.group !== '-') {
                                const dObj = new Date(rec.start_date + 'T00:00:00');
                                sName = getShiftIdForGroupOnDate(dObj, det.group, shiftCycles);
                            }
                            if (sName && sName !== '-') {
                                const dObj = new Date(rec.start_date + 'T00:00:00');
                                const cyc = getShiftCycleAt(shiftCycles, dObj);
                                const sCfg = cyc?.shiftsConfig.find(s => s.id === sName || s.name === sName);
                                if (sCfg) return sCfg.name;
                            }
                            return sName || '';
                        };
                        valA = getRefShift(a, detA);
                        valB = getRefShift(b, detB);
                    } else if (sortConfig.key === 'group') {
                        valA = getGroupName(detA?.group || '');
                        valB = getGroupName(detB?.group || '');
                    } else if (sortConfig.key === 'justification') {
                        const jA = justifications.find(j => j.id === detA?.justification_id || j.reason === detA?.justification_id);
                        const jB = justifications.find(j => j.id === detB?.justification_id || j.reason === detB?.justification_id);
                        valA = jA ? jA.reason : (detA?.justification_id || '');
                        valB = jB ? jB.reason : (detB?.justification_id || '');
                    } else if (sortConfig.key === 'audit') {
                        valA = auditMap[a.id]?.createdAt || '';
                        valB = auditMap[b.id]?.createdAt || '';
                    } else if (sortConfig.key === 'count') {
                        valA = getReinforcementNumberInMonth(a.employee_id, a.start_date, a.id);
                        valB = getReinforcementNumberInMonth(b.employee_id, b.start_date, b.id);
                    }
                }

                if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
                if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
                return 0;
            });
        }

        return result;
    }, [rawRecords, typeFilter, searchTerm, employees, sortConfig, justifications, auditMap, shiftGroups, columnFilters, shiftCycles, showOnlyOpen]);

    const nextMonth = () => {
        const d = new Date(selectedDate);
        d.setMonth(d.getMonth() + 1);
        setSelectedDate(d);
    };

    const prevMonth = () => {
        const d = new Date(selectedDate);
        d.setMonth(d.getMonth() - 1);
        setSelectedDate(d);
    };

    const renderImpactBadge = (rec: any) => {
        if (rec.type !== 'PHTT') return null;

        try {
            const details = rec.details ? (typeof rec.details === 'string' ? JSON.parse(rec.details) : rec.details) : {};
            const impacts = [];

            if (details.isBankHours) {
                const val = details.bankHoursValue || 0;
                impacts.push(
                    <div key="bank" className="flex items-center gap-2">
                        <span className="text-[10px] font-bold text-amber-600 uppercase tracking-tight bg-amber-50 px-1.5 py-0.5 rounded border border-amber-100">Banco de Horas</span>
                        <span className={`text-xs font-black ${val >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                            {val > 0 ? `+${val}` : val} h
                        </span>
                    </div>
                );
            }

            if (details.isSaldoAF) {
                const val = details.saldoAFValue || 0;
                impacts.push(
                    <div key="af" className="flex items-center gap-2">
                        <span className="text-[10px] font-bold text-blue-600 uppercase tracking-tight bg-blue-50 px-1.5 py-0.5 rounded border border-blue-100">Saldo AF</span>
                        <span className={`text-xs font-black ${val >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                            {val > 0 ? `+${val}` : val} d
                        </span>
                    </div>
                );
            }

            if (impacts.length > 0) {
                return (
                    <div className="flex flex-col gap-1 items-center">
                        {impacts}
                    </div>
                );
            }

            return (
                <div className="flex flex-col gap-1 items-center">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-tight bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200">Não especificado</span>
                    <span className="text-xs font-medium text-slate-400">Sem impacto registrado</span>
                </div>
            );

        } catch (e) {
            return <span className="text-xs text-slate-400">Erro no formato</span>;
        }
    };

    const formatDateRange = (start: string, end: string | null, includeYear = false) => {
        const options: Intl.DateTimeFormatOptions = includeYear
            ? { day: '2-digit', month: '2-digit', year: 'numeric' }
            : { day: '2-digit', month: '2-digit' };

        const s = new Date(start + 'T00:00:00').toLocaleDateString('pt-BR', options);
        if (!end) return `${s} - Indefinido`;
        const e = new Date(end + 'T00:00:00').toLocaleDateString('pt-BR', options);
        return `${s} à ${e}`;
    };

    const canManageRecords = currentUser ? hasPermission(currentUser.role, Permission.EDIT_RECORDS, currentSector.id) : false;
    const canManageFixedPosition = currentUser ? hasPermission(currentUser.role, Permission.MANAGE_FIXED_POSITION, currentSector.id) : false;

    return (
        <div className="flex flex-col h-full bg-slate-50 overflow-hidden">
            <div className="bg-white border-b border-slate-200 p-4 shrink-0 shadow-sm z-40 relative">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-4">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-blue-600 rounded-lg text-white shadow-md shadow-blue-200">
                            <ClipboardList size={24} />
                        </div>
                        <div>
                            <h1 className="text-xl font-black text-slate-800 tracking-tight">Registro de Ocorrências</h1>
                            <p className="text-xs text-slate-500 font-medium">{typeFilter === 'RECENTES' ? 'Atividade recente de registros' : 'Histórico e movimentações do setor'}</p>
                        </div>
                    </div>

                    {typeFilter !== 'RECENTES' ? (
                        <div className="flex items-center gap-2">
                            <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-xl border border-slate-200 self-start md:self-center">
                                <button
                                    onClick={prevMonth}
                                    disabled={typeFilter === 'PERMUTA' && dateRangeMode === 'EXTENDED'}
                                    className="p-2 hover:bg-white rounded-lg transition-all text-slate-600 hover:shadow-sm active:scale-90 disabled:opacity-30"
                                    title="Mês Anterior"
                                >
                                    <ChevronLeft size={20} />
                                </button>
                                <div className="px-4 flex items-center gap-2 min-w-[160px] justify-center">
                                    <Calendar size={18} className="text-blue-600" />
                                    <span className={`font-bold text-slate-700 ${typeFilter === 'PERMUTA' && dateRangeMode === 'EXTENDED' ? 'opacity-30' : ''}`}>
                                        {MONTHS[selectedDate.getMonth()]} {selectedDate.getFullYear()}
                                    </span>
                                </div>
                                <button
                                    onClick={nextMonth}
                                    disabled={typeFilter === 'PERMUTA' && dateRangeMode === 'EXTENDED'}
                                    className="p-2 hover:bg-white rounded-lg transition-all text-slate-600 hover:shadow-sm active:scale-90 disabled:opacity-30"
                                    title="Próximo Mês"
                                >
                                    <ChevronRight size={20} />
                                </button>
                            </div>

                            {typeFilter === 'PERMUTA' && (
                                <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
                                    <button
                                        onClick={() => setDateRangeMode('MONTH')}
                                        className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-tight transition-all ${dateRangeMode === 'MONTH' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                                    >
                                        Mês
                                    </button>
                                    <button
                                        onClick={() => setDateRangeMode('EXTENDED')}
                                        className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-tight transition-all ${dateRangeMode === 'EXTENDED' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                                    >
                                        Período Total
                                    </button>
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-xl border border-slate-200 self-start md:self-center">
                            <button
                                onClick={() => setRecentRange('DAY')}
                                className={`px-4 py-2 rounded-lg text-xs font-black uppercase tracking-tight transition-all ${recentRange === 'DAY' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                            >
                                Hoje
                            </button>
                            <button
                                onClick={() => setRecentRange('WEEK')}
                                className={`px-4 py-2 rounded-lg text-xs font-black uppercase tracking-tight transition-all ${recentRange === 'WEEK' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                            >
                                Semana
                            </button>
                            <button
                                onClick={() => setRecentRange('MONTH')}
                                className={`px-4 py-2 rounded-lg text-xs font-black uppercase tracking-tight transition-all ${recentRange === 'MONTH' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                            >
                                Mês
                            </button>
                        </div>
                    )}

                    {typeFilter !== 'RECENTES' && (
                        <button
                            onClick={() => setSelectedDate(new Date())}
                            className="px-3 py-1.5 bg-slate-100 hover:bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-600 transition-all hover:shadow-sm"
                        >
                            Hoje
                        </button>
                    )}
                </div>

                <div className="flex flex-col md:flex-row items-center gap-3">
                    <div className="relative flex-1 group w-full">
                        <div className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-blue-500 transition-colors">
                            <Search size={18} />
                        </div>
                        <input
                            type="text"
                            placeholder="Buscar por funcionário, valor ou comentário..."
                            className="w-full bg-slate-50 border border-slate-200 rounded-lg py-2.5 pl-10 pr-4 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                            value={searchTerm}
                            onChange={e => setSearchTerm(e.target.value)}
                        />
                    </div>

                    <div className="flex items-center gap-2 w-full md:w-auto overflow-x-auto pb-1 md:pb-0 scrollbar-hide">
                        {(sortConfig || Object.values(columnFilters).some(v => v)) && (
                            <button
                                onClick={() => { setSortConfig(null); setColumnFilters({}); }}
                                className="px-3 py-1.5 rounded-md text-[10px] font-black uppercase tracking-tight flex items-center gap-1.5 bg-rose-50 text-rose-600 border border-rose-100 hover:bg-rose-100 transition-colors shrink-0"
                                title="Limpar ordenação e filtros das colunas"
                            >
                                <X size={12} />
                                Limpar Filtros
                            </button>
                        )}
                        <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-lg border border-slate-200 shrink-0">
                            {Object.entries(RECORD_TYPES_MAP).map(([type, config]) => (
                                <button
                                    key={type}
                                    onClick={() => handleTabChange(type)}
                                    className={`px-3 py-1.5 rounded-md text-xs font-bold transition-all flex items-center gap-2 shrink-0 ${typeFilter === type ? 'bg-white text-slate-800 shadow-sm ring-1 ring-slate-200' : 'text-slate-500 hover:text-slate-700'}`}
                                >
                                    {config.icon}
                                    {config.label}
                                </button>
                            ))}
                        </div>

                        {['TREINAMENTO', 'CONHECIMENTO', 'ATRIBUICAO'].includes(typeFilter) && (
                            <button
                                onClick={() => setShowOnlyOpen(!showOnlyOpen)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-2 border ${showOnlyOpen
                                        ? 'bg-blue-50 border-blue-200 text-blue-600 shadow-sm'
                                        : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                                    }`}
                            >
                                <Clock size={16} className={showOnlyOpen ? 'text-blue-500' : 'text-slate-400'} />
                                Somente Abertos
                            </button>
                        )}

                        {typeFilter === 'PERMUTA' && (
                            <button
                                onClick={async () => {
                                    if (selectedIds.size === 0) {
                                        toastError('Selecione ao menos um registro para exportar.');
                                        return;
                                    }
                                    setIsExporting(true);
                                    try {
                                        const recordsToExport = filteredRecords.filter(r => selectedIds.has(r.id));
                                        await exportPermutasToPAF(
                                            recordsToExport,
                                            employees,
                                            shiftCycles,
                                            `PAF_PERMUTAS_${toLocalISOString(new Date()).split('-').slice(0, 2).join('_')}.xlsx`
                                        );
                                        success('Planilha PAF gerada com sucesso!');
                                        if (currentUser) {
                                            auditService.logUsability('CLICK', { id: currentUser.id, name: currentUser.name, sectorId: currentSector.id }, {
                                                feature: 'export_excel',
                                                screen: 'permutas_paf'
                                            });
                                        }
                                    } catch (e) {
                                        console.error(e);
                                        toastError('Erro ao gerar planilha.');
                                    } finally {
                                        setIsExporting(false);
                                    }
                                }}
                                disabled={isExporting || selectedIds.size === 0}
                                className={`px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-tight transition-all flex items-center gap-2 border shadow-sm active:scale-95 ${selectedIds.size > 0
                                        ? 'bg-emerald-600 border-emerald-500 text-white hover:bg-emerald-700'
                                        : 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed'
                                    }`}
                            >
                                {isExporting ? <div className="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin"></div> : <Download size={16} />}
                                Gerar PAF ({selectedIds.size})
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {/* List */}
            <div className="flex-1 p-4 relative min-h-0 overflow-hidden">
                {loading ? (
                    <div className="flex flex-col items-center justify-center h-full gap-4">
                        <div className="w-12 h-12 border-4 border-blue-600/20 border-t-blue-600 rounded-full animate-spin"></div>
                        <p className="text-slate-500 font-medium animate-pulse">Carregando registros...</p>
                    </div>
                ) : filteredRecords.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-full px-4 text-center">
                        <div className="w-20 h-20 bg-slate-100 rounded-full flex items-center justify-center text-slate-300 mb-6 border-4 border-white shadow-sm">
                            <ClipboardList size={40} />
                        </div>
                        <h3 className="text-lg font-bold text-slate-700 mb-2">Nenhum registro encontrado</h3>
                        <p className="text-slate-500 max-w-xs text-sm">Não há ocorrências cadastradas para o período e filtros selecionados.</p>
                        <button
                            onClick={() => { handleTabChange('PHTT'); setSearchTerm(''); setColumnFilters({}); setSortConfig(null); }}
                            className="mt-6 text-blue-600 font-bold text-sm hover:underline flex items-center gap-2"
                        >
                            Limpar todos os filtros
                        </button>
                    </div>
                ) : (
                    <div className="bg-white rounded-xl shadow-sm border border-slate-200 h-full flex flex-col overflow-hidden">
                        <div className="overflow-auto flex-1">
                            <table className="w-full text-left border-collapse table-fixed relative">
                                <thead className="sticky top-0 z-40 bg-slate-50 shadow-sm">
                                    <tr className="border-b border-slate-200">
                                        {typeFilter === 'PERMUTA' && (
                                            <th className="px-3 py-3 w-10 text-center sticky top-0 bg-inherit z-20">
                                                <input
                                                    type="checkbox"
                                                    className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                                    checked={filteredRecords.length > 0 && filteredRecords.every(r => selectedIds.has(r.id))}
                                                    onChange={(e) => {
                                                        const newSelected = new Set(selectedIds);
                                                        if (e.target.checked) {
                                                            filteredRecords.forEach(r => newSelected.add(r.id));
                                                        } else {
                                                            filteredRecords.forEach(r => newSelected.delete(r.id));
                                                        }
                                                        setSelectedIds(newSelected);
                                                    }}
                                                />
                                            </th>
                                        )}
                                        {typeFilter === 'RECENTES' ? (
                                            <>
                                                <HeaderCell label="Funcionário" sortKey="employee" sortConfig={sortConfig} onSort={setSortConfig} width="160px" />
                                                <HeaderCell label="Tipo de Evento" sortKey="type" sortConfig={sortConfig} onSort={setSortConfig} width="150px" />
                                                <HeaderCell label="Datas" sortKey="date" sortConfig={sortConfig} onSort={setSortConfig} width="150px" />
                                                <HeaderCell label="Detalhes" width="200px" sortConfig={sortConfig} onSort={setSortConfig} />
                                                <HeaderCell label="Inserção / Modificação" sortKey="audit" sortConfig={sortConfig} onSort={setSortConfig} width="180px" />
                                            </>
                                        ) : (typeFilter === 'REFORCO' || typeFilter === 'PERMUTA') ? (
                                            <>
                                                <HeaderCell label="Funcionário" sortKey="employee" sortConfig={sortConfig} onSort={setSortConfig} width="160px" />
                                                {typeFilter === 'PERMUTA' && (
                                                    <HeaderCell label="Registro" sortConfig={sortConfig} onSort={setSortConfig} width="110px" />
                                                )}
                                                {typeFilter === 'REFORCO' && (
                                                    <>
                                                        <HeaderCell
                                                            label="Origem"
                                                            sortKey="origin"
                                                            sortConfig={sortConfig}
                                                            onSort={setSortConfig}
                                                            width="90px"
                                                            filterValue={columnFilters.origin}
                                                            onFilterChange={(val) => setColumnFilters(f => ({ ...f, origin: val }))}
                                                            filterOptions={groupOptions}
                                                        />
                                                        <HeaderCell
                                                            label="Prior."
                                                            sortKey="priority"
                                                            sortConfig={sortConfig}
                                                            onSort={setSortConfig}
                                                            width="90px"
                                                            filterValue={columnFilters.priority}
                                                            onFilterChange={(val) => setColumnFilters(f => ({ ...f, priority: val }))}
                                                            filterOptions={groupOptions}
                                                        />
                                                    </>
                                                )}
                                                <HeaderCell label="Data / Dia" sortKey="date" sortConfig={sortConfig} onSort={setSortConfig} width="110px" />
                                                <HeaderCell
                                                    label="Turno"
                                                    sortKey="shift"
                                                    sortConfig={sortConfig}
                                                    onSort={setSortConfig}
                                                    width="110px"
                                                    filterValue={columnFilters.shift}
                                                    onFilterChange={(val) => setColumnFilters(f => ({ ...f, shift: val }))}
                                                    filterOptions={shiftOptions}
                                                />
                                                <HeaderCell
                                                    label={typeFilter === 'PERMUTA' ? 'Grupo' : "Grupo Ref."}
                                                    sortKey="group"
                                                    sortConfig={sortConfig}
                                                    onSort={setSortConfig}
                                                    width="120px"
                                                    filterValue={columnFilters.group}
                                                    onFilterChange={(val) => setColumnFilters(f => ({ ...f, group: val }))}
                                                    filterOptions={groupOptions}
                                                />
                                                {typeFilter === 'REFORCO' && (
                                                    <HeaderCell
                                                        label="Justificativa"
                                                        sortKey="justification"
                                                        sortConfig={sortConfig}
                                                        onSort={setSortConfig}
                                                        width="150px"
                                                        filterValue={columnFilters.justification}
                                                        onFilterChange={(val) => setColumnFilters(f => ({ ...f, justification: val }))}
                                                        filterOptions={justificationOptions}
                                                    />
                                                )}
                                                <HeaderCell label="Comentário" sortKey="comment" sortConfig={sortConfig} onSort={setSortConfig} width="150px" />
                                                {typeFilter === 'REFORCO' && (
                                                    <HeaderCell label="Nº" sortKey="count" sortConfig={sortConfig} onSort={setSortConfig} width="60px" textAlign="center" />
                                                )}
                                                <HeaderCell label="Inserção" sortKey="audit" sortConfig={sortConfig} onSort={setSortConfig} width="120px" />
                                            </>
                                        ) : (
                                            <>
                                                <HeaderCell label="Funcionário" sortKey="employee" sortConfig={sortConfig} onSort={setSortConfig} width="200px" />
                                                {!['PHTT', 'PHT', 'AUSENCIA', 'TREINAMENTO', 'CONHECIMENTO', 'ATRIBUICAO'].includes(typeFilter) && (
                                                    <HeaderCell label="Tipo / Ocorrência" sortKey="type" sortConfig={sortConfig} onSort={setSortConfig} width="150px" />
                                                )}
                                                <HeaderCell
                                                    label={
                                                        typeFilter === 'PHTT' || typeFilter === 'PHT' ? 'Destino' :
                                                            typeFilter === 'AUSENCIA' ? 'Motivo' :
                                                                typeFilter === 'ATRIBUICAO' ? 'ATRIBUIÇÃO' :
                                                                    ['TREINAMENTO', 'CONHECIMENTO'].includes(typeFilter) ? 'Posto' :
                                                                        'Valor / Grupo'
                                                    }
                                                    sortKey="value"
                                                    sortConfig={sortConfig}
                                                    onSort={setSortConfig}
                                                    width="150px"
                                                    filterValue={typeFilter === 'AUSENCIA' ? columnFilters.value : undefined}
                                                    onFilterChange={typeFilter === 'AUSENCIA' ? (val) => setColumnFilters(f => ({ ...f, value: val })) : undefined}
                                                    filterOptions={typeFilter === 'AUSENCIA' ? absenceReasonOptions : undefined}
                                                />
                                                <HeaderCell label="Período" sortKey="period" sortConfig={sortConfig} onSort={setSortConfig} width="180px" />
                                                {!['TREINAMENTO', 'CONHECIMENTO', 'ATRIBUICAO', 'REJEICAO'].includes(typeFilter) && (
                                                    <HeaderCell label="Impacto / Detalhes" sortConfig={sortConfig} onSort={setSortConfig} width="200px" />
                                                )}
                                                <HeaderCell label="Inserção" sortKey="audit" sortConfig={sortConfig} onSort={setSortConfig} width="120px" />
                                            </>
                                        )}
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {filteredRecords.map(rec => {
                                        const employee = employees.find(e => e.id === rec.employee_id);

                                        const renderEmployeeCell = () => (
                                            <div className="flex items-center gap-3 justify-start">
                                                <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 overflow-hidden shrink-0 shadow-sm flex items-center justify-center">
                                                    <User size={16} className="text-slate-400" />
                                                </div>
                                                <div className="flex flex-col min-w-0 mr-auto">
                                                    <button onClick={(e) => { e.stopPropagation(); if (rec.employee_id) onNavigateToProfile(rec.employee_id); }} className={`text-xs font-bold ${rec.employee_id ? 'text-slate-800 hover:text-blue-600' : 'text-slate-400'} truncate text-left transition-colors`}>
                                                        {employee?.shortName || 'Desconhecido'}
                                                    </button>
                                                </div>
                                                {canManageRecords && !rec.is_log && (
                                                    <button
                                                        onClick={(e) => { e.stopPropagation(); handleOpenEditModal(rec); }}
                                                        className="p-1.5 text-slate-300 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-all opacity-0 group-hover:opacity-100"
                                                    >
                                                        <Pencil size={14} />
                                                    </button>
                                                )}
                                                {canManageRecords && rec.is_log && rec.record_id && (
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            const actualRec = rawRecords.find(r => r.id === rec.record_id);
                                                            if (actualRec) {
                                                                handleOpenEditModal(actualRec);
                                                            } else {
                                                                // Se não estiver em rawRecords, talvez precisemos avisar que é apenas histórico
                                                                toastError('Este registro é histórico e não pode mais ser editado (pode ter sido excluído).');
                                                            }
                                                        }}
                                                        className="p-1.5 text-slate-300 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-all opacity-0 group-hover:opacity-100"
                                                    >
                                                        <Pencil size={14} />
                                                    </button>
                                                )}
                                            </div>
                                        );

                                        if (typeFilter === 'RECENTES') {
                                            const isUpdate = rec.action_type === 'RECORD_UPDATE';
                                            const typeConfig = RECORD_TYPES_MAP[rec.type] || RECORD_TYPES_MAP['PHTT'];

                                            return (
                                                <tr key={rec.id} className="transition-colors group hover:bg-slate-50">
                                                    <td className="px-4 py-4">{renderEmployeeCell()}</td>
                                                    <td className="px-4 py-4">
                                                        <div className="flex flex-col items-center gap-1">
                                                            <div className="flex items-center gap-2">
                                                                <span className="text-slate-600">
                                                                    {typeConfig.icon}
                                                                </span>
                                                                <span className="text-xs font-bold text-slate-700">{typeConfig.label}</span>
                                                            </div>
                                                            <span className={`text-[10px] font-black uppercase tracking-tighter px-1.5 py-0.5 rounded border ${isUpdate ? 'bg-blue-50 text-blue-600 border-blue-100' : 'bg-emerald-50 text-emerald-600 border-emerald-100'}`}>
                                                                {isUpdate ? 'Editado' : 'Criado'}
                                                            </span>
                                                        </div>
                                                    </td>
                                                    <td className="px-4 py-4 text-center">
                                                        {rec.start_date ? (
                                                            <div className="flex flex-col items-center">
                                                                <span className="text-xs font-bold text-slate-700">{formatDateRange(rec.start_date, rec.end_date)}</span>
                                                                <span className="text-[10px] text-slate-400 font-medium uppercase">{getWeekDay(rec.start_date)}</span>
                                                            </div>
                                                        ) : (
                                                            <span className="text-xs text-slate-400">-</span>
                                                        )}
                                                    </td>
                                                    <td className="px-4 py-4">
                                                        <div className="flex flex-col gap-1 items-center max-w-[200px] mx-auto">
                                                            <span className="text-xs font-bold text-slate-600 truncate w-full text-center" title={rec.value}>{rec.value}</span>
                                                            {rec.comment && (
                                                                <span className="text-[10px] text-slate-500 italic line-clamp-1 text-center" title={rec.comment}>
                                                                    "{rec.comment}"
                                                                </span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td className="px-4 py-4 text-center">
                                                        <div className="flex flex-col items-center gap-1">
                                                            <span className="text-xs font-bold text-slate-700">{resolveInserter(rec.audit_user_name)}</span>
                                                            <span className="text-[10px] text-slate-400 font-medium whitespace-nowrap">
                                                                {new Date(rec.created_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                                                            </span>
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        }

                                        if (typeFilter === 'REFORCO' || typeFilter === 'PERMUTA') {
                                            let details: any = {};
                                            try {
                                                details = typeof rec.details === 'string' ? JSON.parse(rec.details) : rec.details;
                                            } catch (e) { }

                                            const justification = justifications.find(j => j.id === details?.justification_id || j.reason === details?.justification_id);
                                            const justificationText = justification ? justification.reason : details?.justification_id;
                                            const audit = auditMap[rec.id];

                                            const auditDisplayName = resolveInserter(audit?.userName);

                                            const dateObj = new Date(rec.start_date + 'T00:00:00');
                                            const originGroup = employee ? getOriginalGroupOnDate(employee, dateObj) : '-';
                                            const priorityGroup = employee ? getOriginalGroupOnDate(employee, new Date()) : '-';

                                            let shiftName = details?.shiftName || details?.shiftId;
                                            if (!shiftName && details?.group && details.group !== '-') {
                                                shiftName = getShiftIdForGroupOnDate(dateObj, details.group, shiftCycles);
                                            }

                                            let shiftDisplayName = shiftName || '-';
                                            if (shiftName && shiftName !== '-') {
                                                const cycle = getShiftCycleAt(shiftCycles, dateObj);
                                                const sConf = cycle?.shiftsConfig.find(s => s.id === shiftName || s.name === shiftName);
                                                if (sConf) shiftDisplayName = sConf.name;
                                            }

                                            return (
                                                <tr
                                                    key={rec.id}
                                                    className={`transition-colors group ${selectedIds.has(rec.id) ? 'bg-blue-50/50' : ''} ${canManageRecords && (rec.type !== 'POSICAO_FIXA' || canManageFixedPosition) ? 'cursor-pointer hover:bg-slate-50' : 'hover:bg-slate-50/50'}`}
                                                    onClick={() => canManageRecords && (rec.type !== 'POSICAO_FIXA' || canManageFixedPosition) && handleOpenEditModal(rec)}
                                                >
                                                    {typeFilter === 'PERMUTA' && (
                                                        <td className="px-3 py-4 text-center" onClick={(e) => e.stopPropagation()}>
                                                            <input
                                                                type="checkbox"
                                                                className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                                                                checked={selectedIds.has(rec.id)}
                                                                onChange={() => {
                                                                    const newSelected = new Set(selectedIds);
                                                                    if (newSelected.has(rec.id)) newSelected.delete(rec.id);
                                                                    else newSelected.add(rec.id);
                                                                    setSelectedIds(newSelected);
                                                                }}
                                                            />
                                                        </td>
                                                    )}
                                                    <td className="px-4 py-4">{renderEmployeeCell()}</td>
                                                    {typeFilter === 'PERMUTA' && (
                                                        <td className="px-4 py-4 text-center">
                                                            <span
                                                                className={`text-[10px] font-black px-2 py-1 rounded border uppercase whitespace-nowrap ${rec.type === 'AUSENCIA'
                                                                    ? 'bg-rose-50 text-rose-700 border-rose-100'
                                                                    : 'bg-cyan-50 text-cyan-700 border-cyan-100'
                                                                    }`}
                                                            >
                                                                {rec.type === 'AUSENCIA' ? 'Ausência' : 'Permuta'}
                                                            </span>
                                                        </td>
                                                    )}
                                                    {typeFilter === 'REFORCO' && (
                                                        <>
                                                            <td className="px-4 py-4 text-center">
                                                                <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded border border-slate-200 uppercase whitespace-nowrap">{originGroup || '-'}</span>
                                                            </td>
                                                            <td className="px-4 py-4 text-center">
                                                                <span className="text-[10px] font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded border border-blue-100 uppercase whitespace-nowrap">{priorityGroup || '-'}</span>
                                                            </td>
                                                        </>
                                                    )}
                                                    <td className="px-4 py-4 text-center">
                                                        <div className="flex flex-col items-center">
                                                            <span className="text-xs font-bold text-slate-700 whitespace-nowrap">{new Date(rec.start_date + 'T00:00:00').toLocaleDateString('pt-BR')}</span>
                                                            <span className="text-[10px] text-slate-500 font-medium uppercase">{getWeekDay(rec.start_date)}</span>
                                                        </div>
                                                    </td>
                                                    <td className="px-4 py-4 text-center">
                                                        <span className={`text-[10px] font-black px-2 py-1 rounded border uppercase whitespace-nowrap ${shiftDisplayName.includes('NOITE') ? 'bg-indigo-50 text-indigo-700 border-indigo-100' : 'bg-amber-50 text-amber-700 border-amber-100'}`}>
                                                            {shiftDisplayName}
                                                        </span>
                                                    </td>
                                                    <td className="px-4 py-4 text-center">
                                                        <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-100 uppercase whitespace-nowrap">{getGroupName(details?.group || '-')}</span>
                                                    </td>
                                                    {typeFilter === 'REFORCO' && (
                                                        <td className="px-4 py-4 text-center">
                                                            {justificationText && (
                                                                <span className="text-[10px] font-black text-slate-700 uppercase tracking-tight leading-tight">{justificationText}</span>
                                                            )}
                                                        </td>
                                                    )}
                                                    <td className="px-4 py-4 text-center">
                                                        {rec.comment && (
                                                            <div className="flex items-start gap-1 p-1 bg-slate-50 rounded border border-slate-100 max-w-[150px] mx-auto">
                                                                <Info size={10} className="text-slate-300 mt-0.5 shrink-0" />
                                                                <span className="text-[10px] text-slate-500 italic leading-tight line-clamp-2">{rec.comment}</span>
                                                            </div>
                                                        )}
                                                    </td>
                                                    {typeFilter === 'REFORCO' && (
                                                        <td className="px-4 py-4 text-center">
                                                            <span className="text-xs font-black text-slate-600 bg-slate-100 w-7 h-7 flex items-center justify-center rounded-full mx-auto">{getReinforcementNumberInMonth(rec.employee_id, rec.start_date, rec.id)}</span>
                                                        </td>
                                                    )}
                                                    <td className="px-4 py-4 text-center">
                                                        <div className="flex flex-col items-center min-w-0">
                                                            <span className="text-[10px] font-bold text-slate-700 truncate" title={auditDisplayName}>{auditDisplayName}</span>
                                                            <span className="text-[9px] text-slate-400 font-medium whitespace-nowrap">{audit?.createdAt ? new Date(audit.createdAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-'}</span>
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        }

                                        const typeConfig = RECORD_TYPES_MAP[rec.type] || { label: rec.type, icon: <FileText size={16} />, color: 'slate' };

                                        const audit = auditMap[rec.id];
                                        const auditDisplayName = resolveInserter(audit?.userName);

                                        return (
                                            <tr
                                                key={rec.id}
                                                className={`transition-colors group ${canManageRecords && (rec.type !== 'POSICAO_FIXA' || canManageFixedPosition) ? 'cursor-pointer hover:bg-slate-50' : 'hover:bg-slate-50/50'}`}
                                                onClick={() => canManageRecords && (rec.type !== 'POSICAO_FIXA' || canManageFixedPosition) && handleOpenEditModal(rec)}
                                            >
                                                <td className="px-4 py-4">{renderEmployeeCell()}</td>
                                                {!['PHTT', 'PHT', 'AUSENCIA', 'TREINAMENTO', 'CONHECIMENTO', 'ATRIBUICAO'].includes(typeFilter) && (
                                                    <td className="px-4 py-4 text-center">
                                                        <div className="flex items-center gap-2 justify-center">
                                                            <div className={`p-1.5 rounded-md bg-${typeConfig.color}-100 text-${typeConfig.color}-600`}>
                                                                {typeConfig.icon}
                                                            </div>
                                                            <span className={`text-[11px] font-black uppercase text-${typeConfig.color}-700 tracking-wide`}>
                                                                {typeConfig.label}
                                                            </span>
                                                        </div>
                                                    </td>
                                                )}
                                                <td className="px-4 py-4 text-sm font-medium text-slate-600 text-center">
                                                    {(rec.type === 'PHTT' || rec.type === 'PHT') ? getGroupName(rec.value) : rec.value}
                                                </td>
                                                <td className="px-4 py-4 text-center">
                                                    <div className="flex flex-col gap-0.5 items-center">
                                                        <span className="text-xs font-bold text-slate-700">
                                                            {formatDateRange(rec.start_date, rec.end_date, ['AUSENCIA', 'TREINAMENTO', 'CONHECIMENTO', 'ATRIBUICAO', 'PHT', 'PHTT'].includes(typeFilter))}
                                                        </span>
                                                        {!rec.end_date && <span className="text-[10px] text-rose-500 font-black uppercase flex items-center gap-1"><AlertCircle size={10} /> Em Aberto</span>}
                                                    </div>
                                                </td>
                                                {!['TREINAMENTO', 'CONHECIMENTO', 'ATRIBUICAO', 'REJEICAO'].includes(typeFilter) && (
                                                    <td className="px-4 py-4 text-center">
                                                        <div className="flex flex-col gap-1 items-center">
                                                            {renderImpactBadge(rec)}
                                                            {rec.comment && (
                                                                <div className="flex items-start gap-1.5 mt-1 p-2 bg-slate-50 rounded border border-slate-100 max-w-[200px] mx-auto">
                                                                    <Info size={12} className="text-slate-400 mt-0.5 shrink-0" />
                                                                    <p className="text-[11px] text-slate-500 italic line-clamp-2 leading-tight text-left">{rec.comment}</p>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </td>
                                                )}
                                                <td className="px-4 py-4 text-center">
                                                    <div className="flex flex-col items-center min-w-0">
                                                        <span className="text-[10px] font-bold text-slate-700 truncate" title={auditDisplayName}>{auditDisplayName}</span>
                                                        <span className="text-[9px] text-slate-400 font-medium whitespace-nowrap">{audit?.createdAt ? new Date(audit.createdAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-'}</span>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
            </div>

            {/* Modal de Gerenciamento de Registro (Exclusão) */}
            {isModalOpen && editingRecord && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm transition-all animate-in fade-in duration-200"
                    onClick={() => setIsModalOpen(false)}
                >
                    <div
                        className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden border border-slate-200 animate-in zoom-in-95 duration-200"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Header do Modal */}
                        <div className="bg-slate-50 border-b border-slate-200 px-6 py-4 flex items-center justify-between">
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-blue-100 text-blue-600 rounded-lg">
                                    <Pencil size={20} />
                                </div>
                                <div>
                                    <h3 className="text-sm font-bold text-slate-900">
                                        {editType === 'ATRIBUICAO' ? 'Editar ATRIBUICAO' : 'Editar Registro'}
                                    </h3>
                                    <p className="text-[10px] text-slate-500 font-medium uppercase tracking-wider">Gestão de histórico do funcionário</p>
                                </div>
                            </div>
                            <button
                                onClick={() => setIsModalOpen(false)}
                                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-full transition-colors"
                            >
                                <X size={20} />
                            </button>
                        </div>

                        {/* Conteúdo do Modal */}
                        <div className="p-6 space-y-6 max-h-[70vh] overflow-y-auto">
                            {/* Resumo do Funcionário */}
                            <div className="flex items-center gap-4 p-4 bg-slate-50 rounded-2xl border border-slate-100">
                                <div className="w-12 h-12 rounded-full bg-white border border-slate-200 flex items-center justify-center overflow-hidden shrink-0 shadow-sm">
                                    {employees.find(e => e.id === editingRecord.employee_id)?.photoUrl ? (
                                        <img
                                            src={employees.find(e => e.id === editingRecord.employee_id)?.photoUrl}
                                            alt="Photo"
                                            className="w-full h-full object-cover"
                                        />
                                    ) : (
                                        <User size={24} className="text-slate-400" />
                                    )}
                                </div>
                                <div>
                                    <p className="text-sm font-bold text-slate-900 leading-tight">
                                        {employees.find(e => e.id === editingRecord.employee_id)?.name || 'Funcionário'}
                                    </p>
                                    <div className="flex items-center gap-2 mt-1">
                                        <div className={`px-2 py-0.5 rounded text-[10px] font-black uppercase bg-blue-100 text-blue-700`}>
                                            {editType}
                                        </div>
                                        <span className="text-[10px] text-slate-400 font-medium tracking-tight">Setor: {currentSector.name}</span>
                                    </div>
                                </div>
                            </div>

                            {/* Formulário Unificado */}
                            <div className="space-y-5">
                                {editType === 'ATRIBUICAO' ? (
                                    <>
                                        {/* VALOR */}
                                        <div className="space-y-1.5">
                                            <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 ml-1">
                                                VALOR
                                            </label>
                                            <select
                                                value={editValue}
                                                onChange={(e) => setEditValue(e.target.value)}
                                                className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                            >
                                                <option value="">Selecione a Atribuição</option>
                                                {assignmentTypes
                                                    .filter(a => isRoleSuperiorOrEqual(currentUser?.role || UserRole.EMPREGADO, a.creationRole as UserRole))
                                                    .map(a => <option key={a.id} value={a.name}>{a.name}</option>)
                                                }
                                            </select>
                                        </div>

                                        {/* Período */}
                                        <div className="grid grid-cols-2 gap-4">
                                            <div className="space-y-1.5">
                                                <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 ml-1">
                                                    <Calendar size={13} className="text-blue-500" /> Data Início
                                                </label>
                                                <input
                                                    type="date"
                                                    value={editStartDate}
                                                    onChange={(e) => setEditStartDate(e.target.value)}
                                                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                                />
                                            </div>
                                            <div className="space-y-1.5">
                                                <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 ml-1">
                                                    <CalendarDays size={13} className="text-slate-400" /> Data Fim (Opcional)
                                                </label>
                                                <input
                                                    type="date"
                                                    value={editEndDate}
                                                    onChange={(e) => setEditEndDate(e.target.value)}
                                                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                                />
                                            </div>
                                        </div>

                                        {/* Observações */}
                                        <div className="space-y-1.5">
                                            <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 ml-1">
                                                OBSERVAÇÃO / COMENTÁRIO (MÁX 200)
                                            </label>
                                            <textarea
                                                value={editComment}
                                                onChange={(e) => setEditComment(e.target.value)}
                                                maxLength={200}
                                                rows={3}
                                                placeholder="Informações adicionais..."
                                                className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none resize-none shadow-sm"
                                            />
                                        </div>
                                    </>
                                ) : editType === 'PERMUTA' ? (
                                    <>
                                        {/* MODO */}
                                        <div className="space-y-1.5">
                                            <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 ml-1">
                                                MODO
                                            </label>
                                            <select
                                                value={editType}
                                                onChange={(e) => setEditType(e.target.value)}
                                                className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-slate-700 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                            >
                                                <option value="PERMUTA">PERMUTA</option>
                                                <option value="REFORCO">REFORCO</option>
                                            </select>
                                        </div>

                                        {/* GRUPO / ADM ALVO */}
                                        <div className="space-y-1.5">
                                            <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 ml-1">
                                                GRUPO / ADM ALVO
                                            </label>
                                            <select
                                                value={editValue}
                                                onChange={(e) => setEditValue(e.target.value)}
                                                className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                            >
                                                <option value="">Selecione...</option>
                                                {shiftGroups.map(g => (
                                                    <option key={g.code} value={g.code}>{g.name} ({g.code})</option>
                                                ))}
                                                <option value="ADM">ADMINISTRATIVO</option>
                                            </select>
                                        </div>

                                        {/* DURAÇÃO (HORAS) */}
                                        <div className="space-y-1.5">
                                            <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 ml-1">
                                                DURAÇÃO (HORAS)
                                            </label>
                                            <input
                                                type="number"
                                                min="1"
                                                max="24"
                                                value={editDuration || ''}
                                                onChange={(e) => setEditDuration(parseInt(e.target.value) || 0)}
                                                className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                                placeholder="Horas..."
                                            />
                                        </div>

                                        {/* DATA */}
                                        <div className="space-y-1.5">
                                            <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 ml-1">
                                                DATA
                                            </label>
                                            <input
                                                type="date"
                                                value={editStartDate}
                                                onChange={(e) => setEditStartDate(e.target.value)}
                                                className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                            />
                                        </div>

                                        {/* Comentário */}
                                        <div className="space-y-1.5">
                                            <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 ml-1">
                                                OBSERVAÇÃO / COMENTÁRIO (MÁX 200)
                                            </label>
                                            <textarea
                                                value={editComment}
                                                onChange={(e) => setEditComment(e.target.value)}
                                                maxLength={200}
                                                rows={3}
                                                placeholder="Detalhes adicionais sobre este registro..."
                                                className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none resize-none shadow-sm"
                                            />
                                        </div>
                                    </>
                                ) : (
                                    <>
                                        {/* Tipo e Valor principal */}
                                        <div className="grid grid-cols-2 gap-4">
                                            <div className="space-y-1.5">
                                                <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 ml-1">
                                                    <FileText size={13} className="text-blue-500" /> Tipo do Registro
                                                </label>
                                                <select
                                                    value={editType}
                                                    onChange={(e) => setEditType(e.target.value)}
                                                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                                >
                                                    {Object.entries(RECORD_TYPES_MAP).map(([key, config]) => (
                                                        <option key={key} value={key}>{config.label}</option>
                                                    ))}
                                                </select>
                                            </div>

                                            <div className="space-y-1.5">
                                                <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 ml-1">
                                                    {editType === 'REFORCO' ? <Scale size={13} className="text-blue-500" /> : <Key size={13} className="text-blue-500" />}
                                                    {editType === 'REFORCO' ? 'Justificativa' :
                                                        editType === 'PHTT' ? 'Destino / Grupo' :
                                                            editType === 'AUSENCIA' ? 'Motivo' :
                                                                editType === 'TREINAMENTO' ? 'Posto de Treinamento' :
                                                                    'Valor / Grupo'}
                                                </label>

                                                {editType === 'REFORCO' ? (
                                                    <select
                                                        value={editJustificationId}
                                                        onChange={(e) => {
                                                            const val = e.target.value;
                                                            setEditJustificationId(val);
                                                            const j = justifications.find(just => just.id === val);
                                                            if (j) setEditValue(j.reason);
                                                        }}
                                                        className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                                    >
                                                        <option value="">Selecione...</option>
                                                        {justifications.map(j => (
                                                            <option key={j.id} value={j.id}>{j.reason}</option>
                                                        ))}
                                                    </select>
                                                ) : (editType === 'PHTT' || editType === 'PHT') ? (
                                                    <select
                                                        value={editValue}
                                                        onChange={(e) => setEditValue(e.target.value)}
                                                        className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                                    >
                                                        <option value="">Selecione o grupo...</option>
                                                        {shiftGroups.map(g => (
                                                            <option key={g.code} value={g.code}>{g.name} ({g.code})</option>
                                                        ))}
                                                        <option value="ADM">ADMINISTRATIVO</option>
                                                    </select>
                                                ) : editType === 'ATRIBUICAO' ? (
                                                    <select
                                                        value={editValue}
                                                        onChange={(e) => setEditValue(e.target.value)}
                                                        className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                                    >
                                                        <option value="">Selecione...</option>
                                                        {assignmentTypes
                                                            .filter(a => !currentUser || isRoleSuperiorOrEqual(currentUser.role, a.creationRole as UserRole))
                                                            .map(a => (
                                                                <option key={a.id} value={a.name}>{a.name}</option>
                                                            ))
                                                        }
                                                    </select>
                                                ) : editType === 'TREINAMENTO' ? (
                                                    <select
                                                        className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                                        value={editTrainingStationId}
                                                        onChange={e => {
                                                            const stationId = e.target.value;
                                                            setEditTrainingStationId(stationId);
                                                            const station = workStations.find(s => s.id === stationId);
                                                            setEditValue(station ? station.name : stationId);
                                                            if (station) setEditTotalHours(station.trainingDurationHours || 0);
                                                        }}
                                                    >
                                                        <option value="">Selecione o Posto...</option>
                                                        {workStations
                                                            .filter(s => (s.trainingDurationHours ?? 0) > 0)
                                                            .sort((a, b) => a.name.localeCompare(b.name))
                                                            .map(s => <option key={s.id} value={s.id}>{s.name}</option>)
                                                        }
                                                    </select>
                                                ) : editType === 'POSICAO_FIXA' ? (
                                                    <select
                                                        value={editValue}
                                                        onChange={(e) => setEditValue(e.target.value)}
                                                        className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                                    >
                                                        <option value="">Selecione o Posto Fixo...</option>
                                                        <option value="EXTRAS">EXTRA</option>
                                                        {workStations
                                                            .filter(s => !s.id.startsWith('SYSTEM_'))
                                                            .sort((a, b) => a.name.localeCompare(b.name))
                                                            .map(s => <option key={s.id} value={s.name}>{s.name}</option>)
                                                        }
                                                    </select>
                                                ) : (
                                                    <input
                                                        type="text"
                                                        value={editValue}
                                                        onChange={(e) => setEditValue(e.target.value)}
                                                        className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                                        placeholder="Digite o valor..."
                                                    />
                                                )}
                                            </div>
                                        </div>

                                        {/* TREINAMENTO: Detalhes em largura total */}
                                        {editType === 'TREINAMENTO' && editTrainingStationId && (() => {
                                            const s = workStations.find(ws => ws.id === editTrainingStationId);
                                            if (s && s.trainingDurationHours) {
                                                return (
                                                    <div className="bg-indigo-50/50 p-4 rounded-xl border border-indigo-100 animate-in fade-in slide-in-from-top-2 duration-300 shadow-sm">
                                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                                                            <div className="space-y-1.5 overflow-hidden">
                                                                <label className="text-[10px] font-black uppercase text-indigo-400 tracking-wider flex items-center gap-1.5 ml-1">
                                                                    <BookOpen size={13} /> Carga Total (Técnica)
                                                                </label>
                                                                <div className="relative">
                                                                    <input
                                                                        type="number"
                                                                        min="1"
                                                                        max={s.trainingDurationHours}
                                                                        className="w-full px-4 py-2.5 bg-white border border-indigo-200 rounded-xl text-sm font-black text-indigo-700 focus:ring-2 focus:ring-indigo-500 transition-all outline-none shadow-sm"
                                                                        value={editTotalHours || s.trainingDurationHours}
                                                                        onChange={e => setEditTotalHours(Math.max(1, Number(e.target.value)))}
                                                                    />
                                                                </div>
                                                                <p className="text-[9px] text-indigo-300 font-medium italic mt-1 ml-1">
                                                                    * Ajuste se o padrão do posto ({s.trainingDurationHours}h) for diferente para este empregado.
                                                                </p>
                                                            </div>

                                                            <div className="space-y-1.5">
                                                                <label className="text-[10px] font-black uppercase text-indigo-600 tracking-wider flex items-center gap-1.5 ml-1">
                                                                    <Clock3 size={13} /> Horas Iniciais (Opcional)
                                                                </label>
                                                                <input
                                                                    type="number"
                                                                    className="w-full px-4 py-2.5 bg-white border border-indigo-200 rounded-xl text-sm font-bold text-indigo-700 focus:ring-2 focus:ring-indigo-500 transition-all outline-none shadow-sm"
                                                                    value={editInitialHours || ''}
                                                                    onChange={e => setEditInitialHours(Number(e.target.value))}
                                                                    min={0}
                                                                    max={editTotalHours || s.trainingDurationHours}
                                                                    placeholder="0"
                                                                />
                                                                <p className="text-[9px] text-indigo-400 font-medium italic leading-tight ml-1">
                                                                    * Horas já realizadas (importação de planilhas).
                                                                </p>
                                                            </div>
                                                        </div>
                                                    </div>
                                                );
                                            }
                                            return null;
                                        })()}

                                        {(['PHT', 'PHTT', 'REFORCO'].includes(editType)) && (editValue === 'ADM') && (
                                            <div className="space-y-1.5 animate-in slide-in-from-top-2 duration-200">
                                                <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 ml-1">
                                                    Posto ADM / Extra
                                                </label>
                                                <select
                                                    value={editAdmStationId}
                                                    onChange={(e) => setEditAdmStationId(e.target.value)}
                                                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                                >
                                                    <option value="">Selecione...</option>
                                                    <option value="EXTRA">EXTRA / COBERTURA</option>
                                                    {adminStations.map(s => (
                                                        <option key={s.id} value={s.name}>{s.name}</option>
                                                    ))}
                                                </select>
                                            </div>
                                        )}

                                        {/* Campos específicos para PHTT */}
                                        {editType === 'PHTT' && (
                                            <div className="space-y-4 animate-in slide-in-from-top-2 duration-200">
                                                <div className="p-3 bg-blue-50/50 rounded-xl border border-blue-100 flex flex-col gap-3">
                                                    <div className="space-y-1.5">
                                                        <label className="text-[10px] font-black uppercase text-blue-600/70 tracking-wider flex items-center gap-1.5 ml-1">
                                                            Impacto no Saldo
                                                        </label>
                                                        <select
                                                            value={phttSaldoMode}
                                                            onChange={(e) => setPhttSaldoMode(e.target.value as any)}
                                                            className="w-full px-4 py-2 bg-white border border-blue-200 rounded-lg text-sm font-bold text-blue-900 focus:ring-2 focus:ring-blue-500/20 outline-none cursor-pointer"
                                                        >
                                                            <option value="SALDO_AF" title="Para alterações de grupo com registro no CSP">CONSIDERAR SALDO AF</option>
                                                            <option value="BANK_HOURS" title="Para alterações de grupo sem registro no CSP">CONSIDERAR BANCO DE HORAS</option>
                                                        </select>
                                                    </div>

                                                    {phttSaldoMode !== 'NONE' && (
                                                        <div className="flex items-center justify-between px-3 py-2 bg-white border border-blue-100 rounded-lg">
                                                            <span className="text-[10px] font-black uppercase text-slate-500">
                                                                {phttSaldoMode === 'SALDO_AF' ? 'Impacto Estimado:' : 'Horas Estimadas:'}
                                                            </span>
                                                            <span className={`text-sm font-black ${calculatedSaldo >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                                                                {calculatedSaldo > 0 ? `+${calculatedSaldo.toFixed(1)}` : calculatedSaldo.toFixed(1)} {phttSaldoMode === 'SALDO_AF' ? 'd' : 'h'}
                                                            </span>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        )}

                                        {/* Se Personalizado ou se quiser editar o valor do reforço na mão */}
                                        {editType === 'REFORCO' && (
                                            <div className="grid grid-cols-1 gap-4 animate-in slide-in-from-top-2 duration-200">
                                                <div className="space-y-1.5">
                                                    <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 ml-1">
                                                        <Clock size={13} className="text-blue-500" /> Duração (Horas)
                                                    </label>
                                                    <input
                                                        type="number"
                                                        min="1"
                                                        max="24"
                                                        value={editDuration || ''}
                                                        onChange={(e) => setEditDuration(parseInt(e.target.value) || 0)}
                                                        className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                                        placeholder="Horas..."
                                                    />
                                                </div>
                                            </div>
                                        )}

                                        {/* Período */}
                                        <div className="grid grid-cols-2 gap-4">
                                            <div className={`space-y-1.5 ${editType === 'REFORCO' ? 'col-span-2' : ''}`}>
                                                <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 ml-1">
                                                    <Calendar size={13} className="text-blue-500" /> {editType === 'REFORCO' ? 'Data' : 'Data Início'}
                                                </label>
                                                <input
                                                    type="date"
                                                    value={editStartDate}
                                                    onChange={(e) => setEditStartDate(e.target.value)}
                                                    onBlur={() => {
                                                        if (editEndDate && editStartDate > editEndDate) {
                                                            setEditEndDate(editStartDate);
                                                        }
                                                    }}
                                                    className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                                />
                                            </div>
                                            {editType !== 'REFORCO' && (
                                                <div className="space-y-1.5">
                                                    <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 ml-1">
                                                        <CalendarDays size={13} className="text-slate-400" /> Data Fim {['PHTT', 'POSICAO_FIXA'].includes(editType) ? '(Obrigatório)' : ''}
                                                    </label>
                                                    <input
                                                        type="date"
                                                        value={editEndDate}
                                                        onChange={(e) => setEditEndDate(e.target.value)}
                                                        onBlur={() => {
                                                            if (editEndDate && editEndDate < editStartDate) {
                                                                setEditStartDate(editEndDate);
                                                            }
                                                        }}
                                                        className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none"
                                                    />
                                                </div>
                                            )}
                                        </div>

                                        {/* Observações */}
                                        <div className="space-y-1.5">
                                            <label className="text-[10px] font-black uppercase text-slate-500 tracking-wider flex items-center gap-1.5 ml-1">
                                                <MessageSquare size={13} className="text-blue-500" /> Comentário
                                            </label>
                                            <textarea
                                                value={editComment}
                                                onChange={(e) => setEditComment(e.target.value)}
                                                rows={3}
                                                placeholder="Detalhes adicionais sobre este registro..."
                                                className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all outline-none resize-none shadow-sm"
                                            />
                                        </div>
                                    </>
                                )}
                            </div>
                        </div>

                        {/* Footer do Modal */}
                        <div className="bg-slate-50 border-t border-slate-200 px-6 py-5 flex items-center justify-between gap-4">
                            <button
                                onClick={async () => {
                                    const ok = await confirm({
                                        title: 'Excluir Registro',
                                        message: 'Tem certeza que deseja excluir permanentemente este registro? Esta ação é irreversível.',
                                        isDanger: true,
                                        confirmLabel: 'EXCLUIR',
                                        cancelLabel: 'CANCELAR'
                                    });
                                    if (ok) {
                                        handleDeleteRecord(editingRecord);
                                    }
                                }}
                                className="px-4 py-2.5 text-rose-600 hover:text-rose-700 hover:bg-rose-50 text-[11px] font-black uppercase tracking-wider rounded-xl transition-all flex items-center gap-2 group-hover:scale-105"
                                disabled={isSaving}
                            >
                                <Trash2 size={16} className="transition-transform group-hover:rotate-12" />
                                Excluir
                            </button>

                            <div className="flex items-center gap-3">
                                <button
                                    onClick={() => setIsModalOpen(false)}
                                    className="px-6 py-2.5 text-slate-500 hover:text-slate-700 text-xs font-bold transition-colors"
                                    disabled={isSaving}
                                >
                                    Cancelar
                                </button>
                                <button
                                    onClick={handleUpdateRecord}
                                    disabled={isSaving}
                                    className="px-8 py-2.5 bg-blue-600 text-white text-xs font-bold rounded-xl hover:bg-blue-700 shadow-lg shadow-blue-200 transition-all flex items-center gap-2 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {isSaving ? (
                                        <>
                                            <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                                            Salvando...
                                        </>
                                    ) : (
                                        <>
                                            <Check size={16} />
                                            Salvar Alterações
                                        </>
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Footer Info */}
            <div className="bg-white border-t border-slate-200 px-6 py-3 flex items-center shadow-inner">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-widest">
                    {filteredRecords.length} Ocorrência(s) encontrada(s)
                </span>
            </div>
        </div>
    );
};

export default RecordsView;
