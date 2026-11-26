import { describe, it, expect, vi } from 'vitest';
import { DailyAllocation, Employee, EmployeeRecord, ProficiencyAssessment, ProficiencyLevel, ShiftCycle, WorkStationWithConfig } from '../types';

// Como em reinforcementExperiente.test.ts: todo mundo está disponível para o
// grupo do turno; o que se testa aqui é quem, no TREINAMENTO ou no EXTRAS,
// fecharia a vaga por dentro.
vi.mock('./scheduleUtils', async (importOriginal) => {
    const real = await importOriginal<typeof import('./scheduleUtils')>();
    return { ...real, calculateShiftGroup: () => 'A', isEmployeeAvailableForGroup: () => true };
});
vi.mock('../supabase', () => ({ supabase: {} }));

import { calculateReinforcementNeeds } from './reinforcementUtils';
import { getSectorSystemIds } from '../data';

const DATE = new Date('2026-10-16T12:00:00');
const DIA = '2026-10-16';
const ciclos = [{ sectorId: 'x', effectiveFrom: '2020-01-01', shiftsConfig: [{ id: 'T1', name: 'T1', startTime: '07:45' }] }] as unknown as ShiftCycle[];
const { STATION_TRAINING, STATION_EXTRAS } = getSectorSystemIds('x');

const AREA = { id: 'P1', name: 'ÁREA U-50', minOperators: 2, requiredExperienceYears: 3, trainingDurationHours: 10 } as WorkStationWithConfig;
const PAINEL = { id: 'P2', name: 'PAINEL U-50', minOperators: 1, requiredExperienceYears: 3, trainingDurationHours: 10 } as WorkStationWithConfig;

const empregado = (id: string, niveis: Record<string, ProficiencyLevel | null>, extras: EmployeeRecord[] = []): Employee => ({
    id, sectorId: 'x', name: id, shortName: id, key: id, matricula: id, status: 'ACTIVE',
    history: {
        absences: [], swaps: [], reinforcements: [],
        records: [
            ...Object.keys(niveis).map(posto => ({ id: `${id}-${posto}`, type: 'CONHECIMENTO', value: posto, startDate: '2026-01-01' })),
            ...extras,
        ] as EmployeeRecord[],
    },
    proficiency: Object.entries(niveis)
        .filter(([, nivel]) => nivel !== null)
        .map(([posto, nivel]) => ({
            id: `${id}-${posto}-av`, employeeId: id, sectorId: 'x', stationName: posto,
            level: nivel as ProficiencyLevel, effectiveDate: '2026-01-01', createdAt: '2026-01-01T00:00:00Z',
        } as ProficiencyAssessment)),
});

const treinamento = (id: string, prioridade = false) => ({
    id: `${id}-tr`, type: 'TREINAMENTO', value: 'X', startDate: '2026-10-01',
    details: prioridade ? JSON.stringify({ priority: true }) : undefined,
} as EmployeeRecord);

const aloc = (emp: Employee, stationId: string): DailyAllocation => ({
    id: `a-${emp.id}-${stationId}`, sectorId: 'x', date: DIA, shiftId: 'T1', employeeId: emp.id, stationId, status: 'NORMAL',
});

const vaga = (grupo: Employee[], postos: WorkStationWithConfig[], alocacoes: DailyAllocation[]) => {
    const needs = calculateReinforcementNeeds(grupo, postos, alocacoes, ciclos, DATE, 1);
    expect(needs).toHaveLength(1);
    return needs[0];
};

describe('vaga coberta por dentro do turno', () => {
    // O caso do LOTARIO: falta uma pessoa no turno e ele está no TREINAMENTO
    // conhecendo o posto vago.
    const veterano = empregado('VETERANO', { [AREA.name]: 'VS' });
    const fernanda = empregado('FERNANDA', { [AREA.name]: 'VS' });

    it('quem está no treinamento e conhece o posto vago cobre a vaga; o total não muda', () => {
        const lotario = empregado('LOTARIO', { [PAINEL.name]: 'VO' }, [treinamento('LOTARIO')]);
        const need = vaga([veterano, fernanda, lotario], [AREA, PAINEL], [aloc(lotario, STATION_TRAINING)]);
        expect(need.vacancies).toBe(1);
        expect(need.vagasInternas).toBe(1);
        expect(need.coberturaInterna).toEqual([
            { employeeId: 'LOTARIO', origem: 'TREINAMENTO', prioritario: false, stationName: PAINEL.name },
        ]);
    });

    it('quem está no treinamento sem conhecer nenhum posto vago não cobre', () => {
        const novato = empregado('NOVATO', {}, [treinamento('NOVATO')]);
        const need = vaga([veterano, fernanda, novato], [AREA, PAINEL], [aloc(novato, STATION_TRAINING)]);
        expect(need.vacancies).toBe(1);
        expect(need.vagasInternas).toBe(0);
        expect(need.coberturaInterna).toEqual([]);
    });

    it('quem está no EXTRAS também cobre', () => {
        const jonatan = empregado('JONATAN', { [PAINEL.name]: 'VS' });
        const need = vaga([veterano, fernanda, jonatan], [AREA, PAINEL], [aloc(jonatan, STATION_EXTRAS)]);
        expect(need.vacancies).toBe(1);
        expect(need.coberturaInterna).toEqual([expect.objectContaining({ employeeId: 'JONATAN', origem: 'EXTRAS' })]);
    });

    it('treinamento prioritário entra, marcado', () => {
        const paulo = empregado('PAULO', { [PAINEL.name]: 'VS' }, [treinamento('PAULO', true)]);
        const need = vaga([veterano, fernanda, paulo], [AREA, PAINEL], [aloc(paulo, STATION_TRAINING)]);
        expect(need.vagasInternas).toBe(1);
        expect(need.coberturaInterna).toEqual([expect.objectContaining({ employeeId: 'PAULO', prioritario: true })]);
    });

    it('um VO não é sugerido para fechar posto de duas vagas sem VS', () => {
        // ÁREA com um VO; o outro VO no treinamento completaria o posto só com VO.
        const rueda = empregado('RUEDA', { [AREA.name]: 'VO' });
        const lis = empregado('LIS', { [AREA.name]: 'VO' }, [treinamento('LIS')]);
        const need = vaga([rueda, lis], [AREA], [aloc(lis, STATION_TRAINING)]);
        expect(need.vacancies).toBe(1);
        expect(need.vagasInternas).toBe(0);
        expect(need.coberturaInterna).toEqual([]);
    });

    it('cobertura parcial: duas vagas, só uma fecha por dentro', () => {
        const lotario = empregado('LOTARIO', { [PAINEL.name]: 'VO' }, [treinamento('LOTARIO')]);
        const need = vaga([veterano, lotario], [AREA, PAINEL], [aloc(lotario, STATION_TRAINING)]);
        expect(need.vacancies).toBe(2);
        expect(need.vagasInternas).toBe(1);
    });

    it('é estável: a simulação embaralha, mas a contagem e quem cobre não mudam entre execuções', () => {
        // Dois candidatos para uma vaga: roda a simulação por candidato.
        const lotario = empregado('LOTARIO', { [PAINEL.name]: 'VO' }, [treinamento('LOTARIO')]);
        const tanaka = empregado('TANAKA', { [PAINEL.name]: 'VO', [AREA.name]: 'VS' }, [treinamento('TANAKA')]);
        const alocacoes = [aloc(lotario, STATION_TRAINING), aloc(tanaka, STATION_TRAINING)];
        for (let i = 0; i < 30; i++) {
            const need = vaga([veterano, fernanda, lotario, tanaka], [AREA, PAINEL], alocacoes);
            expect(need.vagasInternas).toBe(1);
            expect(need.coberturaInterna.map(c => c.employeeId).sort()).toEqual(['LOTARIO', 'TANAKA']);
        }
    });

    it('quem está no treinamento com reforço no turno já conta normalmente', () => {
        const reforco = { id: 'r', type: 'REFORCO', value: 'REFORCO', startDate: DIA, details: JSON.stringify({ shiftId: 'T1' }) } as EmployeeRecord;
        const lotario = empregado('LOTARIO', { [PAINEL.name]: 'VO' }, [treinamento('LOTARIO'), reforco]);
        expect(calculateReinforcementNeeds([veterano, fernanda, lotario], [AREA, PAINEL], [aloc(lotario, STATION_TRAINING)], ciclos, DATE, 1)).toEqual([]);
    });
});
