/**
 * Permuta casada: troca de turno nos dois sentidos.
 *
 * A Escala Diária grava a permuta uma perna por vez: quem assume entra no turno
 * de quem sai, e quem sai ganha a FOLGA POR PERMUTA. Quando os dois turnos são
 * vizinhos (a noite do dia 17 de um, o dia 18 do outro), a primeira perna,
 * sozinha, emenda o turno assumido no turno do próprio grupo de quem assume —
 * interstício de 0h — embora, com a segunda perna, nenhum dos dois trabalhe
 * os dois turnos. Foi o caso do LUCAS e do RUEDA em 17–18/11/2026: só passava
 * com autorização de interstício, que não existia de fato.
 *
 * `encontrarTurnoDeVolta` reconhece esse caso a partir das violações de
 * interstício da primeira perna: o conflito é o turno do PRÓPRIO grupo de quem
 * assume, e quem sai pode assumi-lo (os mesmos critérios do candidato a
 * permuta, `candidatosPermuta`). A Escala Diária então oferece gravar as duas
 * pernas juntas, e a regra trabalhista é conferida sobre o resultado final —
 * não há regra nova, só a conta feita sobre a escala de depois.
 */
import { DailyAllocation, Employee, ShiftConfig, ShiftCycle } from '../types';
import { getSectorSystemIds } from '../data';
import { calculateShiftGroup } from './scheduleUtils';
import { getShiftCycleAt } from './shiftConfigUtils';
import { candidatosPermuta } from './shiftSwapUtils';
import type { ViolacaoIntersticio } from './laborCompliance';

const STATUS_DE_TRABALHO = new Set<DailyAllocation['status']>(['NORMAL', 'EXTRA', 'PERMUTA']);

export interface TurnoDeVolta {
    /** Dia e turno de quem assume que passam a ser de quem sai. */
    date: string;
    shiftId: string;
    /** Grupo escalado nesse turno pelo ciclo (o próprio grupo de quem assume). */
    group: string;
    /** Alocação de quem assume nesse turno, quando a escala já está montada. */
    alocacao?: DailyAllocation;
}

export function encontrarTurnoDeVolta(params: {
    violacoes: ViolacaoIntersticio[];
    /** Quem assume o turno da permuta. */
    substitutoId: string;
    /** Quem sai do turno da permuta (e assumiria o turno de volta). */
    origem: Employee;
    /** Turno da permuta (a primeira perna). */
    date: string;
    shiftId: string;
    allocations: DailyAllocation[];
    shiftCycles: ShiftCycle[];
    shifts: ShiftConfig[];
    extraHolidays?: { day: number; month: number; name: string }[];
}): TurnoDeVolta | null {
    const { violacoes, substitutoId, origem, date, shiftId, allocations, shiftCycles, shifts, extraHolidays } = params;

    const v = violacoes.find(x => x.alocacao.employeeId === substitutoId && x.turnoProprio);
    if (!v) return null;

    const data = v.conflito.data;
    const turnos = getShiftCycleAt(shiftCycles, data)?.shiftsConfig || shifts;
    const hh = v.conflito.inicio.getHours();
    const mm = v.conflito.inicio.getMinutes();
    const turno = turnos.find(t => {
        const [h, m] = t.startTime.split(':').map(Number);
        return h === hh && m === mm;
    });
    if (!turno) return null;
    const turnoId = turno.id || turno.name;
    if (data === date && turnoId === shiftId) return null;

    const group = calculateShiftGroup(new Date(data + 'T00:00:00'), turnoId, false, shiftCycles);
    if (!group) return null;

    // Quem sai precisa poder assumir o turno de volta como qualquer candidato a
    // permuta: outro grupo, não ausente, sem permuta na data, ADM só em dia não útil.
    const podeAssumir = candidatosPermuta({
        employees: [origem],
        origemEmployeeId: substitutoId,
        date: data,
        shiftId: turnoId,
        stationName: '',
        shiftCycles,
        shifts: turnos,
        extraHolidays,
    }).length > 0;
    if (!podeAssumir) return null;

    const marcador = getSectorSystemIds(origem.sectorId).STATION_RELEASE_MARKER;
    const alocacao = allocations.find(a =>
        a.date === data && a.shiftId === turnoId && a.employeeId === substitutoId &&
        STATUS_DE_TRABALHO.has(a.status) && a.stationId !== marcador
    );

    return { date: data, shiftId: turnoId, group, alocacao };
}
