import { describe, expect, it } from 'vitest';
import { DailyAllocation, Employee } from '../types';
import { mesAlvo, podeInicializarAutomaticamente, proximaVirada, saiNaLimpeza } from './inicializacaoMensal';

describe('mesAlvo', () => {
    it('DC (90 dias): em 03/11/2026 o alvo já é fevereiro de 2027', () => {
        expect(mesAlvo('2026-11-02', 90)).toMatchObject({ year: 2027, month: 0, inicio: '2027-01-01', fim: '2027-01-31' });
        expect(mesAlvo('2026-11-03', 90)).toMatchObject({ year: 2027, month: 1, inicio: '2027-02-01', fim: '2027-02-28' });
    });

    it('fevereiro de ano bissexto termina no dia 29', () => {
        expect(mesAlvo('2027-12-15', 60).fim).toBe('2028-02-29');
    });

    it('sem prazo configurado usa 30 dias, como o resto do app', () => {
        expect(mesAlvo('2026-11-07', 0).inicio).toBe('2026-12-01');
        expect(mesAlvo('2026-11-07', undefined).inicio).toBe('2026-12-01');
    });

    it('vira o ano', () => {
        expect(mesAlvo('2026-12-31', 1)).toMatchObject({ year: 2027, month: 0 });
    });
});

describe('proximaVirada', () => {
    it('diz o próximo mês e o dia em que ele entra no prazo', () => {
        expect(proximaVirada('2026-11-07', 90)).toEqual({
            mes: expect.objectContaining({ inicio: '2027-03-01' }),
            data: '2026-12-01',
        });
    });

    it('o dia da virada é exatamente quando o mês vira o alvo', () => {
        const { mes, data } = proximaVirada('2026-11-07', 90);
        expect(mesAlvo(data, 90).inicio).toBe(mes.inicio);
    });
});

describe('podeInicializarAutomaticamente', () => {
    const ok = { habilitado: true, settingsRowMissing: false, podeMontarEscala: true, simulando: false, online: true };

    it('só com tudo certo', () => {
        expect(podeInicializarAutomaticamente(ok)).toBe(true);
    });

    it.each([
        ['desligado no setor', { habilitado: false }],
        ['configuração não lida', { settingsRowMissing: true }],
        ['sem permissão de montar escala', { podeMontarEscala: false }],
        ['em simulação de perfil', { simulando: true }],
        ['offline', { online: false }],
    ])('não roda: %s', (_, mudanca) => {
        expect(podeInicializarAutomaticamente({ ...ok, ...mudanca })).toBe(false);
    });
});

describe('saiNaLimpeza', () => {
    const mes = mesAlvo('2026-11-03', 90);
    const MARCADOR = 'marcador';
    const aloc = (p: Partial<DailyAllocation>): DailyAllocation => ({
        id: 'a', sectorId: 's', date: '2027-02-10', shiftId: 'T1', stationId: 'posto', employeeId: 'e1',
        status: 'NORMAL', position: 0, ...p,
    } as DailyAllocation);
    const comReforco = { id: 'e1', history: { records: [{ id: 'r', type: 'REFORCO', startDate: '2027-02-10', value: '', details: { shiftId: 'T1' } }] } } as unknown as Employee;
    const porId = new Map([['e1', comReforco]]);
    const vazio = new Map<string, Employee>();

    it('tira as alocações do mês e só elas', () => {
        expect(saiNaLimpeza(aloc({}), mes, MARCADOR, false, vazio)).toBe(true);
        expect(saiNaLimpeza(aloc({ date: '2027-01-31' }), mes, MARCADOR, false, vazio)).toBe(false);
        expect(saiNaLimpeza(aloc({ date: '2027-03-01' }), mes, MARCADOR, false, vazio)).toBe(false);
    });

    it('mantém o marcador de liberação, como o botão', () => {
        expect(saiNaLimpeza(aloc({ stationId: MARCADOR }), mes, MARCADOR, false, vazio)).toBe(false);
    });

    it('sem preservar reforços, o botão tira o reforço também (comportamento de sempre)', () => {
        expect(saiNaLimpeza(aloc({}), mes, MARCADOR, false, porId)).toBe(true);
    });

    it('a automática mantém quem está por REFORÇO no turno, e só nesse turno', () => {
        expect(saiNaLimpeza(aloc({}), mes, MARCADOR, true, porId)).toBe(false);
        expect(saiNaLimpeza(aloc({ shiftId: 'T2' }), mes, MARCADOR, true, porId)).toBe(true);
    });

    it('a automática mantém alocação EXTRA e PERMUTA', () => {
        expect(saiNaLimpeza(aloc({ status: 'EXTRA' }), mes, MARCADOR, true, vazio)).toBe(false);
        expect(saiNaLimpeza(aloc({ status: 'PERMUTA' }), mes, MARCADOR, true, vazio)).toBe(false);
    });
});
