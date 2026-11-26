import React, { useEffect, useState, useRef, useMemo } from 'react';
import { supabase } from '../supabase';
import { User, Employee } from '../types';
import { User as UserIcon } from 'lucide-react';

interface OnlineUsersWidgetProps {
    sectorId: string;
    currentUser: User;
    employees?: Employee[];
    isOnline?: boolean;
    realtimeStatus?: 'CONNECTED' | 'CONNECTING' | 'ERROR';
}

interface PresenceState {
    user_id: string;
    name: string;
    online_at: string;
    color: string; // Para o fundo do avatar
}

const COLORS = [
    'bg-red-500', 'bg-orange-500', 'bg-amber-500', 'bg-green-500', 'bg-emerald-500',
    'bg-teal-500', 'bg-cyan-500', 'bg-sky-500', 'bg-blue-500', 'bg-indigo-500',
    'bg-violet-500', 'bg-purple-500', 'bg-fuchsia-500', 'bg-pink-500', 'bg-rose-500'
];

// Auxiliar para escolher uma cor consistente baseada na string
const getColor = (str: string) => {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        hash = str.charCodeAt(i) + ((hash << 5) - hash);
    }
    const index = Math.abs(hash) % COLORS.length;
    return COLORS[index];
};

const OnlineUsersWidget: React.FC<OnlineUsersWidgetProps> = ({
    sectorId,
    currentUser,
    employees = [],
    isOnline = true,
    realtimeStatus = 'CONNECTED'
}) => {
    const [onlineUsers, setOnlineUsers] = useState<PresenceState[]>([]);
    const [myShortName, setMyShortName] = useState<string | null>(null);

    const channelRef = React.useRef<any>(null);

    // Buscar nome de guerra se não estiver na lista de empregados do setor
    useEffect(() => {
        const fetchMyShortName = async () => {
            if (!currentUser.employeeId) return;

            // Tentar encontrar na lista local primeiro
            const localEmp = employees.find(e => e.id === currentUser.employeeId);
            if (localEmp) {
                setMyShortName(localEmp.shortName);
                return;
            }

            // Se não encontrou (ex: gerente de outro setor), busca no banco
            try {
                const { data, error } = await supabase
                    .from('employees')
                    .select('short_name')
                    .eq('id', currentUser.employeeId)
                    .single();

                if (data && !error) {
                    setMyShortName(data.short_name);
                }
            } catch (err) {
                console.error('[PRESENCE] Erro ao buscar nome de guerra:', err);
            }
        };

        fetchMyShortName();
    }, [currentUser.employeeId, employees]);

    const displayName = useMemo(() => {
        if (myShortName) return myShortName;

        if (currentUser.employeeId) {
            const employee = employees.find(e => e.id === currentUser.employeeId);
            if (employee) return employee.shortName;
        }
        return currentUser.name || 'Usuário';
    }, [currentUser, employees, myShortName]);

    useEffect(() => {
        if (!sectorId || !currentUser?.id) {
            setOnlineUsers([]);
            return;
        }

        // Limpar canal anterior se existir
        if (channelRef.current) {
            supabase.removeChannel(channelRef.current);
        }

        // Canal específico para presença neste setor
        const channelName = `presence:sector:${sectorId}`;
        const channel = supabase.channel(channelName, {
            config: {
                presence: {
                    key: currentUser.id,
                },
            },
        });

        channelRef.current = channel;

        const updatePresence = () => {
            if (!channel) return;
            const state = channel.presenceState();
            const users: PresenceState[] = [];

            Object.entries(state).forEach(([key, presences]: [string, any]) => {
                if (Array.isArray(presences) && presences.length > 0) {
                    // Filtra para mostrar apenas usuários que NÃO estão apenas navegando
                    // (tem pelo menos uma sessão sem is_browsing)
                    const activeSessions = presences.filter((p: any) => !p.is_browsing);

                    if (activeSessions.length > 0) {
                        const p = activeSessions[0];
                        users.push({
                            user_id: p.user_id || key,
                            name: p.name || 'Usuário',
                            online_at: p.online_at || new Date().toISOString(),
                            color: p.color || getColor(p.user_id || key)
                        });
                    }
                }
            });

            // Dedupilicar por user_id
            const uniqueUsers = Array.from(new Map(users.map(item => [item.user_id, item])).values());

            // Ordenar: Usuário atual primeiro, depois alfabético
            uniqueUsers.sort((a, b) => {
                if (a.user_id === currentUser.id) return -1;
                if (b.user_id === currentUser.id) return 1;
                return (a.name || '').localeCompare(b.name || '');
            });

            setOnlineUsers(uniqueUsers);
        };

        channel
            .on('presence', { event: 'sync' }, updatePresence)
            .on('presence', { event: 'join' }, updatePresence)
            .on('presence', { event: 'leave' }, updatePresence)
            .subscribe(async (status) => {
                if (status === 'SUBSCRIBED') {
                    try {
                        await channel.track({
                            user_id: currentUser.id,
                            name: displayName,
                            online_at: new Date().toISOString(),
                            color: getColor(currentUser.id)
                        });
                    } catch (err) {
                        console.error('[PRESENCE] Erro ao rastrear:', err);
                    }
                }
            });

        return () => {
            if (channelRef.current) {
                supabase.removeChannel(channelRef.current);
                channelRef.current = null;
            }
        };
    }, [sectorId, currentUser?.id, displayName]);

    const [isOpen, setIsOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            // composedPath atravessa o Shadow DOM (app SharePoint); `contains(target)`
            // falharia porque o target é retargetado para o host no document.
            const path = (event as MouseEvent & { composedPath?: () => EventTarget[] }).composedPath?.() ?? [];
            if (containerRef.current && !path.includes(containerRef.current)) {
                setIsOpen(false);
            }
        };

        if (isOpen) {
            document.addEventListener('mousedown', handleClickOutside);
        }

        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [isOpen]);

    return (
        <div className="relative z-[100]" ref={containerRef}>
            <button
                onClick={() => setIsOpen(!isOpen)}
                className="flex items-center gap-1.5 bg-white text-slate-700 px-2.5 py-1.5 rounded-full hover:bg-slate-50 transition-colors border border-slate-200 shadow-sm"
                title={
                    realtimeStatus === 'CONNECTED' ? 'Conectado - Atualizações em tempo real' :
                        realtimeStatus === 'CONNECTING' ? 'Sincronizando...' :
                            'Erro de conexão'
                }
            >
                <div className="relative">
                    <UserIcon size={14} />
                    <span className="absolute -top-1 -right-1 flex h-2 w-2">
                        <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${realtimeStatus === 'CONNECTED' ? 'bg-green-400' :
                                realtimeStatus === 'CONNECTING' ? 'bg-amber-400' :
                                    'bg-rose-400'
                            }`}></span>
                        <span className={`relative inline-flex rounded-full h-2 w-2 ${realtimeStatus === 'CONNECTED' ? 'bg-green-500' :
                                realtimeStatus === 'CONNECTING' ? 'bg-amber-500' :
                                    'bg-rose-500'
                            }`}></span>
                    </span>
                </div>
                <span className="text-xs font-bold font-mono">{onlineUsers.length}</span>
            </button>

            {isOpen && (
                <div className="absolute top-10 left-0 bg-white rounded-lg shadow-xl border border-slate-200 w-64 p-3 z-[102] animate-in fade-in zoom-in-95 duration-200">
                    <h4 className="text-xs font-bold text-slate-500 uppercase mb-3 flex items-center justify-between">
                        Usuários Online ({onlineUsers.length})
                        <span className="text-[10px] bg-green-100 text-green-700 px-1.5 py-0.5 rounded-full">Ao Vivo</span>
                    </h4>
                    <div className="space-y-2 max-h-64 overflow-y-auto">
                        {onlineUsers.map(u => (
                            <div key={u.user_id} className="flex items-center gap-2">
                                <div className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] text-white font-bold shadow-sm ${u.color}`}>
                                    {u.name.charAt(0).toUpperCase()}
                                </div>
                                <div className="flex-1 min-w-0">
                                    <div className="text-sm font-medium text-slate-800 truncate">
                                        {u.name} {u.user_id === currentUser.id && <span className="text-xs text-slate-400 font-normal">(Você)</span>}
                                    </div>
                                </div>
                                <div className="w-2 h-2 rounded-full bg-green-500"></div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
};

export default OnlineUsersWidget;