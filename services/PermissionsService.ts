import { supabase } from '../supabase';
import {
    Permission,
    setActiveSectorPermissions,
    normalizePermissionRows,
    LinhaDePermissoes,
    MatrizDePermissoes,
} from '../utils/permissions';
import { UserRole } from '../types';

export type RolePermissionMatrix = Record<UserRole, Permission[]>;

const tableName = 'permissions_config';

/**
 * Lê a matriz do setor e a publica no cache de `utils/permissions`.
 *
 * Devolve também `rolesSemLinha` porque a diferença entre "gravado" e "padrão do
 * código" é invisível na tela e decide acesso de verdade: o cliente cai no
 * padrão, o servidor nega. Ver `normalizePermissionRows`.
 */
const fetchPermissionsForSector = async (sectorId: string): Promise<MatrizDePermissoes> => {
    const { data, error } = await supabase
        .from(tableName)
        .select('role, permissions')
        .eq('sector_id', sectorId);

    if (error) throw error;
    const normalized = normalizePermissionRows((data as LinhaDePermissoes[]) || []);
    setActiveSectorPermissions(sectorId, normalized.matrix);
    return normalized;
};

const savePermissionsForSector = async (sectorId: string, matrix: RolePermissionMatrix): Promise<RolePermissionMatrix> => {
    const rows = Object.entries(matrix).map(([role, permissions]) => ({
        sector_id: sectorId,
        role,
        permissions,
    }));

    const { error } = await supabase
        .from(tableName)
        .upsert(rows, { onConflict: 'sector_id,role' });

    if (error) throw error;
    setActiveSectorPermissions(sectorId, matrix);
    return matrix;
};

export const permissionsService = {
    fetchPermissionsForSector,
    savePermissionsForSector,
};
