/**
 * Regras de "o alerta desta rota vale agora?" — usadas pelo popup no app.
 *
 * ⚠️ A Edge Function `send-route-notifications` replica a janela de turno em
 * Deno (lá com offset fixo do Brasil, porque o servidor roda em UTC). Se a
 * regra mudar aqui, mudar lá junto.
 */

import { ChecklistRoute, ShiftConfig, ShiftCycle } from '../types';
import { toLocalISOString } from './dateUtils';
import { getShiftCycleAt } from './shiftConfigUtils';
import { calculateShiftGroup } from './scheduleUtils';

/** Um turno em andamento no instante consultado. */
export interface ActiveShiftWindow {
  shift: ShiftConfig;
  /** Data de INÍCIO do turno (YYYY-MM-DD). Um turno da noite começa no dia anterior. */
  date: string;
  /** `getDay()` da data de início — é ela que o agendamento compara. */
  dayOfWeek: number;
  /**
   * Grupo escalado neste turno nesta data, pela matriz do ciclo (`G1`..`G5`).
   * É ele que decide de quem é a rota: sábado de dia é do G5, então só rota do
   * G5 alerta naquele sábado. `'-'`/`'??'` quando o ciclo não responde.
   */
  groupOnDuty: string;
  start: Date;
  end: Date;
}

/** "HH:mm" ou "HH:mm:ss" -> minutos desde a meia-noite. `null` se inválido. */
function parseStartTime(startTime?: string): number | null {
  if (!startTime) return null;
  const [h, m] = startTime.split(':');
  const hours = Number(h);
  const minutes = Number(m ?? 0);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  return hours * 60 + minutes;
}

/**
 * Turnos em andamento no instante `now`, com o grupo escalado em cada um.
 *
 * Olha ontem e hoje porque o turno da noite atravessa a meia-noite: quem entrou
 * às 19h de sábado ainda está no turno de SÁBADO à 1h de domingo, e é o sábado
 * que o agendamento tem de comparar.
 *
 * Recebe os ciclos, e não uma lista de turnos, porque a versão vigente é
 * resolvida por data: numa virada de ciclo, o turno que começou ontem tem de
 * ser lido pelo ciclo de ontem.
 */
export function getActiveShiftWindows(
  cycles: ShiftCycle[] | undefined,
  now: Date = new Date()
): ActiveShiftWindow[] {
  if (!cycles?.length) return [];

  const windows: ActiveShiftWindow[] = [];

  for (const offsetDays of [-1, 0]) {
    const day = new Date(now);
    day.setDate(day.getDate() + offsetDays);
    day.setHours(0, 0, 0, 0);
    const dateStr = toLocalISOString(day);

    const cycle = getShiftCycleAt(cycles, dateStr);
    for (const shift of cycle?.shiftsConfig || []) {
      const startMinutes = parseStartTime(shift.startTime);
      if (startMinutes === null) continue;

      const start = new Date(day);
      start.setMinutes(startMinutes);

      // Sem duração o turno vira uma janela de 12h — o padrão da operação —
      // em vez de sumir do alerta.
      const durationHours = Number(shift.duration) > 0 ? Number(shift.duration) : 12;
      const end = new Date(start.getTime() + durationHours * 60 * 60 * 1000);

      if (now >= start && now < end) {
        windows.push({
          shift,
          date: dateStr,
          dayOfWeek: day.getDay(),
          // `false` = matriz normal, não a de reforço: a rota é do grupo
          // titular do turno.
          groupOnDuty: calculateShiftGroup(day, shift.id || shift.name, false, cycles),
          start,
          end,
        });
      }
    }
  }

  return windows;
}

/** O turno está entre os agendados para esta rota? Compara por id e por nome. */
export function routeCoversShift(route: ChecklistRoute, shift: ShiftConfig): boolean {
  const ids = route.notifyShiftIds || [];
  return ids.includes(shift.id) || ids.includes(shift.name);
}

/**
 * A rota tem alerta agendado para este turno, neste dia da semana — E é do grupo
 * que está escalado nele?
 *
 * A checagem de grupo é o que faz o alerta ser "do G5 no sábado de dia": sem
 * ela, as rotas de todos os grupos alertariam para quem estivesse no posto,
 * independentemente de quem é o dono da rota naquele turno.
 */
export function isRouteScheduledFor(route: ChecklistRoute, window: ActiveShiftWindow): boolean {
  if (!route.notifyEnabled) return false;
  if (!(route.notifyDaysOfWeek || []).includes(window.dayOfWeek)) return false;
  if (route.group !== window.groupOnDuty) return false;
  return routeCoversShift(route, window.shift);
}

/** Uma ocorrência futura do alerta: dia em que a rota realmente vai disparar. */
export interface RouteAlertOccurrence {
  /** YYYY-MM-DD */
  date: string;
  shiftName: string;
}

/** O mínimo que define um agendamento — serve para o rascunho ainda não salvo do modal. */
export type RouteScheduleDraft = Pick<
  ChecklistRoute,
  'group' | 'notifyDaysOfWeek' | 'notifyShiftIds'
>;

/**
 * Próximas datas em que o alerta desta rota vai realmente disparar.
 *
 * O agendamento por si só não responde isso: um sábado só serve à rota do G5 se
 * for um sábado em que o G5 está no turno escolhido, e o ciclo raramente fecha
 * em múltiplos de 7 dias. Sem esta prévia, quem configura não tem como saber se
 * escolheu uma combinação que acontece uma vez por mês ou nunca.
 */
export function getNextRouteAlertOccurrences(
  draft: RouteScheduleDraft,
  cycles: ShiftCycle[] | undefined,
  from: Date = new Date(),
  limit = 3,
  horizonDays = 180
): RouteAlertOccurrence[] {
  const days = draft.notifyDaysOfWeek || [];
  const shiftIds = draft.notifyShiftIds || [];
  if (!cycles?.length || !days.length || !shiftIds.length) return [];

  const occurrences: RouteAlertOccurrence[] = [];
  const cursor = new Date(from);
  cursor.setHours(0, 0, 0, 0);

  for (let i = 0; i < horizonDays && occurrences.length < limit; i++) {
    if (i > 0) cursor.setDate(cursor.getDate() + 1);
    if (!days.includes(cursor.getDay())) continue;

    const cycle = getShiftCycleAt(cycles, toLocalISOString(cursor));
    for (const shift of cycle?.shiftsConfig || []) {
      if (!shiftIds.includes(shift.id) && !shiftIds.includes(shift.name)) continue;
      if (calculateShiftGroup(cursor, shift.id || shift.name, false, cycles) !== draft.group) continue;

      occurrences.push({ date: toLocalISOString(cursor), shiftName: shift.name });
      if (occurrences.length >= limit) break;
    }
  }

  return occurrences;
}

/** Rótulos curtos dos dias, na ordem de `getDay()`. */
export const WEEKDAY_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

/** Resumo legível do agendamento, para a lista de rotas. */
export function describeRouteSchedule(route: ChecklistRoute): string | null {
  if (!route.notifyEnabled) return null;
  const days = (route.notifyDaysOfWeek || []).slice().sort((a, b) => a - b);
  const shifts = route.notifyShiftIds || [];
  if (!days.length || !shifts.length) return null;
  return `${days.map(d => WEEKDAY_LABELS[d] ?? '?').join(', ')} · ${shifts.join(', ')}`;
}
