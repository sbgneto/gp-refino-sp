/**
 * Escala Diária no celular: um turno por vez.
 *
 * No modo de 1 dia a grade mostrava todos os turnos lado a lado, cada um com
 * ~90 px, e o segundo saía da tela. Estas funções decidem QUAL turno aparece e
 * para onde o deslize leva — a ordem é a do tempo: dia → noite → dia seguinte.
 */

import { ShiftConfig, ShiftCycle } from '../types';
import { toLocalISOString } from './dateUtils';
import { getShiftCycleAt } from './shiftConfigUtils';
import { ActiveShiftWindow } from './routeAlertUtils';

export const idDoTurno = (shift: ShiftConfig): string => shift.id || shift.name;

/**
 * O turno a mostrar ao abrir a data. Se um dos turnos da data está em
 * andamento, é ele — o turno da noite que começou ontem pertence a ONTEM
 * (`janela.date` é a data de início). Senão, o primeiro.
 */
export function escolherTurnoInicial(
  shifts: ShiftConfig[],
  janelasAtivas: ActiveShiftWindow[],
  dataStr: string
): string | null {
  if (!shifts.length) return null;
  const ids = new Set(shifts.map(idDoTurno));
  const ativa = janelasAtivas.find(j => j.date === dataStr && ids.has(idDoTurno(j.shift)));
  return ativa ? idDoTurno(ativa.shift) : idDoTurno(shifts[0]);
}

/**
 * Mantém o turno escolhido quando a data muda. Numa virada de ciclo o turno
 * pode não existir na data nova: aí cai no primeiro, em vez de a grade ficar
 * sem coluna nenhuma.
 */
export function resolverTurnoNaData(shifts: ShiftConfig[], turnoPreferidoId: string | null): ShiftConfig | null {
  if (!shifts.length) return null;
  if (turnoPreferidoId) {
    const achado = shifts.find(s => idDoTurno(s) === turnoPreferidoId);
    if (achado) return achado;
  }
  return shifts[0];
}

/**
 * O turno vizinho na ordem do tempo. Do último turno do dia vai para o
 * primeiro do dia seguinte (e o contrário ao voltar). O ciclo de cada data é
 * resolvido pela vigência, então a virada de versão é respeitada.
 */
export function turnoVizinho(
  data: Date,
  shiftId: string | null,
  direcao: 1 | -1,
  shiftCycles: ShiftCycle[]
): { data: Date; shiftId: string | null } {
  const shiftsDe = (d: Date) => getShiftCycleAt(shiftCycles, toLocalISOString(d))?.shiftsConfig || [];

  const atuais = shiftsDe(data);
  const atual = resolverTurnoNaData(atuais, shiftId);
  const idx = atual ? atuais.indexOf(atual) : -1;
  const alvoIdx = idx + direcao;

  if (idx >= 0 && alvoIdx >= 0 && alvoIdx < atuais.length) {
    return { data: new Date(data), shiftId: idDoTurno(atuais[alvoIdx]) };
  }

  const outroDia = new Date(data);
  outroDia.setDate(outroDia.getDate() + direcao);
  const doOutroDia = shiftsDe(outroDia);
  if (!doOutroDia.length) return { data: outroDia, shiftId };
  const alvo = direcao === 1 ? doOutroDia[0] : doOutroDia[doOutroDia.length - 1];
  return { data: outroDia, shiftId: idDoTurno(alvo) };
}
