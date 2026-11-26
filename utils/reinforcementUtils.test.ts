import { describe, it, expect, vi } from 'vitest';
import { DailyAllocation, Employee, EmployeeRecord, ShiftCycle, WorkStationWithConfig } from '../types';

// O grupo escalado e a disponibilidade dependem do ciclo de turnos; aqui o que se
// testa é a contagem de vagas, então todo mundo está disponível para o grupo do turno.
vi.mock('./scheduleUtils', async (importOriginal) => {
    const real = await importOriginal<typeof import('./scheduleUtils')>();
    return { ...real, calculateShiftGroup: () => 'A', isEmployeeAvailableForGroup: () => true };
});

// shiftConfigUtils e workstationConfigUtils importam o cliente Supabase, que lê o
// build id injetado pelo Vite; aqui só as funções puras interessam.
vi.mock('../supabase', () => ({ supabase: {} }));

import { calculateReinforcementNeeds } from './reinforcementUtils';
import { getSectorSystemIds } from '../data';

const DATE = new Date('2026-10-05T12:00:00');
const DATE_STR = '2026-10-05';
const VETERANO = '2015-01-01';

const ciclos = [{ sectorId: 'x', effectiveFrom: '2020-01-01', shiftsConfig: [{ id: 'T1', name: 'T1', startTime: '07:45' }] }] as unknown as ShiftCycle[];
const postos = [{ id: 'P1', name: 'P1', minOperators: 2, requiredExperienceYears: 0, trainingDurationHours: 10 } as WorkStationWithConfig];

const employee = (id: string, records: Partial<EmployeeRecord>[]): Employee => ({
    id, sectorId: 'x', name: id, shortName: id, key: id, matricula: id, status: 'ACTIVE',
    history: { absences: [], swaps: [], reinforcements: [], records: records as EmployeeRecord[] },
});

const conhece = { type: 'CONHECIMENTO', value: 'P1', startDate: VETERANO } as const;
const treinamento = (priority: boolean) => ({
    type: 'TREINAMENTO', value: 'P1', startDate: '2026-10-01', endDate: '2026-10-31',
    details: priority ? JSON.stringify({ priority: true }) : undefined,
} as const);

const vagas = (employees: Employee[], allocations: DailyAllocation[] = []) =>
    calculateReinforcementNeeds(employees, postos, allocations, ciclos, DATE, 1)
        .reduce((total, need) => total + need.vacancies, 0);

describe('calculateReinforcementNeeds — treinamento prioritário', () => {
    it('treinamento prioritário não abre vaga de reforço por si só', () => {
        const employees = [
            employee('A', [conhece]),
            employee('B', [conhece, treinamento(true)]),
        ];
        expect(vagas(employees)).toBe(0);
        expect(vagas([employee('A', [conhece]), employee('B', [conhece, treinamento(false)])])).toBe(0);
    });

    it('alocado no posto de treinamento, abre a vaga — prioritário ou não', () => {
        const noTreinamento: DailyAllocation = {
            id: 't', sectorId: 'x', date: DATE_STR, shiftId: 'T1',
            stationId: getSectorSystemIds('x').STATION_TRAINING, employeeId: 'B', status: 'NORMAL', position: 0,
        };
        for (const priority of [true, false]) {
            const employees = [employee('A', [conhece]), employee('B', [conhece, treinamento(priority)])];
            expect(vagas(employees, [noTreinamento])).toBe(1);
        }
    });
});
