import React from 'react';
import { Users, ClipboardCheck, ArrowRight, LayoutGrid, FlaskConical, TestTubes, Settings, AlertTriangle, Info } from 'lucide-react';
import { Sector, UserRole, GeneralSettings } from '../types';
import { hasPermission, Permission } from '../utils/permissions';
import { appHabilitado } from '../utils/sectorApps';
import { APP_VERSION_LABEL } from '../utils/appBuild';
import RoleSimulationSelect, { canSimulateRole } from './RoleSimulationSelect';

interface SectorAppSelectorProps {
    sector: Sector;
    /** Papel EFETIVO (já simulado / rebaixado por offline). Filtra os cards de app. */
    userRole: UserRole;
    generalSettings?: GeneralSettings;
    onSelectApp: (app: 'GP' | 'CHECKLIST' | 'AMOSTRAS') => void;
    onBack: () => void;
    /**
     * Papel REAL do usuário. NUNCA usar `userRole` para o seletor de simulação:
     * simulando um papel inferior o controle sumiria justamente na tela onde ele vive.
     */
    realUserRole: UserRole;
    simulatedRole: UserRole | null;
    onSimulateRole: (role: UserRole | null) => void;
    /** `checkPermission(View.SETTINGS)` calculado no App — mantém uma fonte única da regra. */
    canAccessSettings: boolean;
    onOpenSettings: () => void;
    pendingMembersCount?: number;
    /**
     * A configuração do setor (`general_settings`) não foi lida — `generalSettings`
     * é o padrão do sistema. Como o padrão traz o Amostras
     * DESLIGADO, sem este aviso a tela afirma "o setor não tem esses apps"
     * quando a verdade é "não consegui ler o que o setor tem".
     */
    settingsRowMissing?: boolean;
}

const SectorAppSelector: React.FC<SectorAppSelectorProps> = ({
    sector,
    userRole,
    generalSettings,
    onSelectApp,
    onBack,
    realUserRole,
    simulatedRole,
    onSimulateRole,
    canAccessSettings,
    onOpenSettings,
    pendingMembersCount = 0,
    settingsRowMissing = false,
}) => {
    // Quais apps o setor tem é decisão do super admin (`SectorAppsAdminCard`);
    // a leitura de chave ausente mora em `appHabilitado`.
    const enabledApps = generalSettings?.enabled_apps;
    const gpOn = appHabilitado(enabledApps, 'GP');
    const checklistOn = appHabilitado(enabledApps, 'CHECKLIST');
    const amostrasOn = appHabilitado(enabledApps, 'AMOSTRAS');

    // Determinar acessibilidade para cada app
    // Gestão de Pessoal é geralmente acessível se o usuário estiver no setor
    const canAccessGP = gpOn;
    const canAccessChecklist = checklistOn && hasPermission(userRole, Permission.VIEW_CHECKLIST, sector.id);
    const canAccessAmostras  = amostrasOn && hasPermission(userRole, Permission.VIEW_AMOSTRAS,  sector.id);

    // Desabilitado pela configuração do setor (habilitado mas sem permissão é diferente de desabilitado pelo admin)
    const checklistDisabledBySector = !checklistOn;

    return (
        <div className="h-full overflow-y-auto bg-slate-50 animate-in fade-in zoom-in duration-300">
            <div className="min-h-full p-6 md:p-12 flex flex-col items-center">
                <div className="max-w-4xl w-full my-auto">
                    {/* Barra de ações: voltar + acessos de gestão (Config e simulação de perfil).
                        Ficam aqui porque a sidebar — onde eles também existem — não é renderizada
                        nesta tela nem dentro dos sub-apps. */}
                    <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
                        <button
                            onClick={onBack}
                            className="flex items-center gap-2 text-slate-500 hover:text-[#007f3f] font-medium transition-colors group"
                        >
                            <ArrowRight size={20} className="rotate-180 group-hover:-translate-x-1 transition-transform" />
                            Voltar para Meus Setores
                        </button>

                        {(canAccessSettings || canSimulateRole(realUserRole)) && (
                        <div className="flex w-full items-center gap-2 sm:w-auto">
                            {canAccessSettings && (
                                <button
                                    onClick={onOpenSettings}
                                    title="Configurações do setor"
                                    className="relative inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 shadow-sm transition-all hover:border-[#007f3f] hover:text-[#007f3f] active:scale-95 sm:flex-none"
                                >
                                    <Settings size={18} /> Configurações
                                    {pendingMembersCount > 0 && (
                                        <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white shadow-md animate-pulse">
                                            {pendingMembersCount > 9 ? '9+' : pendingMembersCount}
                                        </span>
                                    )}
                                </button>
                            )}
                            <RoleSimulationSelect
                                realUserRole={realUserRole}
                                simulatedRole={simulatedRole}
                                onChange={onSimulateRole}
                                variant="inline"
                                className="flex-1 sm:w-72 sm:flex-none"
                            />
                        </div>
                        )}
                    </div>

                    <div className="text-center mb-12">
                        <div className="inline-flex items-center justify-center p-3 bg-white rounded-2xl shadow-sm mb-4">
                            <LayoutGrid size={32} className="text-[#007f3f]" />
                        </div>
                        <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight">
                            Aplicativos do Setor
                        </h1>
                        <p className="text-slate-500 mt-2 text-lg">
                            {sector.name} — Selecione para onde deseja ir
                        </p>
                    </div>

                    {settingsRowMissing && (
                        <div className="mb-8 flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-5">
                            <AlertTriangle size={20} className="mt-0.5 shrink-0 text-amber-600" />
                            <div className="text-sm text-amber-900">
                                <p className="font-bold">Não foi possível ler a configuração deste setor.</p>
                                <p className="mt-1">
                                    A lista abaixo é o <strong>padrão do sistema</strong>, não o que o setor tem ligado — aplicativos
                                    habilitados podem estar faltando aqui. Atualize o aplicativo; se continuar assim, peça a um
                                    administrador para conferir seu acesso ao setor.
                                </p>
                            </div>
                        </div>
                    )}

                    {simulatedRole && (
                        <div className="mb-8 flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-5">
                            <Info size={20} className="mt-0.5 shrink-0 text-slate-400" />
                            <div className="text-sm text-slate-600">
                                <p className="font-bold text-slate-800">A simulação troca só o perfil, e só no seu navegador.</p>
                                <p className="mt-1">
                                    As consultas continuam saindo com o <strong>seu</strong> acesso. Ela não reproduz a RLS do banco, o
                                    status da pessoa no setor, nem a versão do app instalada no aparelho dela — então "aparece na
                                    simulação" não garante "aparece para ela".
                                </p>
                            </div>
                        </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    {/* App: Gestão de Pessoal */}
                    {canAccessGP && (
                    <button
                        onClick={() => onSelectApp('GP')}
                        className="group relative flex flex-col bg-white rounded-3xl p-8 shadow-sm border border-slate-200 hover:border-[#007f3f] hover:shadow-xl transition-all duration-300 text-left overflow-hidden ring-offset-4 active:scale-[0.98]"
                    >
                        <div className="absolute top-0 right-0 p-8 text-slate-100 group-hover:text-green-50 transition-colors">
                            <Users size={120} strokeWidth={1} />
                        </div>
                        
                        <div className="relative z-10 w-14 h-14 rounded-2xl bg-blue-50 flex items-center justify-center text-blue-600 mb-6 group-hover:bg-[#007f3f] group-hover:text-white transition-colors duration-300">
                            <Users size={28} />
                        </div>
                        
                        <div className="relative z-10">
                            <h2 className="text-2xl font-bold text-slate-900 mb-2">Gestão de Pessoal</h2>
                            <p className="text-slate-500 leading-relaxed max-w-[240px]">
                                Escala diária, controle de férias, faltas, treinamentos e registros do setor.
                            </p>
                        </div>
                        
                        <div className="mt-8 flex items-center text-[#007f3f] font-bold gap-2 relative z-10">
                            Acessar Aplicativo <ArrowRight size={18} className="transition-transform group-hover:translate-x-1" />
                        </div>
                    </button>
                    )}

                    {/* App: Checklist & Inspeção */}
                    {checklistOn && (
                    <button
                        onClick={() => onSelectApp('CHECKLIST')}
                        disabled={!canAccessChecklist}
                        className={`group relative flex flex-col bg-white rounded-3xl p-8 shadow-sm border border-slate-200 hover:border-[#007f3f] hover:shadow-xl transition-all duration-300 text-left overflow-hidden ring-offset-4 active:scale-[0.98] ${!canAccessChecklist ? 'opacity-60 grayscale cursor-not-allowed' : ''}`}
                    >
                        <div className="absolute top-0 right-0 p-8 text-slate-100 group-hover:text-green-50 transition-colors">
                            <ClipboardCheck size={120} strokeWidth={1} />
                        </div>
                        
                        <div className="relative z-10 w-14 h-14 rounded-2xl bg-amber-50 flex items-center justify-center text-amber-600 mb-6 group-hover:bg-[#007f3f] group-hover:text-white transition-colors duration-300">
                            <ClipboardCheck size={28} />
                        </div>
                        
                        <div className="relative z-10">
                            <h2 className="text-2xl font-bold text-slate-900 mb-2">Checklist & Inspeção</h2>
                            <p className="text-slate-500 leading-relaxed max-w-[240px]">
                                Verificação de ativos, inspeção de postos, gestão de anomalias e histórico.
                            </p>
                        </div>
                        
                        {!canAccessChecklist && (
                            <div className="mt-4 text-rose-500 text-sm font-medium relative z-10">
                                Você não possui permissão para este aplicativo.
                            </div>
                        )}
                        
                        {canAccessChecklist && (
                            <div className="mt-8 flex items-center text-[#007f3f] font-bold gap-2 relative z-10">
                                Acessar Aplicativo <ArrowRight size={18} className="transition-transform group-hover:translate-x-1" />
                            </div>
                        )}
                    </button>
                    )}

                    {/* App: Amostras */}
                    {amostrasOn && (
                    <button
                        onClick={() => onSelectApp('AMOSTRAS')}
                        disabled={!canAccessAmostras}
                        className={`group relative flex flex-col bg-white rounded-3xl p-8 shadow-sm border border-slate-200 hover:border-[#007f3f] hover:shadow-xl transition-all duration-300 text-left overflow-hidden ring-offset-4 active:scale-[0.98] ${!canAccessAmostras ? 'opacity-60 grayscale cursor-not-allowed' : ''}`}
                    >
                        <div className="absolute top-0 right-0 p-8 text-slate-100 group-hover:text-green-50 transition-colors">
                            <FlaskConical size={120} strokeWidth={1} />
                        </div>

                        <div className="relative z-10 w-14 h-14 rounded-2xl bg-cyan-50 flex items-center justify-center text-cyan-600 mb-6 group-hover:bg-[#007f3f] group-hover:text-white transition-colors duration-300">
                            <FlaskConical size={28} />
                        </div>

                        <div className="relative z-10">
                            <h2 className="text-2xl font-bold text-slate-900 mb-2">Amostras</h2>
                            <p className="text-slate-500 leading-relaxed max-w-[240px]">
                                Registro de amostras por turno, configuração de produtos e impressão de etiquetas.
                            </p>
                        </div>

                        {!canAccessAmostras && (
                            <div className="mt-4 text-rose-500 text-sm font-medium relative z-10">
                                Você não possui permissão para este aplicativo.
                            </div>
                        )}

                        {canAccessAmostras && (
                            <div className="mt-8 flex items-center text-[#007f3f] font-bold gap-2 relative z-10">
                                Acessar Aplicativo <ArrowRight size={18} className="transition-transform group-hover:translate-x-1" />
                            </div>
                        )}
                    </button>
                    )}

                </div>
                
                <div className="mt-12 flex flex-col items-center gap-3">
                    <button
                        onClick={onBack}
                        className="text-slate-400 hover:text-[#007f3f] text-sm font-medium flex items-center gap-2 transition-colors group"
                    >
                        <ArrowRight size={16} className="rotate-180 group-hover:-translate-x-1 transition-transform" /> Voltar para Meus Setores
                    </button>
                    {/*
                      A versão do app fica aqui porque é desta tela que se diz "o
                      aplicativo não aparece para mim". Um app antigo no aparelho
                      não tem o card do sub-app novo, e o gate de versão nasce
                      desligado — nada força a atualização. Com o rótulo visível a
                      pergunta "que versão você está usando?" se responde por
                      telefone, sem devtools.
                    */}
                    <p className="text-[11px] text-slate-300 select-text">Versão {APP_VERSION_LABEL}</p>
                </div>
            </div>
        </div>
    </div>
);
};

export default SectorAppSelector;
