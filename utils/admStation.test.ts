import { describe, it, expect } from 'vitest';
import { Employee, EmployeeRecord, WorkStation } from '../types';
import { getAdmStationIdOnDate, getAdmStationRecordOnDate } from './scheduleUtils';
import { calculateEmployeeKnowledgeStats } from './trainingUtils';

/**
 * O rodízio de posto do ADM (TROCA_ADM) é um registro à parte: não mexe no
 * PHT/PHTT. Quem lê só o PHT/PHTT mostra o posto de antes do rodízio — foi o
 * defeito do lembrete push do ADM. Prioridade: TROCA_ADM > PHTT ADM > PHT ADM.
 */

let seq = 0;
const reg = (type: string, value: string, startDate: string, endDate?: string, details?: object): EmployeeRecord =>
    ({ id: `r${seq++}`, type, value, startDate, endDate, details: details ? JSON.stringify(details) : undefined } as EmployeeRecord);

const regs = [
    reg('PHT', 'G3', '2020-01-01'),
    reg('PHTT', 'ADM', '2026-09-01', '2026-12-31', { admStationId: 'OPMAN U-01' }),
    reg('TROCA_ADM', 'ADM', '2026-10-05', '2026-10-09', { admStationId: 'GPI' }),
];

describe('getAdmStationIdOnDate', () => {
    it('o rodízio vence o PHTT enquanto vigente', () => {
        expect(getAdmStationIdOnDate(regs, '2026-10-04')).toBe('OPMAN U-01');
        expect(getAdmStationIdOnDate(regs, '2026-10-05')).toBe('GPI');
        expect(getAdmStationIdOnDate(regs, '2026-10-09')).toBe('GPI');
        expect(getAdmStationIdOnDate(regs, '2026-10-10')).toBe('OPMAN U-01');
    });

    it('fora do ADM não há posto ADM', () => {
        expect(getAdmStationRecordOnDate(regs, '2026-08-31')).toBeUndefined();
        expect(getAdmStationIdOnDate(regs, '2026-08-31')).toBeNull();
    });

    it('PHT ADM vale quando não há PHTT; PHTT numérico (banco de horas) não conta', () => {
        const r = [
            reg('PHT', 'ADM', '2020-01-01', undefined, { admStationId: 'GPI' }),
            reg('PHTT', '12', '2026-10-01', '2026-10-01'),
        ];
        expect(getAdmStationIdOnDate(r, '2026-10-01')).toBe('GPI');
    });
});

describe('calculateEmployeeKnowledgeStats — dias de ADM em rodízio', () => {
    const station = (id: string, name: string): WorkStation =>
        ({ id, sectorId: 's', name, type: 'ADMIN', position: 0 } as WorkStation);
    const stations = [station('w1', 'OPMAN U-01'), station('w2', 'GPI')];
    const emp = { id: 'e', sectorId: 's', status: 'ACTIVE', history: { absences: [], records: regs } } as unknown as Employee;
    // 05 a 09/10/2026 é segunda a sexta
    const dias = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09']
        .map(d => new Date(`${d}T00:00:00`));

    it('credita as horas ao posto do rodízio, não ao do PHTT', () => {
        const stats = calculateEmployeeKnowledgeStats(emp, [], stations, [], undefined, dias, '2026-10-10');
        const horas = Object.fromEntries(stats.map(s => [s.station.name, s.hours]));
        expect(horas['GPI']).toBe(40);
        expect(horas['OPMAN U-01'] ?? 0).toBe(0);
    });
});

/**
 * Reforço no ADM lançado pelo formulário de registro não cria alocação: a grade
 * o desenha a partir do registro. "Postos mais operados" precisa contá-lo — foi
 * o caso do JONAS (OPMAN U-650 em 13/11/2026) sumindo do tooltip, enquanto o do
 * PAULO, criado pela grade com alocação EXTRA, aparecia.
 */
describe('calculateEmployeeKnowledgeStats — reforço no ADM', () => {
    const station = (id: string, name: string, type: 'ADMIN' | 'SHIFT' = 'ADMIN'): WorkStation =>
        ({ id, sectorId: 's', name, type, position: 0 } as WorkStation);
    const stations = [station('u01', 'OPMAN U-01'), station('u650', 'OPMAN U-650'), station('sup', 'SUPERVISOR', 'SHIFT')];
    const shifts = [{ id: 'DIA', name: 'DIA', duration: 12 }] as any;
    const dia = [new Date('2026-11-13T00:00:00')];
    const reforco = (posto: string) =>
        reg('REFORCO', 'REFORCO', '2026-11-13', '2026-11-13', { group: 'ADM', duration: 8, admStationId: posto });
    const empCom = (records: EmployeeRecord[]) =>
        ({ id: 'e', sectorId: 's', status: 'ACTIVE', history: { absences: [], records: [reg('PHT', 'G3', '2000-01-01'), ...records] } } as unknown as Employee);
    const horas = (stats: ReturnType<typeof calculateEmployeeKnowledgeStats>) =>
        Object.fromEntries(stats.map(s => [s.station.name, s.hours]));

    it('conta o reforço sem alocação, mesmo com outra alocação no dia', () => {
        const alocacaoOutroPosto = { id: 'a1', sectorId: 's', date: '2026-11-13', shiftId: 'DIA', stationId: 'sup', employeeId: 'e', status: 'NORMAL' } as any;
        const stats = calculateEmployeeKnowledgeStats(empCom([reforco('OPMAN U-650')]), [alocacaoOutroPosto], stations, shifts, undefined, dia, '2026-11-13');
        expect(horas(stats)['OPMAN U-650']).toBe(8);
    });

    it('com a alocação EXTRA no posto, conta uma vez e com a duração do reforço', () => {
        const extra = { id: 'a2', sectorId: 's', date: '2026-11-13', shiftId: 'DIA', stationId: 'u01', employeeId: 'e', status: 'EXTRA', details: { group: 'ADM', duration: 8, admStationId: 'OPMAN U-01' } } as any;
        const stats = calculateEmployeeKnowledgeStats(empCom([reforco('OPMAN U-01')]), [extra], stations, shifts, undefined, dia, '2026-11-13');
        expect(horas(stats)['OPMAN U-01']).toBe(8);
    });

    it('depois da data de referência ainda não conta', () => {
        const stats = calculateEmployeeKnowledgeStats(empCom([reforco('OPMAN U-650')]), [], stations, shifts, undefined, [new Date('2026-11-12T00:00:00')], '2026-11-12');
        expect(horas(stats)['OPMAN U-650'] ?? 0).toBe(0);
    });
});

/**
 * Dia de ADM pelo PHT/PHTT só conta quando a grade o põe na linha do ADM:
 * ausente fica de fora, e feriado do setor é dia sem expediente.
 */
describe('calculateEmployeeKnowledgeStats — ausência e feriado do setor no ADM', () => {
    const stations = [{ id: 'gpi', sectorId: 's', name: 'GPI', type: 'ADMIN', position: 0 } as WorkStation];
    // 09 a 13/11/2026 é segunda a sexta
    const semana = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13']
        .map(d => new Date(`${d}T00:00:00`));
    const empCom = (extras: EmployeeRecord[]) =>
        ({ id: 'e', sectorId: 's', status: 'ACTIVE', history: { absences: [], records: [reg('PHT', 'ADM', '2020-01-01', undefined, { admStationId: 'GPI' }), ...extras] } } as unknown as Employee);
    const horasGpi = (emp: Employee, feriados?: { day: number; month: number; name: string }[]) =>
        calculateEmployeeKnowledgeStats(emp, [], stations, [], undefined, semana, '2026-11-13', feriados)
            .find(s => s.station.name === 'GPI')?.hours ?? 0;

    it('semana cheia: 5 dias de 8h', () => {
        expect(horasGpi(empCom([]))).toBe(40);
    });

    it('férias tiram os dias de ausência', () => {
        expect(horasGpi(empCom([reg('AUSENCIA', 'FÉRIAS', '2026-11-11', '2026-11-13')]))).toBe(16);
    });

    it('feriado do setor tira o dia', () => {
        expect(horasGpi(empCom([]), [{ day: 12, month: 11, name: 'Feriado local' }])).toBe(32);
    });

    it('reforço no ADM de quem está ausente não conta', () => {
        const emp = empCom([
            reg('AUSENCIA', 'FÉRIAS', '2026-11-13', '2026-11-13'),
            reg('REFORCO', 'REFORCO', '2026-11-13', '2026-11-13', { group: 'ADM', duration: 8, admStationId: 'GPI' }),
        ]);
        expect(horasGpi(emp)).toBe(32);
    });
});
