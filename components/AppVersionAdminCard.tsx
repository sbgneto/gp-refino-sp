import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Loader2, RefreshCw } from 'lucide-react';
import { supabase } from '../supabase';
import { useConfirm } from './ConfirmProvider';
import { useToast } from './ToastProvider';
import { APP_BUILD_ID, APP_VERSION_LABEL } from '../utils/appBuild';

/**
 * Controle do gate de versão do cliente (só super admin).
 *
 * "Exigir esta versão" publica o build DESTA sessão como mínimo aceito. É
 * seguro por construção: o build que está rodando aqui veio da Vercel, então
 * todo mundo consegue chegar nele recarregando. Quem estiver abaixo passa a
 * receber HTTP 426 em qualquer escrita e cai na tela de atualização.
 *
 * O banco é a autoridade — ver sql/migration_client_version_gate.sql. Enquanto
 * a migration não for aplicada, este cartão avisa que o gate está indisponível.
 */
const AppVersionAdminCard: React.FC = () => {
    const [minBuild, setMinBuild] = useState<number | null>(null);
    const [indisponivel, setIndisponivel] = useState(false);
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const toast = useToast();
    const confirm = useConfirm();

    const carregar = useCallback(async () => {
        setIsLoading(true);
        const { data, error } = await supabase.rpc('get_min_client_build');
        if (error) {
            setIndisponivel(true);
        } else {
            setIndisponivel(false);
            setMinBuild(Number(data) || 0);
        }
        setIsLoading(false);
    }, []);

    useEffect(() => { void carregar(); }, [carregar]);

    const publicar = useCallback(async (build: number) => {
        const ligando = build > 0;
        const ok = await confirm({
            title: ligando ? 'Exigir esta versão?' : 'Desligar a exigência?',
            message: ligando
                ? 'Todos os usuários em versões anteriores serão bloqueados até atualizarem o aplicativo. Quem estiver com uma tela aberta perde alterações não salvas.'
                : 'Qualquer versão do aplicativo voltará a poder gravar dados.',
            confirmLabel: ligando ? 'Exigir' : 'Desligar',
            isDanger: ligando,
        });
        if (!ok) return;

        setIsSaving(true);
        const { error } = await supabase.rpc('set_min_client_build', { p_build: build });
        setIsSaving(false);

        if (error) {
            toast.error(`Não foi possível publicar a versão mínima: ${error.message}`);
            return;
        }

        setMinBuild(build);
        toast.success(ligando ? 'Versão mínima publicada.' : 'Exigência de versão desligada.');
    }, [confirm, toast]);

    const gateLigado = (minBuild ?? 0) > 0;

    return (
        <section className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="flex items-start gap-3">
                    <div className="bg-slate-100 text-slate-600 p-2 rounded-lg shrink-0">
                        <ShieldCheck size={20} />
                    </div>
                    <div>
                        <h3 className="font-semibold text-slate-800">Versão do aplicativo</h3>
                        <p className="text-sm text-slate-500">
                            Esta sessão: <span className="font-mono">{APP_VERSION_LABEL}</span>
                            {' '}(build <span className="font-mono">{APP_BUILD_ID}</span>)
                        </p>

                        {isLoading ? (
                            <p className="text-sm text-slate-400 mt-1 flex items-center gap-2">
                                <Loader2 size={14} className="animate-spin" /> Consultando o mínimo publicado…
                            </p>
                        ) : indisponivel ? (
                            <p className="text-sm text-amber-600 mt-1">
                                Gate indisponível — aplique <span className="font-mono">sql/migration_client_version_gate.sql</span> no painel do Supabase.
                            </p>
                        ) : gateLigado ? (
                            <p className="text-sm text-slate-600 mt-1">
                                Mínimo exigido: <span className="font-mono">{minBuild}</span>
                                {APP_BUILD_ID >= (minBuild ?? 0)
                                    ? <span className="text-emerald-600"> · esta sessão está em dia</span>
                                    : <span className="text-red-600"> · esta sessão está abaixo do mínimo</span>}
                            </p>
                        ) : (
                            <p className="text-sm text-slate-500 mt-1">
                                Sem exigência de versão — qualquer build consegue gravar.
                            </p>
                        )}
                    </div>
                </div>

                {!indisponivel && !isLoading && (
                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => void carregar()}
                            className="p-2 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-50 transition-colors"
                            title="Reconsultar"
                        >
                            <RefreshCw size={16} />
                        </button>
                        {gateLigado && (
                            <button
                                onClick={() => void publicar(0)}
                                disabled={isSaving}
                                className="px-3 py-2 text-sm font-medium text-slate-600 hover:text-slate-800 border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors"
                            >
                                Desligar
                            </button>
                        )}
                        <button
                            onClick={() => void publicar(APP_BUILD_ID)}
                            disabled={isSaving || minBuild === APP_BUILD_ID}
                            className="px-3 py-2 text-sm font-bold text-white bg-[#007f3f] hover:bg-[#007339] rounded-lg disabled:opacity-60 transition-colors"
                        >
                            {isSaving ? 'Publicando…' : 'Exigir esta versão'}
                        </button>
                    </div>
                )}
            </div>
        </section>
    );
};

export default AppVersionAdminCard;
