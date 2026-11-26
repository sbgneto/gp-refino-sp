


import { modoCandidatura } from '../utils/candidaturaReforco';
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
    WorkStation, WorkStationWithConfig, ShiftGroupConfig, ShiftConfig, AbsenceType, AssignmentType,
    VacationScoreRule, ShiftCycle, GeneralSettings, Employee, EmployeeRecord, DailyAllocation, StopAllocation, User, UserRole, Sector, SectorUser, WorkStationConfig, ReinforcementJustification, ImportAnalysis
} from '../types';
import { slugify } from '../utils/stringUtils';
import { getDaysInMonth, getTodayLocal, toLocalISOString } from '../utils/dateUtils';
import { aceitarRegistrosSemExcecao, ContextoDeRegistros, excecoesDaImportacao } from '../utils/laborCompliance';
import { carimbarRegistrosNovos, confirmarExcecoesDaImportacao } from '../utils/laborComplianceConfirm';
import { SYSTEM_IDS, getSectorSystemIds } from '../data';
import {
    Settings, Monitor, Users, Clock, CalendarOff,
    Plane, CalendarRange, Sliders, Plus, Trash2, Edit2, Save, X, Shield, Check, Database, FileDown, FileUp, Loader2, UserCog, AlertCircle, UserCheck, Ban, ArrowUp, ArrowDown, AlertTriangle, Eye, History, Calendar, Menu, ShieldCheck, CheckCircle, MessageSquare, Search, BookOpen, Upload, PlugZap, Pause, Play
} from 'lucide-react';
import { hasPermission, Permission, getDefaultRolePermissions } from '../utils/permissions';
import { downloadEmployeeTemplate, parseEmployeesFromExcel, downloadEventTemplate, parseEventsFromExcel, downloadKnowledgeMatrixTemplate, parseKnowledgeMatrixFromExcel, parseSapVacationsFromExcel, downloadSapVacationTemplate, SapVacationRow } from '../utils/excelImport';
import { supabase } from '../supabase';
import { useConfirm } from './ConfirmProvider';
import { useToast } from './ToastProvider';
import WorkstationConfigManager from './WorkstationConfigManager';
import ShiftCycleManager from './ShiftCycleManager';
import { permissionsService, RolePermissionMatrix } from '../services/PermissionsService';
import { logger } from '../utils/logger';
import { useQueryClient } from '@tanstack/react-query';
import { auditService } from '../services/AuditService';
import { SECTOR_APPS, appHabilitado } from '../utils/sectorApps';
import { MesAlvo, mesAlvo, proximaVirada } from '../utils/inicializacaoMensal';

const ROLE_RANK: Record<string, number> = {
    [UserRole.ADMIN]: 1,
    [UserRole.GERENTE]: 2,
    [UserRole.COORDENADOR]: 3,
    [UserRole.SUPERVISOR]: 4,
    [UserRole.FACILITADOR]: 5,
    [UserRole.EMPREGADO]: 6,
};

export type SettingsTab = 'WORK' | 'ADMIN' | 'GROUPS' | 'SHIFTS' | 'ABSENCES' | 'ASSIGNMENTS' | 'RULES' | 'CYCLE' | 'GENERAL' | 'IMPORT' | 'USERS' | 'MEMBERS' | 'PERMISSIONS' | 'REINFORCEMENTS';

interface SettingsViewProps {
    employees: Employee[];
    onUpdateEmployees: (employees: Employee[]) => Promise<void> | void; // Permitir assíncrono
    /** Janela da escala: a importação de registros confere 7º dia / interstício sobre ela. */
    allocations: DailyAllocation[];
    stopAllocations: StopAllocation[];
    workStations: WorkStationWithConfig[];
    onUpdateWorkStations: (items: WorkStation[]) => void;
    adminStations: WorkStationWithConfig[];
    onUpdateAdminStations: (items: WorkStation[]) => void;
    shiftGroups: ShiftGroupConfig[];
    onUpdateShiftGroups: (items: ShiftGroupConfig[]) => void;
    shifts: ShiftConfig[];
    onUpdateShifts: (items: ShiftConfig[]) => void;
    absenceTypes: AbsenceType[];
    onUpdateAbsenceTypes: (items: AbsenceType[]) => void;
    assignmentTypes: AssignmentType[];
    onUpdateAssignmentTypes: (items: AssignmentType[]) => void;
    vacationRules: VacationScoreRule[];
    onUpdateVacationRules: (items: VacationScoreRule[]) => void;
    shiftCycles: ShiftCycle[];
    onUpdateShiftCycle: (cycles: ShiftCycle[], endDateToClear?: string) => void;
    generalSettings: GeneralSettings;
    onUpdateGeneralSettings: (settings: GeneralSettings) => void;
    // Gestão de Setor
    currentSector: Sector;
    onUpdateSector: (sector: Sector) => void;
    onDeleteSector: () => void; // NOVA PROPRIEDADE
    /** Gera o arquivo de migração para o app offline de Pessoal (só leitura). */
    onExportarOffline?: () => void | Promise<void>;
    /** Aplica no banco o "resultado" editado no app offline (reconciliação). */
    onAplicarResultadoOffline?: (file: File) => void | Promise<void>;
    /** Setor em modo offline (app online somente-leitura). */
    onlinePausado?: boolean;
    /** Pausa/retoma a edição online do setor. */
    onAlternarPausa?: (pausar: boolean) => void | Promise<void>;
    // Props de Autenticação
    currentUser: SectorUser;
    users: SectorUser[];
    onUpdateUsers: (users: SectorUser[]) => void;
    initialTab?: SettingsTab;
    onConfigurationChanged?: () => void; // Callback quando configuração de postos muda
    isOnline?: boolean;
    /** Abas a ocultar (ex.: app offline/SharePoint não tem Membros/Setor/Importação online). */
    hiddenTabs?: SettingsTab[];
}

const COLOR_OPTIONS = [
    { label: 'Cinza', value: 'bg-slate-400' },
    { label: 'Cinza Escuro', value: 'bg-slate-600' },
    { label: 'Marrom Claro', value: 'bg-stone-500' },
    { label: 'Marrom', value: 'bg-stone-600' },
    { label: 'Café', value: 'bg-stone-800' },
    { label: 'Vermelho Claro', value: 'bg-red-300' },
    { label: 'Vermelho', value: 'bg-red-500' },
    { label: 'Vermelho Escuro', value: 'bg-red-700' },
    { label: 'Vinho', value: 'bg-red-900' },
    { label: 'Laranja Claro', value: 'bg-orange-300' },
    { label: 'Laranja', value: 'bg-orange-500' },
    { label: 'Laranja Escuro', value: 'bg-orange-700' },
    { label: 'Amarelo Creme', value: 'bg-yellow-200' },
    { label: 'Amarelo', value: 'bg-yellow-300' },
    { label: 'Ouro', value: 'bg-yellow-500' },
    { label: 'Âmbar', value: 'bg-amber-400' },
    { label: 'Âmbar Escuro', value: 'bg-amber-700' },
    { label: 'Lima', value: 'bg-lime-400' },
    { label: 'Verde Claro', value: 'bg-green-300' },
    { label: 'Verde', value: 'bg-green-500' },
    { label: 'Verde Escuro', value: 'bg-green-700' },
    { label: 'Verde Oliva', value: 'bg-green-800' },
    { label: 'Esmeralda', value: 'bg-emerald-400' },
    { label: 'Esmeralda Escuro', value: 'bg-emerald-600' },
    { label: 'Ciano Claro', value: 'bg-cyan-300' },
    { label: 'Ciano', value: 'bg-cyan-500' },
    { label: 'Azul Céu', value: 'bg-sky-400' },
    { label: 'Azul Claro', value: 'bg-blue-300' },
    { label: 'Azul', value: 'bg-blue-500' },
    { label: 'Azul Escuro', value: 'bg-blue-700' },
    { label: 'Índigo Claro', value: 'bg-indigo-300' },
    { label: 'Índigo', value: 'bg-indigo-500' },
    { label: 'Violeta', value: 'bg-violet-400' },
    { label: 'Roxo', value: 'bg-purple-400' },
    { label: 'Roxo Escuro', value: 'bg-purple-600' },
    { label: 'Fúcsia', value: 'bg-fuchsia-300' },
    { label: 'Rosa', value: 'bg-pink-300' },
    { label: 'Rosa Choque', value: 'bg-pink-500' },
    { label: 'Rosa Escuro', value: 'bg-pink-700' },
    { label: 'Rose', value: 'bg-rose-400' },
];

const PERMISSION_DESCRIPTIONS: Record<string, string> = {
    FULL_ACCESS: 'Acesso total a todas as funcionalidades do setor sem restrições.',
    MANAGE_SECTOR_SETTINGS: 'Modificar configurações gerais do setor, como regras operacionais e parâmetros.',
    MANAGE_EMPLOYEES_SENSITIVE: 'Acessar e modificar informações sensíveis dos funcionários (dados pessoais, histórico).',
    MANAGE_EMPLOYEES_LIFECYCLE: 'Criar e inativar/ativar funcionários no setor.',
    MANAGE_EMPLOYEES_RECORDS: 'Lançar e gerenciar registros de funcionários (férias, PHT, faltas).',
    VIEW_EMPLOYEES: 'Visualizar informações e perfis dos funcionários.',
    MANAGE_SECTOR_MEMBERS: 'Aprovar e bloquear acesso de usuários do sistema no setor.',
    MANAGE_ROLE_DELEGATIONS: 'Delegar permissões de uma função (ex: Gerente) temporariamente para outro membro.',
    MANAGE_SCHEDULE: 'Alterar alocações de funcionários nos postos de trabalho.',
    VIEW_SCHEDULE: 'Visualizar as escalas e alocações sem permissão de alteração.',
    AUTHORIZE_LABOR_EXCEPTIONS: 'Autorizar alocação que gera 7º dia consecutivo de trabalho, interstício menor que 11h entre jornadas (dobra) e reforço acima do limite mensal de horas extras. A autorização fica gravada na alocação; sem ela, a alocação de 7º dia ou de interstício é descartada ao salvar.',
    VIEW_LABOR_COMPLIANCE: 'Visualizar a tela de Conformidade Trabalhista: ocorrências de 7º dia consecutivo, interstício menor que 11h e horas extras acima do limite mensal.',
    VIEW_STATISTICS: 'Visualizar o painel de estatísticas e análises do setor.',
    MANAGE_CLOSED_RECORDS: 'Editar ou excluir registros encerrados (passado).',
    VIEW_CHECKLIST: 'Visualizar checklists realizados.',
    MANAGE_CHECKLIST: 'Criar, editar e gerenciar modelos de checklist.',
    VIEW_INSPECTION: 'Visualizar resultados de inspeções.',
    VIEW_AMOSTRAS: 'Visualizar cronograma de amostragem e imprimir etiquetas.',
    MANAGE_AMOSTRAS: 'Cadastrar produtos, TAGs e programar horários de amostragem.',
    MANAGE_HALF_PERIOD_RECORDS: 'Inserir registros, remover reforços e inserir ausências em datas dentro da metade do período de liberação automática de reforço.',
    VIEW_DRAFT: 'Visualizar e utilizar a tela de Draft (Matriz de Operadores).',
    VIEW_PROFICIENCY_MAP: 'Visualizar o Mapa de Proficiência (níveis VB, VE, VO, VS e VP por posto, instrutores e situação da revisão anual) e exportá-lo para Excel.',
    EDIT_PROFICIENCY: 'Avaliar o nível de proficiência dos empregados em cada posto e habilitá-los como Instrutor de TLT. Chegar a VO habilita a operar o posto; cair para VB/VE encerra o conhecimento.',
    MANAGE_PROFICIENCY_HISTORY: 'Editar e excluir avaliações já gravadas no histórico de proficiência (inclusive as da conversão automática). Cada alteração fica registrada no log de auditoria com o valor anterior.',
    MANAGE_FIXED_POSITION: 'Associar um posto fixo prioritário a um empregado (registro POSIÇÃO FIXA).',
    VIEW_PUSH_NOTIFICATIONS: 'Visualizar a Central de Notificações Push: quem está apto a receber, dispositivos cadastrados, histórico de envios e análises.',
    MANAGE_PUSH_NOTIFICATIONS: 'Compor e disparar notificações push para membros do setor e remover assinaturas inválidas. Uma notificação já enviada não pode ser apagada.',
};

interface SapVacationConflict {
    incoming: SapVacationRow;
    existingId: string;
    existingStart: string;
    existingEnd: string;
    employeeId: string;
    employeeName: string;
    action: 'keep' | 'replace';
}
interface SapVacationPreview {
    toImport: { row: SapVacationRow; employeeId: string }[];
    duplicates: { row: SapVacationRow; employeeName: string }[];
    conflicts: SapVacationConflict[];
    notFound: SapVacationRow[];
    allRows: SapVacationRow[];
}

const SettingsView: React.FC<SettingsViewProps> = ({
    employees, onUpdateEmployees,
    allocations, stopAllocations,
    workStations, onUpdateWorkStations,
    adminStations, onUpdateAdminStations,
    shiftGroups, onUpdateShiftGroups,
    shifts, onUpdateShifts,
    absenceTypes, onUpdateAbsenceTypes,
    assignmentTypes, onUpdateAssignmentTypes,
    vacationRules, onUpdateVacationRules,
    shiftCycles, onUpdateShiftCycle,
    generalSettings, onUpdateGeneralSettings,
    currentSector, onUpdateSector, onDeleteSector, onExportarOffline, onAplicarResultadoOffline,
    onlinePausado, onAlternarPausa,
    currentUser, users, onUpdateUsers,
    initialTab,
    onConfigurationChanged,
    isOnline = true,
    hiddenTabs = []
}) => {
    const confirm = useConfirm();
    const { param1: tab, sectorSlug } = useParams<{ param1: string; sectorSlug: string }>();
    const navigate = useNavigate();
    const toast = useToast();
    const isAdmin = currentUser.role === UserRole.ADMIN;

    const queryClient = useQueryClient();

    const TAB_MAP: Record<string, SettingsTab> = {
        'postos': 'WORK',
        'adm': 'ADMIN',
        'ciclos': 'CYCLE',
        'ausencias': 'ABSENCES',
        'atribuicoes': 'ASSIGNMENTS',
        'regras-ferias': 'RULES',
        'reforcos': 'REINFORCEMENTS',
        'permissoes': 'PERMISSIONS',
        'importacao': 'IMPORT',
        'membros': 'MEMBERS',
        'setor': 'USERS',
        'geral': 'GENERAL'
    };

    const REVERSE_TAB_MAP: Record<string, string> = Object.entries(TAB_MAP).reduce((acc, [slug, id]) => {
        acc[id] = slug;
        return acc;
    }, {} as Record<string, string>);

    const activeTab = useMemo(() => {
        const resolvida = (tab && TAB_MAP[tab] ? TAB_MAP[tab] : (initialTab || 'WORK')) as SettingsTab;
        // Aba oculta (ex.: Membros no app offline) nunca fica ativa.
        return hiddenTabs.includes(resolvida) ? 'WORK' : resolvida;
    }, [tab, initialTab, hiddenTabs]);

    const setActiveTab = (newTab: SettingsTab) => {
        const slug = REVERSE_TAB_MAP[newTab] || 'postos';
        navigate(`/${slugify(currentSector.name)}/configuracoes/${slug}`);
    };

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [modalMode, setModalMode] = useState<'ADD' | 'EDIT'>('ADD');
    const [formData, setFormData] = useState<any>({});
    const [isEditingGeneralRule, setIsEditingGeneralRule] = useState(false);
    const [managerActiveTab, setManagerActiveTab] = useState<'CICLOS' | 'GRUPOS' | 'TURNOS'>('CICLOS');

    // Permissões dinâmicas
    const [permissionMatrix, setPermissionMatrix] = useState<Record<UserRole, Set<Permission>>>(() => {
        const defaults = getDefaultRolePermissions();
        const entries = Object.entries(defaults).map(([role, perms]) => [role, new Set(perms)]);
        return Object.fromEntries(entries) as Record<UserRole, Set<Permission>>;
    });
    const [isLoadingPermissions, setIsLoadingPermissions] = useState(false);
    const [isSavingPermissions, setIsSavingPermissions] = useState(false);
    /**
     * Perfis que ainda não têm linha em `permissions_config` neste setor.
     *
     * A tela desenha as caixas do padrão do código para eles, mas o servidor
     * NEGA permissão sem linha gravada (`has_sector_permission`). Sem este aviso
     * a matriz mente: aparece marcada e o app não abre para quem tem o perfil.
     */
    const [rolesSemMatrizGravada, setRolesSemMatrizGravada] = useState<UserRole[]>([]);

    // Ref para rastrear se foi um save local para evitar toast duplicado do realtime
    const localSaveTimestampRef = useRef<number>(0);

    // Estado para modal de configurações versionadas de postos
    const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
    const [selectedStationForConfig, setSelectedStationForConfig] = useState<WorkStation | null>(null);

    // Estado para Justificativas de Reforço
    const [reinforcementJustifications, setReinforcementJustifications] = useState<ReinforcementJustification[]>([]);
    const [isLoadingJustifications, setIsLoadingJustifications] = useState(false);

    // Estado para edição de setor
    const [sectorFormData, setSectorFormData] = useState<Sector>(currentSector);
    const [isDeleteSectorModalOpen, setIsDeleteSectorModalOpen] = useState(false); // Novo estado para modal de exclusão
    const [isSidebarOpen, setIsSidebarOpen] = useState(false); // Mobile Sidebar State

    // Ref para carregar o endereço uma única vez por setor (quando o empregado
    // SYSTEM estiver disponível), sem sobrescrever o que o usuário está editando.
    const addressLoadedForSectorRef = useRef<string | null>(null);

    // (Re)inicializa o formulário APENAS quando troca de setor. Não pode depender
    // de `employees`: essa lista muda de referência a todo momento (realtime,
    // invalidação de cache), e resetar aqui descartava o texto que o usuário
    // acabou de digitar (ex.: descrição do setor não "salvava").
    useEffect(() => {
        setSectorFormData(currentSector);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentSector.id]);

    const sortedUsers = useMemo(() => {
        const orderMap: Record<string, number> = {
            [UserRole.ADMIN]: 1,
            [UserRole.GERENTE]: 2,
            [UserRole.COORDENADOR]: 3,
            [UserRole.SUPERVISOR]: 4,
            [UserRole.FACILITADOR]: 5,
            [UserRole.EMPREGADO]: 6,
        };

        return [...users].sort((a, b) => {
            // Solicitações pendentes sempre no topo — é o que o gerente precisa agir primeiro
            const pendingA = a.sectorStatus === 'PENDING' ? 0 : 1;
            const pendingB = b.sectorStatus === 'PENDING' ? 0 : 1;
            if (pendingA !== pendingB) {
                return pendingA - pendingB;
            }

            const orderA = orderMap[a.role] || 99;
            const orderB = orderMap[b.role] || 99;

            if (orderA !== orderB) {
                return orderA - orderB;
            }

            return (a.name || '').localeCompare(b.name || '');
        });
    }, [users]);

    const memberStats = useMemo(() => {
        const activeEmployees = employees.filter(e => e.status === 'ACTIVE' && e.id !== SYSTEM_IDS.EMPLOYEE_SYSTEM);
        const totalEmployees = activeEmployees.length;
        const linkedUserIds = new Set(users.map(u => u.employeeId).filter(Boolean));
        const linkedEmployeesCount = activeEmployees.filter(e => linkedUserIds.has(e.id)).length;
        const pendingApprovals = users.filter(u => u.sectorStatus === 'PENDING').length;

        return {
            totalEmployees,
            linkedEmployeesCount,
            unlinkedEmployeesCount: totalEmployees - linkedEmployeesCount,
            pendingApprovals,
            linkPercentage: totalEmployees > 0 ? Math.round((linkedEmployeesCount / totalEmployees) * 100) : 0
        };
    }, [employees, users]);

    useEffect(() => {
        const loadJustifications = async () => {
            setIsLoadingJustifications(true);
            try {
                const { data, error } = await supabase
                    .from('reinforcement_justifications')
                    .select('*')
                    .eq('sector_id', currentSector.id)
                    .order('reason');
                if (error) throw error;
                setReinforcementJustifications(data || []);
            } catch (error) {
                console.error(error);
                toast.error('Erro ao carregar justificativas.');
            } finally {
                setIsLoadingJustifications(false);
            }
        };
        if (activeTab === 'REINFORCEMENTS') {
            loadJustifications();
        }
    }, [activeTab, currentSector.id]);

    useEffect(() => {
        const loadPermissions = async () => {
            setIsLoadingPermissions(true);
            try {
                const { matrix, rolesSemLinha } = await permissionsService.fetchPermissionsForSector(currentSector.id);
                const asSet = Object.fromEntries(
                    Object.entries(matrix).map(([role, perms]) => [role, new Set(perms)])
                ) as Record<UserRole, Set<Permission>>;
                setPermissionMatrix(asSet);
                setRolesSemMatrizGravada(rolesSemLinha);
            } catch (error) {
                console.error(error);
                toast.error('Não foi possível carregar as permissões. Usando padrão.');
                const defaults = getDefaultRolePermissions();
                const asSet = Object.fromEntries(
                    Object.entries(defaults).map(([role, perms]) => [role, new Set(perms)])
                ) as Record<UserRole, Set<Permission>>;
                setPermissionMatrix(asSet);
                // A leitura falhou: nada do que está na tela veio do banco.
                setRolesSemMatrizGravada(Object.keys(defaults) as UserRole[]);
            } finally {
                setIsLoadingPermissions(false);
            }
        };
        loadPermissions();
    }, [currentSector.id, toast]);

    // Listener Realtime para atualizar permissões quando outro admin fizer alterações
    useEffect(() => {
        if (!isOnline) return;

        const permissionsChannel = supabase.channel(`permissions-settings-${currentSector.id}`)
            .on('postgres_changes', {
                event: '*',
                schema: 'public',
                table: 'permissions_config',
                filter: `sector_id=eq.${currentSector.id}`
            }, async (payload) => {
                // Ignorar eventos que chegam muito perto do save local (< 2 segundos)
                // para evitar duplicação de toasts
                const timeSinceSave = Date.now() - localSaveTimestampRef.current;
                if (timeSinceSave < 2000) {
                    return;
                }

                try {
                    const { matrix, rolesSemLinha } = await permissionsService.fetchPermissionsForSector(currentSector.id);
                    const asSet = Object.fromEntries(
                        Object.entries(matrix).map(([role, perms]) => [role, new Set(perms)])
                    ) as Record<UserRole, Set<Permission>>;
                    setPermissionMatrix(asSet);
                    setRolesSemMatrizGravada(rolesSemLinha);

                    toast.info('As permissões foram atualizadas por outro administrador.');
                } catch (error) {
                    console.error('[SETTINGS] Erro ao recarregar permissões:', error);
                }
            })
            .subscribe();

        return () => {
            supabase.removeChannel(permissionsChannel);
        };
    }, [currentSector.id, isSavingPermissions, toast, isOnline]);

    // ESTADOS DE IMPORTAÇÃO
    // Registros
    const [isImportingRecords, setIsImportingRecords] = useState(false);
    const [importResultRecords, setImportResultRecords] = useState<{ success: number, errors: string[] } | null>(null);
    const [analysisResult, setAnalysisResult] = useState<ImportAnalysis | null>(null);
    const [isAnalyzingRecords, setIsAnalyzingRecords] = useState(false);
    const [pendingImportFile, setPendingImportFile] = useState<File | null>(null);
    const importRecordInputRef = useRef<HTMLInputElement>(null);



    // Estado de Importação de Funcionários
    const [isImportingEmployees, setIsImportingEmployees] = useState(false);
    const [importResultEmployees, setImportResultEmployees] = useState<{ success: number, skipped: number, error?: string } | null>(null);
    const importEmployeeInputRef = useRef<HTMLInputElement>(null);

    // Estado de Importação de Conhecimentos (Matriz)
    const [isImportingKnowledge, setIsImportingKnowledge] = useState(false);
    const [importResultKnowledge, setImportResultKnowledge] = useState<{ success: number; updated: number; errors: string[] } | null>(null);
    const importKnowledgeInputRef = useRef<HTMLInputElement>(null);

    // Estado de Importação de Férias (SAP)
    const [isImportingVacations, setIsImportingVacations] = useState(false);
    const importVacationInputRef = useRef<HTMLInputElement>(null);
    const [sapVacationPreview, setSapVacationPreview] = useState<SapVacationPreview | null>(null);

    const canManageSettings = isAdmin || currentUser.role === UserRole.GERENTE;
    const canManageMembers = canManageSettings || hasPermission(currentUser.role, Permission.MANAGE_SECTOR_MEMBERS, currentSector.id);

    const currentTabCanEdit = useMemo(() => {
        if (isAdmin) return true;
        if (activeTab === 'MEMBERS') return canManageMembers;
        return canManageSettings;
    }, [isAdmin, activeTab, canManageMembers, canManageSettings]);

    const sortedAbsenceTypes = useMemo(() => {
        return [...absenceTypes].sort((a, b) => {
            const rankA = ROLE_RANK[a.creationRole] || 999;
            const rankB = ROLE_RANK[b.creationRole] || 999;
            if (rankA !== rankB) return rankA - rankB;
            return a.name.localeCompare(b.name, 'pt-BR');
        });
    }, [absenceTypes]);

    const togglePermission = (role: UserRole, permission: Permission) => {
        if (!canManageSettings) return;
        if (role === UserRole.ADMIN && permission === Permission.FULL_ACCESS) return; // Evita retirar acesso total
        setPermissionMatrix(prev => {
            const next = { ...prev } as Record<UserRole, Set<Permission>>;
            const current = new Set(next[role] || []);
            if (current.has(permission)) {
                current.delete(permission);
            } else {
                current.add(permission);
            }
            // Garante FULL_ACCESS para admin caso tenha sido removido por outra interação
            if (role === UserRole.ADMIN) current.add(Permission.FULL_ACCESS);
            next[role] = current;
            return next;
        });
    };

    const handleSavePermissions = async () => {
        setIsSavingPermissions(true);
        localSaveTimestampRef.current = Date.now(); // Registrar timestamp do save local
        try {
            const asArray = Object.fromEntries(
                Object.entries(permissionMatrix).map(([role, perms]) => [role, Array.from(perms)])
            ) as RolePermissionMatrix;
            const saved = await permissionsService.savePermissionsForSector(currentSector.id, asArray);
            const asSet = Object.fromEntries(
                Object.entries(saved).map(([role, perms]) => [role, new Set(perms)])
            ) as Record<UserRole, Set<Permission>>;
            setPermissionMatrix(asSet);
            // `savePermissionsForSector` faz upsert de TODOS os perfis, então
            // depois daqui não sobra perfil sem linha gravada.
            setRolesSemMatrizGravada([]);
            toast.success('Permissões salvas.');
        } catch (error) {
            console.error(error);
            toast.error('Erro ao salvar permissões.');
        } finally {
            setIsSavingPermissions(false);
        }
    };

    // --- HANDLERS ---

    const openModal = (item: any = {}, mode: 'ADD' | 'EDIT' = 'ADD', isGeneralRule = false) => {
        // Data de início padrão para hoje para novos itens se não estiver presente
        const today = toLocalISOString(new Date());
        const initialData = { ...item };
        if (mode === 'ADD' && !initialData.startDate) {
            initialData.startDate = today;
        }

        // Valores padrão para Regras de Férias
        if (activeTab === 'RULES' && !isGeneralRule) {
            Object.assign(initialData, {
                description: initialData.description || '',
                startDay: initialData.startDay ?? 1,
                startMonth: initialData.startMonth ?? 1,
                endDay: initialData.endDay ?? 31,
                endMonth: initialData.endMonth ?? 12,
                factor: initialData.factor ?? 1,
                sectorId: currentSector.id
            });
        }
        if (activeTab === 'RULES' && isGeneralRule) {
            initialData.factor = initialData.factor ?? generalSettings.rankingDefaultScore ?? 1;
        }

        setFormData(initialData);
        setModalMode(mode);
        setIsEditingGeneralRule(isGeneralRule);
        setIsModalOpen(true);
    };

    // Trava contra clique duplo: o modal fica aberto durante a gravação, e a
    // checagem de duplicado das justificativas olha o estado de antes dela —
    // um segundo clique inseria a mesma justificativa outra vez.
    const salvandoModalRef = useRef(false);
    const [salvandoModal, setSalvandoModal] = useState(false);
    const handleSave = async () => {
        if (salvandoModalRef.current) return;
        salvandoModalRef.current = true;
        setSalvandoModal(true);
        try {
            await salvarModal();
        } finally {
            salvandoModalRef.current = false;
            setSalvandoModal(false);
        }
    };

    const salvarModal = async () => {
        try {
            if (activeTab === 'WORK') {
                const sanitizedName = (formData.name || '').toUpperCase().substring(0, 20);
                const sanitizedFormData = { ...formData, name: sanitizedName };

                // Validação de unicidade de nome
                const isDuplicate = [...workStations, ...adminStations].some(s =>
                    s.id !== sanitizedFormData.id &&
                    s.name.toUpperCase() === sanitizedName
                );
                if (isDuplicate) {
                    toast.error(`Já existe um posto com o nome "${sanitizedName}".`);
                    return;
                }

                let newStation: WorkStation | null = null;
                const updated = modalMode === 'ADD'
                    ? (() => {
                        newStation = { ...sanitizedFormData, id: crypto.randomUUID(), sectorId: currentSector.id };
                        return [...workStations, newStation];
                    })()
                    : workStations.map(i => i.id === sanitizedFormData.id ? sanitizedFormData : i);
                onUpdateWorkStations(updated);


            } else if (activeTab === 'ADMIN') {
                const sanitizedName = (formData.name || '').toUpperCase().substring(0, 20);
                const sanitizedFormData = { ...formData, name: sanitizedName };

                // Validação de unicidade de nome
                const isDuplicate = [...workStations, ...adminStations].some(s =>
                    s.id !== sanitizedFormData.id &&
                    s.name.toUpperCase() === sanitizedName
                );
                if (isDuplicate) {
                    toast.error(`Já existe um posto com o nome "${sanitizedName}".`);
                    return;
                }

                let newStation: WorkStation | null = null;
                const updated = modalMode === 'ADD'
                    ? (() => {
                        newStation = { ...sanitizedFormData, id: crypto.randomUUID(), sectorId: currentSector.id, type: 'ADMIN' };
                        return [...adminStations, newStation];
                    })()
                    : adminStations.map(i => i.id === sanitizedFormData.id ? sanitizedFormData : i);
                onUpdateAdminStations(updated);


            } else if (activeTab === 'GROUPS') {
                const newId = formData.code || crypto.randomUUID(); // id = code

                // Validação de unicidade
                const isDuplicate = shiftGroups.some(g => g.id !== formData.id && g.code.toUpperCase() === formData.code.toUpperCase());
                if (isDuplicate) {
                    toast.error(`Já existe um grupo com o código "${formData.code}".`);
                    return;
                }

                const updated = modalMode === 'ADD'
                    ? [...shiftGroups, { ...formData, id: newId }]
                    : shiftGroups.map(i => i.id === formData.id ? { ...formData, id: formData.code } : i);
                onUpdateShiftGroups(updated);
            } else if (activeTab === 'SHIFTS') {
                const newId = formData.name || crypto.randomUUID(); // id = name

                // Validação de unicidade
                const isDuplicate = shifts.some(s => s.id !== formData.id && s.name.toUpperCase() === formData.name.toUpperCase());
                if (isDuplicate) {
                    toast.error(`Já existe um turno com o nome "${formData.name}".`);
                    return;
                }

                const updated = modalMode === 'ADD'
                    ? [...shifts, { ...formData, id: newId }]
                    : shifts.map(i => i.id === formData.id ? { ...formData, id: formData.name } : i);
                onUpdateShifts(updated);
            } else if (activeTab === 'ABSENCES') {
                const sanitizedName = (formData.name || '').toUpperCase().trim();

                // Validação de unicidade
                const isDuplicate = absenceTypes.some(a =>
                    a.id !== formData.id &&
                    a.name.toUpperCase().trim() === sanitizedName
                );
                if (isDuplicate) {
                    toast.error(`Já existe uma ausência com o nome "${sanitizedName}".`);
                    return;
                }

                const sanitized = {
                    ...formData,
                    name: sanitizedName,
                    creationRole: formData.creationRole || 'GERENTE',
                    sectorId: currentSector.id
                };
                const updated = modalMode === 'ADD'
                    ? [...absenceTypes, { ...sanitized, id: crypto.randomUUID() }]
                    : absenceTypes.map(i => i.id === formData.id ? sanitized : i);
                onUpdateAbsenceTypes(updated);
            } else if (activeTab === 'ASSIGNMENTS') {
                const sanitizedName = (formData.name || '').toUpperCase().trim();

                // Validação de unicidade
                const isDuplicate = assignmentTypes.some(a =>
                    a.id !== formData.id &&
                    a.name.toUpperCase().trim() === sanitizedName
                );
                if (isDuplicate) {
                    toast.error(`Já existe um tipo de atribuição com o nome "${sanitizedName}".`);
                    return;
                }

                const sanitized = {
                    ...formData,
                    name: sanitizedName,
                    creationRole: formData.creationRole || 'GERENTE',
                    sectorId: currentSector.id
                };
                const updated = modalMode === 'ADD'
                    ? [...assignmentTypes, { ...sanitized, id: crypto.randomUUID() }]
                    : assignmentTypes.map(i => i.id === formData.id ? sanitized : i);
                onUpdateAssignmentTypes(updated);
            } else if (activeTab === 'RULES') {
                if (isEditingGeneralRule) {
                    onUpdateGeneralSettings({ ...generalSettings, rankingDefaultScore: formData.factor });
                } else {
                    const normalizedRule: VacationScoreRule = {
                        id: modalMode === 'ADD' ? crypto.randomUUID() : formData.id,
                        sectorId: currentSector.id,
                        description: formData.description || '',
                        startDay: parseInt(formData.startDay ?? 1, 10),
                        startMonth: parseInt(formData.startMonth ?? 1, 10),
                        endDay: parseInt(formData.endDay ?? 31, 10),
                        endMonth: parseInt(formData.endMonth ?? 12, 10),
                        factor: parseFloat(formData.factor ?? 1)
                    };

                    const updated = modalMode === 'ADD'
                        ? [...vacationRules, normalizedRule]
                        : vacationRules.map(i => i.id === normalizedRule.id ? normalizedRule : i);
                    onUpdateVacationRules(updated);
                }
            } else if (activeTab === 'USERS' || activeTab === 'MEMBERS') {
                const role = formData.role || UserRole.EMPREGADO;
                const employeeId = formData.employeeId || null;

                // Validar que o funcionário não está vinculado a outro usuário
                if (employeeId) {
                    const otherUserWithEmployee = users.find(
                        u => u.id !== formData.id && u.employeeId === employeeId
                    );
                    if (otherUserWithEmployee) {
                        toast.error('Este funcionário já está vinculado a outro usuário.');
                        return;
                    }
                }

                // Atualizar role e employee_id do usuário no banco
                const { error } = await supabase
                    .from('sector_members')
                    .update({ role, employee_id: employeeId })
                    .eq('sector_id', currentSector.id)
                    .eq('user_id', formData.id);

                if (error) throw error;

                // Atualizar estado local
                const updated = users.map(u => u.id === formData.id ? { ...u, role, employeeId } : u);
                onUpdateUsers(updated);
            } else if (activeTab === 'REINFORCEMENTS') {
                const sanitizedReason = (formData.reason || '').toUpperCase().trim().replace(/\s+/g, ' ');

                // Validação de unicidade (Case-insensitive e ignorando espaços múltiplos)
                const isDuplicate = reinforcementJustifications.some(j =>
                    j.id !== formData.id &&
                    j.reason.toUpperCase().trim().replace(/\s+/g, ' ') === sanitizedReason
                );
                if (isDuplicate) {
                    toast.error(`Já existe uma justificativa com o motivo "${sanitizedReason}".`);
                    return;
                }

                if (modalMode === 'ADD') {
                    const { data, error } = await supabase
                        .from('reinforcement_justifications')
                        .insert([{ sector_id: currentSector.id, reason: sanitizedReason }])
                        .select();
                    if (error) throw error;
                    setReinforcementJustifications([...reinforcementJustifications, data[0]]);
                } else {
                    const { error } = await supabase
                        .from('reinforcement_justifications')
                        .update({ reason: sanitizedReason })
                        .eq('id', formData.id);
                    if (error) throw error;
                    setReinforcementJustifications(reinforcementJustifications.map(j => j.id === formData.id ? { ...j, reason: sanitizedReason } : j));
                }
            }
            setIsModalOpen(false);
            toast.success('Salvo com sucesso!');
        } catch (error) {
            console.error(error);
            toast.error('Erro ao salvar.');
        }
    };

    const handleDelete = async (id: string) => {
        const ok = await confirm({ message: 'Tem certeza que deseja excluir este item?', isDanger: true });
        if (!ok) return;

        if (activeTab === 'WORK') onUpdateWorkStations(workStations.filter(i => i.id !== id));
        else if (activeTab === 'ADMIN') onUpdateAdminStations(adminStations.filter(i => i.id !== id));
        else if (activeTab === 'GROUPS') onUpdateShiftGroups(shiftGroups.filter(i => i.id !== id));
        else if (activeTab === 'SHIFTS') onUpdateShifts(shifts.filter(i => i.id !== id));
        else if (activeTab === 'ABSENCES') onUpdateAbsenceTypes(absenceTypes.filter(i => i.id !== id));
        else if (activeTab === 'ASSIGNMENTS') onUpdateAssignmentTypes(assignmentTypes.filter(i => i.id !== id));
        else if (activeTab === 'RULES') onUpdateVacationRules(vacationRules.filter(i => i.id !== id));
        else if (activeTab === 'REINFORCEMENTS') {
            const { error } = await supabase
                .from('reinforcement_justifications')
                .delete()
                .eq('id', id);
            if (error) throw error;
            setReinforcementJustifications(reinforcementJustifications.filter(j => j.id !== id));
        }
    };

    const handleMoveStation = (index: number, direction: 'up' | 'down', list: any[], updater: (items: any[]) => void) => {
        const newList = [...list];
        if (direction === 'up' && index > 0) {
            [newList[index], newList[index - 1]] = [newList[index - 1], newList[index]];
        } else if (direction === 'down' && index < list.length - 1) {
            [newList[index], newList[index + 1]] = [newList[index + 1], newList[index]];
        }
        // Atualizar posições criando NOVOS objetos (não mutar!)
        const newListWithPositions = newList.map((item, idx) => ({
            ...item,
            position: idx
        }));
        updater(newListWithPositions);
    };

    // --- HANDLERS DE SETOR E USUÁRIO ---
    const handleSaveSector = async () => {
        try {
            onUpdateSector(sectorFormData);
            toast.success('Dados do setor atualizados.');
        } catch (error: any) {
            console.error('Error saving sector data:', error);
            toast.error('Erro ao salvar dados do setor: ' + error.message);
        }
    };

    const handleConfirmDeleteSector = () => {
        setIsDeleteSectorModalOpen(true);
    };

    const executeSectorDeletion = () => {
        onDeleteSector();
        setIsDeleteSectorModalOpen(false);
    };

    const handleApproveMember = async (userId: string) => {
        try {
            const { error } = await supabase
                .from('sector_members')
                .update({ status: 'ACTIVE' })
                .eq('sector_id', currentSector.id)
                .eq('user_id', userId);

            if (error) throw error;

            const updated = users.map(u => u.id === userId ? { ...u, sectorStatus: 'ACTIVE' as const } : u);
            onUpdateUsers(updated);
            toast.success('Membro aprovado.');
        } catch (error: any) {
            console.error(error);
            toast.error('Erro ao aprovar membro: ' + error.message);
        }
    };

    const handleBlockMember = async (userId: string) => {
        const ok = await confirm({ message: 'Remover este membro do setor?', isDanger: true });
        if (!ok) return;

        try {
            const { error } = await supabase
                .from('sector_members')
                .delete()
                .eq('sector_id', currentSector.id)
                .eq('user_id', userId);

            if (error) throw error;

            const updated = users.filter(u => u.id !== userId);
            onUpdateUsers(updated);
            toast.success('Membro removido.');
        } catch (error: any) {
            console.error(error);
            toast.error('Erro ao remover membro: ' + error.message);
        }
    };

    // --- HANDLER DE MATRIZ ---
    const handleMatrixChange = (dayIdx: number, shiftId: string, value: string, isReinforcement: boolean) => {
        // Obter o ciclo vigente para a data atual (âncora) para saber qual matriz estamos editando
        // Para simplificar, vamos assumir que editamos o primeiro ciclo se não houver um vigente claro, 
        // ou melhor, o ciclo que contém os grupos atuais.
        const current = shiftCycles.find(c =>
            c.effectiveFrom <= toLocalISOString(new Date()) &&
            (!c.effectiveUntil || c.effectiveUntil >= toLocalISOString(new Date()))
        ) || shiftCycles[0];

        if (!current) return;

        if (isReinforcement) {
            const newMatrix = { ...current.reinforcementMatrix };
            if (!newMatrix[dayIdx]) newMatrix[dayIdx] = {};
            newMatrix[dayIdx][shiftId] = value;
            onUpdateShiftCycle(shiftCycles.map(c => c.id === current.id ? { ...c, reinforcementMatrix: newMatrix } : c));
        } else {
            const newMatrix = { ...current.matrix };
            if (!newMatrix[dayIdx]) newMatrix[dayIdx] = {};
            newMatrix[dayIdx] = { ...newMatrix[dayIdx], [shiftId]: value };
            onUpdateShiftCycle(shiftCycles.map(c => c.id === current.id ? { ...c, matrix: newMatrix } : c));
        }
    };

    // --- HANDLERS DE IMPORTAÇÃO ---
    const handleDownloadEmployeeTemplate = () => downloadEmployeeTemplate();
    const handleTriggerEmployeeImport = () => importEmployeeInputRef.current?.click();
    const handleEmployeeFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
        if (!e.target.files || !e.target.files[0]) return;
        setIsImportingEmployees(true);
        try {
            const result = await parseEmployeesFromExcel(e.target.files[0]);
            const newEmployees = [...employees];
            let successCount = 0;
            let skippedCount = 0;

            result.forEach(imported => {
                const existingIdx = newEmployees.findIndex(e => e.matricula === imported.matricula);
                if (existingIdx >= 0) {
                    newEmployees[existingIdx] = { ...newEmployees[existingIdx], ...imported, history: newEmployees[existingIdx].history };
                    skippedCount++;
                } else {
                    newEmployees.push({ ...imported, id: crypto.randomUUID(), sectorId: currentSector.id });
                    successCount++;
                }
            });
            await onUpdateEmployees(newEmployees);
            setImportResultEmployees({ success: successCount, skipped: skippedCount });
            toast.success('Importação de funcionários concluída.');
            auditService.logUsability('CLICK', { id: currentUser.id, name: currentUser.name, sectorId: currentSector.id }, {
                feature: 'import_excel',
                screen: 'employees'
            });
        } catch (error) {
            console.error(error);
            setImportResultEmployees({ success: 0, skipped: 0, error: 'Erro ao processar arquivo.' });
        }
        setIsImportingEmployees(false);
    };

    const handleDownloadRecordTemplate = () => {
        downloadEventTemplate();
    };

    const handleDownloadKnowledgeMatrix = async () => {
        try {
            const sectorSystemIds = getSectorSystemIds(currentSector.id);
            const activeEmployees = employees.filter(e =>
                e.status === 'ACTIVE' &&
                e.id !== sectorSystemIds.EMPLOYEE_SYSTEM &&
                e.id !== SYSTEM_IDS.EMPLOYEE_SYSTEM
            );
            const knowledgeStations = [...workStations, ...adminStations].filter(
                s => (s.trainingDurationHours ?? 0) > 0
            );
            if (knowledgeStations.length === 0) {
                toast.error('Nenhum posto com exigência de treinamento cadastrado.');
                return;
            }
            await downloadKnowledgeMatrixTemplate(activeEmployees, knowledgeStations);
            toast.success('Planilha de conhecimentos gerada com sucesso.');
        } catch (error) {
            console.error(error);
            toast.error('Erro ao gerar planilha de conhecimentos.');
        }
    };

    const handleTriggerKnowledgeImport = () => importKnowledgeInputRef.current?.click();

    const handleKnowledgeFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (importKnowledgeInputRef.current) importKnowledgeInputRef.current.value = '';

        setIsImportingKnowledge(true);
        setImportResultKnowledge(null);

        try {
            const { entries, errors: parseErrors } = await parseKnowledgeMatrixFromExcel(file);

            const newEmployees = [...employees];
            let successCount = 0;
            let updatedCount = 0;
            const importErrors = [...parseErrors];
            const today = new Date().toISOString().split('T')[0];

            // Mapa de station.id → station.name para tolerar registros legados que usam id como value
            const allStations = [...workStations, ...adminStations];
            const stationIdToName: Record<string, string> = {};
            allStations.forEach(s => { stationIdToName[s.id] = s.name; });

            entries.forEach(({ matricula, stationName, startDate }) => {
                const empIdx = newEmployees.findIndex(e => e.matricula === matricula);
                if (empIdx < 0) {
                    importErrors.push(`Matrícula "${matricula}" não encontrada no sistema.`);
                    return;
                }

                const emp = newEmployees[empIdx];

                // Verificar se já existe CONHECIMENTO ativo (ou sem data fim) para este posto
                const existingIdx = emp.history.records.findIndex(r =>
                    r.type === 'CONHECIMENTO' &&
                    (r.value === stationName || stationIdToName[r.value] === stationName) &&
                    (!r.endDate || r.endDate >= today)
                );

                if (existingIdx >= 0) {
                    // Atualizar startDate do registro existente
                    const updatedRecords = [...emp.history.records];
                    updatedRecords[existingIdx] = { ...updatedRecords[existingIdx], startDate };
                    newEmployees[empIdx] = { ...emp, history: { ...emp.history, records: updatedRecords } };
                    updatedCount++;
                } else {
                    // Criar novo registro CONHECIMENTO
                    const newRecord: EmployeeRecord = {
                        id: crypto.randomUUID(),
                        sectorId: currentSector.id,
                        type: 'CONHECIMENTO',
                        startDate,
                        value: stationName,
                        createdAt: toLocalISOString(new Date()),
                    };
                    newEmployees[empIdx] = {
                        ...emp,
                        history: { ...emp.history, records: [...emp.history.records, newRecord] }
                    };
                    successCount++;
                }
            });

            await onUpdateEmployees(newEmployees);
            setImportResultKnowledge({ success: successCount, updated: updatedCount, errors: importErrors });
            toast.success('Importação de conhecimentos concluída.');
        } catch (error) {
            console.error(error);
            setImportResultKnowledge({ success: 0, updated: 0, errors: ['Erro crítico ao ler arquivo.'] });
        } finally {
            setIsImportingKnowledge(false);
        }
    };
    /**
     * Importação em massa passa pela mesma regra trabalhista dos formulários
     * de registro. `null` = importação cancelada. Sem autorização, `recusar`
     * diz como tirar da pessoa o que gera exceção.
     */
    const resolverExcecoesDaImportacao = async (
        lote: Employee[],
        recusar: (antes: Employee, depois: Employee, ctx: ContextoDeRegistros) => { depois: Employee; recusados: number },
    ): Promise<{ employees: Employee[]; recusados: number } | null> => {
        const ctx: ContextoDeRegistros = {
            dailyAllocations: allocations,
            stopAllocations,
            shiftCycles,
            shifts,
            extraHolidays: currentSector.extra_holidays,
            hoje: getTodayLocal(),
            absenceTypes,
            adminStations,
        };
        const pessoas = excecoesDaImportacao(employees, lote, ctx);
        if (pessoas.length === 0) return { employees: lote, recusados: 0 };

        const decisao = await confirmarExcecoesDaImportacao({
            confirm,
            podeAutorizar: hasPermission(currentUser.role, Permission.AUTHORIZE_LABOR_EXCEPTIONS, currentSector.id),
            pessoas,
        });
        if (decisao === 'cancelado') return null;

        let recusados = 0;
        const ajustados = new Map<string, Employee>();
        for (const x of pessoas) {
            if (decisao === 'autorizado') {
                ajustados.set(x.depois.id, carimbarRegistrosNovos(x, currentUser));
            } else {
                const r = recusar(x.antes, x.depois, ctx);
                recusados += r.recusados;
                ajustados.set(x.depois.id, r.depois);
            }
        }
        return { employees: lote.map(e => ajustados.get(e.id) || e), recusados };
    };

    const handleTriggerRecordImport = () => importRecordInputRef.current?.click();
    const handleRecordFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        setIsAnalyzingRecords(true);
        setAnalysisResult(null);
        setImportResultRecords(null);
        setPendingImportFile(file);

        try {
            // Análise prévia (simulada ou real)
            const events = await parseEventsFromExcel(file);
            setAnalysisResult({
                workstations: { missing: [], unused: [] },
                groups: { missing: [], unused: [] },
                absenceTypes: { missing: [], unused: [] }
            });
            // Mostrar resumo simples ou apenas liberar
            toast.success(`${events.length} registros encontrados para importação.`);
        } catch (error) {
            console.error(error);
            toast.error('Erro ao analisar arquivo.');
            setAnalysisResult(null);

        } finally {
            setIsAnalyzingRecords(false);
            // Limpar o input para permitir selecionar o mesmo arquivo novamente se necessário
            if (importRecordInputRef.current) importRecordInputRef.current.value = '';
        }
    };

    const handleExecuteRecordImport = async () => {
        if (!pendingImportFile) return;
        setIsImportingRecords(true);
        try {
            const events = await parseEventsFromExcel(pendingImportFile);

            // Processar eventos e atualizar funcionários
            const newEmployees = [...employees];
            let successCount = 0;
            let errorCount = 0;

            events.forEach(evt => {
                const empIdx = newEmployees.findIndex(e =>
                    e.shortName?.toUpperCase().trim() === evt.nomeGuerra?.toUpperCase().trim()
                );
                if (empIdx >= 0) {
                    const emp = newEmployees[empIdx];
                    const newRecord = {
                        id: crypto.randomUUID(),
                        sectorId: currentSector.id,
                        type: evt.type,
                        startDate: evt.startDate,
                        endDate: evt.endDate || undefined,
                        value: evt.value || '',
                        details: evt.details || undefined,
                        comment: evt.comment || undefined,
                        createdAt: toLocalISOString(new Date())
                    };
                    // Adicionar ao histórico
                    const updatedHistory = { ...emp.history, records: [...emp.history.records, newRecord] };
                    newEmployees[empIdx] = { ...emp, history: updatedHistory };
                    successCount++;
                } else {
                    errorCount++;
                }
            });

            // Eventos são só acréscimos: sem autorização, entram um a um e fica
            // de fora só o que gera exceção.
            const resolvido = await resolverExcecoesDaImportacao(newEmployees, (antes, depois, ctx) => {
                const idsAntes = new Set(antes.history.records.map(r => r.id));
                const r = aceitarRegistrosSemExcecao(antes, depois.history.records.filter(rec => !idsAntes.has(rec.id)), ctx);
                return { depois: r.depois, recusados: r.recusados.length };
            });
            if (!resolvido) return;

            await onUpdateEmployees(resolvido.employees);
            const avisos: string[] = [];
            if (errorCount > 0) avisos.push(`${errorCount} registros ignorados (nome de guerra não encontrado)`);
            if (resolvido.recusados > 0) avisos.push(`${resolvido.recusados} registros não importados (geram 7º dia ou interstício sem autorização)`);
            setImportResultRecords({ success: successCount - resolvido.recusados, errors: avisos });
            setAnalysisResult(null);
            setPendingImportFile(null);
            toast.success('Importação de eventos concluída.');
        } catch (error) {
            console.error(error);
            setImportResultRecords({ success: 0, errors: ['Erro crítico ao ler arquivo.'] });
        } finally {
            setIsImportingRecords(false);
        }
    };



    // --- HANDLERS DE IMPORTAÇÃO DE FÉRIAS (SAP) ---
    const handleTriggerVacationImport = () => importVacationInputRef.current?.click();

    const handleVacationFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (importVacationInputRef.current) importVacationInputRef.current.value = '';

        setIsImportingVacations(true);
        setSapVacationPreview(null);

        try {
            const rows = await parseSapVacationsFromExcel(file);

            const toImport: SapVacationPreview['toImport'] = [];
            const duplicates: SapVacationPreview['duplicates'] = [];
            const conflicts: SapVacationConflict[] = [];
            const notFound: SapVacationRow[] = [];

            rows.forEach(row => {
                const emp = employees.find(e => e.matricula === row.matricula);
                if (!emp) { notFound.push(row); return; }

                const existingVacations = emp.history.records.filter(
                    r => r.type === 'AUSENCIA' && r.value === 'FÉRIAS'
                );

                const exactDuplicate = existingVacations.find(
                    r => r.startDate === row.startDate && r.endDate === row.endDate
                );
                if (exactDuplicate) { duplicates.push({ row, employeeName: emp.name }); return; }

                const overlapping = existingVacations.find(r => {
                    if (!r.endDate) return false;
                    return row.startDate <= r.endDate && row.endDate >= r.startDate;
                });
                if (overlapping) {
                    conflicts.push({
                        incoming: row,
                        existingId: overlapping.id,
                        existingStart: overlapping.startDate,
                        existingEnd: overlapping.endDate || '',
                        employeeId: emp.id,
                        employeeName: emp.name,
                        action: 'keep',
                    });
                    return;
                }

                toImport.push({ row, employeeId: emp.id });
            });

            setSapVacationPreview({ toImport, duplicates, conflicts, notFound, allRows: rows });
        } catch (error) {
            console.error(error);
            toast.error('Erro ao processar arquivo SAP de férias.');
        } finally {
            setIsImportingVacations(false);
        }
    };

    const handleConfirmVacationImport = async () => {
        if (!sapVacationPreview) return;
        setIsImportingVacations(true);
        try {
            const { toImport, conflicts, allRows } = sapVacationPreview;
            // `manterConflitosDe`: pessoas cujas substituições ficam como estão
            // (a recusa da regra trabalhista — trocar férias por um período
            // menor devolve dias de trabalho).
            const montar = (manterConflitosDe: Set<string>) => {
                const newEmployees = [...employees];
                let importedCount = 0;
                let markedCount = 0;

                toImport.forEach(({ row, employeeId }) => {
                    const empIdx = newEmployees.findIndex(e => e.id === employeeId);
                    if (empIdx < 0) return;
                    const emp = newEmployees[empIdx];
                    const newRecord: EmployeeRecord = {
                        id: crypto.randomUUID(),
                        sectorId: currentSector.id,
                        type: 'AUSENCIA',
                        startDate: row.startDate,
                        endDate: row.endDate,
                        value: 'FÉRIAS',
                        details: JSON.stringify({ round: row.round > 0 ? row.round : 1, status: 'LANÇADA NO SAP' }),
                        createdAt: toLocalISOString(new Date()),
                    };
                    newEmployees[empIdx] = {
                        ...emp,
                        history: { ...emp.history, records: [...emp.history.records, newRecord] }
                    };
                    importedCount++;
                });

                conflicts.forEach(conflict => {
                    if (conflict.action !== 'replace' || manterConflitosDe.has(conflict.employeeId)) return;
                    const empIdx = newEmployees.findIndex(e => e.id === conflict.employeeId);
                    if (empIdx < 0) return;
                    const emp = newEmployees[empIdx];
                    const filteredRecords = emp.history.records.filter(r => r.id !== conflict.existingId);
                    const newRecord: EmployeeRecord = {
                        id: crypto.randomUUID(),
                        sectorId: currentSector.id,
                        type: 'AUSENCIA',
                        startDate: conflict.incoming.startDate,
                        endDate: conflict.incoming.endDate,
                        value: 'FÉRIAS',
                        details: JSON.stringify({ round: conflict.incoming.round > 0 ? conflict.incoming.round : 1, status: 'LANÇADA NO SAP' }),
                        createdAt: toLocalISOString(new Date()),
                    };
                    newEmployees[empIdx] = {
                        ...emp,
                        history: { ...emp.history, records: [...filteredRecords, newRecord] }
                    };
                    importedCount++;
                });

                // Marcar períodos futuros não presentes no SAP como 'SOLICITAÇÃO NÃO ENVIADA'
                const today = toLocalISOString(new Date());
                // Índice de cobertura SAP: matricula → lista de períodos {startDate, endDate}
                const sapCoverageByMatricula = new Map<string, Array<{ startDate: string; endDate: string }>>();
                allRows.forEach(row => {
                    if (!sapCoverageByMatricula.has(row.matricula)) sapCoverageByMatricula.set(row.matricula, []);
                    sapCoverageByMatricula.get(row.matricula)!.push({ startDate: row.startDate, endDate: row.endDate });
                });

                newEmployees.forEach((emp, empIdx) => {
                    const sapPeriods = sapCoverageByMatricula.get(emp.matricula || '') || [];
                    const updatedRecords = emp.history.records.map(r => {
                        if (r.type !== 'AUSENCIA' || r.value !== 'FÉRIAS') return r;
                        if (!r.startDate || r.startDate < today) return r; // apenas futuros
                        const endDate = r.endDate || r.startDate;
                        const coveredBySap = sapPeriods.some(sap => sap.startDate <= endDate && sap.endDate >= r.startDate);
                        if (coveredBySap) return r;

                        // Período futuro não encontrado no SAP → marcar como não enviado
                        let parsed: Record<string, unknown> = {};
                        try { parsed = r.details ? JSON.parse(r.details) : {}; } catch { }
                        markedCount++;
                        return { ...r, details: JSON.stringify({ ...parsed, status: 'SOLICITAÇÃO NÃO ENVIADA' }) };
                    });
                    newEmployees[empIdx] = { ...emp, history: { ...emp.history, records: updatedRecords } };
                });
                return { newEmployees, importedCount, markedCount };
            };

            const recusadas = new Set<string>();
            const resolvido = await resolverExcecoesDaImportacao(montar(recusadas).newEmployees, antes => {
                recusadas.add(antes.id);
                return { depois: antes, recusados: 0 };
            });
            if (!resolvido) return;
            // Recusado: refaz sem as substituições dessas pessoas. O resto (férias
            // novas, marcação de status) não devolve dia de trabalho.
            const montado = montar(recusadas);
            const newEmployees = recusadas.size > 0 ? montado.newEmployees : resolvido.employees;
            const { importedCount, markedCount } = montado;

            await onUpdateEmployees(newEmployees);
            const parts = [`${importedCount} período(s) de férias importado(s) com sucesso.`];
            if (recusadas.size > 0) parts.push(`Substituições de férias de ${recusadas.size} pessoa(s) não aplicadas (geram 7º dia ou interstício sem autorização).`);
            if (markedCount > 0) parts.push(`${markedCount} período(s) futuro(s) marcado(s) como 'SOLICITAÇÃO NÃO ENVIADA'.`);
            toast.success(parts.join(' '));
            setSapVacationPreview(null);
        } catch (error) {
            console.error(error);
            toast.error('Erro ao importar férias.');
        } finally {
            setIsImportingVacations(false);
        }
    };

    const handleUpdateVacationConflictAction = (idx: number, action: 'keep' | 'replace') => {
        if (!sapVacationPreview) return;
        const updatedConflicts = sapVacationPreview.conflicts.map((c, i) =>
            i === idx ? { ...c, action } : c
        );
        setSapVacationPreview({ ...sapVacationPreview, conflicts: updatedConflicts });
    };

    // --- RENDERIZADORES ---

    const renderList = (items: any[], columns: { label: string, key: string, render?: (item: any) => React.ReactNode }[], onMoveUp?: (idx: number) => void, onMoveDown?: (idx: number) => void, maxHeight?: string) => {
        return (
            <div
                className={`bg-white rounded border border-slate-300 shadow-sm overflow-x-auto ${maxHeight ? 'overflow-y-auto custom-scrollbar' : ''}`}
                style={maxHeight ? { maxHeight } : {}}
            >
                <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 z-10 bg-slate-100">
                        <tr className="border-b border-slate-300 text-xs text-slate-600 uppercase">
                            {columns.map(c => (
                                <th
                                    key={c.key}
                                    className={`p-3 font-bold ${activeTab === 'RULES' && (c.key === 'period' || c.key === 'factor') ? 'text-center' : ''}`}
                                >
                                    {c.label}
                                </th>
                            ))}
                            <th className="p-3 text-right w-32">Ações</th>
                        </tr>
                    </thead>
                    <tbody>
                        {activeTab === 'RULES' && (
                            <tr className="border-b border-slate-100 hover:bg-slate-50">
                                <td className="p-3 text-sm text-slate-700 italic font-bold">Regra Geral (Demais dias)</td>
                                <td className="p-3 text-sm text-slate-700 text-center">Todos os dias fora dos períodos abaixo</td>
                                <td className="p-3 text-sm text-slate-700 text-center">{generalSettings.rankingDefaultScore}</td>
                                <td className="p-3 flex justify-end items-center gap-2">
                                    {canManageSettings && (
                                        <button
                                            onClick={() => openModal({ factor: generalSettings.rankingDefaultScore }, 'EDIT', true)}
                                            className="text-blue-600 hover:bg-blue-100 p-1 rounded"
                                        >
                                            <Edit2 size={16} />
                                        </button>
                                    )}
                                </td>
                            </tr>
                        )}

                        {(activeTab === 'RULES' ? [...items].sort((a, b) => a.factor - b.factor) : items).map((item, idx) => {
                            const isFixedAbsence = activeTab === 'ABSENCES' && (
                                (item as any).protected === true ||
                                (item as any).name === 'FÉRIAS' ||
                                (item as any).name === 'FOLGA POR PERMUTA' ||
                                (item as any).name === 'FOLGA BRIGADISTA' ||
                                (item as any).name === 'PARADA' ||
                                (item as any).name === 'PARADA DE MANUTENÇÃO' ||
                                (item as any).name === 'DÉBITO DE HORAS' ||
                                (item as any).name === 'APOSENTADORIA'
                            );
                            const isFixedAssignment = activeTab === 'ASSIGNMENTS' && (
                                (item as any).protected === true ||
                                (item as any).name === 'BRIGADISTA'
                            );
                            return (
                                <tr key={item.id} className="border-b border-slate-100 hover:bg-slate-50">
                                    {columns.map(c => <td key={c.key} className="p-3 text-sm text-slate-700">{c.render ? c.render(item) : item[c.key]}</td>)}
                                    <td className="p-3 flex justify-end gap-1">
                                        {(onMoveUp || onMoveDown) && canManageSettings && (
                                            <>
                                                <button onClick={() => onMoveUp && onMoveUp(idx)} disabled={idx === 0} className="text-slate-500 hover:bg-slate-100 p-1 rounded disabled:opacity-30" title="Mover para cima"><ArrowUp size={16} /></button>
                                                <button onClick={() => onMoveDown && onMoveDown(idx)} disabled={idx === items.length - 1} className="text-slate-500 hover:bg-slate-100 p-1 rounded disabled:opacity-30 mr-2" title="Mover para baixo"><ArrowDown size={16} /></button>
                                            </>
                                        )}

                                        {activeTab === 'USERS' || activeTab === 'MEMBERS' ? (
                                            <>
                                                {(item as any).sectorStatus === 'PENDING' && canManageMembers && (
                                                    <button onClick={() => handleApproveMember(item.id)} className="text-green-600 hover:bg-green-100 p-1 rounded" title="Aprovar"><UserCheck size={16} /></button>
                                                )}
                                                {canManageMembers && (
                                                    <button
                                                        onClick={() => openModal(item, 'EDIT')}
                                                        className={`text-blue-600 hover:bg-blue-100 p-1 rounded ${item.id === currentUser.id || (!isAdmin && (item as any).role === UserRole.ADMIN) ? 'opacity-30 cursor-not-allowed' : ''}`}
                                                        disabled={item.id === currentUser.id || (!isAdmin && (item as any).role === UserRole.ADMIN)}
                                                        title={item.id === currentUser.id ? "Você não pode editar seu próprio perfil de acesso" : ""}
                                                    >
                                                        <Edit2 size={16} />
                                                    </button>
                                                )}
                                                {canManageMembers && (item as any).role !== UserRole.ADMIN && item.id !== currentUser.id && (
                                                    <button onClick={() => handleBlockMember(item.id)} className="text-red-600 hover:bg-red-100 p-1 rounded" title="Remover Membro"><X size={16} /></button>
                                                )}
                                            </>
                                        ) : (
                                            <>
                                                {currentTabCanEdit ? (
                                                    <button onClick={() => openModal(item, 'EDIT')} className="text-blue-600 hover:bg-blue-100 p-1 rounded"><Edit2 size={16} /></button>
                                                ) : (
                                                    <button onClick={() => openModal(item, 'EDIT')} className="text-slate-400 hover:bg-slate-100 p-1 rounded" title="Visualizar Detalhes"><Eye size={16} /></button>
                                                )}

                                                {/* Botão de configurações versionadas para WORK e ADMIN */}
                                                {(activeTab === 'WORK' || activeTab === 'ADMIN') && currentTabCanEdit && (
                                                    <button
                                                        onClick={() => {
                                                            setSelectedStationForConfig(item as WorkStation);
                                                            setIsConfigModalOpen(true);
                                                        }}
                                                        className="text-purple-600 hover:bg-purple-100 p-1 rounded"
                                                        title="Configurar Versões"
                                                    >
                                                        <Calendar size={16} />
                                                    </button>
                                                )}

                                                {!isFixedAbsence && !isFixedAssignment && currentTabCanEdit && (
                                                    <button onClick={() => handleDelete(item.id)} className="text-red-600 hover:bg-red-100 p-1 rounded"><Trash2 size={16} /></button>
                                                )}
                                            </>
                                        )}
                                    </td>
                                </tr>
                            )
                        })}
                        {items.length === 0 && activeTab !== 'RULES' && <tr><td colSpan={columns.length + 1} className="p-6 text-center text-slate-400 italic">Nenhum registro encontrado.</td></tr>}
                    </tbody >
                </table >
            </div >
        );
    };

    const renderModalContent = () => {
        if (activeTab === 'RULES' && isEditingGeneralRule) {
            return (
                <div>
                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Pontuação (Peso)</label>
                    <input type="number" className="w-full border p-2 rounded bg-white" value={formData.factor || 0} onChange={e => setFormData({ ...formData, factor: parseFloat(e.target.value) })} />
                </div>
            );
        }

        switch (activeTab) {
            case 'WORK':
                return (
                    <>
                        <div className="mb-4">
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Nome do Posto</label>
                            <input
                                autoFocus={modalMode === 'ADD'}
                                className="w-full border p-2 rounded bg-white uppercase"
                                maxLength={20}
                                value={formData.name || ''}
                                onChange={e => setFormData({ ...formData, name: e.target.value.toUpperCase() })}
                            />
                            <p className="text-[10px] text-slate-400 mt-1">Máximo 20 caracteres • Apenas MAIÚSCULAS</p>
                        </div>
                        <div className="grid grid-cols-2 gap-4 mb-4">
                            <div>
                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Data de Início</label>
                                <input
                                    type="date"
                                    className="w-full border p-2 rounded bg-white"
                                    value={formData.startDate || ''}
                                    onChange={e => setFormData({ ...formData, startDate: e.target.value || undefined })}
                                />
                                <p className="text-[10px] text-slate-400 mt-1">Posto oculto antes desta data</p>
                            </div>
                            <div>
                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Data de Fim</label>
                                <input
                                    type="date"
                                    className="w-full border p-2 rounded bg-white"
                                    value={formData.endDate || ''}
                                    onChange={e => setFormData({ ...formData, endDate: e.target.value || undefined })}
                                />
                                <p className="text-[10px] text-slate-400 mt-1">Posto oculto após esta data</p>
                            </div>
                        </div>
                    </>
                );
            case 'ADMIN':
                return (
                    <>
                        <div className="mb-4">
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Nome do Posto</label>
                            <input
                                autoFocus={modalMode === 'ADD'}
                                className="w-full border p-2 rounded bg-white uppercase"
                                maxLength={20}
                                value={formData.name || ''}
                                onChange={e => setFormData({ ...formData, name: e.target.value.toUpperCase() })}
                            />
                            <p className="text-[10px] text-slate-400 mt-1">Máximo 20 caracteres • Apenas MAIÚSCULAS</p>
                        </div>
                    </>
                );
            case 'GROUPS':
                return (
                    <>
                        <div className="mb-4">
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Nome do Grupo</label>
                            <input autoFocus maxLength={10} className="w-full border p-2 rounded bg-white" value={formData.name || ''} onChange={e => setFormData({ ...formData, name: e.target.value })} />
                        </div>
                        <div className="mb-4">
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Código (Sigla)</label>
                            <input className="w-full border p-2 rounded bg-white uppercase" maxLength={3} value={formData.code || ''} onChange={e => setFormData({ ...formData, code: e.target.value.toUpperCase() })} />
                        </div>
                        <div className="mb-4">
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Cor</label>
                            <div className="grid grid-cols-4 gap-2">
                                {COLOR_OPTIONS.map(c => (
                                    <div key={c.value} onClick={() => setFormData({ ...formData, color: c.value })} className={`cursor-pointer p-1 rounded border ${formData.color === c.value ? 'border-blue-500 ring-2 ring-blue-200' : 'border-transparent'}`}>
                                        <div className={`h-6 w-full rounded ${c.value}`}></div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </>
                );
            case 'SHIFTS':
                return (
                    <>
                        <div className="mb-4">
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Nome do Turno</label>
                            <input autoFocus maxLength={10} className="w-full border p-2 rounded bg-white" value={formData.name || ''} onChange={e => setFormData({ ...formData, name: e.target.value })} />
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                            <div className="mb-4">
                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Início</label>
                                <input type="time" className="w-full border p-2 rounded bg-white" value={formData.startTime || ''} onChange={e => setFormData({ ...formData, startTime: e.target.value })} />
                            </div>
                            <div className="mb-4">
                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Duração (Horas)</label>
                                <input type="number" className="w-full border p-2 rounded bg-white" value={formData.duration || 8} onChange={e => setFormData({ ...formData, duration: parseInt(e.target.value) })} />
                            </div>
                        </div>
                    </>
                );
            case 'ABSENCES':
                const isFixedAbsence = ['FÉRIAS', 'FOLGA POR PERMUTA', 'FOLGA BRIGADISTA', 'PARADA', 'PARADA DE MANUTENÇÃO', 'DÉBITO DE HORAS', 'APOSENTADORIA'].includes(formData.name);
                return (
                    <>
                        <div className="mb-4">
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Nome da Ausência</label>
                            <input
                                autoFocus={!isFixedAbsence}
                                maxLength={20}
                                className="w-full border p-2 rounded bg-white uppercase disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                                value={formData.name || ''}
                                onChange={e => setFormData({ ...formData, name: e.target.value.toUpperCase() })}
                                disabled={isFixedAbsence}
                                title={isFixedAbsence ? "Este nome não pode ser alterado" : ""}
                            />
                        </div>
                        <div className="mb-4">
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Permissão para Inserir</label>
                            <select className="w-full border p-2 rounded bg-white" value={formData.creationRole || 'GERENTE'} onChange={e => setFormData({ ...formData, creationRole: e.target.value })}>
                                <option value="GERENTE">Gerente e Admin</option>
                                <option value="COORDENADOR">Coordenador, Gerente e Admin</option>
                                <option value="SUPERVISOR">Supervisor, Coordenador, Gerente e Admin</option>
                                <option value="EMPREGADO">Todos (Incluindo Empregados)</option>
                            </select>
                        </div>
                    </>
                );
            case 'ASSIGNMENTS':
                const isFixedAssignment = ['TREINAMENTO', 'REUNIÃO', 'PROJETO', 'OUTROS'].includes(formData.name);
                return (
                    <>
                        <div className="mb-4">
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Nome da Atribuição</label>
                            <input
                                autoFocus={!isFixedAssignment}
                                maxLength={20}
                                className="w-full border p-2 rounded bg-white uppercase disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                                value={formData.name || ''}
                                onChange={e => setFormData({ ...formData, name: e.target.value.toUpperCase() })}
                                disabled={isFixedAssignment}
                                title={isFixedAssignment ? "Este nome não pode ser alterado" : ""}
                            />
                        </div>
                        <div className="mb-4">
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Permissão para Inserir</label>
                            <select
                                className="w-full border p-2 rounded bg-white"
                                value={formData.creationRole || 'GERENTE'}
                                onChange={e => setFormData({ ...formData, creationRole: e.target.value })}
                            >
                                <option value="GERENTE">Gerente e Admin</option>
                                <option value="COORDENADOR">Coordenador, Gerente e Admin</option>
                                <option value="SUPERVISOR">Supervisor, Coordenador, Gerente e Admin</option>
                                <option value="EMPREGADO">Todos (Incluindo Empregados)</option>
                            </select>
                        </div>
                    </>
                );
            case 'RULES':
                return (
                    <>
                        <div className="mb-4">
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Descrição</label>
                            <input autoFocus className="w-full border p-2 rounded bg-white" value={formData.description || ''} onChange={e => setFormData({ ...formData, description: e.target.value })} />
                        </div>
                        <div className="grid grid-cols-2 gap-3 mb-4">
                            <div>
                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Início (Dia/Mês)</label>
                                <div className="flex gap-2">
                                    <input type="number" min={1} max={31} className="w-full border p-2 rounded bg-white" value={formData.startDay ?? 1} onChange={e => setFormData({ ...formData, startDay: parseInt(e.target.value, 10) || 1 })} />
                                    <input type="number" min={1} max={12} className="w-full border p-2 rounded bg-white" value={formData.startMonth ?? 1} onChange={e => setFormData({ ...formData, startMonth: parseInt(e.target.value, 10) || 1 })} />
                                </div>
                            </div>
                            <div>
                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Fim (Dia/Mês)</label>
                                <div className="flex gap-2">
                                    <input type="number" min={1} max={31} className="w-full border p-2 rounded bg-white" value={formData.endDay ?? 31} onChange={e => setFormData({ ...formData, endDay: parseInt(e.target.value, 10) || 31 })} />
                                    <input type="number" min={1} max={12} className="w-full border p-2 rounded bg-white" value={formData.endMonth ?? 12} onChange={e => setFormData({ ...formData, endMonth: parseInt(e.target.value, 10) || 12 })} />
                                </div>
                            </div>
                        </div>
                        <div className="mb-1">
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Pontuação (Peso)</label>
                            <input
                                type="number"
                                step="0.1"
                                min="1"
                                max="10"
                                className="w-full border p-2 rounded bg-white"
                                value={formData.factor ?? 1}
                                onChange={e => {
                                    const val = parseFloat(e.target.value);
                                    setFormData({ ...formData, factor: isNaN(val) ? 1 : Math.min(10, Math.max(1, val)) });
                                }}
                            />
                        </div>
                    </>
                );
            case 'MEMBERS':
            case 'USERS':
                return (
                    <>
                        <div className="mb-4">
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Perfil de Acesso</label>
                            <select className="w-full border p-2 rounded bg-white" value={formData.role || UserRole.EMPREGADO} onChange={e => setFormData({ ...formData, role: e.target.value })}>
                                <option value={UserRole.ADMIN}>Administrador</option>
                                <option value={UserRole.GERENTE}>Gerente</option>
                                <option value={UserRole.COORDENADOR}>Coordenador</option>
                                <option value={UserRole.SUPERVISOR}>Supervisor</option>
                                <option value={UserRole.FACILITADOR}>Facilitador</option>
                                <option value={UserRole.EMPREGADO}>Empregado (Visualização)</option>
                            </select>
                        </div>
                        <div className="mb-4">
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Funcionário Vinculado</label>
                            <select className="w-full border p-2 rounded bg-white" value={formData.employeeId || ''} onChange={e => setFormData({ ...formData, employeeId: e.target.value || undefined })}>
                                <option value="">Nenhum</option>
                                {employees
                                    .filter(emp =>
                                        emp.sectorId === currentSector.id &&
                                        emp.status === 'ACTIVE' &&
                                        emp.id !== SYSTEM_IDS.EMPLOYEE_SYSTEM &&
                                        emp.name !== 'SYSTEM' &&
                                        emp.shortName !== 'SYS' &&
                                        emp.shortName !== 'SYSTEM' &&
                                        (!users.some(u => u.employeeId === emp.id && u.id !== formData.id))
                                    )
                                    .sort((a, b) => a.name.localeCompare(b.name))
                                    .map(emp => (
                                        <option key={emp.id} value={emp.id}>{emp.name}</option>
                                    ))}
                            </select>
                        </div>
                    </>
                );
            case 'REINFORCEMENTS':
                return (
                    <>
                        <div className="mb-4">
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Motivo da Justificativa</label>
                            <input
                                autoFocus
                                maxLength={40}
                                className="w-full border p-2 rounded bg-white uppercase"
                                value={formData.reason || ''}
                                onChange={e => setFormData({ ...formData, reason: e.target.value.toUpperCase() })}
                                placeholder="NÃO DEFINIDO"
                            />
                        </div>
                    </>
                );
            default:
                return null;
        }
    };

    return (
        <div className="flex h-full bg-slate-100 overflow-hidden relative">
            {/* Mobile Sidebar Overlay */}
            {isSidebarOpen && (
                <div
                    className="fixed inset-0 bg-black/50 z-20 md:hidden"
                    onClick={() => setIsSidebarOpen(false)}
                />
            )}

            {/* Sidebar */}
            <div className={`fixed inset-y-0 left-0 z-30 w-64 bg-white border-r border-slate-200 flex flex-col shadow-xl transform transition-transform duration-300 md:relative md:translate-x-0 md:shadow-none ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
                <div className="p-6 border-b border-slate-200 flex justify-between items-center">
                    <div>
                        <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                            <Settings className="text-blue-600" /> Configurações
                        </h2>
                        <p className="text-xs text-slate-500 mt-1">Gerencie os parâmetros do sistema</p>
                    </div>
                    <button className="md:hidden text-slate-500" onClick={() => setIsSidebarOpen(false)}>
                        <X size={20} />
                    </button>
                </div>
                <nav className="flex-1 overflow-y-auto py-4">
                    {/* Botões de Navegação */}
                    {[
                        { id: 'WORK', icon: Monitor, label: 'Postos do Turno' },
                        { id: 'ADMIN', icon: Shield, label: 'Postos ADM' },
                        { id: 'CYCLE', icon: CalendarRange, label: 'Tabela, Grupos e Turnos' },
                        { id: 'ABSENCES', icon: CalendarOff, label: 'Tipos de Ausência' },
                        { id: 'ASSIGNMENTS', icon: CheckCircle, label: 'Tipos de Atribuição' },
                        { id: 'RULES', icon: Plane, label: 'Regras de Férias' },
                        { id: 'REINFORCEMENTS', icon: MessageSquare, label: 'Justificativas de Reforço', managerOnly: true },
                        { id: 'PERMISSIONS', icon: ShieldCheck, label: 'Permissões', managerOnly: true },
                        { id: 'IMPORT', icon: Database, label: 'Importação de Dados', managerOnly: true },
                        { id: 'MEMBERS', icon: Users, label: 'Membros e permissões', membersOnly: true },
                        { id: 'USERS', icon: UserCog, label: 'Gerenciar Setor', adminOnly: true },
                        { id: 'GENERAL', icon: Sliders, label: 'Gerais', managerOnly: true }
                    ].map(tab => {
                        if (hiddenTabs.includes(tab.id as SettingsTab)) return null;
                        if (tab.adminOnly && !isAdmin) return null;
                        if ((tab as any).managerOnly && !canManageSettings) return null;
                        if ((tab as any).configsOnly && !canManageSettings) return null;
                        if ((tab as any).membersOnly && !canManageMembers) return null;

                        const Icon = tab.icon;
                        return (
                            <button key={tab.id} onClick={() => { setActiveTab(tab.id as SettingsTab); setIsSidebarOpen(false); }} className={`w-full text-left px-4 py-3 text-sm font-medium flex items-center gap-3 ${activeTab === tab.id ? 'bg-blue-50 text-blue-700 border-r-4 border-blue-600' : 'text-slate-600 hover:bg-slate-50'}`}>
                                <Icon size={18} /> {tab.label}
                            </button>
                        );
                    })}
                </nav>
            </div>

            {/* Conteúdo */}
            <div className="flex-1 overflow-y-auto p-4 md:p-8">
                <div className="max-w-4xl mx-auto">
                    <div className="flex justify-between items-center mb-6">
                        <h2 className="text-2xl font-bold text-slate-800">
                            {activeTab === 'WORK' && 'Postos do Turno'}
                            {activeTab === 'ADMIN' && 'Postos Administrativos'}
                            {activeTab === 'GROUPS' && 'Grupos de Turno'}
                            {activeTab === 'SHIFTS' && 'Configuração de Turnos'}
                            {activeTab === 'ABSENCES' && 'Tipos de Ausência'}
                            {activeTab === 'ASSIGNMENTS' && 'Tipos de Atribuição'}
                            {activeTab === 'RULES' && 'Regras de Pontuação de Férias'}
                            {activeTab === 'CYCLE' && 'Tabela, Grupos e Turnos'}
                            {activeTab === 'GENERAL' && 'Configurações Gerais'}
                            {activeTab === 'IMPORT' && 'Importação em Massa de Dados'}
                            {activeTab === 'USERS' && 'Gerenciar Setor'}
                            {activeTab === 'MEMBERS' && 'Membros e Permissões'}
                            {activeTab === 'PERMISSIONS' && 'Permissões do Setor'}
                            {activeTab === 'REINFORCEMENTS' && 'Justificativas de Reforço'}
                        </h2>
                        <div className="flex items-center gap-2">
                            <button className="md:hidden text-slate-500 hover:text-slate-800 mr-2" onClick={() => setIsSidebarOpen(true)}>
                                <Menu size={24} />
                            </button>
                            {
                                ['WORK', 'ADMIN', 'ASSIGNMENTS', 'RULES', 'REINFORCEMENTS'].includes(activeTab) && currentTabCanEdit && (
                                    <button onClick={() => openModal(undefined, 'ADD')} className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-2 md:px-4 md:py-2 rounded shadow font-bold flex items-center gap-2 text-sm md:text-base">
                                        <Plus size={18} /> <span className="hidden md:inline">Adicionar</span>
                                    </button>
                                )
                            }
                        </div>
                    </div >

                    {activeTab === 'WORK' && renderList(
                        workStations,
                        [
                            { label: 'Nome', key: 'name' },
                            { label: 'Min. Op.', key: 'minOperators' },
                            { label: 'VS automático (anos)', key: 'requiredExperienceYears' },
                            { label: 'Treino (h)', key: 'trainingDurationHours', render: (i) => i.trainingDurationHours || '-' }
                        ],
                        (idx) => handleMoveStation(idx, 'up', workStations, onUpdateWorkStations),
                        (idx) => handleMoveStation(idx, 'down', workStations, onUpdateWorkStations),
                        '600px'
                    )}
                    {activeTab === 'PERMISSIONS' && (
                        <div className="bg-white rounded border border-slate-300 shadow-sm flex flex-col max-h-[750px]">
                            <div className="shrink-0 bg-white p-6 border-b border-slate-100 rounded-t shadow-sm">
                                <div className="flex items-center justify-between gap-3">
                                    <div>
                                        <h3 className="text-lg font-bold text-slate-800">Permissões por Perfil</h3>
                                        <p className="text-sm text-slate-500">Ajuste quais ações cada perfil pode executar neste setor.</p>
                                    </div>
                                    {canManageSettings && (
                                        <button
                                            onClick={handleSavePermissions}
                                            disabled={isSavingPermissions}
                                            className="bg-blue-600 hover:bg-blue-700 disabled:bg-slate-400 text-white font-bold px-4 py-2 rounded flex items-center gap-2"
                                        >
                                            {isSavingPermissions ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />}
                                            {isSavingPermissions ? 'Salvando...' : 'Salvar Permissões'}
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div className="p-6 flex flex-col min-h-0 flex-1">
                                {isLoadingPermissions ? (
                                    <div className="flex items-center gap-2 text-slate-500 py-10 justify-center">
                                        <Loader2 className="animate-spin" size={18} />
                                        Carregando permissões...
                                    </div>
                                ) : (
                                    <>
                                    {rolesSemMatrizGravada.length > 0 && (
                                        <div className="mb-4 flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4">
                                            <AlertTriangle size={20} className="mt-0.5 shrink-0 text-amber-600" />
                                            <div className="text-sm text-amber-900">
                                                <p className="font-bold">
                                                    {rolesSemMatrizGravada.length === 1
                                                        ? 'Um perfil ainda não tem permissões gravadas neste setor'
                                                        : `${rolesSemMatrizGravada.length} perfis ainda não têm permissões gravadas neste setor`}
                                                    : {rolesSemMatrizGravada.join(', ')}.
                                                </p>
                                                <p className="mt-1">
                                                    As caixas desses perfis mostram o <strong>padrão do sistema</strong>, não o que está salvo —
                                                    e o servidor <strong>nega</strong> toda permissão sem linha gravada. Na prática, quem tem esse
                                                    perfil pode não enxergar aplicativos e telas que aparecem marcados aqui.
                                                    {canManageSettings && ' Clique em "Salvar Permissões" para gravar a matriz como está.'}
                                                </p>
                                            </div>
                                        </div>
                                    )}
                                    <div className="flex-1 min-h-0 overflow-auto custom-scrollbar border border-slate-200 rounded-lg">
                                        <table className="w-full text-left border-collapse">
                                            {/*
                                              O sticky vai nas células, não no <thead>: é o que funciona
                                              de forma confiável entre navegadores. E o contêiner de
                                              rolagem precisa ser este div (altura limitada, os dois
                                              eixos) — um wrapper só com overflow-x ancora o sticky num
                                              elemento que nunca rola verticalmente, e ele nunca gruda.
                                            */}
                                            <thead className="text-xs uppercase text-slate-600">
                                                <tr>
                                                    <th className="sticky top-0 left-0 z-30 p-3 bg-slate-100 border-b border-slate-200">Permissão</th>
                                                    {(Object.keys(permissionMatrix) as UserRole[]).map((role) => (
                                                        <th key={role} className="sticky top-0 z-20 p-3 text-center whitespace-nowrap bg-slate-100 border-b border-slate-200">{role}</th>
                                                    ))}
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {Object.values(Permission).map((perm) => (
                                                    <tr key={perm} className="border-b border-slate-100 group">
                                                        <td className="sticky left-0 z-10 p-3 bg-white group-hover:bg-slate-50 transition-colors">
                                                            <div>
                                                                <div className="font-semibold text-slate-700">{perm.replace(/_/g, ' ')}</div>
                                                                <div className="text-xs text-slate-500 mt-1">{PERMISSION_DESCRIPTIONS[perm]}</div>
                                                            </div>
                                                        </td>
                                                        {(Object.keys(permissionMatrix) as UserRole[]).map((role) => {
                                                            const locked = role === UserRole.ADMIN && perm === Permission.FULL_ACCESS;
                                                            const checked = permissionMatrix[role]?.has(perm as Permission);
                                                            // FULL_ACCESS faz hasPermission retornar true para tudo
                                                            // (utils/permissions.ts). Sem mostrar isso aqui, a matriz
                                                            // exibe a caixa vazia enquanto o papel tem a permissão na
                                                            // prática — e a contradição some no tempo.
                                                            const porFullAccess = !checked
                                                                && perm !== Permission.FULL_ACCESS
                                                                && !!permissionMatrix[role]?.has(Permission.FULL_ACCESS);
                                                            return (
                                                                <td key={`${role}-${perm}`} className="p-2 text-center">
                                                                    <input
                                                                        type="checkbox"
                                                                        disabled={!canManageSettings || locked || porFullAccess}
                                                                        checked={!!checked || porFullAccess}
                                                                        onChange={() => togglePermission(role, perm as Permission)}
                                                                        title={porFullAccess ? 'Concedida por FULL ACCESS' : undefined}
                                                                        className={`w-4 h-4 ${porFullAccess ? 'opacity-40 cursor-help' : ''}`}
                                                                    />
                                                                </td>
                                                            );
                                                        })}
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                    <p className="shrink-0 text-xs text-slate-600 mt-3">
                                        * Administradores sempre terão acesso total a todas as funcionalidades.
                                        Caixas <span className="opacity-40">esmaecidas</span> estão marcadas por
                                        <strong> FULL ACCESS</strong>: o perfil já tem a permissão, mesmo sem ela
                                        estar marcada individualmente.
                                    </p>
                                    </>
                                )}
                            </div>
                        </div>
                    )}
                    {
                        activeTab === 'ADMIN' && renderList(
                            adminStations,
                            [
                                { label: 'Nome', key: 'name' },
                                { label: 'Min. Op.', key: 'minOperators' },
                                { label: 'VS automático (anos)', key: 'requiredExperienceYears' },
                                { label: 'Treino (h)', key: 'trainingDurationHours', render: (i) => i.trainingDurationHours || '-' }
                            ],
                            (idx) => handleMoveStation(idx, 'up', adminStations, onUpdateAdminStations),
                            (idx) => handleMoveStation(idx, 'down', adminStations, onUpdateAdminStations),
                            '600px'
                        )
                    }
                    {activeTab === 'GROUPS' && renderList(shiftGroups, [{ label: 'Nome', key: 'name' }, { label: 'Código', key: 'code' }, { label: 'Cor', key: 'color', render: (item) => (<div className={`w-6 h-6 rounded-full border border-slate-300 shadow-sm ${item.color}`}></div>) }], undefined, undefined, '600px')}
                    {activeTab === 'SHIFTS' && renderList(shifts, [{ label: 'Nome', key: 'name' }, { label: 'Início', key: 'startTime' }, { label: 'Duração (h)', key: 'duration' }], undefined, undefined, '600px')}
                    {activeTab === 'ABSENCES' && (
                        <div className="space-y-6">
                            <div>
                                <h3 className="text-sm font-bold text-slate-500 uppercase mb-3 flex items-center gap-2">
                                    <Shield size={16} className="text-blue-600" /> Ausências Fixas (Sistema)
                                </h3>
                                {renderList(
                                    sortedAbsenceTypes.filter(a => a.protected || ['FÉRIAS', 'FOLGA POR PERMUTA', 'FOLGA BRIGADISTA', 'PARADA', 'PARADA DE MANUTENÇÃO', 'DÉBITO DE HORAS', 'APOSENTADORIA'].includes(a.name)),
                                    [{ label: 'Nome', key: 'name' }, { label: 'Permissão para inserir', key: 'creationRole' }]
                                )}
                            </div>
                            <div className="flex items-center justify-between mb-3 border-b border-slate-100 pb-2">
                                <h3 className="text-sm font-bold text-slate-500 uppercase flex items-center gap-2">
                                    <Users size={16} className="text-slate-400" /> Ausências Personalizadas
                                </h3>
                                {currentTabCanEdit && (
                                    <button
                                        onClick={() => openModal(undefined, 'ADD')}
                                        className="text-blue-600 hover:text-blue-700 font-bold flex items-center gap-1 text-xs uppercase"
                                    >
                                        <Plus size={14} /> Adicionar
                                    </button>
                                )}
                            </div>
                            {renderList(
                                sortedAbsenceTypes.filter(a => !a.protected && !['FÉRIAS', 'FOLGA POR PERMUTA', 'FOLGA BRIGADISTA', 'PARADA', 'PARADA DE MANUTENÇÃO', 'DÉBITO DE HORAS', 'APOSENTADORIA'].includes(a.name)),
                                [{ label: 'Nome', key: 'name' }, { label: 'Permissão para inserir', key: 'creationRole' }]
                            )}
                        </div>
                    )}
                    {activeTab === 'ASSIGNMENTS' && renderList(assignmentTypes, [{ label: 'Nome', key: 'name' }, { label: 'Permissão para inserir', key: 'creationRole' }])}
                    {activeTab === 'RULES' && renderList(
                        vacationRules,
                        [
                            { label: 'Descrição', key: 'description' },
                            {
                                label: 'Período', key: 'period', render: (i) => {
                                    const fmt = (d: number, m: number) => `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
                                    return <div className="text-center">{`${fmt(i.startDay, i.startMonth)} a ${fmt(i.endDay, i.endMonth)}`}</div>;
                                }
                            },
                            { label: 'Peso', key: 'factor', render: (i) => <div className="text-center">{i.factor}</div> }
                        ]
                    )}
                    {activeTab === 'REINFORCEMENTS' && (
                        <div className="space-y-6">
                            {isLoadingJustifications ? (
                                <div className="flex items-center gap-2 text-slate-500"><Loader2 className="animate-spin" size={18} /> Carregando...</div>
                            ) : (
                                renderList(
                                    reinforcementJustifications,
                                    [{ label: 'Motivo', key: 'reason', render: (item) => <span className="uppercase">{item.reason.toUpperCase()}</span> }]
                                )
                            )}
                        </div>
                    )}
                    {activeTab === 'RULES' && (
                        <div className="mt-4 p-4 bg-blue-50 border border-blue-200 rounded text-sm text-blue-800">
                            <strong>Sobre a Pontuação de Penalidade:</strong>
                            <p className="mt-2">
                                Caso o empregado não tenha cadastrado todos os dias de férias utilizados no cálculo do ranking, será utilizado o valor de pontuação máximo das regras cadastradas para os dias restantes.
                            </p>
                        </div>
                    )}

                    {
                        activeTab === 'USERS' && (
                            <div className="space-y-8 pb-10">
                                {isAdmin && (
                                    <div className="bg-white p-6 rounded border border-slate-300 shadow-sm">
                                        <h3 className="font-bold text-lg text-slate-800 mb-4 pb-2 border-b border-slate-200">
                                            Dados do Setor
                                        </h3>
                                        <div className="space-y-4">
                                            <div>
                                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Nome do Setor</label>
                                                <input maxLength={20} value={sectorFormData.name} onChange={e => setSectorFormData({ ...sectorFormData, name: e.target.value.toUpperCase() })} className="w-full border p-2 rounded bg-white uppercase" />
                                            </div>
                                            <div>
                                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Descrição</label>
                                                <input maxLength={100} value={sectorFormData.description} onChange={e => setSectorFormData({ ...sectorFormData, description: e.target.value })} className="w-full border p-2 rounded bg-white" />
                                            </div>
                                            <div>
                                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">Privacidade</label>
                                                <select value={sectorFormData.isPrivate ? 'true' : 'false'} onChange={e => setSectorFormData({ ...sectorFormData, isPrivate: e.target.value === 'true' })} className="w-full border p-2 rounded bg-white">
                                                    <option value="true">Privado (Requer Aprovação)</option>
                                                    <option value="false">Público (Acesso Livre)</option>
                                                </select>
                                            </div>

                                            <div className="flex justify-end pt-2">
                                                {canManageSettings && (
                                                    <button onClick={handleSaveSector} className="bg-blue-600 text-white px-4 py-2 rounded text-sm font-bold hover:bg-blue-700 flex items-center gap-2">
                                                        <Save size={16} /> Salvar Alterações do Setor
                                                    </button>
                                                )}
                                            </div>        </div>
                                    </div>
                                )}

                                {/* ZONA DE PERIGO */}
                                {isAdmin && (
                                    <div className="border border-red-200 bg-red-50 rounded p-6 mt-8">
                                        <h3 className="font-bold text-lg text-red-800 flex items-center gap-2 mb-2">
                                            <AlertTriangle size={20} /> Zona de Perigo
                                        </h3>
                                        <p className="text-sm text-red-700 mb-4">
                                            Ações nesta área podem causar perda irreversível de dados. Prossiga com cautela.
                                        </p>
                                        <button
                                            onClick={handleConfirmDeleteSector}
                                            className="bg-red-600 hover:bg-red-700 text-white font-bold py-2 px-4 rounded flex items-center gap-2 transition-colors"
                                        >
                                            <Trash2 size={18} /> Excluir este Setor
                                        </button>
                                    </div>
                                )}
                            </div>
                        )
                    }

                    {
                        activeTab === 'MEMBERS' && (
                            <div className="space-y-8 pb-10">
                                {/* Resumo de Membros */}
                                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                                    <div className="bg-white p-4 rounded border border-slate-200 shadow-sm flex flex-col justify-center">
                                        <span className="text-[10px] font-bold text-slate-500 uppercase">Total Operacional</span>
                                        <div className="flex items-baseline gap-2">
                                            <span className="text-2xl font-black text-slate-800">{memberStats.totalEmployees}</span>
                                            <span className="text-xs text-slate-500 font-medium">funcionários</span>
                                        </div>
                                    </div>
                                    <div className="bg-white p-4 rounded border border-slate-200 shadow-sm flex flex-col justify-center">
                                        <span className="text-[10px] font-bold text-slate-500 uppercase">Vínculo Usuário</span>
                                        <div className="flex items-baseline gap-2">
                                            <span className="text-2xl font-black text-blue-600">{memberStats.linkedEmployeesCount}</span>
                                            <span className="text-xs text-slate-500 font-medium">({memberStats.linkPercentage}%)</span>
                                        </div>
                                    </div>
                                    <div className="bg-white p-4 rounded border border-slate-200 shadow-sm flex flex-col justify-center border-l-4 border-l-amber-500">
                                        <span className="text-[10px] font-bold text-slate-500 uppercase">Sem Usuário</span>
                                        <div className="flex items-baseline gap-2">
                                            <span className="text-2xl font-black text-amber-600">{memberStats.unlinkedEmployeesCount}</span>
                                            <span className="text-xs text-slate-500 font-medium">pendentes</span>
                                        </div>
                                    </div>
                                    <div className="bg-white p-4 rounded border border-slate-200 shadow-sm flex flex-col justify-center border-l-4 border-l-purple-500">
                                        <span className="text-[10px] font-bold text-slate-500 uppercase">Aguardando Acesso</span>
                                        <div className="flex items-baseline gap-2">
                                            <span className="text-2xl font-black text-purple-600">{memberStats.pendingApprovals}</span>
                                            <span className="text-xs text-slate-500 font-medium">solicitações</span>
                                        </div>
                                    </div>
                                </div>

                                <div>
                                    <h3 className="font-bold text-lg text-slate-800 mb-4">Membros e Permissões</h3>
                                    {renderList(sortedUsers, [
                                        {
                                            label: 'Nome', key: 'name', render: (item) => (
                                                <div className="flex flex-col">
                                                    <span className="font-bold text-slate-800">{item.name}</span>
                                                    <span className="text-[10px] text-slate-500 font-mono uppercase">{item.username}</span>
                                                </div>
                                            )
                                        },
                                        {
                                            label: 'Funcionário', key: 'employeeId', render: (item) => {
                                                const emp = employees.find(e => e.id === item.employeeId);
                                                return <span className="text-slate-700">{emp?.name || '-'}</span>;
                                            }
                                        },
                                        {
                                            label: 'Status', key: 'sectorStatus', render: (i) => (
                                                i.sectorStatus === 'PENDING' ? <span className="text-amber-600 font-bold text-xs bg-amber-100 px-2 py-1 rounded flex items-center gap-1"><AlertCircle size={12} /> Pendente</span>
                                                    : <span className="text-green-600 font-bold text-xs bg-green-100 px-2 py-1 rounded">Ativo</span>
                                            )
                                        },
                                        {
                                            label: 'Perfil', key: 'role', render: (item) => (<span className={`px-2 py-1 rounded text-xs font-bold ${item.role === UserRole.ADMIN ? 'bg-purple-100 text-purple-800' : 'bg-slate-100 text-slate-700'}`}>{item.role}</span>)
                                        },
                                        {
                                            label: 'Último Acesso', key: 'lastAccess', render: (item) => (
                                                <div className="flex flex-col">
                                                    {item.lastAccess ? (
                                                        <>
                                                            <span className="text-slate-700 font-medium">
                                                                {new Date(item.lastAccess).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' })}
                                                            </span>
                                                            <span className="text-[10px] text-slate-500">
                                                                {new Date(item.lastAccess).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                                                            </span>
                                                        </>
                                                    ) : (
                                                        <span className="text-slate-400 italic text-xs">Nunca</span>
                                                    )}
                                                </div>
                                            )
                                        }
                                    ], undefined, undefined, '600px')}
                                </div>
                            </div>
                        )
                    }

                    {/* Seções de Ciclo, Importação, Geral */}
                    {
                        activeTab === 'CYCLE' && (
                            <div className="bg-white p-6 rounded border border-slate-300 shadow-sm">
                                <h3 className="font-bold text-slate-700 mb-4 text-lg border-b border-slate-200 pb-2 flex items-center gap-2">
                                    <History size={20} /> Gerenciador de Versões
                                </h3>
                                <p className="text-sm text-slate-600 mb-4">
                                    Controle de versionamento para ciclos, grupos e turnos. Mudanças futuras não afetam dados históricos.
                                </p>
                                <ShiftCycleManager
                                    shiftCycles={shiftCycles}
                                    shiftGroups={shiftGroups}
                                    shifts={shifts}
                                    sectorId={currentSector.id}
                                    currentUser={currentUser}
                                    onUpdate={(cycles: ShiftCycle[], _groups: ShiftGroupConfig[], _shiftsList: ShiftConfig[], endDateToClear?: string) => {
                                        onUpdateShiftCycle(cycles, endDateToClear);
                                    }}
                                    onTabChange={(tab: any) => setManagerActiveTab(tab)}
                                />
                            </div>
                        )
                    }
                    {
                        activeTab === 'IMPORT' && (
                            <div className="grid grid-cols-1 gap-6">
                                {/* EXPORTAÇÃO PARA O APP OFFLINE DE PESSOAL */}
                                {onExportarOffline && (
                                    <div className="bg-white p-6 rounded border border-slate-300 shadow-sm">
                                        <div className="flex justify-between items-start gap-4 flex-wrap">
                                            <div>
                                                <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2"><FileDown size={20} /> Exportar para o App Offline (Pessoal)</h3>
                                                <p className="text-sm text-slate-500 mt-1">Gera um arquivo com as configurações do setor e os dados de pessoal deste momento, para abrir no app offline (sem servidor). Só leitura — não altera nada aqui.</p>
                                            </div>
                                            <button onClick={() => { void onExportarOffline(); }} className="bg-[#007f3f] text-white font-bold px-4 py-2 rounded flex items-center gap-2 hover:bg-[#006633]">
                                                <FileDown size={16} /> Gerar arquivo
                                            </button>
                                        </div>
                                        {onAplicarResultadoOffline && (
                                            <div className="mt-4 pt-4 border-t border-slate-200 flex justify-between items-start gap-4 flex-wrap">
                                                <div>
                                                    <h4 className="font-bold text-slate-800 flex items-center gap-2"><FileUp size={18} /> Aplicar resultado do app offline</h4>
                                                    <p className="text-sm text-slate-500 mt-1">Depois de operar offline, traga o arquivo <b>resultado-*.json</b> gerado lá para gravar as mudanças aqui. <b>Grava no banco</b> — use só quando o setor esteve pausado no online.</p>
                                                </div>
                                                <label className="cursor-pointer bg-amber-600 text-white font-bold px-4 py-2 rounded flex items-center gap-2 hover:bg-amber-700 whitespace-nowrap">
                                                    <FileUp size={16} /> Aplicar resultado
                                                    <input type="file" accept="application/json,.json" className="hidden"
                                                        onChange={e => { const f = e.target.files?.[0]; if (f) void onAplicarResultadoOffline(f); e.currentTarget.value = ''; }} />
                                                </label>
                                            </div>
                                        )}
                                        {onAlternarPausa && (
                                            <div className="mt-4 pt-4 border-t border-slate-200 flex justify-between items-start gap-4 flex-wrap">
                                                <div>
                                                    <h4 className="font-bold text-slate-800 flex items-center gap-2"><PlugZap size={18} /> Pausar edição online (modo offline)</h4>
                                                    <p className="text-sm text-slate-500 mt-1">
                                                        {onlinePausado
                                                            ? 'O setor está PAUSADO: o app online está somente-leitura para todos. Retome quando terminar de operar offline e aplicar o resultado.'
                                                            : 'Deixa o app online SOMENTE LEITURA para todos, enquanto a edição é feita no app offline de Pessoal. Gere o arquivo acima antes de pausar.'}
                                                    </p>
                                                </div>
                                                <button onClick={() => { void onAlternarPausa(!onlinePausado); }}
                                                    className={`font-bold px-4 py-2 rounded flex items-center gap-2 whitespace-nowrap text-white ${onlinePausado ? 'bg-[#007f3f] hover:bg-[#006633]' : 'bg-amber-600 hover:bg-amber-700'}`}>
                                                    {onlinePausado ? <><Play size={16} /> Retomar online</> : <><Pause size={16} /> Pausar setor</>}
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                )}
                                {/* IMPORTAÇÃO DE FUNCIONÁRIOS */}
                                <div className="bg-white p-6 rounded border border-slate-300 shadow-sm">
                                    <div className="flex justify-between items-start mb-4">
                                        <div>
                                            <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2"><Users size={20} /> Importação de Pessoal (Funcionários)</h3>
                                            <p className="text-sm text-slate-500 mt-1">Cadastre ou atualize funcionários em massa usando uma planilha Excel.</p>
                                        </div>
                                        <button onClick={handleDownloadEmployeeTemplate} className="text-blue-600 hover:underline text-xs flex items-center gap-1"><FileDown size={14} /> Baixar Modelo</button>
                                    </div>

                                    <div className="flex items-center gap-4">
                                        <button
                                            onClick={handleTriggerEmployeeImport}
                                            disabled={isImportingEmployees}
                                            className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-4 rounded flex items-center gap-2 disabled:bg-slate-400"
                                        >
                                            {isImportingEmployees ? <Loader2 size={18} className="animate-spin" /> : <FileUp size={18} />}
                                            {isImportingEmployees ? 'Processando...' : 'Selecionar Arquivo Excel'}
                                        </button>
                                        <input
                                            type="file"
                                            ref={importEmployeeInputRef}
                                            className="hidden"
                                            accept=".xlsx, .xls"
                                            onChange={handleEmployeeFileImport}
                                        />
                                    </div>

                                    {importResultEmployees && (
                                        <div className={`mt-4 p-3 rounded border text-sm ${importResultEmployees.error ? 'bg-red-50 border-red-200 text-red-800' : 'bg-green-50 border-green-200 text-green-800'}`}>
                                            {importResultEmployees.error ? (
                                                <p className="font-bold flex items-center gap-2"><AlertTriangle size={16} /> {importResultEmployees.error}</p>
                                            ) : (
                                                <p className="font-bold flex items-center gap-2"><Check size={16} /> Importação Concluída: {importResultEmployees.success} novos, {importResultEmployees.skipped} ignorados (já existentes).</p>
                                            )}
                                        </div>
                                    )}
                                </div>

                                {/* IMPORTAÇÃO DE REGISTROS */}
                                <div className="bg-white p-6 rounded border border-slate-300 shadow-sm">
                                    <div className="flex justify-between items-start mb-4">
                                        <div>
                                            <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2"><Database size={20} /> Importação de Eventos (Histórico)</h3>
                                            <p className="text-sm text-slate-500 mt-1">Importe PHT, Férias, Afastamentos e outros registros históricos.</p>
                                        </div>
                                        <button onClick={handleDownloadRecordTemplate} className="text-blue-600 hover:underline text-xs flex items-center gap-1"><FileDown size={14} /> Baixar Modelo</button>
                                    </div>

                                    <div className="flex items-center gap-4">
                                        <button
                                            onClick={handleTriggerRecordImport}
                                            disabled={isImportingRecords || isAnalyzingRecords}
                                            className="bg-green-600 hover:bg-green-700 text-white font-bold py-2 px-4 rounded flex items-center gap-2 disabled:bg-slate-400"
                                        >
                                            {isAnalyzingRecords ? <Loader2 size={18} className="animate-spin" /> : <Search size={18} />}
                                            {isAnalyzingRecords ? 'Analisando...' : 'Analisar Arquivo Excel'}
                                        </button>
                                        <input
                                            type="file"
                                            ref={importRecordInputRef}
                                            className="hidden"
                                            accept=".xlsx, .xls"
                                            onChange={handleRecordFileImport}
                                        />
                                    </div>

                                    {analysisResult && (
                                        <div className="mt-6 space-y-4">
                                            <div className="p-4 bg-slate-50 rounded border border-slate-200">
                                                <h4 className="font-bold text-slate-800 mb-3 flex items-center gap-2">
                                                    <AlertCircle size={18} className="text-blue-600" /> Resultado da Análise Pré-Importação
                                                </h4>

                                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                                    {/* Postos */}
                                                    <div className="space-y-2">
                                                        <p className="text-xs font-bold uppercase text-slate-500">Postos de Trabalho</p>
                                                        {analysisResult.workstations.missing.length > 0 ? (
                                                            <div className="text-sm text-amber-700 bg-amber-50 p-2 rounded border border-amber-100">
                                                                <p className="font-bold mb-1">Faltantes no Sistema ({analysisResult.workstations.missing.length}):</p>
                                                                <ul className="list-disc list-inside text-xs">
                                                                    {analysisResult.workstations.missing.map((w, i) => <li key={i}>{w}</li>)}
                                                                </ul>
                                                            </div>
                                                        ) : (
                                                            <p className="text-xs text-green-600 flex items-center gap-1"><CheckCircle size={14} /> Todos os postos existem.</p>
                                                        )}
                                                    </div>

                                                    {/* Grupos */}
                                                    <div className="space-y-2">
                                                        <p className="text-xs font-bold uppercase text-slate-500">Grupos de Turno</p>
                                                        {analysisResult.groups.missing.length > 0 ? (
                                                            <div className="text-sm text-amber-700 bg-amber-50 p-2 rounded border border-amber-100">
                                                                <p className="font-bold mb-1">Faltantes no Sistema ({analysisResult.groups.missing.length}):</p>
                                                                <ul className="list-disc list-inside text-xs">
                                                                    {analysisResult.groups.missing.map((g, i) => <li key={i}>{g}</li>)}
                                                                </ul>
                                                                <p className="text-[10px] mt-1 italic text-amber-600">* Grupos devem ser criados na aba "Ciclo de Turnos".</p>
                                                            </div>
                                                        ) : (
                                                            <p className="text-xs text-green-600 flex items-center gap-1"><CheckCircle size={14} /> Todos os grupos existem.</p>
                                                        )}
                                                    </div>

                                                    {/* Motivos de Ausência */}
                                                    <div className="space-y-2">
                                                        <p className="text-xs font-bold uppercase text-slate-500">Motivos de Ausência</p>
                                                        {analysisResult.absenceTypes.missing.length > 0 ? (
                                                            <div className="text-sm text-amber-700 bg-amber-50 p-2 rounded border border-amber-100">
                                                                <p className="font-bold mb-1">Faltantes no Sistema ({analysisResult.absenceTypes.missing.length}):</p>
                                                                <ul className="list-disc list-inside text-xs">
                                                                    {analysisResult.absenceTypes.missing.map((a, i) => <li key={i}>{a}</li>)}
                                                                </ul>
                                                            </div>
                                                        ) : (
                                                            <p className="text-xs text-green-600 flex items-center gap-1"><CheckCircle size={14} /> Todos os motivos existem.</p>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Itens não utilizados (Sugerir Expurgar) */}
                                                {(analysisResult.workstations.unused.length > 0 || analysisResult.absenceTypes.unused.length > 0) && (
                                                    <div className="mt-4 pt-4 border-t border-slate-200">
                                                        <p className="text-xs font-bold uppercase text-slate-500 mb-2">Itens no Sistema não encontrados no arquivo (Sugerir Inativação/Exclusão)</p>
                                                        <div className="flex flex-wrap gap-2">
                                                            {analysisResult.workstations.unused.map((w, i) => (
                                                                <span key={i} className="text-[10px] bg-slate-100 text-slate-600 px-2 py-1 rounded border border-slate-200 flex items-center gap-1">
                                                                    Posto: {w}
                                                                </span>
                                                            ))}
                                                            {analysisResult.absenceTypes.unused.map((a, i) => (
                                                                <span key={i} className="text-[10px] bg-slate-100 text-slate-600 px-2 py-1 rounded border border-slate-200 flex items-center gap-1">
                                                                    Ausência: {a}
                                                                </span>
                                                            ))}
                                                        </div>
                                                        <p className="text-[10px] text-slate-400 mt-1 italic">* A exclusão de itens deve ser feita manualmente nas abas correspondentes para evitar perda de dados históricos.</p>
                                                    </div>
                                                )}

                                                <div className="mt-6 flex flex-wrap gap-3">
                                                    {(analysisResult.workstations.missing.length > 0 || analysisResult.absenceTypes.missing.length > 0) && (
                                                        <button
                                                            onClick={async () => {
                                                                if (await confirm({ message: 'Deseja criar automaticamente os postos e motivos de ausência faltantes?' })) {
                                                                    // Criar Postos
                                                                    if (analysisResult.workstations.missing.length > 0) {
                                                                        const newStations: WorkStation[] = [
                                                                            ...workStations,
                                                                            ...analysisResult.workstations.missing.map(name => ({
                                                                                id: crypto.randomUUID(),
                                                                                sectorId: currentSector.id,
                                                                                name,
                                                                                type: 'SHIFT' as const,
                                                                                position: workStations.length + 1
                                                                            }))
                                                                        ];
                                                                        onUpdateWorkStations(newStations);
                                                                    }
                                                                    // Criar Motivos
                                                                    if (analysisResult.absenceTypes.missing.length > 0) {
                                                                        const newAbsences: AbsenceType[] = [
                                                                            ...absenceTypes,
                                                                            ...analysisResult.absenceTypes.missing.map(name => ({
                                                                                id: crypto.randomUUID(),
                                                                                sectorId: currentSector.id,
                                                                                name,
                                                                                creationRole: currentUser.role
                                                                            }))
                                                                        ];
                                                                        onUpdateAbsenceTypes(newAbsences);
                                                                    }
                                                                    toast.success('Itens de infraestrutura criados com sucesso.');
                                                                    // Re-analisar após criação
                                                                    if (pendingImportFile) {
                                                                        logger.warn('Re-análise de Excel desabilitada por segurança', { operation: 'reanalyzeRecordExcel' });
                                                                        setAnalysisResult(null);
                                                                    }
                                                                }
                                                            }}
                                                            className="bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold py-2 px-4 rounded flex items-center gap-2"
                                                        >
                                                            <Plus size={16} /> Sincronizar Infraestrutura
                                                        </button>
                                                    )}

                                                    <button
                                                        onClick={handleExecuteRecordImport}
                                                        disabled={isImportingRecords}
                                                        className="bg-green-600 hover:bg-green-700 text-white text-sm font-bold py-2 px-4 rounded flex items-center gap-2 disabled:bg-slate-400"
                                                    >
                                                        {isImportingRecords ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
                                                        {isImportingRecords ? 'Importando...' : 'Confirmar e Importar Eventos'}
                                                    </button>

                                                    <button
                                                        onClick={() => {
                                                            setAnalysisResult(null);
                                                            setPendingImportFile(null);
                                                        }}
                                                        className="text-slate-500 hover:bg-slate-100 text-sm font-bold py-2 px-4 rounded"
                                                    >
                                                        Cancelar
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {importResultRecords && (
                                        <div className={`mt-4 p-3 rounded border text-sm ${importResultRecords.errors.length > 0 ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-green-50 border-green-200 text-green-800'}`}>
                                            <p className="font-bold flex items-center gap-2 mb-1"><Check size={16} /> Processado: {importResultRecords.success} registros inseridos com sucesso.</p>
                                            {importResultRecords.errors.length > 0 && (
                                                <div className="mt-2 pl-2 border-l-2 border-amber-300">
                                                    <p className="font-bold text-xs uppercase mb-1">Erros / Avisos:</p>
                                                    <ul className="list-disc list-inside text-xs space-y-0.5 max-h-64 overflow-y-auto">
                                                        {importResultRecords.errors.map((err, i) => <li key={i}>{err}</li>)}
                                                    </ul>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>

                                {/* IMPORTAÇÃO DE CONHECIMENTOS (MATRIZ) */}
                                <div className="bg-white p-6 rounded border border-slate-300 shadow-sm">
                                    <div className="flex justify-between items-start mb-4">
                                        <div>
                                            <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2"><BookOpen size={20} /> Importação de Conhecimentos (Matriz)</h3>
                                            <p className="text-sm text-slate-500 mt-1">Gere a planilha com todos os empregados e postos que exigem habilitação. Preencha as datas de início e importe para registrar os conhecimentos.</p>
                                        </div>
                                        <button onClick={handleDownloadKnowledgeMatrix} className="text-blue-600 hover:underline text-xs flex items-center gap-1"><FileDown size={14} /> Baixar Planilha Matriz</button>
                                    </div>

                                    <div className="flex items-center gap-4">
                                        <button
                                            onClick={handleTriggerKnowledgeImport}
                                            disabled={isImportingKnowledge}
                                            className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-4 rounded flex items-center gap-2 disabled:bg-slate-400"
                                        >
                                            {isImportingKnowledge ? <Loader2 size={18} className="animate-spin" /> : <Upload size={18} />}
                                            {isImportingKnowledge ? 'Importando...' : 'Selecionar Arquivo Excel'}
                                        </button>
                                        <input
                                            type="file"
                                            ref={importKnowledgeInputRef}
                                            className="hidden"
                                            accept=".xlsx,.xls"
                                            onChange={handleKnowledgeFileImport}
                                        />
                                    </div>

                                    {importResultKnowledge && (
                                        <div className={`mt-4 p-3 rounded border text-sm ${importResultKnowledge.errors.length > 0 ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-green-50 border-green-200 text-green-800'}`}>
                                            <div className="flex items-start justify-between">
                                                <div>
                                                    <p className="font-bold flex items-center gap-2 mb-1">
                                                        <Check size={16} />
                                                        {importResultKnowledge.success} conhecimentos criados{importResultKnowledge.updated > 0 ? `, ${importResultKnowledge.updated} atualizados` : ''}.
                                                    </p>
                                                    {importResultKnowledge.errors.length > 0 && (
                                                        <div className="mt-2 pl-2 border-l-2 border-amber-300">
                                                            <p className="font-bold text-xs uppercase mb-1">Erros / Avisos:</p>
                                                            <ul className="list-disc list-inside text-xs space-y-0.5 max-h-48 overflow-y-auto">
                                                                {importResultKnowledge.errors.map((err, i) => <li key={i}>{err}</li>)}
                                                            </ul>
                                                        </div>
                                                    )}
                                                </div>
                                                <button onClick={() => setImportResultKnowledge(null)} className="text-slate-400 hover:text-slate-600 ml-4"><X size={16} /></button>
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* IMPORTAÇÃO DE FÉRIAS (SAP) */}
                                <div className="bg-white p-6 rounded border border-slate-300 shadow-sm">
                                    <div className="flex justify-between items-start mb-4">
                                        <div>
                                            <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2"><Calendar size={20} /> Importação de Períodos de Férias (SAP)</h3>
                                            <p className="text-sm text-slate-500 mt-1">Importe períodos de férias exportados do SAP. Utiliza a matrícula para vincular ao funcionário.</p>
                                            <p className="text-xs text-slate-400 mt-1">Aceita a exportação completa do SAP ou a planilha resumida: Matrícula, Nome, Data Início Férias, Data Fim Férias (datas como 19.01.2026).</p>
                                        </div>
                                        <button onClick={() => downloadSapVacationTemplate()} className="text-blue-600 hover:underline text-xs flex items-center gap-1 shrink-0"><FileDown size={14} /> Baixar Modelo</button>
                                    </div>

                                    <div className="flex items-center gap-4">
                                        <button
                                            onClick={handleTriggerVacationImport}
                                            disabled={isImportingVacations}
                                            className="bg-purple-600 hover:bg-purple-700 text-white font-bold py-2 px-4 rounded flex items-center gap-2 disabled:bg-slate-400"
                                        >
                                            {isImportingVacations ? <Loader2 size={18} className="animate-spin" /> : <FileUp size={18} />}
                                            {isImportingVacations ? 'Processando...' : 'Selecionar Arquivo Excel'}
                                        </button>
                                        <input
                                            type="file"
                                            ref={importVacationInputRef}
                                            className="hidden"
                                            accept=".xlsx,.xls"
                                            onChange={handleVacationFileImport}
                                        />
                                    </div>

                                    {sapVacationPreview && (
                                        <div className="mt-6 space-y-4">
                                            {/* Resumo */}
                                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                                <div className="bg-green-50 border border-green-200 rounded p-3 text-center">
                                                    <p className="text-2xl font-bold text-green-700">{sapVacationPreview.toImport.length}</p>
                                                    <p className="text-xs text-green-600 mt-1">Para importar</p>
                                                </div>
                                                <div className="bg-slate-50 border border-slate-200 rounded p-3 text-center">
                                                    <p className="text-2xl font-bold text-slate-500">{sapVacationPreview.duplicates.length}</p>
                                                    <p className="text-xs text-slate-500 mt-1">Duplicatas (ignoradas)</p>
                                                </div>
                                                <div className="bg-amber-50 border border-amber-200 rounded p-3 text-center">
                                                    <p className="text-2xl font-bold text-amber-600">{sapVacationPreview.conflicts.length}</p>
                                                    <p className="text-xs text-amber-600 mt-1">Conflitos (decidir)</p>
                                                </div>
                                                <div className="bg-red-50 border border-red-200 rounded p-3 text-center">
                                                    <p className="text-2xl font-bold text-red-500">{sapVacationPreview.notFound.length}</p>
                                                    <p className="text-xs text-red-500 mt-1">Matrícula não encontrada</p>
                                                </div>
                                            </div>

                                            {/* Matrículas não encontradas */}
                                            {sapVacationPreview.notFound.length > 0 && (
                                                <div className="bg-red-50 border border-red-200 rounded p-3">
                                                    <p className="text-xs font-bold text-red-700 uppercase mb-2">Matrículas não encontradas no sistema:</p>
                                                    <ul className="text-xs text-red-600 list-disc list-inside space-y-0.5 max-h-32 overflow-y-auto">
                                                        {sapVacationPreview.notFound.map((r, i) => (
                                                            <li key={i}>{r.matricula} — {r.employeeName}</li>
                                                        ))}
                                                    </ul>
                                                </div>
                                            )}

                                            {/* Conflitos de sobreposição */}
                                            {sapVacationPreview.conflicts.length > 0 && (
                                                <div className="bg-amber-50 border border-amber-200 rounded p-4">
                                                    <p className="text-sm font-bold text-amber-800 flex items-center gap-2 mb-3">
                                                        <AlertTriangle size={16} /> Sobreposições detectadas — decida qual período manter para cada caso:
                                                    </p>
                                                    <div className="overflow-x-auto">
                                                        <table className="w-full text-xs border-collapse">
                                                            <thead>
                                                                <tr className="bg-amber-100 text-amber-800">
                                                                    <th className="text-left p-2 border border-amber-200">Empregado</th>
                                                                    <th className="text-left p-2 border border-amber-200">Período existente</th>
                                                                    <th className="text-left p-2 border border-amber-200">Período importado (SAP)</th>
                                                                    <th className="text-left p-2 border border-amber-200">Decisão</th>
                                                                </tr>
                                                            </thead>
                                                            <tbody>
                                                                {sapVacationPreview.conflicts.map((conflict, i) => {
                                                                    const fmtDate = (d: string) => {
                                                                        if (!d) return '—';
                                                                        const [y, m, day] = d.split('-');
                                                                        return `${day}/${m}/${y}`;
                                                                    };
                                                                    return (
                                                                        <tr key={i} className="border-b border-amber-100">
                                                                            <td className="p-2 border border-amber-200 font-medium">{conflict.employeeName}</td>
                                                                            <td className="p-2 border border-amber-200">{fmtDate(conflict.existingStart)} a {fmtDate(conflict.existingEnd)}</td>
                                                                            <td className="p-2 border border-amber-200">{fmtDate(conflict.incoming.startDate)} a {fmtDate(conflict.incoming.endDate)}</td>
                                                                            <td className="p-2 border border-amber-200">
                                                                                <div className="flex gap-3">
                                                                                    <label className="flex items-center gap-1 cursor-pointer">
                                                                                        <input
                                                                                            type="radio"
                                                                                            name={`conflict-${i}`}
                                                                                            checked={conflict.action === 'keep'}
                                                                                            onChange={() => handleUpdateVacationConflictAction(i, 'keep')}
                                                                                        />
                                                                                        <span className="text-slate-700">Manter existente</span>
                                                                                    </label>
                                                                                    <label className="flex items-center gap-1 cursor-pointer">
                                                                                        <input
                                                                                            type="radio"
                                                                                            name={`conflict-${i}`}
                                                                                            checked={conflict.action === 'replace'}
                                                                                            onChange={() => handleUpdateVacationConflictAction(i, 'replace')}
                                                                                        />
                                                                                        <span className="text-slate-700">Usar importado</span>
                                                                                    </label>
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

                                            <div className="flex gap-3 mt-4">
                                                <button
                                                    onClick={handleConfirmVacationImport}
                                                    disabled={isImportingVacations}
                                                    className="bg-purple-600 hover:bg-purple-700 text-white text-sm font-bold py-2 px-4 rounded flex items-center gap-2 disabled:bg-slate-400"
                                                >
                                                    {isImportingVacations ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
                                                    {isImportingVacations ? 'Importando...' : `Confirmar e Importar (${sapVacationPreview.toImport.length + sapVacationPreview.conflicts.filter(c => c.action === 'replace').length} períodos)`}
                                                </button>
                                                <button
                                                    onClick={() => setSapVacationPreview(null)}
                                                    className="text-slate-500 hover:bg-slate-100 text-sm font-bold py-2 px-4 rounded"
                                                >
                                                    Cancelar
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>

                            </div>
                        )
                    }
                    {
                        activeTab === 'GENERAL' && (
                            <div className="bg-white p-6 rounded border border-slate-300 shadow-sm">
                                <div className="mb-6">
                                    <label className="block text-sm font-bold text-slate-700 mb-1">Máximo de Férias Simultâneas</label>
                                    <input type="number" min="1" max="20" value={generalSettings.maxSimultaneousVacations} onChange={e => onUpdateGeneralSettings({ ...generalSettings, maxSimultaneousVacations: Math.min(20, Math.max(1, parseInt(e.target.value) || 1)) })} className="w-full border p-2 rounded bg-white max-w-xs" />
                                    <p className="text-xs text-slate-500 mt-1">
                                        Quantidade máxima de empregados de férias por dia (1 a 20). Reflete na cor de destaque da planilha de férias.
                                    </p>
                                </div>
                                <div className="mb-6">
                                    <label className="block text-sm font-bold text-slate-700 mb-1">Dias para Cálculo do Ranking de Férias</label>
                                    <input type="number" min="1" max="360" value={generalSettings.rankingDays || 60} onChange={e => onUpdateGeneralSettings({ ...generalSettings, rankingDays: Math.min(360, Math.max(1, parseInt(e.target.value) || 1)) })} className="w-full border p-2 rounded bg-white max-w-xs" />
                                    <p className="text-xs text-slate-500 mt-1">Número de dias de férias retroativos para somar a pontuação (1 a 360).</p>
                                </div>

                                <div className="mb-6 border-t border-slate-100 pt-6">
                                    <div className="flex items-center gap-3">
                                        <div className="relative inline-flex h-6 w-11 items-center rounded-full bg-slate-200 cursor-pointer transition-colors"
                                            style={{ backgroundColor: generalSettings.considerReinforcementRanking ? '#3b82f6' : '#e2e8f0' }}
                                            onClick={() => onUpdateGeneralSettings({ ...generalSettings, considerReinforcementRanking: !generalSettings.considerReinforcementRanking })}
                                        >
                                            <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform duration-200 ease-in-out ${generalSettings.considerReinforcementRanking ? 'translate-x-6' : 'translate-x-1'}`} />
                                        </div>
                                        <div>
                                            <label className="text-sm font-bold text-slate-700 cursor-pointer" onClick={() => onUpdateGeneralSettings({ ...generalSettings, considerReinforcementRanking: !generalSettings.considerReinforcementRanking })}>
                                                Considerar Ranking de Reforços
                                            </label>
                                            <p className="text-xs text-slate-500 mt-0.5">Habilita a verificação de prioridade baseada na última atividade ao inserir novos reforços.</p>
                                        </div>
                                    </div>
                                </div>
                                <div className="mb-6 border-t border-slate-100 pt-6">
                                    <div className="flex items-center gap-3">
                                        <div className="relative inline-flex h-6 w-11 items-center rounded-full bg-slate-200 cursor-pointer transition-colors"
                                            style={{ backgroundColor: generalSettings.showStopToggle ? '#3b82f6' : '#e2e8f0' }}
                                            onClick={() => onUpdateGeneralSettings({ ...generalSettings, showStopToggle: !generalSettings.showStopToggle })}
                                        >
                                            <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform duration-200 ease-in-out ${generalSettings.showStopToggle ? 'translate-x-6' : 'translate-x-1'}`} />
                                        </div>
                                        <div>
                                            <label className="text-sm font-bold text-slate-700 cursor-pointer" onClick={() => onUpdateGeneralSettings({ ...generalSettings, showStopToggle: !generalSettings.showStopToggle })}>
                                                Publicar Parada (Visível para Empregados)
                                            </label>
                                            <p className="text-xs text-slate-500 mt-0.5">Habilita o botão de alternância entre Diário e Parada para o perfil Empregado.</p>
                                        </div>
                                    </div>
                                </div>

                                <div className="mb-6 border-t border-slate-100 pt-6">
                                    <label className="block text-sm font-bold text-slate-700 mb-1">Liberação Automática de Reforço (Dias)</label>
                                    <input type="number" min="0" max="30" value={generalSettings.autoReleaseReinforcementDays || 0} onChange={e => onUpdateGeneralSettings({ ...generalSettings, autoReleaseReinforcementDays: Math.min(30, Math.max(0, parseInt(e.target.value) || 0)) })} className="w-full border p-2 rounded bg-white max-w-xs" />
                                    <p className="text-xs text-slate-500 mt-1">
                                        Quantidade de dias antes da data atual para abrir automaticamente as vagas de reforço para todos os grupos (Status "ABERTO"). (0 a 30)
                                        <br />Defina como 0 para desativar a liberação automática.
                                    </p>
                                </div>
                                <div className="mb-6 border-t border-slate-100 pt-6">
                                    <div className="flex items-center gap-3 mb-4">
                                        <div className="relative inline-flex h-6 w-11 items-center rounded-full bg-slate-200 cursor-pointer transition-colors"
                                            style={{ backgroundColor: generalSettings.sudden_vacancy_countdown_enabled ? '#3b82f6' : '#e2e8f0' }}
                                            onClick={() => onUpdateGeneralSettings({ ...generalSettings, sudden_vacancy_countdown_enabled: !generalSettings.sudden_vacancy_countdown_enabled })}
                                        >
                                            <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform duration-200 ease-in-out ${generalSettings.sudden_vacancy_countdown_enabled ? 'translate-x-6' : 'translate-x-1'}`} />
                                        </div>
                                        <div>
                                            <label className="text-sm font-bold text-slate-700 cursor-pointer" onClick={() => onUpdateGeneralSettings({ ...generalSettings, sudden_vacancy_countdown_enabled: !generalSettings.sudden_vacancy_countdown_enabled })}>
                                                Contador Regressivo para Vagas Repentinas
                                            </label>
                                            <p className="text-xs text-slate-500 mt-0.5">Retarda a abertura automática para grupos não-prioritários quando uma vaga surge por mudança de conhecimento ou ausência.</p>
                                        </div>
                                    </div>
                                    {generalSettings.sudden_vacancy_countdown_enabled && (
                                        <div className="pl-14">
                                            <label className="block text-sm font-bold text-slate-700 mb-1">Carência de Tempo para Abertura (%)</label>
                                            <div className="flex items-center gap-3">
                                                <input
                                                    type="range"
                                                    min="0"
                                                    max="100"
                                                    value={(generalSettings.sudden_vacancy_countdown_percentage || 0.3) * 100}
                                                    onChange={e => onUpdateGeneralSettings({ ...generalSettings, sudden_vacancy_countdown_percentage: parseInt(e.target.value) / 100 })}
                                                    className="w-full max-w-xs h-2 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-blue-600"
                                                />
                                                <span className="text-sm font-bold text-blue-600 min-w-[3rem] text-right">{Math.round((generalSettings.sudden_vacancy_countdown_percentage || 0.3) * 100)}%</span>
                                            </div>
                                            <p className="text-xs text-slate-500 mt-2">
                                                Percentual do tempo restante (desde a abertura até o início do turno) que a vaga ficará exclusiva para indicação do grupo.
                                                <br />Ex: Se faltarem 10h para o turno e configurado 30%, a vaga ficará travada por 3h.
                                            </p>
                                        </div>
                                    )}
                                </div>
                                <div className="mb-6 border-t border-slate-100 pt-6">
                                    <label className="block text-sm font-bold text-slate-700 mb-1">Máximo de Horas de Reforço por Mês</label>
                                    <input type="number" min="0" max="720" value={generalSettings.max_reinforcement_hours_per_month || 40} onChange={e => onUpdateGeneralSettings({ ...generalSettings, max_reinforcement_hours_per_month: Math.min(720, Math.max(0, parseInt(e.target.value) || 0)) })} className="w-full border p-2 rounded bg-white max-w-xs" />
                                    <p className="text-xs text-slate-500 mt-1">
                                        Limite máximo de horas de reforço que um funcionário pode realizar por mês (0 a 720). Considera a duração do turno ou do ADM conforme configuração.
                                    </p>
                                </div>
                                <div className="mb-6 border-t border-slate-100 pt-6">
                                    <label className="block text-sm font-bold text-slate-700 mb-1">Horas de Reforço padrão para ADM</label>
                                    <input type="number" min="1" max="24" value={generalSettings.admin_reinforcement_hours_default || 8} onChange={e => onUpdateGeneralSettings({ ...generalSettings, admin_reinforcement_hours_default: Math.min(24, Math.max(1, parseInt(e.target.value) || 1)) })} className="w-full border p-2 rounded bg-white max-w-xs" />
                                    <p className="text-xs text-slate-500 mt-1">
                                        Número de horas consideradas para cada reforço realizado em postos ADM (1 a 24). Por padrão, 8 horas.
                                    </p>
                                </div>
                                <div className="mb-6 border-t border-slate-100 pt-6">
                                    <label className="block text-sm font-bold text-slate-700 mb-1">Hora de Entrada do ADM</label>
                                    <input
                                        type="time"
                                        value={generalSettings.admin_shift_start_time?.slice(0, 5) || ''}
                                        onChange={e => onUpdateGeneralSettings({ ...generalSettings, admin_shift_start_time: e.target.value || null })}
                                        className="w-full border p-2 rounded bg-white max-w-xs"
                                    />
                                    <p className="text-xs text-slate-500 mt-1">
                                        Horário em que o administrativo entra. O ADM não tem turno cadastrado, então é daqui
                                        que saem o horário do Relatório Mensal e o do lembrete de turno. A saída é calculada
                                        somando as horas acima mais 1h de almoço, que não conta como trabalhada.
                                        Em branco, o ADM não recebe lembrete. Por padrão, 07:45.
                                    </p>
                                </div>
                                <div className="mb-6 border-t border-slate-100 pt-6">
                                    <label className="block text-sm font-bold text-slate-700 mb-1">Máximo de Dias no Futuro para Reforços/Permutas</label>
                                    <input type="number" min="1" max="360" value={generalSettings.max_days_future_reinforcement || 30} onChange={e => onUpdateGeneralSettings({ ...generalSettings, max_days_future_reinforcement: Math.min(360, Math.max(1, parseInt(e.target.value) || 1)) })} className="w-full border p-2 rounded bg-white max-w-xs" />
                                    <p className="text-xs text-slate-500 mt-1">
                                        Número de dias para o futuro em que é permitido adicionar reforços e permutas (1 a 360). Por padrão, 30 dias.
                                    </p>
                                </div>

                                <div className="mb-6 border-t border-slate-100 pt-6" data-testid="config-candidatura">
                                    <span className="block text-sm font-bold text-slate-700 mb-1">🙋🏽 Candidatura a Reforço</span>
                                    <p className="text-xs text-slate-500 mb-2">
                                        O empregado se candidata a uma vaga de reforço (Lista de Reforços e Escala Diária) e a supervisão autoriza
                                        na Escala Diária, vendo os candidatos na ordem em que se candidataram.
                                    </p>
                                    <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden" role="radiogroup" aria-label="Candidatura a reforço">
                                        {([
                                            ['OFF', 'Desligada'],
                                            ['ABERTAS', 'Só vagas abertas'],
                                            ['TODAS', 'Todos os reforços'],
                                        ] as const).map(([valor, rotulo]) => {
                                            const ativo = modoCandidatura(generalSettings) === valor;
                                            return (
                                                <button
                                                    key={valor}
                                                    type="button"
                                                    role="radio"
                                                    aria-checked={ativo}
                                                    onClick={() => onUpdateGeneralSettings({ ...generalSettings, reinforcement_application_mode: valor })}
                                                    className={`px-3 py-1.5 text-sm font-bold border-r last:border-r-0 border-slate-300 ${ativo ? 'bg-blue-500 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                                                >
                                                    {rotulo}
                                                </button>
                                            );
                                        })}
                                    </div>
                                    <p className="text-xs text-slate-500 mt-2">
                                        {modoCandidatura(generalSettings) === 'OFF' && 'Ninguém se candidata. Candidaturas já feitas continuam na Escala Diária para a supervisão decidir.'}
                                        {modoCandidatura(generalSettings) === 'ABERTAS' && 'Só vagas já liberadas, automaticamente ou à mão. Antes disso a vaga é do grupo prioritário, chamado pela supervisão.'}
                                        {modoCandidatura(generalSettings) === 'TODAS' && 'Vagas liberadas, para qualquer grupo; e vagas ainda não liberadas, só para quem é do grupo prioritário delas.'}
                                    </p>
                                </div>

                                <div className="mb-6 border-t border-slate-100 pt-6">
                                    <div className="flex items-start gap-3">
                                        <button
                                            type="button"
                                            role="switch"
                                            aria-checked={generalSettings.auto_month_init_enabled === true}
                                            aria-labelledby="auto-month-init-label"
                                            onClick={() => onUpdateGeneralSettings({ ...generalSettings, auto_month_init_enabled: !generalSettings.auto_month_init_enabled })}
                                            className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${generalSettings.auto_month_init_enabled ? 'bg-blue-500' : 'bg-slate-200'}`}
                                        >
                                            <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform duration-200 ease-in-out ${generalSettings.auto_month_init_enabled ? 'translate-x-6' : 'translate-x-1'}`} />
                                        </button>
                                        <div>
                                            <span id="auto-month-init-label" className="text-sm font-bold text-slate-700">
                                                Inicialização Mensal Automática
                                            </span>
                                            <p className="text-xs text-slate-500 mt-0.5">
                                                Quando hoje + {generalSettings.max_days_future_reinforcement || 30} dias (o prazo acima) entrar num mês novo,
                                                esse mês é montado sozinho, como no botão de Inicialização Mensal com "Limpar e Iniciar". Roda na primeira
                                                vez que alguém que monta a escala abrir o app depois da virada, e só uma vez por mês. Quem está no turno por
                                                reforço ou permuta é mantido. Um mês já inicializado pelo botão não é refeito.
                                            </p>
                                            {generalSettings.auto_month_init_enabled && (() => {
                                                const hoje = getTodayLocal();
                                                const atual = mesAlvo(hoje, generalSettings.max_days_future_reinforcement);
                                                const { mes, data } = proximaVirada(hoje, generalSettings.max_days_future_reinforcement);
                                                const nome = (m: MesAlvo) => new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(new Date(m.year, m.month, 1));
                                                const [a, mm, d] = data.split('-');
                                                return (
                                                    <p className="text-xs text-blue-700 mt-1">
                                                        Mês já no prazo: {nome(atual)}. Próximo: {nome(mes)}, em {d}/{mm}/{a}.
                                                    </p>
                                                );
                                            })()}
                                        </div>
                                    </div>
                                </div>

                                <div className="mb-6 border-t border-slate-100 pt-6">
                                    <label className="block text-sm font-bold text-slate-700 mb-1">Antecedência do Lembrete de Turno (Minutos)</label>
                                    <input type="number" min="0" max="720" step="5" value={generalSettings.shift_notification_lead_minutes || 0} onChange={e => onUpdateGeneralSettings({ ...generalSettings, shift_notification_lead_minutes: Math.min(720, Math.max(0, parseInt(e.target.value) || 0)) })} className="w-full border p-2 rounded bg-white max-w-xs" />
                                    <p className="text-xs text-slate-500 mt-1">
                                        Envia uma notificação no celular do empregado antes do início do turno, informando o posto em que está alocado (0 a 720 minutos).
                                        <br />Defina como 0 para desativar. Cada empregado precisa ativar as notificações no próprio dispositivo (Perfil → Notificações).
                                    </p>
                                </div>

                                <div className="mb-6 border-t border-slate-100 pt-6">
                                    <label className="block text-sm font-bold text-slate-700 mb-1">Guardar o Conteúdo das Notificações Automáticas</label>
                                    <div className="flex items-center gap-3 mt-2">
                                        <div
                                            className="relative inline-flex h-6 w-11 items-center rounded-full cursor-pointer transition-colors"
                                            style={{ backgroundColor: generalSettings.push_log_event_body ? '#3b82f6' : '#e2e8f0' }}
                                            onClick={() => onUpdateGeneralSettings({ ...generalSettings, push_log_event_body: !generalSettings.push_log_event_body })}
                                        >
                                            <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${generalSettings.push_log_event_body ? 'translate-x-6' : 'translate-x-1'}`} />
                                        </div>
                                        <span className="text-sm text-slate-600">
                                            {generalSettings.push_log_event_body ? 'Conteúdo registrado no histórico' : 'Só o título é registrado'}
                                        </span>
                                    </div>
                                    <p className="text-xs text-slate-500 mt-2">
                                        Vale para as notificações automáticas de evento (falta, férias, alteração de escala). O corpo delas cita dados pessoais de terceiros,
                                        e a Central de Notificações é visível a Gerente, Coordenador e Supervisor — não só ao Administrador.
                                        <br />Afeta apenas os envios daqui para a frente: o que já foi enviado sem o conteúdo não pode ser recuperado.
                                    </p>
                                </div>

                                <div className="mb-6 border-t border-slate-100 pt-6">
                                    <h3 className="text-sm font-bold text-slate-700 mb-1">Aplicativos Visíveis no Seletor</h3>
                                    <p className="text-xs text-slate-500 mb-4">
                                        Definido pelo administrador do sistema, no painel de administração da tela inicial.
                                        Aplicativos desligados ficam ocultos para todos os usuários do setor.
                                    </p>
                                    <ul className="space-y-3">
                                        {SECTOR_APPS.map(app => {
                                            const ligado = appHabilitado(generalSettings.enabled_apps, app.key);
                                            return (
                                                <li key={app.key} className="flex items-start gap-3">
                                                    <span className={`mt-0.5 shrink-0 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${ligado ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-500 border border-slate-200'}`}>
                                                        {ligado ? 'Ligado' : 'Desligado'}
                                                    </span>
                                                    <div>
                                                        <p className="text-sm font-bold text-slate-700">{app.label}</p>
                                                        <p className="text-xs text-slate-500 mt-0.5">{app.descricao}</p>
                                                    </div>
                                                </li>
                                            );
                                        })}
                                    </ul>
                                </div>

                                <div className="mb-6 border-t border-slate-100 pt-6">
                                    <div className="flex justify-between items-center mb-4">
                                        <div>
                                            <h3 className="text-sm font-bold text-slate-700">Feriados Regionais / Extras</h3>
                                            <p className="text-xs text-slate-500">Adicione feriados que afetam o expediente ADM neste setor.</p>
                                        </div>
                                        <button
                                            onClick={() => {
                                                const currentHolidays = sectorFormData.extra_holidays || [];
                                                setSectorFormData({
                                                    ...sectorFormData,
                                                    extra_holidays: [...currentHolidays, { day: 1, month: 1, name: 'Novo Feriado' }]
                                                });
                                            }}
                                            className="text-xs bg-blue-50 text-blue-600 px-2 py-1 rounded border border-blue-200 hover:bg-blue-100 flex items-center gap-1"
                                        >
                                            <Plus size={14} /> Adicionar
                                        </button>
                                    </div>

                                    <div className="space-y-3">
                                        {(sectorFormData.extra_holidays || []).length === 0 && (
                                            <p className="text-xs text-slate-400 italic">Nenhum feriado extra cadastrado.</p>
                                        )}
                                        {(sectorFormData.extra_holidays || []).map((holiday, idx) => (
                                            <div key={idx} className="flex items-center gap-2 bg-slate-50 p-2 rounded border border-slate-200">
                                                <div className="flex flex-col flex-1">
                                                    <input
                                                        type="text"
                                                        placeholder="Nome do Feriado"
                                                        value={holiday.name}
                                                        onChange={(e) => {
                                                            const newHolidays = [...(sectorFormData.extra_holidays || [])];
                                                            newHolidays[idx].name = e.target.value;
                                                            setSectorFormData({ ...sectorFormData, extra_holidays: newHolidays });
                                                        }}
                                                        className="text-sm font-medium bg-transparent border-none focus:ring-0 p-0"
                                                    />
                                                    <div className="flex items-center gap-2 mt-1">
                                                        <div className="flex items-center gap-1">
                                                            <span className="text-[10px] text-slate-500 uppercase font-bold">Dia:</span>
                                                            <input
                                                                type="number"
                                                                min="1"
                                                                max={getDaysInMonth(holiday.month)}
                                                                value={holiday.day}
                                                                onChange={(e) => {
                                                                    const newHolidays = [...(sectorFormData.extra_holidays || [])];
                                                                    const maxDays = getDaysInMonth(holiday.month);
                                                                    newHolidays[idx].day = Math.min(parseInt(e.target.value) || 1, maxDays);
                                                                    setSectorFormData({ ...sectorFormData, extra_holidays: newHolidays });
                                                                }}
                                                                className="w-10 text-[11px] p-0.5 border rounded"
                                                            />
                                                        </div>
                                                        <div className="flex items-center gap-1">
                                                            <span className="text-[10px] text-slate-500 uppercase font-bold">Mês:</span>
                                                            <select
                                                                value={holiday.month}
                                                                onChange={(e) => {
                                                                    const newHolidays = [...(sectorFormData.extra_holidays || [])];
                                                                    const month = parseInt(e.target.value);
                                                                    const maxDays = getDaysInMonth(month);
                                                                    newHolidays[idx].month = month;
                                                                    if (newHolidays[idx].day > maxDays) {
                                                                        newHolidays[idx].day = maxDays;
                                                                    }
                                                                    setSectorFormData({ ...sectorFormData, extra_holidays: newHolidays });
                                                                }}
                                                                className="text-[11px] p-0.5 border rounded"
                                                            >
                                                                {['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'].map((m, i) => (
                                                                    <option key={m} value={i + 1}>{m}</option>
                                                                ))}
                                                            </select>
                                                        </div>
                                                    </div>
                                                </div>
                                                <button
                                                    onClick={() => {
                                                        const newHolidays = (sectorFormData.extra_holidays || []).filter((_, i) => i !== idx);
                                                        setSectorFormData({ ...sectorFormData, extra_holidays: newHolidays });
                                                    }}
                                                    className="text-slate-400 hover:text-red-500 p-1"
                                                >
                                                    <Trash2 size={16} />
                                                </button>
                                            </div>
                                        ))}
                                    </div>

                                    {(sectorFormData.extra_holidays || []).length > 0 && (
                                        <div className="mt-4 flex justify-end">
                                            <button
                                                onClick={handleSaveSector}
                                                className="bg-slate-800 text-white px-4 py-2 rounded-lg text-sm flex items-center gap-2 hover:bg-slate-700 transition-colors"
                                            >
                                                <Save size={16} /> Salvar Feriados
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )
                    }

                    {/* MODAL DE CONFIRMAÇÃO DE EXCLUSÃO DE SETOR */}
                    {
                        isDeleteSectorModalOpen && (
                            <div className="fixed inset-0 bg-black/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
                                <div className="bg-white rounded-lg shadow-2xl w-full max-w-md overflow-hidden border border-red-200">
                                    <div className="bg-red-50 p-6 text-center border-b border-red-100">
                                        <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
                                            <AlertTriangle size={32} className="text-red-600" />
                                        </div>
                                        <h3 className="font-bold text-xl text-red-800 mb-2">Excluir Setor Definitivamente?</h3>
                                        <p className="text-sm text-red-700/80">
                                            Você está prestes a apagar o setor <br />
                                            <span className="font-bold text-red-900 bg-red-100 px-1 rounded">{currentSector.name}</span>
                                        </p>
                                    </div>
                                    <div className="p-6 bg-white">
                                        <p className="text-sm text-slate-600 mb-4 text-center">
                                            Esta ação apagará <strong>permanentemente</strong> todos os funcionários, escalas, histórico e configurações deste setor. <br /><br />
                                            <span className="font-bold">Esta ação não pode ser desfeita.</span>
                                        </p>
                                        <div className="flex gap-3 justify-center">
                                            <button
                                                onClick={() => setIsDeleteSectorModalOpen(false)}
                                                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded font-bold text-sm transition-colors"
                                            >
                                                Cancelar
                                            </button>
                                            <button
                                                onClick={executeSectorDeletion}
                                                className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded font-bold text-sm flex items-center gap-2 shadow-lg shadow-red-200 transition-colors"
                                            >
                                                <Trash2 size={16} /> Sim, Excluir Tudo
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )
                    }

                    {/* MODAL DE EDIÇÃO/ADIÇÃO */}
                    {isModalOpen && (
                        <div className="fixed inset-0 bg-black/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
                            <div className="bg-white rounded shadow-lg w-full max-w-md overflow-hidden">
                                <div className="bg-slate-100 p-4 border-b border-slate-200 flex justify-between items-center">
                                    <h3 className="font-bold text-slate-700">{modalMode === 'ADD' ? 'Adicionar' : (currentTabCanEdit ? 'Editar' : 'Visualizar Detalhes')}</h3>
                                    <button onClick={() => setIsModalOpen(false)}><X size={20} className="text-slate-500 hover:text-red-500" /></button>
                                </div>
                                <div className={`p-6 ${!currentTabCanEdit ? 'pointer-events-none opacity-80' : ''}`}>{renderModalContent()}</div>
                                <div className="bg-slate-50 p-4 border-t border-slate-200 flex justify-end gap-2">
                                    <button onClick={() => setIsModalOpen(false)} className="px-4 py-2 text-slate-600 hover:bg-slate-200 rounded">Fechar</button>
                                    {currentTabCanEdit && (
                                        <button onClick={handleSave} disabled={salvandoModal} className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 flex items-center gap-2 font-bold disabled:opacity-50 disabled:cursor-wait">{salvandoModal ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />} Salvar</button>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* MODAL DE CONFIGURAÇÕES VERSIONADAS */}
                    {isConfigModalOpen && selectedStationForConfig && (
                        <div className="fixed inset-0 bg-black/60 z-[70] flex items-center justify-center p-4 backdrop-blur-sm overflow-y-auto">
                            <div className="bg-white rounded shadow-lg w-full max-w-4xl my-8">
                                <div className="bg-slate-100 p-4 border-b border-slate-200 flex justify-between items-center">
                                    <h3 className="font-bold text-slate-700">Configurações Versionadas - {selectedStationForConfig.name}</h3>
                                    <button onClick={() => setIsConfigModalOpen(false)}><X size={20} className="text-slate-500 hover:text-red-500" /></button>
                                </div>
                                <div className="p-6 max-h-[70vh] overflow-y-auto">
                                    <WorkstationConfigManager
                                        workStations={workStations}
                                        adminStations={adminStations}
                                        onConfigurationChanged={onConfigurationChanged}
                                        selectedStationId={selectedStationForConfig.id}
                                        sectorId={currentSector.id}
                                        userId={currentUser.id}
                                    />
                                </div>
                                <div className="bg-slate-50 p-4 border-t border-slate-200 flex justify-end gap-2">
                                    <button onClick={() => setIsConfigModalOpen(false)} className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 font-bold">Fechar</button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </div >
        </div >
    );
};

export default SettingsView;
