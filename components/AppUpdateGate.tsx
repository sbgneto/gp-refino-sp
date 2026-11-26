import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, AlertTriangle } from 'lucide-react';
import { supabase } from '../supabase';
import { logger } from '../utils/logger';
import {
    APP_BUILD_ID,
    APP_OUTDATED_EVENT,
    APP_VERSION_LABEL,
    autoUpdateExhausted,
    clearUpdateAttempts,
    forceAppUpdate,
} from '../utils/appBuild';

/** Intervalo entre consultas de rotina à versão mínima publicada. */
const CHECK_INTERVAL_MS = 15 * 60 * 1000;

/** Piso entre duas consultas, para o vaivém de abas não virar rajada de RPC. */
const CHECK_THROTTLE_MS = 60 * 1000;

/**
 * Bloqueia a aplicação quando o build carregado está abaixo do mínimo exigido.
 *
 * Duas fontes disparam o bloqueio:
 *
 * - **Ativa:** a RPC `get_min_client_build` é consultada na montagem, quando a
 *   aba volta a ficar visível, ao reconectar e a cada 15 min. É o que pega o
 *   PWA que ficou dias aberto em segundo plano, onde o `setInterval` do
 *   service worker é estrangulado pelo sistema.
 * - **Reativa:** o evento `app:outdated`, emitido pelo `fetch` do cliente
 *   Supabase quando o banco recusa uma escrita com HTTP 426.
 *
 * Enquanto a RPC não existir no banco (a migration é aplicada à mão no painel),
 * o erro é engolido e o app segue normalmente — o gate só passa a valer depois
 * de `sql/migration_client_version_gate.sql`.
 */
const AppUpdateGate: React.FC = () => {
    const [isBlocked, setIsBlocked] = useState(false);
    const [minBuild, setMinBuild] = useState<number | null>(null);
    const [isUpdating, setIsUpdating] = useState(false);
    const lastCheckRef = useRef(0);

    const checkMinBuild = useCallback(async (force = false) => {
        if (!navigator.onLine) return;

        const now = Date.now();
        if (!force && now - lastCheckRef.current < CHECK_THROTTLE_MS) return;
        lastCheckRef.current = now;

        const { data, error } = await supabase.rpc('get_min_client_build');

        if (error) {
            // Função ausente, sem permissão ou rede instável: não é motivo para
            // travar a tela de ninguém.
            logger.debug('Versão mínima não pôde ser consultada', { error: error.message });
            return;
        }

        const minimo = Number(data);
        if (!Number.isFinite(minimo) || minimo <= 0) return;

        setMinBuild(minimo);

        if (APP_BUILD_ID < minimo) {
            setIsBlocked(true);
        } else {
            clearUpdateAttempts();
        }
    }, []);

    // Consulta ativa: montagem, volta da aba, reconexão e intervalo fixo.
    useEffect(() => {
        void checkMinBuild(true);

        const onVisible = () => {
            if (document.visibilityState === 'visible') void checkMinBuild();
        };
        const onOnline = () => { void checkMinBuild(true); };
        const timer = setInterval(() => { void checkMinBuild(); }, CHECK_INTERVAL_MS);

        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('online', onOnline);

        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('online', onOnline);
        };
    }, [checkMinBuild]);

    // Reativo: o banco recusou uma escrita deste build.
    useEffect(() => {
        const onOutdated = () => setIsBlocked(true);
        window.addEventListener(APP_OUTDATED_EVENT, onOutdated);
        return () => window.removeEventListener(APP_OUTDATED_EVENT, onOutdated);
    }, []);

    // Primeira reação ao bloqueio é tentar resolver sozinho. `forceAppUpdate`
    // tem teto de tentativas por aba: se o build novo ainda não estiver no ar
    // (deploy em andamento, rollback), para de recarregar e deixa a tela para o
    // usuário decidir.
    useEffect(() => {
        if (!isBlocked || autoUpdateExhausted()) return;
        setIsUpdating(true);
        void forceAppUpdate({ auto: true });
    }, [isBlocked]);

    const onManualUpdate = useCallback(() => {
        setIsUpdating(true);
        void forceAppUpdate();
    }, []);

    if (!isBlocked) return null;

    return (
        <div
            className="fixed inset-0 z-[9999] bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="app-update-gate-title"
        >
            <div className="bg-white rounded-xl shadow-2xl max-w-md w-full p-6 text-center">
                <div className="bg-amber-50 text-amber-600 w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-4">
                    <AlertTriangle size={28} />
                </div>

                <h2 id="app-update-gate-title" className="text-lg font-bold text-slate-800">
                    Versão desatualizada
                </h2>
                <p className="text-sm text-slate-600 mt-2">
                    Esta versão do aplicativo não é mais aceita pelo servidor. Atualize para
                    continuar — nenhuma alteração feita agora seria salva.
                </p>

                <button
                    onClick={onManualUpdate}
                    disabled={isUpdating}
                    className="mt-6 w-full bg-[#007f3f] hover:bg-[#007339] disabled:opacity-60 text-white font-bold px-4 py-3 rounded-lg flex items-center justify-center gap-2 transition-colors"
                >
                    <RefreshCw size={18} className={isUpdating ? 'animate-spin' : undefined} />
                    {isUpdating ? 'Atualizando…' : 'Atualizar agora'}
                </button>

                <p className="text-[11px] text-slate-400 mt-4">
                    Versão instalada: {APP_VERSION_LABEL} (build {APP_BUILD_ID})
                    {minBuild !== null && <> · mínima exigida: build {minBuild}</>}
                </p>
                <p className="text-[11px] text-slate-400 mt-1">
                    Se a tela voltar depois de atualizar, feche e reabra o aplicativo.
                </p>
            </div>
        </div>
    );
};

export default AppUpdateGate;
