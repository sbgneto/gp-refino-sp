import { describe, it, expect } from 'vitest';
import { carimbarAlocacoesDaRemocao, confirmarExcecoesDaImportacao, confirmarExcecoesDeRegistro, confirmarHorasExtrasDoPhtt } from './laborComplianceConfirm';
import { lerAutorizacao } from './laborCompliance';
import { DailyAllocation, Employee } from '../types';
import { ExcecaoDeRegistro } from './laborCompliance';

/** Um interstício com o turno do próprio grupo, como o do OSCAR (03/10 07:45). */
const excecao: ExcecaoDeRegistro = {
    tipo: 'INTERSTICIO',
    ocorrencia: {
        id: 'x', tipo: 'INTERSTICIO', employeeId: 'OSCAR', data: '2026-10-03', horasDescanso: 0,
        fimAnterior: new Date(2026, 9, 3, 7, 45), inicioSeguinte: new Date(2026, 9, 3, 7, 45),
    },
    datas: ['2026-10-02', '2026-10-03'],
    turnoProprio: { data: '2026-10-03', inicio: new Date(2026, 9, 3, 7, 45), fim: new Date(2026, 9, 3, 19, 45) },
};

const confirmQueResponde = (respostas: boolean[]) => {
    const vistos: { message: string; confirmLabel?: string; cancelLabel?: string }[] = [];
    const confirm = async (o: { message: string; confirmLabel?: string; cancelLabel?: string }) => {
        vistos.push(o);
        return respostas.shift() ?? false;
    };
    return { confirm, vistos };
};

describe('confirmarExcecoesDeRegistro', () => {
    it('ao salvar, sugere lançar a ausência primeiro', async () => {
        const { confirm, vistos } = confirmQueResponde([true]);
        const r = await confirmarExcecoesDeRegistro({ confirm, avisar: () => {}, podeAutorizar: true, excecoes: [excecao], nome: 'OSCAR' });
        expect(r).toEqual({ acao: 'lancarAusencia', data: '2026-10-03' });
        expect(vistos[0].confirmLabel).toBe('Lançar ausência primeiro');
    });

    it('ao excluir, não sugere lançar ausência: pergunta se o registro deve sair', async () => {
        const { confirm, vistos } = confirmQueResponde([false]);
        const r = await confirmarExcecoesDeRegistro({ confirm, avisar: () => {}, podeAutorizar: true, excecoes: [excecao], nome: 'OSCAR', operacao: 'excluir' });
        expect(r).toEqual({ acao: 'cancelado' });
        expect(vistos[0].cancelLabel).toBe('Manter registro');
        expect(vistos[0].message).toContain('Sem este registro, OSCAR volta ao turno de 03/10');
        expect(vistos.some(v => v.confirmLabel === 'Lançar ausência primeiro')).toBe(false);
    });

    it('ao excluir mesmo assim, pede a autorização da exclusão e carimba as datas', async () => {
        const { confirm, vistos } = confirmQueResponde([true, true]);
        const r = await confirmarExcecoesDeRegistro({ confirm, avisar: () => {}, podeAutorizar: true, excecoes: [excecao], nome: 'OSCAR', operacao: 'excluir' });
        expect(r).toEqual({ acao: 'autorizado', tipos: ['intersticio'], datas: ['2026-10-02', '2026-10-03'] });
        expect(vistos[1].message).toContain('Excluir este registro de OSCAR');
    });

    it('sem permissão, bloqueia a exclusão com aviso', async () => {
        const { confirm } = confirmQueResponde([true]);
        let aviso = '';
        const r = await confirmarExcecoesDeRegistro({ confirm, avisar: m => { aviso = m; }, podeAutorizar: false, excecoes: [excecao], nome: 'OSCAR', operacao: 'excluir' });
        expect(r).toEqual({ acao: 'cancelado' });
        expect(aviso).toContain('excluir este registro');
    });
});

describe('carimbarAlocacoesDaRemocao', () => {
    const aloc = (id: string, employeeId: string, date: string): DailyAllocation =>
        ({ id, sectorId: 's', date, shiftId: 'NOITE', stationId: 'p', employeeId, status: 'NORMAL', position: 0 });
    const usuario = { id: 'u1', name: 'GERENTE' };

    it('carimba só as alocações da pessoa nas datas autorizadas', () => {
        const lista = [aloc('a', 'OSCAR', '2026-10-02'), aloc('b', 'OSCAR', '2026-10-05'), aloc('c', 'ANA', '2026-10-02')];
        const r = carimbarAlocacoesDaRemocao(lista, 'OSCAR', { tipos: ['intersticio'], datas: ['2026-10-02', '2026-10-03'] }, usuario)!;
        expect(lerAutorizacao(r[0].details)?.intersticio).toBe(true);
        expect(r[1].details).toBeUndefined();
        expect(r[2].details).toBeUndefined();
    });

    it('sem alocação nas datas (ou sem tipos) devolve null', () => {
        const lista = [aloc('a', 'OSCAR', '2026-10-09')];
        expect(carimbarAlocacoesDaRemocao(lista, 'OSCAR', { tipos: ['intersticio'], datas: ['2026-10-02'] }, usuario)).toBeNull();
        expect(carimbarAlocacoesDaRemocao(lista, 'OSCAR', { tipos: [], datas: ['2026-10-09'] }, usuario)).toBeNull();
    });
});

describe('confirmarExcecoesDaImportacao', () => {
    const oscar = { id: 'OSCAR', name: 'OSCAR', shortName: 'OSCAR', history: { absences: [], swaps: [], reinforcements: [], records: [] } } as unknown as Employee;
    const pessoas = [{ antes: oscar, depois: oscar, excecoes: [excecao] }];

    it('sem exceção, segue sem perguntar', async () => {
        const { confirm, vistos } = confirmQueResponde([]);
        expect(await confirmarExcecoesDaImportacao({ confirm, podeAutorizar: false, pessoas: [] })).toBe('autorizado');
        expect(vistos).toHaveLength(0);
    });

    it('quem pode autorizar: lista a pessoa e autoriza o lote', async () => {
        const { confirm, vistos } = confirmQueResponde([true]);
        expect(await confirmarExcecoesDaImportacao({ confirm, podeAutorizar: true, pessoas })).toBe('autorizado');
        expect(vistos[0].message).toContain('OSCAR:');
        expect(vistos[0].confirmLabel).toBe('Autorizar e importar');
    });

    it('quem pode autorizar e não autoriza: oferece importar o resto', async () => {
        const { confirm, vistos } = confirmQueResponde([false, true]);
        expect(await confirmarExcecoesDaImportacao({ confirm, podeAutorizar: true, pessoas })).toBe('semExcecoes');
        expect(vistos[1].confirmLabel).toBe('Importar o resto');
    });

    it('sem permissão: não há "autorizar", só importar o resto ou cancelar', async () => {
        const { confirm, vistos } = confirmQueResponde([false]);
        expect(await confirmarExcecoesDaImportacao({ confirm, podeAutorizar: false, pessoas })).toBe('cancelado');
        expect(vistos).toHaveLength(1);
        expect(vistos[0].message).toContain('Só quem tem permissão');
        expect(vistos[0].cancelLabel).toBe('Cancelar importação');
    });
});

describe('confirmarHorasExtrasDoPhtt', () => {
    const excesso = { mes: '2031-10-01', antes: 0, depois: 88, limite: 44 };
    const respostas = (...r: boolean[]) => { const fila = [...r]; const chamadas: string[] = []; return {
        chamadas, confirm: async (o: { title?: string }) => { chamadas.push(o.title || ''); return fila.shift() ?? false; },
    }; };

    it('sem excesso, segue sem perguntar', async () => {
        const c = respostas();
        expect(await confirmarHorasExtrasDoPhtt({ ...c, avisar: () => {}, podeAutorizar: true, excesso: null, nome: 'FABIO' }))
            .toEqual({ acao: 'seguir', autorizado: false });
        expect(c.chamadas).toEqual([]);
    });

    it('sugere Saldo AF primeiro', async () => {
        const c = respostas(true);
        expect(await confirmarHorasExtrasDoPhtt({ ...c, avisar: () => {}, podeAutorizar: true, excesso, nome: 'FABIO' }))
            .toEqual({ acao: 'usarSaldoAF' });
    });

    it('manter Banco de Horas exige autorização', async () => {
        const autoriza = respostas(false, true);
        expect(await confirmarHorasExtrasDoPhtt({ ...autoriza, avisar: () => {}, podeAutorizar: true, excesso, nome: 'FABIO' }))
            .toEqual({ acao: 'seguir', autorizado: true });
        const recusa = respostas(false, false);
        expect(await confirmarHorasExtrasDoPhtt({ ...recusa, avisar: () => {}, podeAutorizar: true, excesso, nome: 'FABIO' }))
            .toEqual({ acao: 'cancelado' });
    });

    it('quem não pode autorizar não mantém Banco de Horas', async () => {
        const avisos: string[] = [];
        const c = respostas(false);
        expect(await confirmarHorasExtrasDoPhtt({ ...c, avisar: m => avisos.push(m), podeAutorizar: false, excesso, nome: 'FABIO' }))
            .toEqual({ acao: 'cancelado' });
        expect(avisos[0]).toMatch(/Use Saldo AF/);
    });
});
