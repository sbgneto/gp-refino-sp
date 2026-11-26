import React from 'react';
import { useIsFetching, useIsMutating } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';

/**
 * Indicador de sincronização em segundo plano.
 *
 * OTIMIZAÇÃO INP: `useIsFetching`/`useIsMutating` assinam o cache global do
 * TanStack Query e disparam um render a cada query que inicia ou termina —
 * incluindo as invalidações do Realtime. Mantê-los aqui, em um componente
 * folha, evita que esses eventos re-renderizem a árvore inteira do App.
 */
const SyncIndicator: React.FC = () => {
    const fetchingCount = useIsFetching();
    const mutatingCount = useIsMutating();
    const isSyncing = fetchingCount > 0 || mutatingCount > 0;

    if (!isSyncing) return null;

    return (
        <div className="fixed bottom-4 right-4 z-[110] animate-in fade-in slide-in-from-bottom-4 duration-300 print:hidden">
            <div className="bg-white/90 backdrop-blur-sm text-slate-700 px-4 py-2 rounded-lg shadow-lg flex items-center gap-3 border border-slate-200">
                <Loader2 size={18} className="animate-spin text-blue-600" />
                <span className="text-xs font-medium tracking-wide">Atualizando dados...</span>
            </div>
        </div>
    );
};

export default SyncIndicator;
