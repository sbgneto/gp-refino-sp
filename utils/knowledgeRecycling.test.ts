import { describe, it, expect } from 'vitest';
import { descreverReciclagem, resumirReciclagem, statusReciclagem } from './knowledgeRecycling';

describe('statusReciclagem — as três cores do monitoramento', () => {
    it('separa em dia, reciclagem e sem registro', () => {
        expect(statusReciclagem({ lastDate: '2026-09-01', isCritical: false })).toBe('em_dia');
        expect(statusReciclagem({ lastDate: '2026-01-01', isCritical: true })).toBe('reciclagem');
        expect(statusReciclagem({ lastDate: null, isCritical: true })).toBe('sem_registro');
    });
});

describe('descreverReciclagem — tooltip da bolinha', () => {
    it('traz última operação, horas e dias sem operar', () => {
        const t = descreverReciclagem({ lastDate: '2026-09-14', isCritical: false, hours: 132.4 }, '2026-09-24');
        expect(t).toContain('Última operação: 14/09/2026');
        expect(t).toContain('Horas de operação (365 dias): 132h');
        expect(t).toContain('Dias sem operar: 10');
    });

    it('sem registro diz que não houve operação na janela', () => {
        expect(descreverReciclagem({ lastDate: null, isCritical: true, hours: 0 })).toContain('Sem operação registrada');
    });
});

describe('resumirReciclagem — totais do gráfico', () => {
    it('conta por status e, por posto, trata sem registro como crítico', () => {
        const r = resumirReciclagem([
            { posto: 'A', status: 'em_dia' },
            { posto: 'A', status: 'reciclagem' },
            { posto: 'B', status: 'sem_registro' },
            { posto: 'B', status: 'reciclagem' },
        ]);
        expect(r).toMatchObject({ total: 4, emDia: 1, reciclagem: 2, semRegistro: 1 });
        expect(r.porPosto[0]).toEqual({ nome: 'B', total: 2, criticos: 2 });
    });
});
