import { useMemo, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { ChecklistRoute, DailyAllocation, UserRole } from '../types';
import { CHECKLISTS_QUERY_KEY } from './useChecklists';
import { useChecklistRoutes } from './useChecklistRoutes';
import { useShiftCycles } from './useShiftCycles';
import { useWorkStations } from './useWorkStations';
import { isRoleSuperiorOrEqual } from '../utils/permissions';
import {
  ActiveShiftWindow,
  getActiveShiftWindows,
  isRouteScheduledFor,
} from '../utils/routeAlertUtils';
import { getAssetInspectionStatus, needsInspection } from '../utils/checklistStatusUtils';

/** Status de alocação que significam "a pessoa está trabalhando". */
const WORKING_STATUSES = ['NORMAL', 'EXTRA', 'PERMUTA'];

/** De quanto em quanto tempo o gancho reavalia a janela de turno. */
const TICK_MS = 60_000;

export interface RouteInspectionAlert {
  route: ChecklistRoute;
  /** Ativos da rota que precisam de inspeção agora. Sempre > 0 (zero não alerta). */
  pendingCount: number;
  stationName?: string;
  shiftName: string;
  /** Data de início do turno — parte da chave de dispensa do popup. */
  date: string;
  /** `true` quando o usuário caiu no alerta por ser supervisor, não por estar no posto. */
  asSupervisor: boolean;
}

interface Params {
  sectorId?: string;
  /** Empregado vinculado ao usuário logado. Ausente = só entra pelo caminho de supervisor. */
  employeeId?: string;
  role?: UserRole;
  /** Alocações do setor (já em cache no App) — evita uma consulta a mais. */
  allocations?: DailyAllocation[];
  enabled?: boolean;
}

/** Lê uma consulta inteira em páginas — o PostgREST corta em 1000 linhas sem avisar. */
async function readAllPages<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const PAGE = 1000;
  const MAX_PAGES = 5;
  const rows: T[] = [];
  let from = 0;

  for (let i = 0; i < MAX_PAGES; i++) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const batch = data || [];
    rows.push(...batch);
    if (batch.length === 0) break;
    // Avança pelo que veio: se o teto do projeto for menor que PAGE, a página
    // volta curta e avançar por PAGE pularia linhas.
    from += batch.length;
  }
  return rows;
}

/**
 * Alertas de rota de inspeção válidos AGORA para o usuário logado.
 *
 * Um alerta existe quando, ao mesmo tempo:
 *  - a rota tem agendamento ligado para este dia da semana e este turno;
 *  - o turno está em andamento;
 *  - o usuário está no alvo — o empregado dele está alocado no posto da rota
 *    (ou no setor, se a rota não tem posto), ou ele é supervisor ou acima;
 *  - a rota tem pelo menos um ativo pendente. Sem pendência não há alerta,
 *    por isso a contagem entra na condição e não só no texto.
 *
 * A contagem de pendentes só é buscada depois que as três primeiras condições
 * passam: fora do dia/turno agendado o gancho não consulta nada além das rotas
 * do setor, que já estão em cache.
 */
export function useRouteInspectionAlerts({
  sectorId,
  employeeId,
  role,
  allocations,
  enabled = true,
}: Params) {
  // A janela de turno muda com o relógio, não com os dados. Sem este tique o
  // popup só apareceria se a pessoa recarregasse a página depois da virada.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setNow(new Date()), TICK_MS);
    return () => clearInterval(timer);
  }, [enabled]);

  const { routes } = useChecklistRoutes(enabled ? sectorId : undefined);
  const { data: shiftCycles = [] } = useShiftCycles(enabled ? sectorId : undefined);
  const { data: stationsData } = useWorkStations(enabled ? sectorId : undefined);

  const isSupervisor = !!role && isRoleSuperiorOrEqual(role, UserRole.SUPERVISOR);

  /** Rotas agendadas para um turno em andamento e cujo alvo inclui este usuário. */
  const candidates = useMemo(() => {
    if (!enabled || !sectorId || !routes.length) return [];

    const scheduled = routes.filter(r => r.notifyEnabled);
    if (!scheduled.length) return [];

    const result: Array<{ route: ChecklistRoute; window: ActiveShiftWindow; asSupervisor: boolean }> = [];

    // Cada janela resolve o ciclo pela própria data de início — um turno da
    // noite que começou ontem é lido pelo ciclo de ontem — e já traz o grupo
    // escalado nela.
    const windows = getActiveShiftWindows(shiftCycles, now);

    for (const window of windows) {
      for (const route of scheduled) {
        // Filtra dia, turno E grupo: no sábado de dia quem está escalado é o
        // G5, então só as rotas do G5 alertam naquele turno.
        if (!isRouteScheduledFor(route, window)) continue;

        // Está trabalhando no posto da rota (ou no setor, se a rota não tem posto)?
        const working = !!employeeId && (allocations || []).some(a =>
          a.employeeId === employeeId &&
          a.date === window.date &&
          a.shiftId === window.shift.name &&
          WORKING_STATUSES.includes(a.status) &&
          (!route.workstationId || a.stationId === route.workstationId)
        );

        if (!working && !isSupervisor) continue;
        result.push({ route, window, asSupervisor: !working });
      }
    }
    return result;
  }, [enabled, sectorId, routes, shiftCycles, allocations, employeeId, isSupervisor, now]);

  const candidateRouteIds = useMemo(
    () => [...new Set(candidates.map(c => c.route.id))].sort(),
    [candidates]
  );

  // A contagem muda ao longo do turno (alguém inspeciona, o pendente cai), mas
  // não a cada minuto: a chave usa só a data das janelas, não `now`.
  const windowKey = useMemo(
    () => [...new Set(candidates.map(c => `${c.window.date}:${c.window.shift.name}`))].sort().join('|'),
    [candidates]
  );

  const pendingQuery = useQuery({
    queryKey: [...CHECKLISTS_QUERY_KEY, sectorId, 'route-alerts', candidateRouteIds.join(','), windowKey],
    enabled: !!sectorId && candidateRouteIds.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<Record<string, number>> => {
      const [templatesRes, assetsRes] = await Promise.all([
        supabase.from('checklists').select('id, config').eq('sector_id', sectorId!),
        supabase
          .from('checklist_assets')
          .select('id, checklist_id, route_id, detalhes_valores')
          .eq('sector_id', sectorId!)
          .in('route_id', candidateRouteIds)
          .eq('ativo', true),
      ]);
      if (templatesRes.error) throw templatesRes.error;
      if (assetsRes.error) throw assetsRes.error;

      const assets = assetsRes.data || [];
      if (!assets.length) return {};

      const configById = new Map<string, { frequency_days?: number; lockout_days?: number }>(
        (templatesRes.data || []).map(t => [t.id as string, (t.config || {}) as { frequency_days?: number; lockout_days?: number }])
      );

      // A inspeção só interessa dentro da maior periodicidade em jogo: mais
      // velha que isso o ativo já está atrasado de qualquer forma, e o corte
      // derruba a consulta de milhares de linhas para dezenas.
      const maxFrequency = assets.reduce((max, a) => {
        const freq = Number(configById.get(a.checklist_id as string)?.frequency_days ?? 0);
        return Math.max(max, Number.isFinite(freq) ? freq : 0);
      }, 0) || 30;

      const cutoff = new Date(now.getTime() - maxFrequency * 24 * 60 * 60 * 1000);
      const assetIds = assets.map(a => a.id as string);

      const inspections = await readAllPages<{
        asset_id: string;
        data_inspecao: string;
        status_geral: boolean | null;
        checks_respostas: Array<{ status?: string }> | null;
        outro_defeito: string | null;
      }>((from, to) =>
        supabase
          .from('checklist_inspections')
          .select('asset_id, data_inspecao, status_geral, checks_respostas, outro_defeito')
          .eq('sector_id', sectorId!)
          .in('asset_id', assetIds)
          .gte('data_inspecao', cutoff.toISOString())
          .order('data_inspecao', { ascending: false })
          .range(from, to) as never
      );

      // Ordenado do mais novo para o mais velho: a primeira ocorrência de cada
      // ativo é a última inspeção dele.
      const latestByAsset = new Map<string, typeof inspections[number]>();
      for (const insp of inspections) {
        if (!latestByAsset.has(insp.asset_id)) latestByAsset.set(insp.asset_id, insp);
      }

      const counts: Record<string, number> = {};
      for (const asset of assets) {
        const config = configById.get(asset.checklist_id as string);
        if (!config) continue; // ativo sem modelo: a tela não sabe cobrar, o alerta também não

        const last = latestByAsset.get(asset.id as string);
        const status = getAssetInspectionStatus(
          {
            lastInspectionAt: last?.data_inspecao,
            lastInspectionOk: last?.status_geral,
            lastInspectionChecks: last?.checks_respostas,
            lastInspectionOtherDefect: last?.outro_defeito,
            reinspectionRequestedAt: (asset.detalhes_valores as { reinspectionRequestedAt?: string } | null)?.reinspectionRequestedAt,
            frequencyDays: config.frequency_days,
            lockoutDays: config.lockout_days,
          },
          now
        );
        if (needsInspection(status)) {
          const routeId = asset.route_id as string;
          counts[routeId] = (counts[routeId] ?? 0) + 1;
        }
      }
      return counts;
    },
  });

  const stationNameById = useMemo(() => {
    const map = new Map<string, string>();
    [...(stationsData?.shift || []), ...(stationsData?.admin || [])].forEach(s => map.set(s.id, s.name));
    return map;
  }, [stationsData]);

  const alerts = useMemo<RouteInspectionAlert[]>(() => {
    const counts = pendingQuery.data;
    if (!counts) return [];

    return candidates
      .map(c => ({
        route: c.route,
        pendingCount: counts[c.route.id] ?? 0,
        stationName: c.route.workstationId ? stationNameById.get(c.route.workstationId) : undefined,
        shiftName: c.window.shift.name,
        date: c.window.date,
        asSupervisor: c.asSupervisor,
      }))
      // Sem pendência não notifica — regra do pedido, não só do texto.
      .filter(a => a.pendingCount > 0)
      .sort((a, b) => b.pendingCount - a.pendingCount);
  }, [candidates, pendingQuery.data, stationNameById]);

  return { alerts, isLoading: pendingQuery.isLoading && candidateRouteIds.length > 0 };
}
