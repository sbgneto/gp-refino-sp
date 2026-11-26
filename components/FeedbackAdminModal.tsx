import React, { useState, useEffect } from 'react';
import { X, Star, MessageSquare, Clock, User, Building, CheckCircle2, Inbox } from 'lucide-react';
import { feedbackService, UserFeedback } from '../services/FeedbackService';
import { toLocaleDateTimeString } from '../utils/dateUtils';

interface FeedbackAdminModalProps {
    isOpen: boolean;
    onClose: () => void;
}

const StarRating: React.FC<{ rating: number; size?: number }> = ({ rating, size = 14 }) => (
    <div className="flex items-center gap-0.5">
        {[1, 2, 3, 4, 5].map((s) => (
            <Star
                key={s}
                size={size}
                className={s <= Math.round(rating) ? 'fill-amber-400 text-amber-400' : 'text-slate-200 fill-slate-200'}
            />
        ))}
    </div>
);

const FeedbackAdminModal: React.FC<FeedbackAdminModalProps> = ({
    isOpen,
    onClose,
}) => {
    const [feedbacks, setFeedbacks] = useState<UserFeedback[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [filter, setFilter] = useState<'ALL' | 'UNREAD'>('UNREAD');
    const [selectedFeedback, setSelectedFeedback] = useState<UserFeedback | null>(null);

    const loadFeedbacks = async () => {
        setIsLoading(true);
        const data = await feedbackService.getAll();
        setFeedbacks(data);
        setIsLoading(false);
    };

    useEffect(() => {
        if (isOpen) {
            loadFeedbacks();
        } else {
            setSelectedFeedback(null);
        }
    }, [isOpen]);

    if (!isOpen) return null;

    const filteredFeedbacks = filter === 'UNREAD'
        ? feedbacks.filter(f => !f.isRead)
        : feedbacks;

    const handleMarkAsRead = async (id: string) => {
        await feedbackService.markAsRead(id);
        setFeedbacks(prev => prev.map(f => f.id === id ? { ...f, isRead: true } : f));
    };

    const avgRating = feedbacks.length > 0
        ? feedbacks.reduce((sum, f) => sum + (f.rating ?? 0), 0) / feedbacks.length
        : 0;

    return (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
            {/* Overlay */}
            <div
                className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-300"
                onClick={onClose}
            />

            {/* Modal */}
            <div className="relative bg-slate-50 rounded-2xl shadow-2xl w-full max-w-3xl h-[85vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-300">

                {/* Header principal */}
                <div className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="p-2 bg-emerald-50 text-emerald-600 rounded-xl">
                            <MessageSquare size={22} />
                        </div>
                        <div>
                            <h2 className="text-lg font-bold text-slate-800">Feedbacks dos Usuários</h2>
                            <p className="text-slate-500 text-xs">Acompanhe sugestões, críticas e elogios</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-3">
                        <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200">
                            <button
                                onClick={() => setFilter('UNREAD')}
                                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${filter === 'UNREAD' ? 'bg-white text-emerald-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                            >
                                Não Lidos
                            </button>
                            <button
                                onClick={() => setFilter('ALL')}
                                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${filter === 'ALL' ? 'bg-white text-emerald-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
                            >
                                Todos
                            </button>
                        </div>
                        <button
                            onClick={onClose}
                            className="p-2 hover:bg-slate-100 rounded-full transition-colors text-slate-400"
                        >
                            <X size={20} />
                        </button>
                    </div>
                </div>

                {/* Cabeçalho de estatísticas fixo */}
                {!isLoading && feedbacks.length > 0 && (
                    <div className="bg-amber-50 border-b border-amber-100 px-6 py-3 flex items-center gap-6 shrink-0">
                        <div className="flex items-center gap-3">
                            <span className="text-3xl font-black text-amber-500 leading-none">
                                {avgRating.toFixed(1)}
                            </span>
                            <div className="flex flex-col gap-0.5">
                                <StarRating rating={avgRating} size={16} />
                                <span className="text-[11px] text-amber-600 font-medium">
                                    Média geral baseada em {feedbacks.length} {feedbacks.length === 1 ? 'avaliação' : 'avaliações'}
                                </span>
                            </div>
                        </div>
                        <div className="ml-auto flex items-center gap-4 text-xs text-slate-500">
                            {[5, 4, 3, 2, 1].map(star => {
                                const count = feedbacks.filter(f => f.rating === star).length;
                                const pct = feedbacks.length > 0 ? (count / feedbacks.length) * 100 : 0;
                                return (
                                    <div key={star} className="flex items-center gap-1.5">
                                        <span className="font-semibold text-slate-600">{star}</span>
                                        <Star size={11} className="fill-amber-400 text-amber-400" />
                                        <div className="w-16 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                                            <div
                                                className="h-full bg-amber-400 rounded-full transition-all"
                                                style={{ width: `${pct}%` }}
                                            />
                                        </div>
                                        <span className="text-slate-400 w-5 text-right">{count}</span>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* Lista */}
                <div className="flex-1 overflow-y-auto">
                    {isLoading ? (
                        <div className="h-full flex flex-col items-center justify-center gap-3">
                            <div className="w-10 h-10 border-4 border-emerald-100 border-t-emerald-600 rounded-full animate-spin" />
                            <p className="text-slate-500 text-sm font-medium">Carregando feedbacks...</p>
                        </div>
                    ) : filteredFeedbacks.length === 0 ? (
                        <div className="h-full flex flex-col items-center justify-center text-center p-8">
                            <div className="bg-slate-100 p-4 rounded-full mb-4">
                                <Inbox size={40} className="text-slate-300" />
                            </div>
                            <h3 className="text-base font-bold text-slate-700">Nenhum feedback encontrado</h3>
                            <p className="text-slate-500 text-sm max-w-xs mt-1">
                                {filter === 'UNREAD'
                                    ? 'Você já leu todos os feedbacks!'
                                    : 'Nenhum feedback recebido ainda.'}
                            </p>
                        </div>
                    ) : (
                        <div className="divide-y divide-slate-100">
                            {filteredFeedbacks.map((f) => (
                                <div
                                    key={f.id}
                                    className={`flex items-center gap-4 px-6 py-4 hover:bg-white transition-colors cursor-pointer ${f.isRead ? 'opacity-60' : 'bg-white'}`}
                                    onClick={() => setSelectedFeedback(f)}
                                    role="button"
                                    tabIndex={0}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            setSelectedFeedback(f);
                                        }
                                    }}
                                    title="Clique para ver a avaliação completa"
                                >
                                    {/* Coluna: estrelas */}
                                    <div className="shrink-0 w-28">
                                        <StarRating rating={f.rating ?? 0} size={14} />
                                    </div>

                                    {/* Coluna: mensagem */}
                                    <div className="flex-1 min-w-0">
                                        <p className="text-slate-700 text-sm italic truncate">
                                            {f.message
                                                ? `"${f.message}"`
                                                : <span className="text-slate-400 not-italic text-xs">Apenas avaliação por estrelas</span>
                                            }
                                        </p>
                                    </div>

                                    {/* Coluna: usuário e setor */}
                                    <div className="shrink-0 flex flex-col items-end gap-1 min-w-[160px]">
                                        <span className="flex items-center gap-1 text-xs font-semibold text-slate-700">
                                            <User size={11} className="text-emerald-500" /> {f.userName}
                                        </span>
                                        <span className="flex items-center gap-1 text-[11px] text-slate-500">
                                            <Building size={10} className="text-emerald-400" />
                                            <span className="bg-slate-100 px-1.5 py-0.5 rounded font-medium">{f.sectorName || 'Setor desconhecido'}</span>
                                        </span>
                                    </div>

                                    {/* Coluna: data e ações */}
                                    <div className="shrink-0 flex flex-col items-end gap-1.5 min-w-[110px]">
                                        <span className="flex items-center gap-1 text-[10px] text-slate-400">
                                            <Clock size={9} /> {toLocaleDateTimeString(f.createdAt)}
                                        </span>
                                        <div className="flex items-center gap-1.5">
                                            <span className={`text-[9px] font-black tracking-tighter uppercase px-1.5 py-0.5 rounded border ${f.source === 'POPUP' ? 'bg-blue-50 text-blue-600 border-blue-100' : 'bg-purple-50 text-purple-600 border-purple-100'}`}>
                                                {f.source}
                                            </span>
                                            {!f.isRead && (
                                                <button
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleMarkAsRead(f.id);
                                                    }}
                                                    className="flex items-center gap-0.5 text-[10px] font-bold text-emerald-600 hover:text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded-full border border-emerald-100 transition-colors"
                                                    title="Marcar como lido"
                                                >
                                                    <CheckCircle2 size={10} /> Lido
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {/* Rodapé */}
                <div className="bg-white border-t border-slate-200 px-6 py-3 flex justify-between items-center text-xs text-slate-400 shrink-0">
                    <p>Total de {feedbacks.length} feedbacks recebidos</p>
                    <p>gp-refino v0.0.0</p>
                </div>

                {/* Modal interno de detalhes */}
                {selectedFeedback && (
                    <div className="absolute inset-0 z-20 flex items-center justify-center p-4">
                        <div
                            className="absolute inset-0 bg-slate-900/50"
                            onClick={() => setSelectedFeedback(null)}
                        />
                        <div className="relative w-full max-w-2xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
                            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
                                <div>
                                    <h3 className="text-base font-bold text-slate-800">Avaliação completa</h3>
                                    <p className="text-xs text-slate-500 mt-0.5">Detalhes enviados pelo usuário</p>
                                </div>
                                <button
                                    onClick={() => setSelectedFeedback(null)}
                                    className="p-2 hover:bg-slate-100 rounded-full transition-colors text-slate-400"
                                    title="Fechar detalhes"
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            <div className="px-5 py-4 space-y-4 max-h-[65vh] overflow-y-auto">
                                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                                    <span className="inline-flex items-center gap-1">
                                        <User size={12} className="text-emerald-500" /> {selectedFeedback.userName}
                                    </span>
                                    <span className="inline-flex items-center gap-1">
                                        <Building size={12} className="text-emerald-400" /> {selectedFeedback.sectorName || 'Setor desconhecido'}
                                    </span>
                                    <span className="inline-flex items-center gap-1">
                                        <Clock size={12} /> {toLocaleDateTimeString(selectedFeedback.createdAt)}
                                    </span>
                                </div>

                                <div className="flex items-center gap-3">
                                    <StarRating rating={selectedFeedback.rating ?? 0} size={16} />
                                    <span className="text-xs font-semibold text-slate-500">Origem: {selectedFeedback.source}</span>
                                </div>

                                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
                                    {selectedFeedback.message ? (
                                        <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap break-words">
                                            {selectedFeedback.message}
                                        </p>
                                    ) : (
                                        <p className="text-sm text-slate-500 italic">Este feedback contém apenas avaliação por estrelas, sem comentário escrito.</p>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default FeedbackAdminModal;
