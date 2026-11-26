import React, { useState } from 'react';
import { X, Copy, Check, ClipboardList, AlertCircle } from 'lucide-react';
import { ChecklistAsset, ChecklistInspection, WorkStation } from '../types';
import { useToast } from './ToastProvider';

interface UnifiedNMModalProps {
    selectedAssets: ChecklistAsset[];
    lastInspections: Record<string, ChecklistInspection | undefined>;
    workstations: WorkStation[];
    onClose: () => void;
    onConfirm: (nmNumber: string) => void;
}

const UnifiedNMModal: React.FC<UnifiedNMModalProps> = ({
    selectedAssets,
    lastInspections,
    workstations,
    onClose,
    onConfirm
}) => {
    const [nmNumber, setNmNumber] = useState('');
    const [copied, setCopied] = useState(false);
    const toast = useToast();

    const generateSAPText = () => {
        let text = "SOLICITAÇÃO DE MANUTENÇÃO UNIFICADA\n";
        text += "----------------------------------------\n\n";

        selectedAssets.forEach((asset, index) => {
            const workstation = workstations.find(ws => ws.id === asset.workstationId);
            const lastInspec = lastInspections[asset.id];

            // Collect problems
            const problems: string[] = [];
            if (lastInspec?.checksRespostas) {
                lastInspec.checksRespostas.forEach((r: any) => {
                    if ((r.status === 'ABRIR NOTA' || r.status === 'NÃO RESOLVIDO') && !problems.includes(r.item)) {
                        problems.push(r.item);
                    }
                });
            }
            if (lastInspec?.outroDefeito) problems.push(`Outro: ${lastInspec.outroDefeito}`);
            if (lastInspec?.nfc_problem) problems.push('Problema NFC');

            text += `${index + 1}. UNIDADE: ${workstation?.name || 'Não definido'}\n`;
            text += `   TAG: ${asset.tag}\n`;
            text += `   LOCALIZAÇÃO: ${asset.localizacao || 'Não informada'}\n`;
            text += `   COTA: ${asset.cota}m\n`;
            text += `   ACESSO: ${asset.acesso ? 'não necessita andaime' : 'necessita andaime'}\n`;
            text += `   PROBLEMA(S): ${problems.join(', ') || 'Verificar irregularidades'}\n`;
            text += "----------------------------------------\n";
        });

        return text;
    };

    const handleCopy = () => {
        navigator.clipboard.writeText(generateSAPText());
        setCopied(true);
        toast.success('Texto copiado para a área de transferência!');
        setTimeout(() => setCopied(false), 2000);
    };

    return (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl flex flex-col overflow-hidden animate-in fade-in zoom-in duration-200">
                <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
                    <div className="flex items-center gap-2">
                        <div className="bg-purple-100 p-2 rounded-lg text-purple-600">
                            <ClipboardList size={20} />
                        </div>
                        <h2 className="text-xl font-bold text-slate-800">Abertura de NM Unificada</h2>
                    </div>
                    <button onClick={onClose} className="p-2 hover:bg-slate-200 rounded-full transition-colors text-slate-400">
                        <X size={20} />
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto p-6 space-y-6">
                    <div className="bg-amber-50 border border-amber-100 rounded-xl p-4 flex gap-3 text-amber-800 text-sm">
                        <AlertCircle size={20} className="flex-shrink-0" />
                        <p>Copie o texto abaixo para utilizar na descrição da Nota no SAP. Após criar no SAP, insira o número da nota abaixo para atualizar o sistema.</p>
                    </div>

                    <div className="space-y-2">
                        <div className="flex items-center justify-between">
                            <label className="text-xs font-bold text-slate-400 uppercase tracking-wider">Texto para o SAP</label>
                            <button
                                onClick={handleCopy}
                                className="flex items-center gap-1.5 text-xs font-bold text-purple-600 hover:text-purple-700 transition-colors"
                            >
                                {copied ? <Check size={14} /> : <Copy size={14} />}
                                {copied ? 'COPIADO' : 'COPIAR TEXTO'}
                            </button>
                        </div>
                        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 font-mono text-[10px] whitespace-pre-wrap max-h-60 overflow-y-auto text-slate-600">
                            {generateSAPText()}
                        </div>
                    </div>

                    <div className="space-y-2 pt-4 border-t border-slate-100">
                        <label className="text-xs font-bold text-slate-400 uppercase tracking-wider">Número da Nota (SAP)</label>
                        <input
                            type="text"
                            placeholder="Ex: 12345678"
                            value={nmNumber}
                            onChange={e => setNmNumber(e.target.value)}
                            className="w-full px-4 py-3 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-purple-500 font-bold text-lg"
                        />
                    </div>
                </div>

                <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex gap-3">
                    <button
                        onClick={onClose}
                        className="flex-1 py-3 border border-slate-200 rounded-xl font-bold text-slate-600 hover:bg-slate-50 transition-all"
                    >
                        CANCELAR
                    </button>
                    <button
                        onClick={() => onConfirm(nmNumber)}
                        disabled={!nmNumber.trim()}
                        className="flex-1 py-3 bg-purple-600 text-white rounded-xl font-bold hover:bg-purple-700 shadow-lg shadow-purple-200 disabled:opacity-50 transition-all"
                    >
                        CONFIRMAR ABERTURA
                    </button>
                </div>
            </div>
        </div>
    );
};

export default UnifiedNMModal;
