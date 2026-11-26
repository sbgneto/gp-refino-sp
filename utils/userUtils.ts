import { Employee, SectorUser, UserRole, User } from '../types';

/**
 * Normaliza papéis (roles) do DB para o enum UserRole.
 */
export const normalizeRole = (rawRole: string | undefined | null): UserRole => {
    if (!rawRole) return UserRole.EMPREGADO;
    const upper = rawRole.toUpperCase().trim();
    if (upper === 'ADMIN' || upper === 'ADMINISTRADOR') return UserRole.ADMIN;
    if (upper === 'GERENTE') return UserRole.GERENTE;
    if (upper === 'COORDENADOR') return UserRole.COORDENADOR;
    if (upper === 'SUPERVISOR') return UserRole.SUPERVISOR;
    if (upper === 'FACILITADOR') return UserRole.FACILITADOR;
    return UserRole.EMPREGADO;
};

/**
 * Retorna o nome de exibição padronizado para um usuário.
 * Regra: Se o usuário tiver um empregado associado, usa o nome de guerra do empregado.
 * Caso contrário, usa o nome do perfil do usuário.
 */
export const getUserDisplayName = (user: any, employees: Employee[]): string => {
    if (!user) return 'Sistema';

    if (user.employeeId) {
        const employee = employees.find(e => e.id === user.employeeId);
        if (employee && employee.shortName) {
            return employee.shortName;
        }
    }

    return user.name || user.username || 'Usuário';
};

/**
 * Função global para obter o nome de exibição de um usuário (SectorUser).
 * Prioriza o shortName (empregado), senão usa o name (perfil).
 */
export const getUserName = (user: SectorUser | User | any): string => {
    if (!user) return 'Sistema';
    return user.shortName || user.name || user.username || 'Usuário';
};
