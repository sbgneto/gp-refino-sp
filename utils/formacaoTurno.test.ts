import { describe, it, expect } from 'vitest';
import {
    calculateShiftGroup,
    getOriginalGroupOnDate,
    getPhtVigente,
    getPhttVigente,
    getReforcoNoTurno,
    getReforcosNoTurno,
    isEmployeeAvailableForGroup,
} from './scheduleUtils';
import { alocacaoSaiPelosRegistros, prepararSaneamento } from './allocationConflicts';
import { DailyAllocation, Employee, EmployeeRecord, ShiftCycle } from '../types';

/**
 * Quem aparece em cada turno da Escala Diária sai de duas contas que precisam
 * dar a mesma resposta: a de disponibilidade (`isEmployeeAvailableForGroup`, que
 * monta a lista de disponíveis e a alocação automática) e a da sanitização
 * (`alocacaoSaiPelosRegistros`, que apaga do banco a alocação que os registros
 * tiram da escala). Quando divergiam, a pessoa era escalada e sumia no
 * salvamento seguinte — ou ficava num turno de onde já tinha saído.
 *
 * E as duas dependiam da ORDEM dos registros: o PHTT vigente era o primeiro do
 * array, e há PHTT sobreposto com grupos diferentes. Embaralhar os registros
 * não pode mudar nenhuma resposta.
 */

const SETOR = '0f75065a-1dbc-40e1-b8ec-a4e0dd53fd13';
const POSTO = '9fe2500d-3b74-45ed-8223-d901d4143487';

const ciclo: ShiftCycle = {
    id: 'ciclo-1',
    sectorId: SETOR,
    baseDate: '2022-02-18',
    cycleLength: 2,
    matrix: { 0: { DIA: 'G1', NOITE: 'G2' }, 1: { DIA: 'G2', NOITE: 'G1' } },
    reinforcementMatrix: {},
    hasReinforcement: true,
    groups: [],
    shiftsConfig: [
        { id: 'DIA', name: 'DIA', startTime: '07:45', duration: 12 },
        { id: 'NOITE', name: 'NOITE', startTime: '19:45', duration: 12 },
    ],
    effectiveFrom: '2022-02-18',
};
const ciclos = [ciclo];
const turnos = ciclo.shiftsConfig;

const DATA = '2026-10-10';
const dataObj = (d: string) => new Date(d + 'T12:00:00');
/** Turno em que o grupo trabalha na data (pela matriz do próprio teste). */
const turnoDoGrupo = (grupo: string, d = DATA) =>
    turnos.map(t => t.id!).find(id => calculateShiftGroup(dataObj(d), id, false, ciclos) === grupo)!;

let seq = 0;
const reg = (type: string, value: string, startDate: string, endDate?: string, details?: object, createdAt?: string): EmployeeRecord => ({
    id: `r${++seq}`,
    sectorId: SETOR,
    type: type as EmployeeRecord['type'],
    value,
    startDate,
    endDate,
    details: details ? JSON.stringify(details) : undefined,
    createdAt,
});

const empregado = (records: EmployeeRecord[]): Employee => ({
    id: 'e1',
    sectorId: SETOR,
    name: 'FULANO',
    shortName: 'FULANO',
    key: 'e1',
    matricula: 'e1',
    status: 'ACTIVE',
    history: { absences: [], swaps: [], reinforcements: [], records },
});

/** As duas ordens extremas do array — a resposta não pode depender delas. */
const nasDuasOrdens = (records: EmployeeRecord[]) => [empregado(records), empregado([...records].reverse())];

const alocacao = (shiftId: string, status: DailyAllocation['status'] = 'NORMAL', date = DATA): DailyAllocation => ({
    id: `a-${shiftId}-${status}`,
    sectorId: SETOR,
    date,
    shiftId,
    stationId: POSTO,
    employeeId: 'e1',
    status,
    position: 0,
});

const saneamento = prepararSaneamento({ shiftCycles: ciclos, shifts: turnos, absenceTypes: [], adminStations: [], sectorId: SETOR, hoje: '2026-01-01' });
const sai = (emp: Employee, a: DailyAllocation) => alocacaoSaiPelosRegistros(a, emp, saneamento);
const disponivel = (emp: Employee, shiftId: string, d = DATA) =>
    isEmployeeAvailableForGroup(emp, dataObj(d), calculateShiftGroup(dataObj(d), shiftId, false, ciclos), shiftId, ciclos, turnos);

describe('PHTT/PHT vigente — precedência, não ordem do array', () => {
    const pht = reg('PHT', 'G1', '2020-01-01');
    const longo = reg('PHTT', 'ADM', '2026-08-01', '2026-12-31');
    const curto = reg('PHTT', 'G2', DATA, '2026-10-11');

    it('PHTT curto dentro de um longo vale nos seus dias, nas duas ordens', () => {
        for (const emp of nasDuasOrdens([pht, longo, curto])) {
            expect(getPhttVigente(emp.history.records, DATA)?.value).toBe('G2');
            expect(getPhttVigente(emp.history.records, '2026-10-12')?.value).toBe('ADM');
            expect(getOriginalGroupOnDate(emp, dataObj(DATA))).toBe('G2');
            expect(getOriginalGroupOnDate(emp, dataObj('2026-10-12'))).toBe('ADM');
        }
    });

    it('mesmo início: vence o de fim mais próximo; depois o lançado por último', () => {
        const mesAberto = reg('PHTT', 'ADM', DATA, '2026-12-31');
        const doisDias = reg('PHTT', 'G2', DATA, '2026-10-11');
        for (const emp of nasDuasOrdens([pht, mesAberto, doisDias])) {
            expect(getPhttVigente(emp.history.records, DATA)?.value).toBe('G2');
        }
        const antigo = reg('PHTT', 'G2', DATA, '2026-10-11', undefined, '2026-09-01T10:00:00Z');
        const novo = reg('PHTT', 'ADM', DATA, '2026-10-11', undefined, '2026-09-02T10:00:00Z');
        for (const emp of nasDuasOrdens([pht, antigo, novo])) {
            expect(getPhttVigente(emp.history.records, DATA)?.value).toBe('ADM');
        }
    });

    it('PHT/PHTT numérico é banco de horas, não grupo', () => {
        const recs = [pht, reg('PHT', '12', '2026-01-01'), reg('PHTT', '-4', DATA, DATA)];
        for (const emp of nasDuasOrdens(recs)) {
            expect(getPhttVigente(emp.history.records, DATA)).toBeUndefined();
            expect(getPhtVigente(emp.history.records, DATA)?.value).toBe('G1');
            // Antes, `isEmployeeAvailableForGroup` lia o PHTT numérico como grupo "-4"
            // e a pessoa não estava disponível para turno nenhum.
            expect(disponivel(emp, turnoDoGrupo('G1'))).toBe(true);
        }
    });

    it('disponibilidade e sanitização concordam no dia do PHTT aninhado, nas duas ordens', () => {
        const grupoDoDia = [pht, reg('PHTT', 'G2', '2026-10-01', '2026-10-31'), reg('PHTT', 'G1', DATA, DATA)];
        for (const emp of nasDuasOrdens(grupoDoDia)) {
            expect(disponivel(emp, turnoDoGrupo('G1'))).toBe(true);
            expect(disponivel(emp, turnoDoGrupo('G2'))).toBe(false);
            expect(sai(emp, alocacao(turnoDoGrupo('G1')))).toBe(false);
            expect(sai(emp, alocacao(turnoDoGrupo('G2')))).toBe(true);
        }
    });
});

describe('REFORCO por turno', () => {
    const pht = reg('PHT', 'G1', '2020-01-01');
    const turnoG1 = turnoDoGrupo('G1');
    const turnoG2 = turnoDoGrupo('G2');

    it('reforço que declara o turno não vale para o outro turno do dia', () => {
        const recs = [pht, reg('REFORCO', 'REFORCO', DATA, DATA, { group: 'ADM', shiftId: turnoG2 })];
        expect(getReforcosNoTurno(recs, DATA, turnoG1)).toHaveLength(0);
        expect(getReforcosNoTurno(recs, DATA, turnoG2)).toHaveLength(1);
        expect(getReforcosNoTurno(recs, DATA)).toHaveLength(1);
    });

    it('registro antigo sem turno vale para o dia inteiro', () => {
        const recs = [pht, reg('REFORCO', 'REFORCO', DATA, DATA, { group: 'G2' })];
        expect(getReforcosNoTurno(recs, DATA, turnoG1)).toHaveLength(1);
        expect(getReforcosNoTurno(recs, DATA, turnoG2)).toHaveLength(1);
    });

    it('o que declara o turno vence o genérico, em qualquer ordem', () => {
        const generico = reg('REFORCO', 'REFORCO', DATA, DATA, { group: 'G1' });
        const doTurno = reg('REFORCO', 'PERMUTA', DATA, DATA, { group: 'G2', shiftId: turnoG2 });
        for (const ordem of [[generico, doTurno], [doTurno, generico]]) {
            expect(getReforcoNoTurno(ordem, DATA, turnoG2)?.record.id).toBe(doTurno.id);
        }
    });

    it('lê details em objeto ou em string duplamente codificada', () => {
        const objeto = { ...reg('REFORCO', 'REFORCO', DATA, DATA), details: { group: 'G2', shiftId: turnoG2 } as any };
        const dupla = { ...reg('REFORCO', 'REFORCO', DATA, DATA), details: JSON.stringify(JSON.stringify({ group: 'G2', shiftId: turnoG2 })) };
        for (const r of [objeto, dupla]) {
            expect(getReforcoNoTurno([r], DATA, turnoG2)?.details.group).toBe('G2');
            expect(getReforcosNoTurno([r], DATA, turnoG1)).toHaveLength(0);
        }
    });

    it('permuta em outro turno não tira a pessoa do turno do próprio grupo', () => {
        const recs = [pht, reg('REFORCO', 'PERMUTA', DATA, DATA, { group: 'G2', shiftId: turnoG2 })];
        for (const emp of nasDuasOrdens(recs)) {
            expect(disponivel(emp, turnoG1)).toBe(true);
            expect(disponivel(emp, turnoG2)).toBe(true);
            expect(sai(emp, alocacao(turnoG1))).toBe(false);
        }
    });
});

describe('ausência: a sanitização usa a mesma regra da disponibilidade', () => {
    const pht = reg('PHT', 'G1', '2020-01-01');
    const turnoG1 = turnoDoGrupo('G1');
    const turnoG2 = turnoDoGrupo('G2');

    it('DÉBITO DE HORAS de até meio turno não tira a pessoa do turno', () => {
        // Antes: disponível para a lista e para a alocação automática, mas a
        // sanitização apagava a alocação no salvamento seguinte.
        const emp = empregado([pht, reg('AUSENCIA', 'DÉBITO DE HORAS', DATA, DATA, { duration: 4 })]);
        expect(disponivel(emp, turnoG1)).toBe(true);
        expect(sai(emp, alocacao(turnoG1))).toBe(false);
    });

    it('DÉBITO DE HORAS de mais de meio turno tira, dos dois lados', () => {
        const emp = empregado([pht, reg('AUSENCIA', 'DÉBITO DE HORAS', DATA, DATA, { duration: 12 })]);
        expect(disponivel(emp, turnoG1)).toBe(false);
        expect(sai(emp, alocacao(turnoG1))).toBe(true);
    });

    it('FOLGA POR PERMUTA afasta só do próprio grupo', () => {
        const emp = empregado([pht, reg('AUSENCIA', 'FOLGA POR PERMUTA', DATA, DATA)]);
        expect(sai(emp, alocacao(turnoG1))).toBe(true);
        expect(sai(emp, alocacao(turnoG2, 'EXTRA'))).toBe(false);
    });

    it('férias tiram de qualquer turno, inclusive alocação de reforço', () => {
        const emp = empregado([pht, reg('AUSENCIA', 'FÉRIAS', '2026-10-01', '2026-10-30')]);
        expect(sai(emp, alocacao(turnoG1))).toBe(true);
        expect(sai(emp, alocacao(turnoG2, 'EXTRA'))).toBe(true);
    });

    it('ausência no formato legado (`history.absences`) conta nos dois lados', () => {
        const emp = empregado([pht]);
        emp.history.absences = [{ id: 'x', dateStart: '2026-10-09', dateEnd: '2026-10-11', reason: 'FERIAS' } as any];
        expect(disponivel(emp, turnoG1)).toBe(false);
        expect(sai(emp, alocacao(turnoG1))).toBe(true);
    });
});

describe('paridade: alocação NORMAL sai ⇔ a pessoa não está disponível para o grupo', () => {
    const pht = reg('PHT', 'G1', '2020-01-01');
    const cenarios: [string, EmployeeRecord[]][] = [
        ['só PHT', [pht]],
        ['PHTT para G2', [pht, reg('PHTT', 'G2', '2026-10-01', '2026-10-31')]],
        ['PHTT para ADM', [pht, reg('PHTT', 'ADM', '2026-10-01', '2026-10-31')]],
        ['PHTT aninhado', [pht, reg('PHTT', 'ADM', '2026-08-01', '2026-12-31'), reg('PHTT', 'G2', DATA, DATA)]],
        ['férias', [pht, reg('AUSENCIA', 'FÉRIAS', DATA, DATA)]],
        ['folga por permuta', [pht, reg('AUSENCIA', 'FOLGA POR PERMUTA', DATA, DATA)]],
        ['débito parcial', [pht, reg('AUSENCIA', 'DÉBITO DE HORAS', DATA, DATA, { duration: 3 })]],
        ['débito cheio', [pht, reg('AUSENCIA', 'DÉBITO DE HORAS', DATA, DATA, { duration: 12 })]],
        ['dobra no G2', [pht, reg('REFORCO', 'REFORCO', DATA, DATA, { group: 'G2', shiftId: turnoDoGrupo('G2') })]],
        ['permuta no G2', [pht, reg('REFORCO', 'PERMUTA', DATA, DATA, { group: 'G2', shiftId: turnoDoGrupo('G2') })]],
        ['reforço antigo sem turno', [pht, reg('REFORCO', 'REFORCO', DATA, DATA, { group: 'G2' })]],
    ];

    for (const [nome, recs] of cenarios) {
        it(nome, () => {
            for (const emp of nasDuasOrdens(recs)) {
                for (const t of turnos) {
                    expect(sai(emp, alocacao(t.id!)), `${nome} / ${t.id}`).toBe(!disponivel(emp, t.id!));
                }
            }
        });
    }
});

describe('inativo: alocação depois do último dia de grupo sai, mesmo no passado', () => {
    // O caso da CLARA: PHT G1 até 30/10, inativada em 01/11. A alocação de 31/10
    // ficava na grade (só se limpava "de hoje em diante"), e a contagem de vagas,
    // que não conta inativo, abria uma vaga num turno visualmente completo.
    const hoje = '2026-11-01';
    const ctx = prepararSaneamento({ shiftCycles: ciclos, shifts: turnos, absenceTypes: [], adminStations: [], sectorId: SETOR, hoje });
    const inativa = (records: EmployeeRecord[]): Employee => ({ ...empregado(records), status: 'INACTIVE' });
    const naData = (d: string) => alocacao(turnoDoGrupo('G1', d), 'NORMAL', d);

    it('sai o dia entre o fim do vínculo e a inativação; fica o dia do vínculo', () => {
        const clara = inativa([reg('PHT', 'G1', '2026-10-13', '2026-10-30')]);
        expect(alocacaoSaiPelosRegistros(naData('2026-10-31'), clara, ctx)).toBe(true);
        expect(alocacaoSaiPelosRegistros(naData('2026-10-30'), clara, ctx)).toBe(false);
    });

    it('com vínculo ainda aberto, o passado fica como está', () => {
        const aberta = inativa([reg('PHT', 'G1', '2026-10-13')]);
        expect(alocacaoSaiPelosRegistros(naData('2026-10-31'), aberta, ctx)).toBe(false);
        expect(alocacaoSaiPelosRegistros(naData('2026-11-01'), aberta, ctx)).toBe(true);
    });
});
