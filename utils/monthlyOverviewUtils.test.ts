import { describe, it, expect, vi } from 'vitest';
import { DailyAllocation, Employee, EmployeeRecord, ShiftCycle, WorkStationWithConfig } from '../types';

// Todo mundo é do G1 e está disponível; o G1 trabalha no turno T1 todo dia.
// O que se testa é quem, disponível, ocupa posto — não a escala do ciclo.
vi.mock('./scheduleUtils', async (importOriginal) => {
    const real = await importOriginal<typeof import('./scheduleUtils')>();
    return {
        ...real,
        getShiftIdForGroupOnDate: (_d: Date, grupo: string) => (grupo === 'G1' ? 'T1' : null),
        isEmployeeAvailableForGroup: (_e: Employee, _d: Date, grupo: string) => grupo === 'G1',
        isEmployeeAbsentOnDate: () => false,
        getOriginalGroupOnDate: () => 'G1',
        getEffectiveGroupOnDate: () => 'G1',
    };
});
vi.mock('../supabase', () => ({ supabase: {} }));

import { calculateMonthlyOverviewByGroup } from './monthlyOverviewUtils';
import { getSectorSystemIds } from '../data';

const DIA = '2026-11-06';
const ciclos = [{ sectorId: 'x', effectiveFrom: '2020-01-01', shiftsConfig: [{ id: 'T1', name: 'T1', startTime: '19:45' }] }] as unknown as ShiftCycle[];
const { STATION_TRAINING, STATION_EXTRAS } = getSectorSystemIds('x');
const POSTO = { id: 'P1', name: 'CAMPO B', minOperators: 2, trainingDurationHours: 0 } as WorkStationWithConfig;

const empregado = (id: string, records: EmployeeRecord[] = []): Employee => ({
    id, sectorId: 'x', name: id, shortName: id, key: id, matricula: id, status: 'ACTIVE',
    history: { absences: [], swaps: [], reinforcements: [], records },
});

const treinamento = (id: string, prioridade: boolean): EmployeeRecord => ({
    id: `${id}-tr`, type: 'TREINAMENTO', value: 'CAMPO D', startDate: '2026-11-01', endDate: '2026-11-30',
    details: prioridade ? { priority: true } : undefined,
} as unknown as EmployeeRecord);

const reforco = (id: string): EmployeeRecord => ({
    id: `${id}-rf`, type: 'REFORCO', value: 'REFORCO', startDate: DIA, endDate: DIA,
    details: { group: 'G1', shiftId: 'T1' },
} as unknown as EmployeeRecord);

const aloc = (emp: Employee, stationId: string): DailyAllocation => ({
    id: `a-${emp.id}-${stationId}`, sectorId: 'x', date: DIA, shiftId: 'T1', employeeId: emp.id, stationId, status: 'NORMAL',
});

const diaDoG1 = (empregados: Employee[], alocacoes: DailyAllocation[]) => {
    const r = calculateMonthlyOverviewByGroup({
        monthDate: new Date(`${DIA}T12:00:00`),
        employees: empregados,
        allocations: alocacoes,
        workStations: [POSTO],
        shiftCycles: ciclos,
        sectorId: 'x',
    });
    return r.groups.find(g => g.groupCode === 'G1')!.days.find(d => d.date === DIA)!;
};

describe('Visão Geral: quem está no treinamento não sobra', () => {
    const a = empregado('A');

    it('alocado no TREINAMENTO não conta em Disponíveis nem na sobra', () => {
        const joao = empregado('JOAO', [treinamento('JOAO', true)]);
        const dia = diaDoG1([a, joao], [aloc(a, POSTO.id), aloc(joao, STATION_TRAINING)]);
        expect(dia.available).toBe(1);
        expect(dia.training).toBe(1);
        expect(dia.totalBalance).toBe(-1);
        expect(dia.availableNames.map(n => n.name)).toEqual(['A']);
    });

    it('alocado no EXTRAS também não conta', () => {
        const b = empregado('B');
        const dia = diaDoG1([a, b], [aloc(a, POSTO.id), aloc(b, STATION_EXTRAS)]);
        expect(dia.totalBalance).toBe(-1);
    });

    it('dia sem escala montada: treinamento prioritário fica de fora, o comum conta', () => {
        const prio = empregado('PRIO', [treinamento('PRIO', true)]);
        const comum = empregado('COMUM', [treinamento('COMUM', false)]);
        const dia = diaDoG1([a, prio, comum], []);
        expect(dia.available).toBe(2);
        expect(dia.totalBalance).toBe(0);
        expect(dia.availableNames.map(n => n.name).sort()).toEqual(['A', 'COMUM']);
    });

    it('em treinamento mas alocado num posto regular conta pelo posto', () => {
        const prio = empregado('PRIO', [treinamento('PRIO', true)]);
        const dia = diaDoG1([a, prio], [aloc(a, POSTO.id), aloc(prio, POSTO.id), aloc(prio, STATION_TRAINING)]);
        expect(dia.available).toBe(2);
        expect(dia.totalBalance).toBe(0);
    });

    it('reforço no turno conta mesmo no TREINAMENTO, como em calculateReinforcementNeeds', () => {
        const rf = empregado('RF', [treinamento('RF', true), reforco('RF')]);
        const dia = diaDoG1([a, rf], [aloc(a, POSTO.id), aloc(rf, STATION_TRAINING)]);
        expect(dia.available).toBe(2);
        expect(dia.totalBalance).toBe(0);
    });
});
