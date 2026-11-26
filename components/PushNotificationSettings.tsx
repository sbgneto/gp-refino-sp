import React, { useState } from 'react';
import { BellOff, BellRing, Loader2, Monitor, Send, Smartphone, Trash2 } from 'lucide-react';
import { usePushSubscription, isIosWithoutPwa, describePushDevice, PushDevice } from '../hooks/usePushSubscription';
import { pushService } from '../services/PushService';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';

/**
 * Toggle de notificações Web Push do dispositivo atual.
 * Usado no perfil do empregado e no banner de opt-in pós-login.
 */
const formatPtBrDate = (iso: string | null): string | null => {
    if (!iso) return null;
    const d = new Date(iso);
    return isNaN(d.getTime()) ? null : d.toLocaleDateString('pt-BR');
};

/** Lista dos dispositivos do usuário cadastrados para receber push. */
const PushDeviceList: React.FC<{
    devices: PushDevice[];
    loading: boolean;
    isBusy: boolean;
    onRemove: (device: PushDevice) => void;
}> = ({ devices, loading, isBusy, onRemove }) => {
    if (loading) {
        return (
            <div className="flex items-center gap-2 text-slate-400 text-xs mt-3">
                <Loader2 size={14} className="animate-spin" /> Carregando dispositivos...
            </div>
        );
    }
    if (devices.length === 0) {
        return (
            <p className="text-xs text-slate-500 mt-3">
                Nenhum dispositivo cadastrado para receber notificações.
            </p>
        );
    }
    return (
        <div className="mt-3">
            <p className="text-xs font-bold text-slate-600 mb-1">
                Dispositivos ativados ({devices.length})
            </p>
            <ul className="flex flex-col gap-1">
                {devices.map(device => {
                    const isMobile = /android|iphone|ipad|ipod/i.test(device.userAgent || '');
                    const activatedAt = formatPtBrDate(device.createdAt);
                    return (
                        <li
                            key={device.endpoint}
                            className="flex items-center gap-2 bg-white/70 border border-slate-200 rounded px-2 py-1.5 text-xs"
                        >
                            {isMobile
                                ? <Smartphone size={14} className="text-slate-500 shrink-0" />
                                : <Monitor size={14} className="text-slate-500 shrink-0" />}
                            <span className="flex-1 min-w-0 truncate text-slate-700">
                                <span className="font-bold">{describePushDevice(device.userAgent)}</span>
                                {device.isCurrent && (
                                    <span className="ml-1.5 text-[10px] font-bold text-emerald-700 bg-emerald-100 rounded px-1 py-0.5 align-middle">
                                        este dispositivo
                                    </span>
                                )}
                                {activatedAt && <span className="text-slate-400"> · ativado em {activatedAt}</span>}
                            </span>
                            <button
                                type="button"
                                onClick={() => onRemove(device)}
                                disabled={isBusy}
                                className="text-slate-400 hover:text-red-600 transition-colors disabled:opacity-50 shrink-0"
                                title="Remover este dispositivo"
                                aria-label={`Remover ${describePushDevice(device.userAgent)}`}
                            >
                                <Trash2 size={14} />
                            </button>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
};

const PushNotificationSettings: React.FC<{
    compact?: boolean;
    /** Quando informado, exibe o botão de enviar uma notificação de teste aos dispositivos do usuário. */
    sectorId?: string;
}> = ({ compact = false, sectorId }) => {
    const { status, isBusy, subscribe, unsubscribe, devices, devicesLoading, removeDevice } = usePushSubscription();
    const [isTesting, setIsTesting] = useState(false);
    const toast = useToast();
    const confirm = useConfirm();

    const handleTest = async () => {
        if (!sectorId) return;
        setIsTesting(true);
        try {
            const res = await pushService.sendTest(sectorId);
            if (res.ok && res.sent > 0) {
                toast.success(`Notificação de teste enviada para ${res.sent} dispositivo${res.sent > 1 ? 's' : ''}. Ela deve chegar em instantes.`);
            } else if (res.ok) {
                toast.error(res.reason === 'sem dispositivos inscritos'
                    ? 'Nenhum dispositivo cadastrado para receber o teste. Ative as notificações primeiro.'
                    : 'A notificação de teste não foi enviada a nenhum dispositivo.');
            } else {
                toast.error(res.reason ? `Falha ao enviar o teste: ${res.reason}` : 'Falha ao enviar a notificação de teste.');
            }
        } finally {
            setIsTesting(false);
        }
    };

    const handleRemoveDevice = async (device: PushDevice) => {
        const ok = await confirm({
            title: 'Remover dispositivo',
            message: `O aparelho "${describePushDevice(device.userAgent)}" deixará de receber notificações push. Deseja continuar?`,
            confirmLabel: 'Remover',
            isDanger: true,
        });
        if (!ok) return;
        const res = await removeDevice(device.endpoint);
        if (res.ok) toast.info('Dispositivo removido. Ele não receberá mais notificações.');
        else toast.error(res.reason || 'Falha ao remover dispositivo.');
    };

    const handleToggle = async () => {
        if (status === 'subscribed') {
            const res = await unsubscribe();
            if (res.ok) toast.info('Notificações desativadas neste dispositivo.');
            else toast.error(res.reason || 'Falha ao desativar.');
        } else {
            const res = await subscribe();
            if (res.ok) toast.success('Notificações ativadas! Você receberá o lembrete antes do seu turno.');
            else toast.error(res.reason || 'Falha ao ativar.');
        }
    };

    if (status === 'loading') {
        return (
            <div className="flex items-center gap-2 text-slate-400 text-sm p-2">
                <Loader2 size={16} className="animate-spin" /> Verificando notificações...
            </div>
        );
    }

    if (status === 'unsupported') {
        return (
            <div>
                <div className="flex items-start gap-2 p-2 rounded bg-slate-50 text-slate-500 text-xs">
                    <BellOff size={16} className="mt-0.5 shrink-0" />
                    <span>
                        {isIosWithoutPwa()
                            ? 'No iPhone/iPad, instale o app na tela de início (Compartilhar → Adicionar à Tela de Início) para poder ativar as notificações.'
                            : 'Este navegador não suporta notificações push.'}
                    </span>
                </div>
                <PushDeviceList devices={devices} loading={devicesLoading} isBusy={isBusy} onRemove={handleRemoveDevice} />
            </div>
        );
    }

    if (status === 'denied') {
        return (
            <div>
                <div className="flex items-start gap-2 p-2 rounded bg-amber-50 border border-amber-200 text-amber-700 text-xs">
                    <BellOff size={16} className="mt-0.5 shrink-0" />
                    <span>
                        As notificações foram bloqueadas neste navegador.
                        Para reativar, permita notificações nas configurações do site (ícone de cadeado na barra de endereço).
                    </span>
                </div>
                <PushDeviceList devices={devices} loading={devicesLoading} isBusy={isBusy} onRemove={handleRemoveDevice} />
            </div>
        );
    }

    const subscribed = status === 'subscribed';

    return (
        <div className={compact ? '' : 'p-2 rounded hover:bg-slate-50'}>
            <div className="flex items-start gap-2 flex-wrap">
            <button
                type="button"
                onClick={handleToggle}
                disabled={isBusy}
                className={`px-3 py-2 rounded font-bold text-sm flex items-center gap-2 transition-colors disabled:opacity-50 shrink-0 ${
                    subscribed
                        ? 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                        : 'bg-[#007f3f] hover:bg-[#007339] text-white'
                }`}
            >
                {isBusy ? <Loader2 size={16} className="animate-spin" /> : subscribed ? <BellOff size={16} /> : <BellRing size={16} />}
                {subscribed ? 'Desativar neste dispositivo' : 'Ativar notificações'}
            </button>
            {subscribed && sectorId && (
                <button
                    type="button"
                    onClick={handleTest}
                    disabled={isBusy || isTesting}
                    className="px-3 py-2 rounded font-bold text-sm flex items-center gap-2 transition-colors disabled:opacity-50 shrink-0 bg-white border border-emerald-600 text-emerald-700 hover:bg-emerald-50"
                    title="Envia uma notificação de teste para todos os seus dispositivos ativados"
                >
                    {isTesting ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                    Enviar notificação de teste
                </button>
            )}
            {!compact && (
                <label className="cursor-default">
                    <span className="block font-bold text-slate-700 flex items-center gap-1">
                        <Smartphone size={14} /> Lembrete de turno no celular
                    </span>
                    <span className="text-xs text-slate-500">
                        {subscribed
                            ? 'Ativo: você receberá uma notificação antes do início do turno com o posto em que está alocado.'
                            : 'Receba uma notificação antes do início do turno informando o posto em que você está alocado.'}
                    </span>
                </label>
            )}
            </div>
            <PushDeviceList
                devices={devices}
                loading={devicesLoading}
                isBusy={isBusy}
                onRemove={handleRemoveDevice}
            />
        </div>
    );
};

export default PushNotificationSettings;
