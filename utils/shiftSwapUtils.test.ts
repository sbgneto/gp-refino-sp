import { describe, it, expect } from 'vitest';
import { DailyAllocation, Employee, EmployeeRecord, ShiftCycle, ShiftSwapRequest } from '../types';
import {
    candidatosPermuta, isExpirado, isPendente, mensagemDoMotivo, ROTULO_STATUS, turnosPermutaveis,
} from './shiftSwapUtils';

/**
 * O pedido de permuta sugere colegas ao empregado, e a supervisão aprova pelo
 * AllocationModal, que tem o próprio filtro de candidatos. Se os dois
 * divergirem, o empregado pede alguém que a supervisão nem vê — por isso as
 * regras do filtro ficam fixadas aqui.
 *
 * 2026-10-07 é quarta-feira e é o índice 0 do ciclo: DIA = G1, NOITE = G2.
 */

const SETOR = 's1';
const DATA = '2026-10-07';
const SABADO = '2026-10-10';

const ciclo: ShiftCycle = {
    id: 'c1',
    sectorId: SETOR,
    baseDate: DATA,
    cycleLength: 2,
    matrix: { 0: { DIA: 'G1', NOITE: 'G2' }, 1: { DIA: 'G2', NOITE: 'G1' } },
    reinforcementMatrix: {},
    hasReinforcement: true,
    groups: [],
    shiftsConfig: [
        { id: 'DIA', name: 'DIA', startTime: '07:45', duration: 12 },
        { id: 'NOITE', name: 'NOITE', startTime: '19:45', duration: 12 },
    ],
    effectiveFrom: '2020-01-01',
};

const empregado = (id: string, grupo: string, registros: EmployeeRecord[] = [], extra: Partial<Employee> = {}): Employee => ({
    id,
    sectorId: SETOR,
    name: id,
    shortName: id,
    key: id,
    matricula: id,
    status: 'ACTIVE',
    history: {
        absences: [], swaps: [], reinforcements: [],
        records: [{ id: `pht-${id}`, sectorId: SETOR, type: 'PHT', value: grupo, startDate: '2000-01-01' }, ...registros],
    },
    ...extra,
});

const registro = (type: string, value: string, startDate: string, endDate?: string): EmployeeRecord =>
    ({ id: `${type}-${value}-${startDate}`, sectorId: SETOR, type, value, startDate, endDate } as EmployeeRecord);

const candidatosDoDia = (employees: Employee[], date = DATA) => candidatosPermuta({
    employees, origemEmployeeId: 'ANA', date, shiftId: 'DIA', stationName: 'Painel',
    shiftCycles: [ciclo], shifts: ciclo.shiftsConfig,
});

describe('candidatosPermuta', () => {
    it('só oferece quem é de outro grupo que o do turno', () => {
        const ids = candidatosDoDia([
            empregado('ANA', 'G1'), empregado('MESMO', 'G1'), empregado('OUTRO', 'G3'),
        ]).map(c => c.emp.id);
        expect(ids).toEqual(['OUTRO']);
    });

    it('tira inativo, ausente e quem já tem permuta na data', () => {
        const ids = candidatosDoDia([
            empregado('INATIVO', 'G3', [], { status: 'INACTIVE' }),
            empregado('FERIAS', 'G3', [registro('AUSENCIA', 'FÉRIAS', '2026-10-01', '2026-10-20')]),
            empregado('JA_PERMUTA', 'G3', [registro('REFORCO', 'PERMUTA', DATA)]),
            empregado('LIVRE', 'G4'),
        ]).map(c => c.emp.id);
        expect(ids).toEqual(['LIVRE']);
    });

    it('ADM só entra em dia não útil, como no reforço', () => {
        const adm = empregado('ADMIN', 'ADM');
        expect(candidatosDoDia([adm])).toEqual([]);
        expect(candidatosDoDia([adm], SABADO).map(c => c.emp.id)).toEqual(['ADMIN']);
    });

    it('marca quem conhece o posto e põe na frente', () => {
        const lista = candidatosDoDia([
            empregado('ZECA', 'G3', [registro('CONHECIMENTO', 'Painel', '2020-01-01')]),
            empregado('BIA', 'G3'),
        ]);
        expect(lista.map(c => [c.emp.id, c.conhecePosto])).toEqual([['ZECA', true], ['BIA', false]]);
    });

    it('com a lista de contas em mãos, só oferece quem tem conta (senão não teria como aceitar)', () => {
        const lista = candidatosPermuta({
            employees: [empregado('COM', 'G3'), empregado('SEM', 'G3')], origemEmployeeId: 'ANA', date: DATA, shiftId: 'DIA',
            stationName: 'Painel', comConta: new Set(['COM']), shiftCycles: [ciclo], shifts: ciclo.shiftsConfig,
        });
        expect(lista.map(c => c.emp.id)).toEqual(['COM']);
    });

    it('posto sem exigência de treinamento: todo mundo sabe, como no knowsDirect do modal', () => {
        const lista = candidatosPermuta({
            employees: [empregado('BIA', 'G3')], origemEmployeeId: 'ANA', date: DATA, shiftId: 'DIA',
            stationName: 'Painel', postoSemTreinamento: true, shiftCycles: [ciclo], shifts: ciclo.shiftsConfig,
        });
        expect(lista.map(c => c.conhecePosto)).toEqual([true]);
    });
});

let seq = 0;
const alocacao = (date: string, extra: Partial<DailyAllocation> = {}): DailyAllocation => ({
    id: `a${++seq}`, sectorId: SETOR, date, shiftId: 'DIA', stationId: 'P1', employeeId: 'ANA',
    status: 'NORMAL', position: 0, ...extra,
});

const pedido = (extra: Partial<ShiftSwapRequest> = {}): ShiftSwapRequest => ({
    id: 'r1', sectorId: SETOR, date: DATA, shiftId: 'DIA', stationId: 'P1', position: 0,
    origemEmployeeId: 'ANA', substitutoEmployeeId: 'BIA', status: 'AGUARDANDO_COLEGA',
    createdAt: '2026-10-01T10:00:00Z', ...extra,
});

describe('turnosPermutaveis', () => {
    const postos = [{ id: 'P1' }];

    it('só turnos de posto de verdade, da própria pessoa, dentro da janela', () => {
        const turnos = turnosPermutaveis([
            alocacao('2026-10-05'),                                // antes de hoje
            alocacao(DATA),                                        // ok
            alocacao('2026-10-08', { stationId: 'AVAILABLE' }),    // Disponíveis
            alocacao('2026-10-09', { employeeId: 'OUTRA' }),       // de outra pessoa
            alocacao('2026-10-09', { status: 'ABSENT' }),          // ausente
            alocacao('2026-12-01'),                                // passou do limite
        ], 'ANA', postos, [], '2026-10-06', '2026-11-05');
        expect(turnos.map(t => t.date)).toEqual([DATA]);
    });

    it('esconde turno que já tem pedido pendente, mas não o que foi recusado', () => {
        const alocs = [alocacao(DATA)];
        expect(turnosPermutaveis(alocs, 'ANA', postos, [pedido()], '2026-10-01', '2026-11-01')).toEqual([]);
        expect(turnosPermutaveis(alocs, 'ANA', postos, [pedido({ status: 'RECUSADA_COLEGA' })], '2026-10-01', '2026-11-01'))
            .toHaveLength(1);
    });
});

describe('estados', () => {
    it('pendente e expirado', () => {
        expect(isPendente('AGUARDANDO_COLEGA')).toBe(true);
        expect(isPendente('AGUARDANDO_APROVACAO')).toBe(true);
        expect(isPendente('APROVADA')).toBe(false);
        expect(isExpirado(pedido(), '2026-10-08')).toBe(true);
        expect(isExpirado(pedido(), DATA)).toBe(false);
        expect(isExpirado(pedido({ status: 'APROVADA' }), '2026-12-01')).toBe(false);
    });

    it('todo status tem rótulo e motivo desconhecido tem mensagem genérica', () => {
        for (const rotulo of Object.values(ROTULO_STATUS)) expect(rotulo).toBeTruthy();
        expect(mensagemDoMotivo('ja_existe_pedido')).toMatch(/pendente/);
        expect(mensagemDoMotivo('qualquer_coisa')).toMatch(/Não foi possível/);
        expect(mensagemDoMotivo(undefined)).toMatch(/Não foi possível/);
    });
});
