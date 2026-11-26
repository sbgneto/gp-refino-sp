import { describe, it, expect } from 'vitest';
import { DailyAllocation, Employee, EmployeeRecord } from '../types';
import { mesclarAlocacoesDeTreinamento, planoEfetivacao, podeEfetivarTreinamento } from './trainingUtils';
import { getEndedTrainingRecord } from './proficiency';

const aloc = (id: string, date: string): DailyAllocation => ({
    id, sectorId: 'x', date, shiftId: 'T1', employeeId: 'E', stationId: 'TREINO', status: 'NORMAL',
});

const empregado = (records: Partial<EmployeeRecord>[]): Employee => ({
    id: 'E', sectorId: 'x', name: 'LOPES', shortName: 'LOPES', key: 'E', matricula: 'E', status: 'ACTIVE',
    history: { absences: [], swaps: [], reinforcements: [], records: records as EmployeeRecord[] },
});

describe('mesclarAlocacoesDeTreinamento', () => {
    it('fora da janela vale o histórico; dentro, a janela', () => {
        const historico = [aloc('a', '2026-05-20'), aloc('b', '2026-10-01'), aloc('c', '2026-10-15')];
        // Na janela (01/10..30/10) a alocação "b" foi removida e "d" criada.
        const janela = [aloc('x', '2026-10-01'), aloc('c', '2026-10-15'), aloc('d', '2026-10-30')];
        const ids = mesclarAlocacoesDeTreinamento(historico, janela).map(a => a.id).sort();
        expect(ids).toEqual(['a', 'c', 'd', 'x']);
    });

    it('sem histórico carregado, fica a janela', () => {
        const janela = [aloc('x', '2026-10-02')];
        expect(mesclarAlocacoesDeTreinamento(undefined, janela)).toBe(janela);
    });
});

describe('efetivação do treinamento', () => {
    const HOJE = '2026-11-02';
    const progresso = (pct: number) => ({ percentageCompleted: pct, stationName: 'PAINEL U-01' });
    const treino = { id: 'T', type: 'TREINAMENTO', value: 'PAINEL U-01', startDate: '2026-05-18', endDate: '2026-11-02' } as EmployeeRecord;

    it('treinamento que chegou à data de fim pode ser efetivado mesmo abaixo de 100% (caso da LOPES)', () => {
        expect(podeEfetivarTreinamento(empregado([treino]), treino, progresso(99.5), HOJE)).toBe(true);
        expect(planoEfetivacao(treino, HOJE)).toEqual({ fimTreinamento: '2026-11-02', inicioConhecimento: '2026-11-03' });
    });

    it('treinamento encerrado no passado mantém o fim e o conhecimento começa no dia seguinte', () => {
        const antigo = { ...treino, endDate: '2026-10-20' };
        expect(planoEfetivacao(antigo, HOJE)).toEqual({ fimTreinamento: '2026-10-20', inicioConhecimento: '2026-10-21' });
    });

    it('em curso: só com 100%, e termina hoje', () => {
        const emCurso = { ...treino, endDate: undefined };
        expect(podeEfetivarTreinamento(empregado([emCurso]), emCurso, progresso(80), HOJE)).toBe(false);
        expect(podeEfetivarTreinamento(empregado([emCurso]), emCurso, progresso(100), HOJE)).toBe(true);
        expect(planoEfetivacao(emCurso, HOJE)).toEqual({ fimTreinamento: HOJE, inicioConhecimento: '2026-11-03' });
        // Fim no futuro e 100% antes da hora: efetiva hoje.
        const futuro = { ...treino, endDate: '2026-12-01' };
        expect(podeEfetivarTreinamento(empregado([futuro]), futuro, progresso(100), HOJE)).toBe(true);
        expect(planoEfetivacao(futuro, HOJE).fimTreinamento).toBe(HOJE);
    });

    it('já efetivado: o botão some', () => {
        const conhecimento = { id: 'C', type: 'CONHECIMENTO', value: 'PAINEL U-01', startDate: '2026-11-03' };
        expect(podeEfetivarTreinamento(empregado([treino, conhecimento]), treino, progresso(100), HOJE)).toBe(false);
    });

    it('conhecimento antigo, já encerrado, não impede', () => {
        const velho = { id: 'C', type: 'CONHECIMENTO', value: 'PAINEL U-01', startDate: '2020-01-01', endDate: '2024-01-01' };
        expect(podeEfetivarTreinamento(empregado([treino, velho]), treino, progresso(100), HOJE)).toBe(true);
    });

    it('o Mapa acha o treinamento encerrado para indicar o caminho do VO', () => {
        const antigo = { ...treino, endDate: '2026-10-20', details: JSON.stringify({ stationId: 'P1' }) };
        expect(getEndedTrainingRecord(empregado([antigo]), { id: 'P1', name: 'PAINEL U-01' }, HOJE)?.id).toBe('T');
        expect(getEndedTrainingRecord(empregado([antigo]), { id: 'P2', name: 'ÁREA U-01' }, HOJE)).toBeUndefined();
    });
});
