import React, { useState, useMemo, useCallback } from 'react';
import {
    BarChart3, TrendingUp, Shield, Clock, Users, Activity,
    Nfc, MapPin, AlertTriangle, CheckCircle2, X, Filter,
    ClipboardCheck, FileWarning, Wrench, CircleDot
} from 'lucide-react';
import {
    AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
    XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
    RadarChart, Radar, PolarGrid, PolarAngleAxis, PolarRadiusAxis,
    LineChart, Line
} from 'recharts';
import { ChecklistTemplate, ChecklistAsset, ChecklistInspection, WorkStationWithConfig, ChecklistRoute, Group } from '../types';
import { useChecklistAnalytics } from '../hooks/useChecklistAnalytics';
import { useSectorUsers } from '../hooks/useSectorUsers';
import { useEmployees } from '../hooks/useEmployees';
import { useShiftCycles } from '../hooks/useShiftCycles';
import { getUserName } from '../utils/userUtils';
import { calculateShiftGroup } from '../utils/scheduleUtils';
import { getShiftCycleAt } from '../utils/shiftConfigUtils';
import { calculateDistance } from '../utils/gpsUtils';

interface ChecklistDashboardProps {
    sectorId: string;
    templates: ChecklistTemplate[];
    assets: ChecklistAsset[];
    lastInspections: Record<string, ChecklistInspection>;
    workStations: WorkStationWithConfig[];
    routes?: ChecklistRoute[];
}

type PeriodDays = 7 | 30 | 90 | 365 | 'year';

// Cross-filter: rastrea qual elemento do gráfico o usuário clicou
type ChartFilter = {
    source: 'workstation' | 'checklist' | 'inspector' | 'problem' | 'group';
    value: string;    // o ID ou nome usado para filtrar
    label: string;    // rótulo legível para mostrar no badge
} | null;

const COLORS = [
    '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6',
    '#06b6d4', '#ec4899', '#f97316', '#14b8a6', '#6366f1'
];

const PIE_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899'];

const KpiCard: React.FC<{
    icon: React.ReactNode;
    label: string;
    value: string | number;
    subtitle?: string;
    color: string;
}> = ({ icon, label, value, subtitle, color }) => (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm hover:shadow-md transition-shadow">
        <div className="flex items-start justify-between mb-3">
            <div className={`p-2.5 rounded-xl ${color}`}>{icon}</div>
        </div>
        <p className="text-2xl font-bold text-slate-800">{value}</p>
        <p className="text-sm text-slate-500 font-medium mt-0.5">{label}</p>
        {subtitle && <p className="text-xs text-slate-400 mt-1">{subtitle}</p>}
    </div>
);

const SOURCE_LABELS: Record<string, string> = {
    workstation: 'Posto',
    checklist: 'Checklist',
    inspector: 'Inspetor',
    problem: 'Problema',
    group: 'Grupo de Turno',
};

const ChecklistDashboard: React.FC<ChecklistDashboardProps> = ({
    sectorId, templates, assets, lastInspections, workStations, routes = []
}) => {
    const [periodDays, setPeriodDays] = useState<PeriodDays>(30);
    const [filterWorkstationId, setFilterWorkstationId] = useState<string>('ALL');
    const [filterChecklistId, setFilterChecklistId] = useState<string>('ALL');
    const [areaChartVars, setAreaChartVars] = useState<Set<string>>(new Set(['total', 'conformes', 'naoConformes']));

    // === CROSS-FILTER STATE (Power BI style) ===
    const [chartFilter, setChartFilter] = useState<ChartFilter>(null);

    const { data: allInspections = [], isLoading } = useChecklistAnalytics(sectorId);
    const { data: users } = useSectorUsers(sectorId);
    const { data: employees = [] } = useEmployees(sectorId);
    const { data: shiftCycles = [] } = useShiftCycles(sectorId);

    const getGroupColor = (group: string): string =>
        shiftCycles[0]?.groups?.find((g: { code: string }) => g.code === group)?.color ?? '#64748b';

    const shiftWorkStations = useMemo(
        () => workStations.filter(ws => ws.type !== 'ADMIN' && ws.type !== 'SYSTEM'),
        [workStations]
    );

    const cutoffDate = useMemo(() => {
        const d = new Date();
        if (periodDays === 'year') {
            d.setMonth(0, 1);
        } else {
            d.setDate(d.getDate() - periodDays);
        }
        d.setHours(0, 0, 0, 0);
        return d;
    }, [periodDays]);

    const effectiveDays = useMemo(() => {
        if (periodDays === 'year') {
            const now = new Date();
            const jan1 = new Date(now.getFullYear(), 0, 1);
            return Math.floor((now.getTime() - jan1.getTime()) / (1000 * 60 * 60 * 24)) + 1;
        }
        return periodDays;
    }, [periodDays]);

    // Construir um mapa de lookup de ativos para desempenho
    const assetMap = useMemo(() => {
        const m = new Map<string, ChecklistAsset>();
        assets.forEach(a => m.set(a.id, a));
        return m;
    }, [assets]);

    // Estágio 1: filtrar por período + seletores dropdown
    const baseFilteredInspections = useMemo(() => {
        return allInspections.filter(insp => {
            const inspDate = new Date(insp.dataInspecao);
            if (inspDate < cutoffDate) return false;

            if (filterWorkstationId !== 'ALL') {
                const asset = assetMap.get(insp.assetId);
                if (!asset || asset.workstationId !== filterWorkstationId) return false;
            }

            if (filterChecklistId !== 'ALL') {
                const asset = assetMap.get(insp.assetId);
                if (!asset || asset.checklistId !== filterChecklistId) return false;
            }

            return true;
        });
    }, [allInspections, cutoffDate, filterWorkstationId, filterChecklistId, assetMap]);

    // Resolver qual grupo de turno estava de serviço para cada inspeção
    const resolveInspectionGroup = useCallback((insp: ChecklistInspection): string => {
        const inspDate = new Date(insp.dataInspecao);
        const cycle = getShiftCycleAt(shiftCycles, insp.dataInspecao);
        if (!cycle || !cycle.shiftsConfig?.length) return 'Sem Grupo';

        const inspTotalMinutes = inspDate.getHours() * 60 + inspDate.getMinutes();
        let matchedShiftId: string | null = null;

        for (const sc of cycle.shiftsConfig) {
            const [sh, sm] = sc.startTime.split(':').map(Number);
            const startMin = sh * 60 + sm;
            const endMin = startMin + (sc.duration || 0) * 60;

            if (endMin > 24 * 60) {
                if (inspTotalMinutes >= startMin || inspTotalMinutes < (endMin % (24 * 60))) {
                    matchedShiftId = sc.id;
                    break;
                }
            } else {
                if (inspTotalMinutes >= startMin && inspTotalMinutes < endMin) {
                    matchedShiftId = sc.id;
                    break;
                }
            }
        }

        if (!matchedShiftId) return 'Sem Grupo';

        const sc = cycle.shiftsConfig.find(s => s.id === matchedShiftId)!;
        const [sh] = sc.startTime.split(':').map(Number);
        const startMin = sh * 60;
        const endMin = startMin + (sc.duration || 0) * 60;
        let shiftDate = inspDate;

        if (endMin > 24 * 60 && inspTotalMinutes < (endMin % (24 * 60))) {
            shiftDate = new Date(inspDate);
            shiftDate.setDate(shiftDate.getDate() - 1);
        }

        const resolved = calculateShiftGroup(shiftDate, matchedShiftId, false, shiftCycles);
        return (resolved && resolved !== '??' && resolved !== '-') ? resolved : 'Sem Grupo';
    }, [shiftCycles]);

    // Pré-calcular grupo para cada inspeção (chaveado por ID da inspeção)
    const inspectionGroupMap = useMemo(() => {
        const map = new Map<string, string>();
        baseFilteredInspections.forEach(insp => {
            map.set(insp.id, resolveInspectionGroup(insp));
        });
        return map;
    }, [baseFilteredInspections, resolveInspectionGroup]);

    // Estágio 2: aplicar cross-filter do clique do gráfico
    const filteredInspections = useMemo(() => {
        if (!chartFilter) return baseFilteredInspections;

        return baseFilteredInspections.filter(insp => {
            const asset = assetMap.get(insp.assetId);

            switch (chartFilter.source) {
                case 'workstation':
                    return (asset?.workstationId || '__sem_posto__') === chartFilter.value;
                case 'checklist':
                    return (asset?.checklistId || '__desconhecido__') === chartFilter.value;
                case 'inspector':
                    return insp.userId === chartFilter.value;
                case 'problem': {
                    if (insp.statusGeral) return false;
                    if (chartFilter.value === 'Outros Defeitos') {
                        if (insp.outroDefeito) return true;
                        if (insp.checksRespostas && Array.isArray(insp.checksRespostas)) {
                            return insp.checksRespostas.some((r: any) => {
                                const upper = String(r.item || '').trim().toUpperCase();
                                return (upper === 'OUTRO' || upper === 'OUTROS') && (r.status === 'ABRIR NOTA' || r.status === 'NÃO RESOLVIDO' || r.status === 'NOK');
                            });
                        }
                        return false;
                    }
                    if (insp.checksRespostas && Array.isArray(insp.checksRespostas)) {
                        return insp.checksRespostas.some((r: any) =>
                            r.item === chartFilter.value && (r.status === 'ABRIR NOTA' || r.status === 'NÃO RESOLVIDO' || r.status === 'NOK')
                        );
                    }
                    return false;
                }
                case 'group':
                    return (inspectionGroupMap.get(insp.id) || 'Sem Grupo') === chartFilter.value;
                default:
                    return true;
            }
        });
    }, [baseFilteredInspections, chartFilter, assetMap, inspectionGroupMap]);

    // Alternar cross-filter: clique no mesmo = limpar, clique diferente = definir
    const handleChartClick = useCallback((source: 'workstation' | 'checklist' | 'inspector' | 'problem' | 'group', value: string, label: string) => {
        setChartFilter(prev => {
            if (prev && prev.source === source && prev.value === value) return null; // toggle off
            return { source, value, label };
        });
    }, []);

    const clearChartFilter = useCallback(() => setChartFilter(null), []);

    // ===== Ativos filtrados por checklist =====
    const filteredAssets = useMemo(() => {
        if (filterChecklistId === 'ALL') return assets;
        return assets.filter(a => a.checklistId === filterChecklistId);
    }, [assets, filterChecklistId]);

    // ===== KPIs =====
    const kpis = useMemo(() => {
        const totalAssets = filteredAssets.length;
        const totalInspections = filteredInspections.length;
        const conformes = filteredInspections.filter(i => i.statusGeral).length;
        const rate = totalInspections > 0 ? Math.round((conformes / totalInspections) * 100) : 0;

        const inspectedAssetIds = new Set(filteredInspections.map(i => i.assetId));
        const pendingAssets = filteredAssets.filter(a => a.ativo && !inspectedAssetIds.has(a.id)).length;

        return { totalAssets, totalInspections, conformityRate: rate, pendingAssets };
    }, [filteredAssets, filteredInspections]);

    // ===== Asset Status Distribution =====
    const statusDistribution = useMemo(() => {
        const counts = { OK: 0, PENDING: 0, FAIL: 0, OVERDUE: 0 };
        filteredAssets.filter(a => a.ativo).forEach(asset => {
            const template = templates.find(t => t.id === asset.checklistId);
            const lastInspec = lastInspections[asset.id];
            if (!template || !lastInspec) { counts.PENDING++; return; }
            const lastDate = new Date(lastInspec.dataInspecao);
            const now = new Date();
            const diffDays = Math.floor((now.getTime() - lastDate.getTime()) / (1000 * 60 * 60 * 24));
            if (diffDays >= template.config.frequency_days) { counts.OVERDUE++; return; }
            if (lastInspec.statusGeral === false) {
                const hasOpen = lastInspec.checksRespostas?.some(
                    (f: any) => f.status === 'ABRIR NOTA' || f.status === 'NÃO RESOLVIDO' || f.status === 'NOK'
                ) || lastInspec.outroDefeito;
                if (hasOpen) { counts.FAIL++; return; }
            }
            if (diffDays >= template.config.lockout_days) { counts.PENDING++; return; }
            counts.OK++;
        });
        return counts;
    }, [filteredAssets, templates, lastInspections]);

    // ===== Distribuição de Resultados das Inspeções =====
    const resultDistribution = useMemo(() => {
        const counts = { CONFORME: 0, RESOLVIDO: 0, NAO_RESOLVIDO: 0, ABRIR_NM: 0, NM_ABERTA: 0 };
        filteredInspections.forEach(insp => {
            const hasAbrirNota = insp.checksRespostas?.some((f: any) => f.status === 'ABRIR NOTA');
            const hasNaoResolvido = insp.checksRespostas?.some((f: any) => f.status === 'NÃO RESOLVIDO');
            const allResolved = insp.checksRespostas?.length > 0 && insp.checksRespostas.every((f: any) => f.status === 'RESOLVIDO');
            if (insp.nmNumero) counts.NM_ABERTA++;
            else if (insp.statusGeral) counts.CONFORME++;
            else if (hasAbrirNota) counts.ABRIR_NM++;
            else if (hasNaoResolvido) counts.NAO_RESOLVIDO++;
            else if (allResolved) counts.RESOLVIDO++;
            else counts.NAO_RESOLVIDO++;
        });
        return counts;
    }, [filteredInspections]);

    // ===== Engajamento por Grupo de Turno =====
    const engagementByGroupData = useMemo(() => {
        const groupMap = new Map<string, { group: string; total: number; conformes: number; naoConformes: number; inspectors: Set<string> }>();

        filteredInspections.forEach(insp => {
            const group = inspectionGroupMap.get(insp.id) || 'Sem Grupo';
            if (!groupMap.has(group)) groupMap.set(group, { group, total: 0, conformes: 0, naoConformes: 0, inspectors: new Set() });
            const entry = groupMap.get(group)!;
            entry.total++;
            entry.inspectors.add(insp.userId);
            if (insp.statusGeral) entry.conformes++;
            else entry.naoConformes++;
        });

        return Array.from(groupMap.values())
            .map(e => ({ group: e.group, total: e.total, conformes: e.conformes, naoConformes: e.naoConformes, inspetores: e.inspectors.size }))
            .sort((a, b) => b.total - a.total);
    }, [filteredInspections, inspectionGroupMap]);

    // ===== Série temporal =====
    const timeSeriesData = useMemo(() => {
        const dayMap = new Map<string, { total: number; conformes: number; naoConformes: number }>();

        for (let i = 0; i < effectiveDays; i++) {
            const d = new Date();
            d.setDate(d.getDate() - (effectiveDays - 1 - i));
            const key = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
            dayMap.set(key, { total: 0, conformes: 0, naoConformes: 0 });
        }

        filteredInspections.forEach(insp => {
            const key = new Date(insp.dataInspecao).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
            const entry = dayMap.get(key);
            if (entry) {
                entry.total++;
                if (insp.statusGeral) entry.conformes++;
                else entry.naoConformes++;
            }
        });

        return Array.from(dayMap.entries()).map(([date, vals]) => ({ date, ...vals }));
    }, [filteredInspections, effectiveDays]);

    // ===== Por Posto de Trabalho (sempre usa baseFilteredInspections para seus próprios dados, a menos que cross-filter seja de outro gráfico) =====
    const byWorkstationData = useMemo(() => {
        const source = chartFilter?.source === 'workstation' ? baseFilteredInspections : filteredInspections;
        const map = new Map<string, { id: string; name: string; conformes: number; naoConformes: number; total: number }>();

        source.forEach(insp => {
            const asset = assetMap.get(insp.assetId);
            const wsId = asset?.workstationId || '__sem_posto__';
            const ws = workStations.find(w => w.id === wsId);
            const name = ws?.name || 'Sem Posto';

            if (!map.has(wsId)) map.set(wsId, { id: wsId, name, conformes: 0, naoConformes: 0, total: 0 });
            const entry = map.get(wsId)!;
            entry.total++;
            if (insp.statusGeral) entry.conformes++;
            else entry.naoConformes++;
        });

        return Array.from(map.values()).sort((a, b) => b.total - a.total);
    }, [chartFilter, baseFilteredInspections, filteredInspections, assetMap, workStations]);

    // ===== Por Checklist =====
    const byChecklistData = useMemo(() => {
        const source = chartFilter?.source === 'checklist' ? baseFilteredInspections : filteredInspections;
        const map = new Map<string, { id: string; name: string; conformes: number; naoConformes: number; total: number }>();

        source.forEach(insp => {
            const asset = assetMap.get(insp.assetId);
            const tplId = asset?.checklistId || '__desconhecido__';
            const tpl = templates.find(t => t.id === tplId);
            const name = tpl?.tipo || 'Desconhecido';

            if (!map.has(tplId)) map.set(tplId, { id: tplId, name, conformes: 0, naoConformes: 0, total: 0 });
            const entry = map.get(tplId)!;
            entry.total++;
            if (insp.statusGeral) entry.conformes++;
            else entry.naoConformes++;
        });

        return Array.from(map.values()).sort((a, b) => b.total - a.total);
    }, [chartFilter, baseFilteredInspections, filteredInspections, assetMap, templates]);

    // ===== Ranking de Inspetores =====
    const inspectorRankingData = useMemo(() => {
        const source = chartFilter?.source === 'inspector' ? baseFilteredInspections : filteredInspections;
        const map = new Map<string, { id: string; name: string; count: number; conformes: number }>();

        source.forEach(insp => {
            if (!map.has(insp.userId)) {
                const user = users?.find(u => u.id === insp.userId);
                map.set(insp.userId, { id: insp.userId, name: getUserName(user) || 'Desconhecido', count: 0, conformes: 0 });
            }
            const entry = map.get(insp.userId)!;
            entry.count++;
            if (insp.statusGeral) entry.conformes++;
        });

        return Array.from(map.values()).sort((a, b) => b.count - a.count).slice(0, 10);
    }, [chartFilter, baseFilteredInspections, filteredInspections, users]);

    // ===== Distribuição de Problemas =====
    const problemDistributionData = useMemo(() => {
        const source = chartFilter?.source === 'problem' ? baseFilteredInspections : filteredInspections;
        const map = new Map<string, number>();

        source.forEach(insp => {
            if (insp.statusGeral) return;
            if (insp.checksRespostas && Array.isArray(insp.checksRespostas)) {
                insp.checksRespostas.forEach((r: any) => {
                    if (r.status === 'ABRIR NOTA' || r.status === 'NÃO RESOLVIDO' || r.status === 'NOK') {
                        const rawItem = String(r.item || 'Item não identificado').trim();
                        const upper = rawItem.toUpperCase();
                        const item = (upper === 'OUTRO' || upper === 'OUTROS') ? 'Outros Defeitos' : rawItem;
                        map.set(item, (map.get(item) || 0) + 1);
                    }
                });
            }
            if (insp.outroDefeito) {
                map.set('Outros Defeitos', (map.get('Outros Defeitos') || 0) + 1);
            }
        });

        return Array.from(map.entries())
            .map(([name, value]) => ({ name, value }))
            .sort((a, b) => b.value - a.value)
            .slice(0, 8);
    }, [chartFilter, baseFilteredInspections, filteredInspections]);

    // ===== NFC / GPS =====
    const templateMap = useMemo(() => {
        const m = new Map<string, ChecklistTemplate>();
        templates.forEach(t => m.set(t.id, t));
        return m;
    }, [templates]);

    const techAdoption = useMemo(() => {
        const total = filteredInspections.length;
        if (total === 0) return { nfc: 0, gps: 0, nfcPct: 0, gpsPct: 0, gpsWithinRadius: 0, gpsWithinRadiusPct: 0 };

        const nfc = filteredInspections.filter(i => i.nfc_validated).length;
        const gpsInspections = filteredInspections.filter(i => i.latitude && i.longitude);
        const gps = gpsInspections.length;

        let gpsWithinRadius = 0;
        gpsInspections.forEach(insp => {
            const asset = assetMap.get(insp.assetId);
            if (!asset || !asset.latitude || !asset.longitude) return;
            const template = templateMap.get(asset.checklistId);
            const radius = template?.config?.radius_meters;
            if (!radius) return;
            const dist = calculateDistance(insp.latitude!, insp.longitude!, asset.latitude, asset.longitude);
            if (dist <= radius) gpsWithinRadius++;
        });

        return {
            nfc, gps,
            nfcPct: Math.round((nfc / total) * 100),
            gpsPct: Math.round((gps / total) * 100),
            gpsWithinRadius,
            gpsWithinRadiusPct: gps > 0 ? Math.round((gpsWithinRadius / gps) * 100) : 0,
        };
    }, [filteredInspections, assetMap, templateMap]);

    const toggleAreaChartVar = (key: string) => {
        setAreaChartVars(prev => {
            const next = new Set(prev);
            if (next.has(key)) { if (next.size > 1) next.delete(key); }
            else next.add(key);
            return next;
        });
    };

    const customTooltip = ({ active, payload, label }: any) => {
        if (!active || !payload) return null;
        return (
            <div className="bg-white border border-slate-200 rounded-xl shadow-lg p-3 text-sm">
                <p className="font-bold text-slate-700 mb-1">{label}</p>
                {payload.map((p: any) => (
                    <p key={p.dataKey} className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: p.color }} />
                        <span className="text-slate-600">{p.name}: <strong>{p.value}</strong></span>
                    </p>
                ))}
            </div>
        );
    };

    // Is a specific bar/item the "active selected" one in a chart?
    const isSelected = (source: string, value: string) =>
        chartFilter?.source === source && chartFilter.value === value;

    // Opacidade para barras não selecionadas (esmaecidas) vs selecionadas
    const getOpacity = (source: string, value: string) => {
        if (!chartFilter || chartFilter.source !== source) return 1;
        return chartFilter.value === value ? 1 : 0.25;
    };

    if (isLoading) {
        return (
            <div className="flex items-center justify-center h-64">
                <div className="animate-spin w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full" />
            </div>
        );
    }

    return (
        <div className="max-w-full mx-auto space-y-6">
            <style>{`
                /* Remover contornos pretos e anéis de foco de todos os elementos de gráfico */
                .recharts-rectangle:focus, .recharts-bar-rectangle:focus, .recharts-sector:focus,
                .recharts-curve:focus, .recharts-wrapper:focus, .recharts-surface:focus,
                g:focus, path:focus, rect:focus, circle:focus {
                    outline: none !important;
                }
                /* Garantir que nenhum traço seja visível em elementos interativos */
                path.recharts-rectangle, .recharts-pie-sector, .recharts-bar-cursor, .recharts-sector {
                    stroke: none !important;
                    stroke-width: 0 !important;
                }
                /* Hide the default hover/active background rectangles */
                .recharts-bar-cursor {
                    fill: transparent !important;
                }
            `}</style>
            {/* Filters + Active Cross-Filter Badge */}
            <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl p-1">
                    {([7, 30, 90, 365, 'year'] as PeriodDays[]).map(d => (
                        <button
                            key={String(d)}
                            onClick={() => setPeriodDays(d)}
                            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${periodDays === d
                                ? 'bg-blue-600 text-white shadow-sm'
                                : 'text-slate-500 hover:bg-slate-100'
                                }`}
                        >
                            {d === 'year' ? 'Ano' : `${d}d`}
                        </button>
                    ))}
                </div>

                <select
                    value={filterWorkstationId}
                    onChange={e => setFilterWorkstationId(e.target.value)}
                    className="px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm bg-white"
                >
                    <option value="ALL">Todos os Postos</option>
                    {shiftWorkStations.map(ws => (
                        <option key={ws.id} value={ws.id}>{ws.name}</option>
                    ))}
                </select>

                <select
                    value={filterChecklistId}
                    onChange={e => setFilterChecklistId(e.target.value)}
                    className="px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm bg-white"
                >
                    <option value="ALL">Todos os Checklists</option>
                    {templates.map(t => (
                        <option key={t.id} value={t.id}>{t.tipo}</option>
                    ))}
                </select>

                {/* Active cross-filter badge */}
                {chartFilter && (
                    <button
                        onClick={clearChartFilter}
                        className="flex items-center gap-2 px-3 py-1.5 bg-blue-50 border border-blue-200 text-blue-700 rounded-xl text-sm font-medium hover:bg-blue-100 transition-colors animate-in fade-in slide-in-from-left-2"
                    >
                        <Filter size={14} />
                        <span>{SOURCE_LABELS[chartFilter.source]}: <strong>{chartFilter.label}</strong></span>
                        <X size={14} className="ml-1 hover:text-red-500" />
                    </button>
                )}
            </div>

            {/* KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiCard
                    icon={<Activity size={20} className="text-blue-600" />}
                    label="Total de Ativos"
                    value={kpis.totalAssets}
                    subtitle={`${filteredAssets.filter(a => a.ativo).length} ativos ativos`}
                    color="bg-blue-50"
                />
                <KpiCard
                    icon={<CheckCircle2 size={20} className="text-emerald-600" />}
                    label="Inspeções no Período"
                    value={kpis.totalInspections}
                    subtitle={periodDays === 'year' ? 'Ano atual' : `${periodDays} dias`}
                    color="bg-emerald-50"
                />
                <KpiCard
                    icon={<Shield size={20} className="text-violet-600" />}
                    label="Taxa de Conformidade"
                    value={`${kpis.conformityRate}%`}
                    subtitle={kpis.conformityRate >= 80 ? 'Bom desempenho' : 'Atenção necessária'}
                    color="bg-violet-50"
                />
                <KpiCard
                    icon={<Clock size={20} className="text-amber-600" />}
                    label="Ativos Pendentes"
                    value={kpis.pendingAssets}
                    subtitle="Sem inspeção no período"
                    color="bg-amber-50"
                />
            </div>

            {/* Row 1: Area Chart + NFC/GPS */}
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
                {/* Inspeções ao Longo do Tempo */}
                <div className="xl:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                    <div className="flex items-center justify-between mb-4">
                        <h3 className="font-bold text-slate-800 flex items-center gap-2">
                            <TrendingUp size={18} className="text-blue-500" />
                            Inspeções ao Longo do Tempo
                        </h3>
                        <div className="flex items-center gap-2">
                            {[
                                { key: 'total', label: 'Total', color: '#3b82f6' },
                                { key: 'conformes', label: 'Conformes', color: '#10b981' },
                                { key: 'naoConformes', label: 'Não Conformes', color: '#ef4444' },
                            ].map(v => (
                                <button
                                    key={v.key}
                                    onClick={() => toggleAreaChartVar(v.key)}
                                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium transition-all border ${areaChartVars.has(v.key)
                                        ? 'border-transparent shadow-sm'
                                        : 'border-slate-200 bg-white text-slate-400'
                                        }`}
                                    style={areaChartVars.has(v.key) ? { backgroundColor: v.color + '18', color: v.color, borderColor: v.color + '40' } : {}}
                                >
                                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: areaChartVars.has(v.key) ? v.color : '#cbd5e1' }} />
                                    {v.label}
                                </button>
                            ))}
                        </div>
                    </div>
                    <ResponsiveContainer width="100%" height={280}>
                        <AreaChart data={timeSeriesData} margin={{ top: 5, right: 10, left: -20, bottom: 5 }}>
                            <defs>
                                <linearGradient id="gradTotal" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="#3b82f6" stopOpacity={0.3} />
                                    <stop offset="100%" stopColor="#3b82f6" stopOpacity={0} />
                                </linearGradient>
                                <linearGradient id="gradConf" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="#10b981" stopOpacity={0.3} />
                                    <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
                                </linearGradient>
                                <linearGradient id="gradNaoConf" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="#ef4444" stopOpacity={0.3} />
                                    <stop offset="100%" stopColor="#ef4444" stopOpacity={0} />
                                </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#94a3b8' }} tickLine={false} axisLine={false} interval={effectiveDays <= 7 ? 0 : 'preserveStartEnd'} />
                            <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} tickLine={false} axisLine={false} allowDecimals={false} />
                            <Tooltip content={customTooltip} />
                            {areaChartVars.has('total') && (
                                <Area type="monotone" dataKey="total" name="Total" stroke="#3b82f6" fill="url(#gradTotal)" strokeWidth={2.5} dot={false} activeDot={{ r: 5 }} />
                            )}
                            {areaChartVars.has('conformes') && (
                                <Area type="monotone" dataKey="conformes" name="Conformes" stroke="#10b981" fill="url(#gradConf)" strokeWidth={2.5} dot={false} activeDot={{ r: 5 }} />
                            )}
                            {areaChartVars.has('naoConformes') && (
                                <Area type="monotone" dataKey="naoConformes" name="Não Conformes" stroke="#ef4444" fill="url(#gradNaoConf)" strokeWidth={2.5} dot={false} activeDot={{ r: 5 }} />
                            )}
                        </AreaChart>
                    </ResponsiveContainer>
                </div>

                {/* NFC / GPS Adoption */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-5">
                    <h3 className="font-bold text-slate-800 flex items-center gap-2">
                        <Activity size={18} className="text-violet-500" />
                        Adoção Tecnológica
                    </h3>

                    <div className="space-y-4">
                        <div>
                            <div className="flex items-center justify-between mb-2">
                                <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
                                    <Nfc size={16} className="text-blue-500" />
                                    Validação NFC
                                </div>
                                <span className="text-lg font-bold text-slate-800">{techAdoption.nfcPct}%</span>
                            </div>
                            <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                    className="h-full bg-gradient-to-r from-blue-400 to-blue-600 rounded-full transition-all duration-700"
                                    style={{ width: `${techAdoption.nfcPct}%` }}
                                />
                            </div>
                            <p className="text-xs text-slate-400 mt-1">{techAdoption.nfc} de {filteredInspections.length} inspeções</p>
                        </div>

                        <div>
                            <div className="flex items-center justify-between mb-2">
                                <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
                                    <MapPin size={16} className="text-purple-500" />
                                    Localização GPS
                                </div>
                                <span className="text-lg font-bold text-slate-800">{techAdoption.gpsPct}%</span>
                            </div>
                            <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                    className="h-full bg-gradient-to-r from-purple-400 to-purple-600 rounded-full transition-all duration-700"
                                    style={{ width: `${techAdoption.gpsPct}%` }}
                                />
                            </div>
                            <p className="text-xs text-slate-400 mt-1">{techAdoption.gps} de {filteredInspections.length} inspeções</p>
                            {techAdoption.gps > 0 && (
                                <div className="mt-2 flex items-center gap-2">
                                    <div className={`text-xs font-semibold px-2 py-0.5 rounded-full ${techAdoption.gpsWithinRadiusPct >= 80 ? 'bg-green-50 text-green-700' : techAdoption.gpsWithinRadiusPct >= 50 ? 'bg-yellow-50 text-yellow-700' : 'bg-red-50 text-red-700'}`}>
                                        {techAdoption.gpsWithinRadiusPct}% dentro do raio
                                    </div>
                                    <span className="text-[10px] text-slate-400">{techAdoption.gpsWithinRadius} de {techAdoption.gps}</span>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* Row 1.5: Resumo Rápido + Status dos Ativos + Resultados das Inspeções */}
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
                {/* Resumo Rápido */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                    <h4 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-3">Resumo Rápido</h4>
                    <div className="grid grid-cols-2 gap-3">
                        <div className="bg-green-50 rounded-xl p-3 text-center">
                            <p className="text-xl font-bold text-green-700">{filteredInspections.filter(i => i.statusGeral).length}</p>
                            <p className="text-[11px] text-green-600 font-medium">Conformes</p>
                        </div>
                        <div className="bg-red-50 rounded-xl p-3 text-center">
                            <p className="text-xl font-bold text-red-700">{filteredInspections.filter(i => !i.statusGeral).length}</p>
                            <p className="text-[11px] text-red-600 font-medium">Não Conformes</p>
                        </div>
                        <div className="bg-purple-50 rounded-xl p-3 text-center">
                            <p className="text-xl font-bold text-purple-700">{filteredInspections.filter(i => i.nmNumero).length}</p>
                            <p className="text-[11px] text-purple-600 font-medium">NMs Abertas</p>
                        </div>
                        <div className="bg-blue-50 rounded-xl p-3 text-center">
                            <p className="text-xl font-bold text-blue-700">{new Set(filteredInspections.map(i => i.userId)).size}</p>
                            <p className="text-[11px] text-blue-600 font-medium">Inspetores</p>
                        </div>
                    </div>
                </div>

                {/* Status dos Ativos */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                    <h4 className="font-bold text-slate-800 flex items-center gap-2 mb-3">
                        <ClipboardCheck size={18} className="text-teal-500" />
                        Status dos Ativos
                    </h4>
                    <div className="space-y-2.5">
                        {[
                            { label: 'Em Dia', value: statusDistribution.OK, color: 'bg-green-500', bg: 'bg-green-50', text: 'text-green-700' },
                            { label: 'Pendente', value: statusDistribution.PENDING, color: 'bg-amber-500', bg: 'bg-amber-50', text: 'text-amber-700' },
                            { label: 'Falha', value: statusDistribution.FAIL, color: 'bg-red-500', bg: 'bg-red-50', text: 'text-red-700' },
                            { label: 'Atrasado', value: statusDistribution.OVERDUE, color: 'bg-violet-500', bg: 'bg-violet-50', text: 'text-violet-700' },
                        ].map(item => {
                            const total = filteredAssets.filter(a => a.ativo).length || 1;
                            const pct = Math.round((item.value / total) * 100);
                            return (
                                <div key={item.label} className={`flex items-center gap-3 ${item.bg} rounded-lg px-3 py-2`}>
                                    <div className={`w-2.5 h-2.5 rounded-full ${item.color}`} />
                                    <span className={`text-sm font-medium ${item.text} flex-1`}>{item.label}</span>
                                    <span className={`text-lg font-bold ${item.text}`}>{item.value}</span>
                                    <span className="text-xs text-slate-400 w-10 text-right">{pct}%</span>
                                </div>
                            );
                        })}
                    </div>
                </div>

                {/* Resultados das Inspeções */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                    <h4 className="font-bold text-slate-800 flex items-center gap-2 mb-3">
                        <CircleDot size={18} className="text-indigo-500" />
                        Resultados das Inspeções
                    </h4>
                    <div className="space-y-2">
                        {[
                            { label: 'Conforme', value: resultDistribution.CONFORME, color: 'bg-green-500', bg: 'bg-green-50', text: 'text-green-700' },
                            { label: 'Resolvido', value: resultDistribution.RESOLVIDO, color: 'bg-teal-500', bg: 'bg-teal-50', text: 'text-teal-700' },
                            { label: 'Não Resolvido', value: resultDistribution.NAO_RESOLVIDO, color: 'bg-orange-500', bg: 'bg-orange-50', text: 'text-orange-700' },
                            { label: 'Abrir NM', value: resultDistribution.ABRIR_NM, color: 'bg-red-500', bg: 'bg-red-50', text: 'text-red-700' },
                            { label: 'NM Aberta', value: resultDistribution.NM_ABERTA, color: 'bg-rose-500', bg: 'bg-rose-50', text: 'text-rose-700' },
                        ].map(item => {
                            const total = filteredInspections.length || 1;
                            const pct = Math.round((item.value / total) * 100);
                            return (
                                <div key={item.label} className={`flex items-center gap-3 ${item.bg} rounded-lg px-3 py-1.5`}>
                                    <div className={`w-2.5 h-2.5 rounded-full ${item.color}`} />
                                    <span className={`text-xs font-medium ${item.text} flex-1`}>{item.label}</span>
                                    <span className={`text-sm font-bold ${item.text}`}>{item.value}</span>
                                    <span className="text-xs text-slate-400 w-10 text-right">{pct}%</span>
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>

            {/* Row 2: By Workstation + By Checklist */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {/* Conformidade por Posto — CLICKABLE */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                    <h3 className="font-bold text-slate-800 flex items-center gap-2 mb-4">
                        <BarChart3 size={18} className="text-cyan-500" />
                        Conformidade por Posto
                        <span className="text-[10px] text-slate-400 font-normal ml-auto">Clique para filtrar</span>
                    </h3>
                    {byWorkstationData.length === 0 ? (
                        <p className="text-sm text-slate-400 text-center py-8">Nenhum dado disponível</p>
                    ) : (
                        <ResponsiveContainer width="100%" height={Math.max(200, byWorkstationData.length * 40)}>
                            <BarChart data={byWorkstationData} layout="vertical" margin={{ top: 0, right: 10, left: 0, bottom: 0 }}>
                                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
                                <XAxis type="number" tick={{ fontSize: 11, fill: '#94a3b8' }} tickLine={false} axisLine={false} allowDecimals={false} />
                                <YAxis dataKey="name" type="category" tick={{ fontSize: 11, fill: '#64748b' }} width={100} tickLine={false} axisLine={false} />
                                <Tooltip content={customTooltip} cursor={{ fill: 'transparent', stroke: 'none' }} />
                                <Bar dataKey="conformes" name="Conformes" stackId="a" fill="#10b981" radius={[0, 0, 0, 0]} cursor="pointer"
                                    activeBar={false}
                                    onClick={(data: any) => handleChartClick('workstation', data.id, data.name)}
                                >
                                    {byWorkstationData.map((entry) => (
                                        <Cell key={entry.id} fillOpacity={getOpacity('workstation', entry.id)} />
                                    ))}
                                </Bar>
                                <Bar dataKey="naoConformes" name="Não Conformes" stackId="a" fill="#ef4444" radius={[0, 4, 4, 0]} cursor="pointer"
                                    activeBar={false}
                                    onClick={(data: any) => handleChartClick('workstation', data.id, data.name)}
                                >
                                    {byWorkstationData.map((entry) => (
                                        <Cell key={entry.id} fillOpacity={getOpacity('workstation', entry.id)} />
                                    ))}
                                </Bar>
                            </BarChart>
                        </ResponsiveContainer>
                    )}
                </div>

                {/* Conformidade por Checklist — CLICKABLE */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                    <h3 className="font-bold text-slate-800 flex items-center gap-2 mb-4">
                        <BarChart3 size={18} className="text-emerald-500" />
                        Conformidade por Checklist
                        <span className="text-[10px] text-slate-400 font-normal ml-auto">Clique para filtrar</span>
                    </h3>
                    {byChecklistData.length === 0 ? (
                        <p className="text-sm text-slate-400 text-center py-8">Nenhum dado disponível</p>
                    ) : (
                        <ResponsiveContainer width="100%" height={Math.max(200, byChecklistData.length * 50)}>
                            <BarChart data={byChecklistData} layout="vertical" margin={{ top: 0, right: 10, left: 0, bottom: 0 }}>
                                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
                                <XAxis type="number" tick={{ fontSize: 11, fill: '#94a3b8' }} tickLine={false} axisLine={false} allowDecimals={false} />
                                <YAxis dataKey="name" type="category" tick={{ fontSize: 11, fill: '#64748b' }} width={120} tickLine={false} axisLine={false} />
                                <Tooltip content={customTooltip} cursor={{ fill: 'transparent', stroke: 'none' }} />
                                <Bar dataKey="conformes" name="Conformes" stackId="a" fill="#3b82f6" radius={[0, 0, 0, 0]} cursor="pointer"
                                    activeBar={false}
                                    onClick={(data: any) => handleChartClick('checklist', data.id, data.name)}
                                >
                                    {byChecklistData.map((entry) => (
                                        <Cell key={entry.id} fillOpacity={getOpacity('checklist', entry.id)} />
                                    ))}
                                </Bar>
                                <Bar dataKey="naoConformes" name="Não Conformes" stackId="a" fill="#f59e0b" radius={[0, 4, 4, 0]} cursor="pointer"
                                    activeBar={false}
                                    onClick={(data: any) => handleChartClick('checklist', data.id, data.name)}
                                >
                                    {byChecklistData.map((entry) => (
                                        <Cell key={entry.id} fillOpacity={getOpacity('checklist', entry.id)} />
                                    ))}
                                </Bar>
                            </BarChart>
                        </ResponsiveContainer>
                    )}
                </div>
            </div>

            {/* Row 3: Inspector Ranking + Problem Distribution */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {/* Ranking dos Inspetores — CLICKABLE */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                    <h3 className="font-bold text-slate-800 flex items-center gap-2 mb-4">
                        <Users size={18} className="text-indigo-500" />
                        Ranking de Engajamento
                        <span className="text-[10px] text-slate-400 font-normal ml-auto">Clique para filtrar</span>
                    </h3>
                    {inspectorRankingData.length === 0 ? (
                        <p className="text-sm text-slate-400 text-center py-8">Nenhum dado disponível</p>
                    ) : (
                        <div className="space-y-2.5">
                            {inspectorRankingData.map((inspector, index) => {
                                const maxCount = inspectorRankingData[0]?.count || 1;
                                const pct = Math.round((inspector.count / maxCount) * 100);
                                const confRate = inspector.count > 0 ? Math.round((inspector.conformes / inspector.count) * 100) : 0;
                                const selected = isSelected('inspector', inspector.id);
                                const dimmed = chartFilter?.source === 'inspector' && !selected;

                                return (
                                    <div
                                        key={inspector.id}
                                        className={`group cursor-pointer rounded-lg px-2 py-1.5 -mx-2 transition-all ${selected ? 'bg-blue-50' : dimmed ? 'opacity-30' : 'hover:bg-slate-50'}`}
                                        onClick={() => handleChartClick('inspector', inspector.id, inspector.name)}
                                    >
                                        <div className="flex items-center justify-between mb-1">
                                            <div className="flex items-center gap-2">
                                                <span className={`w-6 h-6 flex items-center justify-center rounded-full text-xs font-bold ${index === 0 ? 'bg-amber-100 text-amber-700' :
                                                    index === 1 ? 'bg-slate-200 text-slate-600' :
                                                        index === 2 ? 'bg-orange-100 text-orange-600' :
                                                            'bg-slate-100 text-slate-500'
                                                    }`}>
                                                    {index + 1}
                                                </span>
                                                <span className="text-sm font-medium text-slate-700 truncate max-w-[180px]">{inspector.name}</span>
                                            </div>
                                            <div className="flex items-center gap-3">
                                                <span className="text-xs text-slate-400">{confRate}% conf.</span>
                                                <span className="text-sm font-bold text-slate-800">{inspector.count}</span>
                                            </div>
                                        </div>
                                        <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                                            <div
                                                className="h-full rounded-full transition-all duration-500"
                                                style={{
                                                    width: `${pct}%`,
                                                    background: `linear-gradient(90deg, ${COLORS[index % COLORS.length]}88, ${COLORS[index % COLORS.length]})`
                                                }}
                                            />
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* Distribuição de Problemas — CLICKABLE */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                    <h3 className="font-bold text-slate-800 flex items-center gap-2 mb-4">
                        <AlertTriangle size={18} className="text-amber-500" />
                        Problemas Mais Frequentes
                        <span className="text-[10px] text-slate-400 font-normal ml-auto">Clique para filtrar</span>
                    </h3>
                    {problemDistributionData.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-8 text-center">
                            <CheckCircle2 size={40} className="text-green-300 mb-2" />
                            <p className="text-sm text-slate-400">Nenhum problema registrado no período</p>
                        </div>
                    ) : (
                        <div className="flex flex-col md:flex-row items-center gap-4">
                            <ResponsiveContainer width="100%" height={220}>
                                <PieChart>
                                    <Pie
                                        data={problemDistributionData}
                                        cx="50%"
                                        cy="50%"
                                        innerRadius={50}
                                        outerRadius={90}
                                        paddingAngle={3}
                                        dataKey="value"
                                        onClick={(_: any, index: number) => {
                                            const p = problemDistributionData[index];
                                            if (p) handleChartClick('problem', p.name, p.name);
                                        }}
                                        cursor="pointer"
                                    >
                                        {problemDistributionData.map((entry, i) => (
                                            <Cell
                                                key={i}
                                                fill={PIE_COLORS[i % PIE_COLORS.length]}
                                                fillOpacity={getOpacity('problem', entry.name)}
                                            />
                                        ))}
                                    </Pie>
                                    <Tooltip />
                                </PieChart>
                            </ResponsiveContainer>
                            <div className="flex flex-col gap-1.5 min-w-[220px] w-full md:w-auto">
                                {problemDistributionData.map((p, i) => {
                                    const selected = isSelected('problem', p.name);
                                    const dimmed = chartFilter?.source === 'problem' && !selected;
                                    return (
                                        <div
                                            key={i}
                                            className={`flex items-start gap-2 text-xs cursor-pointer rounded px-1.5 py-1 -mx-1.5 transition-all ${selected ? 'bg-blue-50' : dimmed ? 'opacity-30' : 'hover:bg-slate-50'}`}
                                            onClick={() => handleChartClick('problem', p.name, p.name)}
                                        >
                                            <span className="w-2.5 h-2.5 rounded-full flex-shrink-0 mt-1" style={{ backgroundColor: PIE_COLORS[i % PIE_COLORS.length] }} />
                                            <span className="text-slate-600 flex-1 break-words leading-snug">{p.name}</span>
                                            <span className="font-bold text-slate-800 ml-auto pl-2 flex-shrink-0">{p.value}</span>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* Row 4: Engagement by Shift Group — CLICKABLE */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                <h3 className="font-bold text-slate-800 flex items-center gap-2 mb-4">
                    <Users size={18} className="text-cyan-500" />
                    Engajamento por Grupo de Turno
                    <span className="text-[10px] text-slate-400 font-normal ml-auto">Clique para filtrar</span>
                </h3>
                {engagementByGroupData.length === 0 ? (
                    <p className="text-sm text-slate-400 text-center py-8">Nenhum dado disponível</p>
                ) : (
                    <ResponsiveContainer width="100%" height={Math.max(200, engagementByGroupData.length * 50)}>
                        <BarChart data={engagementByGroupData} layout="vertical" margin={{ top: 0, right: 10, left: 0, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
                            <XAxis type="number" tick={{ fontSize: 11, fill: '#94a3b8' }} tickLine={false} axisLine={false} allowDecimals={false} />
                            <YAxis dataKey="group" type="category" tick={{ fontSize: 12, fill: '#64748b', fontWeight: 600 }} width={80} tickLine={false} axisLine={false} />
                            <Tooltip content={customTooltip} cursor={{ fill: 'transparent', stroke: 'none' }} />
                            <Bar dataKey="conformes" name="Conformes" stackId="a" fill="#10b981" radius={[0, 0, 0, 0]} cursor="pointer"
                                activeBar={false}
                                onClick={(data: any) => handleChartClick('group', data.group, data.group)}
                            >
                                {engagementByGroupData.map((entry) => (
                                    <Cell key={entry.group} fillOpacity={getOpacity('group', entry.group)} />
                                ))}
                            </Bar>
                            <Bar dataKey="naoConformes" name="Não Conformes" stackId="a" fill="#ef4444" radius={[0, 4, 4, 0]} cursor="pointer"
                                activeBar={false}
                                onClick={(data: any) => handleChartClick('group', data.group, data.group)}
                            >
                                {engagementByGroupData.map((entry) => (
                                    <Cell key={entry.group} fillOpacity={getOpacity('group', entry.group)} />
                                ))}
                            </Bar>
                        </BarChart>
                    </ResponsiveContainer>
                )}
            </div>

            {/* ============================================================
                 Seção: POR ROTA
            ============================================================ */}
            {routes.length > 0 && (
                <div className="space-y-5">
                    <h2 className="text-base font-bold text-slate-700 flex items-center gap-2 mt-2">
                        <span className="w-1 h-5 rounded-full bg-blue-500 inline-block" />
                        Rotas de Inspeção
                    </h2>

                    {/* Cards de completude por rota */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                        {routes.map(route => {
                            const routeAssets = assets.filter(a => a.routeId === route.id && a.ativo !== false);
                            const inspected = routeAssets.filter(a => lastInspections[a.id]);
                            const conformes = inspected.filter(a => lastInspections[a.id]?.statusGeral);
                            const pct = routeAssets.length > 0
                                ? Math.round((inspected.length / routeAssets.length) * 100)
                                : 0;
                            const conformPct = inspected.length > 0
                                ? Math.round((conformes.length / inspected.length) * 100)
                                : 0;

                            const GROUP_BADGE_COLORS: Record<Group, string> = {
                                G1: 'bg-blue-100 text-blue-700',
                                G2: 'bg-green-100 text-green-700',
                                G3: 'bg-amber-100 text-amber-700',
                                G4: 'bg-purple-100 text-purple-700',
                                G5: 'bg-rose-100 text-rose-700',
                                ADM: 'bg-slate-100 text-slate-700',
                            };

                            return (
                                <div key={route.id} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                                    <div className="flex items-center gap-2 mb-3">
                                        <div className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: getGroupColor(route.group) }} />
                                        <p className="font-bold text-slate-800 text-sm truncate flex-1">{route.name}</p>
                                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full flex-shrink-0 ${GROUP_BADGE_COLORS[route.group]}`}>
                                            {route.group}
                                        </span>
                                    </div>

                                    {/* Barra de completude */}
                                    <div className="mb-1 flex items-center justify-between text-xs">
                                        <span className="text-slate-500">Completude</span>
                                        <span className="font-bold text-slate-700">{inspected.length}/{routeAssets.length} ({pct}%)</span>
                                    </div>
                                    <div className="w-full bg-slate-100 rounded-full h-2 mb-3">
                                        <div
                                            className="h-2 rounded-full transition-all"
                                            style={{ width: `${pct}%`, backgroundColor: getGroupColor(route.group) }}
                                        />
                                    </div>

                                    {/* Conformidade */}
                                    <div className="flex items-center justify-between text-xs">
                                        <span className="text-slate-500">Conformidade</span>
                                        <span className={`font-bold ${conformPct >= 80 ? 'text-green-600' : conformPct >= 50 ? 'text-amber-600' : 'text-red-600'}`}>
                                            {conformPct}%
                                        </span>
                                    </div>
                                    {inspected.length === 0 && (
                                        <p className="text-[10px] text-slate-400 mt-2">Nenhuma inspeção registrada</p>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    {/* Conformidade por Rota — barra empilhada */}
                    {(() => {
                        const byRouteData = routes.map(route => {
                            const routeAssets = assets.filter(a => a.routeId === route.id && a.ativo !== false);
                            const inspected = routeAssets.filter(a => lastInspections[a.id]);
                            const conformes = inspected.filter(a => lastInspections[a.id]?.statusGeral).length;
                            const naoConformes = inspected.length - conformes;
                            return { id: route.id, name: route.name, color: getGroupColor(route.group), conformes, naoConformes, total: inspected.length };
                        }).filter(r => r.total > 0);

                        if (byRouteData.length === 0) return null;

                        return (
                            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                                <h3 className="font-bold text-slate-800 flex items-center gap-2 mb-4">
                                    <BarChart3 size={18} className="text-blue-500" />
                                    Conformidade por Rota
                                </h3>
                                <ResponsiveContainer width="100%" height={Math.max(200, byRouteData.length * 48)}>
                                    <BarChart data={byRouteData} layout="vertical" margin={{ top: 0, right: 10, left: 0, bottom: 0 }}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
                                        <XAxis type="number" tick={{ fontSize: 11, fill: '#94a3b8' }} tickLine={false} axisLine={false} allowDecimals={false} />
                                        <YAxis dataKey="name" type="category" tick={{ fontSize: 11, fill: '#64748b' }} width={140} tickLine={false} axisLine={false} />
                                        <Tooltip formatter={(v: any, name: any) => [v, name === 'conformes' ? 'Conformes' : 'Não Conformes']} />
                                        <Bar dataKey="conformes" name="Conformes" stackId="a" fill="#10b981" radius={[0, 0, 0, 0]} />
                                        <Bar dataKey="naoConformes" name="Não Conformes" stackId="a" fill="#ef4444" radius={[0, 4, 4, 0]} />
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        );
                    })()}

                    {/* Comparativo entre Grupos */}
                    {(() => {
                        const groupMap = new Map<Group, { total: number; inspected: number; conformes: number }>();
                        routes.forEach(route => {
                            const routeAssets = assets.filter(a => a.routeId === route.id && a.ativo !== false);
                            const inspected = routeAssets.filter(a => lastInspections[a.id]);
                            const conformes = inspected.filter(a => lastInspections[a.id]?.statusGeral).length;
                            if (!groupMap.has(route.group)) groupMap.set(route.group, { total: 0, inspected: 0, conformes: 0 });
                            const g = groupMap.get(route.group)!;
                            g.total += routeAssets.length;
                            g.inspected += inspected.length;
                            g.conformes += conformes;
                        });

                        const groupData = Array.from(groupMap.entries()).map(([group, vals]) => ({
                            group,
                            completude: vals.total > 0 ? Math.round((vals.inspected / vals.total) * 100) : 0,
                            conformidade: vals.inspected > 0 ? Math.round((vals.conformes / vals.inspected) * 100) : 0,
                        })).sort((a, b) => a.group.localeCompare(b.group));

                        if (groupData.length < 2) return null;

                        return (
                            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                                <h3 className="font-bold text-slate-800 flex items-center gap-2 mb-4">
                                    <Users size={18} className="text-purple-500" />
                                    Comparativo entre Grupos
                                </h3>
                                <ResponsiveContainer width="100%" height={220}>
                                    <BarChart data={groupData} margin={{ top: 4, right: 10, left: 0, bottom: 4 }}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                                        <XAxis dataKey="group" tick={{ fontSize: 12, fill: '#64748b', fontWeight: 600 }} tickLine={false} axisLine={false} />
                                        <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} tickLine={false} axisLine={false} domain={[0, 100]} tickFormatter={v => `${v}%`} />
                                        <Tooltip formatter={(v: any, name: any) => [`${v}%`, name === 'completude' ? 'Completude' : 'Conformidade']} />
                                        <Bar dataKey="completude" name="Completude" fill="#3b82f6" radius={[4, 4, 0, 0]} maxBarSize={40} />
                                        <Bar dataKey="conformidade" name="Conformidade" fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={40} />
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        );
                    })()}

                    {/* Histórico de completude por rota */}
                    {(() => {
                        if (allInspections.length === 0) return null;

                        // Para cada dia no período, calcular quantos ativos de cada rota foram inspecionados até aquela data
                        const today = new Date();
                        const days = Math.min(typeof periodDays === 'number' ? periodDays : 30, 30);
                        const datePoints: string[] = [];
                        for (let i = days; i >= 0; i--) {
                            const d = new Date(today);
                            d.setDate(d.getDate() - i);
                            datePoints.push(d.toISOString().slice(0, 10));
                        }

                        // Inspecoes por ativo/data (latest por ativo até cada data)
                        const historyData = datePoints.map(dateStr => {
                            const cutoff = new Date(dateStr + 'T23:59:59Z');
                            const row: Record<string, string | number> = { date: dateStr.slice(5) }; // MM-DD
                            routes.forEach(route => {
                                const routeAssets = assets.filter(a => a.routeId === route.id && a.ativo !== false);
                                if (routeAssets.length === 0) { row[route.id] = 0; return; }
                                const inspected = routeAssets.filter(asset => {
                                    return allInspections.some(i =>
                                        i.assetId === asset.id && new Date(i.dataInspecao) <= cutoff
                                    );
                                });
                                row[route.id] = Math.round((inspected.length / routeAssets.length) * 100);
                            });
                            return row;
                        });

                        return (
                            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                                <h3 className="font-bold text-slate-800 flex items-center gap-2 mb-4">
                                    <TrendingUp size={18} className="text-emerald-500" />
                                    Histórico de Completude por Rota
                                    <span className="text-[10px] text-slate-400 font-normal ml-auto">% ativos inspecionados</span>
                                </h3>
                                <ResponsiveContainer width="100%" height={220}>
                                    <LineChart data={historyData} margin={{ top: 4, right: 10, left: 0, bottom: 4 }}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                                        <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#94a3b8' }} tickLine={false} axisLine={false} interval={Math.floor(days / 5)} />
                                        <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} tickLine={false} axisLine={false} domain={[0, 100]} tickFormatter={v => `${v}%`} />
                                        <Tooltip formatter={(v: any, name: any) => {
                                            const route = routes.find(r => r.id === name);
                                            return [`${v}%`, route?.name || name];
                                        }} />
                                        {routes.map((route, idx) => (
                                            <Line
                                                key={route.id}
                                                type="monotone"
                                                dataKey={route.id}
                                                stroke={getGroupColor(route.group)}
                                                strokeWidth={2}
                                                dot={false}
                                                name={route.id}
                                            />
                                        ))}
                                    </LineChart>
                                </ResponsiveContainer>
                            </div>
                        );
                    })()}
                </div>
            )}
        </div>
    );
};

export default ChecklistDashboard;
