import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

// O modal importa o cliente e a auditoria; o botão de relatório não os usa.
vi.mock('../supabase', () => ({ supabase: {} }));
vi.mock('../services/AuditService', () => ({ auditService: {} }));
// O histórico de treinamento é uma consulta própria (TanStack Query); aqui não
// há QueryClient nem banco — o progresso fica com a janela de alocações.
vi.mock('../hooks/useTrainingAllocations', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../hooks/useTrainingAllocations')>()),
    useTrainingAllocations: () => ({ data: undefined, isSuccess: false }),
}));
vi.mock('./ConfirmProvider', () => ({ useConfirm: () => async () => true }));
vi.mock('./ToastProvider', () => ({ useToast: () => ({ success: () => {}, error: () => {}, info: () => {}, warning: () => {} }) }));

import AllocationModal from './AllocationModal';
import { Employee, GeneralSettings, SectorUser, UserRole } from '../types';
import { clearSectorPermissions, Permission, setActiveSectorPermissions } from '../utils/permissions';

/**
 * Botão "Relatório" no cartão de quem está alocado: leva ao relatório mensal do
 * empregado. Aparece para quem tem VIEW_EMPLOYEES na matriz do setor — antes
 * era só para ADMIN e GERENTE, por comparação de papel no componente.
 */

const jeferson = {
    id: 'e1', name: 'JEFERSON', shortName: 'JEFERSON', sectorId: 's', status: 'ACTIVE',
    history: { records: [], absences: [], swaps: [], reinforcements: [] },
} as unknown as Employee;

const abrir = (role: UserRole, onOpenReport = vi.fn(), onClose = vi.fn()) => {
    render(
        <AllocationModal
            isOpen
            onClose={onClose}
            selectedCell={{ date: '2026-10-01', shiftId: 'NOITE', stationId: 'w1', stationName: 'SUPERVISOR', rowIndex: 0, type: 'SHIFT', employeeId: 'e1' }}
            employees={[jeferson]}
            shifts={[]}
            allocations={[]}
            stopAllocations={[]}
            onAllocate={() => {}}
            onRemoveAllocation={() => {}}
            onOpenHistory={() => {}}
            onOpenReport={onOpenReport}
            generalSettings={{} as GeneralSettings}
            currentUser={{ id: 'u', role } as unknown as SectorUser}
            reinforcementJustifications={[]}
        />,
    );
    return { onOpenReport, onClose };
};

describe('AllocationModal — botão do relatório mensal', () => {
    afterEach(() => clearSectorPermissions());

    it('GERENTE vê o botão, e ele abre o relatório do empregado alocado e fecha o modal', () => {
        const { onOpenReport, onClose } = abrir(UserRole.GERENTE);
        fireEvent.click(screen.getByRole('button', { name: /Relatório/ }));
        expect(onOpenReport).toHaveBeenCalledWith('e1');
        expect(onClose).toHaveBeenCalled();
    });

    it('SUPERVISOR vê o botão: tem VIEW_EMPLOYEES no padrão', () => {
        abrir(UserRole.SUPERVISOR);
        expect(screen.getByRole('button', { name: /Relatório/ })).toBeTruthy();
    });

    it('vale a matriz gravada do setor: o perfil sem VIEW_EMPLOYEES não vê o botão', () => {
        // Como na tela de permissões: VIEW_EMPLOYEES marcado para todos menos EMPREGADO.
        setActiveSectorPermissions('s', {
            [UserRole.SUPERVISOR]: [Permission.VIEW_EMPLOYEES, Permission.VIEW_SCHEDULE],
            [UserRole.EMPREGADO]: [Permission.VIEW_SCHEDULE],
        });
        abrir(UserRole.EMPREGADO);
        expect(screen.queryByRole('button', { name: /Relatório/ })).toBeNull();
    });
});
