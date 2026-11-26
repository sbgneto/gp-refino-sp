import { describe, expect, it } from 'vitest';
import { EmployeeRecord, Ranking } from '../types';
import { periodoDoResumo, resumoDoGrupo, sugerirRodada } from './feriasPlanilha';

const ferias = (id: string, startDate: string, endDate = startDate): EmployeeRecord => ({
    id, sectorId: 's', type: 'AUSENCIA', value: 'FÉRIAS', startDate, endDate,
});

const ranking = (id: string, year: number, start: string, end: string): Ranking => ({
    id, sector_id: 's', year, cutoff_date: start, marking_start_date: start, marking_end_date: end,
    created_at: '2026-01-01T00:00:00Z', created_by: 'x',
});

describe('sugerirRodada', () => {
    const rankings = [ranking('r26', 2026, '2026-01-01', '2026-12-31'), ranking('r27', 2027, '2027-01-01', '2027-12-31')];

    it('primeira marcação do período é a rodada 1', () => {
        expect(sugerirRodada({ records: [], inicio: '2026-03-01', rankings })).toBe(1);
    });

    it('conta só as férias do mesmo período de marcação', () => {
        const records = [
            ferias('a', '2026-02-01', '2026-02-15'),
            ferias('b', '2026-07-01', '2026-07-10'),
            ferias('c', '2027-01-10', '2027-01-20'),
            { ...ferias('d', '2026-05-01'), value: 'FOLGA' },
        ];
        expect(sugerirRodada({ records, inicio: '2026-10-01', rankings })).toBe(3);
        expect(sugerirRodada({ records, inicio: '2027-05-01', rankings })).toBe(2);
    });

    it('ignora a própria férias na edição', () => {
        const records = [ferias('a', '2026-02-01'), ferias('b', '2026-07-01')];
        expect(sugerirRodada({ records, inicio: '2026-07-01', rankings, ignorarRecordId: 'b' })).toBe(2);
    });

    it('sem ranking aplicável, o período é o ano civil', () => {
        const records = [ferias('a', '2025-02-01'), ferias('b', '2025-07-01')];
        expect(sugerirRodada({ records, inicio: '2025-11-01', rankings })).toBe(3);
    });
});

describe('periodoDoResumo', () => {
    const rankings = [
        ranking('r25', 2025, '2025-12-01', '2026-11-30'),
        ranking('r26', 2026, '2026-12-01', '2027-11-30'),
    ];

    it('usa a janela de marcação do ranking que cobre a data', () => {
        expect(periodoDoResumo('2027-03-10', rankings)).toEqual({ inicio: '2026-12-01', fim: '2027-11-30', rankingAno: 2026 });
        expect(periodoDoResumo('2026-11-17', rankings)).toEqual({ inicio: '2025-12-01', fim: '2026-11-30', rankingAno: 2025 });
    });

    it('sem ranking, o ano civil', () => {
        expect(periodoDoResumo('2024-05-01', rankings)).toEqual({ inicio: '2024-01-01', fim: '2024-12-31' });
    });
});

describe('resumoDoGrupo', () => {
    // Trabalha em dia par do mês.
    const trabalhaNoDia = (d: Date) => d.getDate() % 2 === 0;

    it('sem férias, todo dia de trabalho fica com 0 pessoas', () => {
        const r = resumoDoGrupo({ inicio: '2026-12-01', fim: '2027-11-30', trabalhaNoDia: () => true, periodos: [] });
        expect(r.diasDeTrabalho).toBe(365);
        expect(r.porPessoasEmFerias).toEqual([365]);
    });

    it('distribui os dias de trabalho pela quantidade de pessoas em férias', () => {
        const r = resumoDoGrupo({
            inicio: '2026-01-01',
            fim: '2026-12-31',
            trabalhaNoDia,
            periodos: [
                { inicio: '2026-01-01', fim: '2026-01-10' }, // dias pares: 2,4,6,8,10
                { inicio: '2026-01-05', fim: '2026-01-06' }, // dia 6 com 2 pessoas
            ],
        });
        const total = r.porPessoasEmFerias.reduce((a, b) => a + b, 0);
        expect(total).toBe(r.diasDeTrabalho);
        expect(r.porPessoasEmFerias[1]).toBe(4);
        expect(r.porPessoasEmFerias[2]).toBe(1);
    });

    it('recorta férias que cruzam as bordas do período', () => {
        const r = resumoDoGrupo({
            inicio: '2026-12-01',
            fim: '2027-11-30',
            trabalhaNoDia: () => true,
            periodos: [{ inicio: '2026-11-25', fim: '2026-12-03' }, { inicio: '2027-11-28', fim: '2027-12-15' }],
        });
        expect(r.porPessoasEmFerias[1]).toBe(6);
    });
});
