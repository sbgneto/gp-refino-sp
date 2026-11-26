import { describe, it, expect, afterEach } from 'vitest';
import {
    normalizePermissionRows,
    setActiveSectorPermissions,
    clearSectorPermissions,
    hasPermission,
    Permission,
    DEFAULT_ROLE_PERMISSIONS,
} from './permissions';
import { UserRole } from '../types';

const TODOS_OS_PERFIS = Object.values(UserRole) as UserRole[];

describe('normalizePermissionRows', () => {
    it('usa o padrão do código quando o setor não gravou matriz nenhuma', () => {
        const { matrix, rolesSemLinha } = normalizePermissionRows([]);

        expect(matrix[UserRole.EMPREGADO]).toEqual(DEFAULT_ROLE_PERMISSIONS[UserRole.EMPREGADO]);
        expect(rolesSemLinha).toEqual(expect.arrayContaining(TODOS_OS_PERFIS));
        expect(rolesSemLinha).toHaveLength(TODOS_OS_PERFIS.length);
    });

    it('substitui o padrão pela lista gravada, verbatim', () => {
        const { matrix, rolesSemLinha } = normalizePermissionRows([
            { role: UserRole.EMPREGADO, permissions: [Permission.VIEW_SCHEDULE] },
        ]);

        // Nada do padrão sobrevive: permissão criada depois de o setor gravar a
        // matriz NÃO entra sozinha — é por isso que migração de permissão nova
        // precisa semear as linhas existentes.
        expect(matrix[UserRole.EMPREGADO]).toEqual([Permission.VIEW_SCHEDULE]);
        expect(matrix[UserRole.EMPREGADO]).not.toContain(Permission.VIEW_AMOSTRAS);
        expect(rolesSemLinha).not.toContain(UserRole.EMPREGADO);
    });

    it('descarta nomes de permissão que não existem mais no código', () => {
        const { matrix } = normalizePermissionRows([
            { role: UserRole.SUPERVISOR, permissions: ['VIEW_ACOMPANHAMENTO', Permission.VIEW_SCHEDULE] },
        ]);

        expect(matrix[UserRole.SUPERVISOR]).toEqual([Permission.VIEW_SCHEDULE]);
    });

    it('cai no padrão quando a linha existe mas está vazia — e ainda assim acusa o perfil', () => {
        // Não zera o perfil (um registro corrompido não pode trancar ninguém para
        // fora), mas do lado do servidor esse perfil está sem permissão nenhuma:
        // quem olha a tela precisa saber que o que está marcado não está gravado.
        const { matrix, rolesSemLinha } = normalizePermissionRows([
            { role: UserRole.FACILITADOR, permissions: [] },
            { role: UserRole.COORDENADOR, permissions: ['PERMISSAO_QUE_NAO_EXISTE'] },
        ]);

        expect(matrix[UserRole.FACILITADOR]).toEqual(DEFAULT_ROLE_PERMISSIONS[UserRole.FACILITADOR]);
        expect(rolesSemLinha).toContain(UserRole.FACILITADOR);
        expect(rolesSemLinha).toContain(UserRole.COORDENADOR);
    });

    it('ignora linha de papel desconhecido sem derrubar a matriz', () => {
        const { matrix, rolesSemLinha } = normalizePermissionRows([
            { role: 'ESTAGIARIO' as UserRole, permissions: [Permission.FULL_ACCESS] },
        ]);

        expect(matrix).not.toHaveProperty('ESTAGIARIO');
        expect(rolesSemLinha).toHaveLength(TODOS_OS_PERFIS.length);
    });

    it('aceita permissions nulo vindo do banco', () => {
        const { matrix, rolesSemLinha } = normalizePermissionRows([
            { role: UserRole.GERENTE, permissions: null },
        ]);

        expect(matrix[UserRole.GERENTE]).toEqual(DEFAULT_ROLE_PERMISSIONS[UserRole.GERENTE]);
        expect(rolesSemLinha).toContain(UserRole.GERENTE);
    });
});

describe('matriz do setor aplicada a hasPermission', () => {
    const SETOR = 'setor-de-teste';

    afterEach(() => clearSectorPermissions(SETOR));

    it('esconde do EMPREGADO o app cuja permissão não está na linha gravada', () => {
        // O caso real: o setor tem o app ligado e a linha gravada do EMPREGADO é
        // anterior à criação da permissão dele (foi assim com VIEW_MANUTENCAO).
        // O padrão do código concede — a linha gravada, não — e é a linha que vale.
        const { matrix } = normalizePermissionRows([
            { role: UserRole.EMPREGADO, permissions: [Permission.VIEW_SCHEDULE, Permission.VIEW_CHECKLIST] },
        ]);
        setActiveSectorPermissions(SETOR, matrix);

        expect(DEFAULT_ROLE_PERMISSIONS[UserRole.EMPREGADO]).toContain(Permission.VIEW_AMOSTRAS);
        expect(hasPermission(UserRole.EMPREGADO, Permission.VIEW_AMOSTRAS, SETOR)).toBe(false);
        expect(hasPermission(UserRole.EMPREGADO, Permission.VIEW_CHECKLIST, SETOR)).toBe(true);
    });

    it('mantém FULL_ACCESS do administrador mesmo se a linha gravada não trouxer', () => {
        const { matrix } = normalizePermissionRows([
            { role: UserRole.ADMIN, permissions: [Permission.VIEW_SCHEDULE] },
        ]);
        setActiveSectorPermissions(SETOR, matrix);

        expect(hasPermission(UserRole.ADMIN, Permission.VIEW_AMOSTRAS, SETOR)).toBe(true);
    });

    it('volta ao padrão do código para um setor sem matriz publicada', () => {
        expect(hasPermission(UserRole.EMPREGADO, Permission.VIEW_AMOSTRAS, 'outro-setor')).toBe(true);
    });
});
