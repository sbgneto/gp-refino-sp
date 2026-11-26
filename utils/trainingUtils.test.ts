import { describe, it, expect } from 'vitest';
import { calculateTrainingProgress } from './trainingUtils';
import { Employee, EmployeeRecord } from '../types';

/**
 * Horas de treinamento que vêm de PHTT para o ADM de treinamento (8h por dia
 * útil, sem alocação). O dia só conta quando ESTE PHTT é o que vale na data
 * (`getPhttVigente`): um PHTT curto para um grupo, dentro do de treinamento,
 * tira a pessoa do ADM naqueles dias; e o mesmo PHTT gravado duas vezes
 * contava cada dia em dobro.
 *
 * Semana de 05 a 09/10/2026: segunda a sexta, sem feriado.
 */

const SETOR = '0f75065a-1dbc-40e1-b8ec-a4e0dd53fd13';

const reg = (id: string, type: string, value: string, startDate: string, endDate: string, details?: object): EmployeeRecord => ({
    id, sectorId: SETOR, type: type as EmployeeRecord['type'], value, startDate, endDate,
    details: details ? JSON.stringify(details) : undefined,
});

const empregado = (records: EmployeeRecord[]): Employee => ({
    id: 'e1', sectorId: SETOR, name: 'X', shortName: 'X', key: 'x', matricula: 'x', status: 'ACTIVE',
    history: { absences: [], swaps: [], reinforcements: [], records },
});

const treinamento = reg('t', 'TREINAMENTO', 'POSTO A', '2026-10-05', '2026-10-09', { totalHours: 100 });
const phttTreino = (id: string) => reg(id, 'PHTT', 'ADM', '2026-10-05', '2026-10-09', { admStationId: 'ADM_TRAINING' });
const horas = (records: EmployeeRecord[]) =>
    calculateTrainingProgress(empregado(records), [], [], [], '2026-12-31')[0].hoursScheduled;

describe('calculateTrainingProgress — dias de PHTT no ADM de treinamento', () => {
    it('conta 8h por dia útil do PHTT de treinamento', () => {
        expect(horas([treinamento, phttTreino('p1')])).toBe(40);
    });

    it('não conta o dia em que um PHTT curto para um grupo vale por cima', () => {
        const curto = reg('p2', 'PHTT', 'G2', '2026-10-07', '2026-10-07');
        expect(horas([treinamento, phttTreino('p1'), curto])).toBe(32);
        expect(horas([curto, phttTreino('p1'), treinamento])).toBe(32);
    });

    it('PHTT de treinamento gravado duas vezes não conta o dia em dobro', () => {
        expect(horas([treinamento, phttTreino('p1'), phttTreino('p3')])).toBe(40);
    });
});
