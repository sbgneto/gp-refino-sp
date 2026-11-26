import { describe, it, expect } from 'vitest';
import { planejarReconciliacao, resumoDoPlano, registrosDoSnapshot } from './reconciliarPessoal';

describe('planejarReconciliacao', () => {
  const snap = {
    allocations: [{ id: 'a1', date: '2026-11-10' }, { id: 'a2', date: '2026-11-20' }], // intervalo 10→20
    employees: [
      { employee_records: [{ id: 'r1' }, { id: 'r2' }] },
      { employee_records: [{ id: 'r3' }] },
    ],
    proficiency: [{ id: 'p1' }],
  };

  it('achata os registros dos empregados', () => {
    expect(registrosDoSnapshot(snap).map(r => r.id)).toEqual(['r1', 'r2', 'r3']);
  });

  it('remove alocação só DENTRO do intervalo do offline; fora nunca é tocada', () => {
    const plano = planejarReconciliacao(snap, {
      daily_allocations: [
        { id: 'a1', date: '2026-11-10' },
        { id: 'a3', date: '2026-11-15' }, // dentro do intervalo, não veio no offline → apagar
        { id: 'a9', date: '2026-12-01' }, // FORA do intervalo → preservar
      ],
      employee_records: ['r1', 'r9'],       // r9 só no online → apagar
      employee_proficiency_assessments: ['p1', 'p2'], // append-only: não apaga
    });
    expect(plano.daily_allocations.deleteIds).toEqual(['a3']); // a9 preservada
    expect(plano.employee_records.deleteIds).toEqual(['r9']);
    expect(plano.employee_proficiency_assessments.deleteIds).toEqual([]);
  });

  it('resumo conta upserts e deletes', () => {
    const plano = planejarReconciliacao(snap, {
      daily_allocations: [{ id: 'a3', date: '2026-11-12' }], employee_records: [], employee_proficiency_assessments: [],
    });
    const r = resumoDoPlano(plano);
    expect(r.daily_allocations).toEqual({ upserts: 2, deletes: 1 });
    expect(r.employee_records).toEqual({ upserts: 3, deletes: 0 });
  });
});
