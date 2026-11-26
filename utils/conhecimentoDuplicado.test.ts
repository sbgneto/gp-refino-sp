import { describe, expect, it } from 'vitest';
import { EmployeeRecord } from '../types';
import { alocacoesSemCobertura, coberturaDosOutros, conhecimentoSobreposto } from './conhecimentoDuplicado';

const postos = [{ id: 'u50', name: 'ÁREA U-50' }, { id: 'u650', name: 'ÁREA U-650' }];
const k = (id: string, value: string, startDate: string, endDate?: string): EmployeeRecord =>
    ({ id, sectorId: 's', type: 'CONHECIMENTO', value, startDate, endDate } as EmployeeRecord);

describe('conhecimentoSobreposto', () => {
    const records = [k('a', 'ÁREA U-50', '2026-07-01'), k('b', 'ÁREA U-650', '2026-01-01', '2026-03-31')];

    it('acusa o mesmo posto com período cruzado (caso LUCAS)', () => {
        expect(conhecimentoSobreposto(records, { value: 'ÁREA U-50', startDate: '2026-07-20' }, postos)?.id).toBe('a');
    });

    it('compara pelo nome resolvido, mesmo com o registro guardando o id', () => {
        expect(conhecimentoSobreposto([k('x', 'u50', '2026-01-01')], { value: 'ÁREA U-50', startDate: '2026-02-01' }, postos)?.id).toBe('x');
    });

    it('não acusa períodos que não se cruzam, outro posto ou o próprio registro em edição', () => {
        expect(conhecimentoSobreposto(records, { value: 'ÁREA U-650', startDate: '2026-04-01' }, postos)).toBeUndefined();
        expect(conhecimentoSobreposto(records, { value: 'CAMPO B', startDate: '2026-07-20' }, postos)).toBeUndefined();
        expect(conhecimentoSobreposto(records, { value: 'ÁREA U-50', startDate: '2026-06-01' }, postos, 'a')).toBeUndefined();
    });

    it('ignora outros tipos de registro', () => {
        const t = { ...k('t', 'ÁREA U-50', '2026-07-01'), type: 'TREINAMENTO' } as EmployeeRecord;
        expect(conhecimentoSobreposto([t], { value: 'ÁREA U-50', startDate: '2026-07-01' }, postos)).toBeUndefined();
    });
});

describe('exclusão de CONHECIMENTO preserva o que o outro cobre', () => {
    const aloc = [{ id: '1', date: '2026-06-15' }, { id: '2', date: '2026-07-10' }, { id: '3', date: '2026-11-01' }];

    it('apagar o duplicado (20/07) mantém todas as alocações cobertas pelo de 01/07', () => {
        const records = [k('antigo', 'ÁREA U-50', '2026-07-01'), k('novo', 'ÁREA U-50', '2026-07-20')];
        const saem = alocacoesSemCobertura(aloc, coberturaDosOutros(records, records[1], postos));
        expect(saem.map(a => a.id)).toEqual(['1']);
    });

    it('sem outro CONHECIMENTO do posto, saem todas (comportamento de sempre)', () => {
        const records = [k('so', 'ÁREA U-50', '2026-07-01'), k('outro', 'ÁREA U-650', '2026-01-01')];
        expect(alocacoesSemCobertura(aloc, coberturaDosOutros(records, records[0], postos))).toHaveLength(3);
    });
});
