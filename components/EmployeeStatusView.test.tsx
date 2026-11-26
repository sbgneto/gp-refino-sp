import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import EmployeeStatusView from './EmployeeStatusView';

// A tela importa o cliente e a auditoria, mas o mapa de situação não os usa.
vi.mock('../supabase', () => ({ supabase: {} }));
vi.mock('../services/AuditService', () => ({ auditService: {} }));
// O histórico de treinamento é uma consulta própria (TanStack Query); aqui não
// há QueryClient nem banco — o progresso fica com a janela de alocações.
vi.mock('../hooks/useTrainingAllocations', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../hooks/useTrainingAllocations')>()),
    useTrainingAllocations: () => ({ data: undefined, isSuccess: false }),
}));
import { Employee, EmployeeRecord, GeneralSettings, WorkStation } from '../types';

/**
 * Situação Diária: o ADM não tem alocação, e a tela só mostrava o posto de quem
 * tinha — o ADM aparecia "Disponível" e o rodízio (TROCA_ADM) era ignorado
 * até para quem está cedido ao ADM, que via o posto do PHTT.
 */

let seq = 0;
const reg = (type: string, value: string, startDate: string, endDate?: string, details?: object): EmployeeRecord =>
    ({ id: `r${seq++}`, type, value, startDate, endDate, details: details ? JSON.stringify(details) : undefined } as EmployeeRecord);

const empregado = (id: string, nome: string, records: EmployeeRecord[]): Employee => ({
    id, name: nome, shortName: nome, sectorId: 's', status: 'ACTIVE',
    history: { records, absences: [], swaps: [], reinforcements: [] },
} as unknown as Employee);

const posto = (id: string, name: string): WorkStation => ({ id, sectorId: 's', name, type: 'ADMIN', position: 0 } as WorkStation);

const renderizar = (employees: Employee[], extraHolidays?: { day: number; month: number; name: string }[]) => render(
    <EmployeeStatusView
        employees={employees}
        allocations={[]}
        absenceTypes={[]}
        assignmentTypes={[]}
        shiftGroups={[]}
        shifts={[]}
        shiftCycles={[]}
        workStations={[]}
        adminStations={[posto('w1', 'OPMAN U-01'), posto('w2', 'GPI')]}
        onBack={() => {}}
        currentUser={null}
        onUpdateAllocations={() => {}}
        sectorId="s"
        generalSettings={{ admin_reinforcement_hours_default: 8 } as GeneralSettings}
        reinforcementJustifications={[]}
        extraHolidays={extraHolidays}
    />,
);

describe('Situação Diária — posto do ADM', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-10-01T10:00:00'));
    });
    afterEach(() => vi.useRealTimers());

    it('quem é do ADM aparece no posto do dia, não como "Disponível"', () => {
        renderizar([empregado('a', 'ANA', [reg('PHT', 'ADM', '2020-01-01', undefined, { admStationId: 'OPMAN U-01' })])]);
        expect(screen.getAllByText('OPMAN U-01').length).toBeGreaterThan(0);
        expect(screen.queryByText('Disponível')).toBeNull();
    });

    it('o rodízio vence o posto do PHT', () => {
        renderizar([empregado('a', 'ANA', [
            reg('PHT', 'ADM', '2020-01-01', undefined, { admStationId: 'OPMAN U-01' }),
            reg('TROCA_ADM', 'ADM', '2026-10-01', '2026-10-02', { admStationId: 'GPI' }),
        ])]);
        expect(screen.getAllByText('GPI').length).toBeGreaterThan(0);
        expect(screen.getByText(/Rodízio: 01\/10\/2026 - 02\/10\/2026/)).toBeTruthy();
    });

    it('cedido ao ADM (PHTT) mostra o posto do rodízio, não o do PHTT', () => {
        renderizar([empregado('s', 'SILVIO', [
            reg('PHT', 'G3', '2000-01-01'),
            reg('PHTT', 'ADM', '2026-08-27', '2027-02-28', { admStationId: 'OPMAN U-01' }),
            reg('TROCA_ADM', 'ADM', '2026-10-01', '2026-10-02', { admStationId: 'GPI' }),
        ])]);
        expect(screen.getAllByText('G3 -> GPI').length).toBeGreaterThan(0);
        expect(screen.queryByText('G3 -> OPMAN U-01')).toBeNull();
    });
});

describe('Situação Diária — posto do ADM só em dia útil', () => {
    afterEach(() => vi.useRealTimers());
    const noDia = (d: string) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(`${d}T10:00:00`));
    };
    const ana = () => empregado('a', 'ANA', [reg('PHT', 'ADM', '2020-01-01', undefined, { admStationId: 'OPMAN U-01' })]);
    const silvio = () => empregado('s', 'SILVIO', [
        reg('PHT', 'G3', '2000-01-01'),
        reg('PHTT', 'ADM', '2026-08-27', '2027-02-28', { admStationId: 'OPMAN U-01' }),
    ]);

    it('fim de semana: sem posto', () => {
        noDia('2026-10-03'); // sábado
        renderizar([ana(), silvio()]);
        expect(screen.queryByText('OPMAN U-01')).toBeNull();
        expect(screen.queryByText('G3 -> OPMAN U-01')).toBeNull();
        expect(screen.getAllByText('G3 -> ADM').length).toBeGreaterThan(0);
    });

    it('feriado nacional em dia de semana: sem posto', () => {
        noDia('2026-10-12'); // segunda, Nossa Senhora Aparecida
        renderizar([ana(), silvio()]);
        expect(screen.queryByText('OPMAN U-01')).toBeNull();
        expect(screen.queryByText('G3 -> OPMAN U-01')).toBeNull();
    });

    it('feriado do setor (extra_holidays): sem posto; no dia útil seguinte, com posto', () => {
        noDia('2026-10-06'); // terça
        const { unmount } = renderizar([ana()], [{ day: 6, month: 10, name: 'Feriado local' }]);
        expect(screen.queryByText('OPMAN U-01')).toBeNull();
        unmount();

        noDia('2026-10-07');
        renderizar([ana()], [{ day: 6, month: 10, name: 'Feriado local' }]);
        expect(screen.getAllByText('OPMAN U-01').length).toBeGreaterThan(0);
    });

    it('reforço no ADM em fim de semana mostra o posto do reforço', () => {
        noDia('2026-10-03'); // sábado
        renderizar([empregado('a', 'ANA', [
            reg('PHT', 'ADM', '2020-01-01', undefined, { admStationId: 'OPMAN U-01' }),
            reg('REFORCO', 'REFORCO', '2026-10-03', '2026-10-03', { group: 'ADM', admStationId: 'GPI' }),
        ])]);
        expect(screen.getAllByText('Reforço em ADM (GPI)').length).toBeGreaterThan(0);
    });

    it('reforço no ADM sem posto gravado, em feriado, cai no posto do ADM da pessoa', () => {
        noDia('2026-10-12'); // segunda, feriado nacional
        renderizar([empregado('s', 'SILVIO', [
            reg('PHT', 'G3', '2000-01-01'),
            reg('PHTT', 'ADM', '2026-08-27', '2027-02-28', { admStationId: 'OPMAN U-01' }),
            reg('REFORCO', 'REFORCO', '2026-10-12', '2026-10-12', { group: 'ADM' }),
        ])]);
        expect(screen.getAllByText('G3 -> OPMAN U-01').length).toBeGreaterThan(0);
    });
});
