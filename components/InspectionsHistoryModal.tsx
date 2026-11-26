import React from 'react';
import { X, Nfc, MapPin, Trash2 } from 'lucide-react';
import { ChecklistAsset } from '../types';
import { useAssetInspections, useChecklists } from '../hooks/useChecklists';
import { useSectorUsers } from '../hooks/useSectorUsers';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';
import { getUserName } from '../utils/userUtils';

interface HistoryModalProps {
    asset: ChecklistAsset;
    onClose: () => void;
}

const InspectionsHistoryModal: React.FC<HistoryModalProps> = ({ asset, onClose }) => {
    const { data: history, isLoading } = useAssetInspections(asset.id, asset.sectorId);
    const { data: users } = useSectorUsers(asset.sectorId);
    const { deleteInspection } = useChecklists(asset.sectorId);
    const toast = useToast();
    const confirm = useConfirm();

    const getExecutorName = (userId: string) => {
        const user = users?.find(u => u.id === userId);
        return getUserName(user);
    };

    const handleDelete = async (inspectionId: string) => {
        const isConfirmed = await confirm({
            title: 'Excluir Inspeção',
            message: 'Tem certeza que deseja remover esta inspeção permanentemente?',
            isDanger: true,
            confirmLabel: 'EXCLUIR',
            cancelLabel: 'CANCELAR'
        });

        if (!isConfirmed) return;

        try {
            await deleteInspection(inspectionId);
            toast.success('Inspeção removida com sucesso.');
        } catch (error) {
            console.error(error);
            toast.error('Erro ao excluir inspeção.');
        }
    };

    return (
        <div className="fixed inset-0 h-viewport bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center sm:p-4">
            <div className="bg-white sm:rounded-2xl shadow-xl w-full max-w-4xl h-full sm:h-auto sm:max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in duration-200">
                <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
                    <div>
                        <h2 className="text-xl font-bold text-slate-800">Histórico de Inspeções: {asset.tag}</h2>
                        {asset.descricao && <p className="text-sm text-slate-600">{asset.descricao}</p>}
                        <p className="text-sm text-slate-500">{asset.localizacao || 'Sem localização definida'}</p>
                    </div>
                    <button onClick={onClose} className="p-2 hover:bg-slate-200 rounded-full transition-colors text-slate-400">
                        <X size={20} />
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto p-6">
                    {isLoading ? (
                        <div className="flex justify-center py-12">
                            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
                        </div>
                    ) : history?.length === 0 ? (
                        <div className="text-center py-12 text-slate-500 italic">
                            Nenhuma inspeção registrada para este ativo.
                        </div>
                    ) : (
                        <div className="space-y-4">
                            {history?.map((insp) => (
                                <div key={insp.id} className="border border-slate-100 rounded-xl p-4 hover:border-blue-200 transition-colors bg-white">
                                    {(() => {
                                        const normalizedChecks = Array.isArray(insp.checksRespostas) ? insp.checksRespostas : [];

                                        // Deduplica itens repetidos por item+status+observação.
                                        const uniqueChecks = normalizedChecks.filter((res: any, idx: number, arr: any[]) => {
                                            const item = String(res?.item || '').trim().toUpperCase();
                                            const status = String(res?.status || '').trim().toUpperCase();
                                            const observation = String(res?.observation || '').trim().toLowerCase();
                                            const key = `${item}::${status}::${observation}`;

                                            return arr.findIndex((x: any) => {
                                                const xItem = String(x?.item || '').trim().toUpperCase();
                                                const xStatus = String(x?.status || '').trim().toUpperCase();
                                                const xObservation = String(x?.observation || '').trim().toLowerCase();
                                                return `${xItem}::${xStatus}::${xObservation}` === key;
                                            }) === idx;
                                        });

                                        const outroTexto = String(insp.outroDefeito || '').trim();
                                        const hasOutroInChecks = uniqueChecks.some((res: any) => {
                                            const item = String(res?.item || '').trim().toUpperCase();
                                            const observation = String(res?.observation || '').trim().toLowerCase();
                                            return (item === 'OUTRO' || item === 'OUTROS') && observation === outroTexto.toLowerCase();
                                        });

                                        return (
                                            <>
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                                        <div className="flex items-center gap-3">
                                            <div className={`w-3 h-3 rounded-full ${insp.statusGeral ? 'bg-green-500' : 'bg-red-500'}`} />
                                            <div>
                                                <div className="flex items-center gap-2">
                                                    <span className="font-bold text-slate-800">
                                                        {new Date(insp.dataInspecao).toLocaleDateString()} às {new Date(insp.dataInspecao).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                    </span>
                                                    <div className="flex items-center gap-1.5 ml-2">
                                                        {insp.nfc_validated && (
                                                            <div title="Validado via NFC" className="bg-blue-50 p-1 rounded-md">
                                                                <Nfc size={12} className="text-blue-600" />
                                                            </div>
                                                        )}
                                                        {insp.latitude && insp.longitude && (
                                                            <div title="Localização GPS registrada" className="bg-purple-50 p-1 rounded-md">
                                                                <MapPin size={12} className="text-purple-600" />
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                                <p className="text-xs text-slate-500 uppercase font-medium">{getExecutorName(insp.userId)}</p>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-3">
                                            <span className={`px-3 py-1 rounded-full text-[10px] font-bold uppercase ${insp.statusGeral ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'
                                                }`}>
                                                {insp.statusGeral ? 'CONFORME' : 'NÃO CONFORME'}
                                            </span>
                                            <button
                                                onClick={() => handleDelete(insp.id)}
                                                className="p-1.5 text-slate-300 hover:text-red-500 hover:bg-red-50 rounded-lg transition-all"
                                                title="Excluir Inspeção"
                                            >
                                                <Trash2 size={16} />
                                            </button>
                                        </div>
                                    </div>

                                    {uniqueChecks.length > 0 && (
                                        <div className="mt-3 pl-6 border-l-2 border-slate-50 space-y-2">
                                            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">Itens Identificados:</p>
                                            {uniqueChecks.map((res: any, i: number) => (
                                                <div key={i} className="flex items-start gap-2 text-xs">
                                                    <span className="text-red-500 font-bold">•</span>
                                                    <div>
                                                        <span className="font-semibold text-slate-700">{res.item}:</span>
                                                        <span className="ml-1 text-slate-600 bg-red-50 px-1 rounded">{res.status}</span>
                                                        {res.observation && <p className="text-slate-500 mt-0.5 italic">"{res.observation}"</p>}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    {outroTexto && !hasOutroInChecks && (
                                        <div className="mt-2 pl-6">
                                            <p className="text-xs text-slate-600 font-medium">Outro: <span className="font-normal italic">"{outroTexto}"</span></p>
                                        </div>
                                    )}
                                            </>
                                        );
                                    })()}
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex justify-end">
                    <button
                        onClick={onClose}
                        className="px-6 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg font-bold transition-colors"
                    >
                        FECHAR
                    </button>
                </div>
            </div>
        </div>
    );
};

export default InspectionsHistoryModal;
