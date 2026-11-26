/**
 * Utilitários para gerenciar configurações de ciclo de turno.
 * 
 * Conceito simplificado:
 * - ShiftCycle contém grupos e turnos embutidos (não são mais tabelas separadas)
 * - Cada ShiftCycle tem effectiveFrom/effectiveUntil para versionamento
 * - Para qualquer data, buscamos o ciclo vigente naquela data
 */

import { ShiftCycle } from '../types';
import { toLocalISOString } from './dateUtils';

/**
 * Encontra a versão vigente de ShiftCycle para uma data específica.
 * @param cycles - Todas as versões de shift_cycles para o setor
 * @param date - Data para a qual buscar a versão vigente
 * @returns A versão vigente, ou undefined se não houver nenhuma
 *
 * ⚠️ Replicada em Deno como `getCycleAt`, em
 * supabase/functions/send-shift-notifications/index.ts (lembrete de turno) e
 * supabase/functions/escala-ics/ics.ts (calendário .ics). Mudou aqui, muda lá —
 * senão o lembrete e o calendário usam o horário da versão errada do ciclo.
 * Par 10 em .claude/agents/referencias/replicas.md.
 */
export const getShiftCycleAt = (
  cycles: ShiftCycle[],
  date: string | Date
): ShiftCycle | undefined => {
  const dateStr = typeof date === 'string' ? date : toLocalISOString(date);

  // Ordena por data de início DECRESCENTE para pegar a versão mais recente primeiro
  // em caso de sobreposição acidental (ex: effectiveUntil de um é o effectiveFrom do outro)
  const sortedCycles = [...cycles].sort(
    (a, b) => (b.effectiveFrom || '').localeCompare(a.effectiveFrom || '')
  );

  return sortedCycles.find(
    cycle =>
      (cycle.effectiveFrom || '1970-01-01') <= dateStr &&
      (!cycle.effectiveUntil || cycle.effectiveUntil >= dateStr)
  );
};

/**
 * Encontra a versão vigente de ShiftCycle na data de hoje (agora).
 * Conveniência para usar quando não há data específica.
 */
export const getCurrentShiftCycle = (
  cycles: ShiftCycle[]
): ShiftCycle | undefined => {
  return getShiftCycleAt(cycles, toLocalISOString(new Date()));
};
