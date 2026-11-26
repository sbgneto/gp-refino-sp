import { describe, it, expect, vi } from 'vitest';
import { DailyAllocation, Employee, EmployeeRecord, WorkStationWithConfig } from '../types';

// O grupo escalado e a disponibilidade dependem do ciclo de turnos; aqui o que se
// testa é a montagem, então todo mundo está disponível para o grupo do turno.
vi.mock('./scheduleUtils', async (importOriginal) => {
    const real = await importOriginal<typeof import('./scheduleUtils')>();
    return { ...real, calculateShiftGroup: () => 'A', isEmployeeAvailableForGroup: () => true };
});

import { autoAllocateShift, autoAllocateDraftGroup, DRAFT_SHIFT_ID } from './autoAllocation';
import { getExperienceYears, isEmployeeExperiencedAtStation } from './scheduleUtils';

const DATE = new Date('2026-09-23T12:00:00');
const DATE_STR = '2026-09-23';
const VETERANO = '2015-01-01';
const NOVATO = '2026-01-01';

const station = (id: string, minOperators: number): WorkStationWithConfig => ({
    id, name: id, minOperators, requiredExperienceYears: 3, trainingDurationHours: 10,
} as WorkStationWithConfig);

const employee = (id: string, records: Partial<EmployeeRecord>[]): Employee => ({
    id, sectorId: 'x', name: id, shortName: id, key: id, matricula: id, status: 'ACTIVE',
    history: { absences: [], swaps: [], reinforcements: [], records: records as EmployeeRecord[] },
});

const conhece = (posto: string, desde: string) => ({ type: 'CONHECIMENTO', value: posto, startDate: desde } as const);
const fixo = (posto: string) => ({ type: 'POSICAO_FIXA', value: posto, startDate: '2020-01-01' } as const);

const montar = (employees: Employee[], stations: WorkStationWithConfig[], current: DailyAllocation[] = []) =>
    autoAllocateShift(DATE, 'T1', employees, stations, current, [{ sectorId: 'x' } as never]);

const ocupantes = (allocs: DailyAllocation[], stationId: string) => allocs.filter(a => a.stationId === stationId);

describe('autoAllocateShift — posto de duas vagas', () => {
    it('não aloca por cima da vaga do empregado de posição fixa', () => {
        // Cenário do bug: o fixo (novato) ocupava a posição 0, mas a vaga seguia "aberta";
        // a fase seguinte punha outra pessoa na mesma posição e o posto ficava com 3.
        const employees = [
            employee('FIXO', [conhece('P1', NOVATO), fixo('P1')]),
            employee('VET', [conhece('P1', VETERANO)]),
            employee('NOV', [conhece('P1', NOVATO)]),
        ];
        const result = montar(employees, [station('P1', 2)]);
        const p1 = ocupantes(result, 'P1');

        expect(p1).toHaveLength(2);
        expect(new Set(p1.map(a => a.position))).toEqual(new Set([0, 1]));
        expect(p1.map(a => a.employeeId).sort()).toEqual(['FIXO', 'VET']);
    });

    it('não completa o posto com dois inexperientes, mesmo com um deles fixo', () => {
        const employees = [
            employee('FIXO', [conhece('P1', NOVATO), fixo('P1')]),
            employee('NOV', [conhece('P1', NOVATO)]),
        ];
        const p1 = ocupantes(montar(employees, [station('P1', 2)]), 'P1');
        const inexperientes = p1.filter(a =>
            !isEmployeeExperiencedAtStation(employees.find(e => e.id === a.employeeId)!, 'P1', 3, DATE_STR));

        expect(p1.length < 2 || inexperientes.length < 2).toBe(true);
    });

    it('dois fixos inexperientes no mesmo posto: o segundo não entra', () => {
        const employees = [
            employee('FIXO1', [conhece('P1', NOVATO), fixo('P1')]),
            employee('FIXO2', [conhece('P1', NOVATO), fixo('P1')]),
        ];
        const p1 = ocupantes(montar(employees, [station('P1', 2)]), 'P1');
        expect(p1).toHaveLength(1);
    });

    it('fixo ocupa a primeira posição livre, não a contagem de ocupantes', () => {
        const current: DailyAllocation[] = [{
            id: 'pre', sectorId: 'x', date: DATE_STR, shiftId: 'T1', stationId: 'P1',
            employeeId: 'VET', status: 'NORMAL', position: 1,
        }];
        const employees = [
            employee('VET', [conhece('P1', VETERANO)]),
            employee('FIXO', [conhece('P1', NOVATO), fixo('P1')]),
        ];
        const novas = ocupantes(montar(employees, [station('P1', 2)], current), 'P1');
        expect(novas).toEqual([expect.objectContaining({ employeeId: 'FIXO', position: 0 })]);
    });
});

describe('experiência medida na data do turno', () => {
    it('getExperienceYears mede até a data de referência, não até hoje', () => {
        expect(getExperienceYears('2024-01-01', '2026-01-01')).toBeCloseTo(2, 1);
        expect(getExperienceYears('2024-01-01', '2025-01-01')).toBeCloseTo(1, 1);
    });

    it('em escala passada, quem ainda não tinha os anos exigidos naquela data não é experiente', () => {
        // Conhece desde 2023-06-01: hoje já passou de 3 anos, mas em 2025-06-01 tinha 2.
        const emp = employee('E', [conhece('P1', '2023-06-01')]);
        expect(isEmployeeExperiencedAtStation(emp, 'P1', 3, '2025-06-01')).toBe(false);
        expect(isEmployeeExperiencedAtStation(emp, 'P1', 3, '2026-07-01')).toBe(true);
    });

    it('em escala futura, conta a experiência que o empregado terá na data', () => {
        const emp = employee('E', [conhece('P1', '2024-10-01')]);
        expect(isEmployeeExperiencedAtStation(emp, 'P1', 2, '2026-10-04')).toBe(true);
    });
});

describe('autoAllocateDraftGroup — Draft Operacional com a regra da Escala Diária', () => {
    const draft = (employees: Employee[], stations: WorkStationWithConfig[], isAvailable: (e: Employee) => boolean = () => true, current: DailyAllocation[] = []) =>
        autoAllocateDraftGroup({ date: DATE, groupCode: 'G1', employees, workStations: stations, currentAllocations: current, sectorId: 'x', isAvailable });

    it('só aloca quem a disponibilidade libera (ex.: ausente hoje fica de fora)', () => {
        const employees = [
            employee('VET', [conhece('P1', VETERANO)]),
            employee('AUSENTE', [conhece('P1', VETERANO)]),
        ];
        const result = draft(employees, [station('P1', 2)], e => e.id !== 'AUSENTE');
        expect(result.map(a => a.employeeId)).toEqual(['VET']);
    });

    it('posto com 0 vagas no Draft não recebe ninguém', () => {
        const result = draft([employee('VET', [conhece('P1', VETERANO)])], [station('P1', 0)]);
        expect(result).toHaveLength(0);
    });

    it('exige conhecimento e não completa o posto só com inexperientes', () => {
        const employees = [
            employee('NOV1', [conhece('P1', NOVATO)]),
            employee('NOV2', [conhece('P1', NOVATO)]),
            employee('LEIGO', []),
        ];
        const p1 = ocupantes(draft(employees, [station('P1', 2)]), 'P1');
        expect(p1.map(a => a.employeeId)).not.toContain('LEIGO');
        expect(p1.length).toBeLessThan(2);
    });

    it('respeita as células já preenchidas do Draft', () => {
        const current: DailyAllocation[] = [{
            id: 'c', sectorId: 'x', date: DATE_STR, shiftId: DRAFT_SHIFT_ID, stationId: 'P1',
            employeeId: 'VET', status: 'NORMAL', position: 0,
        }];
        const employees = [
            employee('VET', [conhece('P1', VETERANO)]),
            employee('NOV', [conhece('P1', NOVATO)]),
        ];
        const result = draft(employees, [station('P1', 2)], () => true, current);
        expect(result).toEqual([expect.objectContaining({ employeeId: 'NOV', position: 1 })]);
    });
});
