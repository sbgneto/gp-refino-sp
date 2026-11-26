import { describe, it, expect } from 'vitest';
import { sanitizeAllocations } from './validationUtils';
import { calculateShiftGroup } from './scheduleUtils';
import { getSectorSystemIds } from '../data';
import { Employee, DailyAllocation, ShiftCycle, WorkStation } from '../types';

/**
 * `sanitizeAllocations` roda antes de TODA gravação de escala (App.handleUpdateAllocations)
 * e o que ela recusa não vira erro: a alocação simplesmente não é gravada, e o id ainda entra
 * no DELETE. Por isso a regra de grupo precisa de teste — quando ela erra, o sintoma na tela é
 * "escolhi a pessoa no modal e não apareceu ninguém".
 *
 * O caso que motivou o teste: empregado no ADM (PHTT ADM) alocado à mão no posto TREINAMENTO
 * ADM. O grupo dele é 'ADM' e o grupo escalado no turno daquele dia é um G1..G5 — comparar com
 * o do turno reprovava todo mundo, sempre.
 */

const SETOR = '0f75065a-1dbc-40e1-b8ec-a4e0dd53fd13';
const IDS = getSectorSystemIds(SETOR);
const POSTO_DE_TURNO = '9fe2500d-3b74-45ed-8223-d901d4143487';
const POSTO_ADM = '1501607d-2b9b-4ba8-bec9-0ae9e981370b';

const DATA = '2026-09-22';
const TURNO = 'DIA';

const ciclo: ShiftCycle = {
    id: 'ciclo-1',
    sectorId: SETOR,
    baseDate: '2022-02-18',
    cycleLength: 35,
    matrix: {
        0: { DIA: 'G2', NOITE: 'G3' }, 1: { DIA: 'G4', NOITE: 'G3' }, 2: { DIA: 'G4', NOITE: 'G3' },
        3: { DIA: 'G5', NOITE: 'G4' }, 4: { DIA: 'G5', NOITE: 'G4' }, 5: { DIA: 'G1', NOITE: 'G5' },
        6: { DIA: 'G1', NOITE: 'G5' }, 7: { DIA: 'G1', NOITE: 'G2' }, 8: { DIA: 'G3', NOITE: 'G2' },
        9: { DIA: 'G3', NOITE: 'G2' }, 10: { DIA: 'G4', NOITE: 'G3' }, 11: { DIA: 'G4', NOITE: 'G3' },
        12: { DIA: 'G5', NOITE: 'G4' }, 13: { DIA: 'G5', NOITE: 'G4' }, 14: { DIA: 'G5', NOITE: 'G1' },
        15: { DIA: 'G2', NOITE: 'G1' }, 16: { DIA: 'G2', NOITE: 'G1' }, 17: { DIA: 'G3', NOITE: 'G2' },
        18: { DIA: 'G3', NOITE: 'G2' }, 19: { DIA: 'G4', NOITE: 'G3' }, 20: { DIA: 'G4', NOITE: 'G3' },
        21: { DIA: 'G4', NOITE: 'G5' }, 22: { DIA: 'G1', NOITE: 'G5' }, 23: { DIA: 'G1', NOITE: 'G5' },
        24: { DIA: 'G2', NOITE: 'G1' }, 25: { DIA: 'G2', NOITE: 'G1' }, 26: { DIA: 'G3', NOITE: 'G2' },
        27: { DIA: 'G3', NOITE: 'G2' }, 28: { DIA: 'G3', NOITE: 'G4' }, 29: { DIA: 'G5', NOITE: 'G4' },
        30: { DIA: 'G5', NOITE: 'G4' }, 31: { DIA: 'G1', NOITE: 'G5' }, 32: { DIA: 'G1', NOITE: 'G5' },
        33: { DIA: 'G2', NOITE: 'G1' }, 34: { DIA: 'G2', NOITE: 'G1' },
    },
    reinforcementMatrix: {},
    hasReinforcement: true,
    groups: [],
    shiftsConfig: [
        { id: 'DIA', name: 'DIA', startTime: '07:45', duration: 12 },
        { id: 'NOITE', name: 'NOITE', startTime: '19:45', duration: 12 },
    ],
    effectiveFrom: '2022-02-18',
};

/** O grupo escalado sai do ciclo, não de uma string repetida aqui. */
const grupoEscalado = calculateShiftGroup(new Date(`${DATA}T12:00:00`), TURNO, false, [ciclo]);

const postosAdm: WorkStation[] = [{ id: POSTO_ADM, sectorId: SETOR, name: 'GPI', type: 'ADMIN' }];

const empregado = (id: string, registros: any[]): Employee => ({
    id,
    sectorId: SETOR,
    name: id,
    shortName: id,
    key: id,
    matricula: id,
    status: 'ACTIVE',
    history: { absences: [], swaps: [], reinforcements: [], records: registros },
});

/** No ADM por PHTT, sem posto fixo (`admStationId: 'EXTRA'`) — o caso do RICARDO EV. */
const noAdm = empregado('ADM-EXTRA', [
    { id: 'p1', type: 'PHTT', value: 'ADM', startDate: '2026-09-19', endDate: '2026-10-30', details: JSON.stringify({ admStationId: 'EXTRA' }) },
    { id: 'p2', type: 'TREINAMENTO', value: 'ÁREA U-50', startDate: '2026-07-20', details: JSON.stringify({ totalHours: 504 }) },
    { id: 'p3', type: 'PHT', value: 'G2', startDate: '2000-01-01' },
]);

/** De turno, no grupo escalado no dia. */
const doGrupoEscalado = empregado('DO-TURNO', [
    { id: 'q1', type: 'PHT', value: grupoEscalado, startDate: '2000-01-01' },
]);

/** De turno, de outro grupo — não deveria estar em lugar nenhum nesse dia. */
const deOutroGrupo = empregado('DE-OUTRO-GRUPO', [
    { id: 's1', type: 'PHT', value: grupoEscalado === 'G1' ? 'G3' : 'G1', startDate: '2000-01-01' },
]);

const alocacao = (employeeId: string, stationId: string): DailyAllocation => ({
    id: `aloc-${employeeId}-${stationId}`,
    sectorId: SETOR,
    date: DATA,
    shiftId: TURNO,
    stationId,
    employeeId,
    status: 'NORMAL',
    position: 0,
});

const sanitizar = (empregados: Employee[], alocacoes: DailyAllocation[]) =>
    sanitizeAllocations(alocacoes, empregados, [ciclo], ciclo.shiftsConfig, [], postosAdm, SETOR);

describe('sanitizeAllocations: compatibilidade de grupo', () => {
    it('mantém quem está no ADM alocado à mão no posto TREINAMENTO ADM', () => {
        const r = sanitizar([noAdm], [alocacao(noAdm.id, IDS.STATION_ADM_TRAINING)]);
        expect(r.conflicts).toEqual([]);
        expect(r.sanitizedAllocations).toHaveLength(1);
    });

    it('mantém quem está no ADM alocado à mão num posto administrativo', () => {
        const r = sanitizar([noAdm], [alocacao(noAdm.id, POSTO_ADM)]);
        expect(r.conflicts).toEqual([]);
        expect(r.sanitizedAllocations).toHaveLength(1);
    });

    it('tira do TREINAMENTO ADM quem não está no ADM naquela data', () => {
        const r = sanitizar([doGrupoEscalado], [alocacao(doGrupoEscalado.id, IDS.STATION_ADM_TRAINING)]);
        expect(r.sanitizedAllocations).toHaveLength(0);
    });

    it('nos postos de turno a regra continua sendo o grupo escalado', () => {
        const mantido = sanitizar([doGrupoEscalado], [alocacao(doGrupoEscalado.id, POSTO_DE_TURNO)]);
        expect(mantido.sanitizedAllocations).toHaveLength(1);

        const removido = sanitizar([deOutroGrupo], [alocacao(deOutroGrupo.id, POSTO_DE_TURNO)]);
        expect(removido.sanitizedAllocations).toHaveLength(0);

        // E quem está no ADM não fica num posto de turno em dia útil.
        const admNoTurno = sanitizar([noAdm], [alocacao(noAdm.id, POSTO_DE_TURNO)]);
        expect(admNoTurno.sanitizedAllocations).toHaveLength(0);
    });
});
