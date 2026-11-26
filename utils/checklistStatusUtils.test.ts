import { describe, it, expect } from 'vitest';
import { getAssetInspectionStatus, needsInspection } from './checklistStatusUtils';

const NOW = new Date('2026-09-03T10:00:00');

/** Data ISO de `dias` atrás em relação a NOW. */
function diasAtras(dias: number): string {
  return new Date(NOW.getTime() - dias * 24 * 60 * 60 * 1000).toISOString();
}

describe('getAssetInspectionStatus', () => {
  const modelo = { frequencyDays: 30, lockoutDays: 7 };

  it('trata ativo sem modelo como desconhecido', () => {
    expect(getAssetInspectionStatus({}, NOW)).toBe('UNKNOWN');
  });

  it('trata ativo nunca inspecionado como pendente', () => {
    expect(getAssetInspectionStatus(modelo, NOW)).toBe('PENDING');
  });

  it('fica em dia dentro do bloqueio', () => {
    expect(
      getAssetInspectionStatus({ ...modelo, lastInspectionAt: diasAtras(3) }, NOW)
    ).toBe('OK');
  });

  it('vira pendente ao passar do bloqueio', () => {
    expect(
      getAssetInspectionStatus({ ...modelo, lastInspectionAt: diasAtras(10) }, NOW)
    ).toBe('PENDING');
  });

  it('vira atrasado ao passar da periodicidade', () => {
    expect(
      getAssetInspectionStatus({ ...modelo, lastInspectionAt: diasAtras(31) }, NOW)
    ).toBe('OVERDUE');
  });

  it('marca falha quando a última inspeção deixou item em aberto', () => {
    expect(
      getAssetInspectionStatus(
        {
          ...modelo,
          lastInspectionAt: diasAtras(10),
          lastInspectionOk: false,
          lastInspectionChecks: [{ status: 'ABRIR NOTA' }],
        },
        NOW
      )
    ).toBe('FAIL');
  });

  it('não marca falha quando a inspeção com problema não deixou item em aberto', () => {
    expect(
      getAssetInspectionStatus(
        {
          ...modelo,
          lastInspectionAt: diasAtras(10),
          lastInspectionOk: false,
          lastInspectionChecks: [{ status: 'RESOLVIDO' }],
        },
        NOW
      )
    ).toBe('PENDING');
  });

  it('reinspeção solicitada depois da última inspeção reabre a pendência', () => {
    expect(
      getAssetInspectionStatus(
        { ...modelo, lastInspectionAt: diasAtras(3), reinspectionRequestedAt: diasAtras(1) },
        NOW
      )
    ).toBe('PENDING');
  });

  it('reinspeção anterior à última inspeção não reabre nada', () => {
    expect(
      getAssetInspectionStatus(
        { ...modelo, lastInspectionAt: diasAtras(1), reinspectionRequestedAt: diasAtras(3) },
        NOW
      )
    ).toBe('OK');
  });

  it('bloqueio zero deixa o ativo pendente já no dia seguinte', () => {
    expect(
      getAssetInspectionStatus(
        { frequencyDays: 30, lockoutDays: 0, lastInspectionAt: diasAtras(1) },
        NOW
      )
    ).toBe('PENDING');
  });
});

describe('needsInspection', () => {
  it('conta pendente, atrasado e falha', () => {
    expect(needsInspection('PENDING')).toBe(true);
    expect(needsInspection('OVERDUE')).toBe(true);
    expect(needsInspection('FAIL')).toBe(true);
  });

  it('não conta em dia nem sem modelo', () => {
    expect(needsInspection('OK')).toBe(false);
    expect(needsInspection('UNKNOWN')).toBe(false);
  });
});
