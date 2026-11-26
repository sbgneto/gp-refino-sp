import React, { useState } from 'react';
import { ArrowLeftRight, Search, X } from 'lucide-react';
import { Employee, ShiftConfig, ShiftSwapRequest, WorkStation } from '../types';
import { ROTULO_STATUS } from '../utils/shiftSwapUtils';
import { formatDate } from '../utils/dateUtils';

interface ShiftSwapApprovalModalProps {
    isOpen: boolean;
    onClose: () => void;
    /** Pedidos pendentes, não expirados (os dois estados). */
    pedidos: ShiftSwapRequest[];
    employeesById: Map<string, Employee>;
    shifts: ShiftConfig[];
    workStations: WorkStation[];
    /** Leva a escala até o dia e abre a célula no modo permuta, com o colega destacado. */
    onAnalisar: (pedido: ShiftSwapRequest) => void;
    onRecusar: (pedido: ShiftSwapRequest, observacao: string) => Promise<void>;
    ocupado?: boolean;
}

/**
 * Lista de pedidos de permuta para a supervisão.
 *
 * Não há botão "Aprovar" aqui de propósito: aprovar é gravar a permuta, e isso
 * passa pelo AllocationModal (conhecimento, experiência no posto, 7º dia). O
 * pedido só é marcado APROVADO depois que a gravação deu certo.
 */
const ShiftSwapApprovalModal: React.FC<ShiftSwapApprovalModalProps> = ({
    isOpen, onClose, pedidos, employeesById, shifts, workStations, onAnalisar, onRecusar, ocupado,
}) => {
    const [recusando, setRecusando] = useState<string | null>(null);
    const [observacao, setObservacao] = useState('');

    if (!isOpen) return null;

    const nome = (id: string) => { const e = employeesById.get(id); return e ? (e.shortName || e.name) : '—'; };
    const nomeTurno = (id: string) => shifts.find(s => s.id === id)?.name || id;
    const nomePosto = (id: string) => workStations.find(s => s.id === id)?.name || '—';

    const aguardandoSupervisao = pedidos.filter(p => p.status === 'AGUARDANDO_APROVACAO');
    const aguardandoColega = pedidos.filter(p => p.status === 'AGUARDANDO_COLEGA');

    const linha = (p: ShiftSwapRequest, acoes: boolean) => (
        <li key={p.id} className="p-3">
            <div className="text-sm text-slate-800">
                <strong>{formatDate(p.date)}</strong> · {nomeTurno(p.shiftId)} · {nomePosto(p.stationId)}
            </div>
            <div className="text-sm text-slate-700">
                {nome(p.origemEmployeeId)} <ArrowLeftRight size={12} className="inline mx-1" /> <strong>{nome(p.substitutoEmployeeId)}</strong>
                <span className="ml-2 text-[10px] font-bold uppercase text-slate-500">{ROTULO_STATUS[p.status]}</span>
            </div>
            {p.motivo && <div className="text-xs text-slate-500 mt-1">Motivo: {p.motivo}</div>}
            {acoes && (recusando === p.id ? (
                <div className="mt-2 flex flex-col gap-2">
                    <textarea
                        value={observacao}
                        onChange={e => setObservacao(e.target.value.slice(0, 500))}
                        placeholder="Por que recusar? (os dois empregados veem)"
                        rows={2}
                        className="w-full border border-slate-300 rounded p-2 text-sm"
                    />
                    <div className="flex gap-2 justify-end">
                        <button onClick={() => { setRecusando(null); setObservacao(''); }}
                            className="px-3 py-1.5 text-xs font-bold text-slate-600 border border-slate-300 rounded">Voltar</button>
                        <button
                            disabled={ocupado}
                            onClick={async () => { await onRecusar(p, observacao); setRecusando(null); setObservacao(''); }}
                            className="px-3 py-1.5 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded disabled:bg-slate-400">
                            Confirmar recusa
                        </button>
                    </div>
                </div>
            ) : (
                <div className="mt-2 flex gap-2 justify-end">
                    <button onClick={() => { setRecusando(p.id); setObservacao(''); }} disabled={ocupado}
                        className="px-3 py-1.5 text-xs font-bold text-red-600 border border-red-300 hover:bg-red-50 rounded disabled:opacity-50">
                        Recusar
                    </button>
                    <button onClick={() => onAnalisar(p)} disabled={ocupado}
                        className="px-3 py-1.5 text-xs font-bold text-white bg-cyan-600 hover:bg-cyan-700 rounded flex items-center gap-1 disabled:bg-slate-400">
                        <Search size={12} /> Analisar na escala
                    </button>
                </div>
            ))}
        </li>
    );

    return (
        <div className="fixed inset-0 z-[70] bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
            <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[85vh] flex flex-col select-text" onClick={e => e.stopPropagation()}>
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                    <h2 className="font-bold text-slate-800 flex items-center gap-2"><ArrowLeftRight size={18} /> Pedidos de permuta</h2>
                    <button onClick={onClose} className="p-1 text-slate-500 hover:bg-slate-100 rounded" title="Fechar"><X size={18} /></button>
                </div>
                <div className="overflow-y-auto p-4 space-y-4">
                    <p className="text-xs text-slate-500">
                        "Analisar na escala" abre a célula de quem sai já no modo permuta, com o colega do pedido em
                        destaque. Confirmar a permuta ali aprova o pedido.
                    </p>
                    <section>
                        <h3 className="text-xs font-bold uppercase text-slate-600 mb-1">Aguardando sua decisão ({aguardandoSupervisao.length})</h3>
                        {aguardandoSupervisao.length === 0
                            ? <p className="text-sm text-slate-400 italic">Nenhum.</p>
                            : <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">{aguardandoSupervisao.map(p => linha(p, true))}</ul>}
                    </section>
                    {aguardandoColega.length > 0 && (
                        <section>
                            <h3 className="text-xs font-bold uppercase text-slate-600 mb-1">Aguardando o colega ({aguardandoColega.length})</h3>
                            <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">{aguardandoColega.map(p => linha(p, false))}</ul>
                        </section>
                    )}
                </div>
            </div>
        </div>
    );
};

export default ShiftSwapApprovalModal;
