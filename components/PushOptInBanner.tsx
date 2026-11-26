import React, { useState } from 'react';
import { BellRing, X, Loader2 } from 'lucide-react';
import { usePushSubscription, isIosWithoutPwa, isMobileDevice } from '../hooks/usePushSubscription';
import { useToast } from './ToastProvider';

const DISMISS_KEY = 'pushOptInBannerDismissed';

/**
 * Banner discreto pós-login convidando o empregado a ativar as notificações
 * push (lembrete de turno). Só aparece quando o navegador suporta push,
 * a permissão ainda não foi decidida, o usuário não dispensou o convite e o
 * aparelho é um celular — é para lá que o lembrete de turno faz sentido.
 */
const PushOptInBanner: React.FC = () => {
    const { status, isBusy, subscribe } = usePushSubscription();
    const toast = useToast();
    const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY) === 'true');

    const shouldShow =
        !dismissed &&
        status === 'unsubscribed' &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'default' &&
        !isIosWithoutPwa() &&
        isMobileDevice();

    if (!shouldShow) return null;

    const dismiss = () => {
        localStorage.setItem(DISMISS_KEY, 'true');
        setDismissed(true);
    };

    const activate = async () => {
        const res = await subscribe();
        if (res.ok) {
            toast.success('Notificações ativadas! Você receberá o lembrete antes do seu turno.');
            dismiss();
        } else {
            toast.error(res.reason || 'Falha ao ativar notificações.');
        }
    };

    return (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[105] w-[calc(100%-2rem)] max-w-md animate-in fade-in slide-in-from-bottom-4 duration-300 print:hidden">
            <div className="bg-white rounded-xl shadow-xl border border-slate-200 p-4 flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-[#007f3f]/10 flex items-center justify-center shrink-0">
                    <BellRing size={20} className="text-[#007f3f]" />
                </div>
                <div className="flex-1 min-w-0">
                    <p className="font-bold text-slate-800 text-sm">Lembrete de turno no celular</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                        Ative as notificações para saber seu posto antes do início de cada turno.
                    </p>
                    <div className="flex gap-2 mt-3">
                        <button
                            type="button"
                            onClick={activate}
                            disabled={isBusy}
                            className="bg-[#007f3f] hover:bg-[#007339] text-white px-3 py-1.5 rounded font-bold text-xs flex items-center gap-1.5 transition-colors disabled:opacity-50"
                        >
                            {isBusy && <Loader2 size={14} className="animate-spin" />}
                            Ativar
                        </button>
                        <button
                            type="button"
                            onClick={dismiss}
                            className="text-slate-500 hover:text-slate-700 px-3 py-1.5 rounded font-bold text-xs transition-colors"
                        >
                            Agora não
                        </button>
                    </div>
                </div>
                <button type="button" onClick={dismiss} className="text-slate-400 hover:text-slate-600 shrink-0" aria-label="Fechar">
                    <X size={16} />
                </button>
            </div>
        </div>
    );
};

export default PushOptInBanner;
