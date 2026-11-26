import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const from = vi.fn((tabela: string) => ({
    select: () => {
        const dados = tabela === 'sectors'
            ? [{ id: 's1', name: 'CCF' }]
            : [{ sector_id: 's1', enabled_apps: { GP: true, AMOSTRAS: true, CHECKLIST: false } }];
        const res = Promise.resolve({ data: dados, error: null });
        return Object.assign(res, { order: () => res });
    },
}));

vi.mock('../supabase', () => ({ supabase: { from: (t: string) => from(t) } }));
vi.mock('../services/AuditService', () => ({ auditService: {} }));
vi.mock('./ConfirmProvider', () => ({ useConfirm: () => async () => true }));
vi.mock('./ToastProvider', () => ({ useToast: () => ({ success: () => {}, error: () => {} }) }));

import SectorAppsAdminCard from './SectorAppsAdminCard';

const renderizar = () => render(
    <QueryClientProvider client={new QueryClient()}>
        <SectorAppsAdminCard user={{ id: 'u', name: 'Admin' }} />
    </QueryClientProvider>,
);

describe('SectorAppsAdminCard', () => {
    beforeEach(() => from.mockClear());

    it('nasce recolhido e não consulta o banco', () => {
        renderizar();
        expect(screen.getByText('Aplicativos por setor')).toBeTruthy();
        expect(screen.queryByText('CCF')).toBeNull();
        expect(from).not.toHaveBeenCalled();
    });

    it('ao expandir, carrega os setores e mostra a matriz', async () => {
        renderizar();
        fireEvent.click(screen.getByRole('button', { name: 'Expandir' }));
        expect(await screen.findByText('CCF')).toBeTruthy();
        expect(screen.getByRole('switch', { name: 'Amostras em CCF' }).getAttribute('aria-checked')).toBe('true');
        expect(screen.getByRole('switch', { name: 'Checklist & Inspeção em CCF' }).getAttribute('aria-checked')).toBe('false');

        fireEvent.click(screen.getByRole('button', { name: 'Recolher' }));
        expect(screen.queryByText('CCF')).toBeNull();
    });
});
