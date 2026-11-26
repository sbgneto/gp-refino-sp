import { describe, it, expect, vi } from 'vitest';
import { DailyAllocation, Employee, EmployeeRecord, ProficiencyAssessment, ProficiencyLevel, ShiftCycle, WorkStationWithConfig } from '../types';

// Como em reinforcementUtils.test.ts: todo mundo está disponível para o grupo
// do turno; o que se testa aqui é a exigência de VS no posto útil.
vi.mock('./scheduleUtils', async (importOriginal) => {
    const real = await importOriginal<typeof import('./scheduleUtils')>();
    return { ...real, calculateShiftGroup: () => 'A', isEmployeeAvailableForGroup: () => true };
});
vi.mock('../supabase', () => ({ supabase: {} }));

import { alocacoesDePostosCompletosSemVS, calculateReinforcementNeeds, marcarExigenciaDeExperiente, podeAssumirReforco } from './reinforcementUtils';
import { getUsefulReinforcementSkills } from './scheduleUtils';
import { autoAllocateShift } from './autoAllocation';

const DATE = new Date('2026-10-10T12:00:00');
const ciclos = [{ sectorId: 'x', effectiveFrom: '2020-01-01', shiftsConfig: [{ id: 'T1', name: 'T1', startTime: '07:45' }] }] as unknown as ShiftCycle[];

const AREA = { id: 'P1', name: 'ÁREA U-50', minOperators: 2, requiredExperienceYears: 3, trainingDurationHours: 10 } as WorkStationWithConfig;
const PAINEL = { id: 'P2', name: 'PAINEL U-50', minOperators: 1, requiredExperienceYears: 3, trainingDurationHours: 10 } as WorkStationWithConfig;

/** Empregado com CONHECIMENTO e nível avaliado em cada posto (`null` = só o CONHECIMENTO, que vale VO). */
const empregado = (id: string, niveis: Record<string, ProficiencyLevel | null>): Employee => ({
    id, sectorId: 'x', name: id, shortName: id, key: id, matricula: id, status: 'ACTIVE',
    history: {
        absences: [], swaps: [], reinforcements: [],
        records: Object.keys(niveis).map(posto => ({ id: `${id}-${posto}`, type: 'CONHECIMENTO', value: posto, startDate: '2026-01-01' })) as EmployeeRecord[],
    },
    proficiency: Object.entries(niveis)
        .filter(([, nivel]) => nivel !== null)
        .map(([posto, nivel]) => ({
            id: `${id}-${posto}-av`, employeeId: id, sectorId: 'x', stationName: posto,
            level: nivel as ProficiencyLevel, effectiveDate: '2026-01-01', createdAt: '2026-01-01T00:00:00Z',
        } as ProficiencyAssessment)),
});

const vaga = (grupo: Employee[], postos: WorkStationWithConfig[]) => {
    const needs = calculateReinforcementNeeds(grupo, postos, [], ciclos, DATE, 1);
    expect(needs).toHaveLength(1);
    return needs[0];
};

describe('reforço em posto que fecharia sem VS', () => {
    // O caso da LIS: ÁREA U-50 de duas vagas com um VO (RUEDA) e a outra ABERTO.
    const rueda = empregado('RUEDA', { [AREA.name]: 'VO' });

    it('a vaga direta exige VS; um VO não aparece para ela e um VS aparece', () => {
        const need = vaga([rueda], [AREA]);
        expect(need.usefulSkills).toEqual([expect.objectContaining({ stationId: 'P1', isDirect: true, exigeExperiente: true })]);

        expect(podeAssumirReforco(empregado('LIS', { [AREA.name]: 'VO' }), need)).toBe(false);
        expect(podeAssumirReforco(empregado('SEM_AVALIACAO', { [AREA.name]: null }), need)).toBe(false);
        expect(podeAssumirReforco(empregado('VETERANO', { [AREA.name]: 'VS' }), need)).toBe(true);
        expect(podeAssumirReforco(empregado('PLENO', { [AREA.name]: 'VP' }), need)).toBe(true);
    });

    it('com um VS no posto, o VO completa a vaga normalmente', () => {
        const need = vaga([empregado('VETERANO', { [AREA.name]: 'VS' })], [AREA]);
        expect(need.usefulSkills[0].exigeExperiente).toBe(false);
        expect(podeAssumirReforco(empregado('LIS', { [AREA.name]: 'VO' }), need)).toBe(true);
    });

    it('aviso de "sem VS" desligado no posto (0 anos) não exige nada', () => {
        const need = vaga([rueda], [{ ...AREA, requiredExperienceYears: 0 }]);
        expect(need.usefulSkills[0].exigeExperiente).toBeFalsy();
        expect(podeAssumirReforco(empregado('LIS', { [AREA.name]: 'VO' }), need)).toBe(true);
    });

    it('posto de uma vaga só aceita VO', () => {
        const need = vaga([], [PAINEL]);
        expect(need.usefulSkills[0].exigeExperiente).toBeFalsy();
        expect(podeAssumirReforco(empregado('LIS', { [PAINEL.name]: 'VO' }), need)).toBe(true);
    });

    it('sem conhecimento no posto continua não servindo', () => {
        const need = vaga([rueda], [AREA]);
        expect(podeAssumirReforco(empregado('OUTRO', { [PAINEL.name]: 'VP' }), need)).toBe(false);
    });

    it('posto indireto: o reforço entra no lugar de quem sai, e conta quem fica', () => {
        // VETERANO (VS na ÁREA) também sabe o PAINEL; a ÁREA tem ainda um VO.
        // Ou a vaga fica no PAINEL e a ÁREA é o caminho (sair o VETERANO deixa só
        // o VO, então quem entra na ÁREA tem de ser VS), ou fica na ÁREA com o VO
        // e o VETERANO no PAINEL — aí a própria ÁREA exige VS. Nos dois casos, um
        // VO só de ÁREA não serve; um VS de ÁREA serve.
        const veterano = empregado('VETERANO', { [AREA.name]: 'VS', [PAINEL.name]: 'VS' });
        const need = vaga([veterano, rueda], [AREA, PAINEL]);
        const area = need.usefulSkills.find(s => s.stationId === 'P1');
        expect(area?.exigeExperiente).toBe(true);

        expect(podeAssumirReforco(empregado('LIS', { [AREA.name]: 'VO' }), need)).toBe(false);
        expect(podeAssumirReforco(empregado('VS_AREA', { [AREA.name]: 'VS' }), need)).toBe(true);
    });

    it('posto indireto: o reforço entra no lugar de quem sai para a vaga, e conta quem fica', () => {
        // Vaga no PAINEL. VETERANO (VS na ÁREA) sabe o PAINEL e pode ir para lá;
        // na ÁREA fica a RUEDA (VO). Quem entra na ÁREA no lugar dele tem de ser VS.
        const veterano = empregado('VETERANO', { [AREA.name]: 'VS', [PAINEL.name]: 'VS' });
        const aloc = (employeeId: string, stationId: string): DailyAllocation => ({
            id: employeeId, sectorId: 'x', date: '2026-10-10', shiftId: 'T1', employeeId, stationId, status: 'NORMAL',
        });
        const simuladas = [aloc('VETERANO', 'P1'), aloc('RUEDA', 'P1')];
        const grupo = [veterano, rueda];
        const postos = marcarExigenciaDeExperiente(
            getUsefulReinforcementSkills(['P2'], '2026-10-10', 'T1', simuladas, grupo, [AREA, PAINEL]),
            simuladas, grupo, [AREA, PAINEL], '2026-10-10',
        );
        expect(postos).toEqual([
            expect.objectContaining({ stationId: 'P2', isDirect: true }),
            expect.objectContaining({ stationId: 'P1', isDirect: false, exigeExperiente: true }),
        ]);
        const need = { date: '2026-10-10', usefulSkills: postos };
        expect(podeAssumirReforco(empregado('LIS', { [AREA.name]: 'VO' }), need)).toBe(false);
        expect(podeAssumirReforco(empregado('VS_AREA', { [AREA.name]: 'VS' }), need)).toBe(true);

        // Com dois VS na ÁREA, a saída de um deixa o outro: o VO pode entrar.
        const outroVs = empregado('OUTRO_VS', { [AREA.name]: 'VS' });
        const comDoisVs = [aloc('VETERANO', 'P1'), aloc('OUTRO_VS', 'P1')];
        const [, area] = marcarExigenciaDeExperiente(
            getUsefulReinforcementSkills(['P2'], '2026-10-10', 'T1', comDoisVs, [veterano, outroVs], [AREA, PAINEL]),
            comDoisVs, [veterano, outroVs], [AREA, PAINEL], '2026-10-10',
        );
        expect(area).toEqual(expect.objectContaining({ stationId: 'P1', exigeExperiente: false }));
    });
});

describe('cadeia de remanejamento respeita a trava de VO', () => {
    // O caso do turno G3 de 30/10: ÁREA U-650 de duas vagas com o JONAS (VO) e a
    // outra ABERTO. O HANDERSON, no PAINEL U-01, também é VO na ÁREA U-650 — ir
    // para lá fecharia o posto só com VO, então ele não libera o PAINEL, e o
    // reforço não é útil em todos os postos do turno.
    const ARO = { id: 'ARO', name: 'ÁREA U-650', minOperators: 2, requiredExperienceYears: 3 } as WorkStationWithConfig;
    const PAI = { id: 'PAI', name: 'PAINEL U-01', minOperators: 1, requiredExperienceYears: 3 } as WorkStationWithConfig;
    const aloc = (employeeId: string, stationId: string): DailyAllocation => ({
        id: employeeId, sectorId: 'x', date: '2026-10-10', shiftId: 'T1', employeeId, stationId, status: 'NORMAL',
    });
    const jonas = empregado('JONAS', { [ARO.name]: 'VO' });
    const escala = [aloc('JONAS', 'ARO'), aloc('HANDERSON', 'PAI')];
    const uteis = (handerson: Employee) =>
        getUsefulReinforcementSkills(['ARO'], '2026-10-10', 'T1', escala, [jonas, handerson], [ARO, PAI]).map(s => s.stationId);

    it('VO no posto vago não remaneja para completar com outro VO', () => {
        expect(uteis(empregado('HANDERSON', { [ARO.name]: 'VO', [PAI.name]: 'VS' }))).toEqual(['ARO']);
    });

    it('VS no posto vago remaneja e libera o próprio posto', () => {
        expect(uteis(empregado('HANDERSON', { [ARO.name]: 'VS', [PAI.name]: 'VS' }))).toEqual(['ARO', 'PAI']);
    });

    it('com um VS já no posto vago, o VO remaneja normalmente', () => {
        const veterano = empregado('JONAS', { [ARO.name]: 'VS' });
        const postos = getUsefulReinforcementSkills(['ARO'], '2026-10-10', 'T1', escala,
            [veterano, empregado('HANDERSON', { [ARO.name]: 'VO', [PAI.name]: 'VS' })], [ARO, PAI]);
        expect(postos.map(s => s.stationId)).toEqual(['ARO', 'PAI']);
    });

    it('a Lista de Reforços recebe a lista restrita', () => {
        const handerson = empregado('HANDERSON', { [ARO.name]: 'VO', [PAI.name]: 'VS' });
        const need = vaga([jonas, handerson], [ARO, PAI]);
        expect(need.usefulSkills.map(s => s.stationId)).toEqual(['ARO']);
        expect(podeAssumirReforco(empregado('SO_PAINEL', { [PAI.name]: 'VS' }), need)).toBe(false);
    });
});

describe('turno completo só com VO não pede reforço', () => {
    // O caso do TANAKA e do VOGADO: ÁREA de duas vagas com dois VO, alocados e
    // autorizados pelo gerente.
    const tanaka = empregado('TANAKA', { [AREA.name]: 'VO' });
    const vogado = empregado('VOGADO', { [AREA.name]: 'VO' });
    const alocado = (emp: Employee, position: number): DailyAllocation => ({
        id: `a-${emp.id}`, sectorId: 'x', date: '2026-10-10', shiftId: 'T1',
        stationId: AREA.id, employeeId: emp.id, status: 'NORMAL', position,
    });

    it('com o par de VO já na escala, o turno está completo: nenhuma vaga', () => {
        const escala = [alocado(tanaka, 0), alocado(vogado, 1)];
        expect(calculateReinforcementNeeds([tanaka, vogado], [AREA], escala, ciclos, DATE, 1)).toEqual([]);
    });

    it('turno ainda não montado: a vaga continua, porque a varinha e o bloqueio manual não completam o posto só com VO', () => {
        const need = vaga([tanaka, vogado], [AREA]);
        expect(need.vacancies).toBe(1);
        expect(autoAllocateShift(DATE, 'T1', [tanaka, vogado], [AREA], [], ciclos)).toHaveLength(1);
    });

    it('posto incompleto na escala não é fixado: falta de gente continua pedindo reforço', () => {
        const need = vaga([tanaka], [AREA]);
        expect(need.vacancies).toBe(1);
        expect(calculateReinforcementNeeds([tanaka], [AREA], [alocado(tanaka, 0)], ciclos, DATE, 1)[0].vacancies).toBe(1);
    });

    it('só fixa posto completo e sem VS', () => {
        const porId = new Map([tanaka, vogado].map(e => [e.id, e]));
        const escala = [alocado(tanaka, 0), alocado(vogado, 1)];
        expect(alocacoesDePostosCompletosSemVS(escala, [AREA], porId, '2026-10-10')).toHaveLength(2);
        expect(alocacoesDePostosCompletosSemVS([escala[0]], [AREA], porId, '2026-10-10')).toEqual([]);
        const veterano = empregado('VETERANO', { [AREA.name]: 'VS' });
        porId.set(veterano.id, veterano);
        expect(alocacoesDePostosCompletosSemVS([escala[0], alocado(veterano, 1)], [AREA], porId, '2026-10-10')).toEqual([]);
    });
});
