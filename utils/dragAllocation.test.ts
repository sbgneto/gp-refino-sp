import { describe, it, expect } from 'vitest';
import { isSameShift, isNoOpDrop, canReciprocate, buildDragAllocations, DragSource, DragTarget } from './dragAllocation';
import { isTeamExclusivelyInexperiencedAfterChange } from './validationUtils';
import { DailyAllocation, Employee, WorkStationConfig, WorkStationWithConfig } from '../types';

const source: DragSource = {
    employeeId: 'emp-1',
    zone: 'STATION',
    date: '2026-08-30',
    shiftId: 'turno-a',
    allocationId: 'alloc-1',
    stationId: 'station-1',
    position: 0,
};

const target: DragTarget = {
    zone: 'STATION',
    date: '2026-08-30',
    shiftId: 'turno-a',
    stationId: 'station-2',
    position: 0,
};

describe('isSameShift', () => {
    it('aceita mesma data e mesmo turno', () => {
        expect(isSameShift(source, target)).toBe(true);
    });

    it('recusa turno diferente no mesmo dia', () => {
        expect(isSameShift(source, { ...target, shiftId: 'turno-b' })).toBe(false);
    });

    it('recusa dia diferente no mesmo turno', () => {
        expect(isSameShift(source, { ...target, date: '2026-08-31' })).toBe(false);
    });
});

describe('isNoOpDrop', () => {
    it('detecta solta no mesmo posto e mesma posição', () => {
        expect(isNoOpDrop(source, { ...target, stationId: 'station-1', position: 0 })).toBe(true);
    });

    it('não é no-op se a posição muda dentro do mesmo posto', () => {
        expect(isNoOpDrop(source, { ...target, stationId: 'station-1', position: 1 })).toBe(false);
    });

    it('não é no-op se o posto muda', () => {
        expect(isNoOpDrop(source, target)).toBe(false);
    });

    it('detecta solta em Disponíveis vindo de Disponíveis', () => {
        const fromAvailable: DragSource = {
            employeeId: 'emp-1', zone: 'AVAILABLE', date: '2026-08-30', shiftId: 'turno-a',
        };
        expect(isNoOpDrop(fromAvailable, { zone: 'AVAILABLE', date: '2026-08-30', shiftId: 'turno-a' })).toBe(true);
    });

    it('detecta solta em Treinamento vindo de Treinamento', () => {
        const fromTraining: DragSource = {
            employeeId: 'emp-1', zone: 'TRAINING', date: '2026-08-30', shiftId: 'turno-a',
            allocationId: 'a1', stationId: 'sys-training', position: 0,
        };
        expect(isNoOpDrop(fromTraining, { zone: 'TRAINING', date: '2026-08-30', shiftId: 'turno-a', stationId: 'sys-training' })).toBe(true);
    });
});

describe('canReciprocate', () => {
    it('permite permuta recíproca quando a origem é um posto', () => {
        expect(canReciprocate(source)).toBe(true);
    });

    it('nega quando a origem é Disponíveis', () => {
        expect(canReciprocate({ ...source, zone: 'AVAILABLE', stationId: undefined, position: undefined })).toBe(false);
    });

    it('nega quando a origem é Extras', () => {
        expect(canReciprocate({ ...source, zone: 'EXTRAS' })).toBe(false);
    });

    it('nega quando a origem é Treinamento', () => {
        expect(canReciprocate({ ...source, zone: 'TRAINING' })).toBe(false);
    });
});

const baseAlloc = (over: Partial<DailyAllocation>): DailyAllocation => ({
    id: 'a1',
    sectorId: 'sec-1',
    date: '2026-08-30',
    shiftId: 'turno-a',
    stationId: 'station-1',
    employeeId: 'emp-1',
    status: 'NORMAL',
    position: 0,
    ...over,
});

describe('buildDragAllocations', () => {
    it('move para posto vazio preservando status e details', () => {
        const dragged = baseAlloc({ id: 'a1', employeeId: 'emp-1', status: 'EXTRA', details: { trainingHours: 4 } as any });
        const result = buildDragAllocations({
            allocations: [dragged],
            source: { employeeId: 'emp-1', zone: 'STATION', date: '2026-08-30', shiftId: 'turno-a', allocationId: 'a1', stationId: 'station-1', position: 0 },
            target: { zone: 'STATION', date: '2026-08-30', shiftId: 'turno-a', stationId: 'station-2', position: 1 },
            sectorId: 'sec-1',
            newAllocationId: 'new-1',
        });

        expect(result).toHaveLength(1);
        expect(result[0].stationId).toBe('station-2');
        expect(result[0].position).toBe(1);
        expect(result[0].employeeId).toBe('emp-1');
        // status e details sobrevivem ao movimento — é o que preserva a marca de reforço/permuta
        expect(result[0].status).toBe('EXTRA');
        expect(result[0].details).toEqual({ trainingHours: 4 });
    });

    it('permuta recíproca troca os dois de posto numa única lista', () => {
        // status/details não-default nos dois lados: se o arrastado regredisse
        // para o fallback 'NORMAL' do fabricante de alocação nova, este teste
        // tem que pegar — daí não usar 'NORMAL' (o default) para o emp-1.
        const dragged = baseAlloc({ id: 'a1', employeeId: 'emp-1', stationId: 'station-1', position: 0, status: 'EXTRA', details: { trainingHours: 4 } as any });
        const occupant = baseAlloc({ id: 'a2', employeeId: 'emp-2', stationId: 'station-2', position: 0, status: 'PERMUTA' });

        const result = buildDragAllocations({
            allocations: [dragged, occupant],
            source: { employeeId: 'emp-1', zone: 'STATION', date: '2026-08-30', shiftId: 'turno-a', allocationId: 'a1', stationId: 'station-1', position: 0 },
            target: { zone: 'STATION', date: '2026-08-30', shiftId: 'turno-a', stationId: 'station-2', position: 0 },
            displacedAllocation: occupant,
            displacedOutcome: { kind: 'SWAP' },
            sectorId: 'sec-1',
            newAllocationId: 'new-1',
        });

        expect(result).toHaveLength(2);
        const emp1 = result.find(a => a.employeeId === 'emp-1')!;
        const emp2 = result.find(a => a.employeeId === 'emp-2')!;
        expect(emp1.stationId).toBe('station-2');
        expect(emp2.stationId).toBe('station-1');
        expect(emp2.position).toBe(0);
        // o arrastado preserva o próprio status/details
        expect(emp1.status).toBe('EXTRA');
        expect(emp1.details).toEqual({ trainingHours: 4 });
        // o deslocado também preserva o próprio status
        expect(emp2.status).toBe('PERMUTA');
    });

    it('nunca deixa dois alocados no mesmo posto/posição mesmo sem displacedAllocation informado', () => {
        // Simula o chamador esquecendo de informar displacedAllocation ao
        // soltar sobre um posto já ocupado — a função tem que impedir o
        // duplo-booking por conta própria, não só confiar no chamador.
        const dragged = baseAlloc({ id: 'a1', employeeId: 'emp-1', stationId: 'station-1', position: 0 });
        const occupant = baseAlloc({ id: 'a2', employeeId: 'emp-2', stationId: 'station-2', position: 0 });

        const result = buildDragAllocations({
            allocations: [dragged, occupant],
            source: { employeeId: 'emp-1', zone: 'STATION', date: '2026-08-30', shiftId: 'turno-a', allocationId: 'a1', stationId: 'station-1', position: 0 },
            target: { zone: 'STATION', date: '2026-08-30', shiftId: 'turno-a', stationId: 'station-2', position: 0 },
            sectorId: 'sec-1',
            newAllocationId: 'new-1',
        });

        const atTarget = result.filter(a => a.stationId === 'station-2' && a.position === 0);
        expect(atTarget).toHaveLength(1);
        expect(atTarget[0].employeeId).toBe('emp-1');
    });

    it('arrastar para Treinamento não apaga quem já está na faixa', () => {
        // Treinamento é uma faixa "append-only": todo mundo nela compartilha o
        // mesmo stationId sintético. O guard de duplo-booking do teste
        // anterior é só para STATION — aqui ele não pode remover os dois que
        // já estavam na faixa só porque dividem o mesmo stationId.
        const trainee1 = baseAlloc({ id: 't1', employeeId: 'emp-1', stationId: 'sys-training', position: 0 });
        const trainee2 = baseAlloc({ id: 't2', employeeId: 'emp-2', stationId: 'sys-training', position: 1 });

        const result = buildDragAllocations({
            allocations: [trainee1, trainee2],
            source: { employeeId: 'emp-9', zone: 'AVAILABLE', date: '2026-08-30', shiftId: 'turno-a' },
            target: { zone: 'TRAINING', date: '2026-08-30', shiftId: 'turno-a', stationId: 'sys-training', position: 2 },
            sectorId: 'sec-1',
            newAllocationId: 'new-1',
        });

        expect(result.map(a => a.employeeId).sort()).toEqual(['emp-1', 'emp-2', 'emp-9'].sort());
    });

    it('arrastar para Extras não apaga quem já está na faixa', () => {
        const extra1 = baseAlloc({ id: 'e1', employeeId: 'emp-1', stationId: 'sys-extras', position: 0 });
        const extra2 = baseAlloc({ id: 'e2', employeeId: 'emp-2', stationId: 'sys-extras', position: 1 });

        const result = buildDragAllocations({
            allocations: [extra1, extra2],
            source: { employeeId: 'emp-9', zone: 'AVAILABLE', date: '2026-08-30', shiftId: 'turno-a' },
            target: { zone: 'EXTRAS', date: '2026-08-30', shiftId: 'turno-a', stationId: 'sys-extras', position: 2 },
            sectorId: 'sec-1',
            newAllocationId: 'new-1',
        });

        expect(result.map(a => a.employeeId).sort()).toEqual(['emp-1', 'emp-2', 'emp-9'].sort());
    });

    it('manda o deslocado para Disponíveis removendo a alocação dele', () => {
        const dragged = baseAlloc({ id: 'a1', employeeId: 'emp-1', stationId: 'station-1', position: 0 });
        const occupant = baseAlloc({ id: 'a2', employeeId: 'emp-2', stationId: 'station-2', position: 0 });

        const result = buildDragAllocations({
            allocations: [dragged, occupant],
            source: { employeeId: 'emp-1', zone: 'STATION', date: '2026-08-30', shiftId: 'turno-a', allocationId: 'a1', stationId: 'station-1', position: 0 },
            target: { zone: 'STATION', date: '2026-08-30', shiftId: 'turno-a', stationId: 'station-2', position: 0 },
            displacedAllocation: occupant,
            displacedOutcome: { kind: 'AVAILABLE' },
            sectorId: 'sec-1',
            newAllocationId: 'new-1',
        });

        expect(result).toHaveLength(1);
        expect(result[0].employeeId).toBe('emp-1');
        expect(result[0].stationId).toBe('station-2');
        expect(result.some(a => a.employeeId === 'emp-2')).toBe(false);
    });

    it('cria alocação nova ao arrastar de Disponíveis para um posto', () => {
        const result = buildDragAllocations({
            allocations: [],
            source: { employeeId: 'emp-9', zone: 'AVAILABLE', date: '2026-08-30', shiftId: 'turno-a' },
            target: { zone: 'STATION', date: '2026-08-30', shiftId: 'turno-a', stationId: 'station-3', position: 2 },
            sectorId: 'sec-1',
            newAllocationId: 'new-42',
        });

        expect(result).toHaveLength(1);
        expect(result[0].id).toBe('new-42');
        expect(result[0].employeeId).toBe('emp-9');
        expect(result[0].stationId).toBe('station-3');
        expect(result[0].position).toBe(2);
        expect(result[0].status).toBe('NORMAL');
    });

    it('soltar em Disponíveis remove a alocação do arrastado', () => {
        const dragged = baseAlloc({ id: 'a1', employeeId: 'emp-1' });
        const result = buildDragAllocations({
            allocations: [dragged],
            source: { employeeId: 'emp-1', zone: 'STATION', date: '2026-08-30', shiftId: 'turno-a', allocationId: 'a1', stationId: 'station-1', position: 0 },
            target: { zone: 'AVAILABLE', date: '2026-08-30', shiftId: 'turno-a' },
            sectorId: 'sec-1',
            newAllocationId: 'new-1',
        });

        expect(result).toHaveLength(0);
    });

    it('não toca em alocações de outros turnos, dias ou empregados', () => {
        const dragged = baseAlloc({ id: 'a1', employeeId: 'emp-1' });
        const otherShift = baseAlloc({ id: 'a3', employeeId: 'emp-1', shiftId: 'turno-b' });
        const otherDay = baseAlloc({ id: 'a4', employeeId: 'emp-1', date: '2026-08-31' });
        const otherEmp = baseAlloc({ id: 'a5', employeeId: 'emp-7', stationId: 'station-9' });

        const result = buildDragAllocations({
            allocations: [dragged, otherShift, otherDay, otherEmp],
            source: { employeeId: 'emp-1', zone: 'STATION', date: '2026-08-30', shiftId: 'turno-a', allocationId: 'a1', stationId: 'station-1', position: 0 },
            target: { zone: 'STATION', date: '2026-08-30', shiftId: 'turno-a', stationId: 'station-2', position: 0 },
            sectorId: 'sec-1',
            newAllocationId: 'new-1',
        });

        expect(result.map(a => a.id).sort()).toEqual(['a1', 'a3', 'a4', 'a5'].sort());
        expect(result.find(a => a.id === 'a3')!.shiftId).toBe('turno-b');
        expect(result.find(a => a.id === 'a4')!.date).toBe('2026-08-31');
        expect(result.find(a => a.id === 'a5')!.stationId).toBe('station-9');
    });
});

const makeEmp = (id: string, knowledgeSince?: string): Employee => ({
    id,
    sectorId: 'sec-1',
    name: `Nome ${id}`,
    shortName: id,
    status: 'ACTIVE',
    history: {
        records: knowledgeSince
            ? [{ id: `r-${id}`, type: 'CONHECIMENTO', value: 'POSTO X', startDate: knowledgeSince }]
            : [],
    },
} as unknown as Employee);

const station: WorkStationWithConfig = {
    id: 'station-1',
    name: 'POSTO X',
    minOperators: 2,
    requiredExperienceYears: 3,
} as unknown as WorkStationWithConfig;

describe('isTeamExclusivelyInexperiencedAfterChange', () => {
    it('acusa equipe sem veteranos quando o candidato novato completa o posto', () => {
        const novato = makeEmp('novato-1', '2026-06-01');
        const outroNovato = makeEmp('novato-2', '2026-06-01');
        const result = isTeamExclusivelyInexperiencedAfterChange({
            candidateEmployee: novato,
            station,
            dateStr: '2026-08-30',
            shiftId: 'turno-a',
            allocations: [{
                id: 'a2', sectorId: 'sec-1', date: '2026-08-30', shiftId: 'turno-a',
                stationId: 'station-1', employeeId: 'novato-2', status: 'NORMAL', position: 1,
            }],
            employees: [novato, outroNovato],
        });
        expect(result).toBe(true);
    });

    it('não acusa quando há um veterano no posto', () => {
        const novato = makeEmp('novato-1', '2026-06-01');
        const veterano = makeEmp('veterano-1', '2015-01-01');
        const result = isTeamExclusivelyInexperiencedAfterChange({
            candidateEmployee: novato,
            station,
            dateStr: '2026-08-30',
            shiftId: 'turno-a',
            allocations: [{
                id: 'a2', sectorId: 'sec-1', date: '2026-08-30', shiftId: 'turno-a',
                stationId: 'station-1', employeeId: 'veterano-1', status: 'NORMAL', position: 1,
            }],
            employees: [novato, veterano],
        });
        expect(result).toBe(false);
    });

    it('desconsidera o ocupante que está sendo substituído', () => {
        const novato = makeEmp('novato-1', '2026-06-01');
        const veteranoQueSai = makeEmp('veterano-1', '2015-01-01');
        const outroNovato = makeEmp('novato-2', '2026-06-01');
        const result = isTeamExclusivelyInexperiencedAfterChange({
            candidateEmployee: novato,
            station,
            dateStr: '2026-08-30',
            shiftId: 'turno-a',
            allocations: [
                { id: 'a2', sectorId: 'sec-1', date: '2026-08-30', shiftId: 'turno-a', stationId: 'station-1', employeeId: 'veterano-1', status: 'NORMAL', position: 0 },
                { id: 'a3', sectorId: 'sec-1', date: '2026-08-30', shiftId: 'turno-a', stationId: 'station-1', employeeId: 'novato-2', status: 'NORMAL', position: 1 },
            ],
            employees: [novato, veteranoQueSai, outroNovato],
            replacedEmployeeId: 'veterano-1',
        });
        // o veterano sai, sobram dois novatos → equipe sem veteranos
        expect(result).toBe(true);
    });

    it('julga a data pela exigência de experiência da versão vigente nela, não a de hoje', () => {
        // Caso real (DC, PAINEL U-50): 3 anos até 28/09, 2 anos a partir de 29/09.
        // Quem conhece o posto desde 11/02/2024 é experiente em 04/10/2026.
        const doisAnosEMeio = makeEmp('emp-2024', '2024-02-11');
        const novato = makeEmp('novato-1', '2026-04-23');
        const params = {
            candidateEmployee: novato,
            station, // configuração corrente: 3 anos
            dateStr: '2026-10-04',
            shiftId: 'turno-a',
            allocations: [{
                id: 'a2', sectorId: 'sec-1', date: '2026-10-04', shiftId: 'turno-a',
                stationId: 'station-1', employeeId: 'emp-2024', status: 'NORMAL' as const, position: 0,
            }],
            employees: [novato, doisAnosEMeio],
        };
        const configs = [
            { id: 'c1', workStationId: 'station-1', effectiveFrom: '2000-01-01', effectiveUntil: '2026-09-28', minOperators: 1, requiredExperienceYears: 3 },
            { id: 'c2', workStationId: 'station-1', effectiveFrom: '2026-09-29', minOperators: 2, requiredExperienceYears: 2 },
        ] as WorkStationConfig[];

        expect(isTeamExclusivelyInexperiencedAfterChange({ ...params, workStationConfigs: configs })).toBe(false);
        // Sem a versão da data, a exigência corrente (3 anos) acusa a mesma dupla.
        expect(isTeamExclusivelyInexperiencedAfterChange(params)).toBe(true);
    });
});
