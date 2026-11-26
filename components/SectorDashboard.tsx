import React, { useState, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Sector, User, UserRole } from '../types';
import { useSectors, SECTORS_QUERY_KEY, SectorWithMeta } from '../hooks/useSectors';
import { useSectorDashboardStats } from '../hooks/useSectorDashboardStats';
import { useProjectedVacanciesMonthly } from '../hooks/useProjectedVacanciesMonthly';
import {
    Plus, Users, ArrowRight, LayoutGrid, Copy, Trash2, LogOut, Shield, Loader2, Search, Building, Lock, Unlock, Crown, UserCheck, MoreVertical, CheckSquare, Square, Zap, GraduationCap, AlertCircle, X, UserPlus, UserX, ChevronDown, CornerUpLeft } from 'lucide-react';
import { SYSTEM_IDS, getSectorSystemIds } from '../data';
import { supabase } from '../supabase';
import { useConfirm } from './ConfirmProvider';
import { useToast } from './ToastProvider';
import { permissionsService } from '../services/PermissionsService';
import { getDefaultRolePermissions, ROLE_LABELS } from '../utils/permissions';
import { feedbackService } from '../services/FeedbackService';
import FeedbackAdminModal from './FeedbackAdminModal';
import AppVersionAdminCard from './AppVersionAdminCard';
import SectorAppsAdminCard from './SectorAppsAdminCard';
import UsageAnalyticsAdminCard from './UsageAnalyticsAdminCard';
import { MessageSquare } from 'lucide-react';

interface SectorDashboardProps {
    sectors: Sector[]; // Legado
    onCreateSector: (name: string, description: string, isPrivate: boolean) => void; // Legado
    onJoinSector: (sectorId: string) => void; // Legado
    onRequestAccess: (sectorId: string) => void; // Legado
    onEnterSector: (sector: Sector) => void;
    onLogout: () => void;
    user: User & { role?: UserRole };
    isOnline?: boolean;
}

// Interface estendida para exibição com metadados adicionais
// Metadados são importados de useSectors

/**
 * Componente que exibe a contagem de usuários online em um setor específico.
 * Utiliza o Supabase Presence para rastrear conexões em tempo real.
 */
const SectorOnlineCount: React.FC<{
    sectorId: string,
    user: User,
    isOnline?: boolean,
    isActive?: boolean
}> = ({ sectorId, user, isOnline = true, isActive = true }) => {
    const [count, setCount] = useState(0);
    const channelRef = useRef<any>(null);

    useEffect(() => {
        if (!isOnline || !isActive || !user) {
            setCount(0);
            return;
        }

        const channelName = `presence:sector:${sectorId}`;

        const timer = setTimeout(() => {
            const channel = supabase.channel(channelName, {
                config: {
                    presence: {
                        key: user.id,
                    },
                },
            });
            channelRef.current = channel;

            channel
                .on('presence', { event: 'sync' }, () => {
                    const state = channel.presenceState();
                    // Filtra apenas usuários que NÃO estão apenas navegando (estão dentro do setor)
                    const activeUsersCount = Object.keys(state).filter(key => {
                        const sessions = state[key] as any[];
                        return sessions.some(s => !s.is_browsing);
                    }).length;
                    setCount(activeUsersCount);
                })
                .subscribe(async (status) => {
                    if (status === 'SUBSCRIBED') {
                        // Escolhe uma cor para o avatar se aparecer em widgets
                        const COLORS = ['bg-red-500', 'bg-blue-500', 'bg-green-500', 'bg-amber-500', 'bg-purple-500'];
                        const colorIndex = (user.id.charCodeAt(0) + user.id.charCodeAt(user.id.length - 1)) % COLORS.length;

                        await channel.track({
                            user_id: user.id,
                            name: user.name,
                            online_at: new Date().toISOString(),
                            color: COLORS[colorIndex],
                            is_browsing: true
                        });
                    }
                });
        }, 300);

        return () => {
            clearTimeout(timer);
            if (channelRef.current) {
                supabase.removeChannel(channelRef.current);
                channelRef.current = null;
            }
        };
    }, [sectorId, isOnline, isActive, user]);

    if (count === 0) return null;

    return (
        <div className="flex items-center gap-2 text-[#007f3f]">
            <div className="relative flex items-center justify-center">
                {/* Efeito de pulso para indicar atividade em tempo real */}
                <div className="w-2 h-2 rounded-full bg-[#007f3f] animate-ping absolute" />
                <div className="w-2 h-2 rounded-full bg-[#007f3f] relative" />
            </div>
            <span className="font-medium text-xs">{count} {count === 1 ? 'usuário online' : 'usuários online'}</span>
        </div>
    );
};

/**
 * Exibe reforços registrados no mês (número principal) e o total estimado
 * (registrados + vagas projetadas pela simulação), espelhando o card de
 * Reforços da StatisticsView.
 */
const SectorProjectedStat: React.FC<{
    sectorId: string;
    extraHolidays?: Sector['extra_holidays'];
    registeredTotal?: number;
    isRegisteredLoading?: boolean;
}> = ({ sectorId, extraHolidays, registeredTotal, isRegisteredLoading }) => {
    const { data: projectedVacancies, internas, isLoading: isSimLoading } = useProjectedVacanciesMonthly(sectorId, extraHolidays);
    const estimated = registeredTotal != null && projectedVacancies != null
        ? registeredTotal + projectedVacancies
        : null;
    return (
        <div className="flex flex-col items-center gap-0.5 p-2 bg-amber-50 rounded-lg border border-amber-100">
            {isRegisteredLoading ? (
                <Loader2 size={14} className="animate-spin text-amber-400" />
            ) : (
                <span className="text-base font-bold text-amber-700 leading-none">
                    {registeredTotal ?? '–'}
                </span>
            )}
            <span className="text-[10px] text-amber-500 text-center leading-tight flex items-center gap-0.5">
                <Zap size={9} /> reforços
            </span>
            {/* Estimativa do mês numa linha própria: dividida na mesma linha do rótulo,
                ela quebrava no meio ("(121 est. · / 15)") na largura do card. */}
            {isSimLoading ? (
                <Loader2 size={10} className="animate-spin text-amber-300 mt-0.5" />
            ) : estimated != null && estimated > (registeredTotal ?? 0) && (
                <div className="mt-0.5 flex flex-wrap items-center justify-center gap-1 text-[9px] font-semibold leading-none">
                    <span
                        className="whitespace-nowrap px-1 py-0.5 rounded bg-amber-100 text-amber-700"
                        title="Registrados no mês + vagas ainda em aberto até o fim do mês"
                    >
                        {estimated} est.
                    </span>
                    {internas > 0 && (
                        <span
                            className="inline-flex items-center gap-0.5 whitespace-nowrap px-1 py-0.5 rounded bg-sky-100 text-sky-700 cursor-help"
                            title={`Das vagas estimadas, ${internas} são remanejáveis (fecham cancelando treinamento ou tirando do Extras); ${estimated - internas} pedem reforço de fora`}
                        >
                            <CornerUpLeft size={9} strokeWidth={3} />{internas}
                        </span>
                    )}
                </div>
            )}
        </div>
    );
};

/**
 * Dashboard de Setores: Tela inicial onde o usuário escolhe ou gerencia setores.
 * Permite criar, entrar, solicitar acesso ou duplicar setores existentes.
 */
const SectorDashboard: React.FC<SectorDashboardProps> = ({
    user, onEnterSector, onLogout, isOnline = true
}) => {
    const queryClient = useQueryClient();
    const { data: fetchedSectors = [], isLoading: isLoadingSectors } = useSectors(user.id);

    const confirm = useConfirm();
    const toast = useToast();
    const [globalOnlineCount, setGlobalOnlineCount] = useState(0);

    // Estados para o formulário de criação de novo setor
    const [isCreating, setIsCreating] = useState(false);
    const [newSectorName, setNewSectorName] = useState('');
    const [newSectorDesc, setNewSectorDesc] = useState('');
    const [newSectorPrivate, setNewSectorPrivate] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    // Override manual do usuário para a seção "Explorar Outros Setores" (null = segue o padrão calculado).
    // Não dá pra usar `user.role` aqui: nesta tela (antes de entrar em um setor) ele sempre vem
    // EMPREGADO por padrão (só é resolvido depois que currentSector é definido em App.tsx).
    const [otherSectorsManualExpand, setOtherSectorsManualExpand] = useState<boolean | null>(null);

    // Estados para a funcionalidade de duplicação de setor
    const [isDuplicateModalOpen, setIsDuplicateModalOpen] = useState(false);
    const [sectorToDuplicate, setSectorToDuplicate] = useState<SectorWithMeta | null>(null);
    const [dupOptions, setDupOptions] = useState({
        config: true,    // Copiar configurações (postos, escalas)
        employees: false, // Copiar lista de funcionários
        records: false    // Copiar registros históricos (geralmente falso)
    });
    const [isDuplicating, setIsDuplicating] = useState(false);

    // Estado para controlar qual menu de opções (três pontos) está aberto
    const [openMenuSectorId, setOpenMenuSectorId] = useState<string | null>(null);

    // Estado para disparar animações visuais (ex: quando um acesso é aprovado)
    const [animatingSectorId, setAnimatingSectorId] = useState<string | null>(null);

    // Controle de Feedbacks (Admin)
    const [unreadFeedbackCount, setUnreadFeedbackCount] = useState(0);
    const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState(false);

    // Estados para o painel de "Solicitações de Acesso" (aprovar + vincular empregado direto no dashboard)
    const [approvalSector, setApprovalSector] = useState<SectorWithMeta | null>(null);
    const [sectorEmployees, setSectorEmployees] = useState<{ id: string; name: string }[]>([]);
    const [isLoadingSectorEmployees, setIsLoadingSectorEmployees] = useState(false);
    const [selectedEmployeeByUser, setSelectedEmployeeByUser] = useState<Record<string, string>>({});
    // Perfil (role) escolhido ao aprovar cada solicitação; padrão EMPREGADO.
    const [selectedRoleByUser, setSelectedRoleByUser] = useState<Record<string, UserRole>>({});
    const [approvingUserId, setApprovingUserId] = useState<string | null>(null);
    const [rejectingUserId, setRejectingUserId] = useState<string | null>(null);
    // Nomes dos solicitantes: buscados à parte (não embutidos na query de useSectors) porque
    // aninhar "profiles" duas vezes numa mesma consulta PostgREST (dono do setor + membro)
    // faz o segundo embed voltar nulo — consulta isolada por setor evita o problema.
    const [pendingProfiles, setPendingProfiles] = useState<Record<string, { name?: string; username?: string }>>({});

    useEffect(() => {
        if (!isOnline) return;

        // Escuta mudanças globais na tabela de setores
        const sectorsChannel = supabase.channel('public-sectors')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'sectors' }, () => {
                queryClient.invalidateQueries({ queryKey: SECTORS_QUERY_KEY });
            })
            .subscribe();

        // Escuta mudanças específicas nas permissões do usuário logado
        const myMemberChannel = supabase.channel(`my-membership-${user.id}`)
            .on('postgres_changes', {
                event: '*',
                schema: 'public',
                table: 'sector_members',
                filter: `user_id=eq.${user.id}`
            }, (payload) => {
                const newPayload = payload.new as any;
                const oldPayload = payload.old as any;
                // Se o status mudou de PENDENTE para ATIVO, avisa o usuário (UX)
                if (newPayload && newPayload.status === 'ACTIVE' && oldPayload?.status === 'PENDING') {
                    setAnimatingSectorId(newPayload.sector_id);
                    toast.success("Acesso aprovado! Você já pode entrar no setor.");
                    setTimeout(() => setAnimatingSectorId(null), 3000);
                }
                queryClient.invalidateQueries({ queryKey: SECTORS_QUERY_KEY });
            })
            .subscribe();

        // Fecha menus dropdown ao clicar em qualquer lugar da tela
        const handleClickOutside = () => setOpenMenuSectorId(null);
        document.addEventListener('click', handleClickOutside);

        // Se for admin, carrega contagem de feedbacks não lidos
        if (user.role === UserRole.ADMIN) {
            feedbackService.getUnreadCount().then(setUnreadFeedbackCount);
        }

        return () => {
            supabase.removeChannel(sectorsChannel);
            supabase.removeChannel(myMemberChannel);
            document.removeEventListener('click', handleClickOutside);
        };
    }, [isOnline, user.id, user.role, queryClient]);

    // Monitora presença global no Dashboard
    useEffect(() => {
        if (!isOnline || !user) return;

        const globalChannel = supabase.channel('presence:dashboard', {
            config: {
                presence: {
                    key: user.id,
                },
            },
        });

        globalChannel
            .on('presence', { event: 'sync' }, () => {
                const state = globalChannel.presenceState();
                setGlobalOnlineCount(Object.keys(state).length);
            })
            .subscribe(async (status) => {
                if (status === 'SUBSCRIBED') {
                    await globalChannel.track({
                        user_id: user.id,
                        name: user.name,
                        online_at: new Date().toISOString(),
                    });
                }
            });

        return () => {
            supabase.removeChannel(globalChannel);
        };
    }, [isOnline, user]);

    /**
     * Processa a criação de um novo setor.
     */
    // Trava contra clique duplo: o formulário só fecha depois de inserir o setor,
    // gravar as permissões e recarregar a lista — um segundo clique criava outro.
    const criandoSetorRef = useRef(false);
    const [criandoSetor, setCriandoSetor] = useState(false);
    const handleCreateSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newSectorName) return;
        if (!user.is_super_admin) return;
        if (criandoSetorRef.current) return;
        criandoSetorRef.current = true;
        setCriandoSetor(true);
        try {
            await criarSetor();
        } finally {
            criandoSetorRef.current = false;
            setCriandoSetor(false);
        }
    };

    const criarSetor = async () => {
        // 1. Insere o setor
        const { data: newSectorData, error } = await supabase.from('sectors').insert({
            name: newSectorName,
            description: newSectorDesc,
            is_private: newSectorPrivate,
            owner_id: user.id
        }).select().single();

        if (error) {
            await confirm({ message: "Erro ao criar setor: " + error.message, confirmOnly: true, confirmLabel: 'Ok' });
            return;
        }

        if (newSectorData) {
            // Grava configuração padrão de permissões para o novo setor
            try {
                await permissionsService.savePermissionsForSector(newSectorData.id, getDefaultRolePermissions());
            } catch (saveError: any) {
                console.error('Erro ao salvar permissões padrão do setor:', saveError);
            }

            // Atualiza a lista de setores após as inserções
            await queryClient.invalidateQueries({ queryKey: SECTORS_QUERY_KEY });
        }

        setIsCreating(false);
        setNewSectorName('');
        setNewSectorDesc('');
    };

    /**
     * Solicita entrada em um setor existente como 'EMPREGADO'.
     * Se o setor for público, a entrada é automática (status ACTIVE).
     */
    const handleJoin = async (sector: SectorWithMeta) => {
        const isPublic = !sector.isPrivate;

        // Verifica se já existe uma entrada para este usuário neste setor
        const existingMember = sector.members?.find(m => m.userId === user.id);

        if (existingMember && existingMember.status === 'ACTIVE') {
            onEnterSector(sector);
            return;
        }

        const { error } = await supabase.from('sector_members').upsert({
            sector_id: sector.id,
            user_id: user.id,
            role: existingMember?.role || UserRole.EMPREGADO,
            status: isPublic ? 'ACTIVE' : 'PENDING'
        }, { onConflict: 'sector_id,user_id' });

        if (error) {
            await confirm({ message: "Erro ao entrar: " + error.message, confirmOnly: true, confirmLabel: 'Ok' });
        } else {
            if (isPublic) {
                toast.success("Acesso liberado!");
                // Animação de sucesso antes de entrar
                setAnimatingSectorId(sector.id);
                setTimeout(() => {
                    setAnimatingSectorId(null);
                    onEnterSector(sector);
                }, 1000);
            } else {
                toast.success("Solicitação enviada!");
            }
            queryClient.invalidateQueries({ queryKey: SECTORS_QUERY_KEY });
        }
    };

    /**
     * Abre o painel de "Solicitações de Acesso" de um setor, já carregando os
     * funcionários disponíveis para vínculo (ativos e ainda não vinculados a outro usuário).
     */
    const openApprovalPanel = async (sector: SectorWithMeta) => {
        setApprovalSector(sector);
        setSelectedEmployeeByUser({});
        setIsLoadingSectorEmployees(true);
        try {
            const systemIds = getSectorSystemIds(sector.id);

            const [employeesResult, profilesResult] = await Promise.all([
                supabase
                    .from('employees')
                    .select('id, name, short_name')
                    .eq('sector_id', sector.id)
                    .eq('status', 'ACTIVE')
                    .order('name'),
                // Consulta isolada (um único embed de "profiles" na requisição) para pegar o
                // nome de quem está solicitando acesso neste setor.
                supabase
                    .from('sector_members')
                    .select('user_id, profiles(name, username)')
                    .eq('sector_id', sector.id)
                    .eq('status', 'PENDING')
            ]);

            if (employeesResult.error) throw employeesResult.error;
            if (profilesResult.error) throw profilesResult.error;

            const linkedEmployeeIds = new Set((sector.members || []).map(m => m.employeeId).filter(Boolean));
            setSectorEmployees((employeesResult.data || []).filter((e: any) =>
                e.id !== systemIds.EMPLOYEE_SYSTEM &&
                e.name !== 'SYSTEM' &&
                e.short_name !== 'SYS' &&
                e.short_name !== 'SYSTEM' &&
                !linkedEmployeeIds.has(e.id)
            ).map((e: any) => ({ id: e.id, name: e.name })));

            const profilesMap: Record<string, { name?: string; username?: string }> = {};
            (profilesResult.data || []).forEach((m: any) => {
                profilesMap[m.user_id] = { name: m.profiles?.name, username: m.profiles?.username };
            });
            setPendingProfiles(profilesMap);
        } catch (error: any) {
            console.error('Erro ao carregar dados do painel de aprovação:', error);
            toast.error('Erro ao carregar dados: ' + error.message);
            setSectorEmployees([]);
            setPendingProfiles({});
        } finally {
            setIsLoadingSectorEmployees(false);
        }
    };

    /**
     * Aprova o acesso de um usuário pendente e, se selecionado, já vincula a um funcionário —
     * evita o passo extra de entrar em Configurações/Membros para fazer o mesmo em duas etapas.
     */
    const handleApproveFromDashboard = async (member: { userId: string }) => {
        if (!approvalSector) return;
        setApprovingUserId(member.userId);

        try {
            const employeeId = selectedEmployeeByUser[member.userId] || null;
            const role = selectedRoleByUser[member.userId] || UserRole.EMPREGADO;
            const profile = pendingProfiles[member.userId];

            const { error } = await supabase
                .from('sector_members')
                .update({ status: 'ACTIVE', employee_id: employeeId, role })
                .eq('sector_id', approvalSector.id)
                .eq('user_id', member.userId);

            if (error) throw error;

            toast.success(`Acesso de ${profile?.name || profile?.username || 'usuário'} aprovado.`);

            // Remove o funcionário recém-vinculado da lista de opções disponíveis
            if (employeeId) {
                setSectorEmployees(prev => prev.filter(e => e.id !== employeeId));
            }

            await queryClient.invalidateQueries({ queryKey: SECTORS_QUERY_KEY });

            // Atualiza a lista local de pendentes do painel; fecha o painel se não sobrar ninguém
            setApprovalSector(prev => {
                if (!prev) return prev;
                const remainingMembers = (prev.members || []).map(m =>
                    m.userId === member.userId ? { ...m, status: 'ACTIVE' as const, role, employeeId: employeeId || undefined } : m
                );
                return { ...prev, members: remainingMembers };
            });
        } catch (error: any) {
            console.error('Erro ao aprovar acesso:', error);
            toast.error('Erro ao aprovar acesso: ' + error.message);
        } finally {
            setApprovingUserId(null);
        }
    };

    /**
     * Recusa (remove) a solicitação de acesso de um usuário pendente.
     * Se ele quiser entrar depois, precisa solicitar novamente.
     */
    const handleRejectFromDashboard = async (member: { userId: string }) => {
        if (!approvalSector) return;

        const profile = pendingProfiles[member.userId];
        const ok = await confirm({
            message: `Recusar a solicitação de acesso de ${profile?.name || profile?.username || 'usuário'}?`,
            isDanger: true,
            confirmLabel: 'Recusar',
            cancelLabel: 'Cancelar'
        });
        if (!ok) return;

        setRejectingUserId(member.userId);

        try {
            const { error } = await supabase
                .from('sector_members')
                .delete()
                .eq('sector_id', approvalSector.id)
                .eq('user_id', member.userId);

            if (error) throw error;

            toast.success('Solicitação recusada.');

            await queryClient.invalidateQueries({ queryKey: SECTORS_QUERY_KEY });

            setApprovalSector(prev => {
                if (!prev) return prev;
                const remainingMembers = (prev.members || []).filter(m => m.userId !== member.userId);
                return { ...prev, members: remainingMembers };
            });
        } catch (error: any) {
            console.error('Erro ao recusar solicitação:', error);
            toast.error('Erro ao recusar solicitação: ' + error.message);
        } finally {
            setRejectingUserId(null);
        }
    };

    /**
     * Abre o modal de duplicação para o setor selecionado.
     */
    const openDuplicateModal = (sector: SectorWithMeta) => {
        setSectorToDuplicate(sector);
        setDupOptions({ config: true, employees: false, records: false });
        setIsDuplicateModalOpen(true);
    };

    /**
     * Exclui um setor permanentemente.
     */
    const handleDeleteSector = async (sectorId: string, sectorName: string) => {
        try {
            if (await confirm({
                message: `Tem certeza que deseja excluir o setor "${sectorName}"? Esta ação é irreversível.`,
                isDanger: true,
                confirmLabel: 'Excluir',
                cancelLabel: 'Cancelar'
            })) {
                const { error } = await supabase.from('sectors').delete().eq('id', sectorId);
                if (error) throw error;
                toast.success('Setor excluído com sucesso.');
                queryClient.invalidateQueries({ queryKey: SECTORS_QUERY_KEY });
            }
        } catch (error: any) {
            console.error(error);
            toast.error('Erro ao excluir setor: ' + error.message);
        }
    }

    /**
     * Lógica complexa de duplicação de setor.
     * Clona configurações, postos, escalas e opcionalmente funcionários e registros.
     */
    const handleDuplicateSector = async () => {
        if (!sectorToDuplicate) return;
        setIsDuplicating(true);

        try {
            const oldId = sectorToDuplicate.id;

            // 1. Criar a base do Novo Setor
            const { data: newSectorData, error: createError } = await supabase.from('sectors').insert({
                name: `${sectorToDuplicate.name} (Cópia)`,
                description: sectorToDuplicate.description,
                is_private: true, // Por segurança, cópias começam como privadas
                owner_id: user.id
            }).select().single();

            if (createError || !newSectorData) throw new Error(createError?.message || "Falha ao criar setor.");

            const newId = newSectorData.id;

            // 1.5. Adicionar o criador como Administrador do novo setor
            await supabase.from('sector_members').insert({
                sector_id: newId,
                user_id: user.id,
                role: UserRole.ADMIN,
                status: 'ACTIVE'
            });

            // Mapas para traduzir IDs antigos para os novos IDs gerados
            const stationMap = new Map<string, string>(); // ID Antigo -> ID Novo

            // 2. Copiar Configurações (Se selecionado)
            if (dupOptions.config) {
                const copyPromises = [];

                // 2a. Configurações Gerais (Ranking, Férias simultâneas, etc)
                copyPromises.push((async () => {
                    const { data: oldSettings } = await supabase.from('general_settings').select('*').eq('sector_id', oldId).single();
                    if (oldSettings) {
                        const { id, sector_id, updated_at, ...settingsToCopy } = oldSettings;
                        await supabase.from('general_settings').insert({
                            ...settingsToCopy,
                            sector_id: newId
                        });
                    }
                })());

                // 2b. Postos de Trabalho (Sequencial porque precisamos do StationMap para dependentes)
                //
                // Os postos de SISTEMA (Treinamento, Extras, Marcador de Liberação)
                // não podem ser copiados com ID novo: o app os procura pelo ID
                // determinístico do setor (`getSectorSystemIds`). Copiados com ID
                // aleatório, o setor novo nascia sem as linhas que o app espera —
                // e toda abertura dele tentava criá-las de novo, gerando o `42501`
                // (RLS) para quem não administra o setor, ou postos de sistema
                // duplicados quando quem abria era administrador. Por isso aqui
                // eles vão com o ID de sistema do setor novo.
                const idsSistemaDoNovoSetor = getSectorSystemIds(newId);
                const idPorNomeDeSistema: Record<string, string> = {
                    'SHIFT_RELEASE_MARKER': idsSistemaDoNovoSetor.STATION_RELEASE_MARKER,
                    'TREINAMENTO': idsSistemaDoNovoSetor.STATION_TRAINING,
                    'TREINAMENTO ADM': idsSistemaDoNovoSetor.STATION_ADM_TRAINING,
                    'EXTRAS': idsSistemaDoNovoSetor.STATION_EXTRAS,
                };

                const { data: oldStations } = await supabase.from('work_stations').select('*').eq('sector_id', oldId);
                if (oldStations && oldStations.length > 0) {
                    for (const st of oldStations) {
                        const { id, created_at, sector_id, ...rest } = st;
                        const idFixo = st.type === 'SYSTEM' ? idPorNomeDeSistema[st.name] : undefined;
                        const { data: newSt } = await supabase.from('work_stations').insert({
                            ...rest,
                            ...(idFixo ? { id: idFixo } : {}),
                            sector_id: newId
                        }).select().single();
                        if (newSt) stationMap.set(st.id, newSt.id);
                    }

                    // 2c. Configurações Versionadas dos Postos (Habilidades, Requisitos) - Pode ser paralelo a outras seções agora que o mapa está pronto
                    copyPromises.push((async () => {
                        const { data: oldConfigs } = await supabase.from('work_station_configs')
                            .select('*')
                            .in('work_station_id', oldStations.map(s => s.id));

                        if (oldConfigs && oldConfigs.length > 0) {
                            const newConfigs = oldConfigs.map(c => {
                                const { id, created_at, ...rest } = c;
                                return {
                                    ...rest,
                                    work_station_id: stationMap.get(c.work_station_id),
                                    sector_id: newId,
                                    comment: c.comment ? `[Clonado] ${c.comment}` : '[Clonado do setor]'
                                };
                            }).filter(c => c.work_station_id);

                            if (newConfigs.length > 0) {
                                await supabase.from('work_station_configs').insert(newConfigs);
                            }
                        }
                    })());
                }

                // 2d. Ciclos de Turno (Escalas de revezamento)
                copyPromises.push((async () => {
                    const { data: oldCycles } = await supabase.from('shift_cycles').select('*').eq('sector_id', oldId);
                    if (oldCycles && oldCycles.length > 0) {
                        const newCycles = oldCycles.map(c => {
                            const { id, created_at, ...rest } = c;
                            return {
                                ...rest,
                                sector_id: newId,
                                comment: c.comment ? `[Clonado] ${c.comment}` : '[Clonado do setor]'
                            };
                        });
                        await supabase.from('shift_cycles').insert(newCycles);
                    }
                })());

                // 2e. Tipos de Ausência
                copyPromises.push((async () => {
                    const { data: oldAbs } = await supabase.from('absence_types').select('*').eq('sector_id', oldId);
                    if (oldAbs && oldAbs.length > 0) {
                        const newAbs = oldAbs.map(a => {
                            const { id, created_at, ...rest } = a;
                            return { ...rest, sector_id: newId };
                        });
                        await supabase.from('absence_types').insert(newAbs);
                    } else {
                        await supabase.from('absence_types').insert({
                            sector_id: newId, name: 'FÉRIAS', creation_role: UserRole.SUPERVISOR
                        });
                    }
                })());

                // 2f. Tipos de Atribuição (ex: Brigadista)
                copyPromises.push((async () => {
                    const { data: oldAssigns } = await supabase.from('assignment_types').select('*').eq('sector_id', oldId);
                    if (oldAssigns && oldAssigns.length > 0) {
                        const newAssigns = oldAssigns.map(a => {
                            const { id, created_at, ...rest } = a;
                            return { ...rest, sector_id: newId };
                        });
                        await supabase.from('assignment_types').insert(newAssigns);
                    } else {
                        await supabase.from('assignment_types').insert({
                            sector_id: newId, name: 'BRIGADISTA', creation_role: UserRole.GERENTE, protected: true
                        });
                    }
                })());

                // 2g. Regras de Férias
                copyPromises.push((async () => {
                    const { data: oldRules } = await supabase.from('vacation_rules').select('*').eq('sector_id', oldId);
                    if (oldRules && oldRules.length > 0) {
                        const newRules = oldRules.map(r => {
                            const { id, created_at, ...rest } = r;
                            return { ...rest, sector_id: newId };
                        });
                        await supabase.from('vacation_rules').insert(newRules);
                    }
                })());

                // 2h. Justificativas de Reforço
                copyPromises.push((async () => {
                    const { data: oldJustifications } = await supabase.from('reinforcement_justifications').select('*').eq('sector_id', oldId);
                    if (oldJustifications && oldJustifications.length > 0) {
                        const uniqueJustificationsMap = new Map();
                        oldJustifications.forEach(j => {
                            const normalized = j.reason.toUpperCase().trim().replace(/\s+/g, ' ');
                            if (!uniqueJustificationsMap.has(normalized)) {
                                const { id, created_at, ...rest } = j;
                                uniqueJustificationsMap.set(normalized, { ...rest, reason: normalized, sector_id: newId });
                            }
                        });
                        await supabase.from('reinforcement_justifications').insert(Array.from(uniqueJustificationsMap.values()));
                    }
                })());

                // Executar todas as cópias de configuração em paralelo
                await Promise.all(copyPromises);
            }

            // 3. Copiar Funcionários (Se selecionado)
            if (dupOptions.employees && dupOptions.config) {
                const { data: oldEmps } = await supabase.from('employees').select('*').eq('sector_id', oldId);

                if (oldEmps && oldEmps.length > 0) {
                    const empMap = new Map<string, string>(); // ID Antigo -> ID Novo

                    // Filtra o funcionário 'SYSTEM' para não duplicar (ele é gerado automaticamente)
                    const filteredOldEmps = oldEmps.filter(e =>
                        e.id !== SYSTEM_IDS.EMPLOYEE_SYSTEM &&
                        e.name !== 'SYSTEM' &&
                        (e.short_name || e.shortName) !== 'SYS' &&
                        (e.short_name || e.shortName) !== 'SYSTEM'
                    );

                    for (const emp of filteredOldEmps) {
                        const { data: newEmp } = await supabase.from('employees').insert({
                            sector_id: newId,
                            name: emp.name,
                            short_name: emp.short_name,
                            key: emp.key,
                            matricula: emp.matricula,
                            status: emp.status,
                            is_support: emp.is_support,
                            notification_preferences: emp.notification_preferences
                        }).select().single();

                        if (newEmp) empMap.set(emp.id, newEmp.id);
                    }

                    // 4. Copiar Registros Históricos (Se selecionado E funcionários copiados)
                    if (dupOptions.records) {
                        const { data: oldRecords } = await supabase.from('employee_records')
                            .select('*')
                            .in('employee_id', oldEmps.map(e => e.id));

                        if (oldRecords && oldRecords.length > 0) {
                            const newRecords = oldRecords.map(rec => {
                                const newEmpId = empMap.get(rec.employee_id);
                                if (!newEmpId) return null;

                                let newValue = rec.value;
                                let newDetails = rec.details;

                                // Corrigir ID do Posto no Valor (para CONHECIMENTO)
                                if (rec.type === 'CONHECIMENTO') {
                                    const mappedStation = stationMap.get(rec.value);
                                    if (mappedStation) newValue = mappedStation;
                                }

                                // Corrigir ID do Posto no JSON de Detalhes
                                if (rec.details) {
                                    try {
                                        const d = rec.details; // É JSONB no DB, então objeto no JS
                                        // Se usar cliente JS, vem como objeto. Se houver problemas de tipagem estrita, verificar.
                                        // Assumindo que Supabase retorna JSONB como objeto.

                                        let dObj = typeof d === 'string' ? JSON.parse(d) : d;
                                        let modified = false;

                                        if (dObj.admStationId && stationMap.has(dObj.admStationId)) {
                                            dObj.admStationId = stationMap.get(dObj.admStationId);
                                            modified = true;
                                        }

                                        if (modified) newDetails = dObj;
                                    } catch (e) {
                                        // ignorar erros de análise
                                    }
                                }

                                return {
                                    employee_id: newEmpId,
                                    sector_id: newId,
                                    type: rec.type,
                                    start_date: rec.start_date,
                                    end_date: rec.end_date,
                                    value: newValue,
                                    details: newDetails,
                                    comment: rec.comment
                                };
                            }).filter(r => r !== null);

                            if (newRecords.length > 0) {
                                await supabase.from('employee_records').insert(newRecords);
                            }
                        }
                    }
                }
            }

            // Sucesso
            setIsDuplicateModalOpen(false);
            setSectorToDuplicate(null);
            queryClient.invalidateQueries({ queryKey: SECTORS_QUERY_KEY });
            toast.success("Setor duplicado com sucesso!");

        } catch (err: any) {
            await confirm({ message: "Erro ao duplicar: " + err.message, confirmOnly: true, confirmLabel: 'Ok' });
        } finally {
            setIsDuplicating(false);
        }
    };

    // Stats dos setores (todos os setores visíveis)
    const allSectorIdsForStats = fetchedSectors.map(s => s.id);
    const { data: allStats, isLoading: isStatsLoading } = useSectorDashboardStats(allSectorIdsForStats);

    // 1. Filtrar
    const filteredSectors = fetchedSectors.filter(s =>
        s.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (s.description || '').toLowerCase().includes(searchTerm.toLowerCase())
    );

    const getMyMembership = (sector: Sector) => {
        return sector.members?.find(m => m.userId === user.id);
    };

    // 2. Separar e Ordenar
    const mySectors = filteredSectors
        .filter(s => !!getMyMembership(s))
        .sort((a, b) => (b.members?.length || 0) - (a.members?.length || 0));

    const otherSectors = filteredSectors
        .filter(s => !getMyMembership(s))
        .sort((a, b) => (b.members?.length || 0) - (a.members?.length || 0));

    // "Explorar Outros Setores" começa recolhida só para quem é EMPREGADO em todos
    // os setores que já integra (e não é dono de nenhum) — coordenadores/gerentes/admins
    // continuam vendo a seção aberta, como antes. Busca ativa força a expansão.
    const isEmployeeEverywhere = mySectors.length > 0 && mySectors.every(s =>
        s.ownerId !== user.id && (getMyMembership(s)?.role ?? UserRole.EMPREGADO) === UserRole.EMPREGADO
    );
    const isOtherSectorsExpanded = otherSectorsManualExpand ?? (!isEmployeeEverywhere || !!searchTerm.trim());

    /**
     * Renderiza o card individual de cada setor.
     */
    const renderCard = (sector: SectorWithMeta) => {
        const membership = getMyMembership(sector);
        const isOwner = sector.ownerId === user.id;
        const isAdmin = membership?.role === UserRole.ADMIN;
        const isMember = !!membership;
        const canManageMembers = isOwner || isAdmin || membership?.role === UserRole.GERENTE || user.is_super_admin;
        const pendingMembers = (sector.members || []).filter(m => m.status === 'PENDING');

        return (
            <div key={sector.id} className={`bg-white rounded-xl border border-slate-200 hover:border-[#007f3f]/50 transition-all duration-300 flex flex-col group relative overflow-hidden ${animatingSectorId === sector.id ? 'ring-4 ring-[#007f3f]/20 scale-105 shadow-2xl' : 'hover:shadow-xl hover:shadow-slate-200/50 shadow-sm'}`}>
                {/* Efeito visual de celebração quando o acesso é aprovado */}
                {animatingSectorId === sector.id && (
                    <div className="absolute -top-3 -right-3 bg-green-500 text-white p-2 rounded-full shadow-lg animate-bounce z-20">
                        🎉
                    </div>
                )}
                <div className="p-6 flex-1">
                    <div className="flex justify-between items-start mb-4">
                        <div className="bg-slate-50 p-3 rounded-lg border border-slate-100 group-hover:border-[#007f3f]/20 transition-colors">
                            <Building className="text-[#007f3f]" size={24} />
                        </div>
                        <div className="flex gap-2">
                            {sector.isPrivate ? (
                                <span className="bg-amber-50 text-amber-600 text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-full border border-amber-100 flex items-center gap-1">
                                    <Lock size={10} /> Privado
                                </span>
                            ) : (
                                <span className="bg-[#007f3f]/5 text-[#007f3f] text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-full border border-[#007f3f]/10 flex items-center gap-1">
                                    <Unlock size={10} /> Público
                                </span>
                            )}
                        </div>
                    </div>

                    <h3 className="text-lg font-bold text-slate-800 mb-1 group-hover:text-[#007f3f] transition-colors">{sector.name}</h3>
                    <p className="text-slate-500 text-sm mb-4 line-clamp-2 leading-relaxed">{sector.description || 'Sem descrição'}</p>

                    <div className="space-y-2 text-sm text-slate-600">
                        <div className="flex items-center gap-2">
                            <Shield size={16} className="text-[#007f3f]" />
                            <span>Proprietário: <span className="text-slate-800 font-medium">{sector.ownerName || 'Desconhecido'}</span></span>
                        </div>
                        <div className="flex items-center gap-2">
                            <Users size={16} className="text-slate-400" />
                            <span>Membros: <span className="text-slate-800 font-medium">{sector.members?.length || 0}</span></span>
                        </div>

                        {canManageMembers && pendingMembers.length > 0 && (
                            <button
                                onClick={() => openApprovalPanel(sector)}
                                className="w-full flex items-center justify-between gap-2 py-2 px-3 bg-amber-50 hover:bg-amber-100 rounded-lg border border-amber-200 transition-colors text-left"
                            >
                                <span className="flex items-center gap-2 text-amber-700 text-xs font-semibold">
                                    <AlertCircle size={14} />
                                    {pendingMembers.length === 1 ? '1 usuário aguardando acesso' : `${pendingMembers.length} usuários aguardando acesso`}
                                </span>
                                <span className="text-amber-600 text-[10px] font-bold uppercase">Revisar</span>
                            </button>
                        )}

                        <SectorOnlineCount
                            sectorId={sector.id}
                            user={user}
                            isOnline={isOnline}
                            isActive={isMember} // Apenas ativa presença para setores que eu sou membro
                        />
                        <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-3 gap-2">
                                <div className="flex flex-col items-center gap-0.5 p-2 bg-blue-50 rounded-lg border border-blue-100">
                                    {isStatsLoading ? (
                                        <Loader2 size={14} className="animate-spin text-blue-400" />
                                    ) : (
                                        <span className="text-base font-bold text-blue-700 leading-none">
                                            {allStats?.[sector.id]?.activeEmployees ?? '–'}
                                        </span>
                                    )}
                                    <span className="text-[10px] text-blue-500 text-center leading-tight flex items-center gap-0.5">
                                        <Users size={9} /> ativos
                                    </span>
                                </div>
                                <SectorProjectedStat
                                    sectorId={sector.id}
                                    extraHolidays={sector.extra_holidays}
                                    registeredTotal={allStats?.[sector.id]?.reforcoTotal}
                                    isRegisteredLoading={isStatsLoading}
                                />
                                <div className="flex flex-col items-center gap-0.5 p-2 bg-indigo-50 rounded-lg border border-indigo-100">
                                    {isStatsLoading ? (
                                        <Loader2 size={14} className="animate-spin text-indigo-400" />
                                    ) : (
                                        <span className="text-base font-bold text-indigo-700 leading-none">
                                            {allStats?.[sector.id] != null ? `${allStats[sector.id].trainingHours}h` : '–'}
                                        </span>
                                    )}
                                    <span className="text-[10px] text-indigo-500 text-center leading-tight flex items-center gap-0.5">
                                        <GraduationCap size={9} /> treino
                                    </span>
                                </div>
                            </div>
                        {isMember && (
                            <div className="flex items-center gap-2 py-1 px-2 bg-slate-50 rounded-lg border border-slate-100 inline-flex">
                                {isOwner ? (
                                    <>
                                        <Crown size={14} className="text-[#ffc632]" />
                                        <span className="text-slate-700 text-xs font-medium">Você é Proprietário</span>
                                    </>
                                ) : membership.status === 'PENDING' ? (
                                    <>
                                        <Loader2 size={14} className="text-amber-500 animate-spin" />
                                        <span className="text-amber-600 text-xs font-medium">Solicitação Pendente</span>
                                    </>
                                ) : membership.status === 'BLOCKED' ? (
                                    <>
                                        <Lock size={14} className="text-red-500" />
                                        <span className="text-red-600 text-xs font-medium">Acesso Bloqueado</span>
                                    </>
                                ) : (
                                    <>
                                        <UserCheck size={14} className="text-[#007f3f]" />
                                        <span className="text-[#007f3f] text-xs font-semibold">Você é {membership.role.charAt(0).toUpperCase() + membership.role.slice(1).toLowerCase()}</span>
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                <div className="p-6 border-t border-slate-100 flex justify-between items-center relative bg-slate-50/50 rounded-b-xl">
                    {isMember && membership?.status === 'ACTIVE' ? (
                        <button
                            onClick={() => onEnterSector(sector)}
                            className="bg-[#007f3f] hover:bg-[#007339] text-white px-4 py-2 rounded-lg flex items-center gap-2 text-sm font-bold transition-all shadow-lg shadow-[#007f3f]/20 hover:shadow-[#007f3f]/30"
                        >
                            Acessar <ArrowRight size={16} />
                        </button>
                    ) : isMember && membership?.status === 'PENDING' && sector.isPrivate ? (
                        <span className="bg-amber-50 border border-amber-100 text-amber-600 px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-2 cursor-not-allowed">
                            <Loader2 size={16} className="animate-spin" /> Pendente
                        </span>
                    ) : isMember && membership?.status === 'BLOCKED' ? (
                        <span className="bg-red-50 border border-red-100 text-red-600 px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-2 cursor-not-allowed">
                            <Lock size={16} /> Bloqueado
                        </span>
                    ) : (
                        <button
                            onClick={() => handleJoin(sector)}
                            className={`${!sector.isPrivate ? 'bg-[#007f3f] hover:bg-[#007339] text-white shadow-lg shadow-[#007f3f]/20 hover:shadow-[#007f3f]/30 font-bold' : 'bg-transparent border-2 border-[#007f3f] text-[#007f3f] hover:bg-[#007f3f]/5 font-bold'} px-4 py-2 rounded-lg flex items-center gap-2 text-sm transition-all`}
                        >
                            {sector.isPrivate ? 'Solicitar Acesso' : 'Acessar'} <ArrowRight size={16} />
                        </button>
                    )}

                    {/* Menu de opções (Três pontos) visível apenas para Admins/Dono/Super Admin */}
                    {(isOwner || isAdmin || user.is_super_admin) && (
                        <div className="relative">
                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setOpenMenuSectorId(openMenuSectorId === sector.id ? null : sector.id);
                                }}
                                className="p-2 rounded-full hover:bg-slate-200 text-slate-400 hover:text-slate-600 transition-colors"
                            >
                                <MoreVertical size={20} />
                            </button>

                            {openMenuSectorId === sector.id && (
                                <div className="absolute right-0 bottom-full mb-2 w-48 bg-slate-800 rounded-lg shadow-xl border border-slate-700 z-30 overflow-hidden">
                                    {user.is_super_admin && (
                                    <button
                                        onClick={() => {
                                            openDuplicateModal(sector);
                                            setOpenMenuSectorId(null);
                                        }}
                                        className="w-full text-left px-4 py-3 text-sm text-slate-300 hover:bg-slate-700 hover:text-white flex items-center gap-2 transition-colors"
                                    >
                                        <span className="flex items-center gap-2"><Copy size={16} /> Duplicar</span>
                                    </button>
                                    )}
                                    {(isOwner || user.is_super_admin) && (
                                        <button
                                            onClick={() => {
                                                handleDeleteSector(sector.id, sector.name);
                                                setOpenMenuSectorId(null);
                                            }}
                                            className="w-full text-left px-4 py-3 text-sm text-red-400 hover:bg-red-900/20 hover:text-red-300 flex items-center gap-2 border-t border-slate-700 transition-colors"
                                        >
                                            <span className="flex items-center gap-2"><Trash2 size={16} /> Excluir</span>
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>
        );
    };

    return (
        <div
            className="h-viewport flex flex-col overflow-hidden bg-slate-50"
        >
            {/* Cabeçalho do Dashboard */}
            <header className="bg-white border-b border-slate-200 px-6 py-4 flex justify-between items-center shrink-0 z-10 shadow-sm">
                <div className="flex items-center gap-3">
                    <div className="bg-[#007f3f] p-2 rounded-lg text-white shadow-lg shadow-[#007f3f]/20">
                        <LayoutGrid size={24} />
                    </div>
                    <div>
                        <h1 className="text-xl font-bold text-slate-800 tracking-tight">Meus Setores</h1>
                        <p className="text-sm text-slate-500">Gerencie seus ambientes de trabalho</p>
                    </div>
                </div>
                <div className="flex items-center gap-6">
                    {/* Indicador de Usuários no Dashboard */}
                    <div className="flex items-center gap-2 text-slate-600 bg-slate-100 px-3 py-1.5 rounded-full border border-slate-200">
                        <div className="w-1.5 h-1.5 rounded-full bg-[#007f3f] animate-pulse" />
                        <span className="text-[11px] font-medium whitespace-nowrap">
                    {globalOnlineCount} {globalOnlineCount === 1 ? 'usuário navegando' : 'usuários navegando'}
                        </span>
                    </div>

                    {user.role === UserRole.ADMIN && (
                        <button 
                            onClick={() => setIsFeedbackModalOpen(true)}
                            className="relative p-2 text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 rounded-full transition-all group"
                            title="Ver Feedbacks dos Usuários"
                        >
                            <MessageSquare size={22} />
                            {unreadFeedbackCount > 0 && (
                                <span className="absolute top-0 right-0 bg-red-500 text-white text-[10px] font-bold w-5 h-5 rounded-full flex items-center justify-center border-2 border-white animate-in zoom-in slide-in-from-top-1 duration-300 shadow-sm">
                                    {unreadFeedbackCount > 99 ? '99+' : unreadFeedbackCount}
                                </span>
                            )}
                        </button>
                    )}

                    <button onClick={onLogout} className="text-slate-500 hover:text-[#007f3f] flex items-center gap-2 transition-colors font-medium">
                        <LogOut size={18} /> Sair
                    </button>
                </div>
            </header>

            {/* Conteúdo Principal com Scroll */}
            <div className="flex-1 overflow-auto p-6 z-0">
                <div className="max-w-7xl mx-auto space-y-8">

                    {/* Administração do sistema (só super admin) */}
                    {user.is_super_admin && (
                        <div className="space-y-4">
                            <AppVersionAdminCard />
                            <SectorAppsAdminCard user={user} />
                            <UsageAnalyticsAdminCard />
                        </div>
                    )}

                    {/* Barra de Busca e Ações */}
                    <div className="flex flex-col md:flex-row justify-between items-center gap-4">
                        <div className="relative w-full md:w-96 group">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-[#007f3f] transition-colors" size={20} />
                            <input
                                type="text"
                                placeholder="Buscar setores..."
                                className="w-full pl-10 pr-4 py-2 rounded-lg bg-white border border-slate-200 text-slate-900 placeholder-slate-400 focus:ring-2 focus:ring-[#007f3f] focus:border-[#007f3f] outline-none transition-all shadow-sm"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                            />
                        </div>
                        {/* Botão de Criação restrito a Super Admins */}
                        {user.is_super_admin && (
                            <button
                                onClick={() => setIsCreating(true)}
                                className="w-full md:w-auto bg-[#007f3f] hover:bg-[#007339] text-white px-4 py-2 rounded-lg flex items-center justify-center gap-2 transition-all shadow-lg shadow-[#007f3f]/20 hover:shadow-[#007f3f]/40"
                            >
                                <Plus size={20} /> Criar Novo Setor
                            </button>
                        )}
                    </div>

                    {isLoadingSectors ? (
                        <div className="flex justify-center py-12">
                            <Loader2 className="animate-spin text-[#007f3f]" size={40} />
                        </div>
                    ) : (
                        <div className="space-y-10">
                            {/* Seção: Meus Setores (onde o usuário já é membro) */}
                            {mySectors.length > 0 && (
                                <section className="space-y-4">
                                    <div className="flex items-center gap-2 px-1">
                                        <div className="h-5 w-1 bg-[#007f3f] rounded-full"></div>
                                        <h2 className="text-lg font-semibold text-slate-800 flex items-center gap-2">
                                            Seus Setores <span className="bg-[#007f3f]/10 text-[#007f3f] text-xs px-2 py-0.5 rounded-full">{mySectors.length}</span>
                                        </h2>
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                                        {mySectors.map(sector => renderCard(sector))}
                                    </div>
                                </section>
                            )}

                            {/* Seção: Outros Setores (disponíveis para solicitação) */}
                            {otherSectors.length > 0 && (
                                <section className="space-y-4">
                                    <button
                                        type="button"
                                        onClick={() => setOtherSectorsManualExpand(!isOtherSectorsExpanded)}
                                        className="w-full flex items-center gap-2 px-1 text-left"
                                    >
                                        <div className="h-5 w-1 bg-slate-400 rounded-full"></div>
                                        <h2 className="text-lg font-semibold text-slate-800 flex items-center gap-2">
                                            {mySectors.length > 0 ? 'Explorar Outros Setores' : 'Todos os Setores'}
                                            <span className="bg-slate-200 text-slate-600 text-xs px-2 py-0.5 rounded-full">{otherSectors.length}</span>
                                        </h2>
                                        <ChevronDown
                                            size={18}
                                            className={`text-slate-400 transition-transform ${isOtherSectorsExpanded ? 'rotate-180' : ''}`}
                                        />
                                    </button>
                                    {isOtherSectorsExpanded && (
                                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                                            {otherSectors.map(sector => renderCard(sector))}
                                        </div>
                                    )}
                                </section>
                            )}
                        </div>
                    )}

                    {/* Estado Vazio */}
                    {!isLoadingSectors && filteredSectors.length === 0 && (
                        <div className="text-center py-12 bg-white rounded-xl border border-slate-200 border-dashed shadow-sm">
                            <div className="bg-slate-50 p-4 rounded-full inline-block mb-4">
                                <LayoutGrid size={32} className="text-slate-400" />
                            </div>
                            <h3 className="text-lg font-medium text-slate-800">Nenhum setor encontrado</h3>
                            <p className="text-slate-500 mt-1">Ajuste sua busca ou solicite a criação de um novo setor.</p>
                            {!user.is_super_admin && (
                                <p className="text-slate-400 text-sm mt-2">
                                    Para criar um novo setor, entre em contato:{' '}
                                    <a
                                        href="mailto:sbgneto@gmail.com"
                                        className="text-[#007f3f] hover:underline font-medium"
                                    >
                                        sbgneto@gmail.com
                                    </a>
                                </p>
                            )}
                            {user.is_super_admin && (
                            <button
                                onClick={() => setIsCreating(true)}
                                className="mt-4 text-[#007f3f] hover:text-[#007339] font-bold"
                            >
                                Criar Setor
                            </button>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {/* Modal: Criar Novo Setor */}
            {isCreating && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
                    <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
                        <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center">
                            <h3 className="font-bold text-lg text-slate-800">Novo Setor</h3>
                            <button onClick={() => setIsCreating(false)} className="text-slate-400 hover:text-slate-600">✕</button>
                        </div>
                        <form onSubmit={handleCreateSubmit} className="p-6 space-y-4">
                            <div>
                                <label className="block text-sm font-medium text-slate-700 mb-1">Nome do Setor</label>
                                <input
                                    type="text"
                                    required
                                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#007f3f] focus:border-[#007f3f] outline-none transition-all"
                                    value={newSectorName}
                                    onChange={e => setNewSectorName(e.target.value)}
                                    placeholder="Ex: Refinaria A - Turno B"
                                />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-slate-700 mb-1">Descrição</label>
                                <textarea
                                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#007f3f] focus:border-[#007f3f] outline-none transition-all resize-none h-24"
                                    value={newSectorDesc}
                                    onChange={e => setNewSectorDesc(e.target.value)}
                                    placeholder="Breve descrição do setor..."
                                />
                            </div>
                            <div className="flex items-center gap-2">
                                <input
                                    type="checkbox"
                                    id="isPrivate"
                                    checked={newSectorPrivate}
                                    onChange={e => setNewSectorPrivate(e.target.checked)}
                                    className="rounded text-[#007f3f] focus:ring-[#007f3f]"
                                />
                                <label htmlFor="isPrivate" className="text-sm text-slate-700 select-none">
                                    Setor Privado (Requer aprovação para entrar)
                                </label>
                            </div>
                            <div className="pt-2 flex gap-3">
                                <button
                                    type="button"
                                    onClick={() => setIsCreating(false)}
                                    className="flex-1 px-4 py-2 border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
                                    disabled={isLoadingSectors}
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="submit"
                                    className="flex-1 px-4 py-2 bg-[#007f3f] text-white rounded-lg hover:bg-[#007339] font-bold shadow-lg shadow-[#007f3f]/20 transition-all active:scale-95 disabled:opacity-50 disabled:cursor-wait"
                                    disabled={isLoadingSectors || criandoSetor}
                                >
                                    {criandoSetor && <Loader2 className="inline animate-spin mr-1" size={16} />}
                                    Criar Setor
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Modal: Duplicar Setor Existente */}
            {isDuplicateModalOpen && sectorToDuplicate && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
                    <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
                        <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center">
                            <h3 className="font-bold text-lg text-slate-800">Duplicar Setor: {sectorToDuplicate.name}</h3>
                            <button onClick={() => setIsDuplicateModalOpen(false)} className="text-slate-400 hover:text-slate-600">✕</button>
                        </div>
                        <div className="p-6 space-y-4">
                            <p className="text-sm text-slate-600">
                                Selecione o que deseja copiar para o novo setor. Você será o administrador da cópia.
                            </p>

                            <div className="space-y-3">
                                <div
                                    className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${dupOptions.config ? 'border-[#007f3f] bg-[#007f3f]/5' : 'border-slate-200 hover:border-slate-300'}`}
                                    onClick={() => setDupOptions(prev => ({ ...prev, config: !prev.config }))}
                                >
                                    {dupOptions.config ? <CheckSquare className="text-[#007f3f]" /> : <Square className="text-slate-400" />}
                                    <div>
                                        <p className="font-medium text-slate-900">Configurações</p>
                                        <p className="text-xs text-slate-500">Postos, Turnos, Grupos, Regras</p>
                                    </div>
                                </div>

                                <div
                                    className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${dupOptions.employees ? 'border-[#007f3f] bg-[#007f3f]/5' : 'border-slate-200 hover:border-slate-300'}`}
                                    onClick={() => setDupOptions(prev => ({ ...prev, employees: !prev.employees }))}
                                >
                                    {dupOptions.employees ? <CheckSquare className="text-[#007f3f]" /> : <Square className="text-slate-400" />}
                                    <div>
                                        <p className="font-medium text-slate-900">Funcionários</p>
                                        <p className="text-xs text-slate-500">Cadastro de pessoas (sem histórico)</p>
                                    </div>
                                </div>

                                <div
                                    className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${dupOptions.records ? 'border-[#007f3f] bg-[#007f3f]/5' : 'border-slate-200 hover:border-slate-300'} ${!dupOptions.employees ? 'opacity-50 pointer-events-none' : ''}`}
                                    onClick={() => dupOptions.employees && setDupOptions(prev => ({ ...prev, records: !prev.records }))}
                                >
                                    {dupOptions.records ? <CheckSquare className="text-[#007f3f]" /> : <Square className="text-slate-400" />}
                                    <div>
                                        <p className="font-medium text-slate-900">Histórico</p>
                                        <p className="text-xs text-slate-500">Férias, Afastamentos, Treinamentos</p>
                                    </div>
                                </div>
                            </div>

                            <div className="pt-4 flex gap-3">
                                <button
                                    onClick={() => setIsDuplicateModalOpen(false)}
                                    className="flex-1 px-4 py-2 border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
                                    disabled={isDuplicating}
                                >
                                    Cancelar
                                </button>
                                <button
                                    onClick={handleDuplicateSector}
                                    disabled={isDuplicating}
                                    className="flex-1 px-4 py-2 bg-[#007f3f] text-white rounded-lg hover:bg-[#007339] shadow-lg shadow-[#007f3f]/20 font-bold flex justify-center items-center gap-2 transition-all active:scale-95"
                                >
                                    {isDuplicating ? <Loader2 className="animate-spin" size={18} /> : <Copy size={18} />}
                                    {isDuplicating ? 'Duplicando...' : 'Duplicar'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal: Solicitações de Acesso (aprovar + vincular a um funcionário direto no dashboard) */}
            {approvalSector && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
                    <div className="bg-white rounded-xl shadow-xl w-full max-w-lg overflow-hidden max-h-[85vh] flex flex-col">
                        <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center shrink-0">
                            <div>
                                <h3 className="font-bold text-lg text-slate-800">Solicitações de Acesso</h3>
                                <p className="text-xs text-slate-500">{approvalSector.name}</p>
                            </div>
                            <button onClick={() => setApprovalSector(null)} className="text-slate-400 hover:text-slate-600">
                                <X size={20} />
                            </button>
                        </div>
                        <div className="p-6 space-y-3 overflow-y-auto">
                            {(approvalSector.members || []).filter(m => m.status === 'PENDING').length === 0 ? (
                                <p className="text-sm text-slate-500 text-center py-6">Todas as solicitações foram resolvidas.</p>
                            ) : (
                                (approvalSector.members || []).filter(m => m.status === 'PENDING').map(member => {
                                    const profile = pendingProfiles[member.userId];
                                    return (
                                    <div key={member.userId} className="border border-slate-200 rounded-lg p-4 space-y-3">
                                        <div>
                                            <p className="font-semibold text-slate-800 text-sm">
                                                {profile?.name || profile?.username || (isLoadingSectorEmployees ? <Loader2 size={14} className="inline animate-spin text-slate-400" /> : 'Usuário')}
                                            </p>
                                            {profile?.username && profile?.name && (
                                                <p className="text-[11px] text-slate-500 font-mono uppercase">{profile.username}</p>
                                            )}
                                        </div>
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Vincular a um funcionário (opcional)</label>
                                            <select
                                                className="w-full border p-2 rounded bg-white text-sm"
                                                value={selectedEmployeeByUser[member.userId] || ''}
                                                onChange={e => setSelectedEmployeeByUser(prev => ({ ...prev, [member.userId]: e.target.value }))}
                                                disabled={isLoadingSectorEmployees}
                                            >
                                                <option value="">Nenhum</option>
                                                {sectorEmployees.map(emp => (
                                                    <option key={emp.id} value={emp.id}>{emp.name}</option>
                                                ))}
                                            </select>
                                        </div>
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Perfil de acesso</label>
                                            <select
                                                className="w-full border p-2 rounded bg-white text-sm"
                                                value={selectedRoleByUser[member.userId] || UserRole.EMPREGADO}
                                                onChange={e => setSelectedRoleByUser(prev => ({ ...prev, [member.userId]: e.target.value as UserRole }))}
                                            >
                                                <option value={UserRole.GERENTE}>{ROLE_LABELS[UserRole.GERENTE]}</option>
                                                <option value={UserRole.COORDENADOR}>{ROLE_LABELS[UserRole.COORDENADOR]}</option>
                                                <option value={UserRole.SUPERVISOR}>{ROLE_LABELS[UserRole.SUPERVISOR]}</option>
                                                <option value={UserRole.FACILITADOR}>{ROLE_LABELS[UserRole.FACILITADOR]}</option>
                                                <option value={UserRole.EMPREGADO}>{ROLE_LABELS[UserRole.EMPREGADO]}</option>
                                            </select>
                                        </div>
                                        <div className="flex gap-2">
                                            <button
                                                onClick={() => handleApproveFromDashboard(member)}
                                                disabled={approvingUserId === member.userId || rejectingUserId === member.userId}
                                                className="flex-1 bg-[#007f3f] hover:bg-[#007339] text-white px-4 py-2 rounded-lg flex items-center justify-center gap-2 text-sm font-bold transition-all disabled:opacity-60"
                                            >
                                                {approvingUserId === member.userId ? <Loader2 size={16} className="animate-spin" /> : <UserPlus size={16} />}
                                                Aprovar acesso
                                            </button>
                                            <button
                                                onClick={() => handleRejectFromDashboard(member)}
                                                disabled={approvingUserId === member.userId || rejectingUserId === member.userId}
                                                className="px-4 py-2 border border-red-200 text-red-600 hover:bg-red-50 rounded-lg flex items-center justify-center gap-2 text-sm font-bold transition-all disabled:opacity-60"
                                                title="Recusar solicitação"
                                            >
                                                {rejectingUserId === member.userId ? <Loader2 size={16} className="animate-spin" /> : <UserX size={16} />}
                                            </button>
                                        </div>
                                    </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* Modal de Feedback do Admin */}
            <FeedbackAdminModal
                isOpen={isFeedbackModalOpen}
                onClose={() => {
                    setIsFeedbackModalOpen(false);
                    // Atualiza contagem ao fechar (pois alguns podem ter sido marcados como lidos)
                    if (user.role === UserRole.ADMIN) {
                        feedbackService.getUnreadCount().then(setUnreadFeedbackCount);
                    }
                }}
            />
        </div>
    );
};

export default SectorDashboard;

