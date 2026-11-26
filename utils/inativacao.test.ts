import { describe, it, expect } from 'vitest';
import { Employee, EmployeeRecord } from '../types';
import {
    encerrarRegistrosNaInativacao, cancelarInativacao, encerrarInativacaoNaReativacao,
    comStatusDaInativacao, getInativacaoProgramada,
} from './inativacao';
import { fimDoUltimoVinculo } from './allocationConflicts';
import { hasAbsenceRecordOnDate } from './scheduleUtils';
import { removerRegistro } from './phtExclusao';

const reg = (id: string, type: string, value: string, startDate: string, endDate?: string) =>
    ({ id, sectorId: 'x', type, value, startDate, endDate } as EmployeeRecord);
const emp = (records: EmployeeRecord[], status: Employee['status'] = 'ACTIVE') =>
    ({ id: 'e', sectorId: 'x', name: 'CLARA', shortName: 'CLARA', status, history: { records, absences: [], swaps: [], reinforcements: [] } } as unknown as Employee);
const dia = (d: string) => new Date(d + 'T12:00:00');

describe('inativação com data', () => {
    const records = [
        reg('pht', 'PHT', 'G4', '2026-10-13'),
        reg('con', 'CONHECIMENTO', 'ÁREA U-01', '2000-01-01'),
        reg('fer', 'AUSENCIA', 'FÉRIAS', '2026-09-01', '2026-09-15'),
        reg('ref', 'REFORCO', 'REFORCO', '2026-11-05', '2026-11-05'),
        reg('lic', 'AUSENCIA', 'LICENÇA', '2026-10-20', '2026-11-10'),
        reg('dia', 'AUSENCIA', 'FALTA', '2026-10-31', '2026-10-31'),
    ];
    const inativar = (desde: string) => encerrarRegistrosNaInativacao(records, desde, 'ina', 'x');

    it('em andamento termina na véspera, o que começa na data ou depois sai, e entra o INATIVACAO', () => {
        const { registros, ultimoDia } = inativar('2026-10-31');
        expect(ultimoDia).toBe('2026-10-30');
        const porId = Object.fromEntries(registros.map(r => [r.id, r]));
        expect(Object.keys(porId).sort()).toEqual(['con', 'fer', 'ina', 'lic', 'pht']);
        expect(porId.pht.endDate).toBe('2026-10-30');
        expect(porId.lic.endDate).toBe('2026-10-30');
        expect(porId.fer.endDate).toBe('2026-09-15'); // já terminado: intocado
        expect(porId.ina).toEqual(expect.objectContaining({ type: 'INATIVACAO', startDate: '2026-10-31' }));
        expect(porId.ina.endDate).toBeUndefined();
    });

    it('a partir da data a pessoa está ausente da escala; antes, não', () => {
        const clara = emp(inativar('2026-12-01').registros);
        expect(hasAbsenceRecordOnDate(clara, dia('2026-11-30'))).toBe(false);
        expect(hasAbsenceRecordOnDate(clara, dia('2026-12-01'))).toBe(true);
        expect(hasAbsenceRecordOnDate(clara, dia('2027-03-15'))).toBe(true);
    });

    it('programada: segue ATIVA até a data e vira INACTIVE quando ela chega', () => {
        const clara = emp(inativar('2026-12-01').registros);
        expect(getInativacaoProgramada(clara.history.records, '2026-11-02')?.startDate).toBe('2026-12-01');
        expect(comStatusDaInativacao(clara, '2026-11-30').status).toBe('ACTIVE');
        expect(comStatusDaInativacao(clara, '2026-12-01').status).toBe('INACTIVE');
    });

    it('cancelar devolve os registros como estavam', () => {
        const { registros } = inativar('2026-10-31');
        const ina = registros.find(r => r.id === 'ina')!;
        const volta = cancelarInativacao(registros, ina);
        expect(volta.map(r => [r.id, r.endDate]).sort()).toEqual(records.map(r => [r.id, r.endDate]).sort());
    });

    it('reativar encerra a inativação na véspera de hoje (a programada some)', () => {
        const passada = encerrarInativacaoNaReativacao(inativar('2026-10-31').registros, '2026-11-20');
        expect(passada.find(r => r.id === 'ina')?.endDate).toBe('2026-11-19');
        expect(hasAbsenceRecordOnDate(emp(passada), dia('2026-11-25'))).toBe(false);
        const futura = encerrarInativacaoNaReativacao(inativar('2026-12-01').registros, '2026-11-20');
        expect(futura.find(r => r.id === 'ina')).toBeUndefined();
    });

    it('o vínculo encerrado na véspera é o que a sanitização usa para tirar as alocações', () => {
        expect(fimDoUltimoVinculo(emp(inativar('2026-10-31').registros))).toBe('2026-10-30');
    });

    it('PHT/PHTT numérico (banco de horas) não é vínculo', () => {
        expect(fimDoUltimoVinculo(emp([reg('a', 'PHT', 'G4', '2026-01-01', '2026-10-30'), reg('b', 'PHTT', '12', '2026-10-01')]))).toBe('2026-10-30');
    });
});

describe('apagar PHT reabre o anterior', () => {
    it('o caso da CLARA: PHT ADM lançado e apagado devolve o G4 sem fim', () => {
        const records = [reg('g4', 'PHT', 'G4', '2026-10-13', '2026-10-30'), reg('adm', 'PHT', 'ADM', '2026-10-31')];
        const { registros, reaberto } = removerRegistro(records, 'adm');
        expect(reaberto?.id).toBe('g4');
        expect(registros).toEqual([expect.objectContaining({ id: 'g4', endDate: undefined })]);
    });

    it('havendo um PHT depois do apagado, o reaberto termina na véspera dele', () => {
        const records = [
            reg('g4', 'PHT', 'G4', '2026-01-01', '2026-05-31'),
            reg('g2', 'PHT', 'G2', '2026-06-01', '2026-08-31'),
            reg('g1', 'PHT', 'G1', '2026-09-01'),
        ];
        const { registros, reaberto } = removerRegistro(records, 'g2');
        expect(reaberto?.id).toBe('g4');
        expect(registros.find(r => r.id === 'g4')?.endDate).toBe('2026-08-31');
    });

    it('PHT que não encostava no apagado, e outros tipos, não mudam', () => {
        const records = [reg('g4', 'PHT', 'G4', '2026-01-01', '2026-03-31'), reg('adm', 'PHT', 'ADM', '2026-10-31'), reg('f', 'AUSENCIA', 'FALTA', '2026-10-31', '2026-10-31')];
        expect(removerRegistro(records, 'adm').reaberto).toBeUndefined();
        expect(removerRegistro(records, 'f')).toEqual({ registros: records.filter(r => r.id !== 'f') });
    });
});

describe('quadro de ausências / disponíveis', () => {
    it('com inativação programada, a pessoa sai das listas da Escala a partir da data (como o aposentado)', async () => {
        const { isEmployeeDesligadoOnDate } = await import('./scheduleUtils');
        const { filterActiveEmployees } = await import('../hooks/useActiveEmployees');
        const clara = emp(encerrarRegistrosNaInativacao([reg('pht', 'PHT', 'G4', '2026-10-13')], '2026-12-01', 'ina', 'x').registros);
        expect(isEmployeeDesligadoOnDate(clara, '2026-11-30')).toBe(false);
        expect(isEmployeeDesligadoOnDate(clara, '2026-12-01')).toBe(true);
        expect(filterActiveEmployees([clara], 'x', '2026-11-30')).toHaveLength(1);
        expect(filterActiveEmployees([clara], 'x', '2026-12-05')).toHaveLength(0);
    });
});
