import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../supabase';
import { logger } from '../utils/logger';

export type PushStatus = 'loading' | 'unsupported' | 'denied' | 'subscribed' | 'unsubscribed';

export interface PushDevice {
    endpoint: string;
    userAgent: string | null;
    createdAt: string | null;
    lastUsedAt: string | null;
    /** true quando é a assinatura deste navegador/aparelho. */
    isCurrent: boolean;
}

const VAPID_PUBLIC_KEY: string | undefined = import.meta.env.VITE_VAPID_PUBLIC_KEY;

/** Converte a chave VAPID pública (base64url) para o formato do PushManager. */
function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
    const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
    const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const output = new Uint8Array(new ArrayBuffer(raw.length));
    for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
    return output;
}

function isSupported(): boolean {
    return (
        typeof window !== 'undefined' &&
        'serviceWorker' in navigator &&
        'PushManager' in window &&
        'Notification' in window &&
        !!VAPID_PUBLIC_KEY
    );
}

/** iOS só permite Web Push com o PWA instalado na tela de início (iOS >= 16.4). */
export function isIosWithoutPwa(): boolean {
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const isStandalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        (navigator as any).standalone === true;
    return isIos && !isStandalone;
}

/** Verdadeiro em smartphones/tablets — o lembrete de push é pensado para esse uso. */
export function isMobileDevice(): boolean {
    return /Mobile|Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
}

/** Descrição amigável do dispositivo a partir do user agent salvo na assinatura. */
export function describePushDevice(userAgent: string | null): string {
    if (!userAgent) return 'Dispositivo desconhecido';
    const ua = userAgent;
    let os = 'Dispositivo';
    if (/android/i.test(ua)) os = 'Android';
    else if (/iphone/i.test(ua)) os = 'iPhone';
    else if (/ipad/i.test(ua)) os = 'iPad';
    else if (/windows/i.test(ua)) os = 'Windows';
    else if (/macintosh|mac os/i.test(ua)) os = 'Mac';
    else if (/linux/i.test(ua)) os = 'Linux';

    let browser = 'Navegador';
    if (/edg\//i.test(ua)) browser = 'Edge';
    else if (/samsungbrowser/i.test(ua)) browser = 'Samsung Internet';
    else if (/opr\/|opera/i.test(ua)) browser = 'Opera';
    else if (/firefox/i.test(ua)) browser = 'Firefox';
    else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
    else if (/safari/i.test(ua)) browser = 'Safari';

    return `${os} · ${browser}`;
}

/** Endpoint da assinatura push deste navegador, se houver. */
async function getLocalEndpoint(): Promise<string | null> {
    if (!isSupported()) return null;
    try {
        const registration = await navigator.serviceWorker.ready;
        const sub = await registration.pushManager.getSubscription();
        return sub?.endpoint ?? null;
    } catch {
        return null;
    }
}

const INSTALL_ID_KEY = 'pushInstallId';

/** Identificador estável deste navegador, para não duplicar linhas de estado. */
function getInstallId(): string {
    let id = localStorage.getItem(INSTALL_ID_KEY);
    if (!id) {
        id = (crypto as any).randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
        localStorage.setItem(INSTALL_ID_KEY, id);
    }
    return id;
}

async function sha256Hex(value: string): Promise<string> {
    const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(buffer)).map(b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Reporta ao servidor o estado de notificações deste aparelho.
 *
 * É a única forma honesta de o painel administrativo saber que alguém bloqueou
 * as notificações no navegador ou está num iPhone sem o app instalado: o
 * servidor enxerga os dois casos como "zero assinaturas", igual a quem
 * simplesmente nunca ativou.
 */
async function reportClientState(userId: string): Promise<void> {
    try {
        const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
        const isStandalone =
            window.matchMedia('(display-mode: standalone)').matches ||
            (navigator as any).standalone === true;

        const permission: string = !isSupported()
            ? 'unsupported'
            : (Notification.permission || 'default');

        await supabase.from('push_client_state').upsert({
            user_id: userId,
            install_id: getInstallId(),
            permission,
            user_agent: navigator.userAgent.slice(0, 255),
            is_ios: isIos,
            is_standalone: isStandalone,
            has_local_subscription: !!(await getLocalEndpoint()),
            last_seen_at: new Date().toISOString(),
        }, { onConflict: 'user_id,install_id' });
    } catch (err: any) {
        logger.warn('usePushSubscription: falha ao reportar estado do aparelho', { error: err?.message });
    }
}

/** Marca a assinatura deste aparelho como vista agora (coluna "último uso" do painel). */
async function touchLastUsed(endpoint: string): Promise<void> {
    try {
        await supabase
            .from('push_subscriptions')
            .update({ last_used_at: new Date().toISOString() })
            .eq('endpoint', endpoint);
    } catch { /* métrica de diagnóstico: nunca deve atrapalhar o fluxo */ }
}

/** Guarda o rastro de uma assinatura removida, para o painel distinguir o motivo. */
async function recordRemoval(
    userId: string,
    endpoint: string,
    userAgent: string | null,
    subscribedAt: string | null,
    reason: 'USER' | 'ADMIN' | 'EXPIRED',
): Promise<void> {
    try {
        await supabase.from('push_subscription_history').insert({
            user_id: userId,
            endpoint_hash: await sha256Hex(endpoint),
            user_agent: userAgent,
            subscribed_at: subscribedAt,
            removed_reason: reason,
        });
    } catch { /* histórico é complementar; falha não bloqueia a remoção */ }
}

/**
 * Gerencia a assinatura Web Push do dispositivo atual:
 * permissão do navegador + PushManager + persistência em `push_subscriptions`.
 * Também expõe a lista de dispositivos do usuário cadastrados no servidor.
 */
export function usePushSubscription() {
    const [status, setStatus] = useState<PushStatus>('loading');
    const [isBusy, setIsBusy] = useState(false);
    const [devices, setDevices] = useState<PushDevice[]>([]);
    const [devicesLoading, setDevicesLoading] = useState(true);

    /** Carrega as assinaturas do usuário no servidor (RLS limita às próprias linhas). */
    const refreshDevices = useCallback(async (): Promise<PushDevice[]> => {
        setDevicesLoading(true);
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session?.user) {
                setDevices([]);
                return [];
            }
            const { data, error } = await supabase
                .from('push_subscriptions')
                .select('endpoint, user_agent, created_at, last_used_at')
                .eq('user_id', session.user.id)
                .order('created_at', { ascending: false });
            if (error) {
                logger.warn('usePushSubscription: falha ao listar dispositivos', { error: error.message });
                return [];
            }
            const localEndpoint = await getLocalEndpoint();
            const list: PushDevice[] = (data || []).map(row => ({
                endpoint: row.endpoint,
                userAgent: row.user_agent,
                createdAt: row.created_at,
                lastUsedAt: row.last_used_at,
                isCurrent: row.endpoint === localEndpoint,
            }));
            setDevices(list);
            return list;
        } catch {
            return [];
        } finally {
            setDevicesLoading(false);
        }
    }, []);

    useEffect(() => {
        let cancelled = false;

        const check = async () => {
            const registered = await refreshDevices();

            // Reporta o estado deste aparelho mesmo quando não há suporte: é
            // justamente o caso que o painel não consegue descobrir sozinho.
            const { data: { session } } = await supabase.auth.getSession();
            if (session?.user) await reportClientState(session.user.id);

            if (!isSupported()) {
                if (!cancelled) setStatus('unsupported');
                return;
            }
            if (Notification.permission === 'denied') {
                if (!cancelled) setStatus('denied');
                return;
            }
            const localEndpoint = await getLocalEndpoint();
            // "Ativo" exige assinatura no navegador E registrada no servidor —
            // uma assinatura local órfã (sem linha em push_subscriptions) não recebe push.
            const active = !!localEndpoint && registered.some(d => d.endpoint === localEndpoint);
            if (active && localEndpoint) await touchLastUsed(localEndpoint);
            if (!cancelled) setStatus(active ? 'subscribed' : 'unsubscribed');
        };

        check();
        return () => { cancelled = true; };
    }, [refreshDevices]);

    const subscribe = useCallback(async (): Promise<{ ok: boolean; reason?: string }> => {
        if (!isSupported()) return { ok: false, reason: 'Este navegador não suporta notificações push.' };
        setIsBusy(true);
        try {
            const permission = await Notification.requestPermission();
            if (permission !== 'granted') {
                setStatus(permission === 'denied' ? 'denied' : 'unsubscribed');
                return { ok: false, reason: 'Permissão de notificações não concedida.' };
            }

            const registration = await navigator.serviceWorker.ready;
            const sub =
                (await registration.pushManager.getSubscription()) ||
                (await registration.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY!),
                }));

            const { data: { session } } = await supabase.auth.getSession();
            if (!session?.user) return { ok: false, reason: 'Sessão expirada. Entre novamente.' };

            const json = sub.toJSON();
            const { error } = await supabase.from('push_subscriptions').upsert({
                user_id: session.user.id,
                endpoint: sub.endpoint,
                p256dh: json.keys?.p256dh || '',
                auth: json.keys?.auth || '',
                user_agent: navigator.userAgent.slice(0, 255),
            }, { onConflict: 'endpoint' });
            if (error) return { ok: false, reason: error.message };

            setStatus('subscribed');
            await refreshDevices();
            return { ok: true };
        } catch (err: any) {
            return { ok: false, reason: err?.message || 'Falha ao ativar notificações.' };
        } finally {
            setIsBusy(false);
        }
    }, [refreshDevices]);

    const unsubscribe = useCallback(async (): Promise<{ ok: boolean; reason?: string }> => {
        setIsBusy(true);
        try {
            const registration = await navigator.serviceWorker.ready;
            const sub = await registration.pushManager.getSubscription();
            if (sub) {
                const { data: { session } } = await supabase.auth.getSession();
                const anterior = devices.find(d => d.endpoint === sub.endpoint);
                await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
                if (session?.user) {
                    await recordRemoval(session.user.id, sub.endpoint, anterior?.userAgent ?? null, anterior?.createdAt ?? null, 'USER');
                }
                await sub.unsubscribe();
            }
            setStatus('unsubscribed');
            await refreshDevices();
            return { ok: true };
        } catch (err: any) {
            return { ok: false, reason: err?.message || 'Falha ao desativar notificações.' };
        } finally {
            setIsBusy(false);
        }
    }, [refreshDevices, devices]);

    /** Remove a assinatura de um dispositivo (deste ou de outro aparelho do usuário). */
    const removeDevice = useCallback(async (endpoint: string): Promise<{ ok: boolean; reason?: string }> => {
        setIsBusy(true);
        try {
            const { data: { session } } = await supabase.auth.getSession();
            const anterior = devices.find(d => d.endpoint === endpoint);

            const { error } = await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint);
            if (error) return { ok: false, reason: error.message };

            if (session?.user) {
                await recordRemoval(session.user.id, endpoint, anterior?.userAgent ?? null, anterior?.createdAt ?? null, 'USER');
            }

            // Se for o dispositivo atual, cancela também a assinatura no navegador.
            const localEndpoint = await getLocalEndpoint();
            if (localEndpoint === endpoint) {
                try {
                    const registration = await navigator.serviceWorker.ready;
                    const sub = await registration.pushManager.getSubscription();
                    if (sub) await sub.unsubscribe();
                } catch { /* assinatura local órfã não recebe push; ignorar */ }
                setStatus('unsubscribed');
            }
            await refreshDevices();
            return { ok: true };
        } catch (err: any) {
            return { ok: false, reason: err?.message || 'Falha ao remover dispositivo.' };
        } finally {
            setIsBusy(false);
        }
    }, [refreshDevices, devices]);

    return { status, isBusy, subscribe, unsubscribe, devices, devicesLoading, removeDevice, refreshDevices };
}
