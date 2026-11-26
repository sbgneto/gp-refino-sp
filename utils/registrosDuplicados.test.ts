import { describe, it, expect } from 'vitest';
import { chaveDoRegistro, descartarRegistrosNovosDuplicados } from './registrosDuplicados';
import { EmployeeRecord } from '../types';

const reg = (id: string, extra: Partial<EmployeeRecord> = {}): EmployeeRecord => ({
    id,
    sectorId: 's',
    type: 'AUSENCIA',
    value: 'DÉBITO DE HORAS',
    startDate: '2026-09-30',
    endDate: '2026-10-02',
    details: JSON.stringify({ duration: 12 }),
    ...extra,
});

describe('descartarRegistrosNovosDuplicados', () => {
    it('não grava a cópia nova de um registro existente (o caso dos dez cliques)', () => {
        const existente = reg('a');
        const lista = [existente, reg('b'), reg('c')];
        expect(descartarRegistrosNovosDuplicados(lista, new Set(['a'])).map(r => r.id)).toEqual(['a']);
    });

    it('entre duas cópias novas, fica a primeira', () => {
        expect(descartarRegistrosNovosDuplicados([reg('b'), reg('c')], new Set()).map(r => r.id)).toEqual(['b']);
    });

    it('não toca cópias que já existem no banco — isso é limpeza à parte', () => {
        const lista = [reg('a'), reg('b')];
        expect(descartarRegistrosNovosDuplicados(lista, new Set(['a', 'b']))).toBe(lista);
    });

    it('devolve a mesma lista quando não há o que tirar', () => {
        const lista = [reg('a'), reg('b', { startDate: '2026-11-01' })];
        expect(descartarRegistrosNovosDuplicados(lista, new Set(['a']))).toBe(lista);
    });

    it('detalhe com as chaves em outra ordem, ou em objeto, é o mesmo registro', () => {
        const a = reg('a', { details: JSON.stringify({ group: 'G2', shiftId: 'DIA' }) });
        const b = reg('b', { details: JSON.stringify({ shiftId: 'DIA', group: 'G2' }) });
        const c = { ...reg('c'), details: { group: 'G2', shiftId: 'DIA' } as any };
        expect(chaveDoRegistro(a)).toBe(chaveDoRegistro(b));
        expect(chaveDoRegistro(a)).toBe(chaveDoRegistro(c));
    });

    it('reforço do mesmo dia em outro turno NÃO é duplicado', () => {
        const dia = reg('a', { type: 'REFORCO', value: 'REFORCO', endDate: '2026-09-30', details: JSON.stringify({ shiftId: 'DIA', group: 'G2' }) });
        const noite = reg('b', { type: 'REFORCO', value: 'REFORCO', endDate: '2026-09-30', details: JSON.stringify({ shiftId: 'NOITE', group: 'G2' }) });
        expect(descartarRegistrosNovosDuplicados([dia, noite], new Set(['a'])).map(r => r.id)).toEqual(['a', 'b']);
    });

    it('comentário diferente não é duplicado', () => {
        const lista = [reg('a'), reg('b', { comment: 'atestado entregue' })];
        expect(descartarRegistrosNovosDuplicados(lista, new Set(['a'])).map(r => r.id)).toEqual(['a', 'b']);
    });
});
