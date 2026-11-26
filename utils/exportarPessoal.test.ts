import { describe, it, expect } from 'vitest';
import { construirSnapshotPessoal, DadosExport } from './exportarPessoal';
import { Employee, ProficiencyAssessment } from '../types';

const emp = (over: Partial<Employee> = {}): Employee => ({
  id: 'e1', sectorId: 's1', name: 'ALFA', shortName: 'ALFA', key: 'A1', matricula: '001',
  status: 'ACTIVE', isSupport: false,
  history: {
    absences: [], swaps: [], reinforcements: [],
    records: [{ id: 'r1', sectorId: 's1', type: 'PHTT', startDate: '2026-11-01', endDate: '2026-12-01', value: 'G3', details: '{"x":1}', createdAt: '2026-11-01T00:00:00Z' }],
  },
  ...over,
});

const base = (over: Partial<DadosExport> = {}): DadosExport => ({
  setor: { id: 's1', name: 'DC' },
  employees: [emp()],
  papeis: { e1: 'ADMINISTRADOR' },
  proficiencia: null,
  allocations: [],
  configTables: { general_settings: [{ id: 'g1', sector_id: 's1', foo: 1 }], shift_cycles: [{ id: 'c1' }] },
  extraHolidays: [{ day: 20, month: 11, name: 'Consciência Negra' }],
  ...over,
});

describe('construirSnapshotPessoal', () => {
  it('leva configTables cruas, extraHolidays e general_settings do próprio configTables', () => {
    const snap = construirSnapshotPessoal(base()) as any;
    expect(snap.formato).toBe('gp-pessoal/v1');
    expect(snap.configTables.shift_cycles).toHaveLength(1);
    expect(snap.general_settings).toMatchObject({ id: 'g1', foo: 1 });
    expect(snap.extraHolidays[0].name).toBe('Consciência Negra');
  });

  it('converte empregado para snake_case com registros aninhados e details como objeto', () => {
    const snap = construirSnapshotPessoal(base()) as any;
    const e = snap.employees[0];
    expect(e.short_name).toBe('ALFA');
    expect(e.is_support).toBe(false);
    expect(e.role).toBe('ADMINISTRADOR');
    expect(e.employee_records[0].start_date).toBe('2026-11-01');
    expect(e.employee_records[0].details).toEqual({ x: 1 });
  });

  it('achata proficiência e instrutores e ignora avaliações automáticas', () => {
    const av = (over: Partial<ProficiencyAssessment>): ProficiencyAssessment => ({
      id: 'a1', employeeId: 'e1', sectorId: 's1', stationName: 'POSTO', level: 'VS',
      effectiveDate: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', ...over,
    });
    const snap = construirSnapshotPessoal(base({
      proficiencia: {
        porEmpregado: new Map([['e1', [av({ id: 'a1' }), av({ id: 'a2', automatica: true })]]]),
        instrutores: new Map([['e1', { since: '2025-01-01' }]]),
      },
    })) as any;
    expect(snap.proficiency).toHaveLength(1);
    expect(snap.instructors[0].employee_id).toBe('e1');
  });

  it('passa as alocações cruas adiante', () => {
    const snap = construirSnapshotPessoal(base({
      allocations: [{ id: 'al1', sector_id: 's1', date: '2026-11-10', shift_name: 'T1', station_id: 'P1', employee_id: 'e1', status: 'NORMAL' }],
    })) as any;
    expect(snap.allocations[0]).toMatchObject({ id: 'al1', date: '2026-11-10', employee_id: 'e1', status: 'NORMAL' });
  });
});
