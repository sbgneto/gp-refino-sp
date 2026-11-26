import React, { useState, useEffect, useRef } from 'react';
import { WorkStation, WorkStationConfig } from '../types';
import { History, Calendar, Plus, Edit2, Trash2, Save, X, AlertTriangle, Loader2 } from 'lucide-react';
import {
    getWorkStationConfigHistory,
    createWorkStationConfig,
    updateWorkStationConfig,
    deleteWorkStationConfig,
    getFutureConfigs
} from '../utils/workstationConfigUtils';
import { useConfirm } from './ConfirmProvider';
import { useToast } from './ToastProvider';
import { toLocalISOString } from '../utils/dateUtils';

interface WorkstationConfigManagerProps {
    workStations: WorkStation[];
    adminStations: WorkStation[];
    onConfigurationChanged?: () => void;
    selectedStationId?: string;
    sectorId?: string;
    userId?: string;
}

const WorkstationConfigManager: React.FC<WorkstationConfigManagerProps> = ({
    workStations,
    adminStations,
    onConfigurationChanged,
    selectedStationId: initialSelectedStationId,
    sectorId,
    userId
}) => {
    const confirm = useConfirm();
    const toast = useToast();

    const [selectedStationId, setSelectedStationId] = useState<string>(initialSelectedStationId || '');
    const [selectedStationType, setSelectedStationType] = useState<'work' | 'admin'>('work');
    const [configHistory, setConfigHistory] = useState<WorkStationConfig[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [modalMode, setModalMode] = useState<'ADD' | 'EDIT'>('ADD');
    const [editingConfig, setEditingConfig] = useState<WorkStationConfig | null>(null);
    const [formData, setFormData] = useState<Partial<WorkStationConfig>>({
        effectiveFrom: '',
        effectiveUntil: '',
        minOperators: 1,
        requiredExperienceYears: 0,
        trainingDurationHours: 0,
        comment: ''
    });

    const allStations = [...workStations, ...adminStations];
    const selectedStation = allStations.find(s => s.id === selectedStationId);

    useEffect(() => {
        if (selectedStationId) {
            // Detectar tipo de estação
            const station = workStations.find(s => s.id === selectedStationId);
            if (station) {
                setSelectedStationType('work');
            } else {
                setSelectedStationType('admin');
            }
            loadConfigHistory();
        }
    }, [selectedStationId]);

    useEffect(() => {
        if (initialSelectedStationId && !selectedStationId) {
            setSelectedStationId(initialSelectedStationId);
        }
    }, [initialSelectedStationId]);

    const loadConfigHistory = async () => {
        if (!selectedStationId) return;

        setIsLoading(true);
        try {
            const history = await getWorkStationConfigHistory(selectedStationId);
            setConfigHistory(history);

            // Se não houver nenhuma configuração, criar uma padrão
            if (history.length === 0) {
                const defaultConfig = await createWorkStationConfig({
                    workStationId: selectedStationId,
                    sectorId: sectorId,
                    effectiveFrom: '2000-01-01',
                    minOperators: 1,
                    requiredExperienceYears: 0,
                    trainingDurationHours: 0,
                    comment: 'Configuração inicial padrão',
                    createdBy: userId
                });

                if (defaultConfig) {
                    const updatedHistory = await getWorkStationConfigHistory(selectedStationId);
                    setConfigHistory(updatedHistory);
                    toast.success('Configuração padrão criada automaticamente');

                    // Notificar que a configuração foi alterada
                    if (onConfigurationChanged) {
                        onConfigurationChanged();
                    }
                }
            }
        } catch (error) {
            console.error('Erro ao carregar histórico:', error);
            toast.error('Erro ao carregar histórico de configurações');
        } finally {
            setIsLoading(false);
        }
    };

    const openModal = (config?: WorkStationConfig) => {
        if (config) {
            setModalMode('EDIT');
            setEditingConfig(config);
            setFormData({
                effectiveFrom: config.effectiveFrom,
                effectiveUntil: config.effectiveUntil || '',
                minOperators: config.minOperators,
                requiredExperienceYears: config.requiredExperienceYears,
                trainingDurationHours: config.trainingDurationHours || 0,
                comment: config.comment || ''
            });
        } else {
            setModalMode('ADD');
            setEditingConfig(null);
            setFormData({
                effectiveFrom: toLocalISOString(new Date()),
                effectiveUntil: '',
                minOperators: 1,
                requiredExperienceYears: 0,
                trainingDurationHours: 0,
                comment: ''
            });
        }
        setIsModalOpen(true);
    };

    const closeModal = () => {
        setIsModalOpen(false);
        setEditingConfig(null);
        setFormData({
            effectiveFrom: '',
            effectiveUntil: '',
            minOperators: 1,
            requiredExperienceYears: 0,
            trainingDurationHours: 0,
            comment: ''
        });
    };

    // Trava contra clique duplo: o modal só fecha depois da gravação, e um
    // segundo clique em "Salvar" criava outra versão de configuração.
    const salvandoRef = useRef(false);
    const [salvando, setSalvando] = useState(false);

    const handleSave = async () => {
        if (!selectedStationId) return;

        if (!formData.effectiveFrom) {
            toast.error('Data de início é obrigatória');
            return;
        }

        if (salvandoRef.current) return;
        salvandoRef.current = true;
        setSalvando(true);
        try {
            if (modalMode === 'EDIT' && editingConfig) {
                const updated = await updateWorkStationConfig(editingConfig.id, formData);
                if (!updated) throw new Error('Falha ao atualizar configuração');
                toast.success('Configuração atualizada com sucesso');
            } else {
                const created = await createWorkStationConfig({
                    workStationId: selectedStationId,
                    sectorId: sectorId,
                    createdBy: userId,
                    ...formData as Omit<WorkStationConfig, 'id' | 'workStationId' | 'createdAt'>
                });
                if (!created) throw new Error('Falha ao criar configuração');
                toast.success('Nova configuração criada com sucesso');
            }

            closeModal();
            await loadConfigHistory();

            // Notificar que a configuração foi alterada
            if (onConfigurationChanged) {
                onConfigurationChanged();
            }
        } catch (error) {
            console.error('Erro ao salvar configuração:', error);
            toast.error('Erro ao salvar configuração');
        } finally {
            salvandoRef.current = false;
            setSalvando(false);
        }
    };

    const handleDelete = async (config: WorkStationConfig) => {
        const confirmed = await confirm({
            title: 'Excluir Configuração',
            message: `Tem certeza que deseja excluir a configuração de ${new Date(config.effectiveFrom).toLocaleDateString('pt-BR')}?`,
            confirmLabel: 'Excluir',
            cancelLabel: 'Cancelar'
        });

        if (!confirmed) return;

        try {
            const deleted = await deleteWorkStationConfig(config.id);
            if (!deleted) throw new Error('Falha ao excluir configuração');
            toast.success('Configuração excluída com sucesso');
            await loadConfigHistory();

            // Notificar que a configuração foi alterada
            if (onConfigurationChanged) {
                onConfigurationChanged();
            }
        } catch (error) {
            console.error('Erro ao excluir configuração:', error);
            toast.error('Erro ao excluir configuração');
        }
    };

    const isCurrentConfig = (config: WorkStationConfig) => {
        const now = toLocalISOString(new Date());
        return config.effectiveFrom <= now && (!config.effectiveUntil || config.effectiveUntil >= now);
    };

    const isFutureConfig = (config: WorkStationConfig) => {
        const now = toLocalISOString(new Date());
        return config.effectiveFrom > now;
    };

    const isPastConfig = (config: WorkStationConfig) => {
        const now = toLocalISOString(new Date());
        return config.effectiveUntil && config.effectiveUntil < now;
    };

    return (
        <div className="space-y-6">
            {/* Seleção de Posto - Ocultar se foi pré-selecionado */}
            {!initialSelectedStationId && (
                <div className="bg-white p-6 rounded border border-slate-300 shadow-sm">
                    <h3 className="font-bold text-lg text-slate-800 mb-4 flex items-center gap-2">
                        <History size={20} className="text-blue-600" />
                        Selecione o Posto de Trabalho
                    </h3>

                    <div className="grid grid-cols-2 gap-4">
                        <div>
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-2">Tipo de Posto</label>
                            <select
                                value={selectedStationType}
                                onChange={(e) => {
                                    setSelectedStationType(e.target.value as 'work' | 'admin');
                                    setSelectedStationId('');
                                    setConfigHistory([]);
                                }}
                                className="w-full border p-2 rounded bg-white"
                            >
                                <option value="work">Postos do Turno</option>
                                <option value="admin">Postos Administrativos</option>
                            </select>
                        </div>

                        <div>
                            <label className="block text-xs font-bold text-slate-500 uppercase mb-2">Posto</label>
                            <select
                                value={selectedStationId}
                                onChange={(e) => setSelectedStationId(e.target.value)}
                                className="w-full border p-2 rounded bg-white"
                            >
                                <option value="">Selecione um posto...</option>
                                {(selectedStationType === 'work' ? workStations : adminStations).map(station => (
                                    <option key={station.id} value={station.id}>
                                        {station.name}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>
                </div>
            )}

            {/* Lista de Configurações */}
            {selectedStationId && (
                <div className="bg-white p-6 rounded border border-slate-300 shadow-sm">
                    <div className="flex justify-between items-center mb-4">
                        <h3 className="font-bold text-lg text-slate-800 flex items-center gap-2">
                            <Calendar size={20} className="text-blue-600" />
                            Histórico de Configurações - {selectedStation?.name}
                        </h3>
                        <button
                            onClick={() => openModal()}
                            className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded text-sm font-bold flex items-center gap-2"
                        >
                            <Plus size={16} /> Nova Configuração
                        </button>
                    </div>

                    {isLoading ? (
                        <div className="text-center py-8 text-slate-500">Carregando...</div>
                    ) : configHistory.length === 0 ? (
                        <div className="text-center py-8 text-slate-500">
                            Nenhuma configuração encontrada. Clique em "Nova Configuração" para adicionar.
                        </div>
                    ) : (
                        <div className="space-y-3">
                            {configHistory.map(config => (
                                <div
                                    key={config.id}
                                    className={`border rounded-lg p-4 ${isCurrentConfig(config)
                                        ? 'border-green-500 bg-green-50'
                                        : isFutureConfig(config)
                                            ? 'border-blue-500 bg-blue-50'
                                            : 'border-slate-300 bg-slate-50'
                                        }`}
                                >
                                    <div className="flex justify-between items-start">
                                        <div className="flex-1">
                                            <div className="flex items-center gap-2 mb-2">
                                                <span className={`text-xs font-bold px-2 py-1 rounded ${isCurrentConfig(config)
                                                    ? 'bg-green-600 text-white'
                                                    : isFutureConfig(config)
                                                        ? 'bg-blue-600 text-white'
                                                        : 'bg-slate-400 text-white'
                                                    }`}>
                                                    {isCurrentConfig(config) ? 'ATUAL' : isFutureConfig(config) ? 'FUTURA' : 'HISTÓRICO'}
                                                </span>
                                                <span className="text-sm font-bold text-slate-700">
                                                    {new Date(config.effectiveFrom).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}
                                                    {config.effectiveUntil && (
                                                        <> até {new Date(config.effectiveUntil).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}</>
                                                    )}
                                                    {!config.effectiveUntil && isCurrentConfig(config) && (
                                                        <span className="text-slate-500 ml-1">(em vigor)</span>
                                                    )}
                                                </span>
                                            </div>

                                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                                                <div>
                                                    <span className="text-slate-500 text-xs">Min. Operadores:</span>
                                                    <div className="font-bold text-slate-700">{config.minOperators}</div>
                                                </div>
                                                <div>
                                                    <span className="text-slate-500 text-xs">VS automático após:</span>
                                                    <div className="font-bold text-slate-700">{config.requiredExperienceYears} anos</div>
                                                </div>
                                                <div>
                                                    <span className="text-slate-500 text-xs">Treino:</span>
                                                    <div className="font-bold text-slate-700">{config.trainingDurationHours || 0}h</div>
                                                </div>
                                            </div>

                                            {config.comment && (
                                                <div className="mt-2 text-sm text-slate-600 italic">
                                                    💬 {config.comment}
                                                </div>
                                            )}
                                        </div>

                                        <div className="flex gap-2 ml-4">
                                            <button
                                                onClick={() => openModal(config)}
                                                className="text-blue-600 hover:text-blue-800 p-2"
                                                title="Editar"
                                            >
                                                <Edit2 size={16} />
                                            </button>
                                            <button
                                                onClick={() => handleDelete(config)}
                                                className="text-red-600 hover:text-red-800 p-2"
                                                title="Excluir"
                                            >
                                                <Trash2 size={16} />
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* Modal de Edição/Criação */}
            {isModalOpen && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
                    <div className="bg-white rounded-lg shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
                        <div className="p-6 border-b border-slate-200">
                            <h3 className="text-xl font-bold text-slate-800">
                                {modalMode === 'EDIT' ? 'Editar Configuração' : 'Nova Configuração'}
                            </h3>
                            <p className="text-sm text-slate-500 mt-1">
                                {selectedStation?.name}
                            </p>
                        </div>

                        <div className="p-6 space-y-4">
                            <div className="bg-blue-50 border border-blue-200 rounded p-3 text-sm text-blue-800">
                                <AlertTriangle size={16} className="inline mr-2" />
                                <strong>Importante:</strong> Ao criar uma nova configuração com data futura, a configuração atual
                                será automaticamente encerrada na data anterior.
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
                                        Data de Início <span className="text-red-500">*</span>
                                    </label>
                                    <input
                                        type="date"
                                        value={formData.effectiveFrom || ''}
                                        onChange={(e) => setFormData({ ...formData, effectiveFrom: e.target.value })}
                                        className="w-full border p-2 rounded bg-white"
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
                                        Data de Fim (opcional)
                                    </label>
                                    <input
                                        type="date"
                                        value={formData.effectiveUntil || ''}
                                        onChange={(e) => setFormData({ ...formData, effectiveUntil: e.target.value })}
                                        className="w-full border p-2 rounded bg-white"
                                    />
                                    <p className="text-xs text-slate-500 mt-1">Deixe vazio para configuração sem fim</p>
                                </div>
                            </div>

                            <div className="grid grid-cols-3 gap-4">
                                <div>
                                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
                                        Mín. Operadores <span className="text-red-500">*</span>
                                    </label>
                                    <input
                                        type="number"
                                        min="0"
                                        max="10"
                                        value={formData.minOperators ?? 1}
                                        onChange={(e) => {
                                            let val = parseInt(e.target.value) || 0;
                                            if (val > 10) val = 10;
                                            if (val < 0) val = 0;
                                            setFormData({ ...formData, minOperators: val });
                                        }}
                                        className="w-full border p-2 rounded bg-white"
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
                                        Anos para sugerir VS
                                    </label>
                                    <input
                                        type="number"
                                        min="0"
                                        max="10"
                                        step="0.5"
                                        value={formData.requiredExperienceYears || 0}
                                        onChange={(e) => {
                                            let val = parseFloat(e.target.value) || 0;
                                            if (val > 10) val = 10;
                                            if (val < 0) val = 0;
                                            setFormData({ ...formData, requiredExperienceYears: val });
                                        }}
                                        className="w-full border p-2 rounded bg-white"
                                    />
                                    <p className="mt-1 text-[10px] text-slate-500 leading-tight">
                                        Tempo em VO após o qual a pessoa passa a VS automaticamente (a avaliação manual continua valendo por cima). Com 0, não há passagem automática e o posto não exige ninguém VS/VP na equipe (sem alerta no diário). Quem está abaixo de VS aparece com o selo do nível no diário.
                                    </p>
                                </div>

                                <div>
                                    <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
                                        Treino (horas)
                                    </label>
                                    <input
                                        type="number"
                                        min="0"
                                        max="1000"
                                        value={formData.trainingDurationHours || 0}
                                        onChange={(e) => {
                                            let val = parseInt(e.target.value) || 0;
                                            if (val > 1000) val = 1000;
                                            if (val < 0) val = 0;
                                            setFormData({ ...formData, trainingDurationHours: val });
                                        }}
                                        className="w-full border p-2 rounded bg-white"
                                    />
                                    <p className="mt-1 text-[10px] text-slate-500 leading-tight">
                                        Especifica que um posto de trabalho precisa de conhecimento prévio para operar, este posto vai aparecer na lista de conhecimentos para atribuir a empregados.
                                    </p>
                                </div>
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
                                    Comentário/Justificativa
                                </label>
                                <textarea
                                    value={formData.comment || ''}
                                    maxLength={500}
                                    onChange={(e) => setFormData({ ...formData, comment: e.target.value })}
                                    placeholder="Ex: Aumento de demanda, mudança de processo, etc."
                                    className="w-full border p-2 rounded bg-white h-20 resize-none"
                                />
                            </div>
                        </div>

                        <div className="p-6 border-t border-slate-200 flex justify-end gap-2">
                            <button
                                onClick={closeModal}
                                className="px-4 py-2 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 font-bold flex items-center gap-2"
                            >
                                <X size={16} /> Cancelar
                            </button>
                            <button
                                onClick={handleSave}
                                disabled={salvando}
                                className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 font-bold flex items-center gap-2 disabled:opacity-50 disabled:cursor-wait"
                            >
                                {salvando ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Salvar
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default WorkstationConfigManager;
