import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Plus, Search, ClipboardList, Info, Construction, Trash2, Edit2, History, Box, Nfc, CheckSquare, Square, ClipboardCheck, ArrowLeft, Settings, ListChecks, Save, X, MapPin, List, Wifi, BarChart3, ShieldCheck, Filter, Check, Printer, Upload, Download, FileSpreadsheet, AlertCircle, CheckCircle2, AlertTriangle, RotateCcw, Route } from 'lucide-react';
import { useChecklists, useAssetInspections } from '../hooks/useChecklists';
import { useChecklistAnalytics } from '../hooks/useChecklistAnalytics';
import { ChecklistTemplate, ChecklistAsset, ChecklistInspection, UserRole, DailyAllocation } from '../types';
import { useChecklistRoutes } from '../hooks/useChecklistRoutes';
import { RouteManagementTab } from './RouteManagementTab';
import { getAssetInspectionStatus, AssetInspectionStatus } from '../utils/checklistStatusUtils';
import { useSectors } from '../hooks/useSectors';
import { useSectorUsers } from '../hooks/useSectorUsers';
import { useWorkStations } from '../hooks/useWorkStations';
import { useAllocations } from '../hooks/useAllocations';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';
import { getUserName } from '../utils/userUtils';
import { scanNfcTag, isNfcSupported } from '../utils/nfcUtils';
import { calculateDistance } from '../utils/gpsUtils';
import { hasPermission, Permission } from '../utils/permissions';
import { toLocalISOString } from '../utils/dateUtils';
import { slugify } from '../utils/stringUtils';
import { escapeHtml } from '../utils/htmlUtils';
import { downloadAssetTemplate, exportAssetsToImportExcel, parseAssetsFromExcel, AssetImportRow } from '../utils/excelImport';
import InspectionForm from './InspectionForm';
import InspectionsHistoryModal from './InspectionsHistoryModal';
import UnifiedNMModal from './UnifiedNMModal';
import ChecklistDashboard from './ChecklistDashboard';
import MobileInspectionView from './MobileInspectionView';

type Tab = 'ASSETS' | 'TEMPLATES' | 'DASHBOARD' | 'INSPECTION' | 'ROUTES';

const PRINT_COLUMNS: { key: string; label: string }[] = [
  { key: 'checklist', label: 'Checklist' },
  { key: 'posto', label: 'Posto' },
  { key: 'tag', label: 'TAG' },
  { key: 'tipo', label: 'Tipo' },
  { key: 'descricao', label: 'Descrição' },
  { key: 'localizacao', label: 'Localização' },
  { key: 'observacao', label: 'Observação' },
  { key: 'acesso', label: 'Acesso' },
  { key: 'ultima_inspecao', label: 'Última Inspeção' },
  { key: 'resultado', label: 'Resultado' },
  { key: 'problemas', label: 'Problemas' },
  { key: 'status', label: 'Status' },
];

export const CHECKLIST_TAB_SLUGS: Record<Tab, string> = {
  INSPECTION: 'inspecao',
  ASSETS: 'ativos',
  TEMPLATES: 'templates',
  DASHBOARD: 'dashboard',
  ROUTES: 'rotas',
};

export const CHECKLIST_SLUG_TO_TAB: Record<string, Tab> = Object.entries(CHECKLIST_TAB_SLUGS).reduce(
  (acc, [tab, slug]) => { acc[slug] = tab as Tab; return acc; },
  {} as Record<string, Tab>
);

interface ChecklistViewProps {
  sectorId: string;
  sectorSlug: string;
  userId: string;
  userRole: UserRole;
  employeeId?: string;
  initialTab?: Tab;
  onChangeTab?: (slug: string) => void;
  onBackToSelector: () => void;
  onActivity?: (action: string) => void;
}

const GPS_MAX_ACCURACY_METERS = 30;

const ChecklistView: React.FC<ChecklistViewProps> = ({ sectorId, sectorSlug, userId, userRole, employeeId, initialTab, onChangeTab, onBackToSelector, onActivity }) => {
  const [activeTab, setActiveTab] = useState<Tab>(initialTab || 'INSPECTION');

  // GPS sempre ativo enquanto o usuário estiver no checklist
  const [liveGps, setLiveGps] = useState<{ lat: number; lng: number } | null>(null);
  const [liveAccuracy, setLiveAccuracy] = useState<number | null>(null);
  const gpsWatchIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (!('geolocation' in navigator)) return;
    gpsWatchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        setLiveGps({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLiveAccuracy(Math.round(pos.coords.accuracy));
      },
      (err) => console.warn('GPS Watch ChecklistView:', err.message),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 }
    );
    return () => {
      if (gpsWatchIdRef.current !== null) {
        navigator.geolocation.clearWatch(gpsWatchIdRef.current);
      }
    };
  }, []);

  // Sync activeTab when URL-driven initialTab changes (back/forward navigation, direct links)
  useEffect(() => {
    if (initialTab && initialTab !== activeTab) {
      setActiveTab(initialTab);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTab]);

  const navigateTab = (tab: Tab) => {
    setActiveTab(tab);
    onChangeTab?.(CHECKLIST_TAB_SLUGS[tab]);
    const tabLabels: Record<Tab, string> = { INSPECTION: 'Inspeção', ASSETS: 'Ativos', TEMPLATES: 'Templates', DASHBOARD: 'Dashboard', ROUTES: 'Rotas' };
    onActivity?.(`Aba: ${tabLabels[tab]}`);
  };
  const [selectedStationId, setSelectedStationId] = useState<string | null>(null);
  const [showStationModal, setShowStationModal] = useState(false);
  const allocationInitializedRef = useRef(false);
  
  const [isAddingTemplate, setIsAddingTemplate] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<ChecklistTemplate | null>(null);
  const [isAddingAsset, setIsAddingAsset] = useState(false);
  const [editingAsset, setEditingAsset] = useState<ChecklistAsset | null>(null);
  const [selectedAssetForInspection, setSelectedAssetForInspection] = useState<ChecklistAsset | null>(null);
  const [selectedAssetHistory, setSelectedAssetHistory] = useState<ChecklistAsset | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterTemplateId, setFilterTemplateId] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [filterWorkstationId, setFilterWorkstationId] = useState<string>('ALL');
  const [filterResult, setFilterResult] = useState<string>('ALL');
  const [filterProblem, setFilterProblem] = useState<string>('ALL');
  const [selectedAssetIds, setSelectedAssetIds] = useState<Set<string>>(new Set());
  const [openUnifiedNM, setOpenUnifiedNM] = useState(false);
  const [showLegendModal, setShowLegendModal] = useState(false);
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [printColumns, setPrintColumns] = useState<Set<string>>(
    new Set(PRINT_COLUMNS.map(c => c.key))
  );
  const [showImportModal, setShowImportModal] = useState(false);
  const [importRows, setImportRows] = useState<AssetImportRow[]>([]);
  const [importLoading, setImportLoading] = useState(false);
  const [importSaving, setImportSaving] = useState(false);
  const [importSyncExisting, setImportSyncExisting] = useState(false);

  const {
    templates, assets, lastInspections,
    saveTemplate, isSavingTemplate,
    updateTemplate, isUpdatingTemplate,
    deleteTemplate,
    saveAsset, isSavingAsset,
    updateAsset, isUpdatingAsset,
    deleteAsset,
    saveInspection, updateInspection, isSaving, isUpdatingInspection, isLoading
  } = useChecklists(sectorId);
  const { data: allInspections = [] } = useChecklistAnalytics(sectorId);
  const { routes } = useChecklistRoutes(sectorId);
  const [inspectionForNM, setInspectionForNM] = useState<ChecklistInspection | null>(null);
  const toast = useToast();
  const confirm = useConfirm();
  const { data: sectors } = useSectors(userId);
  const { data: users } = useSectorUsers(sectorId);
  const { data: stationsData } = useWorkStations(sectorId);
  const currentSector = sectors?.find(s => s.id === sectorId);

  const todayStr = toLocalISOString(new Date());
  const allocationsQuery = useAllocations(sectorId, new Date(todayStr));
  const { data: allocations } = allocationsQuery;

  // Autodetecção do Posto e Persistência
  useEffect(() => {
    if (!currentSector) return;

    // Após a inicialização, não sobrescrever seleção manual do usuário
    if (allocationInitializedRef.current) return;

    // 1. Se o usuário está vinculado a um empregado, aguarda as alocações
    //    carregarem antes de tentar qualquer pré-seleção
    if (employeeId && !allocations?.daily) return;

    // Marca como inicializado para não sobrescrever seleções manuais posteriores
    allocationInitializedRef.current = true;

    // 2. Tenta via alocação do dia atual (prioridade máxima)
    if (allocations?.daily && employeeId) {
      const userAlloc = allocations.daily.find((a: DailyAllocation) =>
        a.employeeId === employeeId && a.date === todayStr
      );

      if (userAlloc) {
        setSelectedStationId(userAlloc.stationId);
        sessionStorage.setItem(`last_station_${sectorId}`, userAlloc.stationId);
        return;
      }
    }

    // 3. Sem alocação hoje — tenta o que está no sessionStorage
    const sessionStation = sessionStorage.getItem(`last_station_${sectorId}`);
    if (sessionStation) {
      setSelectedStationId(sessionStation);
      return;
    }

    // 4. Nada encontrado — abre modal para seleção manual
    if (activeTab === 'INSPECTION') {
      setShowStationModal(true);
    }
  }, [allocations, userId, employeeId, sectorId, currentSector, activeTab, todayStr]);

  const currentStationName = useMemo(() => {
    if (!selectedStationId || !stationsData?.shift) return 'Selecionar Posto';
    const station = stationsData.shift.find(s => s.id === selectedStationId);
    return station ? station.name : 'Selecionar Posto';
  }, [selectedStationId, stationsData]);

  const allWorkStations = [...(stationsData?.shift || []), ...(stationsData?.admin || [])];

  const outroSuggestionsByContext = useMemo(() => {
    const map = new Map<string, Set<string>>();
    const mapByChecklist = new Map<string, Set<string>>();
    const assetMap = new Map(assets.map(a => [a.id, a]));

    allInspections.forEach((insp: ChecklistInspection) => {
      const inspectionAsset = assetMap.get(insp.assetId);
      if (!inspectionAsset) return;

      const ctxKey = `${inspectionAsset.checklistId}::${inspectionAsset.workstationId || 'NONE'}`;
      if (!map.has(ctxKey)) map.set(ctxKey, new Set<string>());
      const bucket = map.get(ctxKey)!;

      if (!mapByChecklist.has(inspectionAsset.checklistId)) mapByChecklist.set(inspectionAsset.checklistId, new Set<string>());
      const checklistBucket = mapByChecklist.get(inspectionAsset.checklistId)!;

      const directOutro = insp.outroDefeito?.trim();
      if (directOutro) {
        bucket.add(directOutro);
        checklistBucket.add(directOutro);
      }

      if (Array.isArray(insp.checksRespostas)) {
        insp.checksRespostas.forEach((r: any) => {
          const itemLabel = typeof r?.item === 'string' ? r.item.trim().toUpperCase() : '';
          const isOutroItem = itemLabel === 'OUTRO' || itemLabel === 'OUTROS';
          if (isOutroItem && typeof r.observation === 'string' && r.observation.trim()) {
            const obs = r.observation.trim();
            bucket.add(obs);
            checklistBucket.add(obs);
          }
        });
      }
    });

    const sortedMap = new Map<string, string[]>();
    map.forEach((set, key) => {
      sortedMap.set(key, Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR')));
    });

    const sortedByChecklist = new Map<string, string[]>();
    mapByChecklist.forEach((set, key) => {
      sortedByChecklist.set(key, Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR')));
    });

    return { byContext: sortedMap, byChecklist: sortedByChecklist };
  }, [assets, allInspections]);

  const selectedAssetOutroSuggestions = useMemo(() => {
    if (!selectedAssetForInspection) return [] as string[];
    const ctxKey = `${selectedAssetForInspection.checklistId}::${selectedAssetForInspection.workstationId || 'NONE'}`;
    const byContext = outroSuggestionsByContext.byContext.get(ctxKey) || [];
    if (byContext.length > 0) return byContext;
    return outroSuggestionsByContext.byChecklist.get(selectedAssetForInspection.checklistId) || [];
  }, [selectedAssetForInspection, outroSuggestionsByContext]);

  // Obter papel do usuário atual
  const currentUser = users?.find(u => u.id === userId);

  // Verificar permissões
  const canManageChecklist = hasPermission(userRole, Permission.MANAGE_CHECKLIST, sectorId);

  // Calcular lista única de problemas/itens para o filtro
  const allAvailableProblems = useMemo(() => {
    const problems = new Set<string>();
    Object.values(lastInspections).forEach(inspec => {
      if (!inspec) return;
      inspec.checksRespostas?.forEach((r: any) => {
        if (r.status === 'ABRIR NOTA' || r.status === 'NÃO RESOLVIDO') {
          if (r.item === 'OUTRO' && r.observation) {
            problems.add(r.observation);
          } else {
            problems.add(r.item);
          }
        }
      });
      if (inspec.outroDefeito && !inspec.checksRespostas?.some((r: any) => r.item === 'OUTRO')) {
        problems.add(inspec.outroDefeito);
      }
      if (inspec.nfc_problem) {
        problems.add('Problema NFC');
      }
    });
    return Array.from(problems).sort();
  }, [lastInspections]);

  const getExecutorName = (userId: string) => {
    const user = users?.find(u => u.id === userId);
    return getUserName(user);
  };

  const handleCreateTemplate = async (templateData: Omit<ChecklistTemplate, 'id' | 'createdAt'>) => {
    try {
      if (editingTemplate) {
        await updateTemplate({ id: editingTemplate.id, ...templateData });
        toast.success('Modelo atualizado com sucesso!');
        setEditingTemplate(null);
      } else {
        await saveTemplate(templateData);
        toast.success('Modelo de checklist criado com sucesso!');
        setIsAddingTemplate(false);
      }
    } catch (error) {
      console.error(error);
      toast.error('Erro ao salvar modelo de checklist.');
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    const isConfirmed = await confirm({
      title: 'Remover Modelo',
      message: 'Tem certeza? Isso removerá o modelo, TODOS os ativos e TODAS as inspeções vinculadas. Esta ação não pode be undone.',
      isDanger: true,
      confirmLabel: 'REMOVER TUDO',
      cancelLabel: 'CANCELAR'
    });

    if (!isConfirmed) return;

    try {
      await deleteTemplate(id);
      toast.success('Modelo e dados vinculados removidos com sucesso.');
    } catch (error) {
      console.error(error);
      toast.error('Erro ao remover modelo.');
    }
  };

  const handleDeleteAsset = async (id: string) => {
    const isConfirmed = await confirm({
      title: 'Remover Ativo',
      message: 'Tem certeza que deseja remover este ativo? Todas as inspeções vinculadas a ele também serão excluídas.',
      isDanger: true,
      confirmLabel: 'REMOVER',
      cancelLabel: 'CANCELAR'
    });

    if (!isConfirmed) return;

    try {
      await deleteAsset(id);
      toast.success('Ativo removido com sucesso.');
    } catch (error) {
      console.error(error);
      toast.error('Erro ao remover ativo.');
    }
  };

  const handleForceReinspection = async (asset: ChecklistAsset) => {
    const isConfirmed = await confirm({
      title: 'Solicitar Reinspeção',
      message: `Deseja solicitar reinspeção do ativo ${asset.tag}? O ativo voltará a aparecer como pendente para os inspetores.`,
      confirmLabel: 'SOLICITAR',
      cancelLabel: 'CANCELAR'
    });

    if (!isConfirmed) return;

    try {
      await updateAsset({
        id: asset.id,
        detalhesValores: {
          ...(asset.detalhesValores || {}),
          reinspectionRequestedAt: new Date().toISOString()
        }
      });
      toast.success(`Reinspeção solicitada para ${asset.tag}.`);
    } catch (error) {
      console.error(error);
      toast.error('Erro ao solicitar reinspeção.');
    }
  };

  const handleCreateAsset = async (assetData: Omit<ChecklistAsset, 'id' | 'createdAt'>) => {
    try {
      if (editingAsset) {
        await updateAsset({ id: editingAsset.id, ...assetData });
        toast.success('Ativo atualizado com sucesso!');
        setEditingAsset(null);
      } else {
        await saveAsset(assetData);
        toast.success('Ativo cadastrado com sucesso!');
        setIsAddingAsset(false);
      }
    } catch (error) {
      console.error(error);
      toast.error('Erro ao salvar ativo.');
    }
  };

  const handleSaveInspection = async (inspectionData: any) => {
    try {
      await saveInspection(inspectionData);
      onActivity?.('Salvou Inspeção');
      toast.success('Inspeção registrada com sucesso!');
      setSelectedAssetForInspection(null);
    } catch (error) {
      console.error(error);
      toast.error('Erro ao registrar inspeção.');
    }
  };

  const handleSaveNM = async (nmNumero: string) => {
    if (!inspectionForNM) return;
    try {
      await updateInspection({
        id: inspectionForNM.id,
        nmNumero,
        nmDataAbertura: new Date().toISOString(),
        nmUsuarioId: userId,
        nmStatus: 'ABERTA'
      });
      toast.success('Nota de Manutenção vinculada com sucesso!');
      setInspectionForNM(null);
    } catch (error) {
      console.error(error);
      toast.error('Erro ao salvar Nota de Manutenção.');
    }
  };

  const handleSaveUnifiedNM = async (nmNumero: string) => {
    if (selectedAssetIds.size === 0) return;
    try {
      const selectedInspections = Array.from(selectedAssetIds)
        .map(id => lastInspections[id])
        .filter(inspec => inspec !== undefined && !inspec.nmNumero);

      if (selectedInspections.length === 0) {
        toast.error('Nenhum dos ativos selecionados possui uma inspeção válida para vincular nota.');
        return;
      }

      await Promise.all(selectedInspections.map(inspec =>
        updateInspection({
          id: inspec!.id,
          nmNumero,
          nmDataAbertura: new Date().toISOString(),
          nmUsuarioId: userId,
          nmStatus: 'ABERTA'
        })
      ));

      toast.success(`Nota Unificada #${nmNumero} vinculada a ${selectedInspections.length} ativos.`);
      setSelectedAssetIds(new Set());
      setOpenUnifiedNM(false);
    } catch (error) {
      console.error(error);
      toast.error('Erro ao salvar Nota Unificada.');
    }
  };

  const toggleAssetSelection = (assetId: string) => {
    const newSelection = new Set(selectedAssetIds);
    if (newSelection.has(assetId)) {
      newSelection.delete(assetId);
    } else {
      newSelection.add(assetId);
    }
    setSelectedAssetIds(newSelection);
  };

  // Apresentação de cada status. A REGRA fica em utils/checklistStatusUtils.ts:
  // o alerta de rota (popup e push) conta pendentes pela mesma função, e duas
  // leituras diferentes fariam o aviso anunciar um número que a tela não mostra.
  const STATUS_DISPLAY: Record<AssetInspectionStatus, { message: string; color: string }> = {
    UNKNOWN: { message: 'Modelo não encontrado', color: 'text-slate-400' },
    PENDING: { message: 'Pendente', color: 'text-amber-500' },
    OVERDUE: { message: 'Atrasado', color: 'text-red-500' },
    FAIL: { message: 'Falha', color: 'text-rose-600' },
    OK: { message: 'Em dia', color: 'text-green-500' },
  };

  const getAssetStatus = (asset: ChecklistAsset) => {
    const template = templates.find(t => t.id === asset.checklistId);
    const lastInspec = lastInspections[asset.id];

    const status = getAssetInspectionStatus({
      lastInspectionAt: lastInspec?.dataInspecao,
      lastInspectionOk: lastInspec?.statusGeral,
      lastInspectionChecks: lastInspec?.checksRespostas,
      lastInspectionOtherDefect: lastInspec?.outroDefeito,
      reinspectionRequestedAt: asset.detalhesValores?.reinspectionRequestedAt,
      frequencyDays: template?.config?.frequency_days,
      lockoutDays: template?.config?.lockout_days,
    });

    return { status, ...STATUS_DISPLAY[status] };
  };

  const filteredAssets = assets.filter(asset => {
    const status = getAssetStatus(asset);
    const lastInspec = lastInspections[asset.id];

    // Calcular resultado para o filtro
    let result = 'NEVER';
    if (lastInspec) {
      const hasAbrirNota = lastInspec.checksRespostas?.some((f: any) => f.status === 'ABRIR NOTA');
      const hasNaoResolvido = lastInspec.checksRespostas?.some((f: any) => f.status === 'NÃO RESOLVIDO');
      const allResolved = lastInspec.checksRespostas?.length > 0 && lastInspec.checksRespostas.every((f: any) => f.status === 'RESOLVIDO');

      if (lastInspec.nmNumero) result = 'NM ABERTA';
      else if (lastInspec.statusGeral) result = 'CONFORME';
      else if (hasAbrirNota) result = 'ABRIR NM';
      else if (hasNaoResolvido) result = 'NÃO RESOLVIDO';
      else if (allResolved) result = 'RESOLVIDO';
      else result = 'NÃO RESOLVIDO';
    }

    const matchSearch = asset.tag.toLowerCase().includes(searchTerm.toLowerCase()) ||
      asset.localizacao?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      asset.descricao?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      asset.tipo?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      asset.observacao?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchTemplate = filterTemplateId === 'ALL' || asset.checklistId === filterTemplateId;
    const matchStatus = filterStatus === 'ALL' || status.status === filterStatus;
    const matchWorkstation = filterWorkstationId === 'ALL' ? true :
      filterWorkstationId === 'NONE' ? !asset.workstationId :
        asset.workstationId === filterWorkstationId;
    const matchResult = filterResult === 'ALL' || result === filterResult;

    const matchProblem = filterProblem === 'ALL' || (() => {
      if (!lastInspec) return false;
      if (filterProblem === 'Problema NFC') return !!lastInspec.nfc_problem;
      const matchInChecks = lastInspec.checksRespostas?.some((r: any) => {
        if (r.status !== 'ABRIR NOTA' && r.status !== 'NÃO RESOLVIDO') return false;
        if (r.item === 'OUTRO' && r.observation) return r.observation === filterProblem;
        return r.item === filterProblem;
      });
      if (matchInChecks) return true;
      if (lastInspec.outroDefeito && lastInspec.outroDefeito === filterProblem) return true;
      return false;
    })();

    return matchSearch && matchTemplate && matchStatus && matchWorkstation && matchResult && matchProblem;
  });

  const handlePrintList = (selectedCols: Set<string>) => {
    const sectorName = currentSector?.name || sectorSlug;
    const now = new Date().toLocaleString('pt-BR');

    const filterLabels: string[] = [];
    if (filterTemplateId !== 'ALL') {
      const t = templates.find(t => t.id === filterTemplateId);
      if (t) filterLabels.push(`Checklist: ${t.tipo}`);
    }
    if (filterWorkstationId !== 'ALL') {
      if (filterWorkstationId === 'NONE') filterLabels.push('Posto: Sem posto vinculado');
      else {
        const ws = allWorkStations.find(w => w.id === filterWorkstationId);
        if (ws) filterLabels.push(`Posto: ${ws.name}`);
      }
    }
    if (filterResult !== 'ALL') filterLabels.push(`Resultado: ${filterResult}`);
    if (filterProblem !== 'ALL') filterLabels.push(`Problema: ${filterProblem}`);
    if (filterStatus !== 'ALL') {
      const statusMap: Record<string,string> = { PENDING: 'Pendente', FAIL: 'Falha', OVERDUE: 'Atrasado', OK: 'Em Dia' };
      filterLabels.push(`Status: ${statusMap[filterStatus] || filterStatus}`);
    }
    if (searchTerm) filterLabels.push(`Busca: "${searchTerm}"`);

    const getResultLabel = (asset: ChecklistAsset) => {
      const lastInspec = lastInspections[asset.id];
      if (!lastInspec) return { label: 'Nunca inspecionado', color: '#94a3b8' };
      const hasAbrirNota = lastInspec.checksRespostas?.some((f: any) => f.status === 'ABRIR NOTA');
      const hasNaoResolvido = lastInspec.checksRespostas?.some((f: any) => f.status === 'NÃO RESOLVIDO');
      const allResolved = lastInspec.checksRespostas?.length > 0 && lastInspec.checksRespostas.every((f: any) => f.status === 'RESOLVIDO');
      if (lastInspec.nmNumero) return { label: `NM ABERTA #${lastInspec.nmNumero}`, color: '#7c3aed' };
      if (lastInspec.statusGeral) return { label: 'CONFORME', color: '#2563eb' };
      if (hasAbrirNota) return { label: 'ABRIR NM', color: '#dc2626' };
      if (hasNaoResolvido) return { label: 'NÃO RESOLVIDO', color: '#d97706' };
      if (allResolved) return { label: 'RESOLVIDO', color: '#16a34a' };
      return { label: 'NÃO RESOLVIDO', color: '#d97706' };
    };

    const getStatusLabel = (asset: ChecklistAsset) => {
      const s = getAssetStatus(asset);
      const map: Record<string,{label:string;color:string}> = {
        OK: { label: 'Em Dia', color: '#16a34a' },
        PENDING: { label: 'Pendente', color: '#d97706' },
        FAIL: { label: 'Falha', color: '#dc2626' },
        OVERDUE: { label: 'Atrasado', color: '#7c3aed' },
      };
      return map[s.status] || { label: s.status, color: '#64748b' };
    };

    const rows = filteredAssets.map(asset => {
      const template = templates.find(t => t.id === asset.checklistId);
      const wsName = allWorkStations.find(ws => ws.id === asset.workstationId)?.name || '-';
      const lastInspec = lastInspections[asset.id];
      const result = getResultLabel(asset);
      const statusInfo = getStatusLabel(asset);
      const hasProblem = lastInspec && (
        lastInspec.checksRespostas?.some((f: any) => f.status === 'ABRIR NOTA' || f.status === 'NÃO RESOLVIDO') ||
        lastInspec.outroDefeito || lastInspec.nfc_problem
      );
      const lastInspecStr = lastInspec
        ? `${new Date(lastInspec.dataInspecao).toLocaleDateString('pt-BR')} ${new Date(lastInspec.dataInspecao).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} — ${getExecutorName(lastInspec.userId)}`
        : 'Nunca inspecionado';

      const accessCell = asset.acesso === false ? '🏗 Andaime' : '-';

      const cells: string[] = [];
      if (selectedCols.has('checklist')) cells.push(`<td>${escapeHtml(template?.tipo || '-')}</td>`);
      if (selectedCols.has('posto')) cells.push(`<td>${escapeHtml(wsName)}</td>`);
      if (selectedCols.has('tag')) cells.push(`<td><strong>${escapeHtml(asset.tag)}</strong>${!asset.ativo ? ' <span style="color:#94a3b8;font-size:10px">(Inativo)</span>' : ''}</td>`);
      if (selectedCols.has('tipo')) cells.push(`<td>${escapeHtml(asset.tipo || '-')}</td>`);
      if (selectedCols.has('descricao')) cells.push(`<td>${escapeHtml(asset.descricao || '-')}</td>`);
      if (selectedCols.has('localizacao')) cells.push(`<td>${escapeHtml(asset.localizacao || '-')}</td>`);
      if (selectedCols.has('observacao')) cells.push(`<td>${escapeHtml(asset.observacao || '-')}</td>`);
      if (selectedCols.has('acesso')) cells.push(`<td style="text-align:center">${accessCell}</td>`);
      if (selectedCols.has('ultima_inspecao')) cells.push(`<td>${escapeHtml(lastInspecStr)}</td>`);
      if (selectedCols.has('resultado')) cells.push(`<td style="color:${result.color};font-weight:bold">${escapeHtml(result.label)}</td>`);
      if (selectedCols.has('problemas')) cells.push(`<td style="text-align:center">${hasProblem ? '<span style="color:#dc2626;font-weight:bold">Pendências</span>' : '-'}</td>`);
      if (selectedCols.has('status')) cells.push(`<td style="color:${statusInfo.color};font-weight:bold">${escapeHtml(statusInfo.label)}</td>`);

      return `<tr>${cells.join('')}</tr>`;
    }).join('');

    const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>Lista de Ativos — ${escapeHtml(sectorName)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: Arial, sans-serif; font-size: 11px; color: #1e293b; padding: 20px; }
    h1 { font-size: 16px; font-weight: bold; margin-bottom: 2px; }
    .subtitle { font-size: 11px; color: #64748b; margin-bottom: 12px; }
    .filters { font-size: 10px; color: #475569; background: #f8fafc; border: 1px solid #e2e8f0; padding: 6px 10px; border-radius: 4px; margin-bottom: 14px; }
    table { width: 100%; border-collapse: collapse; }
    th { background: #1e3a5f; color: white; text-align: left; padding: 6px 8px; font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; }
    td { padding: 5px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: middle; }
    tr:nth-child(even) td { background: #f8fafc; }
    .footer { margin-top: 16px; font-size: 10px; color: #94a3b8; text-align: right; }
    @media print { body { padding: 10px; } }
  </style>
</head>
<body>
  <h1>Lista de Ativos — ${escapeHtml(sectorName)}</h1>
  <p class="subtitle">Gerado em ${escapeHtml(now)} · ${filteredAssets.length} ativo(s)</p>
  ${filterLabels.length > 0 ? `<div class="filters"><strong>Filtros:</strong> ${filterLabels.map(escapeHtml).join(' &nbsp;|&nbsp; ')}</div>` : ''}
  <table>
    <thead>
      <tr>
        ${PRINT_COLUMNS.filter(c => selectedCols.has(c.key)).map(c => `<th>${c.label}</th>`).join('')}
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="footer">GP Refino · ${escapeHtml(now)}</div>
</body>
</html>`;

    const win = window.open('', '_blank', 'width=1100,height=700');
    if (!win) return;
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 400);
  };

  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportLoading(true);
    try {
      const rows = await parseAssetsFromExcel(file, templates, allWorkStations);
      // Classificação para importação/sincronização:
      // - Com ID existente: elegível para sincronização (DUPLICATE)
      // - Sem ID e chave já existente (TAG+Checklist): DUPLICATE (não cria)
      // - Com ID inexistente: ERROR
      const existingIds = new Set(assets.map(a => a.id));
      const existingKeys = new Set(assets.map(a => `${a.tag.toUpperCase()}|${a.checklistId}`));
      const marked = rows.map(r => {
        if (r.status === 'ERROR') return r;

        if (r.assetId) {
          if (existingIds.has(r.assetId)) return { ...r, status: 'DUPLICATE' as const };
          return { ...r, status: 'ERROR' as const, errorMsg: `ID "${r.assetId}" não encontrado para sincronização` };
        }

        const key = `${r.tag.toUpperCase()}|${r.checklistId}`;
        if (existingKeys.has(key)) return { ...r, status: 'DUPLICATE' as const };
        return r;
      });
      setImportRows(marked);
    } catch (err: any) {
      toast.error(`Erro ao ler arquivo: ${err.message || err}`);
    } finally {
      setImportLoading(false);
      e.target.value = '';
    }
  };

  const handleConfirmImport = async () => {
    const toCreate = importRows.filter(r => r.status === 'NEW');
    const toSync = importSyncExisting ? importRows.filter(r => r.status === 'DUPLICATE' && !!r.assetId) : [];
    if (toCreate.length === 0 && toSync.length === 0) return;

    setImportSaving(true);
    let created = 0, updated = 0, unchanged = 0, fail = 0;

    const existingById = new Map<string, ChecklistAsset>(
      assets.map(a => [a.id, a])
    );

    for (const row of toCreate) {
      try {
        await saveAsset({
          sectorId,
          checklistId: row.checklistId!,
          tag: row.tag,
          tipo: row.tipo || undefined,
          descricao: row.descricao || undefined,
          localizacao: row.localizacao || undefined,
          observacao: row.observacao || undefined,
          workstationId: row.workstationId || undefined,
          cota: row.cota,
          acesso: row.acesso,
          ativo: row.ativo,
          detalhesValores: {},
        });
        created++;
      } catch {
        fail++;
      }
    }

    for (const row of toSync) {
      try {
        const existing = existingById.get(row.assetId);
        if (!existing) {
          fail++;
          continue;
        }

        const sameChecklistId = existing.checklistId === row.checklistId;
        const sameTag = (existing.tag || '').trim().toUpperCase() === (row.tag || '').trim().toUpperCase();
        const sameTipo = (existing.tipo || '').trim() === (row.tipo || '').trim();
        const sameDescricao = (existing.descricao || '').trim() === (row.descricao || '').trim();
        const sameLocalizacao = (existing.localizacao || '').trim() === (row.localizacao || '').trim();
        const sameObservacao = (existing.observacao || '').trim() === (row.observacao || '').trim();
        const sameWorkstationId = (existing.workstationId || '') === (row.workstationId || '');
        const sameCota = Number(existing.cota || 0) === Number(row.cota || 0);
        const sameAcesso = Boolean(existing.acesso) === Boolean(row.acesso);
        const sameAtivo = Boolean(existing.ativo) === Boolean(row.ativo);

        const hasChanges = !(
          sameChecklistId &&
          sameTag &&
          sameTipo &&
          sameDescricao &&
          sameLocalizacao &&
          sameObservacao &&
          sameWorkstationId &&
          sameCota &&
          sameAcesso &&
          sameAtivo
        );

        if (!hasChanges) {
          unchanged++;
          continue;
        }

        await updateAsset({
          id: existing.id,
          checklistId: row.checklistId!,
          tag: row.tag,
          tipo: row.tipo || undefined,
          descricao: row.descricao || undefined,
          localizacao: row.localizacao || undefined,
          observacao: row.observacao || undefined,
          workstationId: row.workstationId || undefined,
          cota: row.cota,
          acesso: row.acesso,
          ativo: row.ativo,
        });
        updated++;
      } catch {
        fail++;
      }
    }

    setImportSaving(false);
    setShowImportModal(false);
    setImportRows([]);
    setImportSyncExisting(false);

    if (created > 0) toast.success(`${created} ativo(s) novo(s) importado(s) com sucesso!`);
    if (updated > 0) toast.success(`${updated} ativo(s) sincronizado(s)/atualizado(s) com sucesso!`);
    if (unchanged > 0) toast.success(`${unchanged} ativo(s) já estavam atualizados (sem alterações).`);
    if (fail > 0) toast.error(`${fail} ativo(s) falharam ao importar.`);
  };

  const handleExportAssets = async () => {
    if (assets.length === 0) {
      toast.error('Não há ativos cadastrados para exportar.');
      return;
    }

    try {
      await exportAssetsToImportExcel(assets, templates, allWorkStations);
      toast.success(`${assets.length} ativo(s) exportado(s) para Excel.`);
    } catch (error) {
      console.error(error);
      toast.error('Erro ao exportar ativos para Excel.');
    }
  };

  return (
    <div className="flex flex-col h-full bg-slate-50">
      {/* Header */}
      <div className="bg-white border-b border-slate-200 px-6 py-3 flex items-center justify-between shadow-sm sticky top-0 z-[50]">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-3 pr-6 border-r border-slate-100">
            <div className="bg-blue-600 p-2 rounded-xl text-white shadow-lg shadow-blue-200">
              <ClipboardList size={20} />
            </div>
            <div className="hidden sm:block">
              <h1 className="text-sm font-black text-slate-800 uppercase tracking-tighter">Checklist Refino</h1>
              <p className="text-[10px] text-slate-400 font-bold uppercase">{currentSector?.name || sectorSlug}</p>
            </div>
            
            {/* Badge do Posto Selecionado */}
            {selectedStationId && (
              <div className="ml-2">
                <button
                  onClick={() => setShowStationModal(true)}
                  className="px-4 py-1.5 bg-blue-50 text-blue-600 rounded-full text-[11px] font-black uppercase flex items-center gap-2 border border-blue-100 shadow-sm hover:bg-blue-100 transition-colors"
                >
                  <MapPin size={12} className="text-blue-500" />
                  {currentStationName}
                </button>
              </div>
            )}
          </div>

          {/* Navigation Icon Buttons (formerly Tabs) */}
          <div className="flex items-center gap-1 sm:gap-2">
            {[
              { id: 'INSPECTION', icon: <ShieldCheck size={20} />, label: 'Realizar Inspeção' },
              { id: 'ASSETS', icon: <Box size={20} />, label: 'Ativos' },
              { id: 'ROUTES', icon: <Route size={20} />, label: 'Rotas de Inspeção' },
              { id: 'TEMPLATES', icon: <Settings size={20} />, label: 'Modelos de Checklist' },
              { id: 'DASHBOARD', icon: <BarChart3 size={20} />, label: 'Painel de Controle' },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => navigateTab(tab.id as Tab)}
                title={tab.label}
                className={`p-2.5 rounded-xl transition-all relative group flex items-center justify-center ${
                  activeTab === tab.id
                    ? 'bg-blue-50 text-blue-600 ring-2 ring-blue-100'
                    : 'text-slate-400 hover:bg-slate-50 hover:text-slate-600'
                }`}
              >
                {tab.icon}
                {/* Custom Tooltip */}
                <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2 py-1 bg-slate-800 text-white text-[10px] rounded font-bold opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap pointer-events-none z-50">
                  {tab.label}
                </span>
                {activeTab === tab.id && (
                  <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 bg-blue-600 rounded-full" />
                )}
              </button>
            ))}
          </div>
        </div>

        <button
          onClick={onBackToSelector}
          className="flex items-center gap-2 text-slate-500 hover:text-rose-600 transition-all font-bold text-[10px] uppercase tracking-widest bg-slate-50 px-4 py-2 rounded-xl border border-slate-100 hover:border-rose-100"
        >
          <ArrowLeft size={16} />
          <span className="hidden sm:inline">Mudar Aplicativo</span>
        </button>
      </div>

      {/* Content */}
      <div className={`flex-1 ${activeTab === 'ASSETS' ? 'flex flex-col min-h-0 overflow-hidden' : 'overflow-y-auto'} p-3 sm:p-4`}>
        {activeTab === 'INSPECTION' && currentSector && (
          <div className="h-full">
            <MobileInspectionView
              sector={currentSector}
              userId={userId}
              userRole={userRole}
              employeeId={employeeId}
              selectedStationId={selectedStationId}
              setSelectedStationId={setSelectedStationId}
              showStationModal={showStationModal}
              setShowStationModal={setShowStationModal}
              routes={routes}
              onBack={() => navigateTab('ASSETS')} // Se voltar da estação, vai para lista de ativos
              liveGps={liveGps}
              liveAccuracy={liveAccuracy}
            />
          </div>
        )}

        {activeTab === 'TEMPLATES' && (
          <div className="max-w-5xl mx-auto space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-800">Modelos de Checklist</h2>
              {canManageChecklist && (
                <button
                  onClick={() => setIsAddingTemplate(true)}
                  className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg flex items-center gap-2 transition-colors shadow-sm"
                >
                  <Plus size={18} />
                  <span className="hidden sm:inline">Novo Modelo</span>
                </button>
              )}
            </div>

            {isLoading ? (
              <div className="flex justify-center py-12">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
              </div>
            ) : templates.length === 0 ? (
              <div className="bg-white border-2 border-dashed border-slate-200 rounded-xl p-12 text-center">
                <Settings size={48} className="mx-auto text-slate-300 mb-4" />
                <p className="text-slate-500">Nenhum modelo de checklist cadastrado para este setor.</p>
                {canManageChecklist && (
                  <button
                    onClick={() => setIsAddingTemplate(true)}
                    className="mt-4 text-blue-600 font-medium hover:underline"
                  >
                    Criar o primeiro modelo
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {templates.map(template => (
                  <div key={template.id} className="bg-white p-5 rounded-xl shadow-sm border border-slate-200 hover:border-blue-300 transition-all group">
                    <div className="flex items-start justify-between">
                      <div>
                        <span className="inline-block px-2 py-0.5 bg-blue-50 text-blue-600 text-xs font-bold rounded uppercase mb-2">
                          {template.tipo}
                        </span>
                        <h3 className="font-bold text-slate-800">{template.descricao}</h3>
                      </div>
                      {canManageChecklist && (
                        <div className="p-2 text-slate-400 group-hover:text-blue-500 transition-colors flex gap-2">
                          <button
                            onClick={() => setEditingTemplate(template)}
                            className="p-1 hover:bg-blue-50 rounded text-blue-600"
                          >
                            <Edit2 size={18} />
                          </button>
                          <button
                            onClick={() => handleDeleteTemplate(template.id)}
                            className="p-1 hover:bg-red-50 rounded text-red-600"
                          >
                            <Trash2 size={18} />
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="mt-4 flex items-center gap-6 text-sm text-slate-500">
                      <div className="flex items-center gap-1">
                        <ListChecks size={14} />
                        <span>{template.checks?.length || 0} Itens</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <ClipboardList size={14} />
                        <span>{template.config?.frequency_days} dias</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'ASSETS' && (
          <div className="flex-1 max-w-full mx-auto space-y-4 sm:space-y-6 flex flex-col overflow-hidden min-h-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 shrink-0">

              <div className="flex items-center gap-2 sm:gap-3 w-full sm:w-auto overflow-hidden">
                <select
                  value={filterTemplateId}
                  onChange={e => setFilterTemplateId(e.target.value)}
                  className="hidden sm:block px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm bg-white min-w-[150px]"
                >
                  <option value="ALL">Todos os Checklists</option>
                  {templates.map(t => (
                    <option key={t.id} value={t.id}>{t.tipo}</option>
                  ))}
                </select>

                <select
                  value={filterWorkstationId}
                  onChange={e => setFilterWorkstationId(e.target.value)}
                  className="hidden sm:block px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm bg-white min-w-[150px]"
                >
                  <option value="ALL">Todos os Postos</option>
                  <option value="NONE">Sem Posto Vinculado</option>
                  {allWorkStations
                    .filter(ws => ws.type === 'SHIFT' || !ws.type)
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map(ws => (
                      <option key={ws.id} value={ws.id}>{ws.name}</option>
                    ))
                  }
                </select>

                <select
                  value={filterResult}
                  onChange={e => setFilterResult(e.target.value)}
                  className="hidden sm:block px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm bg-white min-w-[150px]"
                >
                  <option value="ALL">Todos os Resultados</option>
                  <option value="CONFORME">Conforme</option>
                  <option value="RESOLVIDO">Resolvido</option>
                  <option value="NÃO RESOLVIDO">Não Resolvido</option>
                  <option value="ABRIR NM">Abrir NM</option>
                  <option value="NM ABERTA">NM Aberta</option>
                  <option value="NEVER">Nunca Inspecionado</option>
                </select>

                <select
                  value={filterProblem}
                  onChange={e => setFilterProblem(e.target.value)}
                  className="hidden sm:block px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm bg-white min-w-[150px]"
                >
                  <option value="ALL">Todos os Problemas</option>
                  {allAvailableProblems.map(p => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>

                <select
                  value={filterStatus}
                  onChange={e => setFilterStatus(e.target.value)}
                  className="hidden sm:block px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm bg-white min-w-[150px]"
                >
                  <option value="ALL">Todos os Status</option>
                  <option value="PENDING">Pendente</option>
                  <option value="FAIL">Com Falha</option>
                  <option value="OVERDUE">Atrasado</option>
                  <option value="OK">Em dia</option>
                </select>

                <div className="relative flex-1 sm:w-64">
                  <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text" placeholder="Buscar por TAG, Local ou Descrição..."
                    value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
                    className="w-full pl-10 pr-4 py-2 border border-slate-200 rounded-xl sm:rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm bg-slate-50 sm:bg-white transition-all shadow-inner sm:shadow-none"
                  />
                </div>
                {canManageChecklist && selectedAssetIds.size > 0 && (
                  <button
                    onClick={() => { setOpenUnifiedNM(true); onActivity?.('Abriu NM Unificada'); }}
                    className="bg-purple-600 hover:bg-purple-700 text-white px-3 sm:px-4 py-2 rounded-xl sm:rounded-lg flex items-center gap-2 transition-colors shadow-sm whitespace-nowrap text-sm font-bold animate-in fade-in slide-in-from-right-2"
                  >
                    <ClipboardList size={18} />
                    <span className="hidden sm:inline">ABRIR NM UNIFICADA ({selectedAssetIds.size})</span>
                    <span className="sm:hidden">{selectedAssetIds.size}</span>
                  </button>
                )}
                <button
                  onClick={() => setShowPrintModal(true)}
                  disabled={filteredAssets.length === 0}
                  className="bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 p-2.5 sm:px-4 sm:py-2 rounded-xl sm:rounded-lg flex items-center gap-2 transition-all shadow-sm active:scale-95"
                  title="Exportar / Imprimir lista filtrada"
                >
                  <Printer size={18} />
                  <span className="hidden sm:inline whitespace-nowrap text-sm font-semibold">Imprimir</span>
                </button>
                {canManageChecklist && (
                  <>
                    <button
                      onClick={handleExportAssets}
                      className="bg-sky-50 hover:bg-sky-100 text-sky-700 p-2.5 sm:px-4 sm:py-2 rounded-xl sm:rounded-lg flex items-center gap-2 transition-all shadow-sm active:scale-95 border border-sky-200"
                      title="Exportar todos os ativos para Excel"
                    >
                      <Download size={18} />
                      <span className="hidden sm:inline whitespace-nowrap text-sm font-semibold">Exportar</span>
                    </button>
                    <button
                      onClick={() => { setImportRows([]); setImportSyncExisting(false); setShowImportModal(true); }}
                      className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 p-2.5 sm:px-4 sm:py-2 rounded-xl sm:rounded-lg flex items-center gap-2 transition-all shadow-sm active:scale-95 border border-emerald-200"
                      title="Importar ativos de planilha Excel"
                    >
                      <Upload size={18} />
                      <span className="hidden sm:inline whitespace-nowrap text-sm font-semibold">Importar</span>
                    </button>
                    <button
                      onClick={() => setIsAddingAsset(true)}
                      disabled={templates.length === 0}
                      className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white p-2.5 sm:px-4 sm:py-2 rounded-xl sm:rounded-lg flex items-center gap-2 transition-all shadow-sm active:scale-95"
                      title="Cadastrar Ativo"
                    >
                      <Plus size={20} />
                      <span className="hidden sm:inline whitespace-nowrap text-sm font-bold uppercase tracking-tight">Cadastrar Ativo</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {isLoading ? (
              <div className="flex justify-center py-12">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
              </div>
            ) : filteredAssets.length === 0 ? (
              <div className="bg-white border-2 border-dashed border-slate-200 rounded-xl p-12 text-center">
                <Box size={48} className="mx-auto text-slate-300 mb-4" />
                <p className="text-slate-500">Nenhum ativo encontrado.</p>
                {canManageChecklist && templates.length > 0 && (
                  <button
                    onClick={() => setIsAddingAsset(true)}
                    className="mt-4 text-blue-600 font-medium hover:underline"
                  >
                    Cadastrar o primeiro ativo
                  </button>
                )}
              </div>
            ) : (
              <div className="flex-1 bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden flex flex-col min-h-0">
                <div className="flex-1 overflow-auto scrollbar-thin">
                  <table className="w-full text-left text-sm border-collapse">
                    <thead className="sticky top-0 bg-slate-50 z-10 shadow-sm">
                      <tr className="border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                        <th className="px-2 py-3 text-center w-10">
                          <div className="flex justify-center">
                            <CheckSquare size={14} className="text-slate-300" />
                          </div>
                        </th>
                        <th className="px-2 py-3 text-center bg-blue-50/30">Checklist</th>
                        <th className="px-2 py-3 text-center bg-blue-50/30">Posto</th>
                        <th className="px-3 py-3 text-center bg-blue-50/30 w-[8%]">TAG</th>
                        <th className="px-3 py-3 text-center bg-blue-50/30 w-[8%]">Tipo</th>
                        <th className="px-3 py-3 text-center bg-blue-50/30 w-[15%]">Descrição</th>
                        <th className="px-3 py-3 text-center bg-blue-50/30 w-[15%]">Localização</th>
                        <th className="px-1.5 py-3 text-center bg-blue-50/30">Acesso</th>
                        <th className="px-3 py-3 text-center bg-blue-50/30 w-[15%]">Observação</th>
                        <th className="px-1.5 py-3 text-center bg-blue-50/30">GPS</th>
                        <th className="px-1.5 py-3 text-center bg-blue-50/30 border-r border-slate-100">NFC</th>
                        <th className="px-3 py-3 text-center">Última Inspeção</th>
                        <th className="px-2 py-3 text-center bg-blue-50/30 border-l border-blue-100/50">
                          <div
                            className="flex items-center justify-center gap-1.5 cursor-pointer group/header hover:text-blue-600 transition-colors"
                            onClick={() => setShowLegendModal(true)}
                            title="Ver Legenda"
                          >
                            Resultado
                            <Info size={14} className="text-slate-400 group-hover/header:text-blue-500 transition-colors" />
                          </div>
                        </th>
                        <th className="px-2 py-3 text-center bg-blue-50/30 border-r border-blue-100/50">Problemas</th>
                        <th className="px-2 py-3 text-center">Status</th>
                        <th className="px-2 py-3 text-center">Prazo</th>
                        <th className="px-2 py-3 text-center">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredAssets.map(asset => {
                        const template = templates.find(t => t.id === asset.checklistId);
                        const status = getAssetStatus(asset);
                        const lastInspec = lastInspections[asset.id];

                        return (
                          <tr key={asset.id} className={`hover:bg-slate-50 transition-colors group ${!asset.ativo ? 'bg-slate-50/50' : ''} ${selectedAssetIds.has(asset.id) ? 'bg-purple-50/30' : ''}`}>
                            <td className="px-2 py-3 text-center">
                              <button
                                onClick={() => toggleAssetSelection(asset.id)}
                                className={`p-1 rounded-md transition-colors ${selectedAssetIds.has(asset.id) ? 'text-purple-600 bg-purple-50' : 'text-slate-200 hover:text-slate-400'}`}
                              >
                                {selectedAssetIds.has(asset.id) ? <CheckSquare size={16} /> : <Square size={16} />}
                              </button>
                            </td>
                            <td className="px-2 py-3 text-center text-[10px] font-bold text-slate-500 uppercase bg-blue-50/20">
                              {template?.tipo}
                            </td>
                            <td className="px-2 py-3 text-center text-[10px] text-slate-600 font-medium bg-blue-50/20">
                              {allWorkStations.find(ws => ws.id === asset.workstationId)?.name || '-'}
                            </td>
                            <td className="px-3 py-3 text-center bg-blue-50/20">
                              <div className="flex items-center justify-center gap-2">
                                <span className={`font-bold ${!asset.ativo ? 'text-slate-400 italic' : 'text-slate-800'}`}>{asset.tag}</span>
                                {!asset.ativo && <span className="text-[9px] font-bold bg-slate-200 text-slate-500 px-1.5 py-0.5 rounded uppercase">Inativo</span>}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-center text-slate-600 bg-blue-50/20 break-words" title={asset.tipo}>
                              {asset.tipo || '-'}
                            </td>
                            <td className="px-3 py-3 text-center text-slate-600 bg-blue-50/20 break-words" title={asset.descricao}>
                              {asset.descricao || '-'}
                            </td>
                            <td className="px-3 py-3 text-center text-slate-600 bg-blue-50/20 break-words" title={asset.localizacao}>
                              <div className="flex flex-col items-center leading-tight gap-0.5">
                                <span>{asset.localizacao || '-'}</span>
                                <span className="text-[10px] text-slate-500">Cota: {asset.cota ?? 0}</span>
                              </div>
                            </td>
                            <td className="px-1.5 py-3 text-center bg-blue-50/20">
                              {!asset.acesso && (
                                <div className="flex justify-center" title="Necessita Andaime">
                                  <Construction size={14} className="text-amber-500" />
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-3 text-center text-slate-600 bg-blue-50/20 break-words" title={asset.observacao}>
                              {asset.observacao || '-'}
                            </td>
                            <td className="px-1.5 py-3 text-center bg-blue-50/20">
                              {asset.latitude && asset.longitude && (
                                <div className="flex justify-center" title="Localização GPS cadastrada">
                                  <MapPin size={14} className="text-blue-500" />
                                </div>
                              )}
                            </td>
                            <td className="px-1.5 py-3 text-center bg-blue-50/20 border-r border-slate-100">
                              {asset.tagNfc && (
                                <div className="flex justify-center" title="TAG NFC vinculada">
                                  <Nfc size={14} className="text-green-500" />
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-3 text-center whitespace-nowrap">
                              {lastInspec ? (
                                <div className="flex flex-col text-[11px] items-center">
                                  <span className="font-bold text-slate-700">{new Date(lastInspec.dataInspecao).toLocaleDateString()} às {new Date(lastInspec.dataInspecao).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                                  <span className="text-blue-600 font-medium truncate max-w-[100px]">{getExecutorName(lastInspec.userId)}</span>
                                </div>
                              ) : (
                                <span className="text-slate-300 italic text-xs">Nunca inspecionado</span>
                              )}
                            </td>
                            <td className="px-2 py-3 bg-blue-50/20 border-l border-blue-100/30">
                              {lastInspec ? (
                                <div className="flex items-center justify-center gap-2">
                                  {/* Container do Badge de Texto */}
                                  <div className="flex-shrink-0 flex items-center justify-center">
                                    {(() => {
                                      const hasAbrirNota = lastInspec.checksRespostas?.some((f: any) => f.status === 'ABRIR NOTA');
                                      const hasNaoResolvido = lastInspec.checksRespostas?.some((f: any) => f.status === 'NÃO RESOLVIDO');
                                      const allResolved = lastInspec.checksRespostas?.length > 0 && lastInspec.checksRespostas.every((f: any) => f.status === 'RESOLVIDO');

                                      if (lastInspec.nmNumero) return (
                                        <div className="flex flex-col items-center gap-1">
                                          <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 whitespace-nowrap">NM ABERTA</span>
                                          <span className="text-[9px] font-mono text-slate-500">#{lastInspec.nmNumero}</span>
                                        </div>
                                      );

                                      if (lastInspec.statusGeral) return (
                                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-blue-50 text-blue-600">CONFORME</span>
                                      );
                                      if (hasAbrirNota) {
                                        if (canManageChecklist) {
                                          return (
                                            <button
                                              onClick={() => setInspectionForNM(lastInspec)}
                                              className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-red-100 text-red-700 hover:bg-red-200 transition-colors cursor-pointer active:scale-95"
                                              title="Clique para abrir NM"
                                            >
                                              ABRIR NM
                                            </button>
                                          );
                                        }
                                        return (
                                          <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-red-50 text-red-600 whitespace-nowrap">ABRIR NM</span>
                                        );
                                      }
                                      if (hasNaoResolvido) return (
                                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 whitespace-nowrap">NÃO RESOLVIDO</span>
                                      );
                                      if (allResolved) return (
                                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-green-100 text-green-700">RESOLVIDO</span>
                                      );
                                      return (
                                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 whitespace-nowrap">NÃO RESOLVIDO</span>
                                      );
                                    })()}
                                  </div>

                                  {/* Indicadores Consolidados */}
                                  <div className="flex items-center gap-2">
                                    {/* GPS Indicator */}
                                    <div className="flex justify-center">
                                      {asset.latitude !== undefined && asset.longitude !== undefined && (
                                        <div title={
                                          lastInspec.latitude === undefined ? 'GPS não capturado' :
                                            (() => {
                                              const dist = calculateDistance(asset.latitude!, asset.longitude!, lastInspec.latitude!, lastInspec.longitude!);
                                              return `Distância: ${dist}m`;
                                            })()
                                        }>
                                          {lastInspec.latitude === undefined ? (
                                            <div className="w-2.5 h-2.5 rounded-full bg-red-500" />
                                          ) : (() => {
                                            const dist = calculateDistance(asset.latitude!, asset.longitude!, lastInspec.latitude!, lastInspec.longitude!);
                                            const radius = template?.config.radius_meters || 0;
                                            const isOk = radius > 0 ? dist <= radius : true;
                                            return (
                                              <div className="flex items-center gap-1">
                                                <div className={`w-2.5 h-2.5 rounded-full ${isOk ? 'bg-green-500' : 'bg-amber-500'}`} />
                                                <span className="text-[9px] text-slate-400">({dist}m)</span>
                                              </div>
                                            );
                                          })()}
                                        </div>
                                      )}
                                    </div>

                                    {/* NFC Indicator */}
                                    <div className="flex justify-center">
                                      {asset.tagNfc && (
                                        <div className={`flex items-center gap-0.5 border rounded px-1 py-0.5 ${lastInspec.nfc_validated ? 'bg-blue-50 border-blue-200 text-blue-600' :
                                          'bg-slate-50 border-slate-200 text-slate-400 opacity-50'
                                          }`} title={lastInspec.nfc_validated ? 'Validado via NFC' : 'Não validado'}>
                                          <Nfc size={10} />
                                          <span className="text-[8px] font-bold">NFC</span>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              ) : (
                                <span className="text-slate-300">-</span>
                              )}
                            </td>
                            <td className="px-2 py-3 bg-blue-50/20 border-r border-blue-100/30">
                              {lastInspec ? (
                                <div className="flex flex-wrap gap-1 items-center justify-center py-0.5 max-w-[180px]">
                                  {(() => {
                                    const checksRespostas = lastInspec.checksRespostas || [];
                                    const problemItems = checksRespostas.filter((f: any) => f.status === 'ABRIR NOTA' || f.status === 'NÃO RESOLVIDO');
                                    const badges: { label: string; color: string }[] = [];

                                    problemItems.forEach((f: any) => {
                                      const label = f.item === 'OUTRO' && f.observation ? f.observation : f.item;
                                      badges.push({
                                        label,
                                        color: f.status === 'ABRIR NOTA' ? 'border-red-200 bg-red-50 text-red-600' : 'border-amber-200 bg-amber-50 text-amber-600'
                                      });
                                    });

                                    if (lastInspec.outroDefeito && !problemItems.some((f: any) => f.item === 'OUTRO')) {
                                      badges.push({ label: lastInspec.outroDefeito, color: 'border-amber-200 bg-amber-50 text-amber-600' });
                                    }

                                    if (lastInspec.nfc_problem) {
                                      badges.push({ label: 'Problema NFC', color: 'border-blue-200 bg-blue-50 text-blue-600' });
                                    }

                                    if (badges.length === 0) return <span className="text-slate-300">-</span>;

                                    return badges.map((b, i) => (
                                      <span key={i} className={`text-[8px] font-bold px-1.5 py-0.5 rounded-full border ${b.color} whitespace-nowrap max-w-[160px] truncate`} title={b.label}>
                                        {b.label}
                                      </span>
                                    ));
                                  })()}
                                </div>
                              ) : (
                                <span className="text-slate-300">-</span>
                              )}
                            </td>
                            <td className="px-2 py-3 text-center">
                              <span className={`text-[10px] font-bold uppercase px-2 py-1 rounded-full ${status.status === 'OK' ? 'bg-green-100 text-green-700' :
                                status.status === 'OVERDUE' ? 'bg-red-100 text-red-700' :
                                  status.status === 'FAIL' ? 'bg-rose-100 text-rose-700' :
                                    'bg-amber-100 text-amber-700'
                                }`}>
                                {status.message}
                              </span>
                            </td>
                            <td className="px-2 py-3 text-center">
                              {(() => {
                                if (!template || !lastInspec) return <span className="text-slate-300">-</span>;
                                const daysSince = Math.floor((new Date().getTime() - new Date(lastInspec.dataInspecao).getTime()) / (1000 * 60 * 60 * 24));
                                const daysLeft = template.config.frequency_days - daysSince;
                                if (status.status === 'OVERDUE') return <span className="text-xs font-bold text-red-600">{Math.abs(daysLeft)}d atrás</span>;
                                if (status.status === 'FAIL') return <span className="text-xs font-bold text-rose-600">Falha</span>;
                                if (daysLeft <= 0) return <span className="text-xs font-bold text-red-600">Hoje</span>;
                                return (
                                  <span className={`text-xs font-bold ${daysLeft <= 2 ? 'text-amber-600' : 'text-green-600'}`}>
                                    {daysLeft}d
                                  </span>
                                );
                              })()}
                            </td>
                            <td className="px-2 py-3 text-center">
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  onClick={() => setSelectedAssetHistory(asset)}
                                  title="Histórico de Inspeções"
                                  className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                                >
                                  <List size={18} />
                                </button>
                                {canManageChecklist && (
                                  <>
                                    {status.status === 'OK' && (
                                      <button
                                        onClick={() => handleForceReinspection(asset)}
                                        title="Solicitar Reinspeção"
                                        className="p-1.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors"
                                      >
                                        <RotateCcw size={16} />
                                      </button>
                                    )}
                                    <button
                                      onClick={() => setEditingAsset(asset)}
                                      title="Editar Ativo"
                                      className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg"
                                    >
                                      <Edit2 size={16} />
                                    </button>
                                    <button
                                      onClick={() => handleDeleteAsset(asset.id)}
                                      title="Remover Ativo"
                                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg"
                                    >
                                      <Trash2 size={16} />
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

          </div>
        )}

        {activeTab === 'ROUTES' && (
          <RouteManagementTab
            sectorId={sectorId}
            assets={assets}
            templates={templates}
          />
        )}

        {activeTab === 'DASHBOARD' && (
          <ChecklistDashboard
            sectorId={sectorId}
            templates={templates}
            assets={assets}
            lastInspections={lastInspections}
            workStations={stationsData?.shift || []}
            routes={routes}
          />
        )}
      </div>

      {/* New Template Modal */}
      {(isAddingTemplate || editingTemplate) && (
        <TemplateForm
          sectorId={sectorId}
          initialData={editingTemplate || undefined}
          onSave={handleCreateTemplate}
          onCancel={() => {
            setIsAddingTemplate(false);
            setEditingTemplate(null);
          }}
          isSaving={isSavingTemplate || isUpdatingTemplate}
        />
      )}

      {/* New Asset Modal */}
      {(isAddingAsset || editingAsset) && (
        <AssetForm
          sectorId={sectorId}
          templates={templates}
          assets={assets}
          workStations={allWorkStations}
          initialData={editingAsset || undefined}
          onSave={handleCreateAsset}
          onCancel={() => {
            setIsAddingAsset(false);
            setEditingAsset(null);
          }}
          isSaving={isSavingAsset || isUpdatingAsset}
          liveGps={liveGps}
          liveAccuracy={liveAccuracy}
        />
      )}

      {/* Inspection Modal */}
      {selectedAssetForInspection && (
        <InspectionForm
          asset={selectedAssetForInspection}
          template={templates.find(t => t.id === selectedAssetForInspection.checklistId)!}
          outroSuggestions={selectedAssetOutroSuggestions}
          userId={userId}
          onSave={handleSaveInspection}
          onCancel={() => setSelectedAssetForInspection(null)}
          isSaving={isSaving}
        />
      )}

      {/* Maintenance Note Modal */}
      {inspectionForNM && (
        <MaintenanceNoteModal
          inspection={inspectionForNM}
          onSave={handleSaveNM}
          onCancel={() => setInspectionForNM(null)}
          isSaving={isUpdatingInspection}
        />
      )}


      {/* History Modal */}
      {selectedAssetHistory && (
        <InspectionsHistoryModal
          asset={selectedAssetHistory}
          onClose={() => setSelectedAssetHistory(null)}
        />
      )}

      {/* Unified Maintenance Note Modal */}
      {openUnifiedNM && (
        <UnifiedNMModal
          selectedAssets={assets.filter(a => selectedAssetIds.has(a.id))}
          lastInspections={lastInspections}
          workstations={allWorkStations}
          onClose={() => setOpenUnifiedNM(false)}
          onConfirm={handleSaveUnifiedNM}
        />
      )}
      {/* Import Modal */}
      {showImportModal && (
        <div className="fixed inset-0 h-viewport bg-slate-900/50 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl flex flex-col overflow-hidden animate-in zoom-in duration-200 max-h-[90vh]">
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <FileSpreadsheet size={20} className="text-emerald-600" />
                <h2 className="font-bold text-slate-800">Importar Ativos via Excel</h2>
              </div>
              <button onClick={() => { setShowImportModal(false); setImportRows([]); setImportSyncExisting(false); }} className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-100">
                <X size={18} />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-auto px-5 py-4 space-y-4">
              {/* Introdução + botões */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-slate-600">Selecione um arquivo Excel (.xlsx) com os ativos. Colunas obrigatórias: <strong>TAG</strong> e <strong>Checklist</strong>. Para sincronização, utilize também a coluna <strong>ID</strong>.</p>
                </div>
                <button
                  onClick={() => downloadAssetTemplate(templates, allWorkStations)}
                  className="flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-sm text-slate-600 font-medium transition-colors whitespace-nowrap"
                >
                  <FileSpreadsheet size={15} className="text-emerald-600" />
                  Baixar modelo
                </button>
                <label className="flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer transition-colors whitespace-nowrap">
                  <Upload size={15} />
                  {importRows.length > 0 ? 'Trocar arquivo' : 'Selecionar arquivo'}
                  <input type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportFileChange} />
                </label>
              </div>

              {importRows.length > 0 && (
                <label className="inline-flex items-center gap-2 text-sm text-slate-700 bg-sky-50 border border-sky-200 px-3 py-2 rounded-lg">
                  <input
                    type="checkbox"
                    checked={importSyncExisting}
                    onChange={e => setImportSyncExisting(e.target.checked)}
                    className="w-4 h-4 accent-sky-600 rounded"
                  />
                  Sincronizar itens existentes (atualizar apenas por ID)
                </label>
              )}

              {importLoading && (
                <div className="flex justify-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-600" />
                </div>
              )}

              {/* Pré-visualização */}
              {!importLoading && importRows.length > 0 && (() => {
                const newCount = importRows.filter(r => r.status === 'NEW').length;
                const dupCount = importRows.filter(r => r.status === 'DUPLICATE').length;
                const errCount = importRows.filter(r => r.status === 'ERROR').length;
                return (
                  <>
                    {/* Resumo */}
                    <div className="flex flex-wrap gap-3">
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-lg">
                        <CheckCircle2 size={15} /> {newCount} novo(s)
                      </div>
                      {dupCount > 0 && (
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-amber-700 bg-amber-50 px-3 py-1.5 rounded-lg">
                          <AlertTriangle size={15} /> {dupCount} duplicado(s)
                        </div>
                      )}
                      {errCount > 0 && (
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-red-700 bg-red-50 px-3 py-1.5 rounded-lg">
                          <AlertCircle size={15} /> {errCount} com erro
                        </div>
                      )}
                    </div>

                    {/* Tabela */}
                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <div className="overflow-auto max-h-72">
                        <table className="w-full text-xs text-left border-collapse">
                          <thead className="sticky top-0 bg-slate-50 z-10">
                            <tr className="border-b border-slate-200 text-slate-500 uppercase text-[10px] font-bold">
                              <th className="px-2 py-2 text-center w-10">#</th>
                              <th className="px-3 py-2">ID</th>
                              <th className="px-3 py-2">TAG</th>
                              <th className="px-3 py-2">Checklist</th>
                              <th className="px-3 py-2">Tipo</th>
                              <th className="px-3 py-2">Descrição</th>
                              <th className="px-3 py-2">Localização</th>
                              <th className="px-3 py-2">Observação</th>
                              <th className="px-3 py-2">Posto</th>
                              <th className="px-2 py-2 text-center">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {importRows.map(r => (
                              <tr key={r.rowNumber} className={`
                                ${r.status === 'NEW' ? 'bg-emerald-50/40' : ''}
                                ${r.status === 'DUPLICATE' ? 'bg-amber-50/40' : ''}
                                ${r.status === 'ERROR' ? 'bg-red-50/40' : ''}
                              `}>
                                <td className="px-2 py-2 text-center text-slate-400">{r.rowNumber}</td>
                                <td className="px-3 py-2 text-slate-500 truncate max-w-[180px]">{r.assetId || '-'}</td>
                                <td className="px-3 py-2 font-bold text-slate-800">{r.tag || <span className="text-slate-300 italic">vazia</span>}</td>
                                <td className="px-3 py-2 text-slate-600">{r.checklistTipo || '-'}</td>
                                <td className="px-3 py-2 text-slate-500 truncate max-w-[120px]">{r.tipo || '-'}</td>
                                <td className="px-3 py-2 text-slate-500 truncate max-w-[140px]">{r.descricao || '-'}</td>
                                <td className="px-3 py-2 text-slate-500 truncate max-w-[140px]">{r.localizacao || '-'}</td>
                                <td className="px-3 py-2 text-slate-500 truncate max-w-[180px]">{r.observacao || '-'}</td>
                                <td className="px-3 py-2 text-slate-500">{r.postoName || '-'}</td>
                                <td className="px-2 py-2 text-center">
                                  {r.status === 'NEW' && (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                                      <CheckCircle2 size={10} /> Novo
                                    </span>
                                  )}
                                  {r.status === 'DUPLICATE' && (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-100 text-amber-700" title={r.assetId ? 'ID existente encontrado: elegível para sincronização' : 'Já existe um ativo com esta TAG neste Checklist'}>
                                      <AlertTriangle size={10} /> {r.assetId ? (importSyncExisting ? 'Atualizar (ID)' : 'Existente (ID)') : 'Duplicado'}
                                    </span>
                                  )}
                                  {r.status === 'ERROR' && (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-red-100 text-red-700" title={r.errorMsg}>
                                      <AlertCircle size={10} /> Erro
                                    </span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-t border-slate-100 bg-slate-50/50">
              <p className="text-xs text-slate-400">
                {importRows.length > 0 && (importSyncExisting
                  ? 'Erros serão ignorados. Sincronização atualizará apenas linhas com ID válido.'
                  : 'Duplicados e erros serão ignorados.')}
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => { setShowImportModal(false); setImportRows([]); setImportSyncExisting(false); }}
                  className="px-4 py-2 text-sm text-slate-600 font-semibold rounded-lg hover:bg-slate-200 transition-colors"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleConfirmImport}
                  disabled={importSaving || importRows.filter(r => r.status === 'NEW' || (importSyncExisting && r.status === 'DUPLICATE' && !!r.assetId)).length === 0}
                  className="px-4 py-2 text-sm text-white font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 rounded-lg flex items-center gap-2 transition-colors"
                >
                  {importSaving ? (
                    <><div className="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin" /> Importando...</>
                  ) : (
                    <><Upload size={15} /> Importar {importRows.filter(r => r.status === 'NEW' || (importSyncExisting && r.status === 'DUPLICATE' && !!r.assetId)).length} ativo(s)</>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Print Columns Modal */}
      {showPrintModal && (
        <div className="fixed inset-0 h-viewport bg-slate-900/50 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm flex flex-col overflow-hidden animate-in zoom-in duration-200">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Printer size={18} className="text-slate-600" />
                <h2 className="font-bold text-slate-800 text-sm">Selecionar Colunas para Impressão</h2>
              </div>
              <button onClick={() => setShowPrintModal(false)} className="text-slate-400 hover:text-slate-600 transition-colors p-1 rounded-lg hover:bg-slate-100">
                <X size={18} />
              </button>
            </div>
            <div className="px-5 py-4 flex flex-col gap-2">
              {/* Atalhos */}
              <div className="flex gap-2 mb-1">
                <button
                  onClick={() => setPrintColumns(new Set(PRINT_COLUMNS.map(c => c.key)))}
                  className="text-xs text-blue-600 font-semibold hover:underline"
                >Selecionar todas</button>
                <span className="text-slate-300">·</span>
                <button
                  onClick={() => setPrintColumns(new Set())}
                  className="text-xs text-slate-500 font-semibold hover:underline"
                >Limpar seleção</button>
              </div>
              {PRINT_COLUMNS.map(col => (
                <label key={col.key} className="flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-slate-50 cursor-pointer transition-colors">
                  <input
                    type="checkbox"
                    checked={printColumns.has(col.key)}
                    onChange={e => {
                      const next = new Set(printColumns);
                      if (e.target.checked) next.add(col.key);
                      else next.delete(col.key);
                      setPrintColumns(next);
                    }}
                    className="w-4 h-4 accent-blue-600 rounded"
                  />
                  <span className="text-sm text-slate-700 font-medium">{col.label}</span>
                </label>
              ))}
            </div>
            <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-slate-100">
              <button
                onClick={() => setShowPrintModal(false)}
                className="px-4 py-2 text-sm text-slate-600 font-semibold rounded-lg hover:bg-slate-100 transition-colors"
              >Cancelar</button>
              <button
                onClick={() => { setShowPrintModal(false); handlePrintList(printColumns); }}
                disabled={printColumns.size === 0}
                className="px-4 py-2 text-sm text-white font-bold bg-blue-600 hover:bg-blue-700 disabled:opacity-40 rounded-lg flex items-center gap-2 transition-colors"
              >
                <Printer size={15} />
                Imprimir ({filteredAssets.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Legend Modal */}
      {showLegendModal && (
        <LegendModal onClose={() => setShowLegendModal(false)} />
      )}

      {/* Station Modal Overlay */}
      {showStationModal && (
        <div className="fixed inset-0 h-viewport bg-slate-900/60 backdrop-blur-md z-[110] flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-[32px] overflow-hidden flex flex-col animate-in zoom-in duration-300">
            <div className="p-8 pb-4 text-center relative">
              <div className="w-12 h-1 bg-slate-200 rounded-full mx-auto mb-6" />
              <h2 className="text-2xl font-black text-slate-800 tracking-tight">Posto de Trabalho</h2>
              <p className="text-slate-500 text-sm mt-1">Selecione o posto para visualizar os ativos vinculados</p>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3 max-h-[60vh]">
              {(stationsData?.shift || []).map(station => (
                <button
                  key={station.id}
                  onClick={() => {
                    setSelectedStationId(station.id);
                    sessionStorage.setItem(`last_station_${sectorId}`, station.id);
                    setShowStationModal(false);
                  }}
                  className={`w-full flex items-center justify-between p-5 rounded-3xl border-2 transition-all ${selectedStationId === station.id ? 'border-blue-600 bg-blue-50 ring-4 ring-blue-50' : 'border-slate-100 hover:border-slate-200'}`}
                >
                  <span className={`font-black text-lg ${selectedStationId === station.id ? 'text-blue-700' : 'text-slate-700'}`}>{station.name}</span>
                  {selectedStationId === station.id && <div className="w-6 h-6 bg-blue-600 rounded-full flex items-center justify-center text-white"><ClipboardCheck size={14} /></div>}
                </button>
              ))}
            </div>

            <div className="px-8 py-8 border-t border-slate-50">
              <button
                disabled={!selectedStationId}
                onClick={() => setShowStationModal(false)}
                className="w-full py-4 bg-slate-800 text-white font-black rounded-2xl shadow-xl active:scale-95 transition-all disabled:opacity-50"
              >
                Confirmar Seleção
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};



interface AssetFormProps {
  sectorId: string;
  templates: ChecklistTemplate[];
  assets: ChecklistAsset[];
  workStations: any[];
  initialData?: ChecklistAsset;
  onSave: (data: Omit<ChecklistAsset, 'id' | 'createdAt'>) => void;
  onCancel: () => void;
  isSaving: boolean;
  liveGps: { lat: number; lng: number } | null;
  liveAccuracy: number | null;
}

const AssetForm: React.FC<AssetFormProps> = ({ sectorId, templates, assets, workStations, initialData, onSave, onCancel, isSaving, liveGps, liveAccuracy }) => {
  const [checklistId, setChecklistId] = useState(initialData?.checklistId || templates[0]?.id || '');
  const [workstationId, setWorkstationId] = useState(initialData?.workstationId || '');
  const [tag, setTag] = useState(initialData?.tag || '');
  const [tipo, setTipo] = useState(initialData?.tipo || '');
  const [descricao, setDescricao] = useState(initialData?.descricao || '');
  const [localizacao, setLocalizacao] = useState(initialData?.localizacao || '');
  const [observacao, setObservacao] = useState(initialData?.observacao || '');
  const [tagNfc, setTagNfc] = useState(initialData?.tagNfc || '');
  const [cota, setCota] = useState(initialData?.cota || 0);
  const [acesso, setAcesso] = useState(initialData?.acesso ?? true);
  const [ativo, setAtivo] = useState(initialData?.ativo ?? true);
  const [coords, setCoords] = useState<{ lat?: number, lng?: number }>({
    lat: initialData?.latitude,
    lng: initialData?.longitude
  });
  const [capturedAccuracy, setCapturedAccuracy] = useState<number | null>(initialData?.gpsAccuracy ?? null);
  const [detalhesValores, setDetalhesValores] = useState<Record<string, any>>(initialData?.detalhesValores || {});
  const [isReadingNfc, setIsReadingNfc] = useState(false);

  const toast = useToast();
  const confirm = useConfirm();

  const handleReadNfc = async () => {
    if (!isNfcSupported()) {
      toast.error('Web NFC não é suportado neste dispositivo/navegador.');
      return;
    }

    setIsReadingNfc(true);
    try {
      const tagResponse = await scanNfcTag();

      // Verificar se esta tag já existe em outro ativo (exceto o próprio se for edição)
      const isDuplicate = assets.some(a =>
        a.tagNfc === tagResponse &&
        (!initialData || a.id !== initialData.id)
      );

      if (isDuplicate) {
        const otherAsset = assets.find(a => a.tagNfc === tagResponse);
        toast.error(`Esta TAG NFC já está vinculada ao ativo: ${otherAsset?.tag}`);
        return;
      }

      setTagNfc(tagResponse);
      toast.success('TAG lida e vinculada com sucesso!');
    } catch (error: any) {
      toast.error(error.message || 'Erro ao ler TAG NFC.');
    } finally {
      setIsReadingNfc(false);
    }
  };

  const handleCaptureGps = () => {
    if (!liveGps || liveAccuracy === null) {
      toast.error('Aguarde o GPS obter uma leitura válida.');
      return;
    }
    if (liveAccuracy > GPS_MAX_ACCURACY_METERS) {
      toast.error(`Precisão insuficiente (±${liveAccuracy}m). Aguarde um sinal melhor (máx. ${GPS_MAX_ACCURACY_METERS}m).`);
      return;
    }
    setCoords({ lat: liveGps.lat, lng: liveGps.lng });
    setCapturedAccuracy(liveAccuracy);
    toast.success(`Localização capturada! (±${liveAccuracy}m)`);
  };

  const handleCancel = async () => {
    const hasChanges =
      checklistId !== (initialData?.checklistId || templates[0]?.id || '') ||
      workstationId !== (initialData?.workstationId || '') ||
      tag !== (initialData?.tag || '') ||
      tipo !== (initialData?.tipo || '') ||
      descricao !== (initialData?.descricao || '') ||
      localizacao !== (initialData?.localizacao || '') ||
      observacao !== (initialData?.observacao || '') ||
      tagNfc !== (initialData?.tagNfc || '') ||
      cota !== (initialData?.cota || 0) ||
      acesso !== (initialData?.acesso || false) ||
      ativo !== (initialData?.ativo ?? true) ||
      coords.lat !== initialData?.latitude ||
      coords.lng !== initialData?.longitude ||
      JSON.stringify(detalhesValores) !== JSON.stringify(initialData?.detalhesValores || {});

    if (hasChanges) {
      const ok = await confirm({
        title: 'Descartar Alterações',
        message: 'Deseja realmente descartar as alterações neste ativo? Os dados não salvos serão perdidos.',
        isDanger: true,
        confirmLabel: 'DESCARTAR',
        cancelLabel: 'CONTINUAR'
      });
      if (!ok) return;
    }
    onCancel();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      sectorId,
      checklistId,
      workstationId: workstationId || undefined,
      tag,
      tipo,
      descricao,
      localizacao,
      observacao,
      tagNfc,
      cota,
      acesso,
      ativo,
      detalhesValores,
      latitude: coords.lat,
      longitude: coords.lng,
      gpsAccuracy: capturedAccuracy ?? undefined
    });
  };

  return (
    <div className="fixed inset-0 h-viewport bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center sm:p-4">
      <div className="bg-white sm:rounded-2xl shadow-xl w-full h-full sm:h-auto sm:max-w-2xl sm:max-h-[90vh] overflow-hidden flex flex-col animate-in fade-in sm:zoom-in slide-in-from-bottom sm:slide-in-from-none duration-200">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-bold text-slate-800">
              {initialData ? 'Editar Ativo' : 'Cadastrar Novo Ativo'}
            </h2>
            {initialData && (
              <label className="flex items-center gap-2 cursor-pointer bg-slate-100 px-3 py-1 rounded-full border border-slate-200">
                <input
                  type="checkbox" checked={ativo} onChange={e => setAtivo(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span className={`text-[10px] font-bold uppercase ${ativo ? 'text-green-600' : 'text-slate-400'}`}>
                  {ativo ? 'Ativo' : 'Inativo'}
                </span>
              </label>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={handleSubmit}
              disabled={isSaving || !tag}
              className={`sm:hidden p-2 rounded-full transition-colors ${isSaving || !tag ? 'text-slate-300' : 'text-blue-600 hover:bg-blue-50'}`}
            >
              <Check size={20} />
            </button>
            <button onClick={onCancel} className="p-2 hover:bg-slate-100 rounded-lg text-slate-400">
              <X size={20} />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="col-span-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">Modelo de Checklist</label>
              <select
                value={checklistId}
                onChange={e => {
                  setChecklistId(e.target.value);
                  setDetalhesValores({});
                }}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 bg-white"
              >
                {templates.map(t => (
                  <option key={t.id} value={t.id}>{t.tipo} - {t.descricao}</option>
                ))}
              </select>
            </div>

            <div className="col-span-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">Posto de Trabalho</label>
              <select
                value={workstationId}
                onChange={e => setWorkstationId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 bg-white"
              >
                <option value="">Não vinculado</option>
                {workStations.filter(ws => ws.type === 'SHIFT' || !ws.type).map(ws => (
                  <option key={ws.id} value={ws.id}>{ws.name}</option>
                ))}
              </select>
            </div>

            <div className="col-span-1">
              <label className="block text-sm font-medium text-slate-700 mb-1">TAG / Identificação</label>
              <input
                type="text" required value={tag}
                onChange={e => setTag(e.target.value.toUpperCase())}
                maxLength={20}
                placeholder="Ex: EXT-001"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 font-bold text-blue-600 uppercase"
              />
            </div>
          </div>

          {/* Section: Manual Details */}
          <div className="bg-white border border-slate-100 rounded-xl p-4 shadow-sm space-y-4">
            <h3 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Informações de Campo</h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="col-span-1 md:col-span-4">
                <label className="block text-sm font-medium text-slate-700 mb-1">Tipo</label>
                <input
                  type="text" value={tipo}
                  onChange={e => setTipo(e.target.value)}
                  maxLength={20}
                  list="tipos-list"
                  placeholder="Ex: Válvula, Bomba, Tubulação..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                />
                <p className="text-[11px] text-slate-400 mt-1">Sugestão: utilize um tipo já usado neste posto para padronizar a base.</p>
                <datalist id="tipos-list">
                  {[...new Set(assets.filter(a => a.workstationId === workstationId).map(a => a.tipo).filter(Boolean))].sort().map((assetTipo, i) => (
                    <option key={i} value={assetTipo!} />
                  ))}
                </datalist>
              </div>

              <div className="col-span-1 md:col-span-4">
                <label className="block text-sm font-medium text-slate-700 mb-1">Descrição</label>
                <input
                  type="text" value={descricao}
                  onChange={e => setDescricao(e.target.value)}
                  maxLength={100}
                  placeholder="Ex: Válvula de controle de pressão..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div className="col-span-1 md:col-span-4">
                <label className="block text-sm font-medium text-slate-700 mb-1">Localização</label>
                <input
                  type="text" value={localizacao}
                  onChange={e => setLocalizacao(e.target.value)}
                  maxLength={50}
                  list="localizacoes-list"
                  placeholder="Ex: Prédio DC, Piso 2..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                />
                <datalist id="localizacoes-list">
                  {[...new Set(assets.filter(a => a.workstationId === workstationId).map(a => a.localizacao).filter(Boolean))].sort().map((loc, i) => (
                    <option key={i} value={loc!} />
                  ))}
                </datalist>
              </div>

              <div className="col-span-1 md:col-span-4">
                <label className="block text-sm font-medium text-slate-700 mb-1">Observação</label>
                <textarea
                  value={observacao}
                  onChange={e => setObservacao(e.target.value)}
                  maxLength={100}
                  rows={2}
                  placeholder="Observações relevantes do ativo..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                />
              </div>

              <div className="col-span-1">
                <label className="block text-sm font-medium text-slate-700 mb-1">Cota</label>
                <input
                  type="number" min="0" max="50" value={cota}
                  onChange={e => setCota(Math.min(50, Math.max(0, Number(e.target.value))))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="col-span-1">
                <label className="block text-sm font-medium text-slate-700 mb-1">Necessita andaime?</label>
                <label className="flex items-center justify-between cursor-pointer group px-3 py-2 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors w-full">
                  <input
                    type="checkbox"
                    checked={!acesso}
                    onChange={e => setAcesso(!e.target.checked)}
                    className="w-5 h-5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 transition-all cursor-pointer"
                  />
                </label>
              </div>
            </div>
          </div>

          {/* Section: Hardware Integration */}
          <div className="bg-blue-50/50 border border-blue-100 rounded-xl p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[10px] font-bold text-blue-400 uppercase tracking-widest">Hardware / Identificação Automática</h3>
              <div className="flex items-center gap-1 text-[10px] font-medium text-blue-600 bg-blue-100 px-2 py-0.5 rounded">
                <Wifi size={10} className="animate-pulse" /> AUTOMÁTICO
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="col-span-1">
                <label className="block text-sm font-medium text-slate-700 mb-1 flex items-center justify-between">
                  TAG NFC
                  {!tagNfc && <span className="text-[10px] text-slate-400 italic">Aproxime a TAG</span>}
                </label>
                <div className="relative group">
                  <Nfc size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-blue-500" />
                  <input
                    type="text" readOnly value={tagNfc}
                    placeholder={isReadingNfc ? "Aproxime a TAG agora..." : "Aguardando leitura..."}
                    className={`w-full pl-10 pr-4 py-2 bg-white border border-blue-200 rounded-lg outline-none text-blue-600 font-mono text-sm cursor-not-allowed ${isReadingNfc ? 'animate-pulse' : ''}`}
                  />
                  <button
                    type="button"
                    onClick={handleReadNfc}
                    disabled={isReadingNfc}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[10px] font-bold text-blue-600 bg-blue-100 hover:bg-blue-200 rounded disabled:opacity-50"
                  >
                    {isReadingNfc ? 'LENDO...' : 'SCAN'}
                  </button>
                </div>
              </div>

              <div className="col-span-1">
                <label className="block text-sm font-medium text-slate-700 mb-1">Localização GPS</label>

                {/* Badge de precisão ao vivo */}
                <div className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold mb-1.5 w-fit ${
                  liveAccuracy === null
                    ? 'bg-slate-100 text-slate-400'
                    : liveAccuracy <= 10
                      ? 'bg-green-100 text-green-700'
                      : liveAccuracy <= GPS_MAX_ACCURACY_METERS
                        ? 'bg-yellow-100 text-yellow-700'
                        : 'bg-red-100 text-red-600'
                }`}>
                  <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                    liveAccuracy === null
                      ? 'bg-slate-400 animate-pulse'
                      : liveAccuracy <= 10
                        ? 'bg-green-500'
                        : liveAccuracy <= GPS_MAX_ACCURACY_METERS
                          ? 'bg-yellow-500'
                          : 'bg-red-500 animate-pulse'
                  }`} />
                  {liveAccuracy === null
                    ? 'Aguardando GPS…'
                    : liveAccuracy <= 10
                      ? `Precisão: ±${liveAccuracy}m — Excelente`
                      : liveAccuracy <= GPS_MAX_ACCURACY_METERS
                        ? `Precisão: ±${liveAccuracy}m — Aceitável`
                        : `Precisão insuficiente: ±${liveAccuracy}m — Aguarde sinal melhor`
                  }
                </div>

                {/* Botão de captura */}
                <button
                  type="button"
                  onClick={handleCaptureGps}
                  disabled={liveAccuracy === null || liveAccuracy > GPS_MAX_ACCURACY_METERS}
                  className={`w-full px-4 py-2 border rounded-lg text-sm flex items-center justify-between transition-colors shadow-sm ${
                    liveAccuracy === null || liveAccuracy > GPS_MAX_ACCURACY_METERS
                      ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed'
                      : coords.lat
                        ? 'bg-white border-green-200 text-green-700 hover:bg-green-50'
                        : 'bg-white border-blue-200 text-blue-600 hover:bg-blue-50'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <MapPin size={18} />
                    <span className="font-mono text-xs">
                      {coords.lat
                        ? `${coords.lat.toFixed(6)}, ${coords.lng?.toFixed(6)}${capturedAccuracy !== null ? ` (±${capturedAccuracy}m)` : ''}`
                        : 'Obter Coordenadas'
                      }
                    </span>
                  </div>
                  {!coords.lat && <span className="text-[10px] font-bold flex-shrink-0">CAPTURAR</span>}
                  {coords.lat && <span className="text-[10px] font-bold text-green-600 flex-shrink-0">RECAPTURAR</span>}
                </button>
              </div>
            </div>
          </div>

        </form>

        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-3">
          <button
            type="button" onClick={handleCancel}
            className="px-4 py-2 text-slate-600 font-medium hover:bg-slate-200 rounded-lg transition-colors"
          >
            Cancelar
          </button>
          <button
            onClick={handleSubmit}
            disabled={isSaving || !tag}
            className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-6 py-2 rounded-lg font-bold flex items-center gap-2 shadow-md transition-all active:scale-95"
          >
            {isSaving ? (
              <span className="animate-pulse">Gravando...</span>
            ) : (
              <>{initialData ? <Save size={18} /> : <Plus size={18} />} {initialData ? 'Atualizar Ativo' : 'Salvar Ativo'}</>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};


// Sub-components
interface TemplateFormProps {
  sectorId: string;
  initialData?: ChecklistTemplate;
  onSave: (data: Omit<ChecklistTemplate, 'id' | 'createdAt'>) => void;
  onCancel: () => void;
  isSaving: boolean;
}

const TemplateForm: React.FC<TemplateFormProps> = ({ sectorId, initialData, onSave, onCancel, isSaving }) => {
  const [tipo, setTipo] = useState(initialData?.tipo || '');
  const [descricao, setDescricao] = useState(initialData?.descricao || '');
  const [checks, setChecks] = useState<{ id: number, task: string }[]>(initialData?.checks || []);
  const [config, setConfig] = useState(initialData?.config || { frequency_days: 30, lockout_days: 1 });
  const confirm = useConfirm();

  const addCheck = () => setChecks([...checks, { id: Date.now(), task: '' }]);
  const removeCheck = (id: number) => setChecks(checks.filter(c => c.id !== id));

  const handleCancel = async () => {
    const hasChanges =
      tipo !== (initialData?.tipo || '') ||
      descricao !== (initialData?.descricao || '') ||
      JSON.stringify(checks) !== JSON.stringify(initialData?.checks || []) ||
      JSON.stringify(config) !== JSON.stringify(initialData?.config || { frequency_days: 30, lockout_days: 1 });

    if (hasChanges) {
      const ok = await confirm({
        title: 'Descartar Alterações',
        message: 'Deseja realmente descartar as alterações neste modelo? Os dados não salvos serão perdidos.',
        isDanger: true,
        confirmLabel: 'DESCARTAR',
        cancelLabel: 'CONTINUAR'
      });
      if (!ok) return;
    }
    onCancel();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      sectorId,
      tipo,
      descricao,
      checks,
      config
    });
  };

  return (
    <div className="fixed inset-0 h-viewport bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col animate-in fade-in zoom-in duration-200">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-xl font-bold text-slate-800">{initialData ? 'Editar Modelo' : 'Novo Modelo de Checklist'}</h2>
          <button onClick={handleCancel} className="p-2 hover:bg-slate-100 rounded-lg text-slate-400">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-8">
          {/* Informações Básicas */}
          <div className="space-y-4">
            <h3 className="text-sm font-bold uppercase tracking-wider text-slate-400">Identificação</h3>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div className="sm:col-span-1">
                <label className="block text-sm font-medium text-slate-700 mb-1">Tipo</label>
                <input
                  type="text" required value={tipo} onChange={e => setTipo(e.target.value.toUpperCase())}
                  placeholder="Ex: PI"
                  maxLength={10}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-sm font-medium text-slate-700 mb-1">Descrição do Checklist</label>
                <input
                  type="text" required value={descricao} onChange={e => setDescricao(e.target.value)}
                  placeholder="Ex: Inspeção de Extintores de Incêndio"
                  maxLength={50}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
            </div>
          </div>

          {/* Itens do Checklist */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold uppercase tracking-wider text-slate-400">Itens de Inspeção (Verificações)</h3>
              <button
                type="button" onClick={addCheck}
                className="text-blue-600 text-sm font-semibold flex items-center gap-1 hover:bg-blue-50 px-2 py-1 rounded"
              >
                <Plus size={16} /> Adicionar Item
              </button>
            </div>
            <div className="space-y-2">
              {checks.map((c, i) => (
                <div key={c.id} className="flex gap-2 items-center animate-in slide-in-from-left-2 duration-200">
                  <span className="text-xs font-bold text-slate-400 w-6">{i + 1}.</span>
                  <input
                    type="text" required placeholder="O que deve ser verificado?" value={c.task}
                    maxLength={40}
                    onChange={e => {
                      const newC = [...checks];
                      newC[i].task = e.target.value;
                      setChecks(newC);
                    }}
                    className="flex-1 px-3 py-2 border border-slate-200 rounded-lg outline-none text-sm"
                  />
                  <button type="button" onClick={() => removeCheck(c.id)} className="p-2 text-red-400 hover:bg-red-50 rounded-lg">
                    <Trash2 size={18} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Periodicidade */}
          <div className="space-y-4">
            <h3 className="text-sm font-bold uppercase tracking-wider text-slate-400">Frequência e Regras</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Periodicidade (Dias)</label>
                <input
                  type="number" min="1" max="365" required
                  value={config.frequency_days}
                  onChange={e => {
                    const val = Number(e.target.value);
                    setConfig({
                      ...config,
                      frequency_days: val,
                      lockout_days: Math.min(config.lockout_days, val)
                    });
                  }}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Bloqueio Re-inspeção (Dias)</label>
                <input
                  type="number" min="0" max={config.frequency_days} required
                  value={config.lockout_days}
                  onChange={e => {
                    const val = Number(e.target.value);
                    setConfig({ ...config, lockout_days: Math.min(config.frequency_days, val) });
                  }}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Raio de Validação (Metros)</label>
                <input
                  type="number" min="1" max="1000" placeholder="Ex: 50"
                  value={config.radius_meters || ''}
                  onChange={e => {
                    const val = Number(e.target.value);
                    setConfig({ ...config, radius_meters: val || undefined });
                  }}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
            <p className="text-xs text-slate-500 italic">O raio de validação define a distância máxima permitida entre o fiscal e o ativo no momento da inspeção.</p>
          </div>
        </form>

        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-3">
          <button
            type="button" onClick={handleCancel}
            className="px-4 py-2 text-slate-600 font-medium hover:bg-slate-200 rounded-lg transition-colors"
          >
            Cancelar
          </button>
          <button
            onClick={handleSubmit}
            disabled={isSaving || !tipo || !descricao}
            className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-6 py-2 rounded-lg font-bold flex items-center gap-2 shadow-md transition-all active:scale-95"
          >
            {isSaving ? <span className="animate-pulse">Salvando...</span> : <><Save size={18} /> Salvar Modelo</>}
          </button>
        </div>
      </div>
    </div>
  );
};


interface MaintenanceNoteModalProps {
  inspection: ChecklistInspection;
  onSave: (nmNumero: string) => void;
  onCancel: () => void;
  isSaving: boolean;
}

const MaintenanceNoteModal: React.FC<MaintenanceNoteModalProps> = ({ inspection, onSave, onCancel, isSaving }) => {
  const [num, setNum] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (num.length > 0) {
      onSave(num);
    }
  };

  return (
    <div className="fixed inset-0 h-viewport bg-slate-900/50 backdrop-blur-sm z-[60] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md animate-in fade-in zoom-in duration-200">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-lg font-bold text-slate-800">Abrir Nota de Manutenção</h3>
          <button onClick={onCancel} className="p-2 hover:bg-slate-100 rounded-lg text-slate-400">
            <X size={20} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="bg-slate-50 border border-slate-100 rounded-xl p-4 space-y-3">
            <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest border-b border-slate-200 pb-1">Contexto da Inspeção</h4>

            {/* Itens que falharam */}
            <div className="space-y-2">
              {inspection.checksRespostas?.filter((r: any) => r.status === 'ABRIR NOTA').map((res: any, idx: number) => (
                <div key={idx} className="flex gap-2 text-xs">
                  <span className="text-red-500 font-bold">•</span>
                  <div>
                    <span className="font-bold text-slate-700">{res.item}</span>
                    {res.observation && <p className="text-slate-500 italic">"{res.observation}"</p>}
                  </div>
                </div>
              ))}

              {inspection.outroDefeito && (
                <div className="flex gap-2 text-xs">
                  <span className="text-red-500 font-bold">•</span>
                  <div>
                    <span className="font-bold text-slate-700 uppercase">Outro Defeito:</span>
                    <p className="text-slate-500 italic">"{inspection.outroDefeito}"</p>
                  </div>
                </div>
              )}

              {inspection.comment && (
                <div className="mt-2 pt-2 border-t border-slate-200">
                  <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Comentário Geral:</span>
                  <p className="text-xs text-slate-600 italic">"{inspection.comment}"</p>
                </div>
              )}
            </div>
          </div>

          <p className="text-sm text-slate-500">Informe o número da NM gerada no sistema de manutenção.</p>
          <div>
            <label className="block text-sm font-bold text-slate-700 mb-1 uppercase tracking-wider text-[10px]">Número da NM (Máx 12 dígitos)</label>
            <input
              type="text"
              required
              autoFocus
              pattern="\d*"
              maxLength={12}
              value={num}
              onChange={e => setNum(e.target.value.replace(/\D/g, ''))}
              placeholder="Ex: 1000234567"
              className="w-full px-4 py-3 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 font-mono text-lg tracking-wider"
            />
          </div>
          <div className="flex items-center gap-3 pt-4">
            <button
              type="button" onClick={onCancel}
              className="flex-1 px-4 py-3 text-slate-600 font-bold hover:bg-slate-100 rounded-xl transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSaving || num.length < 5}
              className="flex-1 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-4 py-3 rounded-xl font-bold transition-all shadow-md active:scale-95 flex items-center justify-center gap-2"
            >
              {isSaving ? <span className="animate-pulse">Salvando...</span> : <><Save size={18} /> Salvar Vínculo</>}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface LegendModalProps {
  onClose: () => void;
}

const LegendModal: React.FC<LegendModalProps> = ({ onClose }) => {
  return (
    <div className="fixed inset-0 h-viewport bg-slate-900/50 backdrop-blur-sm z-[70] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col animate-in fade-in zoom-in duration-200">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-2 text-slate-800">
            <Info size={20} className="text-blue-500" />
            <h3 className="text-lg font-bold">Legenda</h3>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-slate-100 rounded-lg text-slate-400">
            <X size={20} />
          </button>
        </div>
        <div className="overflow-y-auto flex-1 p-6 space-y-6">
          {/* STATUS */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-widest text-slate-400 mb-3">Status do Ativo</h4>
            <div className="space-y-2">
              <div className="flex items-start gap-4 p-3 hover:bg-slate-50 rounded-xl transition-colors">
                <span className="px-3 py-1 rounded-full bg-green-100 text-green-700 font-bold uppercase text-[10px] w-28 text-center flex-shrink-0">EM DIA</span>
                <p className="text-sm text-slate-600 leading-relaxed">Ativo inspecionado dentro do prazo configurado.</p>
              </div>
              <div className="flex items-start gap-4 p-3 hover:bg-slate-50 rounded-xl transition-colors">
                <span className="px-3 py-1 rounded-full bg-amber-100 text-amber-700 font-bold uppercase text-[10px] w-28 text-center flex-shrink-0">PENDENTE</span>
                <p className="text-sm text-slate-600 leading-relaxed">Prazo de inspeção vencido ou ativo ainda não foi inspecionado.</p>
              </div>
              <div className="flex items-start gap-4 p-3 hover:bg-slate-50 rounded-xl transition-colors">
                <span className="px-3 py-1 rounded-full bg-rose-100 text-rose-700 font-bold uppercase text-[10px] w-28 text-center flex-shrink-0">FALHA</span>
                <p className="text-sm text-slate-600 leading-relaxed">Última inspeção registrou não conformidades em aberto.</p>
              </div>
              <div className="flex items-start gap-4 p-3 hover:bg-slate-50 rounded-xl transition-colors">
                <span className="px-3 py-1 rounded-full bg-red-100 text-red-700 font-bold uppercase text-[10px] w-28 text-center flex-shrink-0">ATRASADO</span>
                <p className="text-sm text-slate-600 leading-relaxed">Inspeção com prazo expirado e nenhuma inspeção realizada no período.</p>
              </div>
            </div>
          </div>

          <div className="border-t border-slate-100" />

          {/* RESULTADO */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-widest text-slate-400 mb-3">Resultado da Inspeção</h4>
            <div className="space-y-2">
              <div className="flex items-start gap-4 p-3 hover:bg-slate-50 rounded-xl transition-colors">
                <span className="px-3 py-1 rounded bg-blue-50 text-blue-600 font-bold uppercase text-[10px] w-28 text-center flex-shrink-0">CONFORME</span>
                <p className="text-sm text-slate-600 leading-relaxed">Ativo inspecionado e todos os itens estão em conformidade.</p>
              </div>
              <div className="flex items-start gap-4 p-3 hover:bg-slate-50 rounded-xl transition-colors">
                <span className="px-3 py-1 rounded bg-green-100 text-green-700 font-bold uppercase text-[10px] w-28 text-center flex-shrink-0">RESOLVIDO</span>
                <p className="text-sm text-slate-600 leading-relaxed">Itens de falha identificados, mas todos foram resolvidos no momento da inspeção.</p>
              </div>
              <div className="flex items-start gap-4 p-3 hover:bg-slate-50 rounded-xl transition-colors">
                <span className="px-3 py-1 rounded bg-amber-100 text-amber-700 font-bold uppercase text-[10px] w-28 text-center flex-shrink-0">NÃO RESOLVIDO</span>
                <p className="text-sm text-slate-600 leading-relaxed">Falhas identificadas que não puderam ser resolvidas de imediato.</p>
              </div>
              <div className="flex items-start gap-4 p-3 hover:bg-slate-50 rounded-xl transition-colors">
                <span className="px-3 py-1 rounded bg-red-100 text-red-700 font-bold uppercase text-[10px] w-28 text-center flex-shrink-0">ABRIR NM</span>
                <p className="text-sm text-slate-600 leading-relaxed">Pelo menos uma falha crítica que exige a abertura de Nota de Manutenção.</p>
              </div>
              <div className="flex items-start gap-4 p-3 hover:bg-slate-50 rounded-xl transition-colors">
                <span className="px-3 py-1 rounded bg-purple-100 text-purple-700 font-bold uppercase text-[10px] w-28 text-center flex-shrink-0">NM ABERTA</span>
                <p className="text-sm text-slate-600 leading-relaxed">Nota de manutenção já foi vinculada e está em processamento.</p>
              </div>
            </div>
          </div>
        </div>
        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 rounded-b-2xl flex-shrink-0">
          <button
            onClick={onClose}
            className="w-full bg-slate-200 hover:bg-slate-300 text-slate-700 py-2 rounded-xl font-bold transition-colors"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};

export default ChecklistView;
