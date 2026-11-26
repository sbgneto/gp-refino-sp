import React, { useState, useEffect, useMemo, useRef } from 'react';
import QRCode from 'qrcode';
import {
    ArrowLeft,
    MapPin,
    Nfc,
    Search,
    Printer,
    ScanLine,
    Wifi,
    List,
    Construction,
    ClipboardCheck,
    History,
    Info,
    ChevronRight
} from 'lucide-react';
import { useChecklists, CHECKLISTS_QUERY_KEY } from '../hooks/useChecklists';
import { useChecklistAnalytics } from '../hooks/useChecklistAnalytics';
import { useAllocations } from '../hooks/useAllocations';
import { useWorkStations } from '../hooks/useWorkStations';
import { useSectorUsers } from '../hooks/useSectorUsers';
import { auditService } from '../services/AuditService';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';
import { useQueryClient } from '@tanstack/react-query';
import {
    ChecklistAsset,
    ChecklistTemplate,
    ChecklistRoute,
    Sector,
    DailyAllocation,
    WorkStationWithConfig,
    UserRole
} from '../types';
import { toLocalISOString } from '../utils/dateUtils';
import { calculateDistance } from '../utils/gpsUtils';
import { scanNfcTag, isNfcSupported } from '../utils/nfcUtils';
import { escapeHtml } from '../utils/htmlUtils';
import InspectionForm from './InspectionForm';
import InspectionsHistoryModal from './InspectionsHistoryModal';

interface MobileInspectionViewProps {
    sector: Sector;
    userId: string;
    employeeId?: string;
    userRole: UserRole;
    selectedStationId: string | null;
    setSelectedStationId: (id: string | null) => void;
    showStationModal: boolean;
    setShowStationModal: (show: boolean) => void;
    routes?: ChecklistRoute[];
    onBack: () => void;
    liveGps: { lat: number; lng: number } | null;
    liveAccuracy: number | null;
}

const MobileInspectionView: React.FC<MobileInspectionViewProps> = ({ 
    sector, 
    userId, 
    employeeId, 
    userRole, 
    selectedStationId,
    setSelectedStationId,
    showStationModal,
    setShowStationModal,
    routes = [],
    onBack,
    liveGps,
    liveAccuracy,
}) => {
    const [useGpsSort, setUseGpsSort] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedChecklistId, setSelectedChecklistId] = useState<string>('ALL');
    const [selectedLocation, setSelectedLocation] = useState<string>('ALL');
    const [selectedType, setSelectedType] = useState<string>('ALL');
    // Vem do popup de alerta de rota (App.tsx grava a chave antes de navegar).
    // Lido uma vez, na montagem, e apagado — a partir daí o filtro é do usuário.
    const [selectedRouteId, setSelectedRouteId] = useState<string>(() => {
        try {
            const key = `checklist_route_alert_${sector.id}`;
            const routeId = sessionStorage.getItem(key);
            if (routeId) {
                sessionStorage.removeItem(key);
                return routeId;
            }
        } catch {
            /* sessionStorage indisponível — segue sem pré-filtro */
        }
        return 'ALL';
    });

    // Modals state
    const [inspectingAsset, setInspectingAsset] = useState<ChecklistAsset | null>(null);
    const [historyAsset, setHistoryAsset] = useState<ChecklistAsset | null>(null);
    const [isReadingNfc, setIsReadingNfc] = useState(false);
    const [lastScannedTag, setLastScannedTag] = useState<string | null>(null);
    const [showQrModal, setShowQrModal] = useState(false);
    const [isReadingQr, setIsReadingQr] = useState(false);
    const [qrError, setQrError] = useState<string | null>(null);
    const [qrScanNonce, setQrScanNonce] = useState(0);
    const qrVideoRef = useRef<HTMLVideoElement | null>(null);
    const qrStreamRef = useRef<MediaStream | null>(null);
    const qrFrameRef = useRef<number | null>(null);

    const toast = useToast();
    const queryClient = useQueryClient();
    const today = toLocalISOString(new Date());

    // Data fetching
    const checklistData = useChecklists(sector.id);
    const {
        assets,
        templates,
        lastInspections,
        isLoading: isLoadingChecklists,
        saveInspection
    } = checklistData;
    const { data: allInspections = [] } = useChecklistAnalytics(sector.id);

    const allocationsQuery = useAllocations(sector.id, new Date(today));
    const { data: allocations, isLoading: isLoadingAllocations } = allocationsQuery;
    const { data: stationsData } = useWorkStations(sector.id);
    const { data: sectorUsers } = useSectorUsers(sector.id);

    // 2. GPS Location tracking — gerenciado pelo ChecklistView pai via props liveGps/liveAccuracy

    // 3. Asset Status Helper
    const getAssetStatus = (asset: ChecklistAsset) => {
        const lastInspection = lastInspections[asset.id];

        const template = templates.find((t: ChecklistTemplate) => t.id === asset.checklistId);
        if (!template) return { status: 'UNKNOWN', label: 'SEM TEMPLATE', color: 'bg-slate-100 text-slate-500' };

        if (!lastInspection) return { status: 'PENDING', label: 'PENDENTE', color: 'bg-amber-100 text-amber-700' };

        // Reinspeção solicitada após a última inspeção
        const reinspectionAt = asset.detalhesValores?.reinspectionRequestedAt;
        if (reinspectionAt && new Date(reinspectionAt) > new Date(lastInspection.dataInspecao)) {
            return { status: 'PENDING', label: 'REINSPEÇÃO', color: 'bg-amber-100 text-amber-700' };
        }

        const daysSince = Math.floor((new Date().getTime() - new Date(lastInspection.dataInspecao).getTime()) / (1000 * 3600 * 24));

        if (daysSince >= (template.config?.frequency_days || 1)) {
            return { status: 'OVERDUE', label: 'ATRASADO', color: 'bg-red-100 text-red-700' };
        }

        // Pendente: passou do bloqueio (pode inspecionar), mas ainda dentro da periodicidade
        if (daysSince >= (template.config?.lockout_days || 0)) {
            // Se houve problema na última inspeção, marca como FALHA ao reaparecer
            if (lastInspection.statusGeral === false) {
                return { status: 'FAIL', label: 'FALHA', color: 'bg-rose-100 text-rose-700' };
            }
            return { status: 'PENDING', label: 'PENDENTE', color: 'bg-amber-100 text-amber-700' };
        }

        return { status: 'OK', label: 'EM DIA', color: 'bg-green-100 text-green-700' };
    };

    const pendingAssets = useMemo(() => {
        return assets.filter((a: ChecklistAsset) => {
            const { status } = getAssetStatus(a);
            return status === 'PENDING' || status === 'OVERDUE' || status === 'FAIL';
        });
    }, [assets, lastInspections, templates]);

    const checklistOptions = useMemo(() => {
        let result = [...pendingAssets];

        if (selectedStationId) {
            result = result.filter((a: ChecklistAsset) => a.workstationId === selectedStationId);
        }
        if (selectedLocation !== 'ALL') {
            result = result.filter((a: ChecklistAsset) => (a.localizacao || '').trim() === selectedLocation);
        }
        if (selectedType !== 'ALL') {
            result = result.filter((a: ChecklistAsset) => (a.tipo || '').trim() === selectedType);
        }

        const checklistIds = new Set(result.map((a: ChecklistAsset) => a.checklistId));
        return templates
            .filter((t: ChecklistTemplate) => checklistIds.has(t.id))
            .sort((a: ChecklistTemplate, b: ChecklistTemplate) => a.tipo.localeCompare(b.tipo));
    }, [pendingAssets, templates, selectedStationId, selectedLocation, selectedType]);

    const locationOptions = useMemo(() => {
        let result = [...pendingAssets];

        if (selectedStationId) {
            result = result.filter((a: ChecklistAsset) => a.workstationId === selectedStationId);
        }
        if (selectedChecklistId !== 'ALL') {
            result = result.filter((a: ChecklistAsset) => a.checklistId === selectedChecklistId);
        }
        if (selectedType !== 'ALL') {
            result = result.filter((a: ChecklistAsset) => (a.tipo || '').trim() === selectedType);
        }

        const values = Array.from(new Set(
            result
                .map((a: ChecklistAsset) => (a.localizacao || '').trim())
                .filter(v => v.length > 0)
        ));
        return values.sort((a, b) => a.localeCompare(b));
    }, [pendingAssets, selectedStationId, selectedChecklistId, selectedType]);

    const typeOptions = useMemo(() => {
        let result = [...pendingAssets];

        if (selectedStationId) {
            result = result.filter((a: ChecklistAsset) => a.workstationId === selectedStationId);
        }
        if (selectedChecklistId !== 'ALL') {
            result = result.filter((a: ChecklistAsset) => a.checklistId === selectedChecklistId);
        }
        if (selectedLocation !== 'ALL') {
            result = result.filter((a: ChecklistAsset) => (a.localizacao || '').trim() === selectedLocation);
        }

        const values = Array.from(new Set(
            result
                .map((a: ChecklistAsset) => (a.tipo || '').trim())
                .filter(v => v.length > 0)
        ));
        return values.sort((a, b) => a.localeCompare(b));
    }, [pendingAssets, selectedStationId, selectedChecklistId, selectedLocation]);

    useEffect(() => {
        if (checklistOptions.length === 1 && selectedChecklistId !== checklistOptions[0].id) {
            setSelectedChecklistId(checklistOptions[0].id);
        }
    }, [checklistOptions, selectedChecklistId]);

    useEffect(() => {
        if (selectedChecklistId !== 'ALL' && !checklistOptions.some(t => t.id === selectedChecklistId)) {
            setSelectedChecklistId('ALL');
        }
    }, [selectedChecklistId, checklistOptions]);

    useEffect(() => {
        if (selectedLocation !== 'ALL' && !locationOptions.includes(selectedLocation)) {
            setSelectedLocation('ALL');
        }
    }, [selectedLocation, locationOptions]);

    useEffect(() => {
        if (selectedType !== 'ALL' && !typeOptions.includes(selectedType)) {
            setSelectedType('ALL');
        }
    }, [selectedType, typeOptions]);

    // 4. Filtering and Sorting
    const filteredAssets = useMemo(() => {
        let result = [...pendingAssets];

        // Filter by route
        if (selectedRouteId !== 'ALL') {
            result = result.filter((a: ChecklistAsset) => a.routeId === selectedRouteId);
        }

        // Filter by checklist
        if (selectedChecklistId !== 'ALL') {
            result = result.filter((a: ChecklistAsset) => a.checklistId === selectedChecklistId);
        }

        // Filter by station
        if (selectedStationId) {
            result = result.filter((a: ChecklistAsset) => a.workstationId === selectedStationId);
        }

        // Filter by location
        if (selectedLocation !== 'ALL') {
            result = result.filter((a: ChecklistAsset) => (a.localizacao || '').trim() === selectedLocation);
        }

        // Filter by type
        if (selectedType !== 'ALL') {
            result = result.filter((a: ChecklistAsset) => (a.tipo || '').trim() === selectedType);
        }

        // Search term
        if (searchTerm) {
            const lowerSearch = searchTerm.toLowerCase();
            result = result.filter((a: ChecklistAsset) =>
                a.tag.toLowerCase().includes(lowerSearch) ||
                (a.localizacao || '').toLowerCase().includes(lowerSearch) ||
                (a.tipo || '').toLowerCase().includes(lowerSearch) ||
                (a.descricao || '').toLowerCase().includes(lowerSearch) ||
                (a.observacao || '').toLowerCase().includes(lowerSearch)
            );
        }

        // Sorting
        if (useGpsSort && liveGps) {
            result.sort((a: ChecklistAsset, b: ChecklistAsset) => {
                const distA = (a.latitude && a.longitude) ? calculateDistance(liveGps.lat, liveGps.lng, a.latitude, a.longitude) : Infinity;
                const distB = (b.latitude && b.longitude) ? calculateDistance(liveGps.lat, liveGps.lng, b.latitude, b.longitude) : Infinity;
                return distA - distB;
            });
        } else {
            result.sort((a: ChecklistAsset, b: ChecklistAsset) => a.tag.localeCompare(b.tag));
        }

        return result;
    }, [pendingAssets, selectedChecklistId, selectedStationId, selectedLocation, selectedType, selectedRouteId, searchTerm, useGpsSort, liveGps]);

    const filteredCounters = useMemo(() => {
        let pendingCount = 0;
        let overdueCount = 0;

        filteredAssets.forEach((asset: ChecklistAsset) => {
            const { status } = getAssetStatus(asset);
            if (status === 'OVERDUE') {
                overdueCount += 1;
            } else {
                // Considera PENDING e FAIL como pendência para operação
                pendingCount += 1;
            }
        });

        return {
            pendingCount,
            overdueCount,
            totalCount: filteredAssets.length,
        };
    }, [filteredAssets, lastInspections, templates]);

    // 5. NFC Handle
    const handleNfcScan = async () => {
        if (!isNfcSupported()) {
            toast.error('NFC não é suportado neste dispositivo.');
            return;
        }

        setIsReadingNfc(true);
        try {
            const tag = await scanNfcTag();
            const asset = assets.find((a: ChecklistAsset) => a.tagNfc === tag);

            if (!asset) {
                toast.error('Ativo não encontrado para esta TAG NFC.');
                return;
            }

            // Validação de pendência
            const { status } = getAssetStatus(asset);
            if (status === 'OK') {
                toast.info(`O ativo ${asset.tag} já foi inspecionado e está em dia.`);
                return;
            }

            setLastScannedTag(tag);
            setInspectingAsset(asset);
            toast.success(`Ativo identificado: ${asset.tag}`);
        } catch (err: any) {
            toast.error(err.message || 'Erro na leitura NFC.');
        } finally {
            setIsReadingNfc(false);
        }
    };

    const stopQrScanner = () => {
        if (qrFrameRef.current !== null) {
            cancelAnimationFrame(qrFrameRef.current);
            qrFrameRef.current = null;
        }

        if (qrStreamRef.current) {
            qrStreamRef.current.getTracks().forEach(track => track.stop());
            qrStreamRef.current = null;
        }

        if (qrVideoRef.current) {
            qrVideoRef.current.srcObject = null;
        }
    };

    const resolveAssetFromQrPayload = (rawValue: string): { asset: ChecklistAsset | null; error: string | null } => {
        const raw = (rawValue || '').trim();
        if (!raw) {
            return { asset: null, error: 'QR inválido (conteúdo vazio).' };
        }

        const parts = raw.split('|');
        let sectorIdFromQr = '';
        let assetIdFromQr = '';
        let tagFromQr = '';

        if (parts.length >= 5 && parts[0] === 'GPREFINO' && parts[1] === 'ASSET') {
            sectorIdFromQr = parts[2] || '';
            assetIdFromQr = parts[3] || '';
            tagFromQr = parts[4] || '';
        } else {
            // Compatibilidade/fallback: tenta usar conteúdo inteiro como ID ou TAG
            assetIdFromQr = raw;
            tagFromQr = raw;
        }

        if (sectorIdFromQr && sectorIdFromQr !== sector.id) {
            return { asset: null, error: 'Este QR pertence a outro setor.' };
        }

        const byId = assetIdFromQr ? assets.find((a: ChecklistAsset) => a.id === assetIdFromQr) : undefined;
        const byTag = tagFromQr
            ? assets.find((a: ChecklistAsset) => a.tag.toUpperCase() === tagFromQr.toUpperCase())
            : undefined;

        const foundAsset = byId || byTag;
        if (!foundAsset) {
            return { asset: null, error: 'Ativo não encontrado para o QR lido.' };
        }

        const { status } = getAssetStatus(foundAsset);
        if (status === 'OK') {
            return { asset: null, error: `O ativo ${foundAsset.tag} já está em dia.` };
        }

        return { asset: foundAsset, error: null };
    };

    useEffect(() => {
        if (!showQrModal) {
            stopQrScanner();
            return;
        }

        let cancelled = false;

        const startQrScanner = async () => {
            setQrError(null);
            setIsReadingQr(true);

            try {
                if (!navigator.mediaDevices?.getUserMedia) {
                    throw new Error('Câmera não suportada neste navegador/dispositivo.');
                }

                const BarcodeDetectorCtor = (window as any).BarcodeDetector;
                if (!BarcodeDetectorCtor) {
                    throw new Error('Leitura de QR indisponível neste navegador. Use Chrome ou Edge atualizados.');
                }

                const stream = await navigator.mediaDevices.getUserMedia({
                    video: { facingMode: { ideal: 'environment' } }
                });

                if (cancelled) {
                    stream.getTracks().forEach(track => track.stop());
                    return;
                }

                qrStreamRef.current = stream;

                if (qrVideoRef.current) {
                    qrVideoRef.current.srcObject = stream;
                    await qrVideoRef.current.play();
                }

                const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
                setIsReadingQr(false);

                const scanLoop = async () => {
                    if (cancelled || !showQrModal) return;

                    try {
                        const video = qrVideoRef.current;
                        if (video && video.readyState >= 2) {
                            const barcodes = await detector.detect(video);
                            const rawValue = barcodes?.[0]?.rawValue;

                            if (rawValue) {
                                const result = resolveAssetFromQrPayload(rawValue);
                                if (result.asset) {
                                    stopQrScanner();
                                    setShowQrModal(false);
                                    setInspectingAsset(result.asset);
                                    toast.success(`QR identificado: ${result.asset.tag}`);
                                    return;
                                }

                                setQrError(result.error || 'QR inválido para inspeção.');
                                stopQrScanner();
                                setIsReadingQr(false);
                                return;
                            }
                        }
                    } catch (error) {
                        setQrError('Erro ao ler QR com a câmera.');
                        stopQrScanner();
                        setIsReadingQr(false);
                        return;
                    }

                    qrFrameRef.current = requestAnimationFrame(scanLoop);
                };

                qrFrameRef.current = requestAnimationFrame(scanLoop);
            } catch (error: any) {
                setIsReadingQr(false);
                setQrError(error?.message || 'Não foi possível iniciar a leitura do QR.');
                stopQrScanner();
            }
        };

        startQrScanner();

        return () => {
            cancelled = true;
            stopQrScanner();
        };
    }, [showQrModal, qrScanNonce]);

        const handlePrintInspectionList = async () => {
                if (filteredAssets.length === 0) {
                        toast.error('Não há ativos na lista atual para imprimir.');
                        return;
                }

            if (selectedChecklistId === 'ALL') {
                toast.error('Para imprimir, selecione apenas um checklist no filtro.');
                return;
            }

            const selectedTemplate = templates.find(t => t.id === selectedChecklistId);
            if (!selectedTemplate) {
                toast.error('Checklist selecionado não encontrado para impressão.');
                return;
            }

            const printAssets = filteredAssets.filter(a => a.checklistId === selectedChecklistId);
            if (printAssets.length === 0) {
                toast.error('Não há ativos desse checklist com os filtros atuais.');
                return;
            }

                const now = new Date();
                const generatedAt = now.toLocaleString('pt-BR');
                const stationName = selectedStationId
                        ? stationsData?.shift?.find((s: any) => s.id === selectedStationId)?.name || 'Posto selecionado'
                        : 'Todos os postos';
            const checklistName = selectedTemplate.tipo || 'Checklist selecionado';
            // Rota só entra no cabeçalho quando há uma escolhida: é ela que
            // define o roteiro que a pessoa vai levar para o campo, e sem
            // filtro de rota a linha não diria nada.
            const selectedRoute = selectedRouteId !== 'ALL'
                ? routes.find(r => r.id === selectedRouteId)
                : undefined;
            const routeLabel = selectedRoute ? `${selectedRoute.name} (${selectedRoute.group})` : '';
                const locationLabel = selectedLocation === 'ALL' ? 'Todas' : selectedLocation;
                const typeLabel = selectedType === 'ALL' ? 'Todos' : selectedType;

            const checklistItems = (selectedTemplate.checks || [])
                .map((c: any) => (c?.task || '').trim())
                .filter((task: string) => task.length > 0);

            const checklistItemsHtml = checklistItems.length > 0
                ? checklistItems.map((item: string) => `<li>${escapeHtml(item)}</li>`).join('')
                : '<li>Sem itens de verificação cadastrados.</li>';

            const qrRows = await Promise.all(printAssets.map(async (asset, index) => {
                const description = asset.descricao || '-';
                const observation = asset.observacao || '';
                const type = asset.tipo || '-';
                const location = asset.localizacao || '-';
                const cota = Number(asset.cota || 0);
                const qrPayload = `GPREFINO|ASSET|${sector.id}|${asset.id}|${asset.tag}`;
                const qrDataUrl = await QRCode.toDataURL(qrPayload, {
                    width: 96,
                    margin: 0,
                    errorCorrectionLevel: 'M'
                });

                        return `
                            <tr>
                                <td class="center">${index + 1}</td>
                    <td>${escapeHtml(asset.tag)}</td>
                    <td>${escapeHtml(type)}</td>
                    <td><strong>${escapeHtml(description)}</strong>${observation ? `<br/><span style="color:#475569;">${escapeHtml(observation)}</span>` : ''}</td>
                    <td>${escapeHtml(location)}<br/><span style="color:#475569;">Cota: ${cota}</span></td>
                                <td class="center qr-cell">
                        <img src="${qrDataUrl}" alt="QR ${escapeHtml(asset.tag)}" class="qr" />
                                </td>
                    <td class="check"></td>
                    <td class="problem"></td>
                            </tr>
                        `;
            }));
            const rows = qrRows.join('');

                const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
    <meta charset="UTF-8" />
    <title>Roteiro de Inspeção - ${escapeHtml(sector.name)}${routeLabel ? ` - ${escapeHtml(routeLabel)}` : ''}</title>
    <style>
        * { box-sizing: border-box; }
        body { font-family: Arial, sans-serif; color: #0f172a; margin: 0; padding: 16px; }
        .title { font-size: 20px; font-weight: 700; margin-bottom: 4px; }
        .subtitle { font-size: 12px; color: #475569; margin-bottom: 10px; }
        .meta {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 6px 14px;
            border: 1px solid #cbd5e1;
            border-radius: 8px;
            padding: 10px;
            margin-bottom: 10px;
            font-size: 11px;
            background: #f8fafc;
        }
        .meta strong { color: #0f172a; }
        .analysis-box {
            border: 1px solid #cbd5e1;
            border-radius: 8px;
            padding: 8px 10px;
            background: #f8fafc;
            margin-bottom: 10px;
        }
        .analysis-title {
            font-size: 11px;
            font-weight: 700;
            text-transform: uppercase;
            color: #0f172a;
            margin-bottom: 6px;
            letter-spacing: 0.03em;
        }
        .analysis-list {
            margin: 0;
            padding-left: 18px;
            font-size: 10px;
            line-height: 1.3;
            color: #334155;
            columns: 2;
            column-gap: 16px;
        }
        table {
            width: 100%;
            max-width: 100%;
            margin: 0;
            border-collapse: collapse;
            table-layout: fixed;
            font-size: 11px;
            border: 1px solid #94a3b8;
        }
        th, td {
            border: 1px solid #94a3b8;
            padding: 6px;
            vertical-align: middle;
            text-align: center;
            word-wrap: break-word;
            overflow-wrap: anywhere;
            box-sizing: border-box;
        }
        th {
            background: #e2e8f0;
            text-transform: uppercase;
            font-size: 10px;
            letter-spacing: 0.03em;
        }
        td.center { text-align: center; }
        td.check { width: 44px; min-height: 26px; }
        td.problem { min-height: 26px; }
        td.qr-cell { text-align: center; }
        .qr { width: 50px; height: 50px; display: inline-block; }
        /* Soma proposital < 100% para evitar corte da última borda por arredondamento no print */
        .w-num { width: 3.5%; }
        .w-tag { width: 11.5%; }
        .w-tipo { width: 9.5%; }
        .w-desc { width: 24.5%; }
        .w-loc { width: 11%; }
        .w-qr { width: 7.5%; }
        .w-check { width: 5%; }
        .w-problem { width: 23%; }
        .footer {
            margin-top: 10px;
            font-size: 10px;
            color: #64748b;
            text-align: right;
        }
        @media print {
            @page { size: A4 landscape; margin: 6mm; }
            body { padding: 0; }
            .no-print { display: none; }
            tr { page-break-inside: avoid; }
        }
    </style>
</head>
<body>
    <div class="title">Roteiro de Inspeção em Campo</div>
    <div class="subtitle">Setor ${escapeHtml(sector.name)} • ${printAssets.length} ativo(s) pendente(s)</div>

    <div class="meta">
        <div><strong>Gerado em:</strong> ${escapeHtml(generatedAt)}</div>
        <div><strong>Posto:</strong> ${escapeHtml(stationName)}</div>
        <div><strong>Checklist:</strong> ${escapeHtml(checklistName)}</div>
        ${routeLabel ? `<div><strong>Rota:</strong> ${escapeHtml(routeLabel)}</div>` : ''}
        <div><strong>Localização:</strong> ${escapeHtml(locationLabel)}</div>
        <div><strong>Tipo:</strong> ${escapeHtml(typeLabel)}</div>
        <div><strong>Busca:</strong> ${escapeHtml(searchTerm) || '-'}</div>
    </div>

    <div class="analysis-box">
        <div class="analysis-title">Itens a serem analisados no checklist ${escapeHtml(checklistName)}</div>
        <ul class="analysis-list">
            ${checklistItemsHtml}
        </ul>
    </div>

    <table>
        <thead>
            <tr>
                <th class="w-num">#</th>
                <th class="w-tag">TAG</th>
                <th class="w-tipo">Tipo</th>
                <th class="w-desc">Descrição / Observação</th>
                <th class="w-loc">Localização</th>
                <th class="w-qr">QR</th>
                <th class="w-check">Check</th>
                <th class="w-problem">Problema (anotação do inspetor)</th>
            </tr>
        </thead>
        <tbody>
            ${rows}
        </tbody>
    </table>

    <div class="footer">Checklist Refino • Impressão para inspeção manual em campo</div>
</body>
</html>`;

                const win = window.open('', '_blank', 'width=1200,height=800');
                if (!win) {
                        toast.error('Não foi possível abrir a janela de impressão.');
                        return;
                }

                win.document.write(html);
                win.document.close();
                win.focus();
                setTimeout(() => win.print(), 400);
        };

    if (isLoadingChecklists || isLoadingAllocations) {
        return (
            <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 text-center">
                <div className="relative">
                    <div className="w-16 h-16 border-4 border-blue-600/20 border-t-blue-600 rounded-full animate-spin"></div>
                    <ClipboardCheck className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-blue-600" size={24} />
                </div>
                <p className="mt-4 font-bold text-slate-600 animate-pulse">Carregando Ativos e Alocações...</p>
            </div>
        );
    }

    return (
        <div className="h-full overflow-y-auto bg-slate-50 flex flex-col pb-24">
            {/* Header */}
            <header className="bg-white px-4 py-3 shadow-sm sticky top-0 z-10">
                <div className="flex items-center gap-3 mb-3">
                    <div className="relative flex-1">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                        <input
                            type="text"
                            placeholder="Buscar ativos..."
                            className="w-full pl-10 pr-4 py-2.5 bg-slate-100 border-none rounded-2xl text-sm focus:ring-2 focus:ring-blue-500 outline-none transition-all shadow-inner"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                        />
                    </div>
                    <button
                        onClick={() => setUseGpsSort(!useGpsSort)}
                        className={`p-2.5 rounded-2xl shadow-lg transition-all flex-shrink-0 active:scale-95 ${useGpsSort ? 'bg-blue-600 text-white shadow-blue-200' : 'bg-white text-slate-500 border border-slate-200'}`}
                        title={useGpsSort ? 'Ordenar por Proximidade (ativo)' : 'Ordenar por TAG'}
                    >
                        <MapPin size={20} />
                    </button>

                    {/* Badge de precisão GPS ao vivo */}
                    {useGpsSort && (
                        <div className={`flex items-center gap-1 px-2.5 py-1.5 rounded-2xl text-[10px] font-bold flex-shrink-0 shadow-sm border ${
                            liveAccuracy === null
                                ? 'bg-slate-100 text-slate-400 border-slate-200'
                                : liveAccuracy <= 10
                                    ? 'bg-green-100 text-green-700 border-green-200'
                                    : liveAccuracy <= 30
                                        ? 'bg-yellow-100 text-yellow-700 border-yellow-200'
                                        : 'bg-red-100 text-red-600 border-red-200'
                        }`}>
                            <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                                liveAccuracy === null
                                    ? 'bg-slate-400 animate-pulse'
                                    : liveAccuracy <= 10
                                        ? 'bg-green-500'
                                        : liveAccuracy <= 30
                                            ? 'bg-yellow-500'
                                            : 'bg-red-500 animate-pulse'
                            }`} />
                            {liveAccuracy === null ? 'GPS…' : `±${liveAccuracy}m`}
                        </div>
                    )}
                    <button 
                        onClick={handleNfcScan} 
                        className={`p-2.5 rounded-2xl shadow-lg transition-all flex-shrink-0 ${isReadingNfc ? 'bg-amber-400 animate-pulse scale-90' : 'bg-blue-600 text-white active:scale-95 shadow-blue-200'}`}
                        title="Ativar NFC"
                    >
                        <Nfc size={22} />
                    </button>
                    <button
                        onClick={() => { setQrError(null); setShowQrModal(true); }}
                        className="p-2.5 rounded-2xl shadow-lg transition-all flex-shrink-0 bg-white text-blue-600 border border-blue-200 hover:bg-blue-50 active:scale-95"
                        title="Ler QR do ativo"
                    >
                        <ScanLine size={20} />
                    </button>
                    <button
                        onClick={handlePrintInspectionList}
                        className="hidden lg:flex p-2.5 rounded-2xl shadow-lg transition-all flex-shrink-0 bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 active:scale-95"
                        title="Imprimir lista para inspeção em papel"
                    >
                        <Printer size={20} />
                    </button>
                </div>

                {/* Filters Row — flex-wrap para caber em telas pequenas */}
                <div className="flex flex-wrap gap-1.5">
                    {checklistOptions.length > 0 && (
                        <select
                            value={selectedChecklistId}
                            onChange={(e) => setSelectedChecklistId(e.target.value)}
                            className={`flex-shrink-0 px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase whitespace-nowrap border-2 transition-all bg-white outline-none focus:ring-2 focus:ring-blue-500 appearance-none cursor-pointer ${selectedChecklistId !== 'ALL' ? 'border-blue-400 text-blue-700' : 'border-slate-200 text-slate-600'}`}
                        >
                            <option value="ALL">Modelos</option>
                            {checklistOptions.map(t => (
                                <option key={t.id} value={t.id}>{t.tipo}</option>
                            ))}
                        </select>
                    )}
                    {routes.length > 0 && (
                        <select
                            value={selectedRouteId}
                            onChange={(e) => setSelectedRouteId(e.target.value)}
                            className={`flex-shrink-0 px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase whitespace-nowrap border-2 transition-all bg-white outline-none focus:ring-2 focus:ring-blue-500 appearance-none cursor-pointer ${selectedRouteId !== 'ALL' ? 'border-blue-400 text-blue-700' : 'border-slate-200 text-slate-600'}`}
                        >
                            <option value="ALL">Rotas</option>
                            {routes.map(r => (
                                <option key={r.id} value={r.id}>{r.name} ({r.group})</option>
                            ))}
                        </select>
                    )}
                    {locationOptions.length > 0 && (
                        <select
                            value={selectedLocation}
                            onChange={(e) => setSelectedLocation(e.target.value)}
                            className={`flex-shrink-0 px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase whitespace-nowrap border-2 transition-all bg-white outline-none focus:ring-2 focus:ring-blue-500 appearance-none cursor-pointer ${selectedLocation !== 'ALL' ? 'border-blue-400 text-blue-700' : 'border-slate-200 text-slate-600'}`}
                        >
                            <option value="ALL">Localizações</option>
                            {locationOptions.map(location => (
                                <option key={location} value={location}>{location}</option>
                            ))}
                        </select>
                    )}
                    {typeOptions.length > 0 && (
                        <select
                            value={selectedType}
                            onChange={(e) => setSelectedType(e.target.value)}
                            className={`flex-shrink-0 px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase whitespace-nowrap border-2 transition-all bg-white outline-none focus:ring-2 focus:ring-blue-500 appearance-none cursor-pointer ${selectedType !== 'ALL' ? 'border-blue-400 text-blue-700' : 'border-slate-200 text-slate-600'}`}
                        >
                            <option value="ALL">Tipos</option>
                            {typeOptions.map(type => (
                                <option key={type} value={type}>{type}</option>
                            ))}
                        </select>
                    )}
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] font-black uppercase">
                    <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700 border border-amber-200">
                        Pendentes: {filteredCounters.pendingCount}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-red-50 text-red-700 border border-red-200">
                        Atrasados: {filteredCounters.overdueCount}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 border border-slate-200">
                        Total: {filteredCounters.totalCount}
                    </span>
                </div>
            </header>

            {/* Assets List */}
            <main className="flex-1 px-4 py-4 space-y-4">
                {filteredAssets.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-20 text-center space-y-4 opacity-60">
                        <div className="p-6 bg-slate-200 rounded-full">
                            <ClipboardCheck size={48} className="text-slate-400" />
                        </div>
                        <div>
                            <p className="font-bold text-slate-600">Nenhum ativo encontrado</p>
                            <p className="text-xs text-slate-500">Ajuste os filtros ou a busca</p>
                        </div>
                    </div>
                ) : (
                    filteredAssets.map(asset => {
                        const statusInfo = getAssetStatus(asset);
                        const dist = (liveGps && asset.latitude && asset.longitude)
                            ? calculateDistance(liveGps.lat, liveGps.lng, asset.latitude, asset.longitude)
                            : null;

                        const lastInsp = lastInspections[asset.id];
                        const inspector = lastInsp ? sectorUsers?.find((u: any) => u.id === lastInsp.userId) : null;
                        const inspectorName = inspector ? (inspector.shortName || inspector.name) : 'Usuário';

                        return (
                            <div key={asset.id} className="bg-white rounded-3xl p-5 shadow-sm border border-slate-100 flex flex-col gap-4 active:scale-[0.98] transition-all">
                                <div className="flex items-start justify-between">
                                    <div className="flex gap-4 items-center">
                                        <div className="w-14 h-14 bg-blue-50 rounded-2xl flex items-center justify-center text-blue-600">
                                            <List size={28} />
                                        </div>
                                        <div>
                                            <h3 className="font-black text-slate-800 text-lg">{asset.tag}</h3>
                                            {asset.descricao && <p className="text-xs text-slate-600">{asset.descricao}</p>}
                                            {asset.tipo && (
                                                <p className="text-xs text-slate-500 flex items-center gap-1">
                                                    <Construction size={10} className="text-slate-400" />
                                                    {asset.tipo}
                                                </p>
                                            )}
                                            <p className="text-xs text-slate-500 flex items-center gap-1">
                                                <MapPin size={10} className="text-slate-400" />
                                                {asset.localizacao || 'Sem local'}
                                                {dist !== null && (
                                                    <span className="ml-1 px-1.5 py-0.5 bg-blue-50 text-blue-600 rounded font-black">
                                                        {dist < 1000 ? `${dist}m` : `${(dist / 1000).toFixed(1)}km`}
                                                    </span>
                                                )}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="flex flex-col items-end gap-2 flex-shrink-0">
                                        <div className={`px-3 py-1 rounded-full text-[10px] font-black uppercase ${statusInfo.color} border border-current opacity-80 shadow-sm`}>
                                            {statusInfo.label}
                                        </div>
                                        <button
                                            onClick={() => setHistoryAsset(asset)}
                                            className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-100 text-slate-500 hover:bg-slate-200 transition-colors text-[10px] font-black uppercase"
                                            title="Ver Histórico"
                                        >
                                            <History size={13} />
                                            Histórico
                                        </button>
                                    </div>
                                </div>

                                <div className="flex gap-2">
                                    <button
                                        onClick={() => setInspectingAsset(asset)}
                                        className="flex-1 py-4 bg-blue-600 text-white rounded-2xl font-black text-xs uppercase shadow-lg shadow-blue-100 flex items-center justify-center gap-2 active:scale-95 transition-all"
                                    >
                                        <ClipboardCheck size={18} />
                                        Inspecionar Agora
                                    </button>
                                </div>
                            </div>
                        );
                    })
                )}
            </main>

            {/* Modals Sub-components */}
            {showQrModal && (
                <div className="fixed inset-0 h-viewport bg-slate-900/60 backdrop-blur-sm z-[120] flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">
                        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                            <h3 className="font-bold text-slate-800">Leitura de QR do Ativo</h3>
                            <button
                                onClick={() => { setShowQrModal(false); setQrError(null); }}
                                className="text-slate-400 hover:text-slate-600 text-sm font-bold"
                            >
                                Fechar
                            </button>
                        </div>
                        <div className="p-5 space-y-3">
                            <p className="text-xs text-slate-500">
                                Aponte a câmera para o QR impresso na planilha. O ativo será aberto automaticamente para inspeção.
                            </p>
                            <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-100 aspect-video flex items-center justify-center">
                                <video ref={qrVideoRef} className="w-full h-full object-cover" muted playsInline />
                                {isReadingQr && (
                                    <div className="absolute text-xs font-semibold text-slate-600 bg-white/80 px-3 py-1 rounded-full">
                                        Iniciando câmera...
                                    </div>
                                )}
                            </div>

                            {qrError && (
                                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                                    {qrError}
                                </div>
                            )}

                            <div className="flex items-center justify-end gap-2 pt-1">
                                <button
                                    onClick={() => { setQrError(null); setQrScanNonce(v => v + 1); }}
                                    className="px-3 py-2 text-xs font-bold rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200"
                                >
                                    Tentar novamente
                                </button>
                                <button
                                    onClick={() => { setShowQrModal(false); setQrError(null); }}
                                    className="px-3 py-2 text-xs font-bold rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                                >
                                    Fechar
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {inspectingAsset && (
                <InspectionForm
                    asset={inspectingAsset}
                    template={templates.find(t => t.id === inspectingAsset.checklistId)!}
                    outroSuggestions={(() => {
                        const assetMap = new Map(assets.map(a => [a.id, a]));
                        const suggestions = new Set<string>();
                        allInspections.forEach(insp => {
                            const inspAsset = assetMap.get(insp.assetId);
                            if (!inspAsset) return;
                            if (inspAsset.checklistId !== inspectingAsset.checklistId) return;
                            if (inspAsset.workstationId !== inspectingAsset.workstationId) return;
                            const texto = insp.outroDefeito?.trim();
                            if (texto) suggestions.add(texto);
                            if (Array.isArray(insp.checksRespostas)) {
                                insp.checksRespostas.forEach((r: any) => {
                                    const item = String(r?.item || '').trim().toUpperCase();
                                    if ((item === 'OUTRO' || item === 'OUTROS') && r.observation?.trim()) {
                                        suggestions.add(r.observation.trim());
                                    }
                                });
                            }
                        });
                        return Array.from(suggestions).sort((a, b) => a.localeCompare(b, 'pt-BR'));
                    })()}
                    userId={userId}
                    isSaving={checklistData?.isSaving || false}
                    initialCapturedNfc={lastScannedTag}
                    initialGps={liveGps}
                    onCancel={() => {
                        setInspectingAsset(null);
                        setLastScannedTag(null);
                    }}
                    onSave={async (data) => {
                        await saveInspection({
                            ...data,
                            userId: userId,
                            sectorId: sector.id
                        } as any); // Use any temporarily to bypass strict Omit mismatch if needed, but the fields are there
                        setInspectingAsset(null);
                        setLastScannedTag(null);
                        queryClient.invalidateQueries({ queryKey: CHECKLISTS_QUERY_KEY });
                        toast.success('Inspeção registrada com sucesso!');

                        const trackedUserName = sectorUsers?.find(u => u.id === userId)?.name;
                        if (trackedUserName) {
                            auditService.logUsability('CLICK', { id: userId, name: trackedUserName, sectorId: sector.id }, {
                                feature: 'inspection_submit'
                            });
                        }
                    }}
                />
            )}

            {historyAsset && (
                <InspectionsHistoryModal
                    asset={historyAsset}
                    onClose={() => setHistoryAsset(null)}
                />
            )}
        </div>
    );
};

export default MobileInspectionView;
