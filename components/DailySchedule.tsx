import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import EmployeeAvatar from './EmployeeAvatar';
import { Clock, Plus, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, RotateCcw, Trash2, Copy, ClipboardPaste, Loader2, Wand2, Info, Calendar, Menu, HardHat, BarChart2, BarChart3, List, CalendarDays, Cake, X, RefreshCw, Lock, Unlock, CalendarRange, ArrowLeftRight, ListOrdered, History, AlertTriangle, MessageSquarePlus, MessageSquare, Camera, Search, LayoutGrid, CornerUpLeft, ShieldAlert } from 'lucide-react';
import FeedbackModal from './FeedbackModal';
import FeedbackAdminModal from './FeedbackAdminModal';
import { feedbackService } from '../services/FeedbackService';
import { DailyAllocation, WorkStation, WorkStationWithConfig, Employee, ShiftConfig, ShiftCycle, GeneralSettings, ShiftGroupConfig, AbsenceType, AssignmentType, SectorUser, UserRole, EmployeeRecord, Group, WorkStationConfig, User, ReinforcementJustification, MaintenanceStop, StopAllocation, Sector, AllocationUpdateOptions, UsageFeature, ProficiencyLevel, ShiftSwapRequest } from '../types';
import { toLocalISOString, getBrazilianHoliday, isNonWorkingDay, isDateInRange, getTodayLocal } from '../utils/dateUtils';
import { alocacoesNovas, carimbarAutorizacao, chaveTurnoPessoa, encontrarAlocacoesQueGeramIntersticio, encontrarAlocacoesQueGeramSetimoDia, TipoAutorizacao } from '../utils/laborCompliance';
import { slugify } from '../utils/stringUtils';
import { parseRecordDetails } from '../utils/jsonUtils';
import {
    calculateShiftGroup,
    isEmployeeAvailableForGroup,
    getExperienceYears,
    getEmployeeStatusOnDate,
    getEffectiveGroupOnDate,
    getOriginalGroupOnDate,
    calculateConsecutiveStreak,
    isIntervalGreaterThan11Hours,
    isGroupBlockedByAdjacentShift,
    getUsefulReinforcementSkills,
    isEmployeeAbsentOnDate,
    getShiftIdForGroupOnDate,
    isStationExclusivelyInexperienced,
    isEmployeeExperiencedAtStation,
    hasPriorityTraining,
    getPhttVigente,
    getPhtVigente,
    getReforcosNoTurno,
    calculateMonthReinforcementHours
} from '../utils/scheduleUtils';
import { isEmployeeDesligadoOnDate } from '../utils/scheduleUtils';
import { getShiftCycleAt } from '../utils/shiftConfigUtils';
import { encontrarTurnoDeVolta } from '../utils/permutaCasada';
import { getActiveShiftWindows } from '../utils/routeAlertUtils';
import { escolherTurnoInicial, idDoTurno, resolverTurnoNaData, turnoVizinho } from '../utils/mobileShiftUtils';
import { autoAllocateShift } from '../utils/autoAllocation';
import { mesDe, montarInicializacaoMensal } from '../utils/inicializacaoMensal';
import { calculateReinforcementNeeds, CoberturaInterna, descreverCoberturaInterna, textoCoberturaInterna } from '../utils/reinforcementUtils';
import { validateStationKnowledgeRequirement, isTeamExclusivelyInexperiencedAfterChange } from '../utils/validationUtils';
import { getProficiencyLevel, PROFICIENCY_INFO } from '../utils/proficiency';
import {
    DragSource,
    DragTarget,
    DisplacedOutcome,
    isSameShift,
    isNoOpDrop,
    canReciprocate,
    buildDragAllocations,
} from '../utils/dragAllocation';
import { calculateTrainingProgress } from '../utils/trainingUtils';
import { hasPermission, Permission } from '../utils/permissions';
import { supabase } from '../supabase';
import EmployeeTooltip from './EmployeeTooltip';
import AllocationModal from './AllocationModal';
import EmployeeHistoryModal from './EmployeeHistoryModal';
import VagasReforcoPostos from './VagasReforcoPostos';
import BotaoVagasObrigatorias from './BotaoVagasObrigatorias';
import { useSoVagasObrigatorias } from '../hooks/useSoVagasObrigatorias';
import { useMostrarProficienciaNaEscala } from '../hooks/useMostrarProficienciaNaEscala';
import EmployeeSearchModal from './EmployeeSearchModal';
import { SYSTEM_IDS, getSectorSystemIds } from '../data';
import { useActiveEmployees } from '../hooks/useActiveEmployees';
import { useConfirm } from './ConfirmProvider';
import { useToast } from './ToastProvider';
import ShiftHistoryModal from './ShiftHistoryModal';
import { stopService } from '../services/StopService';
import ConsecutiveDaysIndicator from './ConsecutiveDaysIndicator';
import TrocaPostoAdmModal from './TrocaPostoAdmModal';
import { logger } from '../utils/logger';
import ReinforcementPropagandaModal from './ReinforcementPropagandaModal';
import ShiftSwapApprovalModal from './ShiftSwapApprovalModal';
import ReinforcementApplicationsModal, { AvaliacaoCandidato, VagaComCandidatos } from './ReinforcementApplicationsModal';
import { EMOJI_CANDIDATURA } from './ReinforcementApplicationSelfPanel';
import { consumirPedidoDeAbertura, useReinforcementApplicationMutations, useReinforcementApplications } from '../hooks/useReinforcementApplications';
import { useAllocationsInRange } from '../hooks/useAllocationsInRange';
import { CandidaturaOrdenada, ContextoCandidatura, candidaturasPorVaga, chaveVaga, faixaDaCandidatura, exigeLiberacao, justificativaPadrao, modoCandidatura, motivoDeInelegibilidade, ordinal, postosParaRpc, postosQueAssume } from '../utils/candidaturaReforco';
import LaborComplianceAlert from './LaborComplianceAlert';
import { useShiftSwapMutations, useShiftSwapRequests } from '../hooks/useShiftSwapRequests';
import { useQueryClient } from '@tanstack/react-query';
import { ALLOCATIONS_QUERY_KEY } from '../hooks/useAllocations';
import { ALLOCATIONS_RANGE_QUERY_KEY } from '../hooks/useAllocationsInRange';
import { EMPLOYEES_QUERY_KEY } from '../hooks/useEmployees';
import { isExpirado, isPendente } from '../utils/shiftSwapUtils';
import { pushService } from '../services/PushService';
import { auditService } from '../services/AuditService';
import { View, VIEW_SLUGS } from '../utils/viewSlugs';
import MonthlyOverviewModal from './MonthlyOverviewModal';

interface DailyScheduleProps {
    allocations: DailyAllocation[];
    onUpdateAllocations: (allocations: DailyAllocation[], options?: AllocationUpdateOptions) => void | Promise<boolean | void>;
    workStations: WorkStationWithConfig[];
    adminStations: WorkStationWithConfig[];
    workStationConfigs?: WorkStationConfig[];
    employees: Employee[];
    onUpdateEmployees: (employees: Employee[], deactivationDateStr?: string, useFullReload?: boolean, reason?: string, skipBroadcast?: boolean) => void | Promise<void>;
    shifts: ShiftConfig[];
    shiftCycles: ShiftCycle[];
    generalSettings: GeneralSettings;
    shiftGroups: ShiftGroupConfig[];
    absenceTypes: AbsenceType[];
    assignmentTypes: AssignmentType[];
    onDateRangeUpdate?: (newAnchorDate: Date) => void;
    // NEW PROP: Allow parent to set initial date on mount
    initialDate?: Date;
    onNavigateToStopSchedule?: () => void;
    onNavigateToReinforcementList?: (group?: string) => void;
    /** Abre o painel de Conformidade Trabalhista (usado pelo app offline). */
    onNavigateToLaborCompliance?: () => void;
    onNavigateToProfile?: (employeeId: string) => void;
    onOpenReport?: (employeeId: string) => void;
    currentUser: SectorUser;
    onUpdateGeneralSettings: (settings: GeneralSettings) => void;
    onOpenSidebar?: () => void;
    sectorId: string;
    stopAllocations: StopAllocation[];
    maintenanceStops?: MaintenanceStop[];
    sectorChannelRef: React.MutableRefObject<any>;
    isFetching?: boolean;
    reinforcementJustifications: ReinforcementJustification[];
    currentSector?: Sector;
    onTopBarAction?: (action: string) => void;
    /** Esconde o botão de Feedback (app offline não tem o serviço). */
    hideFeedback?: boolean;
}

/** Preferência deste aparelho: no celular, ver todos os turnos lado a lado em vez de um por vez. */
const VER_TODOS_TURNOS_KEY = 'dailySchedule_verTodosTurnos';

type EmojiItem = { emoji: string; title: string; className?: string };

// Treinamento prioritário: círculo amarelo atrás do 🎓, só no ícone. Substitui a
// borda laranja na célula, que se confundia com a de dois inexperientes juntos.
const EMOJI_TREINAMENTO_PRIORITARIO = 'bg-amber-200 rounded-full px-0.5 ring-1 ring-amber-400';

// Linhas que montam os emojis como texto ("💰 ⚡ 🎓 ") — Disponíveis, postos ADM,
// Treinamento ADM por PHTT — passam por aqui para o 🎓 receber o mesmo destaque.
const emojiItemsDoTexto = (texto: string, treinamentoPrioritario: boolean): EmojiItem[] =>
    texto.split(/\s+/).filter(Boolean).map(emoji => emoji === '🎓'
        ? { emoji, title: treinamentoPrioritario ? 'Treinamento prioritário' : 'Em treinamento', className: treinamentoPrioritario ? EMOJI_TREINAMENTO_PRIORITARIO : undefined }
        : { emoji, title: '' });

/** Referência estável para célula sem necessidade calculada. */
const SEM_POSTOS_UTEIS: { stationId: string; isDirect: boolean }[] = [];

const DailySchedule: React.FC<DailyScheduleProps> = React.memo(({
    allocations: rawAllocations,
    onUpdateAllocations,
    workStations,
    adminStations,
    workStationConfigs,
    employees,
    onUpdateEmployees,
    shifts,
    shiftCycles,
    generalSettings,
    shiftGroups,
    absenceTypes,
    assignmentTypes,
    onDateRangeUpdate,
    initialDate,
    onNavigateToStopSchedule,
    onNavigateToReinforcementList,
    onNavigateToLaborCompliance,
    onNavigateToProfile,
    onOpenReport,
    currentUser,
    onUpdateGeneralSettings,
    onOpenSidebar,
    sectorId,
    stopAllocations: rawStopAllocations,
    maintenanceStops = [],
    sectorChannelRef,
    isFetching,
    reinforcementJustifications = [],
    currentSector,
    onTopBarAction,
    hideFeedback = false
}) => {
    // --- NORMALIZAÇÃO DE DADOS ---
    // Garante que todas as datas de alocações vindas do banco estejam no formato YYYY-MM-DD
    // Isso evita discrepâncias de busca se o banco retornar ISO completo (com T ou espaços)
    const allocations = React.useMemo(() =>
        (rawAllocations || []).map(a => ({ ...a, date: a.date?.split('T')[0].split(' ')[0] })),
        [rawAllocations]
    );
    const stopAllocations = React.useMemo(() =>
        (rawStopAllocations || []).map(a => ({ ...a, date: a.date?.split('T')[0].split(' ')[0] })),
        [rawStopAllocations]
    );

    // --- PERMISSÕES ---
    const canManageSchedule = hasPermission(currentUser.role, Permission.MANAGE_SCHEDULE, sectorId);
    // Alerta preventivo de conformidade: só para quem vê a tela Conformidade Trabalhista.
    const canSeeLaborCompliance = hasPermission(currentUser.role, Permission.VIEW_LABOR_COMPLIANCE, sectorId);
    // O detalhe da proficiência no tooltip (níveis, histórico) só aparece para
    // quem vê o Mapa. O selo de nível abaixo de VS na grade (VO, VE…) é para
    // todos: a regra de VS no posto tem que ficar explícita na escala. Já o
    // botão que mostra o nível de TODOS os alocados (VS/VP inclusive) é só de
    // quem vê o Mapa (`mostrarNiveisNaGrade`).
    const canSeeProficiency = hasPermission(currentUser.role, Permission.VIEW_PROFICIENCY_MAP, sectorId);

    const sectorSystemIds = React.useMemo(() => getSectorSystemIds(sectorId), [sectorId]);
    const [selectedShiftGroup, setSelectedShiftGroup] = useState<string>('');


    // --- ESTADO INICIAL ---

    const [startDate, setStartDate] = useState(initialDate || new Date());
    const [currentTime, setCurrentTime] = useState(new Date());

    // Atualizar o tempo a cada 10 segundos para os contadores de carência.
    // OTIMIZAÇÃO INP: reduzido de 1s para 10s — elimina 90% dos re-renders forçados
    // deste componente. A diferença de precisão é imperceptível para o usuário.
    useEffect(() => {
        const timer = setInterval(() => setCurrentTime(new Date()), 10000);
        return () => clearInterval(timer);
    }, []);

    const [visibleDays, setVisibleDays] = useState(5);

    const [shiftColumnWidth, setShiftColumnWidth] = useState<number>(120);
    const lastFetchedDateRef = useRef(initialDate || new Date());

    // ESTADO DE ALOCAÇÃO (Prevenção de clique duplo para evitar duplicidade no banco)
    const [allocatingKey, setAllocatingKey] = useState<string | null>(null);

    /**
     * Trava das gravações disparadas pelo AllocationModal (reforço, permuta, varinha
     * do turno). O modal fecha no clique e um overlay cobre a tela até terminar: com
     * o modal aberto durante a gravação, a lista se reordenava e um toque a mais
     * caía em outra pessoa — foi assim que entrou o reforço da MICHELE junto com o
     * do LOPES. O ref barra o segundo clique no mesmo tick; o estado mostra o aviso.
     */
    const salvandoCelulaRef = useRef(false);
    const [salvandoCelula, setSalvandoCelula] = useState<string | null>(null);
    const comSalvamento = async <T,>(mensagem: string, fn: () => Promise<T>): Promise<T | false> => {
        if (salvandoCelulaRef.current) return false;
        salvandoCelulaRef.current = true;
        setSalvandoCelula(mensagem);
        try {
            return await fn();
        } finally {
            salvandoCelulaRef.current = false;
            setSalvandoCelula(null);
        }
    };
    const [isAllocatingMonth, setIsAllocatingMonth] = useState(false);
    const [monthAllocationProgress, setMonthAllocationProgress] = useState<{ current: number, total: number } | null>(null);

    // Estado do Modal de Alocação Manual
    const [selectedCell, setSelectedCell] = useState<{ date: string, shiftId: string, stationId: string, stationName: string, isSingleColumn: boolean, rowIndex: number, type: 'SHIFT' | 'ADM', employeeId?: string } | null>(null);
    const [showModal, setShowModal] = useState(false);

    // --- ARRASTE DE EMPREGADOS ENTRE POSTOS (grade SHIFT, desktop/mouse) ---
    // A origem fica num ref, não em estado: os handlers de dragover disparam a
    // cada poucos pixels e não podem provocar re-render desta tela.
    const dragSourceRef = useRef<DragSource | null>(null);
    // Este, sim, é estado — precisa repintar os alvos válidos durante o arraste.
    const [draggingEmployeeId, setDraggingEmployeeId] = useState<string | null>(null);
    // Cache de "tem treinamento ativo?" válido só durante o arraste em curso — dragover
    // dispara a cada poucos pixels e calculateTrainingProgress é caro (ver hasActiveTrainingInstance).
    const trainingCheckCacheRef = useRef<Map<string, boolean>>(new Map());

    // Estado da Área de Transferência (Clipboard) para Copiar/Colar Layout de Turno
    const [clipboard, setClipboard] = useState<{
        items: { stationId: string, employeeId: string, status: 'NORMAL' | 'EXTRA' | 'PERMUTA' | 'ABSENT' | 'OFF', position?: number }[];
        sourceGroup: string;
    } | null>(null);

    // Estado do Modal de Histórico do Funcionário
    const [historyEmployeeId, setHistoryEmployeeId] = useState<string | null>(null);
    const [historyContextDate, setHistoryContextDate] = useState<string | undefined>(undefined);
    const [historyInitialRecordType, setHistoryInitialRecordType] = useState<string | undefined>(undefined);
    const [historyInitialRecordId, setHistoryInitialRecordId] = useState<string | undefined>(undefined);

    // Estado do Modal de Histórico de Alterações do Turno (Audit Log)
    const [shiftHistoryModal, setShiftHistoryModal] = useState<{ isOpen: boolean, date: Date, shiftId: string, shiftName: string } | null>(null);

    // Estado do Modal de Rodízio de Posto ADM
    const [trocaAdmTarget, setTrocaAdmTarget] = useState<{ emp: Employee; date: string; editingRecord?: EmployeeRecord } | null>(null);

    // Estado do Modal de Propaganda de Reforço
    const [propagandaTarget, setPropagandaTarget] = useState<{
        date: Date;
        shift: ShiftConfig;
        scheduledGroup: string;
        reinforcementGroup: string;
        vacancyStations: WorkStationWithConfig[];
        usefulSkills: { stationId: string; stationName: string; isDirect: boolean }[];
        isReleased: boolean;
    } | null>(null);

    // Estado do Modal de Busca Global de Empregado
    const [isSearchModalOpen, setIsSearchModalOpen] = useState(false);
    const [searchInitialQuery, setSearchInitialQuery] = useState('');

    // Estado de Hover para destaque de empregado (quando barra de cansaço ativa)
    const [hoveredEmployeeId, setHoveredEmployeeId] = useState<string | null>(null);

    // --- ESTADO DO MODAL DE FEEDBACK ---
    const [showFeedbackModal, setShowFeedbackModal] = useState(false);

    // --- ESTADO DO MODAL DE VISÃO GERAL MENSAL ---
    const [showMonthlyOverviewModal, setShowMonthlyOverviewModal] = useState(false);

    // --- ESTADO DO MODAL DE FEEDBACK ADMIN ---
    const [showFeedbackAdminModal, setShowFeedbackAdminModal] = useState(false);
    const [unreadFeedbackCount, setUnreadFeedbackCount] = useState(0);
    const isAdminUser = currentUser.role === UserRole.ADMIN;

    useEffect(() => {
        if (!isAdminUser || hideFeedback) return;
        feedbackService.getUnreadCount().then(setUnreadFeedbackCount);
    }, [isAdminUser, hideFeedback]);

    // Estado para recolher a linha de ausências (persistido em localStorage)
    const [absencesCollapsed, setAbsencesCollapsed] = useState(() => localStorage.getItem('dailySchedule_absencesCollapsed') === 'true');
    const [absenceSortMode, setAbsenceSortMode] = useState<'CATEGORIZED' | 'CHRONOLOGICAL'>(() => (localStorage.getItem('dailySchedule_absenceSortMode') as 'CATEGORIZED' | 'CHRONOLOGICAL') || 'CATEGORIZED');
    const [availableCollapsed, setAvailableCollapsed] = useState(() => localStorage.getItem('dailySchedule_availableCollapsed') === 'true');
    const [trainingCollapsed, setTrainingCollapsed] = useState(() => localStorage.getItem('dailySchedule_trainingCollapsed') === 'true');
    const [extrasCollapsed, setExtrasCollapsed] = useState(() => localStorage.getItem('dailySchedule_extrasCollapsed') === 'true');
    const [isMonthlyAvatarMode, setIsMonthlyAvatarMode] = useState(() => localStorage.getItem('dailySchedule_monthlyAvatarMode') === 'true');

    // --- CELULAR: UM TURNO POR VEZ ---
    // No modo de 1 dia os turnos lado a lado ficavam com ~90 px e o segundo saía
    // da tela. Ali a grade mostra um turno por vez (seletor acima da tabela; o
    // deslize anda dia → noite → dia seguinte). "Todos" volta à grade antiga e
    // fica lembrado neste aparelho.
    const [turnoMobileId, setTurnoMobileId] = useState<string | null>(() => {
        const inicio = initialDate || new Date();
        const shifts = getShiftCycleAt(shiftCycles, inicio)?.shiftsConfig || [];
        return escolherTurnoInicial(shifts, getActiveShiftWindows(shiftCycles, new Date()), toLocalISOString(inicio));
    });
    const [verTodosTurnos, setVerTodosTurnos] = useState<boolean>(() => {
        try { return localStorage.getItem(VER_TODOS_TURNOS_KEY) === '1'; } catch { return false; }
    });
    const alternarVerTodosTurnos = (valor: boolean) => {
        setVerTodosTurnos(valor);
        try { localStorage.setItem(VER_TODOS_TURNOS_KEY, valor ? '1' : '0'); } catch { /* sem storage: vale só nesta sessão */ }
    };
    const isModoUmDia = visibleDays === 1 && !isMonthlyAvatarMode && !selectedShiftGroup;
    const isModoTurnoUnico = isModoUmDia && !verTodosTurnos;

    const getVisibleShiftsForDate = (date: Date) => {
        const dateCycle = getShiftCycleAt(shiftCycles, date);
        const dateShifts = dateCycle?.shiftsConfig || [];

        if (isModoTurnoUnico) {
            const turno = resolverTurnoNaData(dateShifts, turnoMobileId);
            return turno ? [turno] : [];
        }

        if (!selectedShiftGroup) return dateShifts;

        const selectedGroupCode = selectedShiftGroup.toUpperCase();
        return dateShifts.filter(shift => {
            const shiftId = shift.id || shift.name;
            return calculateShiftGroup(date, shiftId, false, shiftCycles).toUpperCase() === selectedGroupCode;
        });
    };

    // Persistir preferências visuais no localStorage
    useEffect(() => {
        localStorage.setItem('dailySchedule_absencesCollapsed', String(absencesCollapsed));
        localStorage.setItem('dailySchedule_absenceSortMode', absenceSortMode);
        localStorage.setItem('dailySchedule_availableCollapsed', String(availableCollapsed));
        localStorage.setItem('dailySchedule_trainingCollapsed', String(trainingCollapsed));
        localStorage.setItem('dailySchedule_extrasCollapsed', String(extrasCollapsed));
        localStorage.setItem('dailySchedule_monthlyAvatarMode', String(isMonthlyAvatarMode));
    }, [absencesCollapsed, absenceSortMode, availableCollapsed, trainingCollapsed, extrasCollapsed, isMonthlyAvatarMode]);

    useEffect(() => {
        if (!isMonthlyAvatarMode) return;
        setStartDate(prev => {
            const firstDay = new Date(prev.getFullYear(), prev.getMonth(), 1);
            firstDay.setHours(0, 0, 0, 0);
            return firstDay;
        });
    }, [isMonthlyAvatarMode]);

    // Listener para busca global de empregado ao digitar
    useEffect(() => {
        const handleGlobalKeyDown = (e: KeyboardEvent) => {
            // Se já houver um modal aberto ou se o foco estiver em um input/textarea, não faz nada
            if (
                isSearchModalOpen ||
                historyEmployeeId ||
                showModal ||
                shiftHistoryModal ||
                ['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName) ||
                (e.target as HTMLElement).isContentEditable
            ) {
                return;
            }

            // Verifica se é uma letra ou número (e não uma tecla de atalho com Ctrl/Alt/Meta)
            if (
                e.key.length === 1 &&
                /[a-zA-Z0-9]/.test(e.key) &&
                !e.ctrlKey &&
                !e.altKey &&
                !e.metaKey
            ) {
                setSearchInitialQuery(e.key);
                setIsSearchModalOpen(true);
            }
        };

        window.addEventListener('keydown', handleGlobalKeyDown);
        return () => window.removeEventListener('keydown', handleGlobalKeyDown);
    }, [isSearchModalOpen, historyEmployeeId, showModal, shiftHistoryModal]);

    // --- ESTADO DE GESTOS DE DESLIZE (SWIPE) PARA MOBILE ---
    const [touchStartX, setTouchStartX] = useState<number | null>(null);
    const [touchMoveX, setTouchMoveX] = useState<number | null>(null);
    const touchStartScrollLeftRef = useRef<number>(0);

    // Filtrar funcionários ativos para cálculos de disponibilidade e estatísticas
    // Usar uma data de referência mensal (1º dia do mês da startDate) para filtrar funcionários ativos.
    // OTIMIZAÇÃO: Evita que o filtro pesado rode a cada dia navegado, já que a lista de quem está no setor
    // e quem é "sistema" não muda por causa de navegação visual.
    const activeEmployeesAnchor = useMemo(() => {
        const d = new Date(startDate);
        d.setDate(1);
        return toLocalISOString(d);
    }, [startDate.getMonth(), startDate.getFullYear()]);

    const activeEmployees = useActiveEmployees(employees, sectorId, activeEmployeesAnchor);

    // Combinar postos operacionais e administrativos para busca de tooltip
    const allStations = [...workStations, ...adminStations];

    // Ref para medir largura disponível da tabela e ajustar colunas dinamicamente
    const tableContainerRef = useRef<HTMLDivElement | null>(null);

    /**
     * Calcula a largura da primeira coluna (nomes dos postos) baseada no maior nome.
     */
    const firstColumnWidth = React.useMemo(() => {
        const allNames = [
            'TURNO / POSTO',
            'GRUPO TURNO',
            'VAGAS REFORÇO',
            'AUSÊNCIAS',
            'TREINAMENTO',
            'DISPONÍVEIS',
            ...workStations.map(s => s.name),
            ...adminStations.map(s => s.name)
        ];
        const maxLen = Math.min(20, Math.max(12, ...allNames.map(n => n.length)));
        return maxLen * 9 + 32;
    }, [workStations, adminStations]);

    // Com um turno só na tela, a coluna de rótulos encolhe e quebra linha: é o
    // turno que precisa de largura. A conta de quantos dias cabem continua usando
    // `firstColumnWidth` — se usasse a largura menor, uma tela no limite oscilaria
    // entre 1 e 2 dias (2 dias → rótulo largo → 1 dia → rótulo estreito → ...).
    const labelColumnWidth = isModoTurnoUnico ? Math.min(firstColumnWidth, 112) : firstColumnWidth;
    const rotuloClasse = isModoTurnoUnico ? 'whitespace-normal break-words leading-tight' : 'truncate';
    // O tooltip abre em `mouseenter`, que no toque não existe de verdade: no
    // celular o botão "i" some e o tooltip fica desligado — senão o toque na
    // célula simularia um hover, prendendo o painel e disparando as consultas dele.
    const tooltipsHabilitados = generalSettings.showDailyScheduleTooltip && visibleDays > 1;

    // --- CÁLCULO DE ESTATÍSTICAS DE REFORÇO (OTIMIZADO) ---
    // Duas contagens lado a lado: `todas` as vagas (oportunidades de reforço) e só
    // as `obrigatorias` — sem as que fecham por dentro do turno (`vagasInternas`:
    // cancelando treinamento ou tirando do Extras). O botão da barra escolhe qual mostrar.
    const contagemVazia = () => ({
        daysAuto: 0,
        daysMax: 0,
        byGroup: {} as Record<string, number>,
        upcomingByGroup: {} as Record<string, number>,
    });
    const [reinforcementStats, setReinforcementStats] = useState({
        todas: contagemVazia(),
        obrigatorias: contagemVazia(),
        maxDays: generalSettings.max_days_future_reinforcement || 30,
        autoDays: generalSettings.autoReleaseReinforcementDays || 0
    });
    const [soVagasObrigatorias, alternarSoVagasObrigatorias] = useSoVagasObrigatorias();
    // Selo de nível de TODOS os alocados nos postos (não só o aviso abaixo de VS).
    // Botão e selos só para quem vê o Mapa de Proficiência.
    const [proficienciaNaEscalaLigada, alternarProficienciaNaEscala] = useMostrarProficienciaNaEscala();
    const mostrarNiveisNaGrade = canSeeProficiency && proficienciaNaEscalaLigada;
    const contagemVisivel = soVagasObrigatorias ? reinforcementStats.obrigatorias : reinforcementStats.todas;
    const [isLoadingStats, setIsLoadingStats] = useState(true);
    const lastReinforcementDataRef = useRef<any[]>([]);

    useEffect(() => {
        let isCancelled = false;

        // Se estamos em sync, mostramos o shimmer imediatamente (se já não estiver)
        if (isFetching && !isLoadingStats) {
            setIsLoadingStats(true);
        }

        // Verificar se os dados realmente mudaram antes de decidir se o recálculo é necessário
        const currentDataHash = [employees, workStations, allocations, shiftCycles, generalSettings, sectorSystemIds, reinforcementJustifications, currentSector, shiftGroups];
        const hasDataChanged = lastReinforcementDataRef.current.length === 0 ||
            currentDataHash.some((item, idx) => item !== lastReinforcementDataRef.current[idx]);

        if (hasDataChanged) {
            setIsLoadingStats(true);
            lastReinforcementDataRef.current = currentDataHash;
        } else if (!isFetching && !hasDataChanged && isLoadingStats) {
            // Se os dados não mudaram e o sync já terminou, mas o shimmer ainda está on (pelo debounce), 
            // podemos tentar encerrar o carregamento mais tarde.
        }

        // Se estiver buscando (Sync em andamento), esperamos o término para rodar o cálculo final
        if (isFetching) return;

        // Debounce: 2s se for apenas background idle, 400ms se houve mudança real de dados (sync acabou de terminar)
        const debounceTime = hasDataChanged ? 400 : 2000;

        const timer = setTimeout(() => {
            if (isCancelled) return;

            const today = new Date();
            today.setHours(0, 0, 0, 0);

            const maxDays = generalSettings.max_days_future_reinforcement || 30;
            const autoDays = generalSettings.autoReleaseReinforcementDays || 0;
            const stats = {
                todas: contagemVazia(),
                obrigatorias: contagemVazia(),
                maxDays: maxDays,
                autoDays: autoDays
            };

            const trainingStationId = sectorSystemIds.STATION_TRAINING;

            // Função para processar por pedaços para manter a fluidez
            const processChunk = (startIndex: number) => {
                if (isCancelled) return;

                // Pegar as necessidades do período usando a função utilitária unificada
                const periodNeeds = calculateReinforcementNeeds(
                    employees,
                    workStations,
                    allocations,
                    shiftCycles,
                    today, // Começa de hoje
                    maxDays,
                    autoDays,
                    reinforcementJustifications,
                    {
                        enabled: generalSettings.sudden_vacancy_countdown_enabled || false,
                        percentage: generalSettings.sudden_vacancy_countdown_percentage || 0.3
                    },
                    workStationConfigs,
                    // Aqui só se soma: quem cobre por dentro não é exibido nesta barra.
                    { identificarCoberturaInterna: false }
                );

                // Processar as necessidades para as estatísticas
                periodNeeds.forEach(need => {
                    const diffTime = need.dateObj.getTime() - today.getTime();
                    const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

                    if (diffDays >= 0) {
                      // Mesma conta para as duas contagens; muda só quantas vagas o turno pesa.
                      const obrigatorias = Math.max(0, need.vacancies - need.vagasInternas);
                      ([[stats.todas, need.vacancies], [stats.obrigatorias, obrigatorias]] as const).forEach(([alvo, vagas]) => {
                        if (vagas <= 0) return;
                        if (autoDays > 0 && diffDays <= autoDays) alvo.daysAuto += vagas;
                        alvo.daysMax += vagas;

                        // Contagem por grupo: Prioritário OU Liberado (Igual à Lista ListView)
                        //
                        // "Igual à Lista" é o contrato deste bloco, e ele quebra
                        // fácil: a Lista ganhou a regra de interjornada e o
                        // contador continuou somando, dizendo 16 onde a tela
                        // mostrava 15. Grupo escalado num turno colado ao da vaga
                        // não pode assumi-la, então não conta para ele.
                        const podeAssumir = (grupo: string) =>
                            !isGroupBlockedByAdjacentShift(grupo, need.dateObj, need.shift.id, shifts, shiftCycles);

                        const groupToCount = need.isReleased ? 'ALL' : need.reinforcementGroup;

                        if (groupToCount && groupToCount !== '??' && groupToCount !== '-') {
                            if (groupToCount === 'ALL') {
                                // Se está liberado, conta para TODOS os grupos disponíveis
                                shiftGroups.forEach(g => {
                                    if (!podeAssumir(g.code)) return;
                                    alvo.byGroup[g.code] = (alvo.byGroup[g.code] || 0) + vagas;
                                });
                                // ADM não entra na matriz de turnos: nunca é vizinho de ninguém.
                                alvo.byGroup['ADM'] = (alvo.byGroup['ADM'] || 0) + vagas;
                            } else if (podeAssumir(groupToCount)) {
                                alvo.byGroup[groupToCount] = (alvo.byGroup[groupToCount] || 0) + vagas;
                            }
                        }

                        // Cálculo de "Upcoming" (Próximos a abrir): 
                        // Período de 7 dias após os dias de liberação automática
                        const upcomingStart = autoDays;
                        const upcomingEnd = autoDays + 7;

                        if (diffDays > upcomingStart && diffDays <= upcomingEnd) {
                            const upcomingGroup = need.reinforcementGroup;
                            if (upcomingGroup && upcomingGroup !== '??' && upcomingGroup !== '-' && podeAssumir(upcomingGroup)) {
                                alvo.upcomingByGroup[upcomingGroup] = (alvo.upcomingByGroup[upcomingGroup] || 0) + vagas;
                            }
                        }
                      });
                    }
                });

                setReinforcementStats(stats);
                // Pequeno delay adicional para mostrar a animação de carregamento
                setTimeout(() => {
                    if (!isCancelled) {
                        setIsLoadingStats(false);
                    }
                }, 300);
            };

            processChunk(0);
        }, debounceTime);

        return () => {
            isCancelled = true;
            clearTimeout(timer);
        };
    }, [employees, workStations, allocations, shiftCycles, shifts, generalSettings, sectorSystemIds, reinforcementJustifications, currentSector, shiftGroups, isFetching, workStationConfigs]);

    // Handler responsivo baseado em largura real do container para ajustar o número de dias visíveis (OTIMIZADO COM THROTTLE)
    //
    // OTIMIZAÇÃO CLS: precisa ser useLayoutEffect, não useEffect. A tabela monta
    // com os padrões (5 dias, colunas de 120px) e só então mede o container. Com
    // useEffect o navegador PINTA esse layout provisório antes da correção — no
    // celular são 5 dias virando 1, ou seja, a grade inteira se reposiciona depois
    // de visível. useLayoutEffect roda antes da pintura, então o primeiro quadro
    // já sai com a largura certa. O corpo é barato (uma leitura de clientWidth e
    // um laço sobre as datas visíveis), então bloquear a pintura aqui é seguro.
    const lastResizeTimeRef = useRef<number>(0);
    React.useLayoutEffect(() => {
        const MIN_DAY_WIDTH = 220; // largura mínima por dia (coluna agrupada)
        const MAX_DAYS_DESKTOP = selectedShiftGroup ? 12 : 5;
        const LEFT_LABEL_WIDTH = firstColumnWidth; // largura da coluna de rótulos (Turno/Posto)
        const monthStartDate = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
        monthStartDate.setHours(0, 0, 0, 0);
        const monthDays = new Date(startDate.getFullYear(), startDate.getMonth() + 1, 0).getDate();
        const displayStartDate = isMonthlyAvatarMode ? monthStartDate : startDate;
        const displayDays = isMonthlyAvatarMode ? monthDays : visibleDays;

        const applyLayout = () => {
            const container = tableContainerRef.current;
            if (!container) return;

            // Subtraímos 1px de margem de segurança para evitar barras de scroll fantasmas em alguns navegadores
            const available = container.clientWidth - LEFT_LABEL_WIDTH - 1;
            let nextVisible = visibleDays;
            if (!isMonthlyAvatarMode) {
                const maxDaysByWidth = Math.max(1, Math.floor(available / MIN_DAY_WIDTH));
                nextVisible = Math.min(MAX_DAYS_DESKTOP, maxDaysByWidth);
                setVisibleDays(nextVisible);
            }

            // Determinar o total de colunas de turno para calcular a largura exata de cada uma
            let totalShifts = 0;
            const widthDates = selectedShiftGroup ? datesToShow : getDates(displayStartDate, displayDays);
            for (const d of widthDates) {
                totalShifts += Math.max(1, getVisibleShiftsForDate(d).length);
            }

            // Um turno só (celular): a coluna ocupa o que sobra depois do rótulo
            // estreito. `nextVisible` precisa confirmar o modo 1 dia nesta mesma
            // passada — o `isModoTurnoUnico` do fechamento é o do render anterior.
            const larguraUtil = (isModoTurnoUnico && nextVisible === 1)
                ? container.clientWidth - labelColumnWidth - 3 // 1px da borda da tabela de cada lado + folga
                : available;

            // No modo de 1 dia (mobile), dividimos exatamente a largura disponível
            // pelos turnos do dia, sem impor mínimo que cause overflow.
            // No modo multi-dia (desktop), mantemos o mínimo de 110px por turno.
            const widthPerShift = (available > 0 && totalShifts > 0)
                ? (isMonthlyAvatarMode
                    ? Math.max(10, Math.floor(available / totalShifts))
                    : nextVisible === 1
                        ? Math.max(40, Math.floor(larguraUtil / totalShifts))
                        : Math.max(110, Math.floor(available / totalShifts)))
                : 110;

            setShiftColumnWidth(widthPerShift);
        };

        // O throttle vale só para o evento de resize. A execução própria do efeito
        // nunca pode ser engolida: `setVisibleDays` acima faz o efeito rodar de novo
        // para recalcular a largura com o número de dias já corrigido, e essa
        // reexecução é síncrona — o throttle de 100ms a descartaria, deixando as
        // colunas dimensionadas para a contagem de dias antiga.
        const handleResize = () => {
            const now = Date.now();
            if (now - lastResizeTimeRef.current < 100) return; // Throttle de 100ms
            lastResizeTimeRef.current = now;
            applyLayout();
        };

        applyLayout();
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, [firstColumnWidth, labelColumnWidth, startDate, shiftCycles, isMonthlyAvatarMode, visibleDays, selectedShiftGroup, isModoTurnoUnico, turnoMobileId]);

    // --- LÓGICA DE BUSCA DE DATA INTELIGENTE ---
    // --- SINCRONIZAÇÃO BIDIRECIONAL DE DATA ---

    // 1. Receber atualização externa (App -> DailySchedule)
    useEffect(() => {
        if (initialDate && initialDate.getTime() !== startDate.getTime()) {
            setStartDate(initialDate);
        }
    }, [initialDate]);

    // 2. Enviar atualização local (DailySchedule -> App) e Gerenciar Busca Inteligente (Fetch)
    useEffect(() => {
        if (!onDateRangeUpdate) return;

        // Notificar App da mudança de data visual para sincronia com outras telas (ex: Status)
        const timer = setTimeout(() => {
            onDateRangeUpdate(startDate);
        }, 300); // Debounce para evitar atualizações excessivas durante navegação rápida

        const diffTime = startDate.getTime() - lastFetchedDateRef.current.getTime();

        // Se a data mudou, atualiza a referência local
        if (diffTime !== 0) {
            lastFetchedDateRef.current = new Date(startDate);
        }

        return () => clearTimeout(timer);
    }, [startDate, onDateRangeUpdate]); // Removido lastFetchedDate das deps para evitar loop duplo

    /**
     * Gera um array de datas a partir de uma data inicial.
     */
    const getDates = (start: Date, days: number) => {
        const dates = [];
        for (let i = 0; i < days; i++) {
            const d = new Date(start);
            d.setDate(start.getDate() + i);
            d.setHours(0, 0, 0, 0);
            dates.push(d);
        }
        return dates;
    };

    const monthDaysCount = useMemo(
        () => new Date(startDate.getFullYear(), startDate.getMonth() + 1, 0).getDate(),
        [startDate.getFullYear(), startDate.getMonth()]
    );

    const effectiveStartDate = useMemo(() => {
        if (!isMonthlyAvatarMode) return startDate;
        const d = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
        d.setHours(0, 0, 0, 0);
        return d;
    }, [isMonthlyAvatarMode, startDate]);

    const effectiveVisibleDays = isMonthlyAvatarMode ? monthDaysCount : visibleDays;

    const datesToShow = useMemo(
        () => {
            const baseDates = getDates(effectiveStartDate, effectiveVisibleDays);

            if (!selectedShiftGroup) {
                return baseDates;
            }

            const dates: Date[] = [];
            const cursor = new Date(effectiveStartDate);
            cursor.setHours(0, 0, 0, 0);

            const targetShiftSlots = baseDates.reduce((total, date) => {
                const cycle = getShiftCycleAt(shiftCycles, date);
                return total + Math.max(1, cycle?.shiftsConfig?.length || 0);
            }, 0);

            let guard = 0;
            const guardLimit = Math.max(45, effectiveVisibleDays * 6);
            let visibleShiftSlots = 0;

            while (visibleShiftSlots < targetShiftSlots && guard < guardLimit) {
                const visibleShifts = getVisibleShiftsForDate(cursor);

                if (visibleShifts.length > 0) {
                    dates.push(new Date(cursor));
                    visibleShiftSlots += visibleShifts.length;
                }

                cursor.setDate(cursor.getDate() + 1);
                guard++;
            }

            return dates;
        },
        [effectiveStartDate, effectiveVisibleDays, selectedShiftGroup, shiftCycles]
    );

    const monthsToShow = useMemo(() => {
        if (datesToShow.length === 0) return [] as { label: string; count: number }[];

        const groups: { label: string; count: number }[] = [];
        let current = {
            label: datesToShow[0].toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).toUpperCase(),
            count: 0
        };

        datesToShow.forEach(date => {
            const label = date.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).toUpperCase();
            if (label === current.label) {
                current.count++;
            } else {
                groups.push(current);
                current = { label, count: 1 };
            }
        });

        groups.push(current);
        return groups;
    }, [datesToShow]);

    // --- OTIMIZAÇÃO: INDEXAÇÃO DE ALOCAÇÕES PARA ACESSO RÁPIDO ---
    const allocationsIndex = React.useMemo(() => {
        const index: Record<string, DailyAllocation[]> = {};
        allocations.forEach(a => {
            const key = `${a.date}|${a.shiftId}|${a.stationId}`;
            if (!index[key]) index[key] = [];
            index[key].push(a);
        });
        return index;
    }, [allocations]);

    // Índice de empregados por id. O corpo do render resolve o empregado de cada
    // alocação célula a célula; com `employees.find` isso é O(empregados) por
    // célula renderizada.
    const employeesById = React.useMemo(() => {
        const index = new Map<string, Employee>();
        employees.forEach(e => index.set(e.id, e));
        return index;
    }, [employees]);

    // --- DETECÇÃO DE COBERTURA DE DADOS PARA LOADING STATE ---
    const allocationDateRange = React.useMemo(() => {
        if (allocations.length === 0) return { min: '', max: '' };
        let min = allocations[0].date;
        let max = allocations[0].date;
        for (let i = 1; i < allocations.length; i++) {
            const d = allocations[i].date;
            if (d < min) min = d;
            if (d > max) max = d;
        }
        return { min, max };
    }, [allocations]);

    const isDataCoveringViewedDates = React.useMemo(() => {
        if (allocations.length === 0) return true; // Sem dados = não mostrar overlay (pode ser setor vazio)
        if (datesToShow.length === 0) return true;
        const firstVisible = toLocalISOString(datesToShow[0]);
        const lastVisible = toLocalISOString(datesToShow[datesToShow.length - 1]);
        return firstVisible >= allocationDateRange.min && lastVisible <= allocationDateRange.max;
    }, [allocations.length, datesToShow, allocationDateRange]);

    const allocationsByEmployeeIndex = React.useMemo(() => {
        const index: Record<string, DailyAllocation[]> = {};
        allocations.forEach(a => {
            const key = `${a.date}|${a.shiftId}|${a.employeeId}`;
            if (!index[key]) index[key] = [];
            index[key].push(a);
        });
        return index;
    }, [allocations]);

    // --- MAPA DE AFINIDADE POR EMPREGADO (postos mais trabalhados por NOME) ---
    // Resumo pré-agregado (RPC) de alocações por empregado×estação×turno — todo o histórico
    // do setor. É a MESMA fonte de "Postos mais operados" do tooltip/Perfil. Substitui a
    // contagem sobre a janela de ±15 dias de useAllocations, que fazia o pontinho de afinidade
    // divergir do tooltip (ex.: VOLANTE aparecia como 2º/fora quando é o posto nº 1 do empregado).
    const [affinitySummary, setAffinitySummary] = React.useState<{ employeeId: string; stationId: string; shiftName: string; count: number }[]>([]);
    React.useEffect(() => {
        if (!generalSettings.showStationAffinity || !sectorId) { setAffinitySummary([]); return; }
        let cancelled = false;
        (async () => {
            const { data, error } = await supabase.rpc('get_knowledge_allocation_summary', { p_sector_id: sectorId });
            if (cancelled) return;
            if (error) { logger.error('Erro ao buscar resumo de afinidade de postos (RPC):', error); return; }
            setAffinitySummary((data || []).map((row: any) => ({
                employeeId: row.employee_id,
                stationId: row.station_id,
                shiftName: row.shift_name || '',
                count: Number(row.alloc_count) || 0,
            })));
        })();
        return () => { cancelled = true; };
    }, [sectorId, generalSettings.showStationAffinity]);

    const stationAffinityMap = React.useMemo(() => {
        if (!generalSettings.showStationAffinity) return new Map<string, { top: string | null; second: string | null }>();
        const systemIds = getSectorSystemIds(sectorId);
        const systemStationIds = new Set([systemIds.STATION_TRAINING, systemIds.STATION_ADM_TRAINING].filter(Boolean));
        // Mapear stationId → stationName para agrupar por nome (robusto contra IDs recriados)
        // e duração do turno para converter contagem em HORAS (mesma métrica do tooltip).
        const stationNameMap = new Map<string, string>();
        allStations.forEach(s => stationNameMap.set(s.id, s.name));
        const shiftDurById = new Map<string, number>();
        shifts.forEach(sh => { shiftDurById.set(sh.id, sh.duration || 0); shiftDurById.set(sh.name, sh.duration || 0); });

        const empMap = new Map<string, Map<string, number>>(); // empId → nomePosto → horas
        affinitySummary.forEach(s => {
            if (systemStationIds.has(s.stationId)) return; // ignora treinamento
            const stationName = stationNameMap.get(s.stationId);
            if (!stationName) return; // posto inexistente/recriado
            const hours = s.count * (shiftDurById.get(s.shiftName) || 0);
            if (hours <= 0) return;
            if (!empMap.has(s.employeeId)) empMap.set(s.employeeId, new Map());
            const sm = empMap.get(s.employeeId)!;
            sm.set(stationName, (sm.get(stationName) || 0) + hours);
        });
        const result = new Map<string, { top: string | null; second: string | null }>();
        empMap.forEach((sm, empId) => {
            const sorted = Array.from(sm.entries()).sort((a, b) => b[1] - a[1]);
            result.set(empId, { top: sorted[0]?.[0] || null, second: sorted[1]?.[0] || null });
        });
        return result;
    }, [affinitySummary, allStations, shifts, sectorId, generalSettings.showStationAffinity]);

    // Cache para cálculos de sequência (streaks) para evitar re-processamento pesado no loop de renderização
    const streakCache = React.useRef<Map<string, number>>(new Map());

    // Limpar cache quando dados críticos mudarem
    React.useEffect(() => {
        streakCache.current.clear();
    }, [allocations, stopAllocations, shiftCycles, shifts]);

    const getStreak = (emp: Employee, dateStr: string) => {
        const key = `${emp.id}|${dateStr}`;
        if (streakCache.current.has(key)) return streakCache.current.get(key)!;
        const val = calculateConsecutiveStreak(emp, dateStr, allocations, stopAllocations, shiftCycles, shifts);
        streakCache.current.set(key, val);
        return val;
    };

    // --- AUXILIAR DE VERSIONAMENTO DE POSTO ---
    /**
     * Encontra a config versionada vigente para um posto em uma data, priorizando
     * a versão com effectiveFrom mais recente (igual a getShiftCycleAt).
     */
    const getActiveWorkStationConfig = (stationId: string, dateStr: string) => {
        if (!workStationConfigs || workStationConfigs.length === 0) return undefined;
        const candidates = workStationConfigs
            .filter(c =>
                c.workStationId === stationId &&
                c.effectiveFrom <= dateStr &&
                (!c.effectiveUntil || c.effectiveUntil >= dateStr)
            )
            .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
        return candidates[0];
    };

    /**
     * Verifica se a configuração de um posto está ativa em uma determinada data.
     * Suporta o histórico de versões temporais (effective_from/until).
     */
    const isConfigActive = (station: WorkStationWithConfig, date: Date) => {
        const dateStr = toLocalISOString(date);

        // Se tivermos o histórico completo de configurações carregado
        if (workStationConfigs && workStationConfigs.length > 0) {
            return !!getActiveWorkStationConfig(station.id, dateStr);
        }

        // Fallback para comportamento legado
        if (station.configEffectiveFrom) {
            if (dateStr < station.configEffectiveFrom) return false;
            if (station.configEffectiveUntil && dateStr > station.configEffectiveUntil) return false;
        }
        return true;
    };

    /**
     * Determina se um posto deve ser exibido na escala para uma data específica.
     */
    const isStationVisible = (station: WorkStationWithConfig, date: Date) => {
        const dateStr = toLocalISOString(date);
        if (station.startDate && dateStr < station.startDate) return false;
        if (station.endDate && dateStr > station.endDate) return false;
        return isConfigActive(station, date);
    };

    /**
     * Retorna postos ativos na data com a configuração efetiva aplicada.
     */
    const getActiveStationsForDate = (stations: WorkStationWithConfig[], date: Date): WorkStationWithConfig[] => {
        const dateStr = toLocalISOString(date);

        return stations
            .filter(station => isStationVisible(station, date))
            .map(station => {
                if (!workStationConfigs || workStationConfigs.length === 0) return station;

                const activeConfig = getActiveWorkStationConfig(station.id, dateStr);

                if (!activeConfig) return station;

                return {
                    ...station,
                    minOperators: activeConfig.minOperators,
                    requiredExperienceYears: activeConfig.requiredExperienceYears,
                    trainingDurationHours: activeConfig.trainingDurationHours,
                    configEffectiveFrom: activeConfig.effectiveFrom,
                    configEffectiveUntil: activeConfig.effectiveUntil,
                };
            });
    };

    /**
     * Postos ativos por data visível, com a configuração vigente já resolvida.
     *
     * OTIMIZAÇÃO INP: `getActiveWorkStationConfig` refaz um filter+sort sobre
     * `workStationConfigs` para CADA posto, e `getActiveStationsForDate` era
     * chamada por data em cada linha renderizada da grade. Aqui o resultado é
     * calculado uma vez por data e reaproveitado entre as linhas — e mantém
     * identidade estável entre renders.
     */
    const activeStationsByDate = useMemo(() => {
        const map = new Map<string, WorkStationWithConfig[]>();
        datesToShow.forEach(date => {
            map.set(toLocalISOString(date), getActiveStationsForDate(workStations, date));
        });
        return map;
    }, [datesToShow, workStations, workStationConfigs]);

    /** Versão memoizada de `getActiveStationsForDate` para as datas visíveis. */
    const getActiveStations = (date: Date): WorkStationWithConfig[] =>
        activeStationsByDate.get(toLocalISOString(date)) ?? getActiveStationsForDate(workStations, date);

    const reinforcementNeedsByShift = useMemo(() => {
        if (datesToShow.length === 0) return new Map<string, ReturnType<typeof calculateReinforcementNeeds>[number]>();

        const periodStart = new Date(datesToShow[0]);
        periodStart.setHours(0, 0, 0, 0);
        const periodEnd = new Date(datesToShow[datesToShow.length - 1]);
        periodEnd.setHours(0, 0, 0, 0);
        const daysToLookAhead = Math.max(
            1,
            Math.floor((periodEnd.getTime() - periodStart.getTime()) / (1000 * 60 * 60 * 24)) + 1
        );

        const periodNeeds = calculateReinforcementNeeds(
            employees,
            workStations,
            allocations,
            shiftCycles,
            periodStart,
            daysToLookAhead,
            generalSettings.autoReleaseReinforcementDays || 0,
            reinforcementJustifications,
            {
                enabled: generalSettings.sudden_vacancy_countdown_enabled || false,
                percentage: generalSettings.sudden_vacancy_countdown_percentage || 0.3
            },
            workStationConfigs
        );

        const byShift = new Map<string, ReturnType<typeof calculateReinforcementNeeds>[number]>();
        periodNeeds.forEach(need => {
            byShift.set(`${need.date}|${need.shift.id || need.shift.name}`, need);
        });

        return byShift;
    }, [
        datesToShow,
        employees,
        workStations,
        allocations,
        shiftCycles,
        generalSettings.autoReleaseReinforcementDays,
        generalSettings.sudden_vacancy_countdown_enabled,
        generalSettings.sudden_vacancy_countdown_percentage,
        reinforcementJustifications,
        workStationConfigs
    ]);

    /**
     * Quem, no TREINAMENTO ou no EXTRAS, fecharia a vaga do turno por dentro —
     * chave `data|turno|empregado`. Montado uma vez a partir das vagas, nunca
     * por card.
     */
    const coberturaInternaPorChave = useMemo(() => {
        const mapa = new Map<string, CoberturaInterna>();
        reinforcementNeedsByShift.forEach((need, chave) => {
            need.coberturaInterna.forEach(c => mapa.set(`${chave}|${c.employeeId}`, c));
        });
        return mapa;
    }, [reinforcementNeedsByShift]);

    /** Seta ↰ e anel do card de quem é remanejável (treinamento/extras → posto). */
    const marcaDeCoberturaInterna = (dateStr: string, shiftId: string, emp: Employee) => {
        const c = coberturaInternaPorChave.get(`${dateStr}|${shiftId}|${emp.id}`);
        if (!c) return null;
        const acao = c.origem === 'EXTRAS' ? 'tirando do Extras' : 'liberando do treinamento';
        return {
            item: {
                // ↰ (U+21B0), o mesmo desenho do `CornerUpLeft` das outras telas, como
                // caractere: o modo avatar compacto só aceita `EmojiItem`. Não tem forma
                // de emoji, então não vira figura colorida em nenhum sistema.
                emoji: '\u21B0',
                className: 'text-sky-600 font-black',
                title: `Remanejável — ${acao}, completa o turno sem reforço de fora.\n${descreverCoberturaInterna(c, emp.shortName || emp.name)}${c.prioritario ? '\n⚠️ Treinamento prioritário.' : ''}`,
            } as EmojiItem,
            anel: c.prioritario ? 'ring-2 ring-amber-500' : 'ring-2 ring-sky-500',
        };
    };

    // --- AUXILIAR DE COMENTÁRIOS ---
    /**
     * Retorna comentários ativos do histórico do funcionário para uma data.
     */
    const getActiveComments = (emp: Employee, dateStr: string): string[] => {
        const comments = (emp.history?.records || [])
            .filter(r => {
                if (!r.endDate) return false;
                const isFuture = r.startDate > dateStr;
                const isPast = r.endDate < dateStr;
                return !isFuture && !isPast && r.comment && r.comment.trim() !== '';
            })
            .map(r => `${r.type}: ${r.value} - ${r.comment}`);

        // Adiciona comentário da alocação diária se existir
        const dailyAllocComment = allocations.find(a => a.employeeId === emp.id && a.date === dateStr)?.details?.comment;
        if (dailyAllocComment && dailyAllocComment.trim() !== '') {
            comments.push(`ALOCAÇÃO: ${dailyAllocComment}`);
        }

        return comments;
    };

    // --- AUXILIAR DE REFORÇO / PERMUTA ---
    /**
     * Diz se a presença do empregado naquele turno é uma DOBRA: ele já trabalhou o turno
     * imediatamente anterior (o último do dia anterior, quando este é o primeiro do dia) e não
     * teve as 11h de intervalo entre os dois.
     *
     * É a mesma conta que as linhas de posto e de treinamento fazem em linha para acender o ⚡.
     */
    const isDobraDeTurno = (emp: Employee, date: Date, shiftId: string, dateShifts: ShiftConfig[]): boolean => {
        const currentShiftIndex = dateShifts.findIndex(s => (s.id || s.name) === shiftId);
        let prevShiftId = '';
        let prevShiftDate = new Date(date);

        if (currentShiftIndex > 0) {
            prevShiftId = dateShifts[currentShiftIndex - 1].id || dateShifts[currentShiftIndex - 1].name;
        } else {
            const prevDate = new Date(date);
            prevDate.setDate(prevDate.getDate() - 1);
            const prevShifts = getShiftCycleAt(shiftCycles, prevDate)?.shiftsConfig || [];
            if (prevShifts.length > 0) {
                const lastShift = prevShifts[prevShifts.length - 1];
                prevShiftId = lastShift.id || lastShift.name;
                prevShiftDate = prevDate;
            }
        }

        if (!prevShiftId) return false;

        const prevShiftDateStr = toLocalISOString(prevShiftDate);
        const hasAllocationInPrevShift =
            allocations.some(a =>
                a.date === prevShiftDateStr &&
                a.shiftId === prevShiftId &&
                a.employeeId === emp.id &&
                a.stationId !== SYSTEM_IDS.STATION_RELEASE_MARKER
            ) ||
            stopAllocations.some(a =>
                a.date === prevShiftDateStr &&
                a.shiftId === prevShiftId &&
                a.employeeId === emp.id
            );

        const previousShiftGroup = calculateShiftGroup(prevShiftDate, prevShiftId, false, shiftCycles);
        const empGroup = getOriginalGroupOnDate(emp, date);

        return ((empGroup === previousShiftGroup) || hasAllocationInPrevShift) &&
            !isIntervalGreaterThan11Hours(prevShiftDate, prevShiftId, date, shiftId, shiftCycles) &&
            !isEmployeeAbsentOnDate(emp, prevShiftDate, shiftCycles, shifts, absenceTypes);
    };

    // --- HANDLERS DE DESLIZE (SWIPE) PARA MOBILE ---
    const handleTouchStart = (e: React.TouchEvent) => {
        if (visibleDays > 1) return; // Habilita apenas na visualização de 1 dia (mobile)
        // Salva o scrollLeft atual para distinguir scroll horizontal interno de swipe de dia
        touchStartScrollLeftRef.current = tableContainerRef.current?.scrollLeft ?? 0;
        setTouchStartX(e.touches[0].clientX);
        setTouchMoveX(e.touches[0].clientX);
    };

    const handleTouchMove = (e: React.TouchEvent) => {
        if (touchStartX === null || visibleDays > 1) return;
        setTouchMoveX(e.touches[0].clientX);
    };

    const handleTouchEnd = () => {
        if (touchStartX === null || touchMoveX === null || visibleDays > 1) return;

        // Se o scrollLeft mudou durante o gesto, o navegador tratou como
        // scroll horizontal entre turnos — não mudar de dia.
        const scrollLeftNow = tableContainerRef.current?.scrollLeft ?? 0;
        if (scrollLeftNow !== touchStartScrollLeftRef.current) {
            setTouchStartX(null);
            setTouchMoveX(null);
            return;
        }

        const deltaX = touchMoveX - touchStartX;
        const swipeThreshold = 50; // Distância mínima para disparar a navegação

        if (isModoTurnoUnico && Math.abs(deltaX) > swipeThreshold) {
            // Um turno por vez: o deslize anda na ordem do tempo (dia → noite →
            // dia seguinte), não de dia em dia.
            const vizinho = turnoVizinho(startDate, turnoMobileId, deltaX < 0 ? 1 : -1, shiftCycles);
            setTurnoMobileId(vizinho.shiftId);
            if (toLocalISOString(vizinho.data) !== toLocalISOString(startDate)) setStartDate(vizinho.data);
        } else if (deltaX > swipeThreshold) {
            // Deslizar para a Direita -> Dia Anterior
            const d = new Date(startDate);
            d.setDate(d.getDate() - 1);
            setStartDate(d);
        } else if (deltaX < -swipeThreshold) {
            // Deslizar para a Esquerda -> Próximo Dia
            const d = new Date(startDate);
            d.setDate(d.getDate() + 1);
            setStartDate(d);
        }

        setTouchStartX(null);
        setTouchMoveX(null);
    };

    // Cálculo do deslocamento visual do swipe
    const swipeDeltaX = touchStartX !== null && touchMoveX !== null ? touchMoveX - touchStartX : 0;


    // --- HANDLERS DE ALOCAÇÃO ---
    /**
     * Empregado tem conhecimento ativo para este posto na data?
     * Espelha validateStationKnowledgeRequirement, mas devolve boolean para
     * poder ser chamado a cada dragover sem montar mensagem de erro.
     */
    const hasKnowledgeForStationOnDate = (employeeId: string, stationId: string, dateStr: string): boolean => {
        const station = workStations.find(s => s.id === stationId);
        const employee = employeesById.get(employeeId);
        if (!station || !employee) return false;
        if ((station.trainingDurationHours ?? 0) === 0) return true;
        return validateStationKnowledgeRequirement(employee, station, dateStr).isValid;
    };

    /**
     * Empregado tem instância de treinamento ativa NA DATA do arraste? Mesmo critério do modal.
     *
     * `calculateTrainingProgress` é caro (ver CLAUDE.md, seção Performance) e dragover dispara a
     * cada poucos pixels — por isso o resultado fica em cache pela duração de um único arraste
     * (`trainingCheckCacheRef`, limpo em `handleDragEnd`).
     *
     * O campo `isActive` de `TrainingInstance` reflete "ativo hoje" (data real do relógio), não
     * a data alvo do arraste — por isso não basta checar `isActive`; comparamos o intervalo do
     * próprio registro (`startDate`/`endDate`) contra `dateStr`.
     */
    const hasActiveTrainingInstance = (employeeId: string, dateStr: string): boolean => {
        const cacheKey = `${employeeId}|${dateStr}`;
        const cached = trainingCheckCacheRef.current.get(cacheKey);
        if (cached !== undefined) return cached;

        const employee = employeesById.get(employeeId);
        let result: boolean;
        if (!employee) {
            result = false;
        } else {
            const progress = calculateTrainingProgress(
                employee, allocations, shifts, allStations, dateStr,
                generalSettings?.admin_reinforcement_hours_default || 8
            );
            result = progress.some(p => p.startDate <= dateStr && (!p.endDate || p.endDate >= dateStr));
        }

        trainingCheckCacheRef.current.set(cacheKey, result);
        return result;
    };

    /**
     * Só os testes SÍNCRONOS E BARATOS entram aqui: isto roda a cada dragover.
     * Experiência de equipe e 7 dias consecutivos são caros/assíncronos e ficam
     * para o momento da solta.
     *
     * A origem vem por parâmetro (com o ref como padrão) porque no momento da
     * solta o ref já foi zerado por handleDragEnd — lê-lo ali rejeitaria todas
     * as soltas.
     */
    const isValidDropTarget = (target: DragTarget, explicitSource?: DragSource): boolean => {
        const source = explicitSource ?? dragSourceRef.current;
        if (!source) return false;
        if (!canManageSchedule) return false;
        if (!isSameShift(source, target)) return false;
        if (isNoOpDrop(source, target)) return false;

        if (target.zone === 'STATION') {
            return hasKnowledgeForStationOnDate(source.employeeId, target.stationId!, target.date);
        }
        if (target.zone === 'TRAINING') {
            return hasActiveTrainingInstance(source.employeeId, target.date);
        }
        return true; // EXTRAS e AVAILABLE não exigem nada
    };

    const handleDragStart = (e: React.DragEvent, source: DragSource) => {
        if (!canManageSchedule) return;

        // O navegador fotografa a imagem de arraste ao FIM do dragstart. Nas
        // linhas de posto o painel do tooltip é descendente do elemento
        // arrastável, então, se ainda estiver no DOM, entra na foto e o nome
        // aparece longe do cursor. Esconder pelo React não resolve: o setState
        // só vale no próximo render, depois da foto. Daí a escrita direta no
        // DOM — o elemento é desmontado logo em seguida pelo próprio tooltip.
        const tooltipPanel = e.currentTarget.querySelector('[data-employee-tooltip]');
        if (tooltipPanel instanceof HTMLElement) tooltipPanel.style.display = 'none';

        dragSourceRef.current = source;
        setDraggingEmployeeId(source.employeeId);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', source.employeeId);
    };

    const handleDragEnd = () => {
        dragSourceRef.current = null;
        setDraggingEmployeeId(null);
        trainingCheckCacheRef.current.clear();
    };

    const handleDragOverZone = (e: React.DragEvent, target: DragTarget) => {
        if (!isValidDropTarget(target)) return;
        e.preventDefault(); // sem isto o navegador recusa a solta
        e.dataTransfer.dropEffect = 'move';
    };

    /**
     * Executa a solta. Escreve UMA única vez, com o array final já montado —
     * duas chamadas sequenciais fariam a segunda ser calculada sobre um
     * allocations defasado e uma perna da permuta sobrescreveria a outra.
     */
    const handleDropOnZone = async (e: React.DragEvent, target: DragTarget) => {
        e.preventDefault();
        const source = dragSourceRef.current;
        handleDragEnd();
        if (!source || !canManageSchedule) return;
        if (!isSameShift(source, target) || isNoOpDrop(source, target)) return;
        // `source` explícito: o ref já foi zerado por handleDragEnd acima.
        // Sem feedback aqui de propósito: handleDragOverZone só chama preventDefault
        // quando o alvo já é válido, e um dragover não cancelado nunca gera drop —
        // este guard nunca é alcançado com alvo inválido na prática.
        if (!isValidDropTarget(target, source)) return;

        // --- VALIDAÇÕES DO EMPREGADO ARRASTADO (com confirmação) ---
        const isManagerOrAdmin =
            currentUser?.role === UserRole.ADMIN || currentUser?.role === UserRole.GERENTE;

        if (target.zone === 'STATION') {
            const station = workStations.find(s => s.id === target.stationId);
            const employee = employeesById.get(source.employeeId);
            if (!station || !employee) return;

            const displacedForCheck = (allocationsIndex[`${target.date}|${target.shiftId}|${target.stationId}`] || [])
                .find(a => a.position === target.position);

            if (isTeamExclusivelyInexperiencedAfterChange({
                candidateEmployee: employee,
                station,
                dateStr: target.date,
                shiftId: target.shiftId,
                allocations,
                employees,
                workStationConfigs,
                replacedEmployeeId: displacedForCheck?.employeeId,
            })) {
                if (!isManagerOrAdmin) {
                    await confirm({
                        message: `Bloqueio: O posto "${station.name}" não pode ficar sem ninguém com Visão Sistêmica (VS) ou Plena (VP). Apenas Gerentes podem autorizar esta configuração.`,
                        confirmOnly: true, confirmLabel: 'Entendi', isDanger: true,
                    });
                    return;
                }
                const proceed = await confirm({
                    message: `Atenção: A equipe alocada no posto "${station.name}" ficará sem ninguém com Visão Sistêmica (VS) ou Plena (VP). Deseja autorizar esta configuração de risco?`,
                    confirmLabel: 'Autorizar', cancelLabel: 'Cancelar', isDanger: true,
                });
                if (!proceed) return;
            }
        }

        // --- OCUPANTE DESLOCADO (validado em silêncio) ---
        let displacedAllocation: DailyAllocation | undefined;
        let displacedOutcome: DisplacedOutcome | undefined;

        if (target.zone === 'STATION') {
            displacedAllocation = (allocationsIndex[`${target.date}|${target.shiftId}|${target.stationId}`] || [])
                .find(a => a.position === target.position);

            if (displacedAllocation) {
                const displacedEmp = employeesById.get(displacedAllocation.employeeId);
                const sourceStation = canReciprocate(source)
                    ? workStations.find(s => s.id === source.stationId)
                    : undefined;

                const canSwap = !!displacedEmp && !!sourceStation &&
                    hasKnowledgeForStationOnDate(displacedEmp.id, sourceStation.id, target.date) &&
                    !isTeamExclusivelyInexperiencedAfterChange({
                        candidateEmployee: displacedEmp,
                        station: sourceStation,
                        dateStr: target.date,
                        shiftId: target.shiftId,
                        allocations,
                        employees,
                        workStationConfigs,
                        replacedEmployeeId: source.employeeId,
                    });

                displacedOutcome = canSwap ? { kind: 'SWAP' } : { kind: 'AVAILABLE' };
                if (!canSwap && displacedEmp) {
                    toast.info(`${displacedEmp.shortName} voltou para Disponíveis.`);
                }
            }
        }

        const finalAllocations = buildDragAllocations({
            allocations,
            source,
            target,
            displacedAllocation,
            displacedOutcome,
            sectorId,
            newAllocationId: crypto.randomUUID(),
        });

        // 7º dia: só pesa para quem entra no turno (veio de Disponíveis). Trocar
        // de posto no mesmo turno não muda quantos dias a pessoa trabalha.
        const listaAGravar = await resolverExcecoesTrabalhistas(finalAllocations, 'unica');
        if (!listaAGravar) return;

        onUpdateAllocations(listaAGravar, { method: 'DRAG_SWAP' });
    };

    /**
     * Abre o modal de alocação ao clicar em uma célula da escala.
     *
     * OTIMIZAÇÃO INP: abrir o modal monta o AllocationModal inteiro e re-renderiza
     * a grade. Feito de forma síncrona, isso bloqueia a pintura e o clique chega a
     * ~500ms. Em `startTransition` o navegador pinta a resposta ao clique primeiro
     * e o React monta o modal em seguida, em prioridade menor.
     */
    const handleCellClick = (date: Date, shiftId: string, stationId: string, stationName: string, isSingleColumn: boolean, rowIndex: number, type: 'SHIFT' | 'ADM', employeeId?: string) => {
        if (!canManageSchedule) return; // Modo apenas leitura
        const dateStr = toLocalISOString(date);
        React.startTransition(() => {
            setSelectedCell({ date: dateStr, shiftId, stationId, stationName, isSingleColumn, rowIndex, type, employeeId });
            setShowModal(true);
        });
    };

    /**
     * Executa a alocação de um funcionário em um posto.
     * Inclui validações de conhecimento técnico e leis trabalhistas.
     */
    const handleAllocate = async (employeeId: string, status: 'NORMAL' | 'EXTRA' | 'PERMUTA' | 'ABSENT' | 'OFF', details?: any) => {
        if (!selectedCell) return;

        // 1. Validar Requisito de Conhecimento (Treinamento)
        const station = [...workStations, ...adminStations].find(s => s.id === selectedCell.stationId);
        const employee = employees.find(e => e.id === employeeId);

        // Pular validação de conhecimento para postos de sistema/treinamento
        const isTrainingPost = selectedCell.stationId === sectorSystemIds?.STATION_TRAINING || selectedCell.stationId === sectorSystemIds?.STATION_ADM_TRAINING;

        if (station && employee && (station.trainingDurationHours ?? 0) > 0 && !isTrainingPost) {
            const validationResult = validateStationKnowledgeRequirement(employee, station, selectedCell.date);
            if (!validationResult.isValid) {
                await confirm({
                    title: 'Requisito de Conhecimento',
                    message: validationResult.message || '',
                    confirmOnly: true,
                    confirmLabel: 'Entendido'
                });
                return;
            }
        }

        // 3. LIMPEZA: Remover este funcionário de qualquer outro posto no mesmo turno
        const cleanedAllocations = allocations.filter(a =>
            !(a.date === selectedCell.date && a.shiftId === selectedCell.shiftId && a.employeeId === employeeId) &&
            !(a.date === selectedCell.date && a.shiftId === selectedCell.shiftId && a.stationId === selectedCell.stationId && a.position === selectedCell.rowIndex)
        );

        const newAllocation: DailyAllocation = {
            id: crypto.randomUUID(),
            sectorId: sectorId,
            date: selectedCell.date,
            shiftId: selectedCell.shiftId,
            stationId: selectedCell.stationId,
            employeeId: employeeId,
            status: status,
            position: selectedCell.rowIndex,
            details: details
        };

        // 2. 7 dias consecutivos (a lista final, depois da limpeza acima)
        const listaAGravar = await resolverExcecoesTrabalhistas([...cleanedAllocations, newAllocation], 'unica');
        if (!listaAGravar) return;

        onUpdateAllocations(listaAGravar, { method: 'MANUAL' });
        setShowModal(false);
    };

    /**
     * Remove uma alocação manual.
     */
    const handleRemoveAllocation = () => {
        if (!selectedCell) return;

        // Filtra a lista removendo a alocação que corresponde aos critérios da célula selecionada
        const newAllocations = allocations.filter(a =>
            !(a.date === selectedCell.date &&
                a.shiftId === selectedCell.shiftId &&
                a.stationId === selectedCell.stationId &&
                (a.position === selectedCell.rowIndex || a.employeeId === selectedCell.employeeId))
        );

        onUpdateAllocations(newAllocations, { method: 'MANUAL' });
        setShowModal(false);
    };

    const confirm = useConfirm();
    const toast = useToast();

    // --- PEDIDOS DE PERMUTA (aba Permutas de Meus Dados) ---
    // A supervisão não aprova o pedido direto: "Analisar" leva a escala até o dia
    // e abre a célula de quem sai no modo permuta, com o colega em destaque. A
    // permuta é gravada pelo fluxo de sempre (handleCreatePermuta, com as
    // validações do AllocationModal), e só depois o pedido vira APROVADO.
    const hojeStr = getTodayLocal();
    const { data: pedidosPermuta = [] } = useShiftSwapRequests(canManageSchedule ? sectorId : undefined, hojeStr);
    const swapMutations = useShiftSwapMutations(sectorId);
    const pedidosPendentes = useMemo(
        () => pedidosPermuta.filter(p => isPendente(p.status) && !isExpirado(p, hojeStr)),
        [pedidosPermuta, hojeStr],
    );
    const qtdAguardandoDecisao = useMemo(
        () => pedidosPendentes.filter(p => p.status === 'AGUARDANDO_APROVACAO').length,
        [pedidosPendentes],
    );
    const [showSwapModal, setShowSwapModal] = useState(false);
    /** Pedido esperando a janela de alocações chegar até a data dele. */
    const [pedidoEmAnalise, setPedidoEmAnalise] = useState<ShiftSwapRequest | null>(null);
    /** Pedido cuja célula está aberta no AllocationModal. */
    const [pedidoNaCelula, setPedidoNaCelula] = useState<ShiftSwapRequest | null>(null);

    const handleAnalisarPedido = (pedido: ShiftSwapRequest) => {
        setShowSwapModal(false);
        setPedidoEmAnalise(pedido);
        setStartDate(new Date(pedido.date + 'T00:00:00'));
    };

    // Abre a célula quando as alocações do dia do pedido estiverem em mãos.
    useEffect(() => {
        if (!pedidoEmAnalise || isFetching) return;
        const p = pedidoEmAnalise;
        if (!allocations.some(a => a.date === p.date)) return; // janela ainda não chegou lá
        setPedidoEmAnalise(null);
        const aloc = allocations.find(a =>
            a.date === p.date && a.shiftId === p.shiftId && a.stationId === p.stationId && a.employeeId === p.origemEmployeeId);
        if (!aloc) {
            const quem = employeesById.get(p.origemEmployeeId);
            toast.error(`${quem?.shortName || 'Quem pediu'} não está mais nesse turno e posto. Recuse o pedido ou ajuste a escala.`);
            return;
        }
        const date = new Date(p.date + 'T00:00:00');
        const station = workStations.find(s => s.id === aloc.stationId);
        setPedidoNaCelula(p);
        handleCellClick(date, p.shiftId, aloc.stationId, station?.name || '', getVisibleShiftsForDate(date).length === 1, aloc.position || 0, 'SHIFT', p.origemEmployeeId);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pedidoEmAnalise, allocations, isFetching]);

    // --- ORIGEM DE UMA NÃO CONFORMIDADE (alerta de Conformidade) ---
    // Registro (reforço, permuta, PHTT): o histórico do empregado, já editando-o.
    const abrirRegistroDaOcorrencia = (employeeId: string, recordId: string, data: string) => {
        if (!canManageSchedule) {
            setStartDate(new Date(data + 'T00:00:00'));
            toast.error('Sem permissão para editar registros: a escala foi levada até o dia do registro.');
            return;
        }
        setHistoryInitialRecordId(recordId);
        handleOpenHistory(employeeId, data);
    };

    // Alocação sem registro por trás: leva a grade até o dia e abre a célula,
    // como o "Analisar na escala" do pedido de permuta.
    const [alocacaoParaAbrir, setAlocacaoParaAbrir] = useState<DailyAllocation | null>(null);
    const queryClient = useQueryClient();
    const handleAbrirAlocacaoDaOcorrencia = useCallback((a: DailyAllocation) => {
        setAlocacaoParaAbrir(a);
        setStartDate(new Date(a.date + 'T00:00:00'));
    }, []);
    // Referência estável para o LaborComplianceAlert (React.memo): a função de
    // verdade usa estado do render e muda a cada um.
    const abrirRegistroRef = useRef(abrirRegistroDaOcorrencia);
    abrirRegistroRef.current = abrirRegistroDaOcorrencia;
    const handleAbrirRegistroDaOcorrencia = useCallback(
        (employeeId: string, recordId: string, data: string) => abrirRegistroRef.current(employeeId, recordId, data), []);
    useEffect(() => {
        if (!alocacaoParaAbrir || isFetching) return;
        const alvo = alocacaoParaAbrir;
        if (!allocations.some(a => a.date === alvo.date)) return; // janela ainda não chegou lá
        setAlocacaoParaAbrir(null);
        const aloc = allocations.find(a => a.id === alvo.id)
            || allocations.find(a => a.date === alvo.date && a.shiftId === alvo.shiftId && a.employeeId === alvo.employeeId);
        if (!aloc) {
            // O alerta foi calculado sobre dados que não batem mais com a escala
            // (caso real: empregados sem os PHTTs recém-lançados acusavam um
            // interstício que não existia). Rebusca as três bases — empregados,
            // janela da escala e a faixa do próprio alerta — para a conta ser
            // refeita e a linha sair sozinha se não for mais não conformidade.
            queryClient.invalidateQueries({ queryKey: [...EMPLOYEES_QUERY_KEY, sectorId] });
            queryClient.invalidateQueries({ queryKey: [ALLOCATIONS_QUERY_KEY[0], sectorId] });
            queryClient.invalidateQueries({ queryKey: [ALLOCATIONS_RANGE_QUERY_KEY[0], sectorId] });
            toast.error('A alocação que gerou a não conformidade não está mais na escala. O alerta está sendo recalculado com os dados atuais.');
            return;
        }
        const date = new Date(aloc.date + 'T00:00:00');
        const isAdm = adminStations.some(s => s.id === aloc.stationId);
        const station = [...workStations, ...adminStations].find(s => s.id === aloc.stationId);
        handleCellClick(date, aloc.shiftId, aloc.stationId, station?.name || '', getVisibleShiftsForDate(date).length === 1, aloc.position || 0, isAdm ? 'ADM' : 'SHIFT', aloc.employeeId);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [alocacaoParaAbrir, allocations, isFetching]);
    useEffect(() => {
        if (!alocacaoParaAbrir) return;
        const timer = setTimeout(() => {
            setAlocacaoParaAbrir(null);
            toast.error('Não foi possível abrir a alocação. Navegue até a data e abra a célula manualmente.');
        }, 15000);
        return () => clearTimeout(timer);
    }, [alocacaoParaAbrir]);

    // Rede de segurança: dia sem nenhuma alocação nunca "chega" — não deixa o pedido pendurado.
    useEffect(() => {
        if (!pedidoEmAnalise) return;
        const timer = setTimeout(() => {
            setPedidoEmAnalise(null);
            toast.error('Não foi possível abrir o turno do pedido. Navegue até a data e abra a célula manualmente.');
        }, 15000);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pedidoEmAnalise]);

    const urlDoDia = (date: string) =>
        currentSector ? `/${slugify(currentSector.name)}/${VIEW_SLUGS[View.DAILY]}/${date}` : undefined;

    const handleRecusarPedido = async (p: ShiftSwapRequest, observacao: string) => {
        try {
            await swapMutations.decidir.mutateAsync({ id: p.id, aprovar: false, observacao });
            toast.success('Pedido de permuta recusado.');
            pushService.send({
                sectorId,
                employeeIds: [p.origemEmployeeId, p.substitutoEmployeeId],
                title: '❌ Permuta não aprovada',
                body: `A supervisão não aprovou a permuta de ${p.date.split('-').reverse().join('/')}${observacao.trim() ? `: ${observacao.trim()}` : '.'}`,
                url: urlDoDia(p.date),
                tag: `permuta-${p.id}`,
                eventType: 'SHIFT_SWAP_DECISION',
            });
            auditService.logUsability('CLICK', { id: currentUser.id, name: currentUser.name, sectorId }, {
                feature: UsageFeature.SHIFT_SWAP_DECISION, aprovado: false,
            });
        } catch (err: any) {
            toast.error(err?.message || 'Não foi possível recusar o pedido.');
        }
    };


    // --- CANDIDATURAS A REFORÇO 🙋🏽 (Lista de Reforços / Meus Dados) ---
    // O empregado se candidata; aqui a supervisão vê os candidatos de cada vaga
    // na ordem em que se candidataram e autoriza em um clique. O reforço é
    // gravado por `handleCreateReforcoWithAllocation` (7º dia, interstício,
    // prazo) depois da trava de HE, e só então a candidatura vira AUTORIZADA.
    // Quem é empregado (tem vínculo) também lê: a grade mostra a ele o 🙋🏽 das
    // vagas em que pode entrar e a posição dele na fila.
    const meuEmpregadoId = (currentUser as { employeeId?: string }).employeeId;
    const { data: candidaturas = [] } = useReinforcementApplications(canManageSchedule || meuEmpregadoId ? sectorId : undefined, hojeStr);
    const candidaturaMutations = useReinforcementApplicationMutations(sectorId);
    const filaCandidaturas = useMemo(() => candidaturasPorVaga(candidaturas, hojeStr), [candidaturas, hojeStr]);
    const totalCandidaturas = useMemo(() => {
        let n = 0;
        filaCandidaturas.forEach(l => { n += l.length; });
        return n;
    }, [filaCandidaturas]);
    const [showCandidaturasModal, setShowCandidaturasModal] = useState(false);
    const [candidaturaEmFoco, setCandidaturaEmFoco] = useState<string | null>(null);
    const abrirCandidaturas = (chave: string | null) => {
        setCandidaturaEmFoco(chave);
        setShowCandidaturasModal(true);
    };

    // --- 🙋🏽 DO EMPREGADO NA GRADE ---
    // As vagas visíveis (liberadas, com vaga) em que a pessoa logada pode entrar,
    // pelas mesmas regras da Lista (`motivoDeInelegibilidade`). A janela do App
    // acompanha a data vista — é exatamente o que a grade mostra, com a margem
    // do 7º dia. Uma conta por vaga aberta visível, para uma pessoa só.
    const meuEmpregado = meuEmpregadoId ? employeesById.get(meuEmpregadoId) : undefined;
    const minhasVagas = useMemo(() => {
        const mapa = new Map<string, { postos: string[] }>();
        const modo = modoCandidatura(generalSettings);
        if (modo === 'OFF' || !meuEmpregado || meuEmpregado.status === 'INACTIVE') return mapa;
        const minhas = allocations.filter(a => a.employeeId === meuEmpregado.id);
        const ctx: ContextoCandidatura = {
            sectorId, shifts, shiftCycles, shiftGroups, allocations, stopAllocations,
            extraHolidays: currentSector?.extra_holidays,
            hoje: hojeStr,
            prazoDias: generalSettings.max_days_future_reinforcement || 30,
            limiteHorasExtras: generalSettings.max_reinforcement_hours_per_month || 40,
            horasReforcoAdm: generalSettings.admin_reinforcement_hours_default || 8,
            exigirLiberacao: exigeLiberacao(modo),
        };
        reinforcementNeedsByShift.forEach((need, chave) => {
            // A liberação (e o grupo prioritário, no modo TODAS) fica com a regra.
            if (need.vacancies <= 0 || need.date < hojeStr) return;
            if (motivoDeInelegibilidade(meuEmpregado, need, ctx, minhas) !== null) return;
            mapa.set(chave, { postos: postosParaRpc(meuEmpregado, need) });
        });
        return mapa;
    }, [meuEmpregado, reinforcementNeedsByShift, allocations, stopAllocations, sectorId, shifts, shiftCycles, shiftGroups,
        currentSector?.extra_holidays, hojeStr, generalSettings.max_days_future_reinforcement,
        generalSettings.max_reinforcement_hours_per_month, generalSettings.admin_reinforcement_hours_default, generalSettings.reinforcement_application_mode]);
    const minhaCandidaturaPorVaga = useMemo(() => {
        const mapa = new Map<string, CandidaturaOrdenada>();
        if (!meuEmpregadoId) return mapa;
        filaCandidaturas.forEach((lista, chave) => {
            const minha = lista.find(c => c.employeeId === meuEmpregadoId);
            if (minha) mapa.set(chave, minha);
        });
        return mapa;
    }, [filaCandidaturas, meuEmpregadoId]);

    const descreverVaga = (chave: string) => {
        const [date, shiftId] = chave.split('|');
        const turno = (getShiftCycleAt(shiftCycles, date)?.shiftsConfig || shifts).find(t => t.id === shiftId);
        return `${turno?.name || shiftId} de ${date.split('-').reverse().join('/')}`;
    };

    const candidatarPelaGrade = async (chave: string) => {
        const vaga = minhasVagas.get(chave);
        if (!vaga) return;
        const ok = await confirm({
            title: `${EMOJI_CANDIDATURA} Candidatar-se ao reforço`,
            message: `Candidatar-se ao ${descreverVaga(chave)}?\n\nA supervisão vê os candidatos na ordem em que se candidataram e decide na escala.`,
            confirmLabel: 'Candidatar-me',
            cancelLabel: 'Cancelar',
        });
        if (!ok) return;
        const [date, shiftId] = chave.split('|');
        try {
            await candidaturaMutations.candidatar.mutateAsync({ date, shiftId, postos: vaga.postos });
            const posicao = (filaCandidaturas.get(chave)?.length || 0) + 1;
            toast.success(`Candidatura enviada. Você é o ${ordinal(posicao)} candidato.`);
            auditService.logUsability('CLICK', { id: currentUser.id, name: currentUser.name, sectorId }, {
                feature: UsageFeature.REINFORCEMENT_APPLICATION, acao: 'candidatar', origem: 'grade',
            });
        } catch (err: any) {
            toast.error(err?.message || 'Não foi possível enviar a candidatura.');
        }
    };

    const cancelarPelaGrade = async (c: CandidaturaOrdenada) => {
        const ok = await confirm({
            title: 'Cancelar candidatura',
            message: `Você é o ${ordinal(c.posicao)} candidato ao ${descreverVaga(chaveVaga(c.date, c.shiftId))}. Cancelar? Se mudar de ideia, volta para o fim da fila.`,
            confirmLabel: 'Cancelar candidatura',
            cancelLabel: 'Manter',
            isDanger: true,
        });
        if (!ok) return;
        try {
            await candidaturaMutations.cancelar.mutateAsync(c.id);
            toast.success('Candidatura cancelada.');
            auditService.logUsability('CLICK', { id: currentUser.id, name: currentUser.name, sectorId }, {
                feature: UsageFeature.REINFORCEMENT_APPLICATION, acao: 'cancelar', origem: 'grade',
            });
        } catch (err: any) {
            toast.error(err?.message || 'Não foi possível cancelar.');
        }
    };

    // Vindo do 🙋🏽 de um card da Lista de Reforços.
    useEffect(() => {
        if (!canManageSchedule) return;
        const chave = consumirPedidoDeAbertura();
        if (chave) abrirCandidaturas(chave);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [canManageSchedule]);

    // As vagas das candidaturas podem estar fora dos dias visíveis e da janela
    // da âncora: a busca é própria (hoje..prazo, com a margem do 7º dia) e a
    // conta só roda com o modal aberto.
    const faixaCandidatura = useMemo(
        () => faixaDaCandidatura(hojeStr, generalSettings.max_days_future_reinforcement || 30),
        [hojeStr, generalSettings.max_days_future_reinforcement],
    );
    const { data: alocacoesCandidatura, isFetching: carregandoCandidatura } = useAllocationsInRange(
        showCandidaturasModal && canManageSchedule ? sectorId : undefined, faixaCandidatura.inicio, faixaCandidatura.fim,
    );
    const alocacoesDaFaixa = alocacoesCandidatura?.daily;
    const paradasDaFaixa = alocacoesCandidatura?.stop;
    const needsDasCandidaturas = useMemo(() => {
        if (!showCandidaturasModal || totalCandidaturas === 0 || !alocacoesDaFaixa) return new Map<string, ReturnType<typeof calculateReinforcementNeeds>[number]>();
        const needs = calculateReinforcementNeeds(
            employees, workStations, alocacoesDaFaixa, shiftCycles, new Date(),
            generalSettings.max_days_future_reinforcement || 30,
            generalSettings.autoReleaseReinforcementDays || 0,
            reinforcementJustifications,
            { enabled: generalSettings.sudden_vacancy_countdown_enabled || false, percentage: generalSettings.sudden_vacancy_countdown_percentage || 0.3 },
            workStationConfigs,
            { identificarCoberturaInterna: false },
        );
        return new Map(needs.map(n => [chaveVaga(n.date, n.shift.id), n]));
    }, [showCandidaturasModal, totalCandidaturas, employees, workStations, alocacoesDaFaixa, shiftCycles, generalSettings, reinforcementJustifications, workStationConfigs]);

    const vagasComCandidatos = useMemo<VagaComCandidatos[]>(() => {
        const lista: VagaComCandidatos[] = [];
        filaCandidaturas.forEach((candidatos, chave) => {
            const [date, shiftId] = chave.split('|');
            const turno = (getShiftCycleAt(shiftCycles, date)?.shiftsConfig || shifts).find(t => t.id === shiftId);
            lista.push({ chave, date, shiftId, shiftName: turno?.name || shiftId, startTime: turno?.startTime, need: needsDasCandidaturas.get(chave), candidatos });
        });
        return lista.sort((a, b) => a.date.localeCompare(b.date) || (a.startTime || '').localeCompare(b.startTime || ''));
    }, [filaCandidaturas, needsDasCandidaturas, shiftCycles, shifts]);

    const contextoCandidatura = useMemo<ContextoCandidatura>(() => ({
        sectorId, shifts, shiftCycles, shiftGroups,
        allocations: alocacoesDaFaixa || [], stopAllocations: paradasDaFaixa || [],
        extraHolidays: currentSector?.extra_holidays,
        hoje: hojeStr,
        prazoDias: generalSettings.max_days_future_reinforcement || 30,
        limiteHorasExtras: generalSettings.max_reinforcement_hours_per_month || 40,
        horasReforcoAdm: generalSettings.admin_reinforcement_hours_default || 8,
        exigirLiberacao: exigeLiberacao(modoCandidatura(generalSettings)),
    }), [sectorId, shifts, shiftCycles, shiftGroups, alocacoesDaFaixa, paradasDaFaixa, currentSector?.extra_holidays, hojeStr, generalSettings]);

    const horasExtrasNoMes = (emp: Employee, date: string): number => {
        const [ano, mes] = date.split('-').map(Number);
        return calculateMonthReinforcementHours(
            emp.history?.records || [], shifts, mes - 1, ano, generalSettings.admin_reinforcement_hours_default || 8,
            alocacoesDaFaixa || allocations, reinforcementJustifications, sectorId, emp.id, paradasDaFaixa || stopAllocations, shiftCycles, emp, maintenanceStops,
        );
    };

    const avaliarCandidato = useCallback((c: CandidaturaOrdenada, vaga: VagaComCandidatos): AvaliacaoCandidato => {
        const emp = employeesById.get(c.employeeId);
        if (!emp) return { motivo: 'inativo', horasMes: 0, postos: [] };
        const horasMes = horasExtrasNoMes(emp, vaga.date);
        if (!vaga.need) return { motivo: 'sem_vaga', horasMes, postos: [] };
        const postos = postosQueAssume(emp, vaga.need).sort((a, b) => Number(b.isDirect) - Number(a.isDirect)).map(p => p.stationName);
        // Data passada/prazo/grupo e conhecimento valem também para quem autoriza.
        return { motivo: motivoDeInelegibilidade(emp, vaga.need, contextoCandidatura), horasMes, postos };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [employeesById, contextoCandidatura, maintenanceStops, reinforcementJustifications]);

    const justificativaInicial = useMemo(
        () => (showCandidaturasModal ? justificativaPadrao(employees, reinforcementJustifications) : ''),
        [showCandidaturasModal, employees, reinforcementJustifications],
    );

    const avisarDecisaoDaCandidatura = (c: CandidaturaOrdenada, vaga: VagaComCandidatos, aprovado: boolean, observacao?: string) => {
        const quando = `${vaga.shiftName} de ${vaga.date.split('-').reverse().join('/')}`;
        pushService.send({
            sectorId,
            employeeIds: [c.employeeId],
            title: aprovado ? '✅ Candidatura a reforço autorizada' : '❌ Candidatura a reforço não autorizada',
            body: aprovado
                ? `Seu reforço no ${quando} foi autorizado. Confira a escala.`
                : `A supervisão não autorizou seu reforço no ${quando}${observacao?.trim() ? `: ${observacao.trim()}` : '.'}`,
            url: urlDoDia(vaga.date),
            tag: `candidatura-${c.id}`,
            eventType: 'REINFORCEMENT_APPLICATION_DECISION',
        });
        auditService.logUsability('CLICK', { id: currentUser.id, name: currentUser.name, sectorId }, {
            feature: UsageFeature.REINFORCEMENT_APPLICATION_DECISION, aprovado, posicao: c.posicao,
        });
    };

    const handleAutorizarCandidatura = async (c: CandidaturaOrdenada, vaga: VagaComCandidatos, justificativaId: string) => {
        if (!canManageSchedule) return;
        const emp = employeesById.get(c.employeeId);
        const need = vaga.need;
        if (!emp || !need) {
            toast.error('A vaga não está mais aberta.');
            return;
        }
        if (!justificativaId && reinforcementJustifications.length > 0) {
            toast.error('Escolha a justificativa do reforço.');
            return;
        }
        // A gravação (7º dia, interstício, posição livre) confere sobre a
        // janela da escala: ela precisa cobrir o dia da vaga com folga.
        const margemAntes = new Date(vaga.date + 'T00:00:00'); margemAntes.setDate(margemAntes.getDate() - 7);
        const margemDepois = new Date(vaga.date + 'T00:00:00'); margemDepois.setDate(margemDepois.getDate() + 7);
        if (!allocationDateRange.min || toLocalISOString(margemAntes) < allocationDateRange.min || toLocalISOString(margemDepois) > allocationDateRange.max) {
            setStartDate(new Date(vaga.date + 'T00:00:00'));
            toast.info(`Abrindo a escala de ${vaga.date.split('-').reverse().join('/')} para conferir as regras. Clique em Autorizar de novo em instantes.`);
            return;
        }

        // 1. HE: mesma trava do painel de reforço do AllocationModal.
        const duracao = need.shift.duration || 8;
        const limite = generalSettings.max_reinforcement_hours_per_month || 40;
        const horasAntes = horasExtrasNoMes(emp, vaga.date);
        let details: Record<string, unknown> | undefined = {
            shiftId: need.shift.id,
            shiftName: need.shift.name,
            group: need.scheduledGroup,
            duration: duracao,
            justification_id: justificativaId || undefined,
            candidaturaId: c.id,
            candidaturaPosicao: c.posicao,
        };
        if (horasAntes + duracao > limite) {
            if (!podeAutorizarExcecaoTrabalhista) {
                await confirm({
                    message: `${emp.shortName} atingirá ${horasAntes + duracao}h de reforço neste mês (limite: ${limite}h). Só quem tem permissão para autorizar exceções trabalhistas pode lançar reforço acima do limite.`,
                    confirmOnly: true,
                    confirmLabel: 'Entendi',
                });
                return;
            }
            const ok = await confirm({
                message: `${emp.shortName} atingirá ${horasAntes + duracao}h de reforço neste mês (limite: ${limite}h, já possui ${horasAntes}h). Autorizar mesmo assim? A autorização fica registrada em seu nome.`,
            });
            if (!ok) return;
            details = carimbarAutorizacao(details, ['horasExtras'], currentUser);
        }

        // 2. Posto: o aberto que a pessoa conhece, na primeira posição livre;
        // senão vai para Disponíveis e a varinha monta o turno.
        const direto = postosQueAssume(emp, need).find(p => p.isDirect);
        let posicao = 0;
        if (direto) {
            const ocupadas = new Set((alocacoesDaFaixa || allocations)
                .filter(a => a.date === vaga.date && a.shiftId === need.shift.id && a.stationId === direto.stationId)
                .map(a => a.position));
            while (ocupadas.has(posicao)) posicao++;
        } else {
            const ok = await confirm({
                title: 'Montar o turno',
                message: `${emp.shortName} não conhece diretamente o posto aberto, mas conhece um posto que pode ceder alguém. O turno será remontado pela alocação automática para posicioná-lo. Continuar?`,
                confirmLabel: 'Autorizar e montar',
                cancelLabel: 'Cancelar',
            });
            if (!ok) return;
        }

        setShowCandidaturasModal(false);
        const gravado = await comSalvamento('Autorizando candidatura…', async () => {
            const ok = await handleCreateReforcoWithAllocation(
                emp.id, vaga.date, details, direto ? direto.stationId : 'AVAILABLE',
                { shiftId: need.shift.id, position: posicao },
            );
            if (ok && !direto) await handleAutoAllocateClick(new Date(vaga.date + 'T00:00:00'), need.shift.id);
            return ok;
        });
        if (!gravado) {
            setShowCandidaturasModal(true);
            return;
        }

        queryClient.invalidateQueries({ queryKey: ALLOCATIONS_RANGE_QUERY_KEY });
        try {
            await candidaturaMutations.decidir.mutateAsync({ id: c.id, aprovar: true });
            toast.success(`${EMOJI_CANDIDATURA} Candidatura de ${emp.shortName} (${ordinal(c.posicao)}) autorizada.`);
            avisarDecisaoDaCandidatura(c, vaga, true);
        } catch (err: any) {
            toast.error(`O reforço foi gravado, mas a candidatura não foi marcada como autorizada: ${err?.message || 'erro desconhecido'}`);
        }
    };

    const handleRecusarCandidatura = async (c: CandidaturaOrdenada, observacao: string, vaga?: VagaComCandidatos) => {
        try {
            await candidaturaMutations.decidir.mutateAsync({ id: c.id, aprovar: false, observacao });
            const v = vaga || vagasComCandidatos.find(x => x.candidatos.some(y => y.id === c.id));
            if (v) avisarDecisaoDaCandidatura(c, v, false, observacao);
            return true;
        } catch (err: any) {
            toast.error(err?.message || 'Não foi possível recusar a candidatura.');
            return false;
        }
    };

    const handleRecusarRestantes = async (vaga: VagaComCandidatos) => {
        const ok = await confirm({
            title: 'Recusar candidaturas',
            message: `A vaga do ${vaga.shiftName} de ${vaga.date.split('-').reverse().join('/')} já está preenchida. Recusar as ${vaga.candidatos.length} candidatura(s) restantes?`,
            confirmLabel: 'Recusar todas',
            isDanger: true,
        });
        if (!ok) return;
        let recusadas = 0;
        for (const c of vaga.candidatos) {
            if (await handleRecusarCandidatura(c, 'Vaga preenchida.', vaga)) recusadas++;
        }
        if (recusadas > 0) toast.success(`${recusadas} candidatura(s) recusada(s).`);
    };

    // --- 7º DIA CONSECUTIVO E INTERSTÍCIO ---
    // Mesma conta da sanitização (`utils/laborCompliance.ts`): o que passa aqui
    // passa lá, e o que é autorizado aqui chega lá carimbado. Uma conta diferente
    // em cada ponta deixaria a tela aceitar o que a gravação depois descarta.
    const podeAutorizarExcecaoTrabalhista = hasPermission(currentUser.role, Permission.AUTHORIZE_LABOR_EXCEPTIONS, sectorId);

    /**
     * Confere as alocações novas de `listaFinal` (pessoa que não estava no turno)
     * contra o 7º dia consecutivo e o interstício < 11h, e devolve a lista a
     * gravar: com o carimbo dos tipos autorizados, sem as que violam, ou `null`
     * para desistir.
     * - `unica`: ação de uma pessoa — sem permissão bloqueia; com permissão, Autorizar/Cancelar.
     * - `lote`: colar/replicar — sem permissão ignora quem viola; com permissão, Autorizar Tudo/Ignorar.
     *
     * Interstício contra o turno do PRÓPRIO grupo, em ação de uma pessoa: antes
     * de pedir autorização, sugere lançar a ausência nesse turno — é o caminho
     * certo quando a pessoa vai ser liberada dele, e aí não há interstício.
     */
    const ddmm = (iso: string) => { const [, m, d] = iso.split('-'); return `${d}/${m}`; };

    const contextoTrabalhista = (empregados: Map<string, Employee> = employeesById) => ({
        employeesById: empregados,
        stopAllocations,
        shiftCycles,
        shifts,
        extraHolidays: currentSector?.extra_holidays,
        hoje: getTodayLocal(),
    });

    /**
     * `empregadosDepois`: os empregados com os registros que a operação vai
     * gravar (permuta casada: as FOLGAS POR PERMUTA das duas pernas). Sem ele,
     * a conta usa os registros de hoje.
     */
    const resolverExcecoesTrabalhistas = async (listaFinal: DailyAllocation[], modo: 'unica' | 'lote', empregadosDepois?: Map<string, Employee>): Promise<DailyAllocation[] | null> => {
        const novas = alocacoesNovas(listaFinal, new Set(allocations.map(chaveTurnoPessoa)));
        if (novas.length === 0) return listaFinal;

        const ctx = contextoTrabalhista(empregadosDepois);
        const setimo = encontrarAlocacoesQueGeramSetimoDia(novas, listaFinal, ctx).violacoes;
        const inter = encontrarAlocacoesQueGeramIntersticio(novas, listaFinal, ctx).violacoes;
        if (setimo.length === 0 && inter.length === 0) return listaFinal;

        const tiposPorId = new Map<string, TipoAutorizacao[]>();
        setimo.forEach(v => tiposPorId.set(v.alocacao.id, ['setimoDia']));
        inter.forEach(v => tiposPorId.set(v.alocacao.id, [...(tiposPorId.get(v.alocacao.id) || []), 'intersticio']));
        const semViolacoes = () => listaFinal.filter(a => !tiposPorId.has(a.id));

        const nomeDe = (id: string) => employeesById.get(id)?.shortName || '?';
        const hhmm = (dt: Date) => `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
        const horas = (h: number) => `${String(h).replace('.', ',')}h`;
        const linhas = [
            ...setimo.map(({ alocacao, dias }) => `• ${nomeDe(alocacao.employeeId)} (${ddmm(alocacao.date)}): 7º dia consecutivo — ${dias} dias seguidos`),
            ...inter.map(({ alocacao, horasDescanso, conflito }) =>
                `• ${nomeDe(alocacao.employeeId)} (${ddmm(alocacao.date)}): interstício de ${horas(horasDescanso)} — outro turno em ${ddmm(conflito.data)} ${hhmm(conflito.inicio)}–${hhmm(conflito.fim)}`),
        ].join('\n');
        const dicaAusencia = inter.some(v => v.turnoProprio)
            ? '\n\nQuando o interstício é com o turno do próprio grupo da pessoa e ela vai ser liberada dele, lance primeiro a ausência nesse turno e depois faça a alocação.'
            : '';

        // Sugestão da ausência: só faz sentido numa ação sobre uma pessoa.
        const proprio = modo === 'unica' ? inter.find(v => v.turnoProprio) : undefined;
        if (proprio) {
            const nome = nomeDe(proprio.alocacao.employeeId);
            const lancarAusencia = await confirm({
                title: 'Interstício com o turno do próprio grupo',
                message: `O turno de ${ddmm(proprio.conflito.data)} das ${hhmm(proprio.conflito.inicio)} às ${hhmm(proprio.conflito.fim)} é da escala do próprio grupo de ${nome}, e esta alocação deixaria só ${horas(proprio.horasDescanso)} de descanso (mínimo 11h).\n\nSe ${nome} vai ser liberado desse turno, lance primeiro a ausência e depois refaça esta alocação — aí não há interstício.`,
                confirmLabel: 'Lançar ausência primeiro',
                cancelLabel: 'Continuar',
            });
            if (lancarAusencia) {
                handleOpenHistory(proprio.alocacao.employeeId, proprio.conflito.data, 'AUSENCIA');
                return null;
            }
        }

        if (!podeAutorizarExcecaoTrabalhista) {
            if (modo === 'unica') {
                toast.error(`Regra trabalhista:\n${linhas}\nSó quem tem permissão para autorizar exceções trabalhistas pode alocar.`);
                return null;
            }
            toast.info(`Ignorados por regra trabalhista (7º dia ou interstício < 11h):\n${linhas}${dicaAusencia}`);
            return semViolacoes();
        }

        const autorizado = await confirm({
            title: 'Violação de Regra Trabalhista',
            message: `A alocação viola regra trabalhista (considerando Paradas e Rotina):\n\n${linhas}${modo === 'lote' ? dicaAusencia : ''}\n\nDeseja autorizar excepcionalmente? A autorização fica registrada em seu nome.`,
            isDanger: true,
            confirmLabel: modo === 'unica' ? 'Autorizar' : 'Autorizar Tudo',
            cancelLabel: modo === 'unica' ? 'Cancelar' : 'Ignorar Violadores',
        });
        if (!autorizado) return modo === 'unica' ? null : semViolacoes();

        return listaFinal.map(a => {
            const tipos = tiposPorId.get(a.id);
            return tipos ? { ...a, details: carimbarAutorizacao(a.details, tipos, currentUser) } : a;
        });
    };

    /**
     * Para reforço e permuta, que gravam o registro REFORCO ANTES da alocação:
     * a checagem precisa vir antes do registro, senão sobra um reforço sem posto.
     * Devolve os `details` a usar (com carimbo, se autorizado) ou `false` para desistir.
     */
    const autorizarExcecoesDaCandidata = async (candidata: DailyAllocation): Promise<DailyAllocation['details'] | false> => {
        const resultado = await resolverExcecoesTrabalhistas([...allocations, candidata], 'unica');
        if (!resultado) return false;
        return resultado.find(a => a.id === candidata.id)?.details ?? candidata.details;
    };

    // --- ALOCAÇÃO AUTOMÁTICA MENSAL ---
    /**
     * Realiza a alocação automática para todo o mês da data selecionada.
     */
    const handleAutoAllocateMonthClick = async () => {
        if (!canManageSchedule) return;

        const year = startDate.getFullYear();
        const month = startDate.getMonth();
        const monthName = new Intl.DateTimeFormat('pt-BR', { month: 'long' }).format(startDate);

        const ok = await confirm({
            message: `Deseja gerar a alocação automática para todo o mês de ${monthName} de ${year}? \n\nEsta ação preencherá as vagas baseando-se nas competências e na regra legal de 7 dias.`,
            confirmLabel: 'Iniciar Alocação',
            cancelLabel: 'Cancelar'
        });

        if (!ok) return;

        // Perguntar sobre a limpeza do mês
        const clearMonth = await confirm({
            message: `Deseja remover as alocações existentes do mês de ${monthName} antes de iniciar a nova escala? (Recomendado para "montar do zero")`,
            confirmLabel: 'Limpar e Iniciar',
            cancelLabel: 'Apenas Preencher Vagas',
            isDanger: true
        });

        setIsAllocatingMonth(true);
        setMonthAllocationProgress({ current: 0, total: 31 });

        // Pequeno delay para permitir que o UI mostre o estado de processamento antes da thread travar
        await new Promise(resolve => setTimeout(resolve, 100));

        try {
            const mes = mesDe(year, month);
            const { base: baseAllocations, novas: newAllocations } = montarInicializacaoMensal({
                mes,
                limpar: clearMonth,
                alocacoes: allocations,
                empregados: activeEmployees,
                workStations,
                shiftCycles,
                shifts,
                stopAllocations,
                stationReleaseMarkerId: sectorSystemIds.STATION_RELEASE_MARKER,
                workStationConfigs,
                // Nota: O setProgress aqui pode não ser visível se o bloqueio for total,
                // mas mantemos para consistência.
                onProgress: (day, total) => setMonthAllocationProgress({ current: day, total }),
            });

            if (newAllocations.length > 0) {
                const gravou = await onUpdateAllocations([...baseAllocations, ...newAllocations], { method: 'AUTO_ALLOCATION', feature: UsageFeature.AUTO_ALLOCATION_MONTH });
                // `false`: a gravação falhou e o App já avisou. Sem registrar o mês,
                // a inicialização automática ainda pode montá-lo.
                if (gravou === false) return;
                toast.success(`Inicialização de ${monthName} concluída! ${newAllocations.length} alocações geradas.`);
                // Registra o mês como montado: a inicialização automática não o refaz
                // (`monthly_init_runs`). Falhar aqui não desfaz a escala, só avisa no log.
                const { error: erroRegistro } = await supabase.rpc('registrar_inicializacao_manual', {
                    p_sector_id: sectorId, p_month: mes.inicio, p_alocacoes: newAllocations.length,
                });
                if (erroRegistro) logger.warn('Não registrou a inicialização manual do mês', { code: erroRegistro.code });
            } else {
                toast.info('Nenhuma nova alocação foi possível para este período.');
            }
        } catch (err) {
            logger.error('Erro na operação de alocação', { operation: 'allocation', error: err instanceof Error ? err.message : String(err) });
            toast.error('Erro ao processar alocação mensal.');
        } finally {
            setIsAllocatingMonth(false);
            setMonthAllocationProgress(null);
        }
    };

    // --- ALOCAÇÃO AUTOMÁTICA ---
    /**
     * Aciona o algoritmo de alocação automática para um turno específico.
     * Inclui validação em lote da regra de 7 dias para garantir conformidade legal.
     */
    const handleAutoAllocateClick = async (date: Date, shiftId: string) => {
        if (!canManageSchedule) return; // Modo apenas leitura
        const key = `${toLocalISOString(date)}-${shiftId}`;
        if (allocatingKey === key) return; // Previne cliques duplos acidentais

        setAllocatingKey(key);

        try {
            const dateStr = toLocalISOString(date);

            // 1. Limpeza Silenciosa: Filtrar alocações existentes para este turno
            // Preservando marcadores de sistema, treinamentos e extras (não devem ser removidos pela auto-alocação)
            const remainingAllocations = allocations.filter(a =>
                !(a.date === dateStr && a.shiftId === shiftId &&
                  a.stationId !== sectorSystemIds.STATION_RELEASE_MARKER &&
                  a.stationId !== sectorSystemIds.STATION_TRAINING &&
                  a.stationId !== sectorSystemIds.STATION_ADM_TRAINING &&
                  a.stationId !== sectorSystemIds.STATION_EXTRAS)
            );

            // 2. Validação em Lote da Regra de 7 Dias para todos os funcionários ativos
            const candidateIds = activeEmployees.map(e => e.id);
            const violations = await stopService.checkLaborLaw7DaysBatch(candidateIds, dateStr);

            // 3. Filtrar apenas funcionários que não violam a regra de 7 dias
            //    e que não estão alocados em treinamento ou extras para este turno
            const safeEmployees = activeEmployees.filter(e => {
                if (violations.has(e.id)) return false;
                const isInExcludedRow = allocations.some(a =>
                    a.date === dateStr && a.shiftId === shiftId && a.employeeId === e.id &&
                    (a.stationId === sectorSystemIds.STATION_TRAINING ||
                     a.stationId === sectorSystemIds.STATION_ADM_TRAINING ||
                     a.stationId === sectorSystemIds.STATION_EXTRAS)
                );
                return !isInExcludedRow;
            });

            // 4. Executar o algoritmo de alocação automática (autoAllocateShift)
            const activeShiftStations = getActiveStationsForDate(workStations, date);

            const newAllocations = autoAllocateShift(
                date,
                shiftId,
                safeEmployees,
                activeShiftStations,
                remainingAllocations,
                shiftCycles
            );

            if (newAllocations.length > 0) {
                onUpdateAllocations([...remainingAllocations, ...newAllocations], { method: 'AUTO_ALLOCATION', feature: UsageFeature.AUTO_ALLOCATION_SHIFT });

                if (violations.size > 0 && newAllocations.length < activeShiftStations.length) {
                    toast.info(`Nota: ${violations.size} funcionários foram ignorados para evitar a violação da regra de 7 dias consecutivos.`);
                }
            } else {
                // Se não gerou novas alocações, ainda aplicamos o remainingAllocations (limpeza)
                // para garantir que a varinha "limpou e tentou montar"
                onUpdateAllocations(remainingAllocations, { method: 'AUTO_ALLOCATION', feature: UsageFeature.AUTO_ALLOCATION_SHIFT });

                if (violations.size > 0) {
                    toast.error("Não há funcionários disponíveis que respeitem a regra de 7 dias consecutivos.");
                }
            }
        } catch (err) {
            toast.error('Erro ao processar alocação automática.');
        } finally {
            setAllocatingKey(null);
        }
    };

    // --- CONTROLE DE LIBERAÇÃO DE TURNO (REFORÇO) ---
    /**
     * Alterna o status de liberação de um turno.
     * Quando liberado, funcionários de outros grupos podem se candidatar a reforço.
     */
    const handleToggleRelease = (dateStr: string, shiftId: string) => {
        const sectorSystemIds = getSectorSystemIds(sectorId);

        // Verifica se já existe um marcador de liberação para este turno
        const existingMarker = allocations.find(a =>
            a.date === dateStr && a.shiftId === shiftId && a.stationId === sectorSystemIds.STATION_RELEASE_MARKER
        );

        if (existingMarker) {
            // Se existe, remove o marcador (Bloqueia o turno)
            const newAllocations = allocations.filter(a => a.id !== existingMarker.id);
            onUpdateAllocations(newAllocations);
        } else {
            // Se não existe, cria o marcador (Libera o turno)
            const markerAlloc: DailyAllocation = {
                id: crypto.randomUUID(),
                sectorId: sectorId,
                date: dateStr,
                shiftId: shiftId,
                stationId: sectorSystemIds.STATION_RELEASE_MARKER,
                employeeId: sectorSystemIds.EMPLOYEE_SYSTEM,
                status: 'NORMAL',
                position: 0
            };
            onUpdateAllocations([...allocations, markerAlloc]);
        }
    };

    // --- LIMPEZA DE TURNO ---
    /**
     * Remove todas as alocações de um turno específico.
     */
    const handleClearShiftAllocations = async (date: Date, shiftId: string) => {
        if (!canManageSchedule) return;
        const dateStr = toLocalISOString(date);
        const sectorSystemIds = getSectorSystemIds(sectorId);

        const hasAllocations = allocations.some(a => a.date === dateStr && a.shiftId === shiftId && a.stationId !== sectorSystemIds.STATION_RELEASE_MARKER);
        if (!hasAllocations) {
            await confirm({ message: 'Não há alocações neste turno para remover.', confirmOnly: true, confirmLabel: 'OK' });
            return;
        }

        const ok = await confirm({
            message: 'Tem certeza que deseja remover todas as alocações deste turno? Esta ação não pode ser desfeita automaticamente.',
            confirmLabel: 'Excluir Tudo',
            cancelLabel: 'Cancelar',
            isDanger: true
        });
        if (!ok) return;

        const cleaned = allocations.filter(a => {
            if (a.date !== dateStr || a.shiftId !== shiftId) return true;
            // Preservar marcadores de sistema
            if (a.stationId === sectorSystemIds.STATION_RELEASE_MARKER) return true;
            // Preservar apenas treinamentos prioritários
            if (a.stationId === sectorSystemIds.STATION_TRAINING) {
                const emp = employees.find(e => e.id === a.employeeId);
                return emp ? hasPriorityTraining(emp, dateStr) : false;
            }
            // Remover tudo o mais (extras, alocações de postos, treinamentos não-prioritários)
            return false;
        });
        onUpdateAllocations(cleaned);
    };

    /**
     * Determina se um turno está liberado para reforço (manual ou automático).
     */
    const getReleaseStatus = (date: Date, shiftId: string) => {
        const dateStr = toLocalISOString(date);
        const sectorSystemIds = getSectorSystemIds(sectorId);

        // 1. Encontrar Marcador no Banco
        const releaseMarker = allocations.find(a =>
            a.date === dateStr && a.shiftId === shiftId && a.stationId === sectorSystemIds.STATION_RELEASE_MARKER
        );

        const isManualReleased = !!releaseMarker;
        let isReleased = isManualReleased;
        let isManual = isManualReleased;

        // 2. Verificação de Liberação Automática
        if (!isReleased) {
            const daysSetting = generalSettings.autoReleaseReinforcementDays;
            if (daysSetting !== undefined && daysSetting > 0) {
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                const target = new Date(date);
                target.setHours(0, 0, 0, 0);

                const diffTime = target.getTime() - today.getTime();
                const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

                if (diffDays <= daysSetting) isReleased = true;
            }
        }

        // 3. Lógica de Vaga Repentina (Bloqueio Temporário)
        let isSuddenLocked = false;
        let secondsLeft = 0;
        if (isReleased && generalSettings.sudden_vacancy_countdown_enabled && releaseMarker?.details?.type === 'SUDDEN') {
            const createdAtRaw = (releaseMarker.details as any)?.timestamp || releaseMarker.createdAt;
            if (createdAtRaw) {
                const createdAt = new Date(createdAtRaw);
                const dateCycle = getShiftCycleAt(shiftCycles, date);
                const shift = dateCycle?.shiftsConfig?.find(s => (s.id || s.name) === shiftId);

                const [h, m] = (shift?.startTime || (shift?.name === 'DIA' ? '07:45' : '19:45')).split(':').map(Number);
                const shiftStart = new Date(dateStr + 'T00:00:00');
                shiftStart.setHours(h, m, 0, 0);

                const totalDiffMs = shiftStart.getTime() - createdAt.getTime();
                if (totalDiffMs > 0) {
                    const gracePeriodMs = totalDiffMs * (generalSettings.sudden_vacancy_countdown_percentage || 0.3);
                    const releaseAt = new Date(createdAt.getTime() + gracePeriodMs);

                    secondsLeft = Math.max(0, Math.floor((releaseAt.getTime() - currentTime.getTime()) / 1000));

                    // Buffer de 10s para jitter
                    if (currentTime.getTime() < (releaseAt.getTime() - 10000)) {
                        isReleased = false;
                        isSuddenLocked = true;
                    }
                }
            }
        }

        return {
            isReleased,
            isManual,
            isSuddenLocked,
            secondsLeft,
            description: (releaseMarker?.details as any)?.description
        };
    };

    // --- COPIAR E COLAR LAYOUT ---
    /**
     * Copia o layout de alocações de um turno para a área de transferência.
     */
    const handleCopyLayout = async (date: Date, shiftId: string) => {
        if (!canManageSchedule) return;
        const dateStr = toLocalISOString(date);
        const group = calculateShiftGroup(date, shiftId, false, shiftCycles);

        const sectorSystemIds = getSectorSystemIds(sectorId);
        const sourceAllocations = allocations.filter(a =>
            a.date === dateStr && a.shiftId === shiftId && a.stationId !== sectorSystemIds.STATION_RELEASE_MARKER
        );

        if (sourceAllocations.length === 0) {
            await confirm({ message: "Não há alocações neste turno para copiar.", confirmOnly: true, confirmLabel: 'OK' });
            return;
        }

        const items = sourceAllocations.map(a => ({
            stationId: a.stationId,
            employeeId: a.employeeId,
            status: a.status,
            position: a.position
        }));

        setClipboard({ items, sourceGroup: group });
        toast.success(`Copiado: ${items.length} alocações do grupo ${group}.`);
    };

    /**
     * Cola o layout copiado em um novo turno, validando disponibilidade e regras.
     */
    const handlePasteLayout = async (targetDate: Date, targetShiftId: string) => {
        if (!canManageSchedule) return;
        if (!clipboard) return;

        const targetDateStr = toLocalISOString(targetDate);
        const sectorSystemIds = getSectorSystemIds(sectorId);

        // 1. Validar se o turno de destino está vazio
        const hasExistingAllocations = allocations.some(a =>
            a.date === targetDateStr && a.shiftId === targetShiftId && a.stationId !== sectorSystemIds.STATION_RELEASE_MARKER
        );

        if (hasExistingAllocations) {
            await confirm({ message: "O turno de destino precisa estar vazio para colar. Limpe o turno antes.", confirmOnly: true, confirmLabel: 'OK' });
            return;
        }

        const targetGroup = calculateShiftGroup(targetDate, targetShiftId, false, shiftCycles);
        const newAllocations: DailyAllocation[] = [];
        let pastedCount = 0;

        // 2. Filtrar candidatos válidos (disponibilidade + conhecimento técnico)
        const candidatesIds: string[] = [];
        clipboard.items.forEach(item => {
            const employee = activeEmployees.find(e => e.id === item.employeeId);
            if (!employee) return;
            const isAvailable = isEmployeeAvailableForGroup(employee, targetDate, targetGroup, targetShiftId, shiftCycles, shifts);

            const station = allStations.find(s => s.id === item.stationId);
            const { hasKnowledge } = getEmployeeStatusOnDate(employee, targetDate, station?.name);

            if (isAvailable && hasKnowledge) {
                candidatesIds.push(employee.id);
            }
        });

        const allowedIds = new Set(candidatesIds);

        // 4. Criar novas alocações para os funcionários permitidos
        clipboard.items.forEach(item => {
            if (!allowedIds.has(item.employeeId)) return;

            newAllocations.push({
                id: crypto.randomUUID(),
                sectorId: sectorId,
                date: targetDateStr,
                shiftId: targetShiftId,
                stationId: item.stationId,
                employeeId: item.employeeId,
                status: item.status,
                position: item.position
            });
            pastedCount++;
        });

        if (pastedCount > 0) {
            // 5. 7 dias consecutivos, em lote: sem permissão, quem viola fica de fora
            const listaAGravar = await resolverExcecoesTrabalhistas([...allocations, ...newAllocations], 'lote');
            if (!listaAGravar) return;
            onUpdateAllocations(listaAGravar, { method: 'LAYOUT_PASTE' });
        } else {
            await confirm({ message: "Nenhum empregado da cópia está disponível ou possui conhecimento para este dia/turno.", confirmOnly: true, confirmLabel: 'Ok' });
        }
    };

    /**
     * Busca o dia útil anterior a uma data, ignorando fins de semana e feriados.
     * Possui limite de segurança de 10 iterações.
     */
    const getPreviousWorkingDay = (date: Date): Date | null => {
        let current = new Date(date);
        for (let i = 0; i < 10; i++) {
            current.setDate(current.getDate() - 1);
            if (!isNonWorkingDay(current)) {
                return current;
            }
        }
        return null;
    };

    /**
     * Replica as alocações de Treinamento ADM do dia útil anterior para o dia atual.
     * Valida os requisitos de status (TREINAMENTO, PHTT ADM e disponibilidade).
     */
    const handleReplicatePreviousAdmTraining = async (targetDate: Date) => {
        if (!canManageSchedule) return;

        const prevWorkingDay = getPreviousWorkingDay(targetDate);
        if (!prevWorkingDay) {
            toast.error("Não foi possível encontrar um dia útil anterior num intervalo de 10 dias.");
            return;
        }

        const dateStr = toLocalISOString(targetDate);
        const prevDateStr = toLocalISOString(prevWorkingDay);
        const sectorSystemIds = getSectorSystemIds(sectorId);

        // 1. Identificar alocações de origem (dia útil anterior) no posto ADM Training
        const sourceAllocations = allocations.filter(a =>
            a.date === prevDateStr &&
            a.stationId === sectorSystemIds.STATION_ADM_TRAINING
        );

        if (sourceAllocations.length === 0) {
            toast.info(`Não há alocações de treinamento ADM no dia útil anterior (${prevWorkingDay.toLocaleDateString('pt-BR')}).`);
            return;
        }

        // 2. Identificar alocações já existentes no destino
        const targetAllocations = allocations.filter(a =>
            a.date === dateStr &&
            a.stationId === sectorSystemIds.STATION_ADM_TRAINING
        );

        const targetEmployeeIds = new Set(targetAllocations.map(a => a.employeeId));
        const toReplicate = sourceAllocations.filter(a => !targetEmployeeIds.has(a.employeeId));

        if (toReplicate.length === 0) {
            toast.info("Todos os colaboradores do dia anterior já estão alocados no dia de hoje.");
            return;
        }

        const newAllocations: DailyAllocation[] = [];
        const errors: string[] = [];
        const successNames: string[] = [];

        // 3. Validar requisitos para cada colaborador
        for (const alloc of toReplicate) {
            const emp = employeesById.get(alloc.employeeId);
            if (!emp) continue;

            // Requisito 1: Treinamento ativo na data de destino
            const hasTraining = (emp.history?.records || []).some(r =>
                r.type === 'TREINAMENTO' &&
                r.startDate <= dateStr &&
                (!r.endDate || r.endDate >= dateStr)
            );

            if (!hasTraining) {
                errors.push(`${emp.shortName}: Sem TREINAMENTO ativo no destino.`);
                continue;
            }

            // Requisito 2: ADM ativo na data de destino
            const empGroup = getEffectiveGroupOnDate(emp, targetDate);
            const isAdm = empGroup === 'ADM';

            if (!isAdm) {
                errors.push(`${emp.shortName}: Sem Grupo ADM ativo.`);
                continue;
            }

            // Requisito 3: Não estar alocado em nenhum outro lugar no dia de destino
            const isAlreadyAllocatedElsewhere = allocations.some(a =>
                a.date === dateStr &&
                a.employeeId === emp.id
            );

            if (isAlreadyAllocatedElsewhere) {
                errors.push(`${emp.shortName}: Já alocado em outra atividade.`);
                continue;
            }

            // Prepara a nova alocação
            const newAllocId = crypto.randomUUID();
            const details = { ...(alloc.details || {}) };

            newAllocations.push({
                id: newAllocId,
                sectorId: sectorId,
                date: dateStr,
                shiftId: alloc.shiftId, // Tenta manter o turno original ou usa o primeiro disponível do dia
                stationId: sectorSystemIds.STATION_ADM_TRAINING,
                employeeId: emp.id,
                status: 'EXTRA',
                position: targetAllocations.length + newAllocations.length, // Empilha após os existentes
                details: details
            });

            successNames.push(emp.shortName);
        }

        // 4. Validação da Regra Trabalhista (7 dias)
        if (newAllocations.length > 0) {
            // Mesma regra dos demais caminhos: antes, aqui qualquer perfil confirmava.
            const listaAGravar = await resolverExcecoesTrabalhistas([...allocations, ...newAllocations], 'lote');
            if (!listaAGravar) return;

            // 5. Aplicar mudanças
            onUpdateAllocations(listaAGravar, { method: 'ADM_TRAINING_REPLICATION' });

            const replicados = new Set(listaAGravar.map(a => a.id));
            const nomesReplicados = newAllocations.filter(a => replicados.has(a.id)).map(a => employeesById.get(a.employeeId)?.shortName || '?');
            if (nomesReplicados.length > 0) toast.success(`Replicação concluída: ${nomesReplicados.join(', ')}.`);
        }

        // 6. Exibir erros se houver
        if (errors.length > 0) {
            errors.forEach(err => toast.error(err));
        }
    };

    // --- HANDLERS DE HISTÓRICO ---
    /**
     * Abre o modal de histórico de um funcionário.
     */
    const handleOpenHistory = (empId: string, date?: string, initialRecordType?: string) => {
        if (!canManageSchedule) return;
        setHistoryEmployeeId(empId);
        setHistoryContextDate(date);
        setHistoryInitialRecordType(initialRecordType);
    };

    /**
     * Atualiza a lista local de funcionários após uma alteração no histórico.
     */
    const handleUpdateEmployeeHistory = (updatedEmp: Employee, skipBroadcast = false) => {
        const updatedList = employees.map(e => e.id === updatedEmp.id ? updatedEmp : e);
        // Devolve a promessa: quem espera (reforço, permuta) só libera a trava de
        // salvamento depois que o registro foi gravado de fato.
        return onUpdateEmployees(updatedList, undefined, false, undefined, skipBroadcast);
    };

    /**
     * REFORCO (reforço ou permuta) da pessoa na data e no turno. Registro antigo
     * sem `details.shiftId`, ou pedido sem turno, casa com qualquer turno do dia,
     * como sempre casou. Atualiza-se pelo `id` do registro achado — atualizar
     * "todo REFORCO da data" sobrescrevia também o do outro turno.
     */
    const acharReforcoDoTurno = (emp: Employee, dateStr: string, shiftId?: string) =>
        (emp.history?.records || []).find(r => {
            if (r.type !== 'REFORCO' || r.startDate !== dateStr) return false;
            const turno = parseRecordDetails(r.details)?.shiftId;
            return !turno || !shiftId || turno === shiftId;
        });

    /**
     * Cria um registro de reforço para um funcionário.
     * Retorna promise para permitir coordenação com alocação.
     */
    // ⚠️ Replicada em SQL: `decidir_candidatura` (sql/archive/migration_reinforcement_applications.sql)
    // só marca a candidatura 🙋🏽 como autorizada se achar o registro que este
    // handler grava — type/value REFORCO, startDate = dia, details.shiftId.
    // Mudou o formato, muda lá também (par 12 de replicas.md).
    const handleCreateReforco = async (employeeId: string, dateStr: string, details: any): Promise<void> => {
        const emp = employees.find(e => e.id === employeeId);
        if (!emp) return;

        // Validar limite de dias no futuro para planejamento
        const maxDaysFuture = generalSettings.max_days_future_reinforcement || 30;
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const recordDate = new Date(dateStr + 'T00:00:00');
        const maxAllowedDate = new Date(today);
        maxAllowedDate.setDate(maxAllowedDate.getDate() + maxDaysFuture);

        const isPrivilegedUser = currentUser && (currentUser.role === UserRole.GERENTE || currentUser.role === UserRole.ADMIN);
        if (!isPrivilegedUser && recordDate > maxAllowedDate) {
            toast.error(`Não é permitido adicionar reforços com data superior a ${maxDaysFuture} dias no futuro.`);
            return;
        }

        // Verifica se já existe um registro de REFORCO para esta data E este turno:
        // um segundo reforço no mesmo dia (outro turno) não sobrescreve o primeiro.
        const existing = acharReforcoDoTurno(emp, dateStr, details?.shiftId);
        let updatedRecords = [...(emp.history?.records || [])];

        // Extrair comentário dos detalhes se fornecido
        const comment = details?.comment;
        const detailsToSave = { ...details };
        if (comment !== undefined) {
            delete detailsToSave.comment;
        }

        const detailsJson = detailsToSave && Object.keys(detailsToSave).length ? JSON.stringify(detailsToSave) : undefined;

        if (existing) {
            // Atualiza o registro existente
            // value volta a REFORCO: a edição pode estar convertendo uma permuta em reforço remunerado.
            updatedRecords = updatedRecords.map(r => r.id === existing.id ? { ...r, details: detailsJson, value: 'REFORCO', comment: comment ?? r.comment, createdAt: new Date().toISOString() } : r);
        } else {
            // Cria um novo registro
            const newRecord = {
                id: crypto.randomUUID(),
                sectorId: sectorId,
                type: 'REFORCO',
                startDate: dateStr,
                endDate: dateStr,
                value: 'REFORCO',
                createdAt: new Date().toISOString(),
                details: detailsJson,
                comment: comment
            } as any;
            updatedRecords.push(newRecord);
        }

        const updatedEmp = { ...emp, history: { ...emp.history, records: updatedRecords } };

        // Aguardar atualização de employees com flag skipBroadcast
        await handleUpdateEmployeeHistory(updatedEmp, true);
    };

    /**
     * Wrapper coordenador que executa reforço + alocação sequencialmente e envia broadcast unificado.
     */
    const handleCreateReforcoWithAllocation = async (
        employeeId: string, dateStr: string, details: any, stationId?: string,
        /** Turno e posição quando não há célula aberta (autorização de candidatura 🙋🏽). */
        alvo?: { shiftId: string; position: number },
    ): Promise<boolean> => {
        // 0. 7 dias consecutivos, ANTES do registro: o REFORCO sozinho já faz do dia
        // um dia de trabalho, e desistir depois deixaria o reforço lançado sem posto.
        // O carimbo vai no registro também — quem posiciona o reforço lançado em
        // Disponíveis é a alocação automática, que não pergunta nada.
        const detalhesAutorizados = await autorizarExcecoesDaCandidata({
            id: crypto.randomUUID(),
            sectorId,
            date: dateStr,
            shiftId: alvo?.shiftId || selectedCell?.shiftId || details?.shiftId || '',
            stationId: stationId || 'AVAILABLE',
            employeeId,
            status: 'EXTRA',
            position: alvo?.position ?? selectedCell?.rowIndex ?? 0,
            details,
        });
        if (detalhesAutorizados === false) return false;
        details = detalhesAutorizados;

        try {
            // 1. Criar registro de reforço (skipBroadcast=true). O push "🚀 Reforço Agendado!"
            // sai daqui para o empregado escalado (honra record_* ou allocation_* — ver App.tsx).
            await handleCreateReforco(employeeId, dateStr, details);

            // 2. Criar alocação (skipBroadcast=true)
            if (stationId && stationId !== 'AVAILABLE') {
                const targetShiftId = alvo?.shiftId || selectedCell?.shiftId || '';
                const targetPosition = alvo?.position ?? selectedCell?.rowIndex ?? 0;

                const cleanedAllocations = allocations.filter(a =>
                    !(a.date === dateStr && a.shiftId === targetShiftId && a.employeeId === employeeId) &&
                    !(a.date === dateStr && a.shiftId === targetShiftId && a.stationId === stationId && a.position === targetPosition)
                );

                const newAllocation: DailyAllocation = {
                    id: crypto.randomUUID(),
                    sectorId: sectorId,
                    date: dateStr,
                    shiftId: targetShiftId,
                    employeeId: employeeId,
                    stationId: stationId,
                    status: 'EXTRA',
                    position: targetPosition,
                    details: details
                };

                await onUpdateAllocations([...cleanedAllocations, newAllocation], { method: 'MANUAL', skipBroadcast: true });
            }

            // 3. Enviar broadcast coordenado multi-operação
            sectorChannelRef.current?.send({
                type: 'broadcast',
                event: 'sync-request',
                payload: {
                    table: 'multi-operation',
                    tables: ['employee_records', 'daily_allocations'],
                    reason: 'reinforcement'
                }
            });

            toast.success('Reforço criado e colaborador alocado com sucesso!');
            return true;
        } catch (error) {
            logger.error('Erro na operação de reforço e alocação', { operation: 'reinforcementAllocation' });
            toast.error('Erro ao criar reforço e alocação.');
            return false;
        }
    };

    /**
     * Uma perna da permuta: `substitutoId` assume o turno; `origemId` (quando
     * há) sai dele com FOLGA POR PERMUTA.
     */
    type PernaPermuta = {
        substitutoId: string;
        origemId?: string;
        dateStr: string;
        shiftId: string;
        details: any;
        shouldAllocate: boolean;
        /** Posição informada pela célula: só remove quem sai se estiver nela (não remove dobras). */
        positionIndex?: number;
        /** Posição de quem assume. */
        posicao: number;
        /** id da alocação de quem assume (o mesmo na conta trabalhista e na gravação). */
        alocacaoId: string;
    };

    /** REFORCO PERMUTA de quem assume e FOLGA POR PERMUTA de quem sai. Não muta a lista. */
    const registrosDaPerna = (lista: Employee[], perna: PernaPermuta): Employee[] => {
        const emp = lista.find(e => e.id === perna.substitutoId);
        if (!emp) return lista;
        const originEmp = perna.origemId ? lista.find(e => e.id === perna.origemId) : undefined;
        const { dateStr, details } = perna;

        // ⚠️ Replicada em SQL: `decidir_permuta` (sql/archive/migration_shift_swap_requests.sql)
        // só aprova o pedido de permuta se achar este registro (type REFORCO,
        // value PERMUTA, start_date = dia, do substituto). Mudou o formato aqui,
        // muda lá — senão a permuta entra na escala e o pedido fica pendurado.
        const existing = acharReforcoDoTurno(emp, dateStr, details?.shiftId);
        let updatedRecords = [...(emp.history?.records || [])];

        // Extrair comentário dos detalhes se fornecido
        const comment = details?.comment;
        const detailsToSave = { ...details };
        if (comment !== undefined) {
            delete detailsToSave.comment;
        }

        const detailsJson = detailsToSave && Object.keys(detailsToSave).length ? JSON.stringify(detailsToSave) : undefined;

        if (existing) {
            updatedRecords = updatedRecords.map(r => r.id === existing.id ? { ...r, details: detailsJson, value: 'PERMUTA', comment: comment ?? r.comment, createdAt: new Date().toISOString() } : r);
        } else {
            const newRecord = {
                id: crypto.randomUUID(),
                sectorId: sectorId,
                type: 'REFORCO',
                startDate: dateStr,
                endDate: dateStr,
                value: 'PERMUTA',
                createdAt: new Date().toISOString(),
                details: detailsJson,
                comment: comment
            } as any;
            updatedRecords.push(newRecord);
        }

        const updatedEmp = { ...emp, history: { ...emp.history, records: updatedRecords } };

        let updatedOriginEmp: Employee | null = null;
        if (originEmp) {
            // Só uma FOLGA POR PERMUTA de um dia é reaproveitada. Qualquer outra
            // ausência que comece na data (férias, licença) fica intacta: antes ela
            // era convertida em "folga por permuta" mantendo o `endDate`, e férias
            // de semanas viravam folga só-turno — a pessoa reaparecia disponível
            // para os outros grupos.
            const originExistingAbsence = originEmp.history.records.find(r =>
                r.type === 'AUSENCIA' && r.value === 'FOLGA POR PERMUTA' &&
                r.startDate === dateStr && (!r.endDate || r.endDate === dateStr)
            );
            let originUpdatedRecords = [...originEmp.history.records];

            // Incluir detalhes sobre o turno original no registro de ausência para facilitar exportação
            const originDetails = {
                group: getOriginalGroupOnDate(originEmp, new Date(dateStr + 'T00:00:00')),
                shiftId: details?.shiftId, // Assumindo que a folga ocorre no mesmo turno da compensação
                isSwap: true
            };

            if (originExistingAbsence) {
                originUpdatedRecords = originUpdatedRecords.map(r => r.id === originExistingAbsence.id ? { ...r, endDate: dateStr, details: JSON.stringify(originDetails), createdAt: new Date().toISOString() } : r);
            } else {
                const absenceRecord = {
                    id: crypto.randomUUID(),
                    sectorId: sectorId,
                    type: 'AUSENCIA',
                    startDate: dateStr,
                    endDate: dateStr,
                    value: 'FOLGA POR PERMUTA',
                    details: JSON.stringify(originDetails),
                    createdAt: new Date().toISOString()
                } as any;
                originUpdatedRecords.push(absenceRecord);
            }
            updatedOriginEmp = { ...originEmp, history: { ...originEmp.history, records: originUpdatedRecords } };
        }

        return lista.map(e => {
            if (e.id === updatedEmp.id) return updatedEmp;
            if (updatedOriginEmp && e.id === updatedOriginEmp.id) return updatedOriginEmp;
            return e;
        });
    };

    /**
     * Alocações depois de uma perna: sai quem sai (na vaga), entra quem assume
     * na mesma posição. `forcarAlocacao` põe quem assume mesmo sem posto
     * (Disponíveis) — só para a conta trabalhista, como a candidata da perna única.
     */
    const alocacoesDaPerna = (lista: DailyAllocation[], perna: PernaPermuta, forcarAlocacao = false): { lista: DailyAllocation[]; mudou: boolean } => {
        const { details, dateStr, shiftId, origemId, positionIndex } = perna;
        const stationIdOrName = details && details.stationId ? details.stationId : undefined;
        const station = stationIdOrName ? [...workStations, ...adminStations].find(s => s.id === stationIdOrName || s.name === stationIdOrName) : null;
        const stationId = station ? station.id : stationIdOrName;

        let mudou = false;
        const nova = lista.filter(a => {
            // Remover qualquer outra alocação do novo funcionário neste mesmo turno (evitar duplicidade)
            if (a.date === dateStr && a.shiftId === shiftId && a.employeeId === perna.substitutoId) {
                mudou = true;
                return false;
            }

            // Se encontrarmos o funcionário de origem na vaga correta, remover ele
            if (origemId && a.date === dateStr && stationId && a.stationId === stationId && a.employeeId === origemId) {
                // Se o positionIndex foi passado, validamos se é a mesma posição para não remover dobras indevidas
                if (positionIndex !== undefined && a.position !== positionIndex) return true;

                mudou = true;
                return false;
            }
            return true;
        });

        // Se o substituto deve ser alocado (possui conhecimento), adicionamos ele na MESMA posição
        if ((perna.shouldAllocate && stationId) || forcarAlocacao) {
            nova.push({
                id: perna.alocacaoId,
                sectorId: sectorId,
                date: dateStr,
                shiftId,
                employeeId: perna.substitutoId,
                stationId: stationId || 'AVAILABLE',
                status: 'PERMUTA',
                position: perna.posicao,
                details,
            });
            mudou = true;
        }
        return { lista: nova, mudou };
    };

    /**
     * Permuta casada (`utils/permutaCasada.ts`): quando a perna sozinha emenda o
     * turno assumido no turno do próprio grupo de quem assume, e quem sai pode
     * assumir esse turno, oferece gravar a troca nos dois sentidos. Devolve a
     * segunda perna, ou `null` para seguir só com a primeira.
     */
    const proporPermutaCasada = async (pernaA: PernaPermuta, emp: Employee, originEmp: Employee, maxAllowedDate: Date): Promise<PernaPermuta | null> => {
        const candidata = alocacoesDaPerna(allocations, pernaA, true).lista;
        const alocA = candidata.find(a => a.id === pernaA.alocacaoId);
        if (!alocA) return null;
        const { violacoes } = encontrarAlocacoesQueGeramIntersticio([alocA], candidata, contextoTrabalhista());
        const volta = encontrarTurnoDeVolta({
            violacoes,
            substitutoId: emp.id,
            origem: originEmp,
            date: pernaA.dateStr,
            shiftId: pernaA.shiftId,
            allocations,
            shiftCycles,
            shifts,
            extraHolidays: currentSector?.extra_holidays,
        });
        if (!volta || new Date(volta.date + 'T00:00:00') > maxAllowedDate) return null;

        const turnosNaData = getShiftCycleAt(shiftCycles, volta.date)?.shiftsConfig || shifts;
        const turnoVolta = turnosNaData.find(t => (t.id || t.name) === volta.shiftId);
        const station = volta.alocacao ? [...workStations, ...adminStations].find(s => s.id === volta.alocacao!.stationId) : undefined;

        // Quem sai entra na vaga de quem assume se souber o posto (e se o posto
        // não ficar só com VO — a mesma trava do modal, que autoriza só Gerente/Admin).
        let motivoSemPosto = '';
        let avisoExperiencia = '';
        if (volta.alocacao && station) {
            const conhece = (station.trainingDurationHours ?? 0) === 0 ||
                getEmployeeStatusOnDate(originEmp, new Date(volta.date + 'T00:00:00'), station.name).hasKnowledge;
            if (!conhece) {
                motivoSemPosto = `não tem conhecimento do posto ${station.name}`;
            } else if (workStations.some(w => w.id === station.id) && isTeamExclusivelyInexperiencedAfterChange({
                candidateEmployee: originEmp,
                station,
                dateStr: volta.date,
                shiftId: volta.shiftId,
                allocations,
                employees,
                workStationConfigs,
                replacedEmployeeId: emp.id,
            })) {
                const isManager = currentUser?.role === UserRole.ADMIN || currentUser?.role === UserRole.GERENTE;
                if (isManager) avisoExperiencia = `\n\n⚠️ O posto ${station.name} ficará sem ninguém com VS ou VP. Confirmar autoriza essa configuração.`;
                else motivoSemPosto = `deixaria o posto ${station.name} sem ninguém com VS ou VP (só Gerente/Admin autoriza)`;
            }
        }
        const alocar = !!volta.alocacao && !!station && !motivoSemPosto;

        const nomeEmp = emp.shortName || emp.name;
        const nomeOrigem = originEmp.shortName || originEmp.name;
        const hora = turnoVolta?.startTime || '';
        const turnoTexto = `${ddmm(volta.date)}${hora ? ` às ${hora}` : ''} (${volta.group})`;
        const posto = alocar ? ` no posto ${station!.name}` : '';
        const semPosto = motivoSemPosto
            ? `\n\n${nomeOrigem} ${motivoSemPosto}: a troca é registrada sem posto, e a vaga de ${nomeEmp} precisa ser ajustada na escala.`
            : volta.alocacao && !alocar
                ? `\n\n${nomeOrigem} não é posicionado automaticamente nesse turno: ajuste a escala depois.`
                : '';
        const ok = await confirm({
            title: 'Permuta nos dois turnos',
            message: `${nomeEmp} vai assumir o turno de ${nomeOrigem} em ${ddmm(pernaA.dateStr)}, mas o turno ${turnoTexto} é do próprio grupo de ${nomeEmp} e emenda com ele — sozinha, esta permuta daria interstício.\n\nSe é uma troca entre os dois, ${nomeOrigem} assume o turno de ${nomeEmp} em ${turnoTexto}${posto}, e as duas permutas são gravadas juntas: nenhum dos dois fica com interstício.${semPosto}${avisoExperiencia}`,
            confirmLabel: 'Trocar os dois turnos',
            cancelLabel: 'Só este turno',
        });
        if (!ok) return null;

        return {
            substitutoId: originEmp.id,
            origemId: emp.id,
            dateStr: volta.date,
            shiftId: volta.shiftId,
            details: {
                shiftId: volta.shiftId,
                group: volta.group,
                ...(station ? { stationId: station.name } : {}),
                ...(turnoVolta ? { duration: turnoVolta.duration } : {}),
                ...(pernaA.details?.justification_id ? { justification_id: pernaA.details.justification_id } : {}),
            },
            shouldAllocate: alocar,
            positionIndex: volta.alocacao?.position,
            posicao: volta.alocacao?.position ?? 0,
            alocacaoId: crypto.randomUUID(),
        };
    };

    /**
     * Cria uma permuta entre dois funcionários.
     * Gera um reforço para quem assume e uma folga para quem sai.
     */
    const handleCreatePermuta = async (
        employeeId: string,
        dateStr: string,
        details: any,
        originEmployeeId: string,
        shouldAllocate: boolean = true,
        positionIndex?: number
    ): Promise<boolean> => {
        const emp = employees.find(e => e.id === employeeId);
        if (!emp) return false;
        const originEmp = originEmployeeId ? employees.find(e => e.id === originEmployeeId) : null;

        // Se originEmployeeId não foi passado, estamos apenas atualizando o registro de quem já está alocado
        const isUpdateOnly = !originEmployeeId;

        // Validar limite de dias no futuro
        const maxDaysFuture = generalSettings.max_days_future_reinforcement || 30;
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const recordDate = new Date(dateStr + 'T00:00:00');
        const maxAllowedDate = new Date(today);
        maxAllowedDate.setDate(maxAllowedDate.getDate() + maxDaysFuture);

        if (recordDate > maxAllowedDate) {
            toast.error(`Não é permitido adicionar permutas com data superior a ${maxDaysFuture} dias no futuro.`);
            return false;
        }

        const pernaA: PernaPermuta = {
            substitutoId: employeeId,
            origemId: originEmployeeId || undefined,
            dateStr,
            shiftId: selectedCell?.shiftId || details?.shiftId || '',
            details,
            shouldAllocate,
            positionIndex,
            posicao: positionIndex !== undefined ? positionIndex : (selectedCell?.rowIndex ?? 0),
            alocacaoId: crypto.randomUUID(),
        };

        // Troca nos dois sentidos? Só faz sentido com alguém saindo do turno.
        const pernaB = !isUpdateOnly && originEmp ? await proporPermutaCasada(pernaA, emp, originEmp, maxAllowedDate) : null;
        const pernas = pernaB ? [pernaA, pernaB] : [pernaA];

        // 7º dia e interstício, antes de gravar o registro (ver handleCreateReforcoWithAllocation).
        // Quem já estava no turno não entra na conta (é só atualização do registro).
        // Na permuta casada a conta é sobre o resultado das duas pernas: as
        // alocações das duas e os registros com as duas FOLGAS POR PERMUTA.
        const empregadosSemCarimbo = pernas.reduce(registrosDaPerna, employees);
        const listaDaConta = pernas.reduce((l, p) => alocacoesDaPerna(l, p, true).lista, allocations);
        const conferida = await resolverExcecoesTrabalhistas(
            listaDaConta,
            'unica',
            pernaB ? new Map(empregadosSemCarimbo.map(e => [e.id, e])) : undefined
        );
        if (!conferida) return false;
        pernas.forEach(p => {
            const autorizada = conferida.find(a => a.id === p.alocacaoId);
            if (autorizada) p.details = autorizada.details ?? p.details;
        });

        // 1-3. Registros (REFORCO de quem assume, FOLGA POR PERMUTA de quem sai)
        const updatedList = pernas.reduce(registrosDaPerna, employees);
        try {
            await onUpdateEmployees(updatedList, undefined, false, undefined, true);

            // 5. Atualizar alocações de forma ATÔMICA (Apenas se não for uma atualização simples de registro)
            if (!isUpdateOnly) {
                let hasChanged = false;
                const newAllocations = pernas.reduce((l, p) => {
                    const r = alocacoesDaPerna(l, p);
                    hasChanged = hasChanged || r.mudou;
                    return r.lista;
                }, allocations);

                if (hasChanged) {
                    // A sanitização confere com os registros que acabaram de ser
                    // gravados: sem as FOLGAS novas, o interstício da casada voltaria.
                    await onUpdateAllocations(newAllocations, { method: 'PERMUTA', skipBroadcast: true, employees: updatedList });
                }
            }
        } catch (err) {
            logger.error('Erro ao registrar permuta', { operation: 'createPermuta', error: err instanceof Error ? err.message : String(err) });
            toast.error('Não foi possível concluir a permuta. Verifique a escala e tente novamente.');
            return false;
        }

        // 6. Enviar broadcast coordenado multi-operação
        sectorChannelRef.current?.send({
            type: 'broadcast',
            event: 'sync-request',
            payload: {
                table: 'multi-operation',
                tables: ['employee_records', 'daily_allocations'],
                reason: 'swap'
            }
        });

        toast.success(pernaB ? 'Permuta realizada nos dois turnos!' : 'Permuta realizada com sucesso!');
        return true;
    };

    /**
     * `handleCreatePermuta` + fechamento do pedido de permuta, quando a célula
     * foi aberta por "Analisar" e a permuta gravada é exatamente a do pedido
     * (mesmo dia, mesmo quem sai, mesmo quem assume). Outra permuta feita na
     * mesma célula não aprova o pedido.
     */
    const handleCreatePermutaComPedido = async (
        employeeId: string,
        dateStr: string,
        details: any,
        originEmployeeId: string,
        shouldAllocate: boolean = true,
        positionIndex?: number
    ): Promise<boolean> => {
        const ok = await handleCreatePermuta(employeeId, dateStr, details, originEmployeeId, shouldAllocate, positionIndex);
        const p = pedidoNaCelula;
        if (!ok || !p || p.date !== dateStr || p.substitutoEmployeeId !== employeeId || p.origemEmployeeId !== originEmployeeId) {
            return ok;
        }
        setPedidoNaCelula(null);
        try {
            await swapMutations.decidir.mutateAsync({ id: p.id, aprovar: true });
            toast.success('Pedido de permuta aprovado.');
            pushService.send({
                sectorId,
                employeeIds: [p.origemEmployeeId, p.substitutoEmployeeId],
                title: '✅ Permuta aprovada',
                body: `A permuta de ${dateStr.split('-').reverse().join('/')} foi aprovada e já está na escala.`,
                url: urlDoDia(dateStr),
                tag: `permuta-${p.id}`,
                eventType: 'SHIFT_SWAP_DECISION',
            });
            auditService.logUsability('CLICK', { id: currentUser.id, name: currentUser.name, sectorId }, {
                feature: UsageFeature.SHIFT_SWAP_DECISION, aprovado: true,
            });
        } catch (err: any) {
            toast.error(`A permuta foi gravada, mas o pedido não foi marcado como aprovado: ${err?.message || 'erro desconhecido'}`);
        }
        return ok;
    };

    /**
     * Limpa alocações automáticas quando um registro de histórico (ex: Reforço) é excluído.
     */
    const handleRecordDeleted = (record: EmployeeRecord, specificEmployeeId?: string) => {
        const targetEmpId = specificEmployeeId || historyEmployeeId;
        if (!targetEmpId) return;

        if (record.type === 'REFORCO') {
            let targetGroup = '';
            if (record.details) {
                try {
                    const d = JSON.parse(record.details);
                    if (d.group) targetGroup = d.group;
                } catch (e) { }
            }

            if (!targetGroup) return;

            const dateStr = record.startDate;
            const dateObj = new Date(dateStr + 'T00:00:00');

            const newAllocations = allocations.filter(a => {
                if (a.date !== dateStr) return true;
                if (a.employeeId !== targetEmpId) return true;

                const shiftGroup = calculateShiftGroup(dateObj, a.shiftId, false, shiftCycles);

                if (shiftGroup === targetGroup) {
                    const d = record.details ? JSON.parse(record.details) : {};
                    if (d.stationId) {
                        const station = workStations.find(s => s.id === a.stationId);
                        if (station && (station.id === d.stationId || station.name === d.stationId)) return false;
                    } else {
                        return false;
                    }
                }

                if (targetGroup === 'ADM' && a.stationId) {
                    const d = record.details ? JSON.parse(record.details) : {};
                    if (d.admStationId && d.admStationId !== 'EXTRA' && d.admStationId !== 'ADM_TRAINING') {
                        const station = adminStations.find(s => s.id === a.stationId);
                        if (station && (station.id === d.admStationId || station.name === d.admStationId)) return false;
                    } else {
                        const isAdmStation = adminStations.some(s => s.id === a.stationId);
                        if (isAdmStation) return false;
                    }
                }

                return true;
            });

            if (newAllocations.length !== allocations.length) {
                onUpdateAllocations(newAllocations);
                toast.success("Alocações do reforço removidas.");
            }
        }
    };

    /**
     * Remove um registro de reforço e limpa as alocações associadas.
     */
    const handleDeleteReforco = async (employeeId: string, recordId: string) => {
        const employee = employees.find(e => e.id === employeeId);
        if (!employee) return;

        const recordToDelete = employee.history.records.find(r => r.id === recordId);
        if (!recordToDelete) return;

        // Verificar restrição de período restrito (metade de autoReleaseReinforcementDays)
        const autoReleaseDays = generalSettings.autoReleaseReinforcementDays || 0;
        const halfPeriodDays = autoReleaseDays > 0 ? Math.floor(autoReleaseDays / 2) : 0;
        if (halfPeriodDays > 0 && !hasPermission(currentUser.role, Permission.MANAGE_HALF_PERIOD_RECORDS, sectorId)) {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const target = new Date(recordToDelete.startDate + 'T00:00:00');
            target.setHours(0, 0, 0, 0);
            const diffDays = Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
            if (diffDays >= 0 && diffDays <= halfPeriodDays) {
                await confirm({
                    title: 'Período Restrito',
                    message: `Não é possível remover este reforço pois a data (${new Date(recordToDelete.startDate + 'T00:00:00').toLocaleDateString('pt-BR')}) está dentro do período restrito (${halfPeriodDays} dias).`,
                    confirmOnly: true,
                    confirmLabel: 'Entendi'
                });
                return;
            }
        }

        const updatedRecords = employee.history.records.filter(r => r.id !== recordId);
        const updatedEmployee = { ...employee, history: { ...employee.history, records: updatedRecords } };

        handleUpdateEmployeeHistory(updatedEmployee);

        // Aciona a limpeza manual das alocações vinculadas ao registro removido
        handleRecordDeleted(recordToDelete, employeeId);

        toast.success("Registro removido com sucesso.");

    };

    /**
     * Determina se o funcionário é ADM ou TURNO em uma data específica.
     */
    const getEmployeeTypeOnDate = (emp: Employee, dateStr: string): 'SHIFT' | 'ADM' => {
        const phtRecord = getPhtVigente(emp.history?.records, dateStr);

        const phttRecord = getPhttVigente(emp.history?.records, dateStr);

        if (phttRecord) return phttRecord?.value === 'ADM' ? 'ADM' : 'SHIFT';
        if (!phtRecord) return 'SHIFT';
        return phtRecord?.value === 'ADM' ? 'ADM' : 'SHIFT';
    };

    /**
     * Obtém a cor de fundo associada a um grupo de turno.
     */
    const getGroupColor = (groupCode: string) => {
        const config = shiftGroups.find(g => g.code === groupCode);
        return config ? config.color : 'bg-white';
    };

    // --- DETECÇÃO DE DISCORDÂNCIA: DISPONÍVEIS vs POSTOS VAZIOS ---
    // Para cada (data, turno), verifica se há funcionários disponíveis E postos com vagas abertas.
    // Usado para tornar a varinha mágica sempre visível nesses casos.
    const shiftDiscrepancyMap = React.useMemo(() => {
        const map: Record<string, boolean> = {};

        datesToShow.forEach(date => {
            const dateStr = toLocalISOString(date);
            const dateCycle = getShiftCycleAt(shiftCycles, date);
            // Todos os turnos do dia, não só o visível: no celular a troca de turno
            // não muda `datesToShow`, e o mapa (chave data|turno) ficaria sem o
            // turno recém-escolhido — a varinha âmbar sumiria sem erro.
            const dateShifts = selectedShiftGroup ? getVisibleShiftsForDate(date) : (dateCycle?.shiftsConfig || []);

            dateShifts.forEach((shift: ShiftConfig) => {
                const shiftId = shift.id || shift.name;
                const scheduledGroup = calculateShiftGroup(date, shiftId, false, shiftCycles);
                if (scheduledGroup === '??') return;

                // Contar funcionários SHIFT disponíveis (mesma lógica da linha de disponíveis)
                const availableCount = employees.filter(emp => {
                    if (emp.status !== 'ACTIVE' || emp.id === sectorSystemIds.EMPLOYEE_SYSTEM) return false;
                    if (isEmployeeDesligadoOnDate(emp, dateStr)) return false;

                    const effectiveType = getEmployeeTypeOnDate(emp, dateStr);

                    // Reforços que valem para ESTE turno (um reforço ADM de dia não
                    // tira a pessoa da noite do próprio grupo).
                    const reforcos = getReforcosNoTurno(emp.history?.records, dateStr, shiftId);
                    const isAdmReforco = reforcos.some(r => r.details.group === 'ADM');
                    const isShiftReforco = reforcos.some(r => r.details.group === scheduledGroup);

                    if (effectiveType === 'ADM' && !isShiftReforco) return false;
                    if (isAdmReforco) return false;

                    if (!isEmployeeAvailableForGroup(emp, date, scheduledGroup, shiftId, shiftCycles, shifts)) return false;

                    const isAllocated = (allocationsByEmployeeIndex[`${dateStr}|${shiftId}|${emp.id}`] || [])
                        .some(a => a.stationId !== SYSTEM_IDS.STATION_RELEASE_MARKER);
                    return !isAllocated;
                }).length;

                if (availableCount === 0) {
                    map[`${dateStr}|${shiftId}`] = false;
                    return;
                }

                // Contar postos SHIFT com vagas abertas (mesma lógica do cálculo openSlots)
                const totalOpenSlots = workStations.reduce((sum, station) => {
                    if (station.startDate && dateStr < station.startDate) return sum;
                    if (station.endDate && dateStr > station.endDate) return sum;

                    let currentMinOperators = station.minOperators;
                    if (workStationConfigs && workStationConfigs.length > 0) {
                        const activeConfig = getActiveWorkStationConfig(station.id, dateStr);
                        if (!activeConfig) return sum; // posto sem config ativa = inativo
                        currentMinOperators = activeConfig.minOperators;
                    } else {
                        // Fallback legado
                        if (station.configEffectiveFrom && dateStr < station.configEffectiveFrom) return sum;
                        if (station.configEffectiveUntil && dateStr >= station.configEffectiveUntil) return sum;
                    }

                    const cellAllocations = allocationsIndex[`${dateStr}|${shiftId}|${station.id}`] || [];
                    return sum + Math.max(0, (currentMinOperators ?? 0) - cellAllocations.length);
                }, 0);

                map[`${dateStr}|${shiftId}`] = totalOpenSlots > 0;
            });
        });

        return map;
    }, [datesToShow, employees, allocationsIndex, allocationsByEmployeeIndex, workStations, workStationConfigs, shiftCycles, shifts, sectorSystemIds]);

    // --- FUNÇÕES DE RENDERIZAÇÃO DE LINHAS ESPECIAIS ---

    /**
     * Renderiza um "chip" compacto de empregado (apenas avatar) usado no Modo Mensal
     * Compacto nas linhas de Ausências, Treinamento, Extras e Disponíveis — para que
     * toda a coluna do dia fique mais estreita. O status é comunicado pela cor da
     * borda do avatar e os detalhes ficam disponíveis via tooltip/hover.
     */
    const renderCompactAvatarChip = (
        emp: Employee,
        date: Date,
        dateShifts: ShiftConfig[],
        onClick: () => void,
        ringClass: string,
        emojiItems: EmojiItem[] = [],
        direction: 'top' | 'bottom' = 'top',
        dragSource?: DragSource,
    ) => {
        const dateStr = toLocalISOString(date);
        const isHighlighted = hoveredEmployeeId === emp.id && generalSettings.showConsecutiveDaysIndicator;
        const comments = getActiveComments(emp, dateStr);
        const tooltipTitle = [emp.shortName, ...emojiItems.map(e => e.title), ...(comments.length > 0 ? comments : [])].filter(Boolean).join(' • ');
        return (
            <EmployeeTooltip mostrarProficiencia={canSeeProficiency}
                key={emp.id}
                employee={emp}
                date={date}
                stations={allStations}
                extraHolidays={currentSector?.extra_holidays}
                direction={direction}
                enabled={tooltipsHabilitados}
                generalSettings={generalSettings}
                allocations={allocations}
                shifts={dateShifts}
            >
                <div
                    onClick={onClick}
                    onMouseEnter={() => setHoveredEmployeeId(emp.id)}
                    onMouseLeave={() => setHoveredEmployeeId(null)}
                    title={tooltipTitle}
                    className={`relative flex items-center justify-center cursor-pointer transition-transform hover:scale-110 ${isHighlighted ? 'scale-110 z-10' : ''}`}
                    {...(dragSource ? {
                        draggable: canManageSchedule,
                        onDragStart: (e: React.DragEvent) => handleDragStart(e, dragSource),
                        onDragEnd: handleDragEnd,
                    } : {})}
                >
                    <EmployeeAvatar
                        photoUrl={emp.photoUrl}
                        name={emp.shortName}
                        className={`w-5 h-5 rounded-full border-2 shadow-sm ${ringClass} ${isHighlighted ? 'ring-2 ring-blue-500' : ''}`}
                    />
                    {emojiItems.length > 0 && (
                        <span className="absolute -top-1.5 -right-1.5 text-[9px] leading-none pointer-events-none">
                            {emojiItems.map((item, i) => <span key={i} className={item.className}>{item.emoji}</span>)}
                        </span>
                    )}
                    {comments.length > 0 && (
                        <span className="absolute -bottom-1.5 -right-1.5 text-[9px] leading-none pointer-events-none">💬</span>
                    )}
                </div>
            </EmployeeTooltip>
        );
    };

    /**
     * Renderiza a linha de Ausências/Empréstimos.
     */
    const renderAbsenceRow = (label: string, targetType: 'SHIFT' | 'ADM') => (
        <tr>
            <td
                className="bg-red-50 border-r border-b border-slate-400 px-2 py-2 text-center font-bold text-xs text-red-700 align-middle justify-center cursor-pointer hover:bg-red-100 transition-colors group relative"
                style={{ width: `${labelColumnWidth}px`, minWidth: `${labelColumnWidth}px` }}
                onClick={() => setAbsencesCollapsed(!absencesCollapsed)}
                title={absencesCollapsed ? "Clique para expandir ausências" : "Clique para recolher ausências"}
            >
                {label}
                {!absencesCollapsed && (
                    <button
                        onClick={(e) => {
                            e.stopPropagation();
                            setAbsenceSortMode(prev => prev === 'CATEGORIZED' ? 'CHRONOLOGICAL' : 'CATEGORIZED');
                        }}
                        className="absolute right-1 top-1/2 -translate-y-1/2 p-1 bg-white/80 hover:bg-white rounded-md border border-red-200 shadow-sm opacity-0 group-hover:opacity-100 transition-all text-red-600 hover:text-red-800"
                        title={absenceSortMode === 'CATEGORIZED' ? "Mudar para ordem cronológica" : "Mudar para ordem por categorias"}
                    >
                        {absenceSortMode === 'CATEGORIZED' ? <ListOrdered size={12} /> : <History size={12} />}
                    </button>
                )}
            </td>
            {datesToShow.map(date => {
                const dateStr = toLocalISOString(date);
                const isInactiveDay = isNonWorkingDay(date, currentSector?.extra_holidays);

                // Determina os turnos válidos para esta data
                const dateCycle = getShiftCycleAt(shiftCycles, date);
                const dateShifts = getVisibleShiftsForDate(date);

                const shiftsToRender = dateShifts.length === 0 ? [] : (targetType === 'ADM' ? [dateShifts[0]] : dateShifts);

                if (shiftsToRender.length === 0) {
                    return <td key={`${dateStr}-${targetType}-empty`} colSpan={1} className="border-r border-b border-slate-400 bg-slate-300/60 p-1 align-top text-center text-[9px] text-slate-400">S/E</td>;
                }

                return shiftsToRender.map((shift, sIdx) => {
                    if (!shift) return null;
                    const colSpan = targetType === 'ADM' ? (dateShifts.length || 1) : 1;

                    // Se for ADM e dia não útil, renderiza célula vazia
                    if (targetType === 'ADM' && isInactiveDay) {
                        return (
                            <td key={`${dateStr}-${targetType}-${sIdx}`} colSpan={colSpan} className="border-r border-b border-slate-400 bg-slate-300/60 p-1 align-top"></td>
                        );
                    }

                    const shiftId = shift.id || shift.name;
                    const scheduledGroup = calculateShiftGroup(date, shiftId, false, shiftCycles);
                    if (scheduledGroup === '??') {
                        return (
                            <td key={`${dateStr}-${targetType}-${sIdx}`} colSpan={colSpan} className="border-r border-b border-slate-400 bg-slate-300/60 p-1 align-top text-center text-[9px] text-slate-400">S/E</td>
                        );
                    }

                    const absentEmployees = activeEmployees.filter(e => { // Apenas funcionários ativos
                        if (isEmployeeDesligadoOnDate(e, dateStr)) return false;
                        const activeRecords = e.history.records;

                        // 1. Determina localização Doméstica e Efetiva
                        const phtRecord = getPhtVigente(activeRecords, dateStr);
                        const phttRecord = getPhttVigente(activeRecords, dateStr);

                        const homeGroup = phtRecord?.value;
                        const effectiveGroup = phttRecord?.value || homeGroup;

                        const homeType = homeGroup === 'ADM' ? 'ADM' : 'SHIFT';
                        const effectiveType = effectiveGroup === 'ADM' ? 'ADM' : 'SHIFT';

                        // 2. Verifica ausências explícitas usando a lógica centralizada (que inclui a regra de 50% para Débito de Horas)
                        const hasExplicitAbsence = isEmployeeAbsentOnDate(e, date, shiftCycles, shifts, absenceTypes);

                        // 3. Aplica lógica baseada na linha sendo renderizada (targetType)
                        if (targetType === 'ADM') {
                            // Condição A: A casa do funcionário é ADM, mas ele está efetivamente em outro lugar (emprestado)
                            const isLoanedOut = homeType === 'ADM' && effectiveType !== 'ADM';

                            // Condição B: O funcionário está EFETIVAMENTE em ADM (via PHT ou PHTT) e tem uma ausência explícita
                            const isAbsentFromAdm = effectiveType === 'ADM' && hasExplicitAbsence;

                            return isLoanedOut || isAbsentFromAdm;
                        }

                        if (targetType === 'SHIFT') {
                            const isLoanedOutOfScheduledGroup = homeGroup === scheduledGroup && effectiveGroup !== scheduledGroup;
                            // Esta condição é para um funcionário que pertence ao grupo agendado e tem uma ausência explícita.
                            const isAbsentFromScheduledGroup = effectiveGroup === scheduledGroup && hasExplicitAbsence;

                            return isLoanedOutOfScheduledGroup || isAbsentFromScheduledGroup;
                        }

                        return false;
                    });

                    // LÓGICA DE ORDENAÇÃO: Férias -> Licença -> Faltas -> Ausências Genéricas -> PHTT (Empréstimo/Mudança)
                    const sortedAbsentEmployees = [...absentEmployees].sort((a, b) => {
                        const getWeight = (emp: Employee) => {
                            const activeRecs = (emp.history?.records || []).filter(r => r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));

                            // 1. FÉRIAS (Prioridade Máxima)
                            if (activeRecs.some(r => r.type === 'AUSENCIA' && r.value === 'FÉRIAS')) return 1;

                            // 2. LICENÇA
                            if (activeRecs.some(r => r.type === 'AUSENCIA' && r.value === 'LICENÇA MÉDICA')) return 2;

                            // 3. FALTA
                            if (activeRecs.some(r => r.type === 'AUSENCIA' && r.value === 'FALTA')) return 3;

                            // 4. AUSÊNCIA GENÉRICA / TIPOS PERSONALIZADOS
                            if (activeRecs.some(r => r.type === 'AUSENCIA' || absenceTypes.some(at => at.name === r.type))) return 4;

                            // 9. PHTT (Empréstimo/Transferência) - Última Prioridade
                            if (activeRecs.some(r => r.type === 'PHTT')) return 9;

                            return 5; // Padrão para qualquer outra coisa
                        };

                        const wA = getWeight(a);
                        const wB = getWeight(b);

                        if (wA !== wB) return wA - wB;
                        return a.shortName.localeCompare(b.shortName);
                    });

                    // Lógica de ordenação final baseada no modo selecionado
                    const finalAbsentEmployees = absenceSortMode === 'CATEGORIZED' ? sortedAbsentEmployees : [...absentEmployees].sort((a, b) => {
                        const recA = (a.history?.records || []).find(r => (r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr)) && (r.type === 'PHTT' || r.type === 'AUSENCIA' || absenceTypes.some(at => at.name === r.type)));
                        const recB = (b.history?.records || []).find(r => (r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr)) && (r.type === 'PHTT' || r.type === 'AUSENCIA' || absenceTypes.some(at => at.name === r.type)));
                        return (recA?.createdAt || '').localeCompare(recB?.createdAt || '');
                    });

                    // Lógica para calcular a ordem de inserção cronológica (createdAt)
                    const cronoOrderMap: Record<string, number> = {};
                    [...absentEmployees]
                        .map(emp => {
                            const activeRecs = (emp.history?.records || []).filter(r => r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                            const relevantRecord = activeRecs.find(r => r.type === 'PHTT' || r.type === 'AUSENCIA' || absenceTypes.some(at => at.name === r.type));
                            return { empId: emp.id, createdAt: relevantRecord?.createdAt || '' };
                        })
                        .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))
                        .forEach((item, idx) => {
                            cronoOrderMap[item.empId] = idx + 1;
                        });

                    const firstEmpBg = sortedAbsentEmployees.length === 1 ? (() => {
                        const emp = sortedAbsentEmployees[0];
                        const activeRecords = (emp.history?.records || []).filter(r => r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                        const validAbsenceNames = ['AUSENCIA', ...absenceTypes.map(a => a.name)];
                        const absence = activeRecords.find(r => validAbsenceNames.includes(r.type));
                        const phttRecord = getPhttVigente(emp.history?.records, dateStr);

                        if (absence) {
                            if (absence.type === 'AUSENCIA' && absence.value === 'FÉRIAS') return 'bg-amber-100';
                            return 'bg-red-100';
                        } else if (phttRecord) {
                            return 'bg-blue-100';
                        }
                        return 'bg-red-50';
                    })() : 'bg-red-50';

                    const isLastShift = sIdx === dateShifts.length - 1;
                    return (
                        <td key={`${dateStr}-${targetType}-${sIdx}`} colSpan={colSpan} className={`${isLastShift ? 'border-r-2 border-slate-500' : 'border-r border-slate-400'} border-b ${firstEmpBg} ${sortedAbsentEmployees.length > 1 ? 'p-1' : 'p-0'} align-top`}>
                            {absencesCollapsed ? (
                                <div
                                    className="flex items-center justify-center h-full min-h-[24px] cursor-pointer hover:bg-red-200/50 rounded transition-colors group"
                                    onClick={() => setAbsencesCollapsed(false)}
                                    title="Clique para expandir"
                                >
                                    <span className="text-[10px] font-bold text-red-600 group-hover:scale-110 transition-transform">
                                        {absentEmployees.length}
                                    </span>
                                </div>
                            ) : (
                                <div className={isMonthlyAvatarMode ? 'flex flex-wrap gap-0.5 justify-center items-center py-0.5' : `flex flex-col ${sortedAbsentEmployees.length > 1 ? 'gap-1' : ''}`}>
                                    {finalAbsentEmployees.map(emp => {
                                        const activeRecords = (emp.history?.records || []).filter(r => r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));

                                        // Incluir tipos de ausência personalizados na busca
                                        const validAbsenceNames = ['AUSENCIA', ...absenceTypes.map(a => a.name)];
                                        const absence = activeRecords.find(r => validAbsenceNames.includes(r.type));

                                        const phtRecord = getPhtVigente(emp.history?.records, dateStr);
                                        const phttRecord = getPhttVigente(emp.history?.records, dateStr);

                                        let badgeColor = 'bg-red-100 text-red-800 border-red-300';
                                        let badgeText = 'AUSENTE';

                                        if (absence) {
                                            if (absence.type === 'AUSENCIA' && absence.value === 'FÉRIAS') {
                                                badgeColor = 'bg-amber-100 text-amber-800 border-amber-400';
                                                badgeText = 'FÉRIAS';
                                            }
                                            else if (absence.type === 'AUSENCIA') { badgeText = absence.value; }
                                            else { badgeText = absence.type; }
                                        } else if (phttRecord) { // Isso implica que é um empréstimo, pois ausências explícitas são tratadas acima
                                            const homeGroup = phtRecord?.value;
                                            const effectiveGroup = phttRecord?.value || '';

                                            if (targetType === 'SHIFT' && homeGroup === scheduledGroup && effectiveGroup !== homeGroup) {
                                                badgeColor = 'bg-blue-100 text-blue-800 border-blue-400';
                                                badgeText = `→ ${effectiveGroup}`;
                                            } else if (targetType === 'ADM' && homeGroup === 'ADM' && effectiveGroup !== 'ADM') {
                                                badgeColor = 'bg-blue-100 text-blue-800 border-blue-400';
                                                badgeText = `→ ${effectiveGroup}`;
                                            }
                                        }

                                        if (isMonthlyAvatarMode) {
                                            const compactRing = badgeColor.includes('amber') ? 'border-amber-400 bg-amber-100'
                                                : badgeColor.includes('blue') ? 'border-blue-400 bg-blue-100'
                                                : 'border-red-400 bg-red-100';
                                            return renderCompactAvatarChip(
                                                emp,
                                                date,
                                                dateShifts,
                                                () => handleOpenHistory(emp.id, dateStr),
                                                compactRing,
                                                badgeText ? [{ emoji: '', title: badgeText }] : [],
                                                targetType === 'ADM' ? 'top' : 'bottom',
                                            );
                                        }

                                        return (
                                            <EmployeeTooltip mostrarProficiencia={canSeeProficiency}
                                                key={emp.id}
                                                employee={emp}
                                                date={date}
                                                stations={allStations}
                                                extraHolidays={currentSector?.extra_holidays}
                                                direction={targetType === 'ADM' ? 'top' : 'bottom'}
                                                enabled={tooltipsHabilitados}
                                                generalSettings={generalSettings}
                                                allocations={allocations}
                                                shifts={dateShifts}
                                            >
                                                <div
                                                    onClick={() => handleOpenHistory(emp.id, dateStr)}
                                                    onMouseEnter={() => setHoveredEmployeeId(emp.id)}
                                                    onMouseLeave={() => setHoveredEmployeeId(null)}
                                                    className={`text-[9px] font-bold truncate flex justify-between items-center cursor-pointer transition-all ${badgeColor} ${sortedAbsentEmployees.length > 1 ? 'px-1 rounded border hover:border-slate-400' : 'h-8 px-2 border-none rounded-none'} hover:brightness-95 ${(() => {
                                                        const isHighlighted = hoveredEmployeeId === emp.id && generalSettings.showConsecutiveDaysIndicator;
                                                        return isHighlighted ? 'ring-2 ring-blue-500 shadow-md scale-[1.02] z-10' : '';
                                                    })()}`}
                                                >
                                                    <div className="flex items-center gap-1 overflow-hidden">
                                                        <span className="text-[10px] opacity-60 font-mono">{cronoOrderMap[emp.id]}.</span>
                                                        <span className="truncate">{emp.shortName}</span>
                                                    </div>
                                                    {(() => {
                                                        const comments = getActiveComments(emp, dateStr);
                                                        if (comments.length > 0) {
                                                            return (
                                                                <span title={comments.join('\n')} className="cursor-help ml-1 text-sm">💬</span>
                                                            );
                                                        }
                                                        return null;
                                                    })()}
                                                    <span className="text-[8px] opacity-75 ml-1 uppercase">{badgeText}</span>
                                                </div>
                                            </EmployeeTooltip>
                                        );
                                    })}
                                </div>
                            )}
                        </td>
                    );
                });
            })}
        </tr>
    );

    /**
     * Monta o alvo da propaganda de reforço a partir das alocações REAIS da célula
     * (não da simulação), refletindo exatamente o que está visível na grade.
     *
     * OTIMIZAÇÃO INP: este cálculo ficava no corpo do render de
     * `renderReinforcementVacanciesRow`, executando para TODAS as células da linha
     * de vagas a cada render — três varreduras completas de `allocations` mais
     * `getUsefulReinforcementSkills` por célula — para produzir um dado consumido
     * apenas quando o usuário clica no botão de propaganda.
     */
    const openPropaganda = (
        date: Date,
        shift: ShiftConfig,
        scheduledGroup: string,
        reinforcementGroup: string,
        isReleased: boolean
    ) => {
        const dateStr = toLocalISOString(date);
        const shiftId = shift.id || shift.name;
        const activeStations = getActiveStations(date);
        const trainingStationId = sectorSystemIds.STATION_TRAINING;
        const supervisorStation = activeStations.find(ws => ws.name.toUpperCase() === 'SUPERVISOR');

        const supervisorEmployeeIds = new Set(
            supervisorStation
                ? (allocationsIndex[`${dateStr}|${shiftId}|${supervisorStation.id}`] || []).map(a => a.employeeId)
                : []
        );
        const employeesForSkills = employees.filter(emp => !supervisorEmployeeIds.has(emp.id));

        // Postos com menos empregados alocados do que o mínimo necessário (minOperators).
        const vacancyStations = activeStations.flatMap(ws => {
            if (supervisorStation && ws.id === supervisorStation.id) return [];
            if (ws.id === trainingStationId) return [];
            const actualCount = (allocationsIndex[`${dateStr}|${shiftId}|${ws.id}`] || []).length;
            const needed = Math.max(0, (ws.minOperators || 1) - actualCount);
            return Array(needed).fill(ws);
        }) as WorkStationWithConfig[];

        const vacancyIds = Array.from(new Set(vacancyStations.map(v => v.id)));
        const actualAllocs = allocations.filter(a =>
            a.date === dateStr &&
            a.shiftId === shiftId &&
            (!supervisorStation || a.stationId !== supervisorStation.id)
        );
        const usefulSkills = vacancyIds.length > 0
            ? getUsefulReinforcementSkills(
                vacancyIds,
                dateStr,
                shiftId,
                actualAllocs,
                employeesForSkills,
                activeStations
            )
            : [];

        setPropagandaTarget({
            date,
            shift,
            scheduledGroup,
            reinforcementGroup,
            vacancyStations,
            usefulSkills,
            isReleased,
        });
    };

    /**
     * Renderiza a linha de Vagas de Reforço (Necessidade Real).
     */
    const renderReinforcementVacanciesRow = (targetType: 'SHIFT' | 'ADM') => (
        <tr>
            <td
                className="bg-emerald-50 border-r border-b-2 border-slate-400 px-2 py-2 text-center font-bold text-xs text-emerald-700 align-middle justify-center"
                style={{ width: `${labelColumnWidth}px`, minWidth: `${labelColumnWidth}px` }}
            >
                VAGAS REFORÇO
            </td>
            {datesToShow.map(date => {
                const dateStr = toLocalISOString(date);
                const isInactiveDay = isNonWorkingDay(date, currentSector?.extra_holidays);

                const dateCycle = getShiftCycleAt(shiftCycles, date);
                const dateShifts = getVisibleShiftsForDate(date);

                const shiftsToRender = dateShifts.length === 0 ? [] : (targetType === 'ADM' ? [dateShifts[0]] : dateShifts);

                // Fundos opacos: esta linha fica no <thead> fixo, e qualquer alfa deixa
                // o corpo da tabela aparecer por trás enquanto se rola.
                if (shiftsToRender.length === 0) {
                    return <td key={`${dateStr}-${targetType}-empty`} colSpan={1} className="border-r border-b-2 border-slate-400 bg-slate-300 p-1 align-top text-center text-[9px] text-slate-400">S/E</td>;
                }

                return shiftsToRender.map((shift, sIdx) => {
                    if (!shift) return null;
                    const colSpan = targetType === 'ADM' ? (dateShifts.length || 1) : 1;

                    if (targetType === 'ADM' && isInactiveDay) {
                        return (
                            <td key={`${dateStr}-${targetType}-${sIdx}`} colSpan={colSpan} className="border-r border-b-2 border-slate-400 bg-slate-300 p-1 align-top"></td>
                        );
                    }

                    const shiftId = shift.id || shift.name;
                    const scheduledGroup = calculateShiftGroup(date, shiftId, false, shiftCycles);
                    if (scheduledGroup === '??') {
                        return (
                            <td key={`${dateStr}-${targetType}-${sIdx}`} colSpan={colSpan} className="border-r border-b-2 border-slate-400 bg-slate-300 p-1 align-top text-center text-[9px] text-slate-400">S/E</td>
                        );
                    }

                    // A linha de vagas deve usar o mesmo núcleo de cálculo da Lista de Reforços.
                    const needKey = `${dateStr}|${shiftId}`;
                    const currentNeed = reinforcementNeedsByShift.get(needKey);
                    const activeStations = getActiveStations(date);
                    const hasVacancies = (currentNeed?.vacancies || 0) > 0;
                    const vagasInternas = currentNeed?.vagasInternas || 0;
                    // Todas as vagas fecham por dentro (treinamento/extras): não é para pedir reforço de fora.
                    const soInternas = hasVacancies && vagasInternas >= (currentNeed?.vacancies || 0);

                    const releaseStatus = getReleaseStatus(date, shiftId);
                    const isReleased = currentNeed?.isReleased ?? releaseStatus.isReleased;
                    const isManual = currentNeed?.isManual ?? releaseStatus.isManual;


                    // Verificar se existe regra de reforço para este turno/dia (tabela específica)
                    const reinforcementGroup = currentNeed?.reinforcementGroup || calculateShiftGroup(date, shiftId, true, shiftCycles);
                    const hasReinforcementRule = reinforcementGroup !== '??' && reinforcementGroup !== '-';

                    const isLastShift = targetType === 'ADM' || sIdx === (dateShifts.length - 1);
                    return (
                        <td key={`${dateStr}-${targetType}-${sIdx}`} colSpan={colSpan} className={`${isLastShift ? 'border-r-2 border-slate-500' : 'border-r border-slate-400'} border-b-2 ${hasVacancies ? (soInternas ? 'bg-sky-100' : isReleased ? 'bg-yellow-300' : 'bg-red-50') : 'bg-emerald-50'} p-1 align-top group relative`}>
                            <div className="flex items-center justify-center gap-2 h-full min-h-[24px]">
                                <span className={`text-[11px] font-bold ${hasVacancies ? (soInternas ? 'text-sky-800' : isReleased ? 'text-yellow-900' : 'text-red-600') : 'text-emerald-700'}`}>{currentNeed?.vacancies || 0}</span>
                                {currentNeed && vagasInternas > 0 && (
                                    <span
                                        className="inline-flex items-center gap-0.5 text-[10px] font-bold leading-none px-1 py-0.5 rounded-full bg-sky-200 text-sky-900 ring-1 ring-sky-400 cursor-help whitespace-nowrap"
                                        title={textoCoberturaInterna(currentNeed, id => employeesById.get(id)?.shortName || id)}
                                    >
                                        <CornerUpLeft size={10} strokeWidth={3} />{vagasInternas}
                                    </span>
                                )}
                                {canManageSchedule && (filaCandidaturas.get(needKey)?.length || 0) > 0 && (
                                    <button
                                        onClick={(e) => { e.stopPropagation(); abrirCandidaturas(needKey); }}
                                        className="inline-flex items-center gap-0.5 text-[10px] font-bold leading-none px-1 py-0.5 rounded-full bg-orange-100 text-orange-900 ring-1 ring-orange-400 hover:bg-orange-200 whitespace-nowrap"
                                        title={`Candidatos (na ordem): ${filaCandidaturas.get(needKey)!.map(c => `${c.posicao}º ${employeesById.get(c.employeeId)?.shortName || '?'}`).join(', ')} — clique para autorizar`}
                                        data-testid="selo-candidaturas"
                                    >
                                        <span className="text-[11px]">{EMOJI_CANDIDATURA}</span>{filaCandidaturas.get(needKey)!.length}
                                    </button>
                                )}
                                {minhaCandidaturaPorVaga.has(needKey) ? (
                                    <button
                                        onClick={(e) => { e.stopPropagation(); cancelarPelaGrade(minhaCandidaturaPorVaga.get(needKey)!); }}
                                        className="inline-flex items-center gap-0.5 text-[10px] font-bold leading-none px-1.5 py-0.5 rounded-full bg-blue-600 text-white ring-1 ring-blue-700 hover:bg-blue-700 whitespace-nowrap"
                                        title="Sua candidatura, aguardando a supervisão (clique para cancelar)"
                                        data-testid="minha-candidatura"
                                    >
                                        <span className="text-[11px]">{EMOJI_CANDIDATURA}</span>{ordinal(minhaCandidaturaPorVaga.get(needKey)!.posicao)}
                                    </button>
                                ) : minhasVagas.has(needKey) && (
                                    <button
                                        onClick={(e) => { e.stopPropagation(); candidatarPelaGrade(needKey); }}
                                        className="inline-flex items-center gap-0.5 text-[10px] font-bold leading-none px-1.5 py-0.5 rounded-full bg-orange-500 text-white ring-1 ring-orange-600 hover:bg-orange-600 whitespace-nowrap"
                                        title="Você pode se candidatar a esta vaga"
                                        data-testid="candidatar-grade"
                                    >
                                        <span className="text-[11px]">{EMOJI_CANDIDATURA}</span>Candidatar
                                    </button>
                                )}

                                <VagasReforcoPostos
                                    stations={activeStations}
                                    usefulSkills={currentNeed?.usefulSkills || SEM_POSTOS_UTEIS}
                                    hasVacancies={hasVacancies}
                                />
                            </div>

                            {/* Botão de Liberação Rápida (Hover) - Apenas se houver regra de reforço e permissão */}
                            {canManageSchedule && hasReinforcementRule && (
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleToggleRelease(dateStr, shiftId);
                                    }}
                                    className={`absolute top-0 right-0 p-1 bg-white/90 shadow-sm rounded-bl-md opacity-0 group-hover:opacity-100 transition-opacity z-10 ${isReleased ? 'text-emerald-600' : 'text-slate-400 hover:text-emerald-500'}`}
                                    title={isReleased ? (isManual ? "Liberação Manual Ativa (Clique para bloquear)" : "Liberação Automática Ativa") : "Liberar reforço para todos os grupos"}
                                >
                                    {isReleased ? <Unlock size={12} /> : <Lock size={12} />}
                                </button>
                            )}

                            {/* Botão de Propaganda (Hover) - Apenas se houver vagas reais */}
                            {hasVacancies && canManageSchedule && (
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        openPropaganda(date, shift, scheduledGroup, reinforcementGroup, isReleased);
                                    }}
                                    className="absolute top-0 left-0 p-1 bg-white/90 shadow-sm rounded-br-md opacity-0 group-hover:opacity-100 transition-opacity z-10 text-slate-400 hover:text-orange-500"
                                    title="Gerar propaganda de reforço (JPG)"
                                >
                                    <Camera size={12} />
                                </button>
                            )}
                        </td>
                    );
                });
            })}
        </tr>
    );

    /**
     * Renderiza a linha de Treinamento.
     */
    const renderTrainingRow = () => (
        <tr className="bg-indigo-50">
            <td
                className="bg-indigo-100 border-r border-b border-slate-400 px-2 py-2 text-center font-bold text-xs text-indigo-800 align-middle justify-center cursor-pointer hover:bg-indigo-200 transition-colors"
                style={{ width: `${labelColumnWidth}px`, minWidth: `${labelColumnWidth}px` }}
                onClick={() => setTrainingCollapsed(!trainingCollapsed)}
                title={trainingCollapsed ? "Clique para expandir treinamentos" : "Clique para recolher treinamentos"}
            >
                TREINAMENTO
            </td>
            {datesToShow.map(date => {
                const dateStr = toLocalISOString(date);
                const dateCycle = getShiftCycleAt(shiftCycles, date);
                const dateShifts = getVisibleShiftsForDate(date);

                if (dateShifts.length === 0) {
                    return <td key={`${dateStr}-training-empty`} className="border-r border-b border-slate-400 p-1 align-top bg-slate-300/40 text-center text-[9px] text-slate-400">S/E</td>;
                }

                return dateShifts.map((shift: ShiftConfig, sIdx) => {
                    const shiftId = shift.id || shift.name;
                    const trainingAllocations = [...(allocationsIndex[`${dateStr}|${shiftId}|${sectorSystemIds.STATION_TRAINING}`] || [])]
                        .sort((a, b) => (a.position || 0) - (b.position || 0));

                    const isLastShift = sIdx === dateShifts.length - 1;
                    return (
                        <td key={`${dateStr}-training-${sIdx}`} className={`${isLastShift ? 'border-r-2 border-slate-500' : 'border-r border-slate-400'} border-b p-1 align-top ${draggingEmployeeId && isValidDropTarget({ zone: 'TRAINING', date: dateStr, shiftId, stationId: sectorSystemIds.STATION_TRAINING }) ? 'ring-2 ring-inset ring-blue-500' : ''}`}
                            onDragOver={(e) => handleDragOverZone(e, { zone: 'TRAINING', date: dateStr, shiftId, stationId: sectorSystemIds.STATION_TRAINING })}
                            onDrop={(e) => handleDropOnZone(e, { zone: 'TRAINING', date: dateStr, shiftId, stationId: sectorSystemIds.STATION_TRAINING, position: trainingAllocations.length })}
                        >
                            {trainingCollapsed ? (
                                <div
                                    className="flex items-center justify-center h-full min-h-[24px] cursor-pointer hover:bg-indigo-200/50 rounded transition-colors group"
                                    onClick={() => setTrainingCollapsed(false)}
                                    title="Clique para expandir"
                                >
                                    <span className="text-[10px] font-bold text-indigo-600 group-hover:scale-110 transition-transform">
                                        {trainingAllocations.length}
                                    </span>
                                </div>
                            ) : (
                                <div className={isMonthlyAvatarMode ? 'flex flex-wrap gap-0.5 justify-center items-center py-0.5' : 'flex flex-col gap-1 justify-center'}>
                                    {trainingAllocations.map(alloc => {
                                        const emp = employeesById.get(alloc.employeeId);
                                        if (!emp) return null;

                                        const reforcoRecord = (emp.history?.records || []).find(r => r.type === 'REFORCO' && r.startDate === dateStr);
                                        let emojiItems: EmojiItem[] = [];
                                        let containerClass = "bg-indigo-100 border-indigo-300 text-indigo-800";
                                        let nonPriorityWarningTitle = '';

                                        // REFORÇO / PERMUTA
                                        if (reforcoRecord) {
                                            // Verificar Dobra (Lógica Comum)
                                            const currentShiftIndex = dateShifts.findIndex(s => (s.id || s.name) === shiftId);
                                            let prevShiftId = '';
                                            let prevShiftDate = new Date(date);

                                            if (currentShiftIndex > 0) {
                                                prevShiftId = dateShifts[currentShiftIndex - 1].id || dateShifts[currentShiftIndex - 1].name;
                                            } else {
                                                const prevDate = new Date(date);
                                                prevDate.setDate(prevDate.getDate() - 1);
                                                const prevCycle = getShiftCycleAt(shiftCycles, prevDate);
                                                const prevShifts = prevCycle?.shiftsConfig || [];
                                                if (prevShifts.length > 0) {
                                                    const lastShift = prevShifts[prevShifts.length - 1];
                                                    prevShiftId = lastShift.id || lastShift.name;
                                                    prevShiftDate = prevDate;
                                                }
                                            }

                                            const previousShiftGroup = prevShiftId ? calculateShiftGroup(prevShiftDate, prevShiftId, false, shiftCycles) : '??';
                                            const empGroup = getOriginalGroupOnDate(emp, date);

                                            const prevShiftDateStr = prevShiftId ? toLocalISOString(prevShiftDate) : '';
                                            const hasAllocationInPrevShift = prevShiftId && allocations.some(a =>
                                                a.date === prevShiftDateStr &&
                                                a.shiftId === prevShiftId &&
                                                a.employeeId === emp.id &&
                                                a.stationId !== SYSTEM_IDS.STATION_RELEASE_MARKER
                                            );

                                            // Identifica se é Dobra (Double Shift)
                                            const isDoubleShift = ((empGroup === previousShiftGroup) || hasAllocationInPrevShift) &&
                                                !(prevShiftId && isIntervalGreaterThan11Hours(prevShiftDate, prevShiftId, date, shiftId, shiftCycles)) &&
                                                !isEmployeeAbsentOnDate(emp, prevShiftDate, shiftCycles, shifts, absenceTypes);

                                            if (reforcoRecord.value === 'REFORCO') {
                                                emojiItems.push({emoji: '💰', title: 'Reforço'});
                                                if (isDoubleShift) {
                                                    emojiItems.push({emoji: '⚡', title: 'Dobra de turno'});
                                                }
                                                containerClass = "bg-green-100 border-green-400 text-green-800";
                                                if (generalSettings.showNonPriorityReinforcementWarning) {
                                                    const priorityGroup = calculateShiftGroup(date, shiftId, true, shiftCycles);
                                                    if (priorityGroup !== '??' && priorityGroup !== '-' && empGroup !== priorityGroup) {
                                                        containerClass += ' ring-2 ring-yellow-400';
                                                        nonPriorityWarningTitle = `Reforço fora do grupo prioritário (${priorityGroup})`;
                                                    }
                                                }
                                            } else if (reforcoRecord.value === 'PERMUTA') {
                                                emojiItems.push({emoji: '🔄', title: 'Permuta'});
                                                if (isDoubleShift) {
                                                    emojiItems.push({emoji: '⚡', title: 'Dobra de turno'});
                                                }
                                                containerClass = "bg-purple-100 border-purple-400 text-purple-800";
                                            }
                                        }

                                        // DÉBITO DE HORAS
                                        const debitoRecord = (emp.history?.records || []).find(r =>
                                            r.type === 'AUSENCIA' && r.value === 'DÉBITO DE HORAS' &&
                                            r.startDate <= dateStr &&
                                            (!r.endDate || r.endDate >= dateStr)
                                        );
                                        if (debitoRecord) {
                                            let duration = 0;
                                            try {
                                                const details = debitoRecord.details ? JSON.parse(debitoRecord.details) : {};
                                                duration = details.duration || 0;
                                            } catch (e) { }

                                            let shiftDuration = 12;
                                            const group = getOriginalGroupOnDate(emp, date);
                                            if (group) {
                                                const shiftId = getShiftIdForGroupOnDate(date, group, shiftCycles);
                                                const shift = shifts.find(s => s.id === shiftId);
                                                if (shift) shiftDuration = shift.duration;
                                            }

                                            if (duration > (shiftDuration / 2)) {
                                                emojiItems.push({emoji: '📉', title: 'Débito de horas (parcial)'});
                                            } else {
                                                emojiItems.push({emoji: '🕒', title: 'Débito de horas'});
                                            }
                                        }

                                        // BRIGADISTA
                                        const isBrigadista = (emp.history?.records || []).some(r => r.type === 'ATRIBUICAO' && r.value === 'BRIGADISTA' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                                        if (isBrigadista) {
                                            emojiItems.push({emoji: '👨‍🚒', title: 'Brigadista'});
                                        }

                                        // POSIÇÃO FIXA
                                        const posicaoFixaRecordTr = (emp.history?.records || []).find(r =>
                                            r.type === 'POSICAO_FIXA' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr)
                                        );
                                        if (posicaoFixaRecordTr) {
                                            emojiItems.push({emoji: '📌', title: `Posição Fixa: ${posicaoFixaRecordTr.value}${posicaoFixaRecordTr.comment ? `\nMotivo: ${posicaoFixaRecordTr.comment}` : ''}`});
                                        }

                                        // TREINAMENTO (Mostrar apenas para empregados com registro de treinamento ativo)
                                        const hasActiveTreinamento = (emp.history?.records || []).some(r => r.type === 'TREINAMENTO' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                                        if (hasActiveTreinamento) {
                                            const isPriorityTr = hasPriorityTraining(emp, dateStr);
                                            emojiItems.push({emoji: '🎓', title: isPriorityTr ? 'Treinamento prioritário' : 'Em treinamento', className: isPriorityTr ? EMOJI_TREINAMENTO_PRIORITARIO : undefined});
                                        }

                                        const coberturaTr = marcaDeCoberturaInterna(dateStr, shiftId, emp);
                                        if (coberturaTr) emojiItems.unshift(coberturaTr.item);

                                        if (isMonthlyAvatarMode) {
                                            const compactRing = containerClass.includes('green') ? 'border-green-400 bg-green-100'
                                                : containerClass.includes('purple') ? 'border-purple-400 bg-purple-100'
                                                : 'border-indigo-400 bg-indigo-100';
                                            return renderCompactAvatarChip(
                                                emp,
                                                date,
                                                dateShifts,
                                                () => handleCellClick(date, shiftId, sectorSystemIds.STATION_TRAINING, 'Treinamento', dateShifts.length === 1, alloc.position || 0, 'SHIFT', emp.id),
                                                compactRing,
                                                emojiItems,
                                                'top',
                                                {
                                                    employeeId: emp.id,
                                                    zone: 'TRAINING',
                                                    date: dateStr,
                                                    shiftId,
                                                    allocationId: alloc.id,
                                                    stationId: sectorSystemIds.STATION_TRAINING,
                                                    position: alloc.position || 0,
                                                },
                                            );
                                        }

                                        return (
                                            <EmployeeTooltip mostrarProficiencia={canSeeProficiency}
                                                key={emp.id}
                                                employee={emp}
                                                date={date}
                                                stations={allStations}
                                                extraHolidays={currentSector?.extra_holidays}
                                                direction="top"
                                                enabled={tooltipsHabilitados}
                                                generalSettings={generalSettings}
                                                allocations={allocations}
                                                shifts={dateShifts}
                                            >
                                                <div
                                                    onClick={() => handleCellClick(date, shiftId, sectorSystemIds.STATION_TRAINING, 'Treinamento', dateShifts.length === 1, alloc.position || 0, 'SHIFT', emp.id)}
                                                    onMouseEnter={() => setHoveredEmployeeId(emp.id)}
                                                    onMouseLeave={() => setHoveredEmployeeId(null)}
                                                    title={nonPriorityWarningTitle || undefined}
                                                    draggable={canManageSchedule}
                                                    onDragStart={(e) => handleDragStart(e, {
                                                        employeeId: emp.id,
                                                        zone: 'TRAINING',
                                                        date: dateStr,
                                                        shiftId,
                                                        allocationId: alloc.id,
                                                        stationId: sectorSystemIds.STATION_TRAINING,
                                                        position: alloc.position || 0,
                                                    })}
                                                    onDragEnd={handleDragEnd}
                                                    className={`text-[10px] w-full border px-1 py-0.5 rounded shadow-sm cursor-pointer hover:border-opacity-100 hover:ring-2 hover:ring-indigo-300 transition-all flex items-center justify-center gap-1 ${containerClass} ${(() => {
                                                        const isHighlighted = hoveredEmployeeId === emp.id && generalSettings.showConsecutiveDaysIndicator;
                                                        return isHighlighted ? 'ring-2 ring-blue-500 shadow-md scale-[1.02] z-10' : (coberturaTr?.anel ?? '');
                                                    })()}`}
                                                >
                                                    <span className="font-bold truncate flex items-center gap-1">
                                                        {emojiItems.length > 0 && emojiItems.map((item, i) => <span key={i} title={item.title} className={`text-sm leading-none cursor-help ${item.className ?? ''}`}>{item.emoji}</span>)}
                                                        {emp.shortName}
                                                        {(() => {
                                                            const comments = getActiveComments(emp, dateStr);
                                                            if (comments.length > 0) {
                                                                return (
                                                                    <span title={comments.join('\n')} className="cursor-help text-sm">💬</span>
                                                                );
                                                            }
                                                            return null;
                                                        })()}
                                                    </span>
                                                    {generalSettings.showConsecutiveDaysIndicator && (
                                                        <ConsecutiveDaysIndicator className="ml-1 mr-0.5" streak={getStreak(emp, dateStr)} />
                                                    )}
                                                </div>
                                            </EmployeeTooltip>
                                        );
                                    })}
                                    <div
                                        className={`flex items-center justify-center cursor-pointer opacity-50 hover:opacity-100 transition-opacity ${isMonthlyAvatarMode ? 'w-5 h-5' : 'h-4 w-full'}`}
                                        onClick={() => handleCellClick(date, shiftId, sectorSystemIds.STATION_TRAINING, 'Treinamento', dateShifts.length === 1, trainingAllocations.length, 'SHIFT')}
                                    >
                                        <Plus size={10} className="text-indigo-400" />
                                    </div>
                                </div>
                            )}
                        </td>
                    );
                });
            })}
        </tr>
    );

    /**
     * Renderiza a linha de Treinamento para o Administrativo (ADM).
     */
    const renderAdmTrainingRow = () => (
        <tr className="bg-indigo-50">
            <td
                className="bg-indigo-100 border-r border-b border-slate-400 px-2 py-1 text-center font-bold text-xs text-indigo-800 align-middle justify-center cursor-pointer hover:bg-indigo-200 transition-colors"
                style={{ width: `${labelColumnWidth}px`, minWidth: `${labelColumnWidth}px` }}
                onClick={() => setTrainingCollapsed(!trainingCollapsed)}
                title={trainingCollapsed ? "Clique para expandir treinamentos" : "Clique para recolher treinamentos"}
            >
                TREINAMENTO ADM
            </td>
            {datesToShow.map(date => {
                const dateStr = toLocalISOString(date);
                const dateCycle = getShiftCycleAt(shiftCycles, date);
                const dateShifts = getVisibleShiftsForDate(date);
                const colSpan = dateShifts.length || 1;

                if (dateShifts.length === 0) {
                    return <td key={`${dateStr}-adm-training-empty`} colSpan={colSpan} className="border-r border-b border-slate-400 bg-slate-300/60 p-1 align-top text-center text-[9px] text-slate-400">S/E</td>;
                }

                // Coletar alocações de todos os turnos que correspondem a treinamento
                const admTrainingAllocations = dateShifts.flatMap(shift => {
                    const shiftId = shift.id || shift.name;
                    return allocationsIndex[`${dateStr}|${shiftId}|${sectorSystemIds.STATION_ADM_TRAINING}`] || [];
                }).sort((a, b) => (a.position || 0) - (b.position || 0));

                // Empregados cujo TROCA_ADM/PHTT aponta diretamente para Treinamento ADM (ADM_TRAINING)
                const anchorShiftForTraining = dateShifts[0]?.id || dateShifts[0]?.name || 'ADM';
                const autoTrainingEmployees = !isNonWorkingDay(date, currentSector?.extra_holidays) ? employees.filter(emp => {
                    if (emp.status !== 'ACTIVE' || emp.id === sectorSystemIds.EMPLOYEE_SYSTEM) return false;
                    if (!isEmployeeAvailableForGroup(emp, date, 'ADM', anchorShiftForTraining, shiftCycles, shifts)) return false;
                    if (admTrainingAllocations.some(a => a.employeeId === emp.id)) return false;

                    // Verificar TROCA_ADM primeiro (prioridade máxima)
                    const trocaAdmRecord = (emp.history?.records || []).find(r =>
                        r.type === 'TROCA_ADM' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr)
                    );
                    if (trocaAdmRecord) {
                        try {
                            const d = trocaAdmRecord.details ? JSON.parse(trocaAdmRecord.details) : {};
                            return d.admStationId === 'ADM_TRAINING';
                        } catch { return false; }
                    }

                    const phttRecord = getPhttVigente(emp.history?.records, dateStr);
                    const phtRecord = getPhtVigente(emp.history?.records, dateStr);
                    const activeRecord = phttRecord || phtRecord;
                    if (!activeRecord?.details) return false;
                    try {
                        const d = typeof activeRecord.details === 'string' ? JSON.parse(activeRecord.details) : activeRecord.details;
                        return d?.admStationId === 'ADM_TRAINING';
                    } catch { return false; }
                }) : [];

                return (
                    <td key={`${dateStr}-adm-training`} colSpan={colSpan} className="border-r-2 border-slate-500 border-b p-1 align-top">
                        {trainingCollapsed ? (
                            <div
                                className="flex items-center justify-center h-full min-h-[24px] cursor-pointer hover:bg-indigo-200/50 rounded transition-colors group"
                                onClick={() => setTrainingCollapsed(false)}
                                title="Clique para expandir"
                            >
                                <span className="text-[10px] font-bold text-indigo-600 group-hover:scale-110 transition-transform">
                                    {admTrainingAllocations.length + autoTrainingEmployees.length}
                                </span>
                            </div>
                        ) : (
                            <div className={isMonthlyAvatarMode ? 'flex flex-wrap gap-0.5 justify-center items-center py-0.5' : 'flex flex-col gap-1 justify-center'}>
                                {admTrainingAllocations.map(alloc => {
                                    const emp = employeesById.get(alloc.employeeId);
                                    if (!emp) return null;

                                    const dateStr = toLocalISOString(date);
                                    const reforcoRecord = (emp.history?.records || []).find(r => r.type === 'REFORCO' && r.startDate === dateStr);
                                    let emojiItems: EmojiItem[] = [];
                                    let containerClass = "bg-indigo-100 border-indigo-300 text-indigo-800";

                                    if (reforcoRecord) {
                                        // Verificar Dobra (Double Shift) - Lógica adaptada para contexto ADM
                                        const currentShiftId = alloc.shiftId;
                                        const currentShiftIndex = dateShifts.findIndex(s => (s.id || s.name) === currentShiftId);
                                        let prevShiftId = '';
                                        let prevShiftDate = new Date(date);

                                        if (currentShiftIndex > 0) {
                                            prevShiftId = dateShifts[currentShiftIndex - 1].id || dateShifts[currentShiftIndex - 1].name;
                                        } else {
                                            const prevDate = new Date(date);
                                            prevDate.setDate(prevDate.getDate() - 1);
                                            const prevCycle = getShiftCycleAt(shiftCycles, prevDate);
                                            const prevShifts = prevCycle?.shiftsConfig || [];
                                            if (prevShifts.length > 0) {
                                                const lastShift = prevShifts[prevShifts.length - 1];
                                                prevShiftId = lastShift.id || lastShift.name;
                                                prevShiftDate = prevDate;
                                            }
                                        }

                                        const previousShiftGroup = prevShiftId ? calculateShiftGroup(prevShiftDate, prevShiftId, false, shiftCycles) : '??';
                                        const empGroup = getOriginalGroupOnDate(emp, date);

                                        const prevShiftDateStr = prevShiftId ? toLocalISOString(prevShiftDate) : '';
                                        const hasAllocationInPrevShift = prevShiftId && allocations.some(a =>
                                            a.date === prevShiftDateStr &&
                                            a.shiftId === prevShiftId &&
                                            a.employeeId === emp.id &&
                                            a.stationId !== SYSTEM_IDS.STATION_RELEASE_MARKER
                                        );

                                        // Identifica se é Dobra (Double Shift)
                                        const isDoubleShift = ((empGroup === previousShiftGroup) || hasAllocationInPrevShift) &&
                                            !(prevShiftId && isIntervalGreaterThan11Hours(prevShiftDate, prevShiftId, date, currentShiftId, shiftCycles)) &&
                                            !isEmployeeAbsentOnDate(emp, prevShiftDate, shiftCycles, shifts, absenceTypes);

                                        if (reforcoRecord.value === 'REFORCO') {
                                            emojiItems.push({emoji: '💰', title: 'Reforço'});
                                            if (isDoubleShift) emojiItems.push({emoji: '⚡', title: 'Dobra de turno'});
                                            containerClass = "bg-green-100 border-green-400 text-green-800";
                                        } else if (reforcoRecord.value === 'PERMUTA') {
                                            emojiItems.push({emoji: '🔄', title: 'Permuta'});
                                            if (isDoubleShift) emojiItems.push({emoji: '⚡', title: 'Dobra de turno'});
                                            containerClass = "bg-purple-100 border-purple-400 text-purple-800";
                                        }
                                    }

                                    // BRIGADISTA
                                    const isBrigadista = (emp.history?.records || []).some(r => r.type === 'ATRIBUICAO' && r.value === 'BRIGADISTA' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                                    if (isBrigadista) {
                                        emojiItems.push({emoji: '👨‍🚒', title: 'Brigadista'});
                                    }

                                    // POSIÇÃO FIXA
                                    const posicaoFixaRecordAdm = (emp.history?.records || []).find(r =>
                                        r.type === 'POSICAO_FIXA' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr)
                                    );
                                    if (posicaoFixaRecordAdm) {
                                        emojiItems.push({emoji: '📌', title: `Posição Fixa: ${posicaoFixaRecordAdm.value}${posicaoFixaRecordAdm.comment ? `\nMotivo: ${posicaoFixaRecordAdm.comment}` : ''}`});
                                    }

                                    // TREINAMENTO (Mostrar apenas para empregados com registro de treinamento ativo)
                                    const hasActiveTreinamento = (emp.history?.records || []).some(r => r.type === 'TREINAMENTO' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                                    if (hasActiveTreinamento) {
                                        const isPriorityTr = hasPriorityTraining(emp, dateStr);
                                        emojiItems.push({emoji: '🎓', title: isPriorityTr ? 'Treinamento prioritário' : 'Em treinamento', className: isPriorityTr ? EMOJI_TREINAMENTO_PRIORITARIO : undefined});
                                    }

                                    // DÉBITO DE HORAS
                                    const debitoRecord = (emp.history?.records || []).find(r =>
                                        r.type === 'AUSENCIA' && r.value === 'DÉBITO DE HORAS' &&
                                        r.startDate <= dateStr &&
                                        (!r.endDate || r.endDate >= dateStr)
                                    );
                                    if (debitoRecord) {
                                        let duration = 0;
                                        try {
                                            const details = debitoRecord.details ? JSON.parse(debitoRecord.details) : {};
                                            duration = details.duration || 0;
                                        } catch (e) { }

                                        let shiftDuration = 12;
                                        const group = getOriginalGroupOnDate(emp, date);
                                        if (group) {
                                            const sId = getShiftIdForGroupOnDate(date, group, shiftCycles);
                                            const s = shifts.find(sh => sh.id === sId);
                                            if (s) shiftDuration = s.duration;
                                        }

                                        if (duration > (shiftDuration / 2)) {
                                            emojiItems.push({emoji: '📉', title: 'Débito de horas (parcial)'});
                                        } else {
                                            emojiItems.push({emoji: '🕒', title: 'Débito de horas'});
                                        }
                                    }

                                    if (isMonthlyAvatarMode) {
                                        const compactRing = containerClass.includes('green') ? 'border-green-400 bg-green-100'
                                            : containerClass.includes('purple') ? 'border-purple-400 bg-purple-100'
                                            : 'border-indigo-400 bg-indigo-100';
                                        return renderCompactAvatarChip(
                                            emp,
                                            date,
                                            dateShifts,
                                            () => handleCellClick(date, alloc.shiftId, sectorSystemIds.STATION_ADM_TRAINING, 'Treinamento ADM', true, alloc.position || 0, 'ADM', emp.id),
                                            compactRing,
                                            emojiItems,
                                            'top',
                                        );
                                    }

                                    return (
                                        <EmployeeTooltip mostrarProficiencia={canSeeProficiency}
                                            key={emp.id}
                                            employee={emp}
                                            date={date}
                                            stations={allStations}
                                            extraHolidays={currentSector?.extra_holidays}
                                            direction="top"
                                            enabled={tooltipsHabilitados}
                                            generalSettings={generalSettings}
                                            allocations={allocations}
                                            shifts={dateShifts}
                                        >
                                            <div
                                                onClick={() => handleCellClick(date, alloc.shiftId, sectorSystemIds.STATION_ADM_TRAINING, 'Treinamento ADM', true, alloc.position || 0, 'ADM', emp.id)}
                                                onMouseEnter={() => setHoveredEmployeeId(emp.id)}
                                                onMouseLeave={() => setHoveredEmployeeId(null)}
                                                className={`text-[10px] w-full border px-1 py-0.5 rounded shadow-sm cursor-pointer hover:border-opacity-100 hover:ring-2 hover:ring-indigo-300 transition-all flex items-center justify-center gap-1 ${containerClass} ${(() => {
                                                    const isHighlighted = hoveredEmployeeId === emp.id && generalSettings.showConsecutiveDaysIndicator;
                                                    return isHighlighted ? 'ring-2 ring-blue-500 shadow-md scale-[1.02] z-10' : '';
                                                })()}`}
                                            >
                                                <span className="font-bold truncate flex items-center gap-1">
                                                    {emojiItems.length > 0 && emojiItems.map((item, i) => <span key={i} title={item.title} className={`text-sm leading-none cursor-help ${item.className ?? ''}`}>{item.emoji}</span>)}
                                                    {emp.shortName}
                                                    {(() => {
                                                        const comments = getActiveComments(emp, dateStr);
                                                        if (comments.length > 0) {
                                                            return (
                                                                <span title={comments.join('\n')} className="cursor-help text-sm">💬</span>
                                                            );
                                                        }
                                                        return null;
                                                    })()}
                                                </span>
                                                {generalSettings.showConsecutiveDaysIndicator && (
                                                    <ConsecutiveDaysIndicator className="ml-1 mr-0.5" streak={getStreak(emp, dateStr)} />
                                                )}
                                            </div>
                                        </EmployeeTooltip>
                                    );
                                })}
                                {/* Empregados com PHTT apontando para TREINAMENTO ADM (auto) */}
                                {autoTrainingEmployees.map(emp => {
                                    const isBrigadista = (emp.history?.records || []).some(r => r.type === 'ATRIBUICAO' && r.value === 'BRIGADISTA' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                                    const hasActiveTreinamento = (emp.history?.records || []).some(r => r.type === 'TREINAMENTO' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                                    const displayEmoji = `${isBrigadista ? '👨‍🚒 ' : ''}${hasActiveTreinamento ? '🎓 ' : ''}`;

                                    if (isMonthlyAvatarMode) {
                                        const autoEmojiItems: EmojiItem[] = [];
                                        if (isBrigadista) autoEmojiItems.push({ emoji: '👨‍🚒', title: 'Brigadista' });
                                        if (hasActiveTreinamento) autoEmojiItems.push(...emojiItemsDoTexto('🎓', hasPriorityTraining(emp, dateStr)));
                                        return renderCompactAvatarChip(
                                            emp,
                                            date,
                                            dateShifts,
                                            () => handleCellClick(date, anchorShiftForTraining, sectorSystemIds.STATION_ADM_TRAINING, 'Treinamento ADM', true, admTrainingAllocations.length, 'ADM', emp.id),
                                            'border-indigo-300 border-dashed bg-indigo-50',
                                            autoEmojiItems,
                                            'top',
                                        );
                                    }

                                    return (
                                        <EmployeeTooltip mostrarProficiencia={canSeeProficiency}
                                            key={emp.id}
                                            employee={emp}
                                            date={date}
                                            stations={allStations}
                                            extraHolidays={currentSector?.extra_holidays}
                                            direction="top"
                                            enabled={tooltipsHabilitados}
                                            generalSettings={generalSettings}
                                            allocations={allocations}
                                            shifts={dateShifts}
                                        >
                                            <div
                                                onClick={() => handleCellClick(date, anchorShiftForTraining, sectorSystemIds.STATION_ADM_TRAINING, 'Treinamento ADM', true, admTrainingAllocations.length, 'ADM', emp.id)}
                                                onMouseEnter={() => setHoveredEmployeeId(emp.id)}
                                                onMouseLeave={() => setHoveredEmployeeId(null)}
                                                className={`text-[10px] w-full border border-dashed px-1 py-0.5 rounded shadow-sm cursor-pointer hover:ring-2 hover:ring-indigo-300 transition-all flex items-center justify-center gap-1 bg-indigo-50 border-indigo-300 text-indigo-700 ${hoveredEmployeeId === emp.id && generalSettings.showConsecutiveDaysIndicator ? 'ring-2 ring-blue-500 shadow-md scale-[1.02] z-10' : ''}`}
                                                title="Alocado via PHTT Treinamento ADM"
                                            >
                                                <span className="font-bold truncate flex items-center gap-1">
                                                    {emojiItemsDoTexto(displayEmoji, displayEmoji.includes('🎓') && hasPriorityTraining(emp, dateStr)).map((item, i) => <span key={i} title={item.title || undefined} className={`text-sm leading-none ${item.className ?? ''}`}>{item.emoji}</span>)}
                                                    {emp.shortName}
                                                    {(() => {
                                                        const comments = getActiveComments(emp, dateStr);
                                                        if (comments.length > 0) {
                                                            return (
                                                                <span title={comments.join('\n')} className="cursor-help text-sm">💬</span>
                                                            );
                                                        }
                                                        return null;
                                                    })()}
                                                </span>
                                                {generalSettings.showConsecutiveDaysIndicator && (
                                                    <ConsecutiveDaysIndicator className="ml-1 mr-0.5" streak={getStreak(emp, dateStr)} />
                                                )}
                                            </div>
                                        </EmployeeTooltip>
                                    );
                                })}
                                {!isNonWorkingDay(date, currentSector?.extra_holidays) && (
                                    <div className="flex flex-row gap-4 justify-center items-center mt-1">
                                        <div
                                            className="h-4 flex items-center justify-center cursor-pointer opacity-50 hover:opacity-100 transition-opacity"
                                            onClick={() => handleReplicatePreviousAdmTraining(date)}
                                            title="Replicar do último dia útil trabalhado"
                                        >
                                            <RotateCcw size={12} className="text-indigo-600" />
                                        </div>
                                        <div
                                            className="h-4 flex items-center justify-center cursor-pointer opacity-50 hover:opacity-100 transition-opacity"
                                            onClick={() => {
                                                const anchorShiftId = dateShifts[0]?.id || dateShifts[0]?.name;
                                                handleCellClick(date, anchorShiftId, sectorSystemIds.STATION_ADM_TRAINING, 'Treinamento ADM', true, admTrainingAllocations.length, 'ADM')
                                            }}
                                            title="Adicionar alocação manual"
                                        >
                                            <Plus size={12} className="text-indigo-400" />
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </td>
                );
            })}
        </tr>
    );

    /**
     * Renderiza a linha de funcionários Extras (excluídos dos cálculos do turno).
     */
    const renderExtrasRow = () => (
        <tr className="bg-amber-50">
            <td
                className="bg-amber-100 border-r border-b border-slate-400 px-2 py-2 text-center font-bold text-xs text-amber-800 align-middle justify-center cursor-pointer hover:bg-amber-200 transition-colors"
                style={{ width: `${labelColumnWidth}px`, minWidth: `${labelColumnWidth}px` }}
                onClick={() => setExtrasCollapsed(!extrasCollapsed)}
                title={extrasCollapsed ? "Clique para expandir extras" : "Clique para recolher extras"}
            >
                EXTRAS
            </td>
            {datesToShow.map(date => {
                const dateStr = toLocalISOString(date);
                const dateCycle = getShiftCycleAt(shiftCycles, date);
                const dateShifts = getVisibleShiftsForDate(date);

                if (dateShifts.length === 0) {
                    return <td key={`${dateStr}-extras-empty`} className="border-r border-b border-slate-400 p-1 align-top bg-slate-300/40 text-center text-[9px] text-slate-400">S/E</td>;
                }

                return dateShifts.map((shift: ShiftConfig, sIdx) => {
                    const shiftId = shift.id || shift.name;
                    const extrasAllocations = [...(allocationsIndex[`${dateStr}|${shiftId}|${sectorSystemIds.STATION_EXTRAS}`] || [])]
                        .sort((a, b) => (a.position || 0) - (b.position || 0));

                    const isLastShift = sIdx === dateShifts.length - 1;
                    return (
                        <td key={`${dateStr}-extras-${sIdx}`} className={`${isLastShift ? 'border-r-2 border-slate-500' : 'border-r border-slate-400'} border-b p-1 align-top ${draggingEmployeeId && isValidDropTarget({ zone: 'EXTRAS', date: dateStr, shiftId, stationId: sectorSystemIds.STATION_EXTRAS }) ? 'ring-2 ring-inset ring-blue-500' : ''}`}
                            onDragOver={(e) => handleDragOverZone(e, { zone: 'EXTRAS', date: dateStr, shiftId, stationId: sectorSystemIds.STATION_EXTRAS })}
                            onDrop={(e) => handleDropOnZone(e, { zone: 'EXTRAS', date: dateStr, shiftId, stationId: sectorSystemIds.STATION_EXTRAS, position: extrasAllocations.length })}
                        >
                            {extrasCollapsed ? (
                                <div
                                    className="flex items-center justify-center h-full min-h-[24px] cursor-pointer hover:bg-amber-200/50 rounded transition-colors group"
                                    onClick={() => setExtrasCollapsed(false)}
                                    title="Clique para expandir"
                                >
                                    <span className="text-[10px] font-bold text-amber-600 group-hover:scale-110 transition-transform">
                                        {extrasAllocations.length}
                                    </span>
                                </div>
                            ) : (
                                <div className={isMonthlyAvatarMode ? 'flex flex-wrap gap-0.5 justify-center items-center py-0.5' : 'flex flex-col gap-1 justify-center'}>
                                    {extrasAllocations.map(alloc => {
                                        const emp = employeesById.get(alloc.employeeId);
                                        if (!emp) return null;

                                        const emojiItems: EmojiItem[] = [];

                                        // REFORÇO / PERMUTA — a faixa EXTRAS fica fora da conta do turno, mas quem
                                        // está nela por reforço é reforço igual, e é pelo 💰 que se reconhece isso na
                                        // escala. O registro é escolhido pelo turno que ele próprio aponta
                                        // (`details.shiftId`): sem isso, um reforço da noite acenderia o símbolo
                                        // também no dia.
                                        const reforcoRecord = (emp.history?.records || []).find(r => {
                                            if (r.type !== 'REFORCO' || r.startDate !== dateStr) return false;
                                            try {
                                                const d = r.details ? JSON.parse(r.details) : {};
                                                if (d.shiftId && d.shiftId !== shiftId) return false;
                                            } catch (e) { }
                                            return true;
                                        });

                                        if (reforcoRecord?.value === 'REFORCO' || reforcoRecord?.value === 'PERMUTA') {
                                            const isPermuta = reforcoRecord.value === 'PERMUTA';
                                            emojiItems.push(isPermuta
                                                ? { emoji: '🔄', title: 'Permuta' }
                                                : { emoji: '💰', title: 'Reforço' });
                                            if (isDobraDeTurno(emp, date, shiftId, dateShifts)) {
                                                emojiItems.push({ emoji: '⚡', title: 'Dobra de turno' });
                                            }
                                        }

                                        const isBrigadista = (emp.history?.records || []).some(r => r.type === 'ATRIBUICAO' && r.value === 'BRIGADISTA' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                                        if (isBrigadista) emojiItems.push({emoji: '👨‍🚒', title: 'Brigadista'});

                                        const posicaoFixaRecordExtra = (emp.history?.records || []).find(r =>
                                            r.type === 'POSICAO_FIXA' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr)
                                        );
                                        if (posicaoFixaRecordExtra) {
                                            emojiItems.push({emoji: '📌', title: `Posição Fixa: ${posicaoFixaRecordExtra.value}${posicaoFixaRecordExtra.comment ? `\nMotivo: ${posicaoFixaRecordExtra.comment}` : ''}`});
                                        }

                                        const coberturaEx = marcaDeCoberturaInterna(dateStr, shiftId, emp);
                                        if (coberturaEx) emojiItems.unshift(coberturaEx.item);

                                        if (isMonthlyAvatarMode) {
                                            return renderCompactAvatarChip(
                                                emp,
                                                date,
                                                dateShifts,
                                                () => handleCellClick(date, shiftId, sectorSystemIds.STATION_EXTRAS, 'Extra', dateShifts.length === 1, alloc.position || 0, 'SHIFT', emp.id),
                                                'border-amber-400 bg-amber-100',
                                                emojiItems,
                                                'top',
                                                {
                                                    employeeId: emp.id,
                                                    zone: 'EXTRAS',
                                                    date: dateStr,
                                                    shiftId,
                                                    allocationId: alloc.id,
                                                    stationId: sectorSystemIds.STATION_EXTRAS,
                                                    position: alloc.position || 0,
                                                },
                                            );
                                        }

                                        return (
                                            <EmployeeTooltip mostrarProficiencia={canSeeProficiency}
                                                key={emp.id}
                                                employee={emp}
                                                date={date}
                                                stations={allStations}
                                                extraHolidays={currentSector?.extra_holidays}
                                                direction="top"
                                                enabled={tooltipsHabilitados}
                                                generalSettings={generalSettings}
                                                allocations={allocations}
                                                shifts={dateShifts}
                                            >
                                                <div
                                                    onClick={() => handleCellClick(date, shiftId, sectorSystemIds.STATION_EXTRAS, 'Extra', dateShifts.length === 1, alloc.position || 0, 'SHIFT', emp.id)}
                                                    onMouseEnter={() => setHoveredEmployeeId(emp.id)}
                                                    onMouseLeave={() => setHoveredEmployeeId(null)}
                                                    draggable={canManageSchedule}
                                                    onDragStart={(e) => handleDragStart(e, {
                                                        employeeId: emp.id,
                                                        zone: 'EXTRAS',
                                                        date: dateStr,
                                                        shiftId,
                                                        allocationId: alloc.id,
                                                        stationId: sectorSystemIds.STATION_EXTRAS,
                                                        position: alloc.position || 0,
                                                    })}
                                                    onDragEnd={handleDragEnd}
                                                    className={`text-[10px] w-full border px-1 py-0.5 rounded shadow-sm cursor-pointer hover:border-opacity-100 hover:ring-2 hover:ring-amber-300 transition-all flex items-center justify-center gap-1 bg-amber-100 border-amber-300 text-amber-800 ${(() => {
                                                        const isHighlighted = hoveredEmployeeId === emp.id && generalSettings.showConsecutiveDaysIndicator;
                                                        return isHighlighted ? 'ring-2 ring-blue-500 shadow-md scale-[1.02] z-10' : (coberturaEx?.anel ?? '');
                                                    })()}`}
                                                >
                                                    <span className="font-bold truncate flex items-center gap-1">
                                                        {emojiItems.map((item, i) => <span key={i} title={item.title} className={`text-sm leading-none cursor-help ${item.className ?? ''}`}>{item.emoji}</span>)}
                                                        {emp.shortName}
                                                        {(() => {
                                                            const comments = getActiveComments(emp, dateStr);
                                                            if (comments.length > 0) {
                                                                return (
                                                                    <span title={comments.join('\n')} className="cursor-help text-sm">💬</span>
                                                                );
                                                            }
                                                            return null;
                                                        })()}
                                                    </span>
                                                    {generalSettings.showConsecutiveDaysIndicator && (
                                                        <ConsecutiveDaysIndicator className="ml-1 mr-0.5" streak={getStreak(emp, dateStr)} />
                                                    )}
                                                </div>
                                            </EmployeeTooltip>
                                        );
                                    })}
                                    <div
                                        className={`flex items-center justify-center cursor-pointer opacity-50 hover:opacity-100 transition-opacity ${isMonthlyAvatarMode ? 'w-5 h-5' : 'h-4 w-full'}`}
                                        onClick={() => handleCellClick(date, shiftId, sectorSystemIds.STATION_EXTRAS, 'Extra', dateShifts.length === 1, extrasAllocations.length, 'SHIFT')}
                                    >
                                        <Plus size={10} className="text-amber-400" />
                                    </div>
                                </div>
                            )}
                        </td>
                    );
                });
            })}
        </tr>
    );

    /**
     * Renderiza a linha de funcionários disponíveis (que não estão alocados em nenhum posto)
     * Pode ser para Turno (SHIFT) ou Administrativo (ADM)
     */
    const renderAvailableRow = (label: string, targetType: 'SHIFT' | 'ADM') => (
        <tr className="bg-green-50">
            <td
                className="bg-green-100 border-r border-b border-slate-400 px-2 py-2 text-center font-bold text-xs text-green-800 align-middle justify-center cursor-pointer hover:bg-green-200 transition-colors"
                style={{ width: `${labelColumnWidth}px`, minWidth: `${labelColumnWidth}px` }}
                onClick={() => setAvailableCollapsed(!availableCollapsed)}
                title={availableCollapsed ? "Clique para expandir disponíveis" : "Clique para recolher disponíveis"}
            >
                {label}
            </td>
            {datesToShow.map(date => {
                const dateStr = toLocalISOString(date);
                const isInactiveDay = isNonWorkingDay(date, currentSector?.extra_holidays);

                // Determinar turnos válidos para esta data
                const dateCycle = getShiftCycleAt(shiftCycles, date);
                const dateShifts = getVisibleShiftsForDate(date);

                const shiftsToRender = dateShifts.length === 0 ? [] : (targetType === 'ADM' ? [dateShifts[0]] : dateShifts);

                if (shiftsToRender.length === 0) {
                    return <td key={`${dateStr}-${targetType}-empty`} colSpan={1} className="border-r border-b border-slate-400 bg-slate-300/60 p-1 align-top text-center text-[9px] text-slate-400">S/E</td>;
                }

                return shiftsToRender.map((shift: ShiftConfig, sIdx) => {
                    const shiftId = shift.id || shift.name;
                    const colSpan = targetType === 'ADM' ? (dateShifts.length || 1) : 1;

                    // SE ADM E DIA NÃO ÚTIL, RENDERIZAR CÉLULA CINZA VAZIA
                    if (targetType === 'ADM' && isInactiveDay) {
                        return (
                            <td key={`${dateStr}-${targetType}-${sIdx}`} colSpan={colSpan} className="border-r border-b border-slate-400 bg-slate-300/60 p-1 align-top"></td>
                        );
                    }

                    const scheduledGroup = calculateShiftGroup(date, shiftId, false, shiftCycles);
                    if (scheduledGroup === '??') {
                        return (
                            <td key={`${dateStr}-${targetType}-${sIdx}`} colSpan={colSpan} className="border-r border-b border-slate-400 bg-slate-300/60 p-1 align-top text-center text-[9px] text-slate-400">S/E</td>
                        );
                    }
                    const availableEmployees = scheduledGroup === '??' ? [] : employees.filter(emp => { // Todos os funcionários ativos
                        if (emp.status !== 'ACTIVE' || emp.id === sectorSystemIds.EMPLOYEE_SYSTEM) return false;
                        if (isEmployeeDesligadoOnDate(emp, dateStr)) return false;

                        const effectiveType = getEmployeeTypeOnDate(emp, dateStr);

                        // Reforços da data: na linha do turno, só os que valem para ESTE
                        // turno (um reforço ADM de dia não tira a pessoa da noite do
                        // próprio grupo); na linha do ADM, todos os do dia.
                        const reforcos = getReforcosNoTurno(emp.history?.records, dateStr, targetType === 'ADM' ? undefined : shiftId);
                        const isAdmReforco = reforcos.some(r => r.details.group === 'ADM');
                        const isShiftReforco = reforcos.some(r => r.details.group === scheduledGroup);

                        if (targetType === 'ADM') {
                            // Incluir se Tipo é ADM OU (Tipo é TURNO E tem Reforço ADM)
                            if (effectiveType !== 'ADM' && !isAdmReforco) return false;
                        } else {
                            // TURNO
                            // Excluir se Tipo é ADM a menos que haja reforço direcionado para o grupo do turno
                            if (effectiveType === 'ADM' && !isShiftReforco) return false;
                            // Excluir se Tipo é TURNO mas eles têm Reforço ADM (eles estão em ADM agora)
                            if (isAdmReforco) return false;

                            if (!isEmployeeAvailableForGroup(emp, date, scheduledGroup, shiftId, shiftCycles, shifts)) return false;
                        }

                        if (targetType === 'ADM') {
                            if (!isEmployeeAvailableForGroup(emp, date, 'ADM', shiftId, shiftCycles, shifts)) return false;
                        }
                        let isAllocated = false;
                        if (targetType === 'ADM') {
                            // Verificar se alocado via TROCA_ADM (prioridade máxima)
                            const trocaAdmRecord = (emp.history?.records || []).find(r => r.type === 'TROCA_ADM' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                            if (trocaAdmRecord && trocaAdmRecord.details) {
                                try {
                                    const d = JSON.parse(trocaAdmRecord.details);
                                    if (d.admStationId && d.admStationId !== 'EXTRA') isAllocated = true;
                                } catch (e) { }
                            }

                            // Verificar se alocado via PHTT/PHT em ADM com posto detalhado
                            if (!isAllocated) {
                            const phttRecord = getPhttVigente(emp.history?.records, dateStr);
                            const phtRecord = getPhtVigente(emp.history?.records, dateStr);
                            if (phttRecord && phttRecord?.value === 'ADM' && phttRecord.details) { try { if (JSON.parse(phttRecord.details).admStationId && JSON.parse(phttRecord.details).admStationId !== 'EXTRA') isAllocated = true; } catch (e) { } }
                            else if (!phttRecord && phtRecord && phtRecord?.value === 'ADM' && phtRecord.details) { try { if (JSON.parse(phtRecord.details).admStationId && JSON.parse(phtRecord.details).admStationId !== 'EXTRA') isAllocated = true; } catch (e) { } }
                            }

                            // Verificar se alocado via REFORCO em ADM com posto detalhado
                            if (reforcos.some(({ details: d }) => d.group === 'ADM' && d.admStationId && d.admStationId !== 'EXTRA')) isAllocated = true;

                            // Verificar se está alocado em Treinamento ADM
                            const isAllocatedToAdmTraining = (allocationsByEmployeeIndex[`${dateStr}|${shiftId}|${emp.id}`] || [])
                                .some(a => a.stationId === sectorSystemIds.STATION_ADM_TRAINING);
                            if (isAllocatedToAdmTraining) isAllocated = true;

                        } else {
                            // Verificar Alocações (excluir alocações de marcador)
                            isAllocated = (allocationsByEmployeeIndex[`${dateStr}|${shiftId}|${emp.id}`] || []).some(a => a.stationId !== SYSTEM_IDS.STATION_RELEASE_MARKER);
                        }
                        return !isAllocated;
                    }).sort((a, b) => a.shortName.localeCompare(b.shortName));
                    const isLastShift = targetType === 'ADM' || sIdx === (shiftsToRender.length - 1);
                    return (
                        <td key={`${dateStr}-${targetType}-${sIdx}`} colSpan={colSpan} className={`${isLastShift ? 'border-r-2 border-slate-500' : 'border-r border-slate-400'} border-b p-1 align-top ${draggingEmployeeId && targetType === 'SHIFT' && isValidDropTarget({ zone: 'AVAILABLE', date: dateStr, shiftId }) ? 'ring-2 ring-inset ring-blue-500' : ''}`}
                            onDragOver={(e) => targetType === 'SHIFT' && handleDragOverZone(e, { zone: 'AVAILABLE', date: dateStr, shiftId })}
                            onDrop={(e) => targetType === 'SHIFT' && handleDropOnZone(e, { zone: 'AVAILABLE', date: dateStr, shiftId })}
                        >
                            {availableCollapsed ? (
                                <div
                                    className="flex items-center justify-center h-full min-h-[24px] cursor-pointer hover:bg-green-200/50 rounded transition-colors group"
                                    onClick={() => setAvailableCollapsed(false)}
                                    title="Clique para expandir"
                                >
                                    <span className="text-[10px] font-bold text-green-700 group-hover:scale-110 transition-transform">
                                        {availableEmployees.length}
                                    </span>
                                </div>
                            ) : (
                                <div className={isMonthlyAvatarMode ? 'flex flex-wrap gap-0.5 justify-center items-center py-0.5' : 'flex flex-col gap-1 justify-center'}>
                                    {availableEmployees.map(emp => {
                                        let originPrefix = null;
                                        const phtRecord = getPhtVigente(emp.history?.records, dateStr);
                                        const phttRecord = getPhttVigente(emp.history?.records, dateStr);
                                        const reforcoRecord = (emp.history?.records || []).find(r => r.type === 'REFORCO' && r.startDate === dateStr);
                                        const empGroup = getOriginalGroupOnDate(emp, date);

                                        // Determinar Tipos
                                        // Analisar detalhes do Reforço para verificar grupo alvo
                                        let reforcoTargetGroup = '';
                                        if (reforcoRecord?.details) {
                                            try {
                                                const d = JSON.parse(reforcoRecord.details);
                                                if (d.group) reforcoTargetGroup = d.group;
                                            } catch (e) { }
                                        }

                                        // isReforco é APENAS verdadeiro se o contexto atual (scheduledGroup) corresponder ao alvo do Reforço
                                        // E o registro for realmente do tipo REFORCO
                                        const isReforcoRecord = reforcoRecord?.value === 'REFORCO';
                                        const isReforcoContext = isReforcoRecord && (
                                            (targetType === 'SHIFT' && scheduledGroup === reforcoTargetGroup && empGroup !== scheduledGroup) ||
                                            (targetType === 'ADM' && reforcoTargetGroup === 'ADM' && empGroup !== 'ADM')
                                        );

                                        const isPermuta = reforcoRecord?.value === 'PERMUTA';
                                        const isLoan = !!phttRecord && phttRecord.value !== (phtRecord?.value || '');

                                        // Mostrar prefixo de origem apenas se NÃO for um reforço/permuta diário
                                        if (!isReforcoContext && !isPermuta) {
                                            if (targetType === 'SHIFT' && phtRecord && (phtRecord?.value || '') !== scheduledGroup && phttRecord?.value === scheduledGroup) {
                                                originPrefix = <span className="text-[8px] text-amber-700 mr-1 font-normal">{phtRecord?.value} <span className="text-[8px]">→</span></span>;
                                            }
                                            if (targetType === 'ADM' && phtRecord?.value !== 'ADM' && phttRecord?.value === 'ADM') {
                                                originPrefix = <span className="text-[8px] text-amber-700 mr-1 font-normal">{phtRecord?.value} <span className="text-[8px]">→</span></span>;
                                            }
                                        }

                                        let emojiPrefix = '';

                                        // Verificar se vem do turno anterior (Dobra)
                                        const currentShiftIndex = dateShifts.findIndex(s => (s.id || s.name) === shiftId);
                                        let prevShiftId = '';
                                        let prevShiftDate = new Date(date);

                                        if (currentShiftIndex > 0) {
                                            prevShiftId = dateShifts[currentShiftIndex - 1].id || dateShifts[currentShiftIndex - 1].name;
                                        } else {
                                            const prevDate = new Date(date);
                                            prevDate.setDate(prevDate.getDate() - 1);
                                            const prevCycle = getShiftCycleAt(shiftCycles, prevDate);
                                            const prevShifts = prevCycle?.shiftsConfig || [];
                                            if (prevShifts.length > 0) {
                                                const lastShift = prevShifts[prevShifts.length - 1];
                                                prevShiftId = lastShift.id || lastShift.name;
                                                prevShiftDate = prevDate;
                                            }
                                        }

                                        const previousShiftGroup = calculateShiftGroup(prevShiftDate, prevShiftId, false, shiftCycles);

                                        const prevShiftDateStr = toLocalISOString(prevShiftDate);
                                        const hasAllocationInPrevShift = allocations.some(a =>
                                            a.date === prevShiftDateStr &&
                                            a.shiftId === prevShiftId &&
                                            a.employeeId === emp.id &&
                                            a.stationId !== SYSTEM_IDS.STATION_RELEASE_MARKER
                                        );

                                        // Identifica se é Dobra (Double Shift)
                                        const isDoubleShift = ((empGroup === previousShiftGroup) || hasAllocationInPrevShift) &&
                                            !(prevShiftId && isIntervalGreaterThan11Hours(prevShiftDate, prevShiftId, date, shiftId, shiftCycles)) &&
                                            !isEmployeeAbsentOnDate(emp, prevShiftDate, shiftCycles, shifts, absenceTypes);

                                        let containerClass = "bg-inherit border-slate-400 text-slate-800";

                                        if (isReforcoContext) {
                                            emojiPrefix += '💰 ';
                                            if (isDoubleShift) emojiPrefix += '⚡ ';
                                            containerClass = "bg-green-100 border-green-400 text-green-800";
                                        }
                                        else if (isPermuta) {
                                            emojiPrefix += '🔄 ';
                                            containerClass = "bg-purple-100 border-purple-400 text-purple-800";
                                        }
                                        else if (isLoan) {
                                            containerClass = "bg-amber-100 border-amber-400 text-amber-900";
                                        }
                                        // Padrão Esverdeado para disponível normal se não for especial
                                        else {
                                            containerClass = "bg-inherit border-green-400 text-green-800";
                                        }

                                        // VERIFICAR BRIGADISTA
                                        const isBrigadista = (emp.history?.records || []).some(r => r.type === 'ATRIBUICAO' && r.value === 'BRIGADISTA' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                                        if (isBrigadista) {
                                            emojiPrefix += '👨‍🚒 ';
                                        }

                                        // VERIFICAR TREINAMENTO
                                        const hasTreinamento = (emp.history?.records || []).some(r => r.type === 'TREINAMENTO' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                                        if (hasTreinamento) {
                                            emojiPrefix += '🎓 ';
                                        }

                                        // DÉBITO DE HORAS
                                        const debitoRecord = (emp.history?.records || []).find(r =>
                                            r.type === 'AUSENCIA' && r.value === 'DÉBITO DE HORAS' &&
                                            r.startDate <= dateStr &&
                                            (!r.endDate || r.endDate >= dateStr)
                                        );
                                        if (debitoRecord) {
                                            let duration = 0;
                                            try {
                                                const details = debitoRecord.details ? JSON.parse(debitoRecord.details) : {};
                                                duration = details.duration || 0;
                                            } catch (e) { }

                                            let shiftDuration = 12;
                                            const group = getOriginalGroupOnDate(emp, date);
                                            if (group) {
                                                const shiftId = getShiftIdForGroupOnDate(date, group, shiftCycles);
                                                const shift = shifts.find(s => s.id === shiftId);
                                                if (shift) shiftDuration = shift.duration;
                                            }

                                            if (duration > (shiftDuration / 2)) {
                                                emojiPrefix += '📉 ';
                                            } else {
                                                emojiPrefix += '🕒 ';
                                            }
                                        }

                                        if (isMonthlyAvatarMode) {
                                            const compactRing = containerClass.includes('green') ? 'border-green-500 bg-green-100'
                                                : containerClass.includes('purple') ? 'border-purple-400 bg-purple-100'
                                                : containerClass.includes('amber') ? 'border-amber-400 bg-amber-100'
                                                : 'border-green-400 bg-white';
                                            const compactEmojiItems = emojiItemsDoTexto(emojiPrefix, emojiPrefix.includes('🎓') && hasPriorityTraining(emp, dateStr));
                                            return renderCompactAvatarChip(
                                                emp,
                                                date,
                                                dateShifts,
                                                () => handleCellClick(date, shiftId, 'AVAILABLE', 'Disponíveis', dateShifts.length === 1, 0, targetType, emp.id),
                                                compactRing,
                                                compactEmojiItems,
                                                targetType === 'ADM' ? 'top' : 'bottom',
                                                targetType === 'SHIFT' ? { employeeId: emp.id, zone: 'AVAILABLE', date: dateStr, shiftId } : undefined,
                                            );
                                        }

                                        return (
                                            <EmployeeTooltip mostrarProficiencia={canSeeProficiency}
                                                key={emp.id}
                                                employee={emp}
                                                date={date}
                                                stations={allStations}
                                                extraHolidays={currentSector?.extra_holidays}
                                                direction={targetType === 'ADM' ? 'top' : 'bottom'}
                                                enabled={tooltipsHabilitados}
                                                generalSettings={generalSettings}
                                                allocations={allocations}
                                                shifts={dateShifts}
                                            >
                                                <div
                                                    onClick={() => handleCellClick(date, shiftId, 'AVAILABLE', 'Disponíveis', dateShifts.length === 1, 0, targetType, emp.id)}
                                                    onMouseEnter={() => setHoveredEmployeeId(emp.id)}
                                                    onMouseLeave={() => setHoveredEmployeeId(null)}
                                                    draggable={canManageSchedule && targetType === 'SHIFT'}
                                                    onDragStart={(e) => targetType === 'SHIFT' && handleDragStart(e, {
                                                        employeeId: emp.id,
                                                        zone: 'AVAILABLE',
                                                        date: dateStr,
                                                        shiftId,
                                                    })}
                                                    onDragEnd={handleDragEnd}
                                                    className={`text-[10px] w-full border px-1 py-0.5 rounded shadow-sm cursor-pointer hover:border-opacity-100 hover:ring-2 hover:ring-blue-300 transition-all flex items-center gap-1 relative group ${containerClass} ${(() => {
                                                        const isHighlighted = hoveredEmployeeId === emp.id && generalSettings.showConsecutiveDaysIndicator;
                                                        return isHighlighted ? 'ring-2 ring-blue-500 shadow-md scale-[1.02] z-10' : '';
                                                    })()}`}
                                                >
                                                    {originPrefix}
                                                    <span className="font-bold truncate flex-1 text-center flex items-center justify-center gap-1">
                                                        {emojiItemsDoTexto(emojiPrefix, emojiPrefix.includes('🎓') && hasPriorityTraining(emp, dateStr)).map((item, i) => <span key={i} title={item.title || undefined} className={`text-sm leading-none ${item.className ?? ''}`}>{item.emoji}</span>)}
                                                        {emp.shortName}
                                                        {(() => {
                                                            const comments = getActiveComments(emp, dateStr);
                                                            if (comments.length > 0) {
                                                                return (
                                                                    <span title={comments.join('\n')} className="cursor-help ml-1 text-sm">💬</span>
                                                                );
                                                            }
                                                            return null;
                                                        })()}
                                                    </span>
                                                    {generalSettings.showConsecutiveDaysIndicator && (empGroup !== 'ADM' || targetType === 'ADM') && (
                                                        <ConsecutiveDaysIndicator className="ml-1 mr-0.5" streak={getStreak(emp, dateStr)} />
                                                    )}
                                                    {canManageSchedule && targetType === 'ADM' && !emp.history.records.some(r =>
                                                        r.type === 'REFORCO' &&
                                                        r.startDate <= dateStr &&
                                                        (!r.endDate || r.endDate >= dateStr)
                                                    ) && (
                                                            <button
                                                                className="absolute right-0.5 top-0.5 opacity-0 group-hover:opacity-100 transition-opacity bg-orange-100 hover:bg-orange-200 text-orange-600 rounded p-0.5 z-10"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    const activeTrocaAdm = emp.history.records.find(r =>
                                                                        r.type === 'TROCA_ADM' &&
                                                                        r.startDate <= dateStr &&
                                                                        (!r.endDate || r.endDate >= dateStr)
                                                                    );
                                                                    setTrocaAdmTarget({ emp, date: dateStr, editingRecord: activeTrocaAdm });
                                                                }}
                                                                title={trocaAdmTarget?.emp?.id === emp.id ? 'Editar rodízio de posto ADM' : 'Registrar rodízio de posto ADM'}
                                                            >
                                                                <ArrowLeftRight size={8} />
                                                            </button>
                                                        )}
                                                </div>
                                            </EmployeeTooltip>
                                        );
                                    })}
                                    <div
                                        className={`flex items-center justify-center cursor-pointer opacity-50 hover:opacity-100 transition-opacity ${isMonthlyAvatarMode ? 'w-5 h-5' : 'h-4 w-full'}`}
                                        onClick={() => handleCellClick(date, shiftId, 'AVAILABLE', 'Reforço Extra', dateShifts.length === 1, availableEmployees.length, targetType)}
                                        title="Adicionar Reforço Extra"
                                    >
                                        <Plus size={10} className="text-slate-400" />
                                    </div>
                                </div>
                            )}
                        </td>
                    );
                });
            })}
        </tr>
    );

    /**
     * Renderiza uma linha de posto de trabalho para os turnos (SHIFT)
     */
    const renderStationRow = (station: WorkStationWithConfig, idx: number) => (
        <tr key={station.id} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-100'}>
            <td
                className={`border-r border-b border-slate-400 px-2 py-1 text-xs font-bold text-slate-700 ${rotuloClasse} text-center align-middle`}
                title={station.name}
                style={{ width: `${labelColumnWidth}px`, minWidth: `${labelColumnWidth}px` }}
            >
                {station.name}
            </td>
            {datesToShow.map(date => {
                const dateCycle = getShiftCycleAt(shiftCycles, date);
                const dateShifts = getVisibleShiftsForDate(date);

                if (dateShifts.length === 0) {
                    const dateStr = toLocalISOString(date);
                    return (
                        <td key={`${dateStr}-empty-${station.id}`} className="border-r border-b border-slate-400 p-0 align-top bg-slate-300/40">
                            <div className="h-full min-h-[28px] w-full flex items-center justify-center">
                                <span className="text-[9px] text-slate-400 select-none">S/E</span>
                            </div>
                        </td>
                    );
                }

                return dateShifts.map((shift: ShiftConfig, sIdx: number) => {
                    const shiftId = shift.id || shift.name;
                    const dateStr = toLocalISOString(date);
                    const scheduledGroup = calculateShiftGroup(date, shiftId, false, shiftCycles);

                    // Determinar grupo de reforço e sua cor para alertas
                    const refGroupCode = calculateShiftGroup(date, shiftId, true, shiftCycles);
                    const refGroupColor = getGroupColor(refGroupCode);

                    const cellAllocations = allocationsIndex[`${dateStr}|${shiftId}|${station.id}`] || [];

                    // VERIFICAR STATUS DE LIBERAÇÃO (ABERTO)
                    const { isReleased, isSuddenLocked, secondsLeft, description } = getReleaseStatus(date, shiftId);
                    const isActive = isConfigActive(station, date);

                    // Encontrar config ativa para este dia: minOperators E anos de experiência.
                    // `station` traz a configuração de HOJE; julgar uma data com versão
                    // diferente pela exigência de hoje marcava como inexperiente (selo e
                    // contorno vermelho) quem a montagem automática, que usa a versão da
                    // data, tinha considerado experiente.
                    let currentMinOperators = station.minOperators;
                    let stationOnDate = station;
                    if (workStationConfigs) {
                        const dateStr = toLocalISOString(date);
                        const activeConfig = getActiveWorkStationConfig(station.id, dateStr);
                        if (activeConfig) {
                            currentMinOperators = activeConfig.minOperators;
                            stationOnDate = { ...station, requiredExperienceYears: activeConfig.requiredExperienceYears ?? station.requiredExperienceYears };
                        }
                    }

                    if (!isActive || scheduledGroup === '??') {
                        return (
                            <td key={`${dateStr}-${shiftId}-${station.id}`} className="border-r border-b border-slate-400 p-0 align-top bg-slate-300/40">
                                <div className="h-full min-h-[28px] w-full flex items-center justify-center">
                                    <span className="text-[9px] text-slate-400 select-none">{scheduledGroup === '??' ? 'S/E' : 'N/A'}</span>
                                </div>
                            </td>
                        );
                    }

                    // CALCULAR VAGAS ABERTAS E CONHECIMENTOS NECESSÁRIOS PARA TOOLTIP
                    const openSlots = (currentMinOperators ?? 0) > 0
                        ? Math.max(0, (currentMinOperators ?? 1) - cellAllocations.length)
                        : 0;
                    let slotTooltipText: string | undefined;
                    if (openSlots > 0) {
                            const supervisorStationForTooltip = workStations.find(ws => ws.name.toUpperCase() === 'SUPERVISOR');
                            const supervisorEmpIdsForTooltip = new Set(
                                supervisorStationForTooltip
                                    ? (allocationsIndex[`${dateStr}|${shiftId}|${supervisorStationForTooltip.id}`] || []).map(a => a.employeeId)
                                    : []
                            );
                            // Excluir alocações e empregados do SUPERVISOR da cadeia de dependências
                        const shiftAllocations = Object.entries(allocationsIndex)
                                .filter(([key]) => key.startsWith(`${dateStr}|${shiftId}|`) && (
                                    !supervisorStationForTooltip ||
                                    !key.endsWith(`|${supervisorStationForTooltip.id}`)
                                ))
                            .flatMap(([, allocs]) => allocs);
                            const employeesForTooltip = employees.filter(emp => !supervisorEmpIdsForTooltip.has(emp.id));
                        const activeShiftStations = getActiveStations(date);
                        const slotUsefulSkills = getUsefulReinforcementSkills(
                            [station.id],
                            dateStr,
                            shiftId,
                            shiftAllocations,
                                employeesForTooltip,
                            activeShiftStations
                        );
                        const skillLines = slotUsefulSkills.length > 0
                            ? slotUsefulSkills.map(s => `  • ${s.stationName}${s.isDirect ? '' : ' (indireto)'}`)
                            : ['  Nenhum conhecimento específico necessário'];
                        slotTooltipText = `⚠ Vaga(s) em aberto: ${openSlots}\nConhecimentos necessários:\n${skillLines.join('\n')}`;
                    }

                    // VERIFICAR SE EQUIPE É 100% INEXPERIENTE (POSTO CRÍTICO)
                    const sectorSystemIds = getSectorSystemIds(activeEmployees[0]?.sectorId || '1');
                    const isSystemStation = station.id === sectorSystemIds.STATION_TRAINING || station.id === sectorSystemIds.STATION_RELEASE_MARKER;
                    const currentOccupants = cellAllocations
                        .map(a => employeesById.get(a.employeeId))
                        .filter((e): e is Employee => !!e);
                    const isExpCritical = !isSystemStation && isStationExclusivelyInexperienced(currentOccupants, stationOnDate, dateStr, currentMinOperators);

                    const isLastShift = sIdx === dateShifts.length - 1;
                    return (
                        <td key={`${dateStr}-${shiftId}-${station.id}`}
                            className={`${isLastShift ? 'border-r-2 border-slate-500' : 'border-r border-slate-400'} border-b p-0 align-top`}
                            title={isExpCritical ? `Atenção: o posto "${station.name}" está sem ninguém com Visão Sistêmica (VS) ou Plena (VP).` : undefined}
                        >
                            <div className={`flex flex-col h-full ${isExpCritical ? 'm-0.5 ring-2 ring-red-600 rounded-sm bg-red-50/20' : ''}`}>
                                {(() => {
                                    // Para postos com minOperators = 0 (quantidade flexível), 
                                    // renderizar as alocações existentes + 1 linha vazia adicional
                                    const minRows = (currentMinOperators ?? 0) === 0
                                        ? cellAllocations.length + 1
                                        : Math.max(1, currentMinOperators ?? 1);

                                    return Array.from({ length: minRows }).map((_, rowIndex) => {
                                        // ENCONTRAR ALOCAÇÃO EXATA PARA ESTE ÍNDICE DE POSIÇÃO
                                        const alloc = cellAllocations.find(a => a.position === rowIndex);

                                        // Filtrar apenas por funcionários ativos (incluindo Suporte se alocado)
                                        const emp = alloc ? employeesById.get(alloc.employeeId) : null;
                                        const empGroup = emp ? getOriginalGroupOnDate(emp, date) : null;
                                        let showExpWarning = false;
                                        // Nível abaixo de VS no posto (selo "VO", "VE"…). `null` com o
                                        // aviso ligado = avaliações não carregadas: vale o 🆕 antigo.
                                        // Só em posto de 2+ vagas: o selo existe para mostrar que
                                        // o posto não pode ser completado só com VO — mesmo corte de
                                        // `isStationExclusivelyInexperienced` (posto de 1 vaga aceita VO).
                                        const seloDeExperiencia = (currentMinOperators ?? 0) > 1;
                                        let expLevel: ProficiencyLevel | null = null;
                                        // Nível no posto com o botão "Proficiência" ligado (qualquer nível,
                                        // em qualquer posto). `undefined` = não mostrar.
                                        let nivelNoPosto: ProficiencyLevel | null | undefined = undefined;

                                        let emojiItems: EmojiItem[] = [];
                                        let originPrefix = null;
                                        let containerClass = 'bg-inherit text-slate-800 border-slate-400 justify-center';
                                        let nonPriorityWarningTitle = '';

                                        if (emp) {
                                            if (seloDeExperiencia && !isEmployeeExperiencedAtStation(emp, station.name, stationOnDate.requiredExperienceYears ?? 3, dateStr)) {
                                                showExpWarning = true;
                                                if (emp.proficiency !== undefined) expLevel = getProficiencyLevel(emp, station.name, dateStr);
                                            }
                                            if (mostrarNiveisNaGrade && !showExpWarning && emp.proficiency !== undefined) {
                                                nivelNoPosto = getProficiencyLevel(emp, station.name, dateStr);
                                            }

                                            // DETERMINAÇÃO DE STATUS
                                            const reforcoRecord = (emp.history?.records || []).find(r => r.type === 'REFORCO' && r.startDate === dateStr);

                                            // Analisar detalhes do Reforço para verificar grupo alvo
                                            let reforcoTargetGroup = '';
                                            if (reforcoRecord?.details) {
                                                try {
                                                    const d = JSON.parse(reforcoRecord.details);
                                                    if (d.group) reforcoTargetGroup = d.group;
                                                } catch (e) { }
                                            }

                                            // isReforco é APENAS verdadeiro se o contexto atual (scheduledGroup) corresponder ao alvo do Reforço
                                            // E o registro for realmente do tipo REFORCO
                                            const isReforcoRecord = reforcoRecord?.value === 'REFORCO';
                                            const isReforcoContext = isReforcoRecord && (
                                                (scheduledGroup === reforcoTargetGroup) || (reforcoTargetGroup === 'ADM') // Simplificação para contexto ADM se necessário
                                            );

                                            const isPermuta = reforcoRecord?.value === 'PERMUTA' || alloc?.status === 'PERMUTA';

                                            const phtRecord = getPhtVigente(emp.history?.records, dateStr);

                                            // Verificar se vem do turno anterior (Dobra)
                                            const currentShiftIndex = dateShifts.findIndex((s: ShiftConfig) => (s.id || s.name) === shiftId);
                                            let prevShiftId = '';
                                            let prevShiftDate = new Date(date);

                                            if (currentShiftIndex > 0) {
                                                prevShiftId = dateShifts[currentShiftIndex - 1].id || dateShifts[currentShiftIndex - 1].name;
                                            } else {
                                                // Turno anterior é o último do dia anterior
                                                const prevDate = new Date(date);
                                                prevDate.setDate(prevDate.getDate() - 1);
                                                const prevCycle = getShiftCycleAt(shiftCycles, prevDate);
                                                const prevShifts = prevCycle?.shiftsConfig || [];
                                                if (prevShifts.length > 0) {
                                                    const lastShift = prevShifts[prevShifts.length - 1];
                                                    prevShiftId = lastShift.id || lastShift.name;
                                                    prevShiftDate = prevDate;
                                                }
                                            }

                                            const previousShiftGroup = prevShiftId ? calculateShiftGroup(prevShiftDate, prevShiftId, false, shiftCycles) : '??';

                                            const prevShiftDateStr = prevShiftId ? toLocalISOString(prevShiftDate) : '';
                                            const hasAllocationInPrevShift = prevShiftId && (
                                                allocations.some(a =>
                                                    a.date === prevShiftDateStr &&
                                                    a.shiftId === prevShiftId &&
                                                    a.employeeId === emp.id &&
                                                    a.stationId !== SYSTEM_IDS.STATION_RELEASE_MARKER
                                                ) ||
                                                stopAllocations.some(a =>
                                                    a.date === prevShiftDateStr &&
                                                    a.shiftId === prevShiftId &&
                                                    a.employeeId === emp.id
                                                )
                                            );

                                            // Identifica se é Dobra (Double Shift)
                                            const isDoubleShift = ((empGroup === previousShiftGroup) || hasAllocationInPrevShift) &&
                                                !(prevShiftId && isIntervalGreaterThan11Hours(prevShiftDate, prevShiftId, date, shiftId, shiftCycles)) &&
                                                !isEmployeeAbsentOnDate(emp, prevShiftDate, shiftCycles, shifts, absenceTypes);

                                            if (isReforcoContext) {
                                                emojiItems.push({emoji: '💰', title: 'Reforço'});
                                                if (isDoubleShift) emojiItems.push({emoji: '⚡', title: 'Dobra de turno'});
                                                containerClass = 'bg-green-100 text-green-800 border-green-400 justify-center';
                                                if (generalSettings.showNonPriorityReinforcementWarning) {
                                                    const priorityGroup = calculateShiftGroup(date, shiftId, true, shiftCycles);
                                                    if (priorityGroup !== '??' && priorityGroup !== '-' && empGroup !== priorityGroup) {
                                                        containerClass += ' ring-2 ring-yellow-400';
                                                        nonPriorityWarningTitle = `Reforço fora do grupo prioritário (${priorityGroup})`;
                                                    }
                                                }
                                            }
                                            else if (isPermuta) {
                                                emojiItems.push({emoji: '🔄', title: 'Permuta'});
                                                if (isDoubleShift) emojiItems.push({emoji: '⚡', title: 'Dobra de turno'});
                                                containerClass = 'bg-purple-100 text-purple-800 border-purple-400 justify-center';
                                            }
                                            else if (phtRecord && (phtRecord?.value || '') !== scheduledGroup) {
                                                // É PHTT / EMPRÉSTIMO
                                                originPrefix = <span className="text-[8px] text-amber-700 font-normal leading-none">{phtRecord?.value}<span className="text-[7px]">→</span></span>;
                                                containerClass = 'bg-amber-100 text-amber-900 border-amber-300 justify-center';
                                            }

                                            // VERIFICAR BRIGADISTA
                                            const isBrigadista = (emp.history?.records || []).some(r => r.type === 'ATRIBUICAO' && r.value === 'BRIGADISTA' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                                            if (isBrigadista) {
                                                emojiItems.push({emoji: '👨‍🚒', title: 'Brigadista'});
                                            }

                                            // VERIFICAR POSIÇÃO FIXA
                                            const posicaoFixaRecord = (emp.history?.records || []).find(r =>
                                                r.type === 'POSICAO_FIXA' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr)
                                            );
                                            if (posicaoFixaRecord) {
                                                if (!isReforcoContext && !isPermuta) {
                                                    emojiItems.push({emoji: '📌', title: `Posição Fixa: ${posicaoFixaRecord.value}${posicaoFixaRecord.comment ? `\nMotivo: ${posicaoFixaRecord.comment}` : ''}`});
                                                }
                                                // Em reforço/permuta no dia, a posição fixa não deve gerar alerta de divergência.
                                                if (posicaoFixaRecord.value !== station.name && !isReforcoContext && !isPermuta) {
                                                    containerClass += ' ring-2 ring-amber-400 bg-amber-50 border-amber-400';
                                                }
                                            }

                                            // VERIFICAR TREINAMENTO (Acumular Emoji)
                                            const hasTreinamento = (emp.history?.records || []).some(r => r.type === 'TREINAMENTO' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                                            if (hasTreinamento) {
                                                const isPriority = hasPriorityTraining(emp, dateStr);
                                                emojiItems.push({emoji: '🎓', title: isPriority ? 'Treinamento prioritário' : 'Em treinamento', className: isPriority ? EMOJI_TREINAMENTO_PRIORITARIO : undefined});                                            }

                                            // DÉBITO DE HORAS
                                            const debitoRecord = (emp.history?.records || []).find(r =>
                                                r.type === 'AUSENCIA' && r.value === 'DÉBITO DE HORAS' &&
                                                r.startDate <= dateStr &&
                                                (!r.endDate || r.endDate >= dateStr)
                                            );
                                            if (debitoRecord) {
                                                let duration = 0;
                                                try {
                                                    const details = debitoRecord.details ? JSON.parse(debitoRecord.details) : {};
                                                    duration = details.duration || 0;
                                                } catch (e) { }

                                                let shiftDuration = 12;
                                                const group = getOriginalGroupOnDate(emp, date);
                                                if (group) {
                                                    const shiftId = getShiftIdForGroupOnDate(date, group, shiftCycles);
                                                    const shift = shifts.find(s => s.id === shiftId);
                                                    if (shift) shiftDuration = shift.duration;
                                                }

                                                if (duration > (shiftDuration / 2)) {
                                                    emojiItems.push({emoji: '📉', title: 'Débito de horas (parcial)'});
                                                } else {
                                                    emojiItems.push({emoji: '🕒', title: 'Débito de horas'});
                                                }
                                            }
                                        }

                                        // LÓGICA DE RENDERIZAÇÃO DE SLOT VAZIO
                                        let emptyContent = null;
                                        let emptyClass = '';

                                        if (!emp) {
                                            // Para postos com minOperators = 0 (flexível), não mostrar "ABERTO"
                                            if ((currentMinOperators ?? 0) === 0) {
                                                // VAZIO FLEXÍVEL - apenas "+"
                                                emptyContent = <span className="text-[10px] font-bold text-slate-300 opacity-0 hover:opacity-100">+</span>;
                                            } else if (isReleased) {
                                                // STATUS ABERTO (apenas para postos com minOperators > 0)
                                                emptyClass = 'bg-yellow-300';
                                                emptyContent = (
                                                    <span
                                                        className="text-[9px] font-bold text-yellow-900 tracking-wider cursor-help"
                                                        title={description}
                                                    >
                                                        ABERTO
                                                    </span>
                                                );
                                            } else if (isSuddenLocked) {
                                                // STATUS CARÊNCIA (Vaga Repentina)
                                                // Corrigido: Usar a cor do grupo de reforço mesmo em carência
                                                emptyClass = refGroupColor;
                                                emptyContent = (
                                                    <div className="flex items-center justify-center gap-0.5 leading-none cursor-help px-0.5" title={description}>
                                                        <Clock size={9} className="text-slate-700 shrink-0" />
                                                        <span className="text-[9.5px] font-mono font-black text-slate-800 tracking-tighter">
                                                            {(() => {
                                                                const h = Math.floor(secondsLeft / 3600);
                                                                const m = Math.floor((secondsLeft % 3600) / 60);
                                                                const s = secondsLeft % 60;
                                                                return h > 0
                                                                    ? `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
                                                                    : `${m}:${s.toString().padStart(2, '0')}`;
                                                            })()}
                                                        </span>
                                                    </div>
                                                );
                                            } else if (refGroupCode && refGroupCode !== '-') {
                                                // REFORÇO RESERVADO
                                                emptyClass = refGroupColor;
                                                emptyContent = <span className="text-[10px] font-bold text-slate-700/50">+</span>;
                                            } else {
                                                // VAZIO NORMAL
                                                emptyContent = <span className="text-[10px] font-bold text-slate-300 opacity-0 hover:opacity-100">+</span>;
                                            }
                                        }

                                        const hasMultipleEmps = cellAllocations.length > 1;
                                        const bgClass = emp ? (containerClass.split(' ').find(c => c.startsWith('bg-') && c !== 'bg-inherit') || '') : '';
                                        const rowBorderClass = isExpCritical ? 'border-red-100' : 'border-slate-400';

                                        return (
                                            <div key={rowIndex} className={`${isMonthlyAvatarMode ? 'h-6' : 'h-8'} border-b ${rowBorderClass} last:border-b-0 p-0 relative hover:bg-blue-50 cursor-pointer transition-colors flex items-center justify-center gap-1 ${!emp ? emptyClass : bgClass} ${draggingEmployeeId && isValidDropTarget({ zone: 'STATION', date: dateStr, shiftId, stationId: station.id, position: rowIndex }) ? 'ring-2 ring-inset ring-blue-500' : ''}`}
                                                onClick={() => handleCellClick(date, shiftId, station.id, station.name, dateShifts.length === 1, rowIndex, 'SHIFT', emp?.id)}
                                                onMouseEnter={() => emp && setHoveredEmployeeId(emp.id)}
                                                onMouseLeave={() => setHoveredEmployeeId(null)}
                                                title={!emp ? (slotTooltipText ?? `Posto: ${station.name}`) : undefined}
                                                draggable={canManageSchedule && !!emp}
                                                onDragStart={(e) => emp && alloc && handleDragStart(e, {
                                                    employeeId: emp.id,
                                                    zone: 'STATION',
                                                    date: dateStr,
                                                    shiftId,
                                                    allocationId: alloc.id,
                                                    stationId: station.id,
                                                    position: rowIndex,
                                                })}
                                                onDragEnd={handleDragEnd}
                                                onDragOver={(e) => handleDragOverZone(e, {
                                                    zone: 'STATION', date: dateStr, shiftId, stationId: station.id, position: rowIndex,
                                                })}
                                                onDrop={(e) => handleDropOnZone(e, {
                                                    zone: 'STATION', date: dateStr, shiftId, stationId: station.id, position: rowIndex,
                                                })}
                                            >
                                                {emp ? (
                                                    <EmployeeTooltip mostrarProficiencia={canSeeProficiency}
                                                        employee={emp}
                                                        date={date}
                                                        stations={allStations}
                                                        extraHolidays={currentSector?.extra_holidays}
                                                        direction={rowIndex > 1 ? 'bottom' : 'top'}
                                                        enabled={tooltipsHabilitados}
                                                        generalSettings={generalSettings}
                                                        allocations={allocations}
                                                        shifts={dateShifts}
                                                    >
                                                        {isMonthlyAvatarMode ? (
                                                            <div className="w-full h-full flex items-center justify-center bg-inherit">
                                                                <EmployeeAvatar
                                                                    photoUrl={emp.photoUrl}
                                                                    name={emp.shortName}
                                                                    className="w-5 h-5 rounded-full border border-white shadow-sm"
                                                                />
                                                            </div>
                                                        ) : (
                                                            <div title={nonPriorityWarningTitle || undefined} className={`w-full text-[10px] font-bold px-1 py-0.5 truncate flex items-center gap-1 ${containerClass} h-full border-none rounded-none shadow-none ${(() => {
                                                                const streak = getStreak(emp, dateStr);
                                                                const isHighlighted = hoveredEmployeeId === emp.id && generalSettings.showConsecutiveDaysIndicator;
                                                                return `${(streak >= 7 && empGroup !== 'ADM') ? 'animate-pulse bg-red-50 border-red-200' : ''} ${isHighlighted ? 'ring-2 ring-blue-500 shadow-md scale-[1.02] z-10' : ''}`;
                                                            })()}`}>
                                                                {originPrefix}
                                                                <span className="truncate flex-1 flex items-center justify-center gap-1">
                                                                    {emojiItems.length > 0 && emojiItems.map((item, i) => <span key={i} title={item.title} className={`text-sm leading-none cursor-help ${item.className ?? ''}`}>{item.emoji}</span>)}
                                                                    {showExpWarning && (expLevel
                                                                        ? <span title={`${PROFICIENCY_INFO[expLevel].nome} (${expLevel}) no posto`} className={`text-[8px] leading-none px-0.5 rounded border cursor-help ${PROFICIENCY_INFO[expLevel].classe}`}>{expLevel}</span>
                                                                        : <span title="Pouca experiência no posto" className="text-sm leading-none cursor-help">🆕 </span>)}
                                                                    {nivelNoPosto !== undefined && (nivelNoPosto
                                                                        ? <span title={`${PROFICIENCY_INFO[nivelNoPosto].nome} (${nivelNoPosto}) no posto`} className={`text-[8px] leading-none px-0.5 rounded border cursor-help ${PROFICIENCY_INFO[nivelNoPosto].classe}`}>{nivelNoPosto}</span>
                                                                        : <span title="Sem nível de proficiência no posto (sem conhecimento ativo)" className="text-[8px] leading-none px-0.5 rounded border cursor-help bg-white text-slate-400 border-slate-300">—</span>)}
                                                                    {emp.shortName}
                                                                    {(() => {
                                                                        const comments = getActiveComments(emp, dateStr);
                                                                        if (comments.length > 0) {
                                                                            return (
                                                                                <span title={comments.join('\n')} className="cursor-help text-sm">💬</span>
                                                                            );
                                                                        }
                                                                        return null;
                                                                    })()}
                                                                </span>
                                                                {generalSettings.showConsecutiveDaysIndicator && empGroup !== 'ADM' && (
                                                                    <ConsecutiveDaysIndicator className="ml-1 mr-0.5" streak={getStreak(emp, dateStr)} />
                                                                )}
                                                                {generalSettings.showStationAffinity && (() => {
                                                                    const aff = stationAffinityMap.get(emp.id);
                                                                    if (!aff) return null;
                                                                    const color = station.name === aff.top ? 'bg-green-500' : station.name === aff.second ? 'bg-yellow-400' : 'bg-red-500';
                                                                    const label = station.name === aff.top ? 'Posto mais trabalhado' : station.name === aff.second ? '2º posto mais trabalhado' : 'Outro posto';
                                                                    return <span title={label} className={`inline-block w-2.5 h-2.5 rounded-full ${color} ml-0.5 mr-0.5 shrink-0`} />;
                                                                })()}
                                                            </div>
                                                        )}
                                                    </EmployeeTooltip>
                                                ) : (<div className="w-full h-full text-center flex items-center justify-center">{emptyContent}</div>)}
                                            </div>
                                        );
                                    });
                                })()}
                            </div >
                        </td >
                    );
                });
            })}
        </tr>
    );

    /**
     * Renderiza uma linha de posto de trabalho para o Administrativo (ADM)
     */
    const renderAdmStationRow = (station: WorkStationWithConfig, idx: number) => (
        <tr key={station.id} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-100'}>
            <td
                className={`border-r border-b border-slate-400 px-2 py-1 text-xs font-bold text-slate-700 ${rotuloClasse} text-center align-middle`}
                style={{ width: `${labelColumnWidth}px`, minWidth: `${labelColumnWidth}px` }}
            >
                {station.name}
            </td>
            {datesToShow.map(date => {
                const dateStr = toLocalISOString(date);
                const isInactiveDay = isNonWorkingDay(date, currentSector?.extra_holidays);

                // Determinar turnos válidos para esta data
                const dateCycle = getShiftCycleAt(shiftCycles, date);
                const dateShifts = getVisibleShiftsForDate(date);
                const anchorShiftId = dateShifts[0]?.id || dateShifts[0]?.name || '1';

                const scheduledGroup = calculateShiftGroup(date, anchorShiftId, false, shiftCycles);
                const isActive = isConfigActive(station, date);
                let currentMinOperators = station.minOperators;

                if (workStationConfigs && workStationConfigs.length > 0) {
                    const activeConfig = getActiveWorkStationConfig(station.id, dateStr);

                    if (activeConfig) {
                        currentMinOperators = activeConfig.minOperators;
                    }
                }

                if (!isActive || scheduledGroup === '??') {
                    return (
                        <td key={`${dateStr}-adm-${station.id}`} colSpan={dateShifts.length || 1} className="border-r border-b border-slate-400 p-0 align-top bg-slate-300/40">
                            <div className="h-full min-h-[28px] w-full flex items-center justify-center">
                                <span className="text-[9px] text-slate-400 select-none">{scheduledGroup === '??' ? 'S/E' : 'N/A'}</span>
                            </div>
                        </td>
                    );
                }

                // REFATORADO: SEM ALOCAÇÕES MANUAIS. APENAS AUTOMÁTICO COM BASE EM REGISTROS.
                let autoEmployees: Employee[] = [];

                // Calcular autoEmployees sempre, mas filtrar dentro
                autoEmployees = employees.filter(emp => { // Usar todos os funcionários (incluindo apoio)
                    if (emp.status !== 'ACTIVE' ||
                        emp.id === sectorSystemIds.EMPLOYEE_SYSTEM ||
                        emp.name === 'SYSTEM' ||
                        isEmployeeDesligadoOnDate(emp, toLocalISOString(startDate))) return false;

                    if (!isEmployeeAvailableForGroup(emp, date, 'ADM', anchorShiftId, shiftCycles, shifts)) return false;

                    // VERIFICAR REFORÇO PRIMEIRO
                    const reforcoRecord = (emp.history?.records || []).find(r => {
                        if (r.type !== 'REFORCO' || r.startDate !== dateStr) return false;
                        if (r.details) {
                            try {
                                const d = JSON.parse(r.details);
                                if (d.shiftId && d.shiftId !== anchorShiftId) return false;
                            } catch (e) { }
                        }
                        return true;
                    });
                    if (reforcoRecord) {
                        // Se o funcionário tem um reforço hoje, verificar se é para ESTE posto em ADM
                        if (reforcoRecord.details) {
                            try {
                                const d = JSON.parse(reforcoRecord.details);
                                // Corresponder se o grupo for ADM E o posto corresponder
                                if (d.group === 'ADM' && (d.admStationId === 'ADM_TRAINING' ? station.id === sectorSystemIds.STATION_ADM_TRAINING : (d.admStationId === station.id || d.admStationId === station.name))) return true;
                            } catch (e) { }
                        }
                        // Se eles têm um reforço mas não para este posto, eles definitivamente NÃO estão aqui (substituir PHT)
                        return false;
                    }

                    // Se dia não útil e sem reforço, pular lógica padrão PHT/PHTT
                    if (isInactiveDay) return false;

                    // Determinar se o funcionário está mapeado para ESTE posto via TROCA_ADM, PHTT ou PHT
                    const trocaAdmFilterRecord = (emp.history?.records || []).find(r => r.type === 'TROCA_ADM' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                    const phttRecord = getPhttVigente(emp.history?.records, dateStr);
                    const phtRecord = getPhtVigente(emp.history?.records, dateStr);

                    // Verificar Prioridade TROCA_ADM (máxima prioridade)
                    if (trocaAdmFilterRecord && trocaAdmFilterRecord.details) {
                        try {
                            const d = JSON.parse(trocaAdmFilterRecord.details);
                            if (d.admStationId === 'ADM_TRAINING') return station.id === sectorSystemIds.STATION_ADM_TRAINING;
                            return d.admStationId === station.id || d.admStationId === station.name;
                        } catch (e) { return false; }
                    }
                    // Se tem TROCA_ADM mas sem details, não mostrar em nenhum posto
                    if (trocaAdmFilterRecord) return false;

                    // Verificar Prioridade PHTT
                    if (phttRecord && phttRecord?.value === 'ADM' && phttRecord.details) {
                        try {
                            const d = JSON.parse(phttRecord.details);
                            if (d.admStationId === 'ADM_TRAINING') return station.id === sectorSystemIds.STATION_ADM_TRAINING;
                            return d.admStationId === station.id || d.admStationId === station.name;
                        } catch (e) { return false; }
                    }
                    // Verificar Prioridade PHT (se não houver PHTT)
                    if (!phttRecord && phtRecord && phtRecord?.value === 'ADM' && phtRecord.details) {
                        try {
                            const d = JSON.parse(phtRecord.details);
                            if (d.admStationId === 'ADM_TRAINING') return station.id === sectorSystemIds.STATION_ADM_TRAINING;
                            return d.admStationId === station.id || d.admStationId === station.name;
                        } catch (e) { return false; }
                    }
                    return false;
                });

                // 1. Obter alocações manuais explícitas para este posto/data/turno (Manual overrides)
                const manualAllocations = [...(allocationsIndex[`${dateStr}|${anchorShiftId}|${station.id}`] || [])]
                    .sort((a, b) => (a.position || 0) - (b.position || 0));

                const manualItems = manualAllocations.map(a => ({
                    emp: employeesById.get(a.employeeId),
                    status: a.status as 'NORMAL' | 'EXTRA' | 'PERMUTA'
                })).filter(item => !!item.emp) as { emp: Employee, status: 'NORMAL' | 'EXTRA' | 'PERMUTA' }[];

                const manualIds = new Set(manualItems.map(i => i.emp.id));
                const filteredAutoEmployees = autoEmployees.filter(e => !manualIds.has(e.id));

                // 2. Combinar listas: Manuais (overrides) + Automáticos (PHT/PHTT/Reforço)
                const combinedList = [
                    ...manualItems,
                    ...filteredAutoEmployees.map(emp => ({ emp, status: 'NORMAL' as const }))
                ];

                const minRows = Math.max(currentMinOperators ?? 1, combinedList.length);

                return (
                    <td key={`${dateStr}-adm-${station.id}`} colSpan={dateShifts.length || 1} className={`border-r-2 border-slate-500 border-b p-0 align-top ${isInactiveDay ? 'bg-slate-300/60' : ''}`}>
                        <div className="flex flex-col">
                            {Array.from({ length: minRows }).map((_, rowIndex) => {
                                const item = combinedList[rowIndex];
                                const emp = item?.emp;

                                let displayEmoji = '';
                                let originPrefix = null;
                                let containerClass = 'bg-inherit text-slate-800 border-slate-400 justify-center';

                                if (emp) {
                                    const phtRecord = getPhtVigente(emp.history?.records, dateStr);
                                    const phttRecord = getPhttVigente(emp.history?.records, dateStr);
                                    const trocaAdmRecord = (emp.history?.records || []).find(r => r.type === 'TROCA_ADM' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                                    const reforcoRecord = (emp.history?.records || []).find(r => r.type === 'REFORCO' && r.startDate === dateStr);
                                    const empGroup = getOriginalGroupOnDate(emp, date);

                                    // Verificar se vem do turno anterior (Dobra) - Adaptação para ADM
                                    const currentShiftId = anchorShiftId;
                                    const currentShiftIndex = dateShifts.findIndex(s => (s.id || s.name) === currentShiftId);
                                    let prevShiftId = '';
                                    let prevShiftDate = new Date(date);

                                    if (currentShiftIndex > 0) {
                                        prevShiftId = dateShifts[currentShiftIndex - 1].id || dateShifts[currentShiftIndex - 1].name;
                                    } else {
                                        const prevDate = new Date(date);
                                        prevDate.setDate(prevDate.getDate() - 1);
                                        const prevCycle = getShiftCycleAt(shiftCycles, prevDate);
                                        const prevShifts = prevCycle?.shiftsConfig || [];
                                        if (prevShifts.length > 0) {
                                            const lastShift = prevShifts[prevShifts.length - 1];
                                            prevShiftId = lastShift.id || lastShift.name;
                                            prevShiftDate = prevDate;
                                        }
                                    }

                                    const previousShiftGroup = prevShiftId ? calculateShiftGroup(prevShiftDate, prevShiftId, false, shiftCycles) : '??';
                                    const prevShiftDateStr = prevShiftId ? toLocalISOString(prevShiftDate) : '';
                                    const hasAllocationInPrevShift = allocations.some(a =>
                                        a.date === prevShiftDateStr &&
                                        a.shiftId === prevShiftId &&
                                        a.employeeId === emp.id &&
                                        a.stationId !== SYSTEM_IDS.STATION_RELEASE_MARKER
                                    );

                                    const isDoubleShift = ((empGroup === previousShiftGroup) || hasAllocationInPrevShift) &&
                                        !(prevShiftId && isIntervalGreaterThan11Hours(prevShiftDate, prevShiftId, date, currentShiftId, shiftCycles)) &&
                                        !isEmployeeAbsentOnDate(emp, prevShiftDate, shiftCycles, shifts, absenceTypes);

                                    // Verificações de Prioridade (Prioriza status manual se disponível)
                                    if (item.status === 'EXTRA') {
                                        displayEmoji += '💰 ';
                                        if (isDoubleShift) displayEmoji += '⚡ ';
                                        containerClass = 'bg-green-100 text-green-800 border-green-400 justify-center';
                                    } else if (item.status === 'PERMUTA') {
                                        displayEmoji += '🔄 ';
                                        if (isDoubleShift) displayEmoji += '⚡ ';
                                        containerClass = 'bg-purple-100 text-purple-800 border-purple-400 justify-center';
                                    } else if (reforcoRecord) {
                                        if (reforcoRecord?.value === 'REFORCO') {
                                            displayEmoji += '💰 ';
                                            if (isDoubleShift) displayEmoji += '⚡ ';
                                            containerClass = 'bg-green-100 text-green-800 border-green-400 justify-center';
                                        } else if (reforcoRecord?.value === 'PERMUTA') {
                                            displayEmoji += '🔄 ';
                                            if (isDoubleShift) displayEmoji += '⚡ ';
                                            containerClass = 'bg-purple-100 text-purple-800 border-purple-400 justify-center';
                                        }
                                    } else if (trocaAdmRecord) {
                                        displayEmoji += '🔀 ';
                                        containerClass = 'bg-orange-100 text-orange-900 border-orange-200 justify-center';
                                    } else {
                                        const isInternalAdmMove = !!phttRecord && phtRecord?.value === 'ADM';
                                        const isLoanFromShift = phtRecord?.value !== 'ADM';

                                        if (isInternalAdmMove) {
                                            displayEmoji += '🔄 ';
                                            containerClass = 'bg-purple-100 text-purple-800 border-purple-400 justify-center';
                                        } else if (isLoanFromShift) {
                                            originPrefix = <span className="text-[8px] text-amber-700 font-normal leading-none">{phtRecord?.value}<span className="text-[7px]">→</span></span>;
                                            containerClass = 'bg-amber-100 text-amber-900 border-amber-200 justify-center';
                                        }
                                    }

                                    // VERIFICAR BRIGADISTA
                                    const isBrigadista = (emp.history?.records || []).some(r => r.type === 'ATRIBUICAO' && r.value === 'BRIGADISTA' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                                    if (isBrigadista) {
                                        displayEmoji += '👨‍🚒 ';
                                    }

                                    // VERIFICAR TREINAMENTO (Acumular Emoji)
                                    const hasTreinamento = (emp.history?.records || []).some(r => r.type === 'TREINAMENTO' && r.startDate <= dateStr && (!r.endDate || r.endDate >= dateStr));
                                    if (hasTreinamento) {
                                        displayEmoji += '🎓 ';
                                    }
                                }

                                const hasMultipleEmps = combinedList.length > 1;
                                const bgClass = emp ? (containerClass.split(' ').find(c => c.startsWith('bg-') && c !== 'bg-inherit') || '') : '';

                                // Se não tem empregado E é dia útil E é ADM -> Fundo Vermelho (Mas clicável para reforço)
                                if (!emp && !isInactiveDay) {
                                    return (
                                        <div
                                            key={rowIndex}
                                            className={`${isMonthlyAvatarMode ? 'h-6' : 'h-8'} border-b border-slate-400 last:border-b-0 p-0 bg-red-100/80 flex items-center justify-center gap-1 cursor-pointer hover:bg-red-200 transition-colors`}
                                            onClick={() => handleCellClick(date, anchorShiftId, station.id, station.name, true, rowIndex, 'ADM', undefined)}
                                            title={`Posto Vazio: ${station.name} (Clique para adicionar reforço)`}
                                        >
                                            {/* Vazio intencional, mas clicável */}
                                        </div>
                                    );
                                }

                                // Se não tem empregado E é dia NÃO útil -> Visual de "Fechado" mas clicável para reforço
                                if (!emp && isInactiveDay) {
                                    return (
                                        <div
                                            key={rowIndex}
                                            className={`${isMonthlyAvatarMode ? 'h-6' : 'h-8'} border-b border-slate-400 last:border-b-0 p-0 flex items-center justify-center gap-1 cursor-pointer hover:bg-slate-300/50 transition-colors`}
                                            onClick={() => handleCellClick(date, anchorShiftId, station.id, station.name, true, rowIndex, 'ADM', undefined)}
                                            title={`Dia não útil: ${station.name} (Clique para adicionar reforço)`}
                                        >
                                            <div className="w-full h-full text-center text-slate-400 text-[10px] flex items-center justify-center select-none">-</div>
                                        </div>
                                    );
                                }

                                return (
                                    <div key={rowIndex} className={`${isMonthlyAvatarMode ? 'h-6' : 'h-8'} border-b border-slate-400 last:border-b-0 p-0 relative hover:bg-blue-50 cursor-pointer transition-colors flex items-center justify-center gap-1 group ${bgClass}`}
                                        onClick={() => handleCellClick(date, anchorShiftId, station.id, station.name, true, rowIndex, 'ADM', emp!.id)}
                                        onMouseEnter={() => emp && setHoveredEmployeeId(emp.id)}
                                        onMouseLeave={() => setHoveredEmployeeId(null)}
                                    >
                                        <EmployeeTooltip mostrarProficiencia={canSeeProficiency}
                                            employee={emp!}
                                            date={date}
                                            stations={allStations}
                                            extraHolidays={currentSector?.extra_holidays}
                                            direction={rowIndex > 1 ? 'bottom' : 'top'}
                                            enabled={tooltipsHabilitados}
                                            generalSettings={generalSettings}
                                            allocations={allocations}
                                            shifts={dateShifts}
                                        >
                                            {isMonthlyAvatarMode ? (
                                                <div className="w-full h-full flex items-center justify-center bg-inherit">
                                                    <EmployeeAvatar
                                                        photoUrl={emp!.photoUrl}
                                                        name={emp!.shortName}
                                                        className="w-5 h-5 rounded-full border border-white shadow-sm"
                                                    />
                                                </div>
                                            ) : (
                                                <div className={`w-full text-[10px] font-bold px-1 py-0.5 truncate flex items-center gap-1 ${containerClass} h-full border-none rounded-none shadow-none ${(() => {
                                                    const streak = getStreak(emp!, dateStr);
                                                    const empGroup = getOriginalGroupOnDate(emp!, date);
                                                    const isHighlighted = hoveredEmployeeId === emp!.id && generalSettings.showConsecutiveDaysIndicator;
                                                    return `${(streak >= 7 && empGroup !== 'ADM') ? 'animate-pulse bg-red-50 border-red-200' : ''} ${isHighlighted ? 'ring-2 ring-blue-500 shadow-md scale-[1.02] z-10' : ''}`;
                                                })()}`}>
                                                    {originPrefix}
                                                    <span className="truncate flex-1 flex items-center justify-center gap-1">
                                                        {emojiItemsDoTexto(displayEmoji, displayEmoji.includes('🎓') && hasPriorityTraining(emp!, dateStr)).map((item, i) => <span key={i} title={item.title || undefined} className={`text-sm leading-none ${item.className ?? ''}`}>{item.emoji}</span>)}
                                                        {emp!.shortName}
                                                        {(() => {
                                                            const comments = getActiveComments(emp!, dateStr);
                                                            if (comments.length > 0) {
                                                                return (
                                                                    <span title={comments.join('\n')} className="cursor-help text-sm">💬</span>
                                                                );
                                                            }
                                                            return null;
                                                        })()}
                                                    </span>
                                                    {generalSettings.showConsecutiveDaysIndicator && (
                                                        <ConsecutiveDaysIndicator className="ml-1 mr-0.5" streak={getStreak(emp!, dateStr)} />
                                                    )}
                                                </div>
                                            )}
                                        </EmployeeTooltip>
                                        {canManageSchedule && !emp!.history.records.some(r =>
                                            r.type === 'REFORCO' &&
                                            r.startDate <= dateStr &&
                                            (!r.endDate || r.endDate >= dateStr)
                                        ) && (
                                                <button
                                                    className="absolute right-0.5 top-0.5 opacity-0 group-hover:opacity-100 transition-opacity bg-orange-100 hover:bg-orange-200 text-orange-600 rounded p-0.5 z-10"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        const activeTrocaAdm = emp!.history.records.find(r =>
                                                            r.type === 'TROCA_ADM' &&
                                                            r.startDate <= dateStr &&
                                                            (!r.endDate || r.endDate >= dateStr)
                                                        );
                                                        setTrocaAdmTarget({ emp: emp!, date: dateStr, editingRecord: activeTrocaAdm });
                                                    }}
                                                    title={trocaAdmTarget?.emp?.id === emp!.id ? 'Editar rodízio de posto ADM' : 'Registrar rodízio de posto ADM'}
                                                >
                                                    <ArrowLeftRight size={8} />
                                                </button>
                                            )}
                                    </div>
                                );
                            })}
                        </div>
                    </td>
                );
            })}
        </tr>
    );



    return (
        <div className="flex flex-col h-full min-h-0 bg-slate-50 relative">
            {/* Seção de Cabeçalho */}
            <div className="relative flex flex-col md:flex-row md:items-center justify-between bg-white px-4 py-2 border-b border-slate-400 shadow-sm z-50 md:z-20 gap-2 md:gap-0">
                {/* No celular é grade de 3 colunas — menu | data | selos — para a data
                    ficar no centro da tela, e não no centro do que sobra ao lado do menu.
                    No desktop os wrappers viram `contents` e o layout é o flex de sempre. */}
                <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 w-full md:flex md:justify-start md:gap-4 md:w-auto">
                    <div className="contents md:flex md:items-center md:gap-2">
                        {/* Botão Menu Mobile Integrado */}
                        <button
                            onClick={onOpenSidebar}
                            className="justify-self-start p-1 -ml-2 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors md:hidden"
                            title="Abrir Menu"
                        >
                            <Menu size={24} />
                        </button>

                        <div className="flex items-center bg-slate-100 rounded-lg p-0.5 border border-slate-200">
                            <button
                                onClick={() => setStartDate(d => {
                                    const n = new Date(d);
                                    if (isMonthlyAvatarMode) n.setFullYear(n.getFullYear() - 1);
                                    else n.setDate(n.getDate() - 4);
                                    return n;
                                })}
                                className="p-1 hover:bg-white hover:shadow-sm rounded transition-all text-slate-500 hover:text-blue-600"
                                title={isMonthlyAvatarMode ? 'Ano Anterior' : '-4 dias'}
                            >
                                <ChevronsLeft size={16} />
                            </button>
                            <button
                                onClick={() => setStartDate(d => {
                                    const n = new Date(d);
                                    if (isMonthlyAvatarMode) n.setMonth(n.getMonth() - 1);
                                    else n.setDate(n.getDate() - 1);
                                    return n;
                                })}
                                className="p-1 hover:bg-white hover:shadow-sm rounded transition-all text-slate-500 hover:text-blue-600"
                                title={isMonthlyAvatarMode ? 'Mês Anterior' : 'Dia Anterior'}
                            >
                                <ChevronLeft size={16} />
                            </button>
                            <input
                                type="date"
                                hide-calendar="true"
                                value={toLocalISOString(startDate)}
                                onChange={(e) => setStartDate(new Date(e.target.value + 'T00:00:00'))}
                                className="bg-transparent border-none text-[11px] font-black text-slate-700 w-[95px] text-center focus:ring-0 cursor-pointer outline-none px-0"
                            />
                            <button
                                onClick={() => setStartDate(d => {
                                    const n = new Date(d);
                                    if (isMonthlyAvatarMode) n.setMonth(n.getMonth() + 1);
                                    else n.setDate(n.getDate() + 1);
                                    return n;
                                })}
                                className="p-1 hover:bg-white hover:shadow-sm rounded transition-all text-slate-500 hover:text-blue-600"
                                title={isMonthlyAvatarMode ? 'Próximo Mês' : 'Próximo Dia'}
                            >
                                <ChevronRight size={16} />
                            </button>
                            <button
                                onClick={() => setStartDate(d => {
                                    const n = new Date(d);
                                    if (isMonthlyAvatarMode) n.setFullYear(n.getFullYear() + 1);
                                    else n.setDate(n.getDate() + 4);
                                    return n;
                                })}
                                className="p-1 hover:bg-white hover:shadow-sm rounded transition-all text-slate-500 hover:text-blue-600"
                                title={isMonthlyAvatarMode ? 'Próximo Ano' : '+4 dias'}
                            >
                                <ChevronsRight size={16} />
                            </button>

                            <button
                                onClick={() => setStartDate(new Date())}
                                className="px-2 py-1 ml-0.5 hover:bg-white hover:shadow-sm rounded transition-all text-slate-500 hover:text-blue-600 border-l border-slate-300 font-bold text-[10px]"
                                title="Ir para Hoje"
                            >
                                HOJE
                            </button>

                            {/* Indicador de Sincronismo */}
                            {isFetching && (
                                <div className="ml-1 flex items-center gap-1.5 px-1.5 py-0.5 bg-blue-50 text-blue-600 rounded-full animate-pulse border border-blue-100">
                                    <RefreshCw size={10} className="animate-spin" />
                                    <span className="text-[9px] font-bold uppercase tracking-wider hidden sm:inline">Sync</span>
                                </div>
                            )}
                        </div>

                        <div className="col-start-3 justify-self-end flex items-center gap-2 md:contents">
                        {canManageSchedule && pedidosPendentes.length > 0 && (
                            <button
                                onClick={() => setShowSwapModal(true)}
                                className={`flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-bold transition-colors ${qtdAguardandoDecisao > 0 ? 'bg-cyan-600 text-white border-cyan-700 hover:bg-cyan-700' : 'bg-white text-cyan-700 border-cyan-300 hover:bg-cyan-50'}`}
                                title={`${qtdAguardandoDecisao} pedido(s) de permuta aguardando decisão; ${pedidosPendentes.length - qtdAguardandoDecisao} aguardando o colega`}
                            >
                                <ArrowLeftRight size={12} />
                                <span className="hidden sm:inline">Permutas</span>
                                <span>{qtdAguardandoDecisao > 0 ? qtdAguardandoDecisao : pedidosPendentes.length}</span>
                            </button>
                        )}

                        {canManageSchedule && totalCandidaturas > 0 && (
                            <button
                                onClick={() => abrirCandidaturas(null)}
                                className="flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-bold transition-colors bg-orange-500 text-white border-orange-600 hover:bg-orange-600"
                                title={`${totalCandidaturas} candidatura(s) a reforço aguardando autorização`}
                                data-testid="botao-candidaturas"
                            >
                                <span className="text-sm leading-none">{EMOJI_CANDIDATURA}</span>
                                <span className="hidden sm:inline">Candidatos</span>
                                <span>{totalCandidaturas}</span>
                            </button>
                        )}

                        {/* Próximos 15 dias: 7º dia e interstício < 11h; HE do mês. A consulta e a
                            conta moram dentro do componente — recalcular não re-renderiza a grade. */}
                        {canSeeLaborCompliance && (
                            <LaborComplianceAlert
                                sectorId={sectorId}
                                employees={employees}
                                shiftCycles={shiftCycles}
                                generalSettings={generalSettings}
                                reinforcementJustifications={reinforcementJustifications}
                                maintenanceStops={maintenanceStops}
                                extraHolidays={currentSector?.extra_holidays}
                                sinalDeMudanca={allocations}
                                onIrParaDia={setStartDate}
                                onAbrirRegistro={handleAbrirRegistroDaOcorrencia}
                                onAbrirAlocacao={handleAbrirAlocacaoDaOcorrencia}
                            />
                        )}
                        </div>
                    </div>

                    {/* Badges de Dados - OCULTOS NO MOBILE */}
                    <div className="hidden md:flex items-center gap-4">
                        {/* Todas as oportunidades × só as vagas obrigatórias (sem as que fecham
                            por dentro do turno). A mesma escolha vale na Lista de Reforços. */}
                        <BotaoVagasObrigatorias soObrigatorias={soVagasObrigatorias} onAlternar={alternarSoVagasObrigatorias} />

                        {/* Badges de dias clássicos */}
                        <div className="flex bg-white/50 rounded-lg p-1 gap-1 border border-slate-200 -ml-2">
                            <div
                                className="flex flex-col items-center px-2 border-r border-slate-200"
                                title="Quantidade de vagas disponíveis no período configurado para liberação automática de reforços"
                            >
                                {isLoadingStats ? (
                                    <>
                                        <div className="w-6 h-4 bg-gradient-to-r from-slate-200 via-slate-300 to-slate-200 animate-shimmer bg-[length:200%_100%] rounded"></div>
                                        <span className="text-[8px] font-bold text-slate-500 uppercase tracking-tighter">{reinforcementStats.autoDays} Dias</span>
                                    </>
                                ) : (
                                    <>
                                        <span className="text-[14px] font-black text-slate-800 leading-none animate-in fade-in duration-500">{contagemVisivel.daysAuto}</span>
                                        <span className="text-[8px] font-bold text-slate-500 uppercase tracking-tighter">{reinforcementStats.autoDays} Dias</span>
                                    </>
                                )}
                            </div>
                            <div
                                className="flex flex-col items-center px-2"
                                title="Máximo de vagas disponíveis considerando o limite de dias disponíveis para reforço"
                            >
                                {isLoadingStats ? (
                                    <>
                                        <div className="w-6 h-4 bg-gradient-to-r from-slate-200 via-slate-300 to-slate-200 animate-shimmer bg-[length:200%_100%] rounded"></div>
                                        <span className="text-[8px] font-bold text-slate-500 uppercase tracking-tighter">{reinforcementStats.maxDays} Dias</span>
                                    </>
                                ) : (
                                    <>
                                        <span className="text-[14px] font-black text-slate-800 leading-none animate-in fade-in duration-500 delay-100">{contagemVisivel.daysMax}</span>
                                        <span className="text-[8px] font-bold text-slate-500 uppercase tracking-tighter">{reinforcementStats.maxDays} Dias</span>
                                    </>
                                )}
                            </div>
                        </div>

                        {/* Contagem por Grupo Prioritário de Reforço */}
                        <div className="flex bg-white/50 rounded-lg p-1 gap-1 border border-slate-200 ml-1">
                            {isLoadingStats ? (
                                // Skeleton para os grupos enquanto carrega
                                <>
                                    {[1, 2, 3].map(i => (
                                        <div key={`skeleton-${i}`} className="flex flex-col items-center px-1.5 first:border-l-0 border-l border-slate-200 min-w-[32px]">
                                            <div className="w-5 h-4 bg-gradient-to-r from-slate-200 via-slate-300 to-slate-200 animate-shimmer bg-[length:200%_100%] rounded mb-0.5"></div>
                                            <div className="w-6 h-2 bg-gradient-to-r from-slate-200 via-slate-300 to-slate-200 animate-shimmer bg-[length:200%_100%] rounded"></div>
                                        </div>
                                    ))}
                                </>
                            ) : (
                                <>
                                    {shiftGroups.map((g, idx) => {
                                        const count = contagemVisivel.byGroup[g.code || g.id] || 0;
                                        const upcomingCount = contagemVisivel.upcomingByGroup[g.code || g.id] || 0;
                                        if (count === 0 && upcomingCount === 0) return null;
                                        return (
                                                <div
                                                    key={g.id || g.code}
                                                    onClick={() => onNavigateToReinforcementList?.(g.code || g.id)}
                                                    className={`flex flex-col items-center px-1.5 first:border-l-0 border-l border-slate-200 min-w-[32px] animate-in fade-in duration-500 cursor-pointer hover:bg-slate-50 transition-colors`}
                                                    style={{ animationDelay: `${300 + idx * 50}ms` }}
                                                    title={`Ver candidatos de reforço para ${g.name || g.code} (${upcomingCount} futuras)`}
                                                >
                                                    <span className={`text-[13px] font-black leading-none text-slate-600`}>
                                                        {count}
                                                        {upcomingCount > 0 && (
                                                            <span className="text-[10px] font-bold text-blue-500 ml-0.5">({upcomingCount})</span>
                                                        )}
                                                    </span>
                                                    <span className="text-[8px] font-bold text-slate-500 uppercase tracking-tighter">{g.code || g.id}</span>
                                                </div>
                                        );
                                    })}
                                </>
                            )}
                            {onNavigateToReinforcementList && (
                                <button
                                    onClick={() => onNavigateToReinforcementList?.()}
                                    className="ml-1 p-1 text-slate-400 hover:text-blue-600 border-l border-slate-200 pl-1.5 transition-colors"
                                    title="Lista de Reforços Futuros"
                                >
                                    <List size={16} />
                                </button>
                            )}
                        </div>
                    </div>
                </div>

                {/*
                  Filtro de grupo, no vão entre a navegação e os ícones.

                  Era `absolute left-1/2`: o centro da BARRA, que só coincide com
                  o meio do vão quando os dois lados têm larguras parecidas. Numa
                  janela estreita o bloco da esquerda cresce, o vão anda para a
                  direita e o combo ficava descentralizado — encostando nos
                  ícones. Como item flexível de largura 1fr, ele passa a ocupar
                  exatamente o que sobra e se centraliza NISSO.

                  `min-w-0` deixa encolher em vez de empurrar os vizinhos quando
                  o espaço acaba.
                */}
                <div className="hidden md:flex flex-1 min-w-0 items-center justify-center px-2">
                    <div className="flex min-w-0 items-center gap-2 bg-white rounded-lg border border-slate-200 px-2 py-1 shadow-sm">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 shrink-0">Grupo</span>
                        <select
                            value={selectedShiftGroup}
                            onChange={(e) => setSelectedShiftGroup(e.target.value)}
                            className="bg-transparent text-[11px] font-bold text-slate-700 outline-none cursor-pointer min-w-0 max-w-[150px]"
                            title="Filtrar turnos por grupo"
                        >
                            <option value="">Todos</option>
                            {shiftGroups.map(g => {
                                const groupCode = g.code || g.id;
                                const groupLabel = g.name || groupCode;
                                return (
                                    <option key={groupCode} value={groupCode}>{groupLabel}</option>
                                );
                            })}
                        </select>
                    </div>
                </div>

                <div className="flex items-center justify-center md:gap-2 w-full md:w-auto bg-slate-50 md:bg-transparent -mx-4 px-4 py-1 md:p-0 border-t md:border-t-0 border-slate-200">
                    <div className="flex items-center gap-1 md:gap-2">
                        {canManageSchedule && (
                            <button
                                onClick={handleAutoAllocateMonthClick}
                                disabled={isAllocatingMonth}
                                className={`p-2 rounded-lg transition-colors ${isAllocatingMonth ? 'text-blue-600 bg-blue-50' : 'text-slate-500 hover:bg-slate-100 hover:text-blue-600'}`}
                                title="Inicialização Mensal (Alocação Automática do Mês)"
                            >
                                {isAllocatingMonth ? <Loader2 size={22} className="animate-spin" /> : <CalendarRange size={22} className="md:w-[20px] md:h-[20px]" />}
                            </button>
                        )}

                        {canManageSchedule && (
                            <div className="hidden md:block w-px h-6 bg-slate-300 mx-0.5 self-center" aria-hidden="true" />
                        )}

                        <button
                            onClick={() => { onUpdateGeneralSettings({ ...generalSettings, showDailyScheduleTooltip: !generalSettings.showDailyScheduleTooltip }); onTopBarAction?.('Informações Detalhadas'); }}
                            className={`hidden md:block p-2 rounded-lg transition-colors ${generalSettings.showDailyScheduleTooltip ? 'text-blue-600 bg-blue-50' : 'text-slate-500 hover:bg-slate-100'}`}
                            title={generalSettings.showDailyScheduleTooltip ? "Ocultar Informações Detalhadas" : "Mostrar Informações Detalhadas"}
                        >
                            <Info size={22} className="md:w-[20px] md:h-[20px]" />
                        </button>

                        <button
                            onClick={() => { onUpdateGeneralSettings({ ...generalSettings, showConsecutiveDaysIndicator: !generalSettings.showConsecutiveDaysIndicator }); onTopBarAction?.('Indicador de Dias Consecutivos'); }}
                            className={`p-2 rounded-lg transition-colors ${generalSettings.showConsecutiveDaysIndicator ? 'text-blue-600 bg-blue-50' : 'text-slate-500 hover:bg-slate-100'}`}
                            title={generalSettings.showConsecutiveDaysIndicator ? "Ocultar Indicador de Dias Consecutivos" : "Mostrar Indicador de Dias Consecutivos"}
                        >
                            <svg
                                width="22"
                                height="22"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                className="md:w-[20px] md:h-[20px]"
                            >
                                <circle cx="12" cy="12" r="10" />
                                <path d="M9 8h5L10 16" strokeWidth="2.5" />
                            </svg>
                        </button>

                        {/* Painel de Conformidade Trabalhista (7º dia, interstício, HE) —
                            usado pelo app offline, que passa onNavigateToLaborCompliance. */}
                        {canSeeLaborCompliance && onNavigateToLaborCompliance && (
                            <button
                                onClick={() => { onNavigateToLaborCompliance(); onTopBarAction?.('Abriu Conformidade Trabalhista'); }}
                                className="p-2 rounded-lg transition-colors text-slate-500 hover:bg-amber-50 hover:text-amber-600"
                                title="Conformidade Trabalhista (7º dia, interstício < 11h, horas extras)"
                            >
                                <ShieldAlert size={22} className="md:w-[20px] md:h-[20px]" />
                            </button>
                        )}

                        {canSeeProficiency && (
                            <button
                                type="button"
                                onClick={() => { alternarProficienciaNaEscala(); onTopBarAction?.('Proficiência na Escala'); }}
                                aria-pressed={proficienciaNaEscalaLigada}
                                className={`p-2 rounded-lg transition-colors ${proficienciaNaEscalaLigada ? 'text-blue-600 bg-blue-50' : 'text-slate-500 hover:bg-slate-100'}`}
                                title={proficienciaNaEscalaLigada ? 'Ocultar o nível de proficiência (VB…VP) de todos nos postos' : 'Mostrar o nível de proficiência (VB…VP) de todos nos postos'}
                            >
                                <span className={`inline-flex items-center justify-center w-[22px] h-[22px] md:w-[20px] md:h-[20px] rounded border-2 border-current text-[9px] font-black leading-none`}>VS</span>
                            </button>
                        )}

                        <button
                            onClick={() => { onUpdateGeneralSettings({ ...generalSettings, showStationAffinity: !generalSettings.showStationAffinity }); onTopBarAction?.('Indicador de Afinidade de Posto'); }}
                            className={`p-2 rounded-lg transition-colors ${generalSettings.showStationAffinity ? 'text-blue-600 bg-blue-50' : 'text-slate-500 hover:bg-slate-100'}`}
                            title={generalSettings.showStationAffinity ? "Ocultar Indicador de Afinidade de Posto" : "Mostrar Indicador de Afinidade de Posto"}
                        >
                            <span className="text-lg md:text-base leading-none">⭐</span>
                        </button>

                        <button
                            onClick={() => { onUpdateGeneralSettings({ ...generalSettings, showNonPriorityReinforcementWarning: !generalSettings.showNonPriorityReinforcementWarning }); onTopBarAction?.('Indicador de Reforço Fora do Grupo'); }}
                            className={`p-2 rounded-lg transition-colors ${generalSettings.showNonPriorityReinforcementWarning ? 'text-amber-600 bg-amber-50' : 'text-slate-500 hover:bg-slate-100'}`}
                            title={generalSettings.showNonPriorityReinforcementWarning ? "Ocultar Indicador de Reforço Fora do Grupo Prioritário" : "Mostrar Indicador de Reforço Fora do Grupo Prioritário"}
                        >
                            <AlertTriangle size={22} className="md:w-[20px] md:h-[20px]" />
                        </button>

                        {onNavigateToReinforcementList && (
                            <button
                                onClick={() => onNavigateToReinforcementList?.()}
                                className="p-2 text-slate-500 hover:bg-slate-100 rounded-lg transition-all hover:text-blue-600 md:hidden"
                                title="Lista de Reforços Futuros"
                            >
                                <List size={22} />
                            </button>
                        )}

                        <div className="hidden md:block w-px h-6 bg-slate-300 mx-0.5 self-center" aria-hidden="true" />

                        <button
                            onClick={() => {
                                setShowMonthlyOverviewModal(true);
                                onTopBarAction?.('Abriu Visão Geral Mensal');
                            }}
                            className="p-2 text-slate-500 hover:bg-emerald-50 hover:text-emerald-600 rounded-lg transition-all flex items-center gap-1"
                            title="Visão geral - mensal"
                        >
                            <Search size={22} className="md:w-[20px] md:h-[20px]" />
                        </button>

                        {/* Botão de Modo Mensal Compacto — temporariamente oculto
                        <button
                            onClick={() => setIsMonthlyAvatarMode(prev => !prev)}
                            className={`p-2 rounded-lg transition-colors ${isMonthlyAvatarMode ? 'text-blue-600 bg-blue-50' : 'text-slate-500 hover:bg-slate-100'}`}
                            title={isMonthlyAvatarMode ? 'Desativar Modo Mensal Compacto' : 'Ativar Modo Mensal Compacto'}
                        >
                            <LayoutGrid size={22} className="md:w-[20px] md:h-[20px]" />
                        </button>
                        */}

                        {!hideFeedback && (<>
                        <div className="hidden md:block w-px h-6 bg-slate-300 mx-0.5 self-center" aria-hidden="true" />

                        {/* Botão Permanente de Feedback */}
                        <button
                            onClick={() => { setShowFeedbackModal(true); onTopBarAction?.('Abriu Feedback'); }}
                            className="p-2 text-slate-500 hover:bg-amber-50 hover:text-amber-600 rounded-lg transition-all"
                            title="Enviar Feedback / Sugestões"
                        >
                            <MessageSquarePlus size={22} className="md:w-[20px] md:h-[20px]" />
                        </button>

                        {/* Botão de Visualizar Feedbacks (somente Admin) */}
                        {isAdminUser && (
                            <button
                                onClick={() => { setShowFeedbackAdminModal(true); onTopBarAction?.('Abriu Feedbacks de Usuários'); }}
                                className="relative p-2 text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-all"
                                title="Ver Feedbacks dos Usuários"
                            >
                                <MessageSquare size={22} className="md:w-[20px] md:h-[20px]" />
                                {unreadFeedbackCount > 0 && (
                                    <span className="absolute top-0 right-0 bg-red-500 text-white text-[10px] font-bold w-4 h-4 rounded-full flex items-center justify-center border border-white shadow-sm">
                                        {unreadFeedbackCount > 9 ? '9+' : unreadFeedbackCount}
                                    </span>
                                )}
                            </button>
                        )}
                        </>)}
                    </div>

                    {onNavigateToStopSchedule && (currentUser.role !== UserRole.EMPREGADO || generalSettings.showStopToggle) && (
                        <div className="hidden md:block w-px h-6 bg-slate-300 mx-0.5 self-center" aria-hidden="true" />
                    )}

                    {onNavigateToStopSchedule && (currentUser.role !== UserRole.EMPREGADO || generalSettings.showStopToggle) && (
                        <button
                            onClick={() => { onTopBarAction?.('Abriu Escala de Parada'); onNavigateToStopSchedule(); }}
                            className="p-2 text-slate-500 hover:bg-slate-100 hover:text-blue-600 rounded-lg transition-all group"
                            title="Ver Escala de Parada"
                        >
                            <HardHat size={22} className="md:w-[20px] md:h-[20px] group-hover:scale-110 transition-transform" />
                        </button>
                    )}
                </div>
            </div>

            {/* Celular: seletor de turno (um turno por vez na grade) */}
            {isModoUmDia && (() => {
                const turnosDoDia = getShiftCycleAt(shiftCycles, startDate)?.shiftsConfig || [];
                if (turnosDoDia.length < 2) return null;
                const dataStr = toLocalISOString(startDate);
                const emAndamento = new Set(getActiveShiftWindows(shiftCycles, currentTime)
                    .filter(j => j.date === dataStr)
                    .map(j => idDoTurno(j.shift)));
                const selecionadoId = isModoTurnoUnico ? idDoTurno(resolverTurnoNaData(turnosDoDia, turnoMobileId)!) : null;
                return (
                    <div className="flex items-stretch gap-1 px-2 py-1.5 bg-white border-b border-slate-200 shrink-0" role="tablist" aria-label="Turno exibido">
                        {turnosDoDia.map(shift => {
                            const id = idDoTurno(shift);
                            const grupo = calculateShiftGroup(startDate, id, false, shiftCycles);
                            const ativo = id === selecionadoId;
                            return (
                                <button
                                    key={id}
                                    role="tab"
                                    aria-selected={ativo}
                                    onClick={() => { setTurnoMobileId(id); alternarVerTodosTurnos(false); }}
                                    className={`flex-1 min-w-0 flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-bold transition-colors ${ativo ? 'bg-blue-600 text-white shadow-sm' : 'bg-slate-100 text-slate-600 active:bg-slate-200'}`}
                                >
                                    {emAndamento.has(id) && (
                                        <span className={`h-2 w-2 rounded-full shrink-0 ${ativo ? 'bg-white' : 'bg-emerald-500'}`} title="Em andamento" />
                                    )}
                                    <span className="truncate">{shift.startTime}{grupo && grupo !== '??' && grupo !== '-' ? ` · ${grupo}` : ''}</span>
                                </button>
                            );
                        })}
                        <button
                            role="tab"
                            aria-selected={!isModoTurnoUnico}
                            onClick={() => alternarVerTodosTurnos(true)}
                            className={`shrink-0 rounded-lg px-3 py-1.5 text-sm font-bold transition-colors ${!isModoTurnoUnico ? 'bg-blue-600 text-white shadow-sm' : 'bg-slate-100 text-slate-600 active:bg-slate-200'}`}
                        >
                            Todos
                        </button>
                    </div>
                );
            })()}

            {/* Tabela (com cabeçalho fixo) */}
            <div className="relative flex-1 min-h-0">
            {!isDataCoveringViewedDates && isFetching && (
                <div className="absolute inset-0 z-30 flex items-center justify-center bg-white/70 backdrop-blur-[1px] transition-opacity duration-300">
                    <div className="flex flex-col items-center gap-3">
                        <div className="h-8 w-8 rounded-full border-3 border-slate-300 border-t-blue-500 animate-spin" />
                        <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Carregando escala…</span>
                    </div>
                </div>
            )}
            <div
                className="h-full min-h-0 overflow-auto bg-slate-50"
                ref={tableContainerRef}
                onTouchStart={handleTouchStart}
                onTouchMove={handleTouchMove}
                onTouchEnd={handleTouchEnd}
            >
                {/*
                  border-separate (e não collapse): com bordas colapsadas quem as pinta
                  é a tabela, não as células, então elas ficam para trás quando o <thead>
                  gruda no topo e o cabeçalho fixo perde a grade ao rolar. Separado, cada
                  célula desenha a própria borda e ela viaja junto. As larguras não mudam:
                  o <colgroup> em px + tableLayout fixed + box-sizing border-box dão a
                  mesma largura nos dois modelos. A convenção do arquivo é borda só à
                  direita e embaixo — não introduza border-l/border-t/border-y aqui, senão
                  a linha dobra com a da célula vizinha.
                */}
                <table className="border-separate border-spacing-0 border border-slate-400 bg-white shadow-sm text-sm" style={{ tableLayout: 'fixed' }}>
                    <colgroup>
                        <col style={{ width: `${labelColumnWidth}px` }} />
                        {datesToShow.map(date => {
                            const dateShifts = getVisibleShiftsForDate(date);
                            const renderableShifts = dateShifts.length > 0 ? dateShifts : [null];
                            return renderableShifts.map((_, i) => (
                                <col key={`${toLocalISOString(date)}-shift-col-${i}`} style={{ width: `${shiftColumnWidth}px` }} />
                            ));
                        })}
                    </colgroup>
                    <thead className="sticky top-0 z-20 shadow-md bg-white">
                        {isMonthlyAvatarMode && (
                            <tr>
                                <th className="bg-slate-200 border-r border-b border-slate-400 p-1" />
                                {monthsToShow.map((m, i) => (
                                    <th
                                        key={`${m.label}-${i}`}
                                        colSpan={m.count}
                                        className={`bg-blue-200 border-b border-slate-400 text-blue-900 font-bold text-center py-1 text-xs ${i < monthsToShow.length - 1 ? 'border-r border-slate-400' : ''}`}
                                    >
                                        {m.label}
                                    </th>
                                ))}
                            </tr>
                        )}
                        <tr>
                            <th
                                className="bg-slate-200 border-r border-b border-slate-400 p-2 text-center font-bold text-slate-700 h-8"
                                style={{ width: `${labelColumnWidth}px`, minWidth: `${labelColumnWidth}px` }}
                            >
                                TURNO / POSTO
                            </th>
                            {datesToShow.map(date => {
                                const dateStr = toLocalISOString(date);
                                const isToday = new Date().toDateString() === date.toDateString();
                                const dayOfWeek = date.toLocaleDateString('pt-BR', { weekday: 'short' }).replace(/\.$/, '').toUpperCase();
                                const holidayName = getBrazilianHoliday(date, currentSector?.extra_holidays);

                                // Determinar turnos válidos para esta data específica
                                const dateCycle = getShiftCycleAt(shiftCycles, date);
                                const dateShifts = getVisibleShiftsForDate(date);
                                const totalDayWidth = shiftColumnWidth * (dateShifts.length || 1);

                                return (
                                    <th
                                        key={dateStr}
                                        colSpan={dateShifts.length || 1}
                                        className={`${isToday ? 'bg-blue-200' : 'bg-yellow-100'} border-r-2 border-slate-500 border-b border-slate-400 text-center py-1 relative`}
                                        style={{ minWidth: `${totalDayWidth}px`, width: `${totalDayWidth}px` }}
                                    >
                                        <div className={`${isMonthlyAvatarMode ? 'flex flex-col items-center justify-center leading-none gap-0.5' : 'flex items-center justify-center gap-1 leading-none'}`}>
                                            <span className="font-bold text-slate-800">{isMonthlyAvatarMode ? date.toLocaleDateString('pt-BR', { day: '2-digit' }) : date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}</span>
                                            <span className="text-slate-600 font-medium text-[10px]">{isMonthlyAvatarMode ? dayOfWeek.charAt(0) : dayOfWeek}</span>
                                        </div>
                                        {holidayName && (<div className="text-[9px] font-bold text-red-600 uppercase truncate px-1 mt-0.5" title={holidayName}>{holidayName}</div>)}
                                    </th>
                                );
                            })}
                        </tr>

                        {/* LINHA HORÁRIO */}
                        <tr>
                            <td
                                className="bg-slate-200 border-r border-b border-slate-400 px-2 py-1 text-center font-normal italic text-xs text-slate-800"
                                style={{ width: `${labelColumnWidth}px`, minWidth: `${labelColumnWidth}px` }}
                            >
                                {isMonthlyAvatarMode ? 'Hora' : 'Horário'}
                            </td>
                            {datesToShow.map(date => {
                                const dateCycle = getShiftCycleAt(shiftCycles, date);
                                const dateShifts = getVisibleShiftsForDate(date);

                                if (dateShifts.length === 0) return <td key={`${toLocalISOString(date)}-time-empty`} className="border-r border-b border-slate-400 bg-white"></td>;

                                return dateShifts.map((shift: ShiftConfig, sIdx: number) => {
                                    const shiftId = shift.id || shift.name;
                                    const scheduledGroup = calculateShiftGroup(date, shiftId, false, shiftCycles);
                                    const groupColor = getGroupColor(scheduledGroup);
                                    const isLastShift = sIdx === dateShifts.length - 1;
                                    return (
                                        <td key={`${toLocalISOString(date)}-${shiftId}-time`} className={`${isLastShift ? 'border-r-2 border-slate-500' : 'border-r border-slate-400'} border-b text-center text-xs font-mono text-slate-800 py-1 relative group ${groupColor}`}>
                                            {scheduledGroup === '??' ? <span className="text-red-500/50 text-[10px]">S/E</span> : (isMonthlyAvatarMode ? (shift.startTime || '').split(':')[0] : shift.startTime)}

                                            <div className="absolute right-1 top-1/2 transform -translate-y-1/2 flex z-20 transition-opacity opacity-0 group-hover:opacity-100">
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); setShiftHistoryModal({ isOpen: true, date: date, shiftId: shiftId, shiftName: shift.name }); }}
                                                    className="text-black hover:opacity-60 bg-transparent p-0.5"
                                                    title="Histórico do Turno"
                                                >
                                                    <Clock size={14} />
                                                </button>
                                            </div>
                                        </td>
                                    );
                                })
                            })}
                        </tr>

                        {/* LINHA GRUPO TURNO */}
                        <tr>
                            <td
                                className="bg-slate-200 border-r border-b border-slate-400 px-2 py-1 text-center font-bold text-xs text-slate-600"
                                style={{ width: `${labelColumnWidth}px`, minWidth: `${labelColumnWidth}px` }}
                            >
                                GRUPO TURNO
                            </td>
                            {datesToShow.map(date => {
                                const dateCycle = getShiftCycleAt(shiftCycles, date);
                                const dateShifts = getVisibleShiftsForDate(date);

                                if (dateShifts.length === 0) return <td key={`${toLocalISOString(date)}-empty`} className="border-r border-b border-slate-400 bg-slate-200 text-center font-bold text-red-500 text-[10px]">S/E</td>;

                                return dateShifts.map((shift: ShiftConfig, sIdx: number) => {
                                    const shiftId = shift.id || shift.name;
                                    const cellKey = `${toLocalISOString(date)}-${shiftId}`;
                                    const isLoading = allocatingKey === cellKey;
                                    const currentGroup = calculateShiftGroup(date, shiftId, false, shiftCycles);
                                    const groupColor = getGroupColor(currentGroup);
                                    // Mostrar colar apenas se o grupo de origem corresponder ao grupo de destino
                                    const canPaste = clipboard && clipboard.sourceGroup === currentGroup;
                                    const isLastShift = sIdx === dateShifts.length - 1;
                                    const hasDiscrepancy = shiftDiscrepancyMap[`${toLocalISOString(date)}|${shiftId}`] ?? false;

                                    return (
                                        <td key={`${cellKey}-group`} className={`${isLastShift ? 'border-r-2 border-slate-500' : 'border-r border-slate-400'} border-b text-center text-xs font-bold text-slate-800 py-1 relative group ${groupColor}`}>
                                            {currentGroup === '??' ? <span className="text-red-500 text-[10px]" title="Sem tabela de turno vigente para esta data">S/E</span> : currentGroup}

                                            {/* CONTROLE ESQUERDO: Lixeira (apenas no hover) */}
                                            <div className={`absolute left-1 top-1/2 transform -translate-y-1/2 z-20 bg-transparent transition-opacity ${isLoading ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); handleClearShiftAllocations(date, shiftId); }}
                                                    className="text-black hover:opacity-60"
                                                    title="Remover todas as alocações deste turno"
                                                    aria-label={`Remover todas as alocações do turno ${currentGroup} em ${toLocalISOString(date)}`}
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            </div>

                                            {/* CONTROLE ESQUERDO: Varinha Mágica (destaque âmbar quando há discordância disponíveis vs postos vazios) */}
                                            <div className={`absolute left-5 top-1/2 transform -translate-y-1/2 z-20 bg-transparent transition-opacity ${hasDiscrepancy || isLoading ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); handleAutoAllocateClick(date, shiftId); }}
                                                    className={`hover:opacity-60 ${hasDiscrepancy ? 'text-amber-500 animate-pulse' : 'text-black'}`}
                                                    title={hasDiscrepancy ? '⚠ Há disponíveis e postos vazios. Clique para equalizar automaticamente.' : 'Alocação Automática (Varinha Mágica)'}
                                                    disabled={isLoading}
                                                >
                                                    {isLoading ? <Loader2 size={14} className="animate-spin text-black" /> : <Wand2 size={14} />}
                                                </button>
                                            </div>

                                            {/* CONTAINER DE CONTROLES: Copiar e Colar */}
                                            <div className={`absolute right-1 top-1/2 transform -translate-y-1/2 flex gap-1 z-20 bg-transparent transition-opacity opacity-0 group-hover:opacity-100`}>
                                                {!isLoading && (
                                                    <>
                                                        <button
                                                            onClick={(e) => { e.stopPropagation(); handleCopyLayout(date, shiftId); }}
                                                            className="text-black hover:opacity-60"
                                                            title="Copiar Layout deste Turno"
                                                        >
                                                            <Copy size={14} />
                                                        </button>

                                                        {canPaste && (
                                                            <button
                                                                onClick={(e) => { e.stopPropagation(); handlePasteLayout(date, shiftId); }}
                                                                className="text-black hover:opacity-60"
                                                                title={`Colar Layout (Origem: ${clipboard.sourceGroup})`}
                                                            >
                                                                <ClipboardPaste size={14} />
                                                            </button>
                                                        )}
                                                    </>
                                                )}
                                            </div>
                                        </td>
                                    );
                                });
                            })}
                        </tr>
                        {(() => {
                            // Verificar se existe algum ciclo vigente para a primeira data exibida que tenha reforço (heurística simples para mostrar a linha)
                            // Ou melhor, renderizar a linha se o setor em geral suportar, mas tratar cada célula
                            const hasAnyReinforcement = shiftCycles.some(c => c.hasReinforcement);
                            const totalCols = 1 + datesToShow.reduce((acc, date) => acc + (getVisibleShiftsForDate(date).length || 1), 0);

                            return (
                                <>
                                    {hasAnyReinforcement && (
                                        <tr>
                                            <td className="bg-slate-200 border-r border-b border-slate-400 px-2 py-1 text-center font-bold text-xs text-slate-600">REFORÇO</td>
                                            {datesToShow.map(date => {
                                                const dateCycle = getShiftCycleAt(shiftCycles, date);
                                                const dateShifts = getVisibleShiftsForDate(date);

                                                if (dateShifts.length === 0) return <td key={`${toLocalISOString(date)}-reforco-empty`} className="border-r border-b border-slate-400 bg-slate-200"></td>;

                                                return dateShifts.map((shift: ShiftConfig, sIdx: number) => {
                                                    const shiftId = shift.id || shift.name;
                                                    const refGroup = calculateShiftGroup(date, shiftId, true, shiftCycles);
                                                    const isLastShift = sIdx === dateShifts.length - 1;
                                                    return (
                                                        <td key={`${toLocalISOString(date)}-${shiftId}-reinforcement`} className={`${isLastShift ? 'border-r-2 border-slate-500' : 'border-r border-slate-400'} border-b text-center text-xs font-bold text-slate-700 py-1 bg-white`}>
                                                            {refGroup === '??' ? '-' : refGroup}
                                                        </td>
                                                    )
                                                })
                                            })}
                                        </tr>
                                    )}
                                    {/* Cabeçalho TURNO e VAGAS REFORÇO fixos no thead */}
                                    <tr>
                                        <td colSpan={totalCols} className="bg-slate-400 border-b border-slate-400 py-1 text-center font-bold text-white text-xs uppercase tracking-widest">TURNO</td>
                                    </tr>
                                    {renderReinforcementVacanciesRow('SHIFT')}
                                </>
                            );
                        })()}
                    </thead>
                    <tbody>
                        {/* Cabeçalho TURNO (mesmo estilo do cabeçalho ADMINISTRATIVO) */}
                        {(() => {
                            const totalCols = 1 + datesToShow.reduce((acc, date) => acc + (getVisibleShiftsForDate(date).length || 1), 0);
                            return (
                                <>
                                    {renderAbsenceRow('AUSÊNCIAS', 'SHIFT')}

                                    {workStations.filter(s => datesToShow.some(d => isStationVisible(s, d))).map((station, idx) => renderStationRow(station, idx))}
                                    {renderTrainingRow()}
                                    {renderExtrasRow()}
                                    {renderAvailableRow('DISPONÍVEIS', 'SHIFT')}
                                    <tr><td colSpan={totalCols} className="bg-slate-400 border-b border-slate-400 py-1 text-center font-bold text-white text-xs uppercase tracking-widest">ADMINISTRATIVO</td></tr>
                                    {adminStations.filter(s => datesToShow.some(d => isStationVisible(s, d))).map((station, idx) => renderAdmStationRow(station, idx))}
                                    {renderAdmTrainingRow()}
                                    {renderAvailableRow('DISPONÍVEIS', 'ADM')}
                                    {renderAbsenceRow('AUSÊNCIAS', 'ADM')}
                                </>
                            );
                        })()}
                    </tbody>
                </table>
            </div>
            </div>
            <ShiftSwapApprovalModal
                isOpen={showSwapModal}
                onClose={() => setShowSwapModal(false)}
                pedidos={pedidosPendentes}
                employeesById={employeesById}
                shifts={shifts}
                workStations={workStations}
                onAnalisar={handleAnalisarPedido}
                onRecusar={handleRecusarPedido}
                ocupado={swapMutations.decidir.isPending}
            />

            <ReinforcementApplicationsModal
                isOpen={showCandidaturasModal}
                onClose={() => setShowCandidaturasModal(false)}
                vagas={vagasComCandidatos}
                employeesById={employeesById}
                avaliar={avaliarCandidato}
                justificativas={reinforcementJustifications}
                justificativaInicial={justificativaInicial}
                limiteHorasExtras={generalSettings.max_reinforcement_hours_per_month || 40}
                chaveEmFoco={candidaturaEmFoco}
                ocupado={candidaturaMutations.decidir.isPending || !!salvandoCelula || carregandoCandidatura}
                carregando={!alocacoesDaFaixa}
                onAutorizar={handleAutorizarCandidatura}
                onRecusar={(c, obs) => { void handleRecusarCandidatura(c, obs).then(ok => { if (ok) toast.success('Candidatura recusada.'); }); }}
                onRecusarRestantes={handleRecusarRestantes}
            />

            {/* Modal (Alocação) */}
            < AllocationModal
                sectorId={sectorId}
                sectorSlug={slugify(currentSector?.name || '')}
                canManageSchedule={canManageSchedule}
                isOpen={showModal}
                onClose={() => { setShowModal(false); setPedidoNaCelula(null); }}
                selectedCell={selectedCell}
                permutaSugeridaId={
                    pedidoNaCelula && selectedCell && selectedCell.date === pedidoNaCelula.date && selectedCell.shiftId === pedidoNaCelula.shiftId
                        ? pedidoNaCelula.substitutoEmployeeId
                        : undefined
                }
                employees={employees}
                shifts={shifts}
                allocations={allocations}
                stopAllocations={stopAllocations}
                shiftCycles={shiftCycles}
                maintenanceStops={maintenanceStops}
                onAllocate={handleAllocate}
                onRemoveAllocation={handleRemoveAllocation}
                onOpenHistory={handleOpenHistory}
                workStations={workStations}
                adminStations={adminStations}
                isReleased={selectedCell ? getReleaseStatus(new Date(selectedCell.date + 'T00:00:00'), selectedCell.shiftId).isReleased : false}
                isManualRelease={selectedCell ? getReleaseStatus(new Date(selectedCell.date + 'T00:00:00'), selectedCell.shiftId).isManual : false}
                onToggleRelease={handleToggleRelease}
                onCreateReforco={(employeeId, dateStr, details, stationId) =>
                    comSalvamento('Salvando reforço…', () => handleCreateReforcoWithAllocation(employeeId, dateStr, details, stationId))}
                onCreatePermuta={(employeeId, dateStr, details, originEmployeeId, shouldAllocate, positionIndex) =>
                    comSalvamento('Salvando permuta…', () => handleCreatePermutaComPedido(employeeId, dateStr, details, originEmployeeId, shouldAllocate, positionIndex))}
                onDeleteRecord={handleDeleteReforco}
                onAutoAllocate={(date, shiftId) =>
                    comSalvamento('Montando o turno…', () => handleAutoAllocateClick(date, shiftId))}
                onOpenReport={onOpenReport}
                generalSettings={generalSettings}
                currentUser={currentUser}
                workStationConfigs={workStationConfigs}
                reinforcementJustifications={reinforcementJustifications}
                extraHolidays={currentSector?.extra_holidays}
                absenceTypes={absenceTypes}
            />

            {/* Modal de Histórico */}
            {
                historyEmployeeId && (
                    <EmployeeHistoryModal
                        isOpen={!!historyEmployeeId}
                        onClose={() => { setHistoryEmployeeId(null); setHistoryContextDate(undefined); setHistoryInitialRecordType(undefined); setHistoryInitialRecordId(undefined); }}
                        employee={employeesById.get(historyEmployeeId!)!}
                        onSave={handleUpdateEmployeeHistory}
                        shiftGroups={shiftGroups}
                        workStations={workStations}
                        adminStations={adminStations}
                        absenceTypes={absenceTypes}
                        assignmentTypes={assignmentTypes}
                        shifts={shifts}
                        shiftCycles={shiftCycles}
                        initialDate={historyContextDate}
                        initialRecordType={historyInitialRecordType as any}
                        initialRecordId={historyInitialRecordId}
                        currentUser={currentUser}
                        onRecordDeleted={handleRecordDeleted}
                        allocations={allocations}
                        stopAllocations={stopAllocations}
                        extraHolidays={currentSector?.extra_holidays}
                        onUpdateAllocations={onUpdateAllocations}
                        sectorId={sectorId}
                        onNavigateToProfile={onNavigateToProfile}
                        generalSettings={generalSettings}
                        workStationConfigs={workStationConfigs}
                    />
                )
            }

            {
                shiftHistoryModal && (
                    <ShiftHistoryModal
                        isOpen={shiftHistoryModal.isOpen}
                        onClose={() => setShiftHistoryModal(null)}
                        date={shiftHistoryModal.date}
                        shiftId={shiftHistoryModal.shiftId}
                        shiftName={shiftHistoryModal.shiftName}
                        sectorId={sectorId}
                    />
                )
            }

            <EmployeeSearchModal
                isOpen={isSearchModalOpen}
                onClose={() => setIsSearchModalOpen(false)}
                employees={employees}
                onSelectEmployee={(empId) => {
                    setHistoryEmployeeId(empId);
                    setIsSearchModalOpen(false);
                }}
                initialQuery={searchInitialQuery}
            />

            {/* Overlay de gravação vinda do AllocationModal. z-[90]: acima do modal
                (z-50) e abaixo do ConfirmProvider (z-[100]), para que a pergunta de
                7º dia/interstício apareça por cima durante a gravação. */}
            {salvandoCelula && (
                <div className="fixed inset-0 z-[90] bg-black/30 flex items-center justify-center p-4" role="status" aria-live="polite">
                    <div className="bg-white rounded-xl shadow-xl px-6 py-4 flex items-center gap-3 text-slate-700 font-bold text-sm">
                        <Loader2 size={20} className="animate-spin text-blue-600" />
                        <span>{salvandoCelula}</span>
                    </div>
                </div>
            )}

            {/* Overlay de Progresso de Alocação Mensal */}
            {
                isAllocatingMonth && (
                    <div className="absolute inset-0 z-[100] bg-white/80 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center animate-in fade-in duration-300">
                        <div className="w-16 h-16 bg-blue-600 rounded-2xl flex items-center justify-center shadow-xl mb-6 animate-bounce">
                            <CalendarRange size={32} className="text-white" />
                        </div>
                        <h3 className="text-xl font-black text-slate-800 mb-2">Inicializando Mês</h3>
                        <p className="text-slate-600 mb-8 max-w-md text-sm">
                            Estamos montando a melhor escala para o setor, respeitando as competências e regras legais. Aguarde um momento...
                        </p>

                        {monthAllocationProgress && (
                            <div className="w-full max-w-xs bg-slate-200 rounded-full h-3 mb-2 overflow-hidden shadow-inner">
                                <div
                                    className="bg-blue-600 h-full transition-all duration-300 ease-out"
                                    style={{ width: `${(monthAllocationProgress.current / monthAllocationProgress.total) * 100}%` }}
                                />
                            </div>
                        )}
                        <div className="flex items-center gap-2 text-blue-600 font-bold text-xs uppercase tracking-wider">
                            <Loader2 size={16} className="animate-spin" />
                            <span>Processando Dia {monthAllocationProgress?.current} de {monthAllocationProgress?.total}...</span>
                        </div>
                    </div>
                )
            }
            {trocaAdmTarget && (
                <TrocaPostoAdmModal
                    employee={trocaAdmTarget.emp}
                    adminStations={adminStations}
                    sectorId={sectorId}
                    initialDate={trocaAdmTarget.date}
                    editingRecord={trocaAdmTarget.editingRecord}
                    onClose={() => setTrocaAdmTarget(null)}
                    onSave={(updatedEmployee) => {
                        onUpdateEmployees(employees.map(e => e.id === updatedEmployee.id ? updatedEmployee : e));
                        setTrocaAdmTarget(null);
                    }}
                />
            )}

            {/* Modal de Feedback */}
            <FeedbackModal
                isOpen={showFeedbackModal}
                onClose={() => setShowFeedbackModal(false)}
                currentUser={currentUser}
                sectorId={sectorId}
                sectorName={currentSector?.name || ''}
                mode="manual"
            />

            {/* Modal de Visualização de Feedbacks (Admin) */}
            {isAdminUser && (
                <FeedbackAdminModal
                    isOpen={showFeedbackAdminModal}
                    onClose={() => {
                        setShowFeedbackAdminModal(false);
                        feedbackService.getUnreadCount().then(setUnreadFeedbackCount);
                    }}
                />
            )}
            {/* Modal de Propaganda de Reforço */}
            {propagandaTarget && (
                <ReinforcementPropagandaModal
                    isOpen={true}
                    onClose={() => setPropagandaTarget(null)}
                    date={propagandaTarget.date}
                    shift={propagandaTarget.shift}
                    shiftGroups={shiftGroups}
                    workStations={workStations}
                    employees={employees}
                    allocations={allocations}
                    absenceTypes={absenceTypes}
                    vacancyStations={propagandaTarget.vacancyStations}
                    usefulSkills={propagandaTarget.usefulSkills}
                    scheduledGroup={propagandaTarget.scheduledGroup}
                    reinforcementGroup={propagandaTarget.reinforcementGroup}
                    isReleased={propagandaTarget.isReleased}
                    sectorName={currentSector?.name}
                    sectorId={sectorId}
                />
            )}

            <MonthlyOverviewModal
                isOpen={showMonthlyOverviewModal}
                onClose={() => setShowMonthlyOverviewModal(false)}
                initialDate={startDate}
                employees={employees}
                allocations={allocations}
                workStations={workStations}
                shiftCycles={shiftCycles}
                workStationConfigs={workStationConfigs}
                sectorId={sectorId}
            />
        </div >
    );
});

export default DailySchedule;
