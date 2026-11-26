import { describe, it, expect } from 'vitest';
import { encontrarTurnoDeVolta } from './permutaCasada';
import { chaveTurnoPessoa, encontrarAlocacoesQueGeramIntersticio } from './laborCompliance';
import { sanitizeAllocations } from './validationUtils';
import { calculateShiftGroup } from './scheduleUtils';
import { toLocalISOString } from './dateUtils';
import { DailyAllocation, Employee, EmployeeRecord, ShiftCycle } from '../types';

/**
 * O caso que originou a permuta casada (LUCAS e RUEDA, 17–18/11/2026): RUEDA
 * (G1) tem a noite do dia D, LUCAS (G5) tem o dia D+1. Trocam os dois turnos.
 * A primeira perna sozinha emenda a noite de D no dia D+1 do próprio LUCAS
 * (interstício 0h); com as duas pernas, nenhum dos dois trabalha os dois turnos.
 */

const SETOR = '0f75065a-1dbc-40e1-b8ec-a4e0dd53fd13';
const POSTO = '9fe2500d-3b74-45ed-8223-d901d4143487';

const ciclo: ShiftCycle = {
    id: 'ciclo-1',
    sectorId: SETOR,
    baseDate: '2022-02-18',
    cycleLength: 2,
    matrix: { 0: { DIA: 'G3', NOITE: 'G1' }, 1: { DIA: 'G5', NOITE: 'G3' } },
    reinforcementMatrix: {},
    hasReinforcement: true,
    groups: [],
    shiftsConfig: [
        { id: 'DIA', name: 'DIA', startTime: '07:45', duration: 12 },
        { id: 'NOITE', name: 'NOITE', startTime: '19:45', duration: 12 },
    ],
    effectiveFrom: '2022-02-18',
};
const turnos = ciclo.shiftsConfig;

const hoje = new Date();
hoje.setHours(0, 0, 0, 0);
const diaMais = (base: string, n: number): string => {
    const d = new Date(base + 'T00:00:00');
    d.setDate(d.getDate() + n);
    return toLocalISOString(d);
};

/** Primeiro dia, de hoje+10 em diante, com o G1 na NOITE (e o G5 no DIA seguinte). */
const D = (() => {
    for (let n = 10; n < 20; n++) {
        const d = diaMais(toLocalISOString(hoje), n);
        if (calculateShiftGroup(new Date(d + 'T12:00:00'), 'NOITE', false, [ciclo]) === 'G1') return d;
    }
    throw new Error('sem noite do G1');
})();
const D1 = diaMais(D, 1);

const empregado = (id: string, grupo: string, registros: EmployeeRecord[] = []): Employee => ({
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
});

const folga = (id: string, data: string, shiftId: string): EmployeeRecord => ({
    id, sectorId: SETOR, type: 'AUSENCIA', value: 'FOLGA POR PERMUTA', startDate: data, endDate: data,
    details: JSON.stringify({ shiftId, isSwap: true }),
});

const aloc = (id: string, employeeId: string, date: string, shiftId: string, status: DailyAllocation['status'] = 'NORMAL'): DailyAllocation => ({
    id, sectorId: SETOR, date, shiftId, stationId: POSTO, employeeId, status, position: 0,
});

const lucas = empregado('LUCAS', 'G5');
const rueda = empregado('RUEDA', 'G1');
const ruedaNaNoite = aloc('r-noite', 'RUEDA', D, 'NOITE');
const lucasNoDia = aloc('l-dia', 'LUCAS', D1, 'DIA');
const escala = [ruedaNaNoite, lucasNoDia];

const ctxDe = (employees: Employee[]) => ({
    employeesById: new Map(employees.map(e => [e.id, e])),
    stopAllocations: [],
    shiftCycles: [ciclo],
    shifts: turnos,
    hoje: toLocalISOString(hoje),
});

/** Primeira perna: LUCAS assume a noite de D no lugar do RUEDA. */
const lucasNaNoite = aloc('l-noite', 'LUCAS', D, 'NOITE', 'PERMUTA');
const pernaA = [lucasNoDia, lucasNaNoite];

describe('permuta casada', () => {
    it('a primeira perna sozinha dá interstício com o turno do próprio grupo de quem assume', () => {
        const { violacoes } = encontrarAlocacoesQueGeramIntersticio([lucasNaNoite], pernaA, ctxDe([lucas, rueda]));
        expect(violacoes).toHaveLength(1);
        expect(violacoes[0]).toMatchObject({ turnoProprio: true, horasDescanso: 0 });
        expect(violacoes[0].conflito.data).toBe(D1);
    });

    it('acha o turno de volta: o dia D+1 do LUCAS, que o RUEDA pode assumir', () => {
        const { violacoes } = encontrarAlocacoesQueGeramIntersticio([lucasNaNoite], pernaA, ctxDe([lucas, rueda]));
        const volta = encontrarTurnoDeVolta({
            violacoes, substitutoId: 'LUCAS', origem: rueda, date: D, shiftId: 'NOITE',
            allocations: escala, shiftCycles: [ciclo], shifts: turnos,
        });
        expect(volta).toMatchObject({ date: D1, shiftId: 'DIA', group: 'G5' });
        expect(volta?.alocacao?.id).toBe('l-dia');
    });

    it('escala não montada no turno de volta: acha o turno, sem alocação', () => {
        const { violacoes } = encontrarAlocacoesQueGeramIntersticio([lucasNaNoite], [lucasNaNoite], ctxDe([lucas, rueda]));
        const volta = encontrarTurnoDeVolta({
            violacoes, substitutoId: 'LUCAS', origem: rueda, date: D, shiftId: 'NOITE',
            allocations: [ruedaNaNoite], shiftCycles: [ciclo], shifts: turnos,
        });
        expect(volta).toMatchObject({ date: D1, shiftId: 'DIA', group: 'G5' });
        expect(volta?.alocacao).toBeUndefined();
    });

    it('quem sai ausente no turno de volta não pode assumi-lo: sem permuta casada', () => {
        const ruedaDeFerias = empregado('RUEDA', 'G1', [
            { id: 'f', sectorId: SETOR, type: 'AUSENCIA', value: 'FÉRIAS', startDate: D1, endDate: D1 },
        ]);
        const { violacoes } = encontrarAlocacoesQueGeramIntersticio([lucasNaNoite], pernaA, ctxDe([lucas, ruedaDeFerias]));
        expect(encontrarTurnoDeVolta({
            violacoes, substitutoId: 'LUCAS', origem: ruedaDeFerias, date: D, shiftId: 'NOITE',
            allocations: escala, shiftCycles: [ciclo], shifts: turnos,
        })).toBeNull();
    });

    it('conflito que não é turno do próprio grupo (ex.: reforço) não vira permuta casada', () => {
        const { violacoes } = encontrarAlocacoesQueGeramIntersticio([lucasNaNoite], pernaA, ctxDe([lucas, rueda]));
        expect(encontrarTurnoDeVolta({
            violacoes: violacoes.map(v => ({ ...v, turnoProprio: false })),
            substitutoId: 'LUCAS', origem: rueda, date: D, shiftId: 'NOITE',
            allocations: escala, shiftCycles: [ciclo], shifts: turnos,
        })).toBeNull();
    });

    describe('com as duas pernas', () => {
        const ruedaNoDia = aloc('r-dia', 'RUEDA', D1, 'DIA', 'PERMUTA');
        const depois = [lucasNaNoite, ruedaNoDia];
        const lucasDepois = empregado('LUCAS', 'G5', [folga('fl', D1, 'DIA')]);
        const ruedaDepois = empregado('RUEDA', 'G1', [folga('fr', D, 'NOITE')]);

        it('nenhum dos dois fica com interstício', () => {
            const { violacoes } = encontrarAlocacoesQueGeramIntersticio(
                [lucasNaNoite, ruedaNoDia], depois, ctxDe([lucasDepois, ruedaDepois])
            );
            expect(violacoes).toEqual([]);
        });

        const sanitizar = (employees: Employee[]) =>
            sanitizeAllocations(depois, employees, [ciclo], turnos, [], [], SETOR, {
                setimoDia: { chavesAnteriores: new Set(escala.map(chaveTurnoPessoa)), stopAllocations: [] },
            });

        it('a sanitização, com os registros gravados na mesma operação, mantém as duas', () => {
            const r = sanitizar([lucasDepois, ruedaDepois]);
            expect(r.bloqueadasIntersticio).toEqual([]);
            expect(r.sanitizedAllocations.map(a => a.id).sort()).toEqual(['l-noite', 'r-dia']);
        });

        it('com os registros de antes (sem as folgas), a sanitização descartaria a perna — por isso a opção `employees`', () => {
            const r = sanitizar([lucas, rueda]);
            expect(r.bloqueadasIntersticio.length).toBeGreaterThan(0);
        });
    });
});
