import React, { useState, useEffect, useMemo } from 'react';
import { X, MapPin, Wifi, Construction, ClipboardCheck, Check } from 'lucide-react';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';
import { scanNfcTag, isNfcSupported } from '../utils/nfcUtils';
import { calculateDistance } from '../utils/gpsUtils';
import { ChecklistAsset, ChecklistTemplate, ChecklistInspection } from '../types';

interface InspectionFormProps {
    asset: ChecklistAsset;
    template: ChecklistTemplate;
    outroSuggestions?: string[];
    userId: string;
    onSave: (data: Partial<ChecklistInspection>) => void;
    onCancel: () => void;
    isSaving: boolean;
    initialCapturedNfc?: string | null;
    initialGps?: { lat: number; lng: number } | null;
}

const InspectionForm: React.FC<InspectionFormProps> = ({ asset, template, outroSuggestions = [], userId, onSave, onCancel, isSaving, initialCapturedNfc, initialGps }) => {
    const [statusGeral, setStatusGeral] = useState<boolean | null>(null);
    const [findings, setFindings] = useState<Record<string, { status: string; observation: string }>>({});
    const [outro, setOutro] = useState('');
    const [outroStatus, setOutroStatus] = useState<'OK' | 'RESOLVIDO' | 'NÃO RESOLVIDO' | 'ABRIR NOTA'>('OK');
    const [gps, setGps] = useState<{ lat: number; lng: number } | null>(initialGps || null);
    const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
    const gpsAccuracyRef = React.useRef<number>(Infinity);
    const [capturedNfc, setCapturedNfc] = useState<string | null>(initialCapturedNfc || null);
    const [nfcProblem, setNfcProblem] = useState(false);
    const [isCapturingGps, setIsCapturingGps] = useState(false);
    const [isReadingNfc, setIsReadingNfc] = useState(false);
    const toast = useToast();
    const confirm = useConfirm();

    // --- GPS distance / radius validation ---
    const radiusMeters = template.config?.radius_meters;
    const { gpsDistance, gpsWithinRadius } = useMemo(() => {
        if (!gps || !asset.latitude || !asset.longitude) {
            return { gpsDistance: null, gpsWithinRadius: null };
        }
        const dist = calculateDistance(gps.lat, gps.lng, asset.latitude, asset.longitude);
        const within = radiusMeters != null ? dist <= radiusMeters : null;
        return { gpsDistance: dist, gpsWithinRadius: within };
    }, [gps, asset.latitude, asset.longitude, radiusMeters]);

    // GPS em tempo real — só aceita leitura nova se acurácia for melhor que a atual
    useEffect(() => {
        const watchId = navigator.geolocation.watchPosition(
            (pos) => {
                const acc = pos.coords.accuracy;
                if (acc < gpsAccuracyRef.current) {
                    gpsAccuracyRef.current = acc;
                    setGpsAccuracy(Math.round(acc));
                    setGps({ lat: pos.coords.latitude, lng: pos.coords.longitude });
                }
            },
            (err) => console.error('GPS Watch Error:', err),
            { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
        );
        return () => navigator.geolocation.clearWatch(watchId);
    }, []);

    const handleReadNfc = async () => {
        if (!isNfcSupported()) {
            toast.error('Web NFC não é suportado neste dispositivo/navegador.');
            return;
        }

        setIsReadingNfc(true);
        try {
            const tag = await scanNfcTag();
            if (asset.tagNfc && tag !== asset.tagNfc) {
                toast.error(`TAG inválida. Esperada: ${asset.tagNfc}, Lida: ${tag}`);
                setCapturedNfc(null);
            } else {
                setCapturedNfc(tag);
                setNfcProblem(false); // Se leu a tag, limpa o status de problema
                toast.success('TAG NFC validada com sucesso!');
            }
        } catch (error: any) {
            toast.error(error.message || 'Erro ao ler TAG NFC.');
        } finally {
            setIsReadingNfc(false);
        }
    };

    const handleToggleNfcProblem = () => {
        setNfcProblem(!nfcProblem);
        if (!nfcProblem) {
            setCapturedNfc(null); // Se reportou problema, remove a tag capturada (se houver)
        }
    };

    const handleResultChange = (task: string, status: string) => {
        setFindings(prev => {
            const newFindings = { ...prev };
            if (status === 'OK') {
                delete newFindings[task];
            } else {
                newFindings[task] = { status, observation: prev[task]?.observation || '' };
            }
            return newFindings;
        });
    };

    const handleObservationChange = (task: string, val: string) => {
        setFindings(prev => ({
            ...prev,
            [task]: { ...prev[task], observation: val }
        }));
    };

    const captureGps = () => {
        setIsCapturingGps(true);
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                const acc = pos.coords.accuracy;
                // Força atualização manual, independente de ser melhor ou não
                gpsAccuracyRef.current = acc;
                setGpsAccuracy(Math.round(acc));
                setGps({ lat: pos.coords.latitude, lng: pos.coords.longitude });
                setIsCapturingGps(false);
                toast.success(`Localização atualizada (±${Math.round(acc)}m)`);
            },
            (err) => {
                console.error(err);
                setIsCapturingGps(false);
                toast.error('Localização não disponível.');
            },
            { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
        );
    };

    const handleCancel = async () => {
        if (statusGeral !== null || Object.keys(findings).length > 0 || outro || outroStatus !== 'OK') {
            const ok = await confirm({
                title: 'Descartar Inspeção',
                message: 'Deseja realmente descartar esta inspeção? Todos os dados preenchidos serão perdidos.',
                isDanger: true,
                confirmLabel: 'DESCARTAR',
                cancelLabel: 'CONTINUAR'
            });
            if (!ok) return;
        }
        onCancel();
    };

    const handleSubmit = () => {
        if (statusGeral === null) {
            toast.error('Responda se o ativo está em conformidade.');
            return;
        }

        if (statusGeral === false && outroStatus !== 'OK' && !outro.trim()) {
            toast.error('Descreva o detalhe no campo "Outro" para status diferente de OK.');
            return;
        }

        const baseChecksRespostas = Object.entries(findings).map(([item, data]) => ({
            item,
            status: data.status,
            observation: data.observation
        }));

        const outroAsCheck = outroStatus !== 'OK'
            ? [{ item: 'OUTRO', status: outroStatus, observation: outro.trim() }]
            : [];

        const checksRespostas = [...baseChecksRespostas, ...outroAsCheck];

        if (statusGeral === false && checksRespostas.length === 0) {
            toast.error('Informe pelo menos um ponto de falha ou "Outro".');
            return;
        }

        // Determinação do status de resultado da inspeção baseado nos itens
        const hasAbrirNota = checksRespostas.some(f => f.status === 'ABRIR NOTA');
        const hasNaoResolvido = checksRespostas.some(f => f.status === 'NÃO RESOLVIDO');
        const allResolved = checksRespostas.length > 0 && checksRespostas.every(f => f.status === 'RESOLVIDO');

        onSave({
            assetId: asset.id,
            sectorId: asset.sectorId,
            userId,
            statusGeral,
            checksRespostas: checksRespostas.length > 0 ? checksRespostas : undefined,
            outroDefeito: outroStatus !== 'OK' && outro.trim() ? outro.trim() : undefined,
            comment: undefined,
            resolvido: statusGeral || allResolved,
            abrirNota: hasAbrirNota,
            latitude: gps?.lat,
            longitude: gps?.lng,
            nfc_validated: !!capturedNfc,
            nfc_problem: nfcProblem
        });
    };

    return (
        <div className="fixed inset-0 h-viewport bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center sm:p-4">
            <div className="bg-white sm:rounded-2xl shadow-2xl w-full h-full sm:h-auto sm:max-w-2xl sm:max-h-[95vh] flex flex-col overflow-hidden animate-in fade-in sm:zoom-in slide-in-from-bottom sm:slide-in-from-none duration-200">
                <div className="p-4 sm:p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50">
                    <div>
                        <h2 className="text-lg sm:text-xl font-bold text-slate-800">Inspeção: {asset.tag}</h2>
                        <p className="text-xs sm:text-sm text-slate-500">{template.tipo} - {template.descricao}</p>
                    </div>
                    <div className="flex items-center gap-1">
                        <button
                            onClick={handleSubmit}
                            disabled={isSaving || statusGeral === null}
                            className={`sm:hidden p-2 rounded-full transition-colors ${
                                isSaving || statusGeral === null
                                    ? 'text-slate-300'
                                    : 'text-blue-600 hover:bg-blue-50'
                            }`}
                        >
                            <Check size={20} />
                        </button>
                        <button onClick={onCancel} className="p-2 hover:bg-slate-200 rounded-full transition-colors text-slate-400">
                            <X size={20} />
                        </button>
                    </div>
                </div>

                <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 sm:space-y-8">
                    {/* Identificação Section */}
                    <div className="grid grid-cols-2 gap-3 sm:gap-4">
                        <button
                            onClick={captureGps}
                            className={`flex items-center justify-center gap-2 p-4 rounded-xl border-2 transition-all ${
                                !gps
                                    ? 'border-slate-100 hover:border-blue-200 text-slate-600'
                                    : gpsWithinRadius === true
                                        ? 'border-green-200 bg-green-50 text-green-700'
                                        : gpsWithinRadius === false
                                            ? 'border-amber-300 bg-amber-50 text-amber-700'
                                            : 'border-green-200 bg-green-50 text-green-700'
                            }`}
                        >
                            {isCapturingGps ? (
                                <div className="animate-spin h-5 w-5 border-2 border-slate-400 border-t-transparent rounded-full" />
                            ) : (
                                <MapPin size={22} />
                            )}
                            <span className="font-bold text-sm text-center leading-tight">
                                {!gps ? (
                                    'LOCALIZANDO...'
                                ) : gpsWithinRadius === true ? (
                                    <>{gpsDistance}m · DENTRO DO RAIO<span className="block text-[9px] font-normal opacity-75">acurácia ±{gpsAccuracy}m</span></>
                                ) : gpsWithinRadius === false ? (
                                    <>{gpsDistance}m · FORA DO RAIO<span className="block text-[9px] font-normal opacity-75">máx {radiusMeters}m · ±{gpsAccuracy}m</span></>
                                ) : (
                                    <>GPS ATIVO{gpsAccuracy != null && <span className="block text-[9px] font-normal opacity-75">acurácia ±{gpsAccuracy}m</span>}</>
                                )}
                            </span>
                        </button>

                        <button
                            onClick={handleReadNfc}
                            disabled={!asset.tagNfc || isReadingNfc}
                            className={`flex items-center justify-center gap-2 p-4 rounded-xl border-2 transition-all ${capturedNfc ? 'border-blue-200 bg-blue-50 text-blue-700' :
                                asset.tagNfc ? 'border-slate-100 hover:border-blue-200 text-slate-600' :
                                    'border-slate-100 text-slate-400 opacity-50 cursor-not-allowed'
                                }`}
                            title={asset.tagNfc ? 'Clique para validar a TAG NFC do ativo' : 'Este ativo não possui TAG NFC cadastrada'}
                        >
                            {isReadingNfc ? (
                                <div className="animate-spin h-5 w-5 border-2 border-blue-400 border-t-transparent rounded-full" />
                            ) : (
                                <Wifi size={22} className={capturedNfc ? 'text-blue-500' : ''} />
                            )}
                            <span className="font-bold text-sm">
                                {capturedNfc ? 'NFC VALIDADO' : isReadingNfc ? 'LENDO...' : 'VALIDAR NFC'}
                            </span>
                        </button>

                        {asset.tagNfc && (
                            <button
                                onClick={handleToggleNfcProblem}
                                className={`col-span-2 flex items-center justify-center gap-2 p-2 rounded-lg border text-[10px] font-bold transition-all ${nfcProblem ? 'bg-amber-100 border-amber-300 text-amber-700 shadow-inner' : 'bg-white border-slate-200 text-slate-400 hover:bg-slate-50'
                                    }`}
                            >
                                <Construction size={14} className={nfcProblem ? 'animate-pulse' : ''} />
                                {nfcProblem ? 'PROBLEMA NA TAG REPORTADO' : 'REPORTAR PROBLEMA NA TAG'}
                            </button>
                        )}
                    </div>

                    {/* Itens de Verificação */}
                    <div className="bg-blue-50/50 border border-blue-100 rounded-2xl p-5 space-y-3">
                        <div className="flex items-center gap-2 mb-1">
                            <ClipboardCheck className="text-blue-600" size={18} />
                            <h3 className="text-sm font-bold text-blue-800 uppercase tracking-wider text-left w-full">Itens de Verificação</h3>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            {template.checks.filter((c: any) => c.task?.trim()).map((c: any, idx: number) => (
                                <div key={idx} className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-blue-100 rounded-full shadow-sm text-[10px] font-bold text-slate-600">
                                    <div className="w-1.5 h-1.5 rounded-full bg-blue-400" />
                                    {c.task}
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Main Question */}
                    <div className="space-y-4 text-center">
                        <h3 className="text-lg font-bold text-slate-700">Ativo está em conformidade?</h3>
                        <div className="flex justify-center gap-4">
                            <button
                                onClick={() => setStatusGeral(true)}
                                className={`flex-1 py-4 px-6 rounded-2xl font-bold text-lg border-4 transition-all ${statusGeral === true ? 'border-green-500 bg-green-50 text-green-700' : 'border-slate-100 text-slate-400 opacity-50'}`}
                            >
                                SIM
                            </button>
                            <button
                                onClick={() => setStatusGeral(false)}
                                className={`flex-1 py-4 px-6 rounded-2xl font-bold text-lg border-4 transition-all ${statusGeral === false ? 'border-red-500 bg-red-50 text-red-700' : 'border-slate-100 text-slate-400 opacity-50'}`}
                            >
                                NÃO
                            </button>
                        </div>
                    </div>

                    {/* Failure Points - Only if statusGeral is false */}
                    {statusGeral === false && (
                        <div className="space-y-4 animate-in slide-in-from-bottom-5 duration-300">
                            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest px-1">Pontos de Falha</h3>
                            <div className="space-y-3">
                                {template.checks.map((c: any, idx: number) => (
                                    <div key={idx} className="bg-slate-50 border border-slate-100 rounded-xl p-4 transition-all">
                                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                            <span className="font-bold text-slate-700">{c.task}</span>
                                            <div className="flex gap-1">
                                                <button
                                                    onClick={() => handleResultChange(c.task, 'OK')}
                                                    className={`px-3 py-1.5 rounded-lg text-[10px] font-black border transition-all ${!findings[c.task] ? 'bg-green-600 border-green-600 text-white' : 'bg-white border-slate-200 text-slate-500'}`}
                                                >
                                                    OK
                                                </button>
                                                {['RESOLVIDO', 'NÃO RESOLVIDO', 'ABRIR NOTA'].map(status => (
                                                    <button
                                                        key={status}
                                                        onClick={() => handleResultChange(c.task, status)}
                                                        className={`px-3 py-1.5 rounded-lg text-[10px] font-black border transition-all ${findings[c.task]?.status === status ? 'bg-red-600 border-red-600 text-white' : 'bg-white border-slate-200 text-slate-500'}`}
                                                    >
                                                        {status}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                        {findings[c.task] && (
                                            <div className="mt-3">
                                                <input
                                                    type="text" placeholder="Observação específica..."
                                                    maxLength={50} value={findings[c.task].observation}
                                                    onChange={e => handleObservationChange(c.task, e.target.value)}
                                                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-red-500"
                                                />
                                            </div>
                                        )}
                                    </div>
                                ))}

                                {/* Outro field */}
                                <div className="bg-slate-50 border border-slate-100 rounded-xl p-4">
                                    <span className="block font-bold text-slate-700 mb-2">OUTRO</span>
                                    <div className="flex flex-wrap gap-1 mb-3">
                                        {['OK', 'RESOLVIDO', 'NÃO RESOLVIDO', 'ABRIR NOTA'].map(status => (
                                            <button
                                                key={status}
                                                onClick={() => setOutroStatus(status as 'OK' | 'RESOLVIDO' | 'NÃO RESOLVIDO' | 'ABRIR NOTA')}
                                                className={`px-3 py-1.5 rounded-lg text-[10px] font-black border transition-all ${outroStatus === status
                                                    ? status === 'OK'
                                                        ? 'bg-green-600 border-green-600 text-white'
                                                        : 'bg-red-600 border-red-600 text-white'
                                                    : 'bg-white border-slate-200 text-slate-500'}`}
                                            >
                                                {status}
                                            </button>
                                        ))}
                                    </div>
                                    <input
                                        type="text" placeholder="Algum outro detalhe? (Máx 50 caracteres)"
                                        maxLength={50} value={outro} onChange={e => setOutro(e.target.value)}
                                        list="outros-list"
                                        className="w-full px-4 py-3 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                                    />
                                    {outroSuggestions.length > 0 && (
                                        <>
                                            <p className="text-[11px] text-slate-400 mt-1">Sugestão: utilize um texto já usado nesta lista e posto para padronizar os registros.</p>
                                            <div className="mt-2 flex flex-wrap gap-1.5">
                                                {outroSuggestions.slice(0, 8).map((value, idx) => (
                                                    <button
                                                        key={idx}
                                                        type="button"
                                                        onClick={() => setOutro(value)}
                                                        className="px-2.5 py-1 rounded-full text-[10px] font-bold border border-blue-200 text-blue-700 bg-blue-50 hover:bg-blue-100 transition-colors"
                                                    >
                                                        {value}
                                                    </button>
                                                ))}
                                            </div>
                                            <datalist id="outros-list">
                                                {outroSuggestions.map((value, idx) => (
                                                    <option key={idx} value={value} />
                                                ))}
                                            </datalist>
                                        </>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                <div className="p-4 sm:p-6 border-t border-slate-100 flex gap-3 bg-white">
                    <button
                        onClick={handleCancel}
                        className="flex-1 py-3.5 sm:py-4 border border-slate-200 rounded-xl font-bold text-slate-600 hover:bg-slate-50 transition-all text-sm sm:text-base"
                    >
                        DESCARTAR
                    </button>
                    <button
                        onClick={handleSubmit}
                        disabled={isSaving || statusGeral === null}
                        className="flex-1 py-3.5 sm:py-4 bg-blue-600 text-white rounded-xl font-bold text-base sm:text-lg hover:bg-blue-700 shadow-xl shadow-blue-200 disabled:opacity-50 transition-all"
                    >
                        {isSaving ? 'REGISTRANDO...' : 'SALVAR INSPEÇÃO'}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default InspectionForm;
