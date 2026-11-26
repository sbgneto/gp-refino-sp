import React, { useState, useEffect, useRef } from 'react';
import EmployeeAvatar from './EmployeeAvatar';
import { MaintenanceStop, StopStage, StopShift, StopStation, Sector, SectorUser, UserRole, GeneralSettings, Employee } from '../types';
import { stopService } from '../services/StopService';
import { supabase } from '../supabase';
import { Plus, Trash2, Edit2, Save, X, Eye, EyeOff, ChevronUp, ChevronDown, Clock, Layout, HardHat, Copy, CheckCircle2, Calendar, Users, UserPlus, Search, MapPin, Phone } from 'lucide-react';
import { useConfirm } from './ConfirmProvider';
import { useToast } from './ToastProvider';
import SupportEmployeeModal from './SupportEmployeeModal';
import { toLocalISOString } from '../utils/dateUtils';

interface StopManagementViewProps {
    currentSector: Sector;
    currentUser: SectorUser | null;
    onViewSchedule: (stop: MaintenanceStop | null) => void;
    generalSettings: GeneralSettings;
    onUpdateGeneralSettings: (settings: GeneralSettings) => void;
    employees: Employee[];
    onUpdateEmployees: (employees: Employee[]) => void;
}

const StopManagementView: React.FC<StopManagementViewProps> = ({
    currentSector,
    currentUser,
    onViewSchedule,
    generalSettings,
    onUpdateGeneralSettings,
    employees,
    onUpdateEmployees
}) => {
    const [stops, setStops] = useState<MaintenanceStop[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingStop, setEditingStop] = useState<Partial<MaintenanceStop> | null>(null);
    const [inputModal, setInputModal] = useState<{ isOpen: boolean, title: string, placeholder: string, value: string, onConfirm: (val: string) => void } | null>(null);
    const [isSupportModalOpen, setIsSupportModalOpen] = useState(false);
    const [editingSupportEmployee, setEditingSupportEmployee] = useState<Employee | null | undefined>(undefined);
    const [supportSearch, setSupportSearch] = useState('');

    const isLocalUpdateRef = useRef(false);
    const fetchTimeoutRef = useRef<NodeJS.Timeout | null>(null);

    const confirm = useConfirm();
    const toast = useToast();

    const isManager = currentUser && [UserRole.ADMIN, UserRole.GERENTE, UserRole.COORDENADOR, UserRole.SUPERVISOR].map(r => r as string).includes(currentUser.role as string);

    const supportEmployees = employees.filter(emp => emp.isSupport);
    const filteredSupport = supportEmployees.filter(emp =>
        emp.name.toLowerCase().includes(supportSearch.toLowerCase()) ||
        emp.matricula.toLowerCase().includes(supportSearch.toLowerCase())
    );

    const handleSaveSupport = (savedEmp: Employee) => {
        const exists = employees.find(e => e.id === savedEmp.id);
        if (exists) {
            onUpdateEmployees(employees.map(e => e.id === savedEmp.id ? savedEmp : e));
        } else {
            onUpdateEmployees([...employees, savedEmp]);
        }
    };

    const handleDeleteSupport = async (id: string) => {
        if (!await confirm({
            title: 'Excluir Empregado de Apoio',
            message: 'Tem certeza que deseja remover este empregado? Ele será removido de todas as escalas de parada.',
            isDanger: true
        })) return;

        try {
            const { error } = await supabase
                .from('employees')
                .delete()
                .eq('id', id);

            if (error) throw error;

            onUpdateEmployees(employees.filter(emp => emp.id !== id));
            toast.success('Empregado removido');
        } catch (error: any) {
            toast.error('Erro ao remover: ' + error.message);
        }
    };

    useEffect(() => {
        loadStops();
        // Nota: A subscrição Realtime para 'maintenance_stops' agora é gerenciada centralmente no App.tsx
        // para evitar múltiplas conexões e garantir consistência dos dados.
    }, [currentSector.id]);

    const loadStops = async () => {
        setLoading(true);
        const data = await stopService.fetchStops(currentSector.id);
        // Ordenar por data de início (mais recente primeiro para ativas, mas vamos separar depois)
        setStops(data);
        setLoading(false);
    };

    const { activeStops, pastStops } = React.useMemo(() => {
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const sorted = [...stops].sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime());

        const active: MaintenanceStop[] = [];
        const past: MaintenanceStop[] = [];

        sorted.forEach(stop => {
            const endDate = new Date(stop.startDate);
            endDate.setDate(endDate.getDate() + stop.durationDays);
            if (endDate < today) {
                past.push(stop);
            } else {
                active.push(stop);
            }
        });

        // Para as passadas, mostrar as mais recentes primeiro
        past.sort((a, b) => new Date(b.startDate).getTime() - new Date(a.startDate).getTime());

        return { activeStops: active, pastStops: past };
    }, [stops]);

    const handleCopyStop = async (sourceStop: MaintenanceStop) => {
        const confirmed = await confirm({
            title: 'Copiar Estrutura',
            message: `Deseja copiar a estrutura (etapas, turnos e postos) da parada "${sourceStop.name}" para uma nova parada?`,
        });

        if (confirmed) {
            // Criar uma cópia profunda da estrutura, mas com IDs temporários
            const newStages: StopStage[] = (sourceStop.stages || []).map((stage, sIdx) => ({
                ...stage,
                id: `temp-stage-${Date.now()}-${sIdx}`,
                stopId: '',
                shifts: (stage.shifts || []).map((shift, shIdx) => ({
                    ...shift,
                    id: `temp-shift-${Date.now()}-${sIdx}-${shIdx}`,
                    stageId: ''
                })),
                stations: (stage.stations || []).map((station, stIdx) => ({
                    ...station,
                    id: `temp-station-${Date.now()}-${sIdx}-${stIdx}`,
                    stageId: ''
                }))
            }));

            setEditingStop({
                sectorId: currentSector.id,
                name: `${sourceStop.name} (CÓPIA)`,
                description: sourceStop.description,
                startDate: toLocalISOString(new Date()),
                durationDays: sourceStop.durationDays,
                stages: newStages
            });
            setIsModalOpen(true);
            toast.success('Estrutura copiada! Ajuste o nome e a data para salvar.');
        }
    };

    const handleCreateStop = () => {
        setEditingStop({
            sectorId: currentSector.id,
            name: '',
            description: '',
            startDate: toLocalISOString(new Date()),
            durationDays: 0,
            stages: []
        });
        setIsModalOpen(true);
    };

    const handleSaveStop = async () => {
        if (!editingStop || !editingStop.name || !editingStop.startDate) {
            toast.error('Preencha os campos obrigatórios.');
            return;
        }

        // Verificar se já existe uma parada com o mesmo nome no setor
        const isDuplicate = stops.some(s =>
            s.name.trim().toUpperCase() === editingStop.name?.trim().toUpperCase() &&
            s.id !== editingStop.id
        );

        if (isDuplicate) {
            toast.error(`Já existe uma parada com o nome "${editingStop.name?.trim().toUpperCase()}".`);
            return;
        }

        // Validar durações de turno
        if (editingStop.stages) {
            for (const stage of editingStop.stages) {
                if (stage.shifts) {
                    for (const shift of stage.shifts) {
                        if (shift.durationHours < 1 || shift.durationHours > 24) {
                            toast.error(`O turno "${shift.name}" deve ter duração entre 1 e 24 horas.`);
                            return;
                        }
                    }
                }
            }
        }

        const userData = {
            id: currentUser?.id || '',
            name: currentUser?.name || 'Sistema'
        };

        setSaving(true);
        isLocalUpdateRef.current = true;

        try {
            let stopId = editingStop.id;

            // 1. Salvar ou Atualizar a Parada Principal
            if (stopId) {
                await stopService.updateStop(stopId, editingStop as MaintenanceStop, userData);
            } else {
                const newStop = await stopService.createStop(editingStop as MaintenanceStop, userData);
                if (newStop) stopId = newStop.id;
                else throw new Error('Falha ao criar parada.');
            }

            // 2. Sincronizar Etapas, Turnos e Postos
            if (stopId && editingStop.stages) {
                for (const stage of editingStop.stages) {
                    // Upsert Etapa
                    const stageResult = await stopService.upsertStage({
                        ...stage,
                        stopId,
                        sectorId: editingStop.sectorId,
                        id: stage.id.startsWith('temp-') ? undefined : stage.id
                    });

                    // Upsert Turnos e Postos desta Etapa em paralelo
                    const shiftPromises = (stage.shifts || []).map(shift =>
                        stopService.upsertShift({
                            ...shift,
                            stageId: stageResult.id,
                            sectorId: editingStop.sectorId,
                            id: shift.id.startsWith('temp-') ? undefined : shift.id
                        })
                    );

                    const stationPromises = (stage.stations || []).map(station =>
                        stopService.upsertStation({
                            ...station,
                            stageId: stageResult.id,
                            sectorId: editingStop.sectorId,
                            id: station.id.startsWith('temp-') ? undefined : station.id
                        })
                    );

                    await Promise.all([...shiftPromises, ...stationPromises]);
                }
            }

            toast.success('Parada salva com sucesso!');
            await loadStops();
            setIsModalOpen(false);
        } catch (error) {
            console.error('Error saving stop details:', error);
            toast.error('Erro ao salvar detalhes da parada.');
        } finally {
            setSaving(false);
            isLocalUpdateRef.current = false;
        }
    };

    const handleDeleteStop = async (stopId: string) => {
        const confirmed = await confirm({
            title: 'Excluir Parada',
            message: 'Tem certeza que deseja excluir esta parada e todas as suas configurações de etapas e turnos? Esta ação não pode ser desfeita.',
            isDanger: true
        });

        if (confirmed) {
            try {
                isLocalUpdateRef.current = true;
                await stopService.deleteStop(stopId, {
                    id: currentUser?.id || '',
                    name: currentUser?.name || 'Sistema',
                    sectorId: currentSector.id
                });

                toast.success('Parada excluída.');
                loadStops();
            } catch (error) {
                console.error('Error deleting stop:', error);
                toast.error('Erro ao excluir parada.');
            } finally {
                isLocalUpdateRef.current = false;
            }
        }
    };

    const handleAddStage = () => {
        setInputModal({
            isOpen: true,
            title: 'Nova Etapa',
            placeholder: 'Ex: Pré-Parada, Execução, Pós-Parada',
            value: '',
            onConfirm: (name) => {
                if (!name) return;
                const newStage: StopStage = {
                    id: `temp-${Date.now()}`,
                    stopId: editingStop?.id || '',
                    name: name.toUpperCase(),
                    order: (editingStop?.stages?.length || 0) + 1,
                    durationDays: 1,
                    shifts: [],
                    stations: []
                };

                setEditingStop(prev => {
                    const newStages = [...(prev?.stages || []), newStage];
                    const totalDays = newStages.reduce((sum, s) => sum + s.durationDays, 0);
                    return {
                        ...prev!,
                        stages: newStages,
                        durationDays: totalDays
                    };
                });
                setInputModal(null);
            }
        });
    };

    const handleDeleteStage = async (stageId: string) => {
        const confirmed = await confirm({
            title: 'Remover Etapa',
            message: 'Deseja remover esta etapa do rascunho? (Será excluída definitivamente apenas ao Salvar Parada)',
            isDanger: true
        });

        if (confirmed) {
            // Se já existia no banco, deletamos logo para não complicar a sincronização
            if (!stageId.startsWith('temp-')) {
                await stopService.deleteStage(stageId);
            }

            setEditingStop(prev => {
                const newStages = prev?.stages?.filter(s => s.id !== stageId) || [];
                const totalDays = newStages.reduce((sum, s) => sum + s.durationDays, 0);
                return {
                    ...prev!,
                    stages: newStages,
                    durationDays: totalDays
                };
            });
        }
    };

    const handleAddShift = (stageId: string) => {
        const newShift: StopShift = {
            id: `temp-${Date.now()}`,
            stageId,
            name: 'NOVO TURNO',
            startTime: '08:00',
            durationHours: 12
        };

        setEditingStop(prev => ({
            ...prev!,
            stages: prev?.stages?.map(s => s.id === stageId ? {
                ...s,
                shifts: [...(s.shifts || []), newShift]
            } : s) || []
        }));
    };

    const handleUpdateShift = (shiftId: string, updates: Partial<StopShift>, stageId: string) => {
        setEditingStop(prev => ({
            ...prev!,
            stages: prev?.stages?.map(s => s.id === stageId ? {
                ...s,
                shifts: s.shifts?.map(sh => sh.id === shiftId ? { ...sh, ...updates } : sh) || []
            } : s) || []
        }));
    };

    const handleAddStation = (stageId: string) => {
        setInputModal({
            isOpen: true,
            title: 'Novo Posto',
            placeholder: 'Ex: Mecânico, Eletricista, Apoio',
            value: '',
            onConfirm: (name) => {
                if (!name) return;
                const newStation: StopStation = {
                    id: `temp-${Date.now()}`,
                    stageId,
                    name: name.toUpperCase(),
                    position: 0
                };

                setEditingStop(prev => ({
                    ...prev!,
                    stages: prev?.stages?.map(s => s.id === stageId ? {
                        ...s,
                        stations: [...(s.stations || []), newStation]
                    } : s) || []
                }));
                setInputModal(null);
            }
        });
    };

    const handleUpdateStage = (stageId: string, updates: Partial<StopStage>) => {
        setEditingStop(prev => {
            const newStages = prev?.stages?.map(s => s.id === stageId ? { ...s, ...updates } : s) || [];
            const totalDays = newStages.reduce((sum, s) => sum + s.durationDays, 0);
            return {
                ...prev!,
                stages: newStages,
                durationDays: totalDays
            };
        });
    };

    const handleDeleteStation = async (stationId: string, stageId: string) => {
        // Se for um posto temporário (ainda não salvo no banco), apenas removemos do estado
        if (stationId.startsWith('temp-')) {
            setEditingStop(prev => ({
                ...prev!,
                stages: prev!.stages?.map(s => s.id === stageId ? { ...s, stations: s.stations?.filter(st => st.id !== stationId) } : s) || []
            }));
            return;
        }

        const confirmed = await confirm({
            title: 'Excluir Posto',
            message: 'Deseja excluir este posto? Se houver funcionários alocados, as alocações serão removidas definitivamente.',
            isDanger: true
        });

        if (confirmed) {
            try {
                if (editingStop?.id) {
                    // 1. Verificar alocações
                    const allocations = await stopService.fetchAllocations(editingStop.id);
                    const stationAllocations = allocations.filter(a => a.stationId === stationId);

                    if (stationAllocations.length > 0) {
                        // 2. Remover alocações
                        for (const alloc of stationAllocations) {
                            await stopService.deleteAllocation(alloc.id, {
                                id: currentUser?.id || '',
                                name: currentUser?.name || 'Sistema',
                                sectorId: currentSector.id
                            });
                        }
                        toast.info(`${stationAllocations.length} alocações foram removidas deste posto.`);
                    }
                }

                // 3. Excluir o posto
                await stopService.deleteStation(stationId);

                // 4. Atualizar estado local
                setEditingStop(prev => ({
                    ...prev!,
                    stages: prev!.stages?.map(s => s.id === stageId ? { ...s, stations: s.stations?.filter(st => st.id !== stationId) } : s) || []
                }));

                toast.success('Posto excluído com sucesso.');
            } catch (error) {
                console.error('Error deleting station:', error);
                toast.error('Erro ao excluir posto.');
            }
        }
    };

    const handleReorderStage = (stageId: string, direction: 'up' | 'down') => {
        if (!editingStop?.stages) return;
        const newStages = [...editingStop.stages];
        const index = newStages.findIndex(s => s.id === stageId);
        if (direction === 'up' && index === 0) return;
        if (direction === 'down' && index === newStages.length - 1) return;

        const otherIndex = direction === 'up' ? index - 1 : index + 1;
        const temp = newStages[index];
        newStages[index] = newStages[otherIndex];
        newStages[otherIndex] = temp;

        // Atualizar ordens
        newStages.forEach((s, i) => { s.order = i + 1; });

        setEditingStop(prev => ({ ...prev!, stages: newStages }));
    };

    return (
        <div className="p-6 bg-slate-900 min-h-screen text-slate-100">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-8">
                <div>
                    <h1 className="text-2xl font-bold flex items-center gap-2">
                        <Layout className="text-blue-400" />
                        Planejamento de Paradas
                    </h1>
                    <p className="text-slate-400 text-sm">Gerencie os períodos de manutenção e suas etapas.</p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    {isManager && (
                        <div className="flex items-center gap-3 px-4 py-2 bg-slate-800 border border-slate-700 rounded-lg shadow-lg">
                            <div className="flex flex-col">
                                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Publicação</span>
                                <span className="text-xs font-medium text-slate-300">Visível para Empregados</span>
                            </div>
                            <button
                                onClick={() => onUpdateGeneralSettings({ ...generalSettings, showStopToggle: !generalSettings.showStopToggle })}
                                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${generalSettings.showStopToggle ? 'bg-blue-600' : 'bg-slate-600'}`}
                            >
                                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform duration-200 ease-in-out ${generalSettings.showStopToggle ? 'translate-x-6' : 'translate-x-1'}`} />
                            </button>
                        </div>
                    )}
                    <button
                        onClick={() => onViewSchedule(null)}
                        className="bg-slate-700 hover:bg-slate-600 text-white px-4 py-2 rounded-lg flex items-center gap-2 transition-colors border border-slate-600 shadow-lg"
                        title="Visualizar Escala Completa"
                    >
                        <HardHat size={18} className="text-blue-400" />
                        <span className="text-sm font-medium">Ver Escala</span>
                    </button>
                    {isManager && (
                        <>
                            <button
                                onClick={() => setIsSupportModalOpen(true)}
                                className="bg-amber-600 hover:bg-amber-500 text-white px-4 py-2 rounded-lg flex items-center gap-2 transition-colors shadow-lg shadow-amber-900/20"
                            >
                                <Users size={18} />
                                Equipe de Apoio
                            </button>
                            <button
                                onClick={handleCreateStop}
                                className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg flex items-center gap-2 transition-colors shadow-lg shadow-blue-900/20"
                            >
                                <Plus size={18} />
                                Nova Parada
                            </button>
                        </>
                    )}
                </div>
            </div>

            {loading ? (
                <div className="flex justify-center p-12">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
                </div>
            ) : stops.length === 0 ? (
                <div className="bg-slate-800/50 border border-slate-700 rounded-xl p-12 text-center">
                    <div className="bg-slate-700 w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 text-slate-400">
                        <Layout size={32} />
                    </div>
                    <h3 className="text-lg font-medium text-slate-300">Nenhuma parada planejada</h3>
                    <p className="text-slate-500 mt-1">Comece criando uma nova parada para organizar a manutenção.</p>
                </div>
            ) : (
                <div className="space-y-12">
                    {/* Paradas Ativas/Futuras */}
                    {activeStops.length > 0 && (
                        <section>
                            <h2 className="text-sm font-bold text-slate-500 uppercase tracking-widest mb-6 flex items-center gap-2">
                                <Clock size={14} /> Paradas Ativas e Futuras
                            </h2>
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                                {activeStops.map(stop => (
                                    <div key={stop.id} className="bg-slate-800 border border-slate-700 rounded-xl overflow-hidden hover:border-blue-500/50 transition-all hover:shadow-xl hover:shadow-black/50 group">
                                        <div className="p-5">
                                            <div className="flex justify-between items-start mb-3">
                                                <h2 className="text-lg font-bold text-white group-hover:text-blue-400 transition-colors">{stop.name}</h2>
                                            </div>

                                            {stop.description && (
                                                <p className="text-slate-400 text-sm mb-4 line-clamp-2">{stop.description}</p>
                                            )}

                                            <div className="space-y-2 mb-6">
                                                <div className="flex items-center gap-2 text-sm text-slate-300">
                                                    <Calendar size={16} className="text-slate-500" />
                                                    <span>Início: {new Date(stop.startDate + 'T00:00:00').toLocaleDateString()}</span>
                                                </div>
                                                <div className="flex items-center gap-2 text-sm text-slate-300">
                                                    <Clock size={16} className="text-slate-500" />
                                                    <span>Duração: {stop.durationDays} dias</span>
                                                </div>
                                                <div className="flex items-center gap-2 text-sm text-slate-300">
                                                    <Layout size={16} className="text-slate-500" />
                                                    <span>Etapas: {stop.stages?.length || 0}</span>
                                                </div>
                                            </div>

                                            <div className="flex gap-2">
                                                <button
                                                    onClick={() => onViewSchedule(stop)}
                                                    className="flex-1 flex justify-center items-center gap-2 py-2 bg-blue-600 text-white hover:bg-blue-500 rounded-lg transition-all text-sm font-bold shadow-lg shadow-blue-900/20"
                                                >
                                                    <Eye size={16} /> Ver Escala
                                                </button>
                                                {isManager && (
                                                    <>
                                                        <button
                                                            onClick={() => {
                                                                const totalDays = stop.stages?.reduce((sum, s) => sum + s.durationDays, 0) || 0;
                                                                setEditingStop({ ...stop, durationDays: totalDays });
                                                                setIsModalOpen(true);
                                                            }}
                                                            className="p-2 bg-slate-700 text-slate-300 hover:bg-slate-600 hover:text-white rounded-lg transition-all border border-slate-600"
                                                            title="Editar"
                                                        >
                                                            <Edit2 size={16} />
                                                        </button>
                                                        <button
                                                            onClick={() => handleCopyStop(stop)}
                                                            className="p-2 bg-slate-700 text-slate-300 hover:bg-slate-600 hover:text-white rounded-lg transition-all border border-slate-600"
                                                            title="Copiar Estrutura"
                                                        >
                                                            <Copy size={16} />
                                                        </button>
                                                        <button
                                                            onClick={() => handleDeleteStop(stop.id)}
                                                            className="p-2 bg-red-600/20 text-red-400 hover:bg-red-600 hover:text-white rounded-lg transition-all"
                                                            title="Excluir"
                                                        >
                                                            <Trash2 size={16} />
                                                        </button>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </section>
                    )}

                    {/* Paradas Antigas */}
                    {pastStops.length > 0 && (
                        <section>
                            <h2 className="text-sm font-bold text-slate-500 uppercase tracking-widest mb-6 flex items-center gap-2">
                                <CheckCircle2 size={14} /> Paradas Encerradas
                            </h2>
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                                {pastStops.map(stop => (
                                    <div key={stop.id} className="bg-slate-800/40 border border-slate-700/50 rounded-xl overflow-hidden hover:border-slate-600 transition-all group opacity-80 hover:opacity-100">
                                        <div className="p-5">
                                            <div className="flex justify-between items-start mb-3">
                                                <h2 className="text-lg font-bold text-slate-400 group-hover:text-slate-200 transition-colors">{stop.name}</h2>
                                                <span className="bg-slate-700/50 text-slate-500 text-[10px] px-2 py-0.5 rounded font-bold uppercase tracking-wider">Encerrada</span>
                                            </div>

                                            <div className="space-y-2 mb-6">
                                                <div className="flex items-center gap-2 text-sm text-slate-500">
                                                    <Calendar size={16} />
                                                    <span>Início: {new Date(stop.startDate + 'T00:00:00').toLocaleDateString()}</span>
                                                </div>
                                                <div className="flex items-center gap-2 text-sm text-slate-500">
                                                    <Clock size={16} />
                                                    <span>Duração: {stop.durationDays} dias</span>
                                                </div>
                                            </div>

                                            <div className="flex gap-2">
                                                <button
                                                    onClick={() => onViewSchedule(stop)}
                                                    className="flex-1 flex justify-center items-center gap-2 py-2 bg-slate-700 text-slate-300 hover:bg-slate-600 hover:text-white rounded-lg transition-all text-sm font-medium border border-slate-600"
                                                >
                                                    <Eye size={16} /> Ver Histórico
                                                </button>
                                                {isManager && (
                                                    <>
                                                        <button
                                                            onClick={() => handleCopyStop(stop)}
                                                            className="p-2 bg-blue-600/20 text-blue-400 hover:bg-blue-600 hover:text-white rounded-lg transition-all border border-blue-500/20"
                                                            title="Copiar Estrutura para Nova Parada"
                                                        >
                                                            <Copy size={16} />
                                                        </button>
                                                        <button
                                                            onClick={() => handleDeleteStop(stop.id)}
                                                            className="p-2 bg-red-600/20 text-red-400 hover:bg-red-600 hover:text-white rounded-lg transition-all"
                                                            title="Excluir"
                                                        >
                                                            <Trash2 size={16} />
                                                        </button>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </section>
                    )}
                </div>
            )}

            {/* Modal de Criação/Edição */}
            {isModalOpen && (
                <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
                    <div className="bg-slate-800 border border-slate-700 w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200 relative">
                        {saving && (
                            <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-[2px] z-[60] flex flex-col items-center justify-center gap-4 animate-in fade-in duration-300">
                                <div className="w-12 h-12 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
                                <div className="flex flex-col items-center text-center px-6">
                                    <p className="text-white font-bold text-lg">Salvando Estrutura</p>
                                    <p className="text-slate-400 text-sm">Isso pode levar alguns segundos devido ao volume de dados (etapas, turnos e postos).</p>
                                </div>
                            </div>
                        )}
                        <div className="p-6 border-b border-slate-700 flex justify-between items-center">
                            <h2 className="text-xl font-bold">{editingStop?.id ? 'Editar Parada' : 'Nova Parada'}</h2>
                            <button onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-white">
                                <X size={24} />
                            </button>
                        </div>

                        <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto custom-scrollbar">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="col-span-full">
                                    <label className="block text-xs font-bold text-slate-500 mb-1 uppercase tracking-wider">Nome da Parada</label>
                                    <input
                                        type="text"
                                        maxLength={50}
                                        value={editingStop?.name || ''}
                                        onChange={e => setEditingStop({ ...editingStop!, name: e.target.value.toUpperCase() })}
                                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2 text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500"
                                        placeholder="Ex: PARADA UNIDADE 01 - 2026"
                                    />
                                </div>
                                <div className="col-span-full">
                                    <label className="block text-xs font-bold text-slate-500 mb-1 uppercase tracking-wider">Descrição</label>
                                    <textarea
                                        value={editingStop?.description || ''}
                                        onChange={e => setEditingStop({ ...editingStop!, description: e.target.value })}
                                        maxLength={200}
                                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2 text-white h-20 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500"
                                        placeholder="Detalhes sobre o escopo da parada..."
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-slate-500 mb-1 uppercase tracking-wider">Data de Início</label>
                                    <input
                                        type="date"
                                        value={editingStop?.startDate || ''}
                                        onChange={e => setEditingStop({ ...editingStop!, startDate: e.target.value })}
                                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2 text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-slate-500 mb-1 uppercase tracking-wider">Duração (Dias)</label>
                                    <input
                                        type="number"
                                        value={editingStop?.durationDays || 0}
                                        readOnly
                                        className="w-full bg-slate-900/50 border border-slate-700 rounded-lg px-4 py-2 text-slate-400 focus:outline-none cursor-not-allowed"
                                        title="A duração total é a soma dos dias de cada etapa"
                                    />
                                </div>
                            </div>

                            {editingStop?.id && (
                                <div className="mt-8 border-t border-slate-700 pt-6">
                                    <div className="flex justify-between items-center mb-6">
                                        <h3 className="font-bold text-lg text-blue-400">Etapas e Configurações</h3>
                                        <button
                                            onClick={() => handleAddStage()}
                                            className="bg-blue-600 hover:bg-blue-500 text-[10px] px-3 py-1 rounded font-bold uppercase tracking-wider transition-colors flex items-center gap-1"
                                        >
                                            <Plus size={12} /> Adicionar Etapa
                                        </button>
                                    </div>

                                    <div className="space-y-6">
                                        {editingStop.stages?.map((stage, idx) => (
                                            <div key={stage.id} className="bg-slate-900/50 rounded-xl border border-slate-700 overflow-hidden">
                                                <div className="bg-slate-700/30 p-4 flex justify-between items-center">
                                                    <div className="flex items-center gap-3">
                                                        <span className="bg-blue-600 text-[10px] font-bold w-5 h-5 flex items-center justify-center rounded-full">{idx + 1}</span>
                                                        <h4 className="font-bold text-slate-200">{stage.name}</h4>
                                                        <span className="text-xs text-slate-500 font-medium">({stage.durationDays} dias)</span>
                                                    </div>
                                                    <div className="flex gap-2">
                                                        <div className="flex bg-slate-800 rounded border border-slate-700 overflow-hidden">
                                                            <button
                                                                onClick={() => handleUpdateStage(stage.id, { durationDays: Math.max(1, stage.durationDays - 1) })}
                                                                className="p-1.5 hover:bg-slate-700 text-slate-400 transition-colors"
                                                            >
                                                                <ChevronDown size={14} />
                                                            </button>
                                                            <div className="px-2 flex items-center text-[10px] font-bold text-slate-300 min-w-[3rem] justify-center border-x border-slate-700">
                                                                {stage.durationDays}D
                                                            </div>
                                                            <button
                                                                onClick={() => handleUpdateStage(stage.id, { durationDays: stage.durationDays + 1 })}
                                                                className="p-1.5 hover:bg-slate-700 text-slate-400 transition-colors"
                                                            >
                                                                <ChevronUp size={14} />
                                                            </button>
                                                        </div>
                                                        <div className="flex bg-slate-800 rounded border border-slate-700 overflow-hidden">
                                                            <button
                                                                onClick={() => handleReorderStage(stage.id, 'up')}
                                                                disabled={idx === 0}
                                                                className="p-1.5 hover:bg-slate-700 text-slate-400 transition-colors disabled:opacity-30"
                                                            >
                                                                <ChevronUp size={14} />
                                                            </button>
                                                            <button
                                                                onClick={() => handleReorderStage(stage.id, 'down')}
                                                                disabled={idx === (editingStop.stages?.length || 0) - 1}
                                                                className="p-1.5 hover:bg-slate-700 text-slate-400 transition-colors disabled:opacity-30"
                                                            >
                                                                <ChevronDown size={14} />
                                                            </button>
                                                        </div>
                                                        <button onClick={() => handleDeleteStage(stage.id)} className="p-1.5 text-slate-500 hover:text-red-400 transition-colors bg-slate-800 rounded border border-slate-700">
                                                            <Trash2 size={14} />
                                                        </button>
                                                    </div>
                                                </div>

                                                <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-6">
                                                    {/* Turnos */}
                                                    <div>
                                                        <div className="flex justify-between items-center mb-3">
                                                            <h5 className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2">
                                                                <Clock size={12} /> Turnos
                                                            </h5>
                                                            <button onClick={() => handleAddShift(stage.id)} className="text-[10px] text-blue-400 hover:text-blue-300 font-bold uppercase">+ Add</button>
                                                        </div>
                                                        <div className="space-y-1">
                                                            {stage.shifts?.length === 0 ? (
                                                                <p className="text-[10px] text-slate-600 italic">Nenhum turno cadastrado</p>
                                                            ) : (
                                                                stage.shifts?.map(shift => (
                                                                    <div key={shift.id} className="bg-slate-800 p-3 rounded-lg border border-slate-700/50 space-y-2">
                                                                        <div className="flex justify-between items-center gap-2">
                                                                            <input
                                                                                type="text"
                                                                                maxLength={10}
                                                                                value={shift.name}
                                                                                onChange={(e) => handleUpdateShift(shift.id, { name: e.target.value.toUpperCase() }, stage.id)}
                                                                                className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] font-bold text-white focus:border-blue-500 outline-none flex-1"
                                                                                placeholder="NOME DO TURNO"
                                                                            />
                                                                            <button onClick={async () => { if (await confirm({ title: 'Excluir Turno', message: 'Deseja excluir?', isDanger: true })) { await stopService.deleteShift(shift.id); loadStops(); setEditingStop(prev => ({ ...prev!, stages: prev!.stages?.map(s => s.id === stage.id ? { ...s, shifts: s.shifts?.filter(sh => sh.id !== shift.id) } : s) })); } }} className="text-slate-500 hover:text-red-400 p-1"><X size={14} /></button>
                                                                        </div>
                                                                        <div className="grid grid-cols-2 gap-2">
                                                                            <div className="space-y-1">
                                                                                <label className="text-[9px] text-slate-500 uppercase font-bold px-1">Início</label>
                                                                                <input
                                                                                    type="time"
                                                                                    value={shift.startTime?.substring(0, 5)}
                                                                                    onChange={(e) => handleUpdateShift(shift.id, { startTime: e.target.value }, stage.id)}
                                                                                    className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[10px] text-slate-300 focus:border-blue-500 outline-none"
                                                                                />
                                                                            </div>
                                                                            <div className="space-y-1">
                                                                                <label className="text-[9px] text-slate-500 uppercase font-bold px-1">Duração (h)</label>
                                                                                <input
                                                                                    type="number"
                                                                                    min="1"
                                                                                    max="24"
                                                                                    value={shift.durationHours}
                                                                                    onChange={(e) => {
                                                                                        const rawVal = e.target.value;
                                                                                        if (rawVal === '') {
                                                                                            handleUpdateShift(shift.id, { durationHours: 0 }, stage.id);
                                                                                            return;
                                                                                        }
                                                                                        let val = parseInt(rawVal) || 0;
                                                                                        if (val > 24) val = 24;
                                                                                        if (val < 1) val = 1;
                                                                                        handleUpdateShift(shift.id, { durationHours: val }, stage.id);
                                                                                    }}
                                                                                    className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[10px] text-slate-300 focus:border-blue-500 outline-none"
                                                                                />
                                                                            </div>
                                                                        </div>
                                                                    </div>
                                                                ))
                                                            )}
                                                        </div>
                                                    </div>

                                                    {/* Postos */}
                                                    <div>
                                                        <div className="flex justify-between items-center mb-3">
                                                            <h5 className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2">
                                                                <Layout size={12} /> Postos
                                                            </h5>
                                                            <button onClick={() => handleAddStation(stage.id)} className="text-[10px] text-blue-400 hover:text-blue-300 font-bold uppercase">+ Add</button>
                                                        </div>
                                                        <div className="space-y-1">
                                                            {stage.stations?.length === 0 ? (
                                                                <p className="text-[10px] text-slate-600 italic">Nenhum posto cadastrado</p>
                                                            ) : (
                                                                stage.stations?.map(station => (
                                                                    <div key={station.id} className="flex justify-between items-center bg-slate-800 p-2 rounded border border-slate-700/50">
                                                                        <span className="text-xs text-slate-300">{station.name}</span>
                                                                        <button onClick={() => handleDeleteStation(station.id, stage.id)} className="text-slate-500 hover:text-red-400"><X size={12} /></button>
                                                                    </div>
                                                                ))
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        ))}

                                        {(!editingStop.stages || editingStop.stages.length === 0) && (
                                            <div className="bg-slate-900/30 border border-dashed border-slate-700 rounded-xl p-8 text-center">
                                                <p className="text-slate-500 text-sm">Nenhuma etapa configurada para esta parada.</p>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="p-6 border-t border-slate-700 bg-slate-800/50 flex justify-end gap-3">
                            <button
                                onClick={() => setIsModalOpen(false)}
                                disabled={saving}
                                className="px-6 py-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                Cancelar
                            </button>
                            <button
                                onClick={handleSaveStop}
                                disabled={saving}
                                className="px-6 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg font-medium shadow-lg shadow-blue-900/20 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                            >
                                {saving ? (
                                    <>
                                        <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                        Salvando...
                                    </>
                                ) : (
                                    editingStop?.id ? 'Atualizar Parada' : 'Criar Parada'
                                )}
                            </button>
                        </div>
                    </div>
                </div>
            )}
            {/* Modal de Input Customizado (Substitui prompt) */}
            {inputModal?.isOpen && (
                <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
                    <div className="bg-slate-800 border border-slate-700 w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in duration-200">
                        <div className="p-6 border-b border-slate-700">
                            <h3 className="text-lg font-bold text-white">{inputModal.title}</h3>
                        </div>
                        <div className="p-6">
                            <input
                                autoFocus
                                type="text"
                                maxLength={20}
                                value={inputModal.value}
                                onChange={e => setInputModal({ ...inputModal, value: e.target.value.toUpperCase() })}
                                onKeyDown={e => {
                                    if (e.key === 'Enter') inputModal.onConfirm(inputModal.value);
                                    if (e.key === 'Escape') setInputModal(null);
                                }}
                                placeholder={inputModal.placeholder.toUpperCase()}
                                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500 placeholder:text-slate-600"
                            />
                        </div>
                        <div className="p-4 bg-slate-800/50 border-t border-slate-700 flex justify-end gap-3">
                            <button
                                onClick={() => setInputModal(null)}
                                className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg text-sm font-medium transition-colors"
                            >
                                Cancelar
                            </button>
                            <button
                                onClick={() => inputModal.onConfirm(inputModal.value)}
                                className="px-6 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-sm font-bold shadow-lg shadow-blue-900/20 transition-all"
                            >
                                Confirmar
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal de Equipe de Apoio */}
            {isSupportModalOpen && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
                    <div className="bg-slate-800 border border-slate-700 w-full max-w-4xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in duration-200">
                        <div className="p-6 border-b border-slate-700 flex justify-between items-center bg-slate-800/50">
                            <div>
                                <h3 className="text-xl font-bold text-white flex items-center gap-2">
                                    <Users className="text-amber-400" />
                                    Equipe de Apoio (Temporários)
                                </h3>
                                <p className="text-slate-400 text-xs mt-1">Estes empregados aparecem apenas nas escalas de parada.</p>
                            </div>
                            <div className="flex items-center gap-3">
                                <button
                                    onClick={() => setEditingSupportEmployee(null)}
                                    className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg font-bold text-sm transition-all flex items-center gap-2"
                                >
                                    <UserPlus size={18} />
                                    Novo Apoio
                                </button>
                                <button onClick={() => setIsSupportModalOpen(false)} className="text-slate-400 hover:text-white p-2 hover:bg-slate-700 rounded-full transition-colors">
                                    <X size={24} />
                                </button>
                            </div>
                        </div>

                        <div className="p-6 overflow-y-auto flex-1 space-y-6">
                            {/* Lista de Empregados */}
                            <div className="space-y-3">
                                <div className="flex items-center justify-between">
                                    <h4 className="text-sm font-bold text-slate-300 flex items-center gap-2">
                                        <Users size={16} className="text-amber-400" />
                                        Membros Cadastrados ({supportEmployees.length})
                                    </h4>
                                    <div className="relative">
                                        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                                        <input
                                            type="text"
                                            value={supportSearch}
                                            onChange={e => setSupportSearch(e.target.value)}
                                            placeholder="Buscar por nome, matrícula..."
                                            className="bg-slate-900 border border-slate-700 rounded-lg pl-9 pr-3 py-1.5 text-xs text-white focus:ring-1 focus:ring-blue-500 outline-none w-64"
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                    {filteredSupport.length === 0 ? (
                                        <div className="col-span-full text-center py-12 bg-slate-900/30 border border-dashed border-slate-700 rounded-xl">
                                            <p className="text-slate-500 text-sm">Nenhum empregado de apoio encontrado.</p>
                                        </div>
                                    ) : (
                                        filteredSupport.map(emp => (
                                            <div key={emp.id} className="flex items-center justify-between p-4 bg-slate-900/50 border border-slate-700 rounded-xl hover:border-slate-500 transition-all group">
                                                <div className="flex items-center gap-4">
                                                    <div className="w-12 h-12 rounded-xl bg-slate-800 border border-slate-700 overflow-hidden flex items-center justify-center">
                                                        <EmployeeAvatar
                                                            photoUrl={emp.photoUrl}
                                                            name={emp.shortName || emp.name}
                                                            className="w-full h-full rounded-xl"
                                                        />
                                                    </div>
                                                    <div>
                                                        <div className="text-sm font-bold text-white flex items-center gap-2">
                                                            {emp.name}
                                                            <span className="text-[10px] bg-slate-700 text-slate-300 px-1.5 py-0.5 rounded uppercase">{emp.shortName}</span>
                                                        </div>
                                                        <div className="flex items-center gap-3 mt-1">
                                                            <span className="text-[10px] text-slate-500 font-mono uppercase">MAT: {emp.matricula}</span>
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-all">
                                                    <button
                                                        onClick={() => setEditingSupportEmployee(emp)}
                                                        className="p-2 text-slate-400 hover:text-blue-400 hover:bg-blue-400/10 rounded-lg transition-all"
                                                        title="Editar Cadastro"
                                                    >
                                                        <Edit2 size={18} />
                                                    </button>
                                                    <button
                                                        onClick={() => handleDeleteSupport(emp.id)}
                                                        className="p-2 text-slate-400 hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-all"
                                                        title="Remover Empregado"
                                                    >
                                                        <Trash2 size={18} />
                                                    </button>
                                                </div>
                                            </div>
                                        ))
                                    )}
                                </div>
                            </div>
                        </div>

                        <div className="p-4 bg-slate-800/50 border-t border-slate-700 flex justify-end">
                            <button
                                onClick={() => setIsSupportModalOpen(false)}
                                className="px-6 py-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg text-sm font-bold transition-colors"
                            >
                                Fechar
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal de Cadastro Completo de Apoio */}
            <SupportEmployeeModal
                isOpen={editingSupportEmployee !== undefined}
                onClose={() => setEditingSupportEmployee(undefined)}
                employee={editingSupportEmployee || undefined}
                currentSector={currentSector}
                onSave={handleSaveSupport}
                onDelete={handleDeleteSupport}
            />

        </div>
    );
};

export default StopManagementView;
