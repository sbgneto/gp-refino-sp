import React, { useState } from 'react';
import { X, Star, Send, MessageSquarePlus, CheckCircle2 } from 'lucide-react';
import { feedbackService, dismissFeedbackPopup } from '../services/FeedbackService';

interface FeedbackModalProps {
    isOpen: boolean;
    onClose: () => void;
    currentUser: { id: string; name: string };
    sectorId: string;
    sectorName: string;
    /** 'auto' = popup automático (tem botão "Agora não"); 'manual' = aberto pelo botão permanente */
    mode?: 'auto' | 'manual';
}

const FeedbackModal: React.FC<FeedbackModalProps> = ({
    isOpen,
    onClose,
    currentUser,
    sectorId,
    sectorName,
    mode = 'auto',
}) => {
    const [rating, setRating] = useState(0);
    const [hoveredStar, setHoveredStar] = useState(0);
    const [message, setMessage] = useState('');
    const [isSending, setIsSending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [submitted, setSubmitted] = useState(false);

    if (!isOpen) return null;

    const handleDismiss = () => {
        if (mode === 'auto') {
            dismissFeedbackPopup(currentUser.id, sectorId);
        }
        onClose();
    };

    const handleSubmit = async () => {
        if (mode === 'auto' && rating === 0) {
            setError('Por favor, selecione uma avaliação de 1 a 5 estrelas.');
            return;
        }
        if (mode === 'manual' && !message.trim()) {
            setError('Por favor, escreva sua sugestão ou comentário antes de enviar.');
            return;
        }
        setError(null);
        setIsSending(true);

        const { error: submitError } = await feedbackService.submit({
            userId: currentUser.id,
            userName: currentUser.name,
            sectorId,
            sectorName,
            rating: mode === 'auto' ? rating : undefined,
            message: message.trim() || undefined,
            source: mode === 'auto' ? 'POPUP' : 'MANUAL',
        });

        setIsSending(false);

        if (submitError) {
            setError('Não foi possível enviar o feedback. Tente novamente.');
        } else {
            setSubmitted(true);
        }
    };

    const ratingLabels = ['', 'Péssimo', 'Ruim', 'Regular', 'Bom', 'Excelente!'];
    const activeStar = hoveredStar || rating;

    return (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
            {/* Overlay */}
            <div
                className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-300"
                onClick={handleDismiss}
            />

            {/* Modal */}
            <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-300">

                {/* Header */}
                <div className="bg-gradient-to-br from-[#007f3f] to-emerald-700 px-6 py-6 text-white relative overflow-hidden">
                    <div className="absolute -right-6 -top-6 w-32 h-32 rounded-full bg-white/10" />
                    <div className="absolute -right-2 -bottom-8 w-24 h-24 rounded-full bg-white/5" />
                    <div className="relative flex items-start justify-between">
                        <div className="flex items-center gap-3">
                            <div className="p-2 bg-white/20 rounded-xl">
                                <MessageSquarePlus size={22} />
                            </div>
                            <div>
                                <h2 className="text-xl font-bold leading-tight">
                                    {mode === 'auto' ? 'O que está achando?' : 'Sua Opinião'}
                                </h2>
                                <p className="text-emerald-100 text-xs mt-0.5">
                                    {mode === 'auto'
                                        ? 'Sua experiência importa para nós!'
                                        : 'Sugestões, críticas e elogios são bem-vindos.'}
                                </p>
                            </div>
                        </div>
                        <button
                            onClick={handleDismiss}
                            className="p-1.5 hover:bg-white/20 rounded-lg transition-colors text-white/80 hover:text-white"
                        >
                            <X size={18} />
                        </button>
                    </div>
                </div>

                {/* Body */}
                <div className="p-6">
                    {submitted ? (
                        /* --- TELA DE CONFIRMAÇÃO --- */
                        <div className="flex flex-col items-center text-center gap-4 py-2">
                            <div className="w-16 h-16 bg-emerald-50 rounded-full flex items-center justify-center animate-in zoom-in duration-500">
                                <CheckCircle2 size={36} className="text-emerald-500" />
                            </div>
                            <div>
                                <h3 className="text-lg font-bold text-slate-800">Obrigado pelo feedback!</h3>
                                <p className="text-sm text-slate-500 mt-1">
                                    Sua opinião é fundamental para continuarmos melhorando o sistema.
                                </p>
                            </div>
                            {mode === 'auto' && (
                                <div className="w-full bg-amber-50 border border-amber-200 rounded-xl p-4 text-left">
                                    <p className="text-xs font-semibold text-amber-800 mb-1 flex items-center gap-1.5">
                                        <MessageSquarePlus size={14} />
                                        Sabia que você pode contribuir a qualquer momento?
                                    </p>
                                    <p className="text-xs text-amber-700 leading-relaxed">
                                        O botão <strong className="font-bold">💬</strong> na barra superior do Diário
                                        está sempre disponível para enviar novas sugestões, dúvidas ou críticas —
                                        quando quiser!
                                    </p>
                                </div>
                            )}
                            <button
                                onClick={onClose}
                                className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition-all active:scale-95 shadow-md shadow-emerald-100 text-sm"
                            >
                                Entendido!
                            </button>
                        </div>
                    ) : (
                        /* --- FORMULÁRIO --- */
                        <div className="space-y-5">

                            {/* Estrelas — apenas no popup automático */}
                            {mode === 'auto' && (
                                <div className="flex flex-col items-center gap-2">
                                    <p className="text-sm font-semibold text-slate-700">
                                        Como você avalia o aplicativo?
                                    </p>
                                    <div className="flex items-center gap-1.5">
                                        {[1, 2, 3, 4, 5].map((star) => (
                                            <button
                                                key={star}
                                                onClick={() => setRating(star)}
                                                onMouseEnter={() => setHoveredStar(star)}
                                                onMouseLeave={() => setHoveredStar(0)}
                                                className="transition-transform active:scale-90 hover:scale-110 focus:outline-none"
                                            >
                                                <Star
                                                    size={36}
                                                    className={`transition-colors duration-150 ${
                                                        star <= activeStar
                                                            ? 'fill-amber-400 text-amber-400'
                                                            : 'fill-slate-100 text-slate-300'
                                                    }`}
                                                />
                                            </button>
                                        ))}
                                    </div>
                                    <span
                                        className={`text-sm font-semibold transition-all duration-200 ${
                                            activeStar > 0 ? 'text-amber-600 opacity-100' : 'opacity-0'
                                        }`}
                                    >
                                        {ratingLabels[activeStar]}
                                    </span>
                                </div>
                            )}

                            {/* Textarea */}
                            <div>
                                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                                    Dúvidas, sugestões ou reclamações{' '}
                                    {mode === 'auto'
                                        ? <span className="font-normal text-slate-400">(opcional)</span>
                                        : <span className="font-normal text-red-400">*</span>
                                    }
                                </label>
                                <textarea
                                    value={message}
                                    onChange={(e) => setMessage(e.target.value)}
                                    placeholder="Escreva aqui o que você gostaria de compartilhar..."
                                    rows={3}
                                    maxLength={500}
                                    className="w-full resize-none text-sm border border-slate-200 rounded-xl px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-emerald-400 focus:border-emerald-400 transition-all placeholder:text-slate-300 text-slate-700"
                                />
                                <p className="text-right text-xs text-slate-400 mt-0.5">{message.length}/500</p>
                            </div>

                            {/* Erro */}
                            {error && (
                                <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                                    {error}
                                </p>
                            )}

                            {/* Botões */}
                            <div className="flex flex-col gap-2 pt-1">
                                <button
                                    onClick={handleSubmit}
                                    disabled={isSending}
                                    className="flex items-center justify-center gap-2 w-full py-3 px-4 bg-[#007f3f] hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-bold rounded-xl transition-all active:scale-95 shadow-lg shadow-emerald-100 text-sm"
                                >
                                    {isSending ? (
                                        <span className="animate-pulse">Enviando...</span>
                                    ) : (
                                        <>
                                            <Send size={16} />
                                            Enviar Feedback
                                        </>
                                    )}
                                </button>

                                {mode === 'auto' && (
                                    <button
                                        onClick={handleDismiss}
                                        className="w-full py-2 px-4 text-slate-400 hover:text-slate-600 text-xs font-medium transition-colors"
                                    >
                                        Agora não
                                    </button>
                                )}
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default FeedbackModal;
