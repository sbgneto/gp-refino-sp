
import { Employee, ShiftGroupConfig, WorkStation, ShiftConfig, AbsenceType, AssignmentType, VacationScoreRule, ShiftCycle, GeneralSettings, User, UserRole, Sector, SectorMember } from './types';

// ID do Setor Padrão para migração
const DEFAULT_SECTOR_ID = '1';

// CONSTANTES DO SISTEMA (Legado/Global - Prefira usar getSectorSystemIds)
export const SYSTEM_IDS = {
    EMPLOYEE_SYSTEM: '00000000-0000-0000-0000-000000000001',
    STATION_RELEASE_MARKER: '00000000-0000-0000-0000-000000000002',
    STATION_TRAINING: '00000000-0000-0000-0000-000000000003',
    STATION_ADM_TRAINING: '00000000-0000-0000-0000-000000000004',
    STATION_EXTRAS: '00000000-0000-0000-0000-000000000005'
};

/**
 * Sentinela gravado em `details.admStationId` (PHT / PHTT / Reforço) quando o
 * empregado é deslocado para o ADM sem posto fixo — fica "disponível" para
 * funções administrativas. Não existe linha correspondente em `work_stations`.
 */
export const ADM_EXTRA_STATION_ID = 'EXTRA';

/**
 * Rótulo único do ADM sem posto fixo. Relatório mensal e estatísticas de postos
 * leem daqui para não divergirem sobre o mesmo dia.
 */
export const ADM_EXTRA_STATION_LABEL = 'ADM / EXTRA';

/**
 * Retorna os IDs de sistema específicos para um setor.
 * Útil para garantir que cada setor tenha suas entidades "SYSTEM" registradas.
 */
export const getSectorSystemIds = (sectorId: string) => {
    if (!sectorId || sectorId === '1') return SYSTEM_IDS;

    // Gerar IDs determinísticos baseados no sectorId
    // xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
    const prefix = sectorId.substring(0, 35);
    return {
        EMPLOYEE_SYSTEM: prefix + '1',
        STATION_RELEASE_MARKER: prefix + '2',
        STATION_TRAINING: prefix + '3',
        STATION_ADM_TRAINING: prefix + '4',
        STATION_EXTRAS: prefix + '5'
    };
};

/**
 * O empregado técnico que o app cria em todo setor (`SYS` / `SYSTEM`, ver
 * `App.tsx`) para ancorar alocações de sistema. Não é uma pessoa: fica fora
 * de listas de pessoal, como o Mapa de Proficiência. Casa pelo id do setor,
 * pelo id legado global e pelo nome — a mesma combinação que
 * `reinforcementUtils` já usava.
 */
export const isSystemEmployee = (emp: Pick<Employee, 'id' | 'sectorId' | 'name' | 'shortName'>): boolean =>
    emp.id === getSectorSystemIds(emp.sectorId).EMPLOYEE_SYSTEM ||
    emp.id === SYSTEM_IDS.EMPLOYEE_SYSTEM ||
    emp.shortName === 'SYS' ||
    emp.shortName === 'SYSTEM' ||
    emp.name === 'SYSTEM';

// --- SETORES ---
export const DEFAULT_SECTORS: Sector[] = [
    {
        id: DEFAULT_SECTOR_ID,
        name: 'Setor Modelo',
        description: 'Setor de exemplo',
        ownerId: '1', // Admin
        creationRole: UserRole.ADMIN,
        isPrivate: true,
        members: [
            { userId: '1', role: UserRole.ADMIN, status: 'ACTIVE' },
            { userId: '2', role: UserRole.GERENTE, status: 'ACTIVE' },
            { userId: '3', role: UserRole.COORDENADOR, status: 'ACTIVE' },
            { userId: '4', role: UserRole.SUPERVISOR, status: 'ACTIVE' },
            { userId: '5', role: UserRole.EMPREGADO, status: 'ACTIVE' },
        ]
    }
];

// Grupos e Turnos padrão (agora embutidos em ShiftCycle)
export const DEFAULT_SHIFTS: ShiftConfig[] = [
    { id: 'DIA', name: 'DIA', startTime: '07:45', duration: 12 },
    { id: 'NOITE', name: 'NOITE', startTime: '19:45', duration: 12 },
];

export const DEFAULT_SHIFT_GROUPS: ShiftGroupConfig[] = [
    { id: 'G1', name: 'GRUPO 1', code: 'G1', color: 'bg-blue-300' },
    { id: 'G2', name: 'GRUPO 2', code: 'G2', color: 'bg-green-300' },
    { id: 'G3', name: 'GRUPO 3', code: 'G3', color: 'bg-yellow-300' },
    { id: 'G4', name: 'GRUPO 4', code: 'G4', color: 'bg-purple-400' },
    { id: 'G5', name: 'GRUPO 5', code: 'G5', color: 'bg-orange-300' },
];

export const DEFAULT_WORK_STATIONS: WorkStation[] = [
    { id: '1', sectorId: DEFAULT_SECTOR_ID, name: 'DESTILAÇÃO', type: 'SHIFT', position: 0 },
    { id: '2', sectorId: DEFAULT_SECTOR_ID, name: 'CRAQUEAMENTO', type: 'SHIFT', position: 1 },
    { id: '3', sectorId: DEFAULT_SECTOR_ID, name: 'TRATAMENTO', type: 'SHIFT', position: 2 },
    { id: '4', sectorId: DEFAULT_SECTOR_ID, name: 'UTILIDADES', type: 'SHIFT', position: 3 },
    { id: '5', sectorId: DEFAULT_SECTOR_ID, name: 'MOVIMENTAÇÃO', type: 'SHIFT', position: 4 },
];

export const DEFAULT_ADMIN_STATIONS: WorkStation[] = [
    { id: 'adm-1', sectorId: DEFAULT_SECTOR_ID, name: 'OPMAN U-01', type: 'ADMIN', position: 0 },
    { id: 'adm-2', sectorId: DEFAULT_SECTOR_ID, name: 'OPMAN U-02', type: 'ADMIN', position: 1 },
    { id: 'adm-3', sectorId: DEFAULT_SECTOR_ID, name: 'COORDENAÇÃO', type: 'ADMIN', position: 2 },
    { id: 'adm-treino', sectorId: DEFAULT_SECTOR_ID, name: 'TREINAMENTO', type: 'ADMIN', position: 3 },
];

const generateCycleMatrices = () => {
    const workSeq = [2, 3, 4, 3, 4, 3, 5, 4, 5, 4, 1, 5, 1, 5, 1, 2, 3, 2, 3, 2, 4, 3, 4, 3, 5, 4, 5, 4, 5, 1, 2, 1, 2, 1, 3, 2, 3, 2, 4, 3, 4, 3, 4, 5, 1, 5, 1, 5, 2, 1, 2, 1, 3, 2, 3, 2, 3, 4, 5, 4, 5, 4, 1, 5, 1, 5, 2, 1, 2, 1];
    const refSeq = [4, 1, 2, 1, 5, 2, 1, 3, 1, 3, 2, 4, 3, 2, 3, 5, 1, 5, 4, 1, 5, 2, 5, 2, 1, 3, 2, 1, 2, 4, 5, 4, 3, 5, 4, 1, 4, 1, 5, 2, 1, 5, 1, 3, 4, 3, 2, 4, 3, 5, 3, 5, 4, 1, 5, 4, 5, 2, 3, 2, 1, 3, 2, 4, 2, 4, 3, 5, 4, 3];

    const matrix: Record<number, Record<string, string>> = {};
    const refMatrix: Record<number, Record<string, string>> = {};

    for (let i = 0; i < 35; i++) {
        const idx1 = i * 2;
        const idx2 = i * 2 + 1;

        matrix[i] = {
            'DIA': `G${workSeq[idx1]}`,
            'NOITE': `G${workSeq[idx2]}`
        };

        refMatrix[i] = {
            'DIA': `G${refSeq[idx1]}`,
            'NOITE': `G${refSeq[idx2]}`
        };
    }
    return { matrix, refMatrix };
};

const { matrix, refMatrix } = generateCycleMatrices();

export const DEFAULT_SHIFT_CYCLE: ShiftCycle = {
    id: '1',
    sectorId: DEFAULT_SECTOR_ID,
    baseDate: '2022-02-18',
    cycleLength: 35,
    hasReinforcement: true,
    matrix: matrix,
    reinforcementMatrix: refMatrix,
    groups: DEFAULT_SHIFT_GROUPS,
    shiftsConfig: DEFAULT_SHIFTS,
    effectiveFrom: '2022-02-18'
};

export const DEFAULT_ABSENCE_TYPES: AbsenceType[] = [
    { id: '1', sectorId: DEFAULT_SECTOR_ID, name: 'FALTA', creationRole: UserRole.SUPERVISOR },
    { id: '2', sectorId: DEFAULT_SECTOR_ID, name: 'FÉRIAS', creationRole: UserRole.SUPERVISOR, protected: true },
    { id: '3', sectorId: DEFAULT_SECTOR_ID, name: 'FOLGA BRIGADISTA', creationRole: UserRole.GERENTE, protected: true },
    { id: '4', sectorId: DEFAULT_SECTOR_ID, name: 'LICENÇA MÉDICA', creationRole: UserRole.SUPERVISOR },
    { id: '5', sectorId: DEFAULT_SECTOR_ID, name: 'OUTRO', creationRole: UserRole.SUPERVISOR },
    { id: '6', sectorId: DEFAULT_SECTOR_ID, name: 'PARADA', creationRole: UserRole.SUPERVISOR, protected: true },
    { id: '7', sectorId: DEFAULT_SECTOR_ID, name: 'SINDICATO', creationRole: UserRole.SUPERVISOR },
    { id: '8', sectorId: DEFAULT_SECTOR_ID, name: 'TLT', creationRole: UserRole.SUPERVISOR },
    { id: '9', sectorId: DEFAULT_SECTOR_ID, name: 'TRE / TSE', creationRole: UserRole.GERENTE },
    { id: '10', sectorId: DEFAULT_SECTOR_ID, name: 'VIAGEM', creationRole: UserRole.SUPERVISOR },
    { id: '11', sectorId: DEFAULT_SECTOR_ID, name: 'FOLGA POR PERMUTA', creationRole: UserRole.SUPERVISOR, protected: true },
    { id: '12', sectorId: DEFAULT_SECTOR_ID, name: 'DÉBITO DE HORAS', creationRole: UserRole.SUPERVISOR, protected: true },
    { id: '13', sectorId: DEFAULT_SECTOR_ID, name: 'APOSENTADORIA', creationRole: UserRole.GERENTE, protected: true, noEndDate: true },
];

export const DEFAULT_ASSIGNMENT_TYPES: AssignmentType[] = [
    { id: '1', sectorId: DEFAULT_SECTOR_ID, name: 'BRIGADISTA', creationRole: UserRole.GERENTE, protected: true },
];

export const DEFAULT_VACATION_RULES: VacationScoreRule[] = [
    {
        id: '1',
        sectorId: DEFAULT_SECTOR_ID,
        description: 'Janeiro e Fevereiro',
        startDay: 1, startMonth: 1,
        endDay: 29, endMonth: 2,
        factor: 5
    },
    {
        id: '2',
        sectorId: DEFAULT_SECTOR_ID,
        description: '1ª Quinzena de Março',
        startDay: 1, startMonth: 3,
        endDay: 15, endMonth: 3,
        factor: 3
    },
    {
        id: '3',
        sectorId: DEFAULT_SECTOR_ID,
        description: '2ª Quinzena de Julho',
        startDay: 16, startMonth: 7,
        endDay: 31, endMonth: 7,
        factor: 2.5
    },
    {
        id: '4',
        sectorId: DEFAULT_SECTOR_ID,
        description: '2ª Quinzena de Dezembro',
        startDay: 16, startMonth: 12,
        endDay: 31, endMonth: 12,
        factor: 4
    }
];

export const DEFAULT_GENERAL_SETTINGS: GeneralSettings = {
    sectorId: DEFAULT_SECTOR_ID,
    maxSimultaneousVacations: 1,
    rankingDays: 60,
    rankingDefaultScore: 1,
    autoReleaseReinforcementDays: 7, // Padrão 7 dias para liberação automática
    max_reinforcements_per_month: 5, // Mantido para compatibilidade
    max_reinforcement_hours_per_month: 40, // 5 reforços x 8h = 40h
    admin_reinforcement_hours_default: 8, // ADM reforço é 8h
    max_days_future_reinforcement: 30, // Dias máximos no futuro permitidos para reforços/permutas
    auto_month_init_enabled: false, // Inicialização mensal automática (por setor)
    reinforcement_application_mode: 'OFF', // Candidatura a reforço 🙋🏽 (por setor)
    online_pausado: false, // Setor em modo offline (app online somente-leitura)
    showDailyScheduleTooltip: false, // Padrão Desabilitado
    showConsecutiveDaysIndicator: false, // Padrão Desabilitado
    showStopToggle: false, // Padrão Desabilitado (Não publicado)
    showStationAffinity: false, // Padrão Desabilitado
    showNonPriorityReinforcementWarning: false, // Padrão Desabilitado
    considerReinforcementRanking: true, // Padrão Habilitado
    sudden_vacancy_countdown_enabled: false,
    sudden_vacancy_countdown_percentage: 0.3,
    shift_notification_lead_minutes: 0, // Lembrete de turno desativado por padrão
    push_log_event_body: false, // Corpo de notificação automática não é guardado por padrão
    enabled_apps: {
        GP: true,
        CHECKLIST: true,
        AMOSTRAS: false,
    },
};

// --- USUÁRIOS (GLOBAL) ---
// NOTA DE SEGURANÇA: Credenciais hardcoded removidas por segurança.
// Use autenticação do Supabase exclusivamente.
// Para ambiente de desenvolvimento, configure .env.local com credenciais seguras.
export const DEFAULT_USERS: User[] = [
    // Usuários serão criados via Supabase Auth - não usar credenciais hardcoded
];

// Sem funcionários padrão inicialmente para manter limpo
export const EMPLOYEES: Employee[] = [];

// --- CONSTANTES DE LOCALIZAÇÃO (pt-BR) ---
export const MONTHS = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

export const DAYS_OF_WEEK = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];