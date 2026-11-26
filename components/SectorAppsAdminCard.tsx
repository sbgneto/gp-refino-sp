import React, { useCallback, useEffect, useState } from 'react';
import { AppWindow, ChevronDown, Loader2, RefreshCw } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../supabase';
import { useConfirm } from './ConfirmProvider';
import { useToast } from './ToastProvider';
import { SETTINGS_QUERY_KEY } from '../hooks/useSettings';
import { auditService } from '../services/AuditService';
import { SECTOR_APPS, SectorAppKey, EnabledApps, appHabilitado, comAppAlternado } from '../utils/sectorApps';

interface LinhaSetor {
    id: string;
    name: string;
    /** `undefined` = o setor não tem linha em `general_settings` (vale o padrão). */
    enabledApps: Partial<EnabledApps> | null | undefined;
}

interface Props {
    user: { id: string; name: string };
}

/**
 * Aplicativos visíveis por setor (só super admin).
 *
 * Esta é a única tela que escreve `general_settings.enabled_apps`; nas
 * Configurações do setor a lista é somente-leitura, e o banco recusa a troca
 * vinda de outro perfil (`sql/archive/migration_enabled_apps_super_admin.sql`).
 */
const SectorAppsAdminCard: React.FC<Props> = ({ user }) => {
    // Nasce recolhido: o painel é consultado raramente, e a tela inicial é de
    // todo dia. Os setores só são lidos na primeira vez que ele abre.
    const [aberto, setAberto] = useState(false);
    const [linhas, setLinhas] = useState<LinhaSetor[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [erro, setErro] = useState<string | null>(null);
    const [salvando, setSalvando] = useState<string | null>(null);
    const toast = useToast();
    const confirm = useConfirm();
    const queryClient = useQueryClient();

    const carregar = useCallback(async () => {
        setIsLoading(true);
        const [resSetores, resConfig] = await Promise.all([
            supabase.from('sectors').select('id, name').order('name'),
            supabase.from('general_settings').select('sector_id, enabled_apps'),
        ]);
        if (resSetores.error || resConfig.error) {
            setErro((resSetores.error ?? resConfig.error)!.message);
            setIsLoading(false);
            return;
        }
        const porSetor = new Map<string, Partial<EnabledApps> | null>(
            (resConfig.data ?? []).map(r => [r.sector_id as string, r.enabled_apps as Partial<EnabledApps> | null]),
        );
        setLinhas((resSetores.data ?? []).map(s => ({
            id: s.id,
            name: s.name,
            enabledApps: porSetor.has(s.id) ? porSetor.get(s.id) : undefined,
        })));
        setErro(null);
        setIsLoading(false);
    }, []);

    const [carregado, setCarregado] = useState(false);
    useEffect(() => {
        if (!aberto || carregado) return;
        setCarregado(true);
        void carregar();
    }, [aberto, carregado, carregar]);

    const alternar = useCallback(async (linha: LinhaSetor, key: SectorAppKey) => {
        const app = SECTOR_APPS.find(a => a.key === key)!;
        const ligar = !appHabilitado(linha.enabledApps, key);

        if (!ligar) {
            const ok = await confirm({
                title: `Desligar ${app.label} em ${linha.name}?`,
                message: 'O aplicativo some do seletor para todos os usuários do setor. Os dados dele não são apagados — religar traz tudo de volta.',
                confirmLabel: 'Desligar',
                isDanger: true,
            });
            if (!ok) return;
        }

        const novo = comAppAlternado(linha.enabledApps, key, ligar);
        const chave = `${linha.id}:${key}`;
        setSalvando(chave);
        const { error } = await supabase
            .from('general_settings')
            .upsert({ sector_id: linha.id, enabled_apps: novo }, { onConflict: 'sector_id' });
        setSalvando(null);

        if (error) {
            toast.error(`Não foi possível salvar: ${error.message}`);
            return;
        }

        setLinhas(prev => prev.map(l => l.id === linha.id ? { ...l, enabledApps: novo } : l));
        void queryClient.invalidateQueries({ queryKey: [...SETTINGS_QUERY_KEY, linha.id] });
        void auditService.logDataAction('UPDATE', { id: user.id, name: user.name, sectorId: linha.id }, 'general_settings', linha.id, {
            app: key,
            antes: linha.enabledApps ?? null,
            depois: novo,
        });
        toast.success(`${app.label} ${ligar ? 'ligado' : 'desligado'} em ${linha.name}.`);
    }, [confirm, toast, queryClient, user.id, user.name]);

    return (
        <section className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <div className={`flex items-start justify-between gap-4 ${aberto ? 'mb-4' : ''}`}>
                <button
                    type="button"
                    onClick={() => setAberto(v => !v)}
                    aria-expanded={aberto}
                    className="flex items-start gap-3 text-left flex-1 min-w-0"
                >
                    <div className="bg-slate-100 text-slate-600 p-2 rounded-lg shrink-0">
                        <AppWindow size={20} />
                    </div>
                    <div>
                        <h3 className="font-semibold text-slate-800">Aplicativos por setor</h3>
                        <p className="text-sm text-slate-500">
                            Quais aplicativos aparecem no seletor de cada setor. O acesso dentro de cada app continua seguindo as permissões do setor.
                        </p>
                    </div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                    {aberto && (
                        <button
                            onClick={() => void carregar()}
                            className="p-2 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-50 transition-colors"
                            title="Reconsultar"
                        >
                            <RefreshCw size={16} />
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => setAberto(v => !v)}
                        aria-label={aberto ? 'Recolher' : 'Expandir'}
                        className="p-2 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-50 transition-colors"
                    >
                        <ChevronDown size={18} className={`transition-transform ${aberto ? 'rotate-180' : ''}`} />
                    </button>
                </div>
            </div>

            {!aberto ? null : isLoading ? (
                <p className="text-sm text-slate-400 flex items-center gap-2">
                    <Loader2 size={14} className="animate-spin" /> Carregando setores…
                </p>
            ) : erro ? (
                <p className="text-sm text-red-600">Não foi possível carregar: {erro}</p>
            ) : (
                <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="text-left text-xs text-slate-500 border-b border-slate-100">
                                <th className="py-2 pr-4 font-semibold">Setor</th>
                                {SECTOR_APPS.map(app => (
                                    <th key={app.key} className="py-2 px-2 font-semibold text-center whitespace-nowrap" title={app.descricao}>
                                        {app.label}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {linhas.map(linha => (
                                <tr key={linha.id} className="border-b border-slate-50 last:border-0">
                                    <td className="py-2 pr-4">
                                        <span className="font-medium text-slate-700">{linha.name}</span>
                                        {linha.enabledApps === undefined && (
                                            <span className="block text-[11px] text-amber-600">sem configuração — valendo o padrão</span>
                                        )}
                                    </td>
                                    {SECTOR_APPS.map(app => {
                                        const ligado = appHabilitado(linha.enabledApps, app.key);
                                        const ocupado = salvando === `${linha.id}:${app.key}`;
                                        return (
                                            <td key={app.key} className="py-2 px-2 text-center">
                                                <button
                                                    type="button"
                                                    role="switch"
                                                    aria-checked={ligado}
                                                    aria-label={`${app.label} em ${linha.name}`}
                                                    disabled={salvando !== null}
                                                    onClick={() => void alternar(linha, app.key)}
                                                    className="relative inline-flex h-6 w-11 items-center rounded-full transition-colors disabled:opacity-60"
                                                    style={{ backgroundColor: ligado ? '#3b82f6' : '#e2e8f0' }}
                                                >
                                                    {ocupado ? (
                                                        <Loader2 size={14} className="animate-spin text-white mx-auto" />
                                                    ) : (
                                                        <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${ligado ? 'translate-x-6' : 'translate-x-1'}`} />
                                                    )}
                                                </button>
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
};

export default SectorAppsAdminCard;
