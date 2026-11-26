import React, { useMemo, useState } from 'react';
import { Route, Box, X, ChevronRight, ShieldCheck } from 'lucide-react';
import { DailyAllocation, UserRole } from '../types';
import { useRouteInspectionAlerts, RouteInspectionAlert as Alert } from '../hooks/useRouteInspectionAlerts';

/**
 * Popup do alerta de rota de inspeção.
 *
 * Aparece por cima de qualquer tela do setor, no turno e no dia agendados para
 * a rota, para quem está alocado no posto dela — e para supervisor e acima, que
 * acompanham sem estar no posto. Só aparece com ativo pendente: o número no
 * texto é a mesma contagem que decide se o alerta existe.
 *
 * O gancho fica AQUI, e não no App: ele tem um tique de um minuto para
 * reavaliar a janela de turno, e no App esse tique re-renderizaria a árvore
 * inteira a cada minuto — inclusive a Escala Diária, o caminho quente.
 */

/** Chave de dispensa: por rota, dia e turno. Dispensou hoje, volta na próxima ocorrência. */
function dismissKey(alert: Alert): string {
  return `route_alert_dismissed:${alert.route.id}:${alert.date}:${alert.shiftName}`;
}

function readDismissed(): Set<string> {
  try {
    const raw = localStorage.getItem('route_alert_dismissed');
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function persistDismissed(keys: Set<string>) {
  try {
    // Guarda só as 40 últimas: a chave inclui a data e cresceria para sempre.
    localStorage.setItem('route_alert_dismissed', JSON.stringify([...keys].slice(-40)));
  } catch {
    /* localStorage indisponível (modo privado) — a dispensa vale só nesta sessão */
  }
}

interface Props {
  sectorId?: string;
  employeeId?: string;
  role?: UserRole;
  allocations?: DailyAllocation[];
  /** Leva o usuário para a tela de inspeção com a rota já selecionada. */
  onOpenRoute: (routeId: string) => void;
}

const RouteInspectionAlert: React.FC<Props> = ({ sectorId, employeeId, role, allocations, onOpenRoute }) => {
  const [dismissed, setDismissed] = useState<Set<string>>(readDismissed);

  const { alerts } = useRouteInspectionAlerts({ sectorId, employeeId, role, allocations });

  const visible = useMemo(
    () => alerts.filter(a => !dismissed.has(dismissKey(a))),
    [alerts, dismissed]
  );

  if (!visible.length) return null;

  const dismissAll = () => {
    const next = new Set(dismissed);
    visible.forEach(a => next.add(dismissKey(a)));
    persistDismissed(next);
    setDismissed(next);
  };

  const open = (alert: Alert) => {
    const next = new Set(dismissed);
    next.add(dismissKey(alert));
    persistDismissed(next);
    setDismissed(next);
    onOpenRoute(alert.route.id);
  };

  const totalPending = visible.reduce((sum, a) => sum + a.pendingCount, 0);
  const onlyAsSupervisor = visible.every(a => a.asSupervisor);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="route-alert-title"
      className="fixed inset-0 h-viewport z-[200] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm p-4 print:hidden"
    >
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[85vh] flex flex-col animate-in slide-in-from-bottom-4 duration-200">
        <div className="flex items-start gap-3 p-5 border-b border-slate-100">
          <div className="w-10 h-10 rounded-xl bg-amber-100 flex items-center justify-center flex-shrink-0">
            <Route size={20} className="text-amber-600" />
          </div>
          <div className="flex-1 min-w-0">
            <h2 id="route-alert-title" className="font-bold text-slate-800 leading-tight">
              {visible.length > 1 ? 'Rotas de inspeção pendentes' : 'Rota de inspeção pendente'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {totalPending} ativo{totalPending !== 1 ? 's' : ''} aguardando inspeção neste turno.
            </p>
          </div>
          <button
            onClick={dismissAll}
            aria-label="Fechar alerta"
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 flex-shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {onlyAsSupervisor && (
          <div className="flex items-center gap-2 px-5 py-2.5 bg-slate-50 border-b border-slate-100">
            <ShieldCheck size={13} className="text-slate-400 flex-shrink-0" />
            <p className="text-[11px] text-slate-500">
              Você está vendo este aviso como supervisão — a execução é do grupo escalado no turno.
            </p>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {visible.map(alert => (
            <button
              key={`${alert.route.id}:${alert.date}:${alert.shiftName}`}
              onClick={() => open(alert)}
              className="w-full text-left flex items-center gap-3 p-3 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50/50 transition-colors"
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-slate-800 text-sm">{alert.route.name}</span>
                  <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded-full">
                    {alert.route.group}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                  {alert.stationName ? `Posto ${alert.stationName}` : 'Setor (sem posto definido)'} · Turno {alert.shiftName} · Grupo {alert.route.group}
                </p>
                <p className="text-xs font-bold text-amber-600 mt-1 flex items-center gap-1">
                  <Box size={12} />
                  {alert.pendingCount} ativo{alert.pendingCount !== 1 ? 's' : ''} pendente{alert.pendingCount !== 1 ? 's' : ''}
                </p>
              </div>
              <ChevronRight size={16} className="text-slate-400 flex-shrink-0" />
            </button>
          ))}
        </div>

        <div className="p-4 border-t border-slate-100 flex gap-3">
          <button
            onClick={dismissAll}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-sm font-semibold hover:bg-slate-50"
          >
            Depois
          </button>
          <button
            onClick={() => open(visible[0])}
            className="flex-1 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition-colors"
          >
            Inspecionar agora
          </button>
        </div>
      </div>
    </div>
  );
};

export default RouteInspectionAlert;
