import { UserRole } from '../types';

/**
 * Definição das permissões disponíveis no sistema.
 */
export const Permission = {
    // Acesso total
    FULL_ACCESS: 'FULL_ACCESS',

    // Configurações
    MANAGE_SECTOR_SETTINGS: 'MANAGE_SECTOR_SETTINGS', // Criar/Editar/Excluir regras, turnos, grupos

    // Gestão de Pessoas
    MANAGE_EMPLOYEES_SENSITIVE: 'MANAGE_EMPLOYEES_SENSITIVE', // Criar, Inativar, Editar Dados Pessoais (Endereço, etc)
    MANAGE_EMPLOYEES_LIFECYCLE: 'MANAGE_EMPLOYEES_LIFECYCLE', // Criar e Inativar/Ativar Empregado (Restrito)
    MANAGE_EMPLOYEES_RECORDS: 'MANAGE_EMPLOYEES_RECORDS', // Lançar Férias, PHT, Faltas
    MANAGE_CLOSED_RECORDS: 'MANAGE_CLOSED_RECORDS', // Editar ou excluir registros encerrados (passado)
    VIEW_EMPLOYEES: 'VIEW_EMPLOYEES',

    // Gestão de Acesso
    MANAGE_SECTOR_MEMBERS: 'MANAGE_SECTOR_MEMBERS', // Aprovar/Bloquear usuários do sistema no setor
    MANAGE_ROLE_DELEGATIONS: 'MANAGE_ROLE_DELEGATIONS', // Delegar funções temporariamente

    // Escala
    MANAGE_SCHEDULE: 'MANAGE_SCHEDULE', // Alterar alocações diárias
    VIEW_SCHEDULE: 'VIEW_SCHEDULE',

    // Conformidade trabalhista (7º dia, interstício, horas extras)
    AUTHORIZE_LABOR_EXCEPTIONS: 'AUTHORIZE_LABOR_EXCEPTIONS', // Autorizar 7º dia consecutivo e HE acima do limite
    VIEW_LABOR_COMPLIANCE: 'VIEW_LABOR_COMPLIANCE', // Ver a tela de Conformidade Trabalhista

    // Relatórios e Análises
    VIEW_STATISTICS: 'VIEW_STATISTICS', // Visualizar painel de estatísticas
    VIEW_RECORDS: 'VIEW_RECORDS', // Visualizar lista de registros/ocorrências
    EDIT_RECORDS: 'EDIT_RECORDS', // Editar registros na aba de registros

    // Checklist
    VIEW_CHECKLIST: 'VIEW_CHECKLIST',
    MANAGE_CHECKLIST: 'MANAGE_CHECKLIST',
    VIEW_INSPECTION: 'VIEW_INSPECTION',

    // Amostras
    VIEW_AMOSTRAS: 'VIEW_AMOSTRAS',
    MANAGE_AMOSTRAS: 'MANAGE_AMOSTRAS',

    // Draft
    VIEW_DRAFT: 'VIEW_DRAFT',

    // Nível de Proficiência (PE-2REF-00190)
    VIEW_PROFICIENCY_MAP: 'VIEW_PROFICIENCY_MAP', // Ver o Mapa de Proficiência do setor
    EDIT_PROFICIENCY: 'EDIT_PROFICIENCY', // Avaliar nível (VB–VP) e habilitar Instrutor
    MANAGE_PROFICIENCY_HISTORY: 'MANAGE_PROFICIENCY_HISTORY', // Editar/excluir linhas do histórico de proficiência

    // Controle de Período Restrito
    MANAGE_HALF_PERIOD_RECORDS: 'MANAGE_HALF_PERIOD_RECORDS',

    // Posição Fixa
    MANAGE_FIXED_POSITION: 'MANAGE_FIXED_POSITION', // Associar posto fixo a um empregado

    // Notificações Push
    VIEW_PUSH_NOTIFICATIONS: 'VIEW_PUSH_NOTIFICATIONS', // Ver a Central de Notificações Push
    MANAGE_PUSH_NOTIFICATIONS: 'MANAGE_PUSH_NOTIFICATIONS', // Compor e disparar notificações
} as const;

export type Permission = typeof Permission[keyof typeof Permission];

const ROLE_HIERARCHY: Record<UserRole, number> = {
    [UserRole.ADMIN]: 100,
    [UserRole.GERENTE]: 80,
    [UserRole.COORDENADOR]: 60,
    [UserRole.SUPERVISOR]: 40,
    [UserRole.FACILITADOR]: 25,
    [UserRole.EMPREGADO]: 10
};

export const ROLE_LABELS: Record<string, string> = {
    [UserRole.ADMIN]: 'Administrador',
    [UserRole.GERENTE]: 'Gerente',
    [UserRole.COORDENADOR]: 'Coordenador',
    [UserRole.SUPERVISOR]: 'Supervisor',
    [UserRole.FACILITADOR]: 'Facilitador',
    [UserRole.EMPREGADO]: 'Empregado',
};

// Mapa padrão usado como fallback e como default ao criar novos setores.
export const DEFAULT_ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
    [UserRole.ADMIN]: Object.values(Permission),
    [UserRole.GERENTE]: [
        Permission.VIEW_EMPLOYEES,
        Permission.VIEW_SCHEDULE,
        Permission.MANAGE_EMPLOYEES_RECORDS,
        Permission.MANAGE_CLOSED_RECORDS,
        Permission.MANAGE_SCHEDULE,
        Permission.MANAGE_EMPLOYEES_LIFECYCLE,
        Permission.MANAGE_SECTOR_SETTINGS,
        Permission.MANAGE_EMPLOYEES_SENSITIVE,
        Permission.MANAGE_SECTOR_MEMBERS,
        Permission.MANAGE_ROLE_DELEGATIONS,
        Permission.VIEW_STATISTICS,
        Permission.VIEW_RECORDS,
        Permission.EDIT_RECORDS,
        Permission.VIEW_CHECKLIST,
        Permission.MANAGE_CHECKLIST,
        Permission.VIEW_INSPECTION,
        Permission.VIEW_AMOSTRAS,
        Permission.MANAGE_AMOSTRAS,
        Permission.VIEW_DRAFT,
        Permission.VIEW_PROFICIENCY_MAP,
        Permission.EDIT_PROFICIENCY,
        Permission.MANAGE_PROFICIENCY_HISTORY,
        Permission.MANAGE_HALF_PERIOD_RECORDS,
        Permission.MANAGE_FIXED_POSITION,
        Permission.VIEW_PUSH_NOTIFICATIONS,
        Permission.MANAGE_PUSH_NOTIFICATIONS,
        Permission.AUTHORIZE_LABOR_EXCEPTIONS,
        Permission.VIEW_LABOR_COMPLIANCE
    ],
    [UserRole.COORDENADOR]: [
        Permission.VIEW_EMPLOYEES,
        Permission.VIEW_SCHEDULE,
        Permission.MANAGE_EMPLOYEES_RECORDS,
        Permission.MANAGE_SCHEDULE,
        Permission.MANAGE_EMPLOYEES_LIFECYCLE,
        Permission.MANAGE_ROLE_DELEGATIONS,
        Permission.VIEW_STATISTICS,
        Permission.VIEW_RECORDS,
        Permission.EDIT_RECORDS,
        Permission.VIEW_CHECKLIST,
        Permission.VIEW_INSPECTION,
        Permission.VIEW_AMOSTRAS,
        Permission.MANAGE_AMOSTRAS,
        Permission.VIEW_DRAFT,
        Permission.VIEW_PROFICIENCY_MAP,
        Permission.EDIT_PROFICIENCY,
        Permission.MANAGE_HALF_PERIOD_RECORDS,
        Permission.MANAGE_FIXED_POSITION,
        Permission.VIEW_PUSH_NOTIFICATIONS,
        Permission.VIEW_LABOR_COMPLIANCE
    ],
    [UserRole.SUPERVISOR]: [
        Permission.VIEW_EMPLOYEES,
        Permission.VIEW_SCHEDULE,
        Permission.MANAGE_EMPLOYEES_RECORDS,
        Permission.MANAGE_SCHEDULE,
        Permission.MANAGE_ROLE_DELEGATIONS,
        Permission.VIEW_RECORDS,
        Permission.EDIT_RECORDS,
        Permission.VIEW_CHECKLIST,
        Permission.VIEW_INSPECTION,
        Permission.VIEW_AMOSTRAS,
        Permission.MANAGE_AMOSTRAS,
        Permission.MANAGE_HALF_PERIOD_RECORDS,
        Permission.VIEW_PROFICIENCY_MAP,
        Permission.VIEW_PUSH_NOTIFICATIONS,
        Permission.VIEW_LABOR_COMPLIANCE
    ],
    [UserRole.FACILITADOR]: [
        Permission.VIEW_EMPLOYEES,
        Permission.VIEW_SCHEDULE,
        Permission.MANAGE_SCHEDULE,
        Permission.VIEW_RECORDS,
        Permission.VIEW_CHECKLIST,
        Permission.VIEW_INSPECTION,
        Permission.VIEW_AMOSTRAS,
    ],
    [UserRole.EMPREGADO]: [
        Permission.VIEW_EMPLOYEES,
        Permission.VIEW_SCHEDULE,
        Permission.VIEW_CHECKLIST,
        Permission.VIEW_AMOSTRAS,
    ]
};

type RolePermissionMap = Record<UserRole, Set<Permission>>;

const buildPermissionSets = (custom?: Partial<Record<UserRole, Permission[]>>): RolePermissionMap => {
    const result: Partial<RolePermissionMap> = {};
    (Object.keys(DEFAULT_ROLE_PERMISSIONS) as UserRole[]).forEach(role => {
        const baseList = custom?.[role] ?? DEFAULT_ROLE_PERMISSIONS[role];
        const normalized = new Set<Permission>(baseList);

        // Garante que Admin sempre tenha FULL_ACCESS para evitar soft-locks.
        if (role === UserRole.ADMIN) {
            normalized.add(Permission.FULL_ACCESS);
        }

        result[role] = normalized;
    });
    return result as RolePermissionMap;
};

const defaultPermissionSets = buildPermissionSets();
const sectorPermissionCache: Record<string, RolePermissionMap> = {};
let activeSectorId: string | null = null;

/**
 * Define (e torna ativa) a configuração de permissões para um setor específico.
 * Caso chamadas de hasPermission não informem sectorId, o último setor ativo será usado.
 */
export const setActiveSectorPermissions = (sectorId: string, permissions: Partial<Record<UserRole, Permission[]>>) => {
    sectorPermissionCache[sectorId] = buildPermissionSets(permissions);
    activeSectorId = sectorId;
};

/**
 * Limpa cache e setor ativo (útil ao trocar de setor ou fazer logout).
 */
export const clearSectorPermissions = (sectorId?: string) => {
    if (sectorId) {
        delete sectorPermissionCache[sectorId];
        if (activeSectorId === sectorId) {
            activeSectorId = null;
        }
    } else {
        Object.keys(sectorPermissionCache).forEach(key => delete sectorPermissionCache[key]);
        activeSectorId = null;
    }
};

const getPermissionSet = (role: UserRole, sectorId?: string): Set<Permission> => {
    const targetSector = sectorId || activeSectorId;
    const sectorMap = targetSector ? sectorPermissionCache[targetSector] : undefined;
    return sectorMap?.[role] || defaultPermissionSets[role];
};

/**
 * Verifica se um determinado perfil possui a permissão solicitada.
 * Se sectorId for omitido, usa as permissões do último setor ativado ou o fallback padrão.
 */
export const hasPermission = (role: UserRole, permission: Permission, sectorId?: string): boolean => {
    if (!role) return false;
    const permissions = getPermissionSet(role, sectorId);
    if (!permissions) return false;
    if (permissions.has(Permission.FULL_ACCESS)) return true;
    return permissions.has(permission);
};

/**
 * Verifica se o perfil A é hierarquicamente superior ou igual ao perfil B.
 * Útil para impedir que um Gerente edite um Admin, por exemplo.
 */
export const isRoleSuperiorOrEqual = (roleA: UserRole, roleB: UserRole): boolean => {
    return (ROLE_HIERARCHY[roleA] || 0) >= (ROLE_HIERARCHY[roleB] || 0);
};

/**
 * Retorna uma cópia simples das permissões padrão (arrays) para uso em UI ou fallback.
 */
export const getDefaultRolePermissions = (): Record<UserRole, Permission[]> => {
    const clone: Partial<Record<UserRole, Permission[]>> = {};
    (Object.keys(DEFAULT_ROLE_PERMISSIONS) as UserRole[]).forEach(role => {
        clone[role] = [...DEFAULT_ROLE_PERMISSIONS[role]];
    });
    return clone as Record<UserRole, Permission[]>;
};

/**
 * Mapeia nomes de view para as permissões correspondentes.
 * Retorna false se a view não requer permissão específica (sempre visível).
 */
export const getPermissionForView = (viewName: string): Permission | false => {
    const viewPermissionMap: Record<string, Permission | false> = {
        'DIÁRIO': Permission.VIEW_SCHEDULE,
        'FÉRIAS': Permission.VIEW_EMPLOYEES,
        'RANKING': Permission.VIEW_EMPLOYEES,
        'PESSOAL': Permission.VIEW_EMPLOYEES,
        'ESTATISTICAS': Permission.VIEW_STATISTICS,
        'CONFIGURAÇÕES': Permission.MANAGE_SECTOR_SETTINGS,
        'STATUS_BY_DATE': false, // Public view
        'PARADA': Permission.MANAGE_SCHEDULE,
        'PARADA_ESCALA': Permission.VIEW_SCHEDULE,
        'REFORÇO_LISTA': false,
        'MEUS_DADOS': false, // Usuário visualizando seu próprio perfil
        'RELATORIO': Permission.VIEW_EMPLOYEES,
        'REGISTROS': Permission.VIEW_RECORDS,
        'CHECKLIST': Permission.VIEW_CHECKLIST,
        'INSPEÇÃO': Permission.VIEW_INSPECTION,
        'AMOSTRAS': Permission.VIEW_AMOSTRAS,
        'DRAFT': Permission.VIEW_DRAFT,
        'MAPA_PROFICIÊNCIA': Permission.VIEW_PROFICIENCY_MAP,
        'NOTIFICAÇÕES_PUSH': Permission.VIEW_PUSH_NOTIFICATIONS,
        'CONFORMIDADE': Permission.VIEW_LABOR_COMPLIANCE,
    };
    return viewPermissionMap[viewName] || false;
};

/**
 * Verifica se um usuário tem acesso a uma view específica baseado em permissões do setor.
 * Se a view não requer permissão (retorna false), ela sempre é acessível.
 */
export const canAccessView = (role: UserRole, viewName: string, sectorId?: string): boolean => {
    const requiredPermission = getPermissionForView(viewName);

    // Se não há permissão requerida, a view é sempre acessível
    if (!requiredPermission) return true;

    // Regra especial: quem tem VIEW_SCHEDULE pode acessar FÉRIAS, RANKING, PARADA_ESCALA e RELATORIO (visualização)
    if ((viewName === 'FÉRIAS' || viewName === 'RANKING' || viewName === 'PARADA_ESCALA' || viewName === 'RELATORIO') && hasPermission(role, Permission.VIEW_SCHEDULE, sectorId)) {
        return true;
    }

    // Regra especial: acesso às configurações via delegação de papel
    if (viewName === 'CONFIGURAÇÕES' && hasPermission(role, Permission.MANAGE_ROLE_DELEGATIONS, sectorId)) {
        return true;
    }

    // Regra especial: quem pode disparar notificações também acessa a Central,
    // mesmo que o setor tenha marcado apenas MANAGE na matriz de permissões.
    if (viewName === 'NOTIFICAÇÕES_PUSH' && hasPermission(role, Permission.MANAGE_PUSH_NOTIFICATIONS, sectorId)) {
        return true;
    }

    // Caso contrário, verifica se o usuário tem a permissão necessária
    return hasPermission(role, requiredPermission, sectorId);
};

/**
 * Uma linha de `permissions_config` como ela vem do banco.
 */
export interface LinhaDePermissoes {
    role: UserRole;
    permissions: string[] | null;
}

export interface MatrizDePermissoes {
    /** A matriz efetiva usada pelo cliente: linha gravada quando existe, padrão do código quando não. */
    matrix: Record<UserRole, Permission[]>;
    /**
     * Perfis cuja lista NÃO veio do banco — nem por falta de linha, nem por linha
     * vazia/inválida. Para esses o cliente cai no padrão do código e o servidor
     * **nega**: `has_sector_permission` devolve `false` quando não acha a linha do
     * par (setor, papel). Sem esta lista, a tela de permissões mostra as caixas
     * do padrão marcadas e ninguém descobre que nada daquilo está gravado.
     */
    rolesSemLinha: UserRole[];
}

/**
 * Converte as linhas de `permissions_config` na matriz que o cliente usa.
 *
 * Duas regras que não são óbvias e que a tela depende:
 *
 * - A lista gravada substitui o padrão **por inteiro** (verbatim). Permissão
 *   criada depois de o setor gravar a matriz não aparece sozinha — é por isso
 *   que toda migração que cria permissão precisa semear as linhas existentes.
 * - Linha com array vazio (ou só com nomes que não existem mais no código) NÃO
 *   zera o perfil: cai no padrão, para não trancar ninguém para fora por um
 *   registro corrompido. Mas o perfil entra em `rolesSemLinha`, porque do lado
 *   do servidor ele está de fato sem permissão nenhuma.
 */
export const normalizePermissionRows = (rows: LinhaDePermissoes[]): MatrizDePermissoes => {
    const matrix = getDefaultRolePermissions();
    const validPermissions = new Set<string>(Object.values(Permission));
    const comLinha = new Set<UserRole>();

    (rows || []).forEach(row => {
        if (!row || !(row.role in matrix)) return;
        const safePermissions = (row.permissions || []).filter((p): p is Permission => validPermissions.has(p));
        if (safePermissions.length === 0) return;
        matrix[row.role] = safePermissions;
        comLinha.add(row.role);
    });

    const rolesSemLinha = (Object.keys(matrix) as UserRole[]).filter(role => !comLinha.has(role));

    return { matrix, rolesSemLinha };
};
