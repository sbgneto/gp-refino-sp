import { describe, it, expect } from 'vitest';
import { ShiftConfig, ShiftCycle } from '../types';
import { getActiveShiftWindows } from './routeAlertUtils';
import { escolherTurnoInicial, resolverTurnoNaData, turnoVizinho } from './mobileShiftUtils';

const TURNOS: ShiftConfig[] = [
  { id: 'DIA', name: 'DIA', startTime: '07:00', duration: 12 },
  { id: 'NOITE', name: 'NOITE', startTime: '19:00', duration: 12 },
];

function ciclo(over: Partial<ShiftCycle> = {}): ShiftCycle {
  return {
    id: 'cycle1',
    sectorId: 's1',
    baseDate: '2026-09-05',
    cycleLength: 2,
    matrix: { 0: { DIA: 'G5', NOITE: 'G1' }, 1: { DIA: 'G2', NOITE: 'G3' } },
    reinforcementMatrix: {},
    hasReinforcement: false,
    groups: [],
    shiftsConfig: TURNOS,
    effectiveFrom: '2026-01-01',
    ...over,
  };
}

const CICLOS = [ciclo()];
const dia = (s: string) => new Date(`${s}T00:00:00`);
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

describe('escolherTurnoInicial', () => {
  it('abre no turno em andamento', () => {
    const janelas = getActiveShiftWindows(CICLOS, new Date('2026-09-27T20:00:00'));
    expect(escolherTurnoInicial(TURNOS, janelas, '2026-09-27')).toBe('NOITE');
  });

  it('o turno da noite depois da meia-noite pertence ao dia em que começou', () => {
    const janelas = getActiveShiftWindows(CICLOS, new Date('2026-09-28T02:00:00'));
    expect(escolherTurnoInicial(TURNOS, janelas, '2026-09-27')).toBe('NOITE');
    // Olhando o dia 28 às 2h, nenhum turno DO DIA 28 começou: abre no primeiro.
    expect(escolherTurnoInicial(TURNOS, janelas, '2026-09-28')).toBe('DIA');
  });

  it('sem turno em andamento na data, o primeiro', () => {
    const janelas = getActiveShiftWindows(CICLOS, new Date('2026-09-27T10:00:00'));
    expect(escolherTurnoInicial(TURNOS, janelas, '2026-09-30')).toBe('DIA');
  });

  it('sem turnos, null', () => {
    expect(escolherTurnoInicial([], [], '2026-09-27')).toBeNull();
  });
});

describe('resolverTurnoNaData', () => {
  it('mantém o turno escolhido', () => {
    expect(resolverTurnoNaData(TURNOS, 'NOITE')?.id).toBe('NOITE');
  });

  it('turno que não existe na data cai no primeiro', () => {
    expect(resolverTurnoNaData(TURNOS, 'TARDE')?.id).toBe('DIA');
    expect(resolverTurnoNaData(TURNOS, null)?.id).toBe('DIA');
  });
});

describe('turnoVizinho', () => {
  it('dia → noite no mesmo dia', () => {
    const r = turnoVizinho(dia('2026-09-27'), 'DIA', 1, CICLOS);
    expect([iso(r.data), r.shiftId]).toEqual(['2026-09-27', 'NOITE']);
  });

  it('noite → dia do dia seguinte', () => {
    const r = turnoVizinho(dia('2026-09-27'), 'NOITE', 1, CICLOS);
    expect([iso(r.data), r.shiftId]).toEqual(['2026-09-28', 'DIA']);
  });

  it('voltando do dia cai na noite do dia anterior', () => {
    const r = turnoVizinho(dia('2026-09-27'), 'DIA', -1, CICLOS);
    expect([iso(r.data), r.shiftId]).toEqual(['2026-09-26', 'NOITE']);
  });

  it('respeita a virada de versão do ciclo', () => {
    const tresTurnos: ShiftConfig[] = [
      { id: 'A', name: 'A', startTime: '06:00', duration: 8 },
      { id: 'B', name: 'B', startTime: '14:00', duration: 8 },
      { id: 'C', name: 'C', startTime: '22:00', duration: 8 },
    ];
    const ciclos = [
      ciclo({ effectiveUntil: '2026-10-01' }),
      ciclo({ id: 'cycle2', effectiveFrom: '2026-10-01', shiftsConfig: tresTurnos }),
    ];
    const ida = turnoVizinho(dia('2026-09-30'), 'NOITE', 1, ciclos);
    expect([iso(ida.data), ida.shiftId]).toEqual(['2026-10-01', 'A']);
    const volta = turnoVizinho(dia('2026-10-01'), 'A', -1, ciclos);
    expect([iso(volta.data), volta.shiftId]).toEqual(['2026-09-30', 'NOITE']);
  });
});
