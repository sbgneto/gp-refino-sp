import { describe, it, expect } from 'vitest';
import { ChecklistRoute, ShiftConfig, ShiftCycle } from '../types';
import {
  getActiveShiftWindows,
  isRouteScheduledFor,
  describeRouteSchedule,
} from './routeAlertUtils';

const TURNOS: ShiftConfig[] = [
  { id: 'DIA', name: 'DIA', startTime: '07:00', duration: 12 },
  { id: 'NOITE', name: 'NOITE', startTime: '19:00', duration: 12 },
];

/**
 * Ciclo de 2 dias a partir de sábado 2026-09-05:
 *   sábado  -> DIA = G5, NOITE = G1
 *   domingo -> DIA = G2, NOITE = G3
 * A data base cai num sábado de propósito: é o caso do pedido ("sábado de dia
 * é o G5").
 */
function ciclo(over: Partial<ShiftCycle> = {}): ShiftCycle {
  return {
    id: 'cycle1',
    sectorId: 's1',
    baseDate: '2026-09-05',
    cycleLength: 2,
    matrix: {
      0: { DIA: 'G5', NOITE: 'G1' },
      1: { DIA: 'G2', NOITE: 'G3' },
    },
    reinforcementMatrix: {},
    hasReinforcement: false,
    groups: ['G1', 'G2', 'G3', 'G5'].map(code => ({ id: code, code, name: code, color: '#000' })),
    shiftsConfig: TURNOS,
    effectiveFrom: '2026-01-01',
    ...over,
  };
}

const CICLOS = [ciclo()];

function rota(over: Partial<ChecklistRoute> = {}): ChecklistRoute {
  return {
    id: 'r1',
    sectorId: 's1',
    checklistId: 'c1',
    name: 'DCBI - E',
    group: 'G5',
    notifyEnabled: true,
    notifyDaysOfWeek: [0, 6], // domingo e sábado
    notifyShiftIds: ['DIA'],
    ...over,
  };
}

describe('getActiveShiftWindows', () => {
  it('acha o turno do dia em andamento e o grupo escalado nele', () => {
    // Sábado, 2026-09-05, 09:00 — dentro do turno DIA que começou às 07:00.
    const janelas = getActiveShiftWindows(CICLOS, new Date('2026-09-05T09:00:00'));
    expect(janelas.map(j => j.shift.name)).toEqual(['DIA']);
    expect(janelas[0].date).toBe('2026-09-05');
    expect(janelas[0].dayOfWeek).toBe(6);
    expect(janelas[0].groupOnDuty).toBe('G5');
  });

  it('mantém o turno da noite no dia em que ele COMEÇOU depois da meia-noite', () => {
    // Domingo 01:00 — quem está no turno entrou às 19:00 de sábado.
    const janelas = getActiveShiftWindows(CICLOS, new Date('2026-09-06T01:00:00'));
    expect(janelas).toHaveLength(1);
    expect(janelas[0].shift.name).toBe('NOITE');
    expect(janelas[0].date).toBe('2026-09-05');
    expect(janelas[0].dayOfWeek).toBe(6); // sábado, não domingo
    expect(janelas[0].groupOnDuty).toBe('G1'); // noite de sábado, não dia de domingo
  });

  it('domingo de dia é de outro grupo', () => {
    const janelas = getActiveShiftWindows(CICLOS, new Date('2026-09-06T09:00:00'));
    expect(janelas[0].groupOnDuty).toBe('G2');
  });

  it('não devolve nada fora de qualquer turno', () => {
    const curto = [ciclo({ shiftsConfig: [{ id: 'DIA', name: 'DIA', startTime: '07:00', duration: 4 }] })];
    expect(getActiveShiftWindows(curto, new Date('2026-09-05T14:00:00'))).toEqual([]);
  });

  it('sem ciclo configurado devolve lista vazia', () => {
    expect(getActiveShiftWindows(undefined, new Date('2026-09-05T09:00:00'))).toEqual([]);
    expect(getActiveShiftWindows([], new Date('2026-09-05T09:00:00'))).toEqual([]);
  });
});

describe('isRouteScheduledFor', () => {
  const sabadoDia = getActiveShiftWindows(CICLOS, new Date('2026-09-05T09:00:00'))[0]; // G5
  const domingoDia = getActiveShiftWindows(CICLOS, new Date('2026-09-06T09:00:00'))[0]; // G2
  const sextaDia = getActiveShiftWindows(CICLOS, new Date('2026-09-04T09:00:00'))[0]; // G2
  const sabadoNoite = getActiveShiftWindows(CICLOS, new Date('2026-09-05T20:00:00'))[0]; // G1

  it('dispara para a rota do grupo escalado no turno', () => {
    expect(isRouteScheduledFor(rota(), sabadoDia)).toBe(true);
  });

  it('não dispara para rota de outro grupo no mesmo turno', () => {
    // Domingo de dia é do G2 — a rota do G5 fica quieta, mesmo com domingo
    // no agendamento dela.
    expect(isRouteScheduledFor(rota(), domingoDia)).toBe(false);
    expect(isRouteScheduledFor(rota({ group: 'G2' }), domingoDia)).toBe(true);
  });

  it('não dispara em dia fora do agendamento', () => {
    // Sexta é do G2, mas a rota do G2 não agendou sexta.
    expect(isRouteScheduledFor(rota({ group: 'G2' }), sextaDia)).toBe(false);
  });

  it('não dispara em turno fora do agendamento', () => {
    // A noite de sábado é do G1; a rota do G1 aqui só agendou o turno DIA.
    expect(isRouteScheduledFor(rota({ group: 'G1' }), sabadoNoite)).toBe(false);
    expect(isRouteScheduledFor(rota({ group: 'G1', notifyShiftIds: ['NOITE'] }), sabadoNoite)).toBe(true);
  });

  it('não dispara com o alerta desligado', () => {
    expect(isRouteScheduledFor(rota({ notifyEnabled: false }), sabadoDia)).toBe(false);
  });

  it('não dispara sem dia configurado', () => {
    expect(isRouteScheduledFor(rota({ notifyDaysOfWeek: [] }), sabadoDia)).toBe(false);
  });

  it('rota do ADM não dispara: o ADM não entra na matriz de turnos', () => {
    expect(isRouteScheduledFor(rota({ group: 'ADM' }), sabadoDia)).toBe(false);
  });
});

describe('describeRouteSchedule', () => {
  it('resume dias e turnos', () => {
    expect(describeRouteSchedule(rota())).toBe('Dom, Sáb · DIA');
  });

  it('não resume nada com o alerta desligado ou incompleto', () => {
    expect(describeRouteSchedule(rota({ notifyEnabled: false }))).toBeNull();
    expect(describeRouteSchedule(rota({ notifyShiftIds: [] }))).toBeNull();
  });
});
