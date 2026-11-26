import React, { useEffect, useState } from 'react';
import { ChevronRight, Plus, Trash2, AlertCircle, Check, Clock, Archive, X, Save, Users, Calendar, Edit, RotateCcw } from 'lucide-react';
import { ShiftCycle, ShiftGroupConfig, ShiftConfig, User } from '../types';
import { toLocalISOString, addDays } from '../utils/dateUtils';
import { supabase } from '../supabase';
import { useToast } from './ToastProvider';
import { useConfirm } from './ConfirmProvider';
import { exigirOk } from '../utils/supabaseErro';

type ManagerTab = 'CICLOS' | 'GRUPOS' | 'TURNOS';
type EditorView = 'LIST' | 'EDIT_CYCLE' | 'NEW_TABLE';

interface Props {
  shiftCycles: ShiftCycle[];
  shiftGroups: ShiftGroupConfig[];
  shifts: ShiftConfig[];
  sectorId: string;
  currentUser: User;
  onUpdate: (cycles: ShiftCycle[], groups: ShiftGroupConfig[], shifts: ShiftConfig[], endDateToClear?: string) => void;
  onTabChange?: (tab: ManagerTab) => void;
}

const DEFAULT_COLORS = [
  'bg-blue-300', 'bg-blue-500', 'bg-green-300', 'bg-green-500',
  'bg-yellow-300', 'bg-yellow-500', 'bg-red-300', 'bg-red-500',
  'bg-purple-300', 'bg-purple-500', 'bg-pink-300', 'bg-pink-500',
  'bg-orange-300', 'bg-orange-500', 'bg-teal-300', 'bg-teal-500',
  'bg-indigo-300', 'bg-indigo-500', 'bg-cyan-300', 'bg-cyan-500',
  'bg-lime-300', 'bg-lime-500', 'bg-emerald-300', 'bg-emerald-500',
  'bg-amber-300', 'bg-amber-500', 'bg-rose-300', 'bg-rose-500',
  'bg-violet-300', 'bg-violet-500', 'bg-fuchsia-300', 'bg-fuchsia-500'
];

const ShiftCycleManager: React.FC<Props> = ({
  shiftCycles,
  shiftGroups,
  shifts,
  sectorId,
  currentUser,
  onUpdate,
  onTabChange,
}) => {
  const toast = useToast();
  const confirm = useConfirm();
  const [isLoading, setIsLoading] = useState(false);
  const today = toLocalISOString(new Date());

  // Estado de navegação
  const [currentView, setCurrentView] = useState<EditorView>('LIST');
  const [editingCycle, setEditingCycle] = useState<ShiftCycle | null>(null);

  // Form para nova tabela ou edição
  const [formData, setFormData] = useState<{
    effectiveFrom: string;
    effectiveUntil: string | null;
    baseDate: string;
    cycleLength: number;
    hasReinforcement: boolean;
    matrix: Record<number, Record<string, string>>;
    reinforcementMatrix: Record<number, Record<string, string>>;
    comment: string;
    groups: ShiftGroupConfig[];
    shiftsConfig: ShiftConfig[];
  } | null>(null);

  useEffect(() => {
    onTabChange?.('CICLOS');
  }, [onTabChange]);

  // ============================================
  // Helpers
  // ============================================
  const getCycleStatus = (cycle: ShiftCycle): 'CURRENT' | 'FUTURE' | 'PAST' => {
    const from = cycle.effectiveFrom || '2022-02-18';
    const until = cycle.effectiveUntil;

    if (from > today) return 'FUTURE';
    if (until && until < today) return 'PAST';
    return 'CURRENT';
  };

  const sortedCycles = [...shiftCycles].sort((a, b) =>
    (b.effectiveFrom || '').localeCompare(a.effectiveFrom || '')
  );

  // ============================================
  // Iniciar criação de nova tabela
  // ============================================
  const handleStartNewTable = () => {
    // Usar ciclo atual como template se existir
    const currentCycle = shiftCycles.find(c => getCycleStatus(c) === 'CURRENT') || shiftCycles[0];

    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);

    setFormData({
      effectiveFrom: toLocalISOString(tomorrow),
      effectiveUntil: null,
      baseDate: toLocalISOString(tomorrow), // Default para a data de início para um recomeço limpo
      cycleLength: currentCycle?.cycleLength || 35,
      hasReinforcement: currentCycle?.hasReinforcement ?? true,
      matrix: currentCycle?.matrix ? JSON.parse(JSON.stringify(currentCycle.matrix)) : {},
      reinforcementMatrix: currentCycle?.reinforcementMatrix ? JSON.parse(JSON.stringify(currentCycle.reinforcementMatrix)) : {},
      comment: '',
      groups: currentCycle?.groups?.map(g => ({ ...g })) || [
        { id: 'G1', name: 'GRUPO 1', code: 'G1', color: 'bg-blue-300' },
        { id: 'G2', name: 'GRUPO 2', code: 'G2', color: 'bg-green-300' },
        { id: 'G3', name: 'GRUPO 3', code: 'G3', color: 'bg-yellow-300' },
        { id: 'G4', name: 'GRUPO 4', code: 'G4', color: 'bg-purple-400' },
        { id: 'G5', name: 'GRUPO 5', code: 'G5', color: 'bg-orange-300' },
      ],
      shiftsConfig: currentCycle?.shiftsConfig?.map(s => ({ ...s })) || [
        { id: 'DIA', name: 'DIA', startTime: '07:45', duration: 12 },
        { id: 'NOITE', name: 'NOITE', startTime: '19:45', duration: 12 },
      ],
    });
    setCurrentView('NEW_TABLE');
  };

  // ============================================
  // Editar ciclo existente
  // ============================================
  const handleEditCycle = (cycle: ShiftCycle) => {
    setEditingCycle(cycle);
    setFormData({
      effectiveFrom: cycle.effectiveFrom || '2022-02-18',
      effectiveUntil: cycle.effectiveUntil || null,
      baseDate: cycle.baseDate,
      cycleLength: cycle.cycleLength,
      hasReinforcement: cycle.hasReinforcement,
      matrix: JSON.parse(JSON.stringify(cycle.matrix || {})),
      reinforcementMatrix: JSON.parse(JSON.stringify(cycle.reinforcementMatrix || {})),
      comment: cycle.comment || '',
      groups: cycle.groups?.map(g => ({ ...g })) || [],
      shiftsConfig: cycle.shiftsConfig?.map(s => ({ ...s })) || [],
    });
    setCurrentView('EDIT_CYCLE');
  };

  // ============================================
  // Salvar nova tabela
  // ============================================
  const handleSaveNewTable = async () => {
    if (!formData) return;

    // Validações
    if (!formData.effectiveFrom) {
      toast.error('Data de vigência é obrigatória');
      return;
    }
    if (formData.groups.length === 0) {
      toast.error('Adicione pelo menos um grupo');
      return;
    }
    if (formData.shiftsConfig.length === 0) {
      toast.error('Adicione pelo menos um turno');
      return;
    }

    // Validação de unicidade de Nomes de Turno
    const shiftNames = formData.shiftsConfig.map(s => s.name.toUpperCase());
    const hasDuplicateShifts = shiftNames.some((name, idx) => shiftNames.indexOf(name) !== idx);
    if (hasDuplicateShifts) {
      toast.error('Existem turnos com nomes duplicados nesta tabela.');
      return;
    }

    // Validação de unicidade de Siglas de Grupo
    const groupCodes = formData.groups.map(g => g.code.toUpperCase());
    const hasDuplicateGroups = groupCodes.some((code, idx) => groupCodes.indexOf(code) !== idx);
    if (hasDuplicateGroups) {
      toast.error('Existem grupos com códigos/siglas duplicados nesta tabela.');
      return;
    }

    setIsLoading(true);
    try {
      const newId = crypto.randomUUID();
      const now = new Date().toISOString();

      // Fechar ciclo atual se ele não tiver data de fim ou se a data de fim for após a nova escala
      const currentCycle = shiftCycles.find(c => getCycleStatus(c) === 'CURRENT');
      if (currentCycle && (!currentCycle.effectiveUntil || currentCycle.effectiveUntil >= formData.effectiveFrom)) {
        // O fechamento será persistido pelo updateShiftCycles no App.tsx via onUpdate abaixo.
      }

      // Criar novo ciclo com grupos e turnos embutidos
      const newCycle: ShiftCycle = {
        id: newId,
        sectorId,
        baseDate: formData.baseDate,
        cycleLength: formData.cycleLength,
        hasReinforcement: formData.hasReinforcement,
        matrix: formData.matrix,
        reinforcementMatrix: formData.reinforcementMatrix,
        groups: formData.groups,
        shiftsConfig: formData.shiftsConfig,
        effectiveFrom: formData.effectiveFrom,
        effectiveUntil: formData.effectiveUntil || undefined,
        createdAt: now,
        createdBy: currentUser.id,
        comment: formData.comment,
      };

      // A persistência agora é delegada totalmente ao onUpdate (App.tsx)

      // Atualizar estado local
      const updatedCycles = (currentCycle && (!currentCycle.effectiveUntil || currentCycle.effectiveUntil >= formData.effectiveFrom))
        ? shiftCycles.map(c => c.id === currentCycle.id
          ? { ...c, effectiveUntil: addDays(formData.effectiveFrom, -1) }
          : c)
        : [...shiftCycles];

      let endDateToClear: string | undefined = undefined;
      if (formData.effectiveUntil) {
        const confirmClear = await confirm({
          title: 'Confirmar Término',
          message: `Você definiu uma data de término (${formData.effectiveUntil}). Todas as alocações deste setor APÓS esta data serão removidas. Deseja prosseguir?`,
          confirmLabel: 'Sim, prosseguir',
          cancelLabel: 'Cancelar'
        });
        if (!confirmClear) {
          setIsLoading(false);
          return;
        }
        endDateToClear = formData.effectiveUntil;
      }

      onUpdate([...updatedCycles, newCycle], formData.groups, formData.shiftsConfig, endDateToClear);

      toast.success('Nova tabela de ciclo criada com sucesso!');
      setFormData(null);
      setCurrentView('LIST');
    } catch (e) {
      console.error(e);
      toast.error('Erro ao criar tabela de ciclo');
    } finally {
      setIsLoading(false);
    }
  };

  // ============================================
  // Atualizar ciclo existente
  // ============================================
  const handleUpdateCycle = async () => {
    if (!formData || !editingCycle) return;

    // Validação de unicidade de Nomes de Turno
    const shiftNames = formData.shiftsConfig.map(s => s.name.toUpperCase());
    const hasDuplicateShifts = shiftNames.some((name, idx) => shiftNames.indexOf(name) !== idx);
    if (hasDuplicateShifts) {
      toast.error('Existem turnos com nomes duplicados nesta tabela.');
      return;
    }

    // Validação de unicidade de Siglas de Grupo
    const groupCodes = formData.groups.map(g => g.code.toUpperCase());
    const hasDuplicateGroups = groupCodes.some((code, idx) => groupCodes.indexOf(code) !== idx);
    if (hasDuplicateGroups) {
      toast.error('Existem grupos com códigos/siglas duplicados nesta tabela.');
      return;
    }

    setIsLoading(true);
    try {
      const updatedCycle: ShiftCycle = {
        ...editingCycle,
        baseDate: formData.baseDate,
        cycleLength: formData.cycleLength,
        hasReinforcement: formData.hasReinforcement,
        matrix: formData.matrix,
        reinforcementMatrix: formData.reinforcementMatrix,
        groups: formData.groups,
        shiftsConfig: formData.shiftsConfig,
        effectiveFrom: formData.effectiveFrom,
        effectiveUntil: formData.effectiveUntil || undefined,
        comment: formData.comment,
      };

      // A persistência agora é delegada totalmente ao onUpdate (App.tsx)
      // O App.tsx cuidará do upsert de todos os ciclos afetados.

      let endDateToClear: string | undefined = undefined;
      if (formData.effectiveUntil && formData.effectiveUntil !== editingCycle.effectiveUntil) {
        const confirmClear = await confirm({
          title: 'Confirmar Alteração',
          message: `Você alterou a data de término (${formData.effectiveUntil}). Todas as alocações deste setor APÓS esta data serão removidas. Deseja prosseguir?`,
          confirmLabel: 'Sim, prosseguir',
          cancelLabel: 'Cancelar'
        });
        if (!confirmClear) {
          setIsLoading(false);
          return;
        }
        endDateToClear = formData.effectiveUntil;
      }

      const updatedCycles = shiftCycles.map(c =>
        c.id === editingCycle.id ? updatedCycle : c
      );

      onUpdate(updatedCycles, formData.groups, formData.shiftsConfig, endDateToClear);

      toast.success('Ciclo atualizado com sucesso!');
      setEditingCycle(null);
      setFormData(null);
      setCurrentView('LIST');
    } catch (e) {
      console.error(e);
      toast.error('Erro ao atualizar ciclo');
    } finally {
      setIsLoading(false);
    }
  };

  // ============================================
  // Deletar ciclo futuro
  // ============================================
  const handleDeleteCycle = async (cycle: ShiftCycle) => {
    if (getCycleStatus(cycle) !== 'FUTURE') {
      toast.error('Só é possível excluir ciclos futuros');
      return;
    }

    if (!(await confirm({
      title: 'Excluir Ciclo',
      message: 'Tem certeza que deseja excluir este ciclo futuro?',
      confirmLabel: 'Excluir',
      cancelLabel: 'Cancelar',
      isDanger: true
    }))) return;

    setIsLoading(true);
    try {
      // Delegar exclusão para o estado (o App.tsx precisará lidar com a exclusão física se necessário, 
      // ou faremos upsert do array filtrado).
      const updatedCycles = shiftCycles.filter(c => c.id !== cycle.id);

      // Chamada especial para o App.tsx saber que houve uma exclusão física?
      // Por enquanto, o App.tsx faz upsert de tudo. Se deletarmos aqui, o App.tsx 
      // precisaria de uma lógica de syncDelete.

      // Para ciclos futuros, vamos apenas filtrar do array. 
      // Mas para o banco sumir com ele, vamos incluir uma chamada de exclusão aqui
      // ou mudar a lógica do App.tsx. 
      // MANTENDO DELETE AQUI por ser uma ação destrutiva isolada e rara.
      await exigirOk(supabase.from('shift_cycles').delete().eq('id', cycle.id), 'excluir a versão do ciclo de turnos');

      onUpdate(updatedCycles, shiftGroups, shifts);
      toast.success('Ciclo excluído com sucesso!');
    } catch (e) {
      console.error(e);
      toast.error('Erro ao excluir ciclo');
    } finally {
      setIsLoading(false);
    }
  };

  // ============================================
  // Helpers para form de grupos
  // ============================================
  const addGroup = () => {
    if (!formData) return;
    const nextNum = formData.groups.length + 1;
    const newGroup: ShiftGroupConfig = {
      id: `G${nextNum}`,
      name: `GRUPO ${nextNum}`,
      code: `G${nextNum}`,
      color: DEFAULT_COLORS[(nextNum - 1) % DEFAULT_COLORS.length],
    };
    setFormData({ ...formData, groups: [...formData.groups, newGroup] });
  };

  const updateGroup = (index: number, field: keyof ShiftGroupConfig, value: string) => {
    if (!formData) return;
    const updated = [...formData.groups];
    const finalValue = (field === 'name' || field === 'code') ? value.toUpperCase() : value;
    updated[index] = { ...updated[index], [field]: finalValue };
    // Manter id = code
    if (field === 'code') {
      updated[index].id = finalValue;
    }
    setFormData({ ...formData, groups: updated });
  };

  const removeGroup = (index: number) => {
    if (!formData) return;
    setFormData({ ...formData, groups: formData.groups.filter((_, i) => i !== index) });
  };

  // ============================================
  // Helpers para form de turnos
  // ============================================
  const addShift = () => {
    if (!formData) return;
    const nextNum = formData.shiftsConfig.length + 1;
    const newShift: ShiftConfig = {
      id: `TURNO${nextNum}`,
      name: `TURNO ${nextNum}`,
      startTime: '00:00',
      duration: 8,
    };
    setFormData({ ...formData, shiftsConfig: [...formData.shiftsConfig, newShift] });
  };

  const updateShift = (index: number, field: keyof ShiftConfig, value: string | number) => {
    if (!formData) return;
    const updated = [...formData.shiftsConfig];
    const finalValue = (field === 'name' && typeof value === 'string') ? value.toUpperCase() : value;
    updated[index] = { ...updated[index], [field]: finalValue };
    // Manter id = name
    if (field === 'name') {
      updated[index].id = finalValue as string;
    }
    setFormData({ ...formData, shiftsConfig: updated });
  };

  const removeShift = (index: number) => {
    if (!formData) return;
    setFormData({ ...formData, shiftsConfig: formData.shiftsConfig.filter((_, i) => i !== index) });
  };

  // ============================================
  // Renderizar lista de ciclos
  // ============================================
  const renderCycleList = () => (
    <div className="space-y-4">
      <div className="flex justify-between items-center mb-4">
        <h3 className="text-lg font-bold text-slate-800">Tabelas de Ciclo</h3>
        <button
          onClick={handleStartNewTable}
          className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 transition"
        >
          <Plus size={18} />
          Nova Tabela
        </button>
      </div>

      {sortedCycles.length === 0 ? (
        <div className="text-center py-8 text-slate-500">
          <Calendar size={48} className="mx-auto mb-2 opacity-50" />
          <p>Nenhuma tabela de ciclo cadastrada</p>
        </div>
      ) : (
        <div className="space-y-3">
          {sortedCycles.map(cycle => {
            const status = getCycleStatus(cycle);
            const statusConfig = {
              CURRENT: { color: 'bg-blue-50 border-blue-300', badge: '✅ VIGENTE', badgeColor: 'bg-blue-200 text-blue-800' },
              FUTURE: { color: 'bg-amber-50 border-amber-300', badge: '⏰ FUTURO', badgeColor: 'bg-amber-200 text-amber-800' },
              PAST: { color: 'bg-slate-50 border-slate-300', badge: '📦 HISTÓRICO', badgeColor: 'bg-slate-200 text-slate-800' },
            };
            const config = statusConfig[status];

            return (
              <div key={cycle.id} className={`border-2 ${config.color} rounded-lg p-4 transition-all`}>
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <h4 className="font-semibold text-slate-800">
                        Ciclo de {cycle.cycleLength} dias
                      </h4>
                      <span className={`text-xs font-bold px-2 py-1 rounded ${config.badgeColor}`}>
                        {config.badge}
                      </span>
                    </div>
                    <div className="text-sm text-slate-600">
                      <div>📅 Vigência: {(cycle.effectiveFrom || '2022-02-18').split('-').reverse().join('/')} até {cycle.effectiveUntil ? cycle.effectiveUntil.split('-').reverse().join('/') : '∞'}</div>
                      <div className="mt-1">👥 {cycle.groups?.length || 0} grupos • ⏰ {cycle.shiftsConfig?.length || 0} turnos</div>
                      {cycle.comment && <div className="mt-1 italic text-slate-500">💬 {cycle.comment}</div>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => handleEditCycle(cycle)}
                      className="text-slate-600 hover:text-slate-900 hover:bg-slate-100 p-2 rounded transition"
                      title="Editar"
                    >
                      <Edit size={18} />
                    </button>
                    {status === 'FUTURE' && (
                      <button
                        onClick={() => handleDeleteCycle(cycle)}
                        className="text-red-500 hover:text-red-700 hover:bg-red-50 p-2 rounded transition"
                        title="Excluir"
                      >
                        <Trash2 size={18} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  // ============================================
  // Renderizar form de edição/criação
  // ============================================
  const renderCycleForm = () => {
    if (!formData) return null;

    const isEditing = !!editingCycle;

    return (
      <div className="space-y-6">
        <div className="flex justify-between items-center mb-4">
          <h3 className="text-lg font-bold text-slate-800">
            {isEditing ? 'Editar Tabela de Ciclo' : 'Nova Tabela de Ciclo'}
          </h3>
          <button
            onClick={() => {
              setFormData(null);
              setEditingCycle(null);
              setCurrentView('LIST');
            }}
            className="text-slate-500 hover:text-slate-700"
          >
            <X size={24} />
          </button>
        </div>

        {/* Dados básicos */}
        <div className="bg-white border rounded-lg p-4 space-y-4">
          <h4 className="font-semibold text-slate-700 flex items-center gap-2">
            <Calendar size={18} />
            Configuração do Ciclo
          </h4>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-600 mb-1">Início da Vigência</label>
              <input
                type="date"
                value={formData.effectiveFrom}
                onChange={e => setFormData({ ...formData, effectiveFrom: e.target.value })}
                className="w-full border rounded px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-600 mb-1">Fim da Vigência</label>
              <input
                type="date"
                value={formData.effectiveUntil || ''}
                onChange={e => setFormData({ ...formData, effectiveUntil: e.target.value || null })}
                className="w-full border rounded px-3 py-2 text-sm"
              />
              <p className="text-[10px] text-slate-400 mt-1">Vazio = Vigente Indefinidamente</p>
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-sm font-medium text-slate-600">Data Base</label>
                <button
                  type="button"
                  onClick={() => setFormData({ ...formData, baseDate: formData.effectiveFrom })}
                  className="text-[10px] text-blue-600 hover:text-blue-800 flex items-center gap-0.5"
                  title="Reiniciar a contagem do ciclo a partir da data de início"
                >
                  <RotateCcw size={10} />
                  Reiniciar aqui
                </button>
              </div>
              <input
                type="date"
                value={formData.baseDate}
                onChange={e => setFormData({ ...formData, baseDate: e.target.value })}
                className="w-full border rounded px-3 py-2 text-sm"
              />
              <p className="text-[10px] text-slate-400 mt-1">Determina o início da rotação</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-600 mb-1">Duração (dias)</label>
              <input
                type="number"
                min={1}
                max={70}
                value={formData.cycleLength}
                onChange={e => {
                  let val = parseInt(e.target.value) || 1;
                  if (val > 70) val = 70;
                  if (val < 1) val = 1;
                  setFormData({ ...formData, cycleLength: val });
                }}
                className="w-full border rounded px-3 py-2 text-sm"
              />
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.hasReinforcement}
                  onChange={e => setFormData({ ...formData, hasReinforcement: e.target.checked })}
                  className="w-4 h-4"
                />
                <span className="text-sm text-slate-600">Tem reforço</span>
              </label>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-600 mb-1">Comentário (opcional)</label>
            <input
              type="text"
              maxLength={200}
              value={formData.comment}
              onChange={e => setFormData({ ...formData, comment: e.target.value })}
              placeholder="Motivo da alteração..."
              className="w-full border rounded px-3 py-2 text-sm"
            />
          </div>
        </div>

        {/* Grupos */}
        <div className="bg-white border rounded-lg p-4 space-y-4">
          <div className="flex justify-between items-center">
            <h4 className="font-semibold text-slate-700 flex items-center gap-2">
              <Users size={18} />
              Grupos de Turno ({formData.groups.length})
            </h4>
            <button
              onClick={addGroup}
              className="text-sm flex items-center gap-1 text-blue-600 hover:text-blue-800"
            >
              <Plus size={16} />
              Adicionar Grupo
            </button>
          </div>

          <div className="space-y-2">
            {formData.groups.map((group, index) => (
              <div key={index} className="flex items-center gap-2 p-2 bg-slate-50 rounded">
                <div className={`w-6 h-6 rounded ${group.color}`}></div>
                <input
                  type="text"
                  value={group.name}
                  maxLength={10}
                  onChange={e => updateGroup(index, 'name', e.target.value)}
                  placeholder="Nome"
                  className="flex-1 border rounded px-2 py-1 text-sm uppercase"
                />
                <input
                  type="text"
                  value={group.code}
                  maxLength={3}
                  onChange={e => updateGroup(index, 'code', e.target.value)}
                  placeholder="Código"
                  className="w-20 border rounded px-2 py-1 text-sm uppercase"
                />
                <div className="grid grid-cols-8 gap-1 p-1.5 border rounded-lg bg-white max-w-[210px]">
                  {DEFAULT_COLORS.map(color => (
                    <button
                      key={color}
                      onClick={() => updateGroup(index, 'color', color)}
                      className={`w-4 h-4 rounded-full transition-all hover:scale-125 shrink-0 ${color} ${group.color === color ? 'ring-2 ring-blue-600 ring-offset-1 z-10' : 'border border-slate-200 hover:border-slate-400'}`}
                      title={color.replace('bg-', '').replace('-', ' ')}
                    />
                  ))}
                </div>
                <button
                  onClick={() => removeGroup(index)}
                  className="text-red-500 hover:text-red-700 p-1"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Turnos */}
        <div className="bg-white border rounded-lg p-4 space-y-4">
          <div className="flex justify-between items-center">
            <h4 className="font-semibold text-slate-700 flex items-center gap-2">
              <Clock size={18} />
              Turnos ({formData.shiftsConfig.length})
            </h4>
            <button
              onClick={addShift}
              className="text-sm flex items-center gap-1 text-blue-600 hover:text-blue-800"
            >
              <Plus size={16} />
              Adicionar Turno
            </button>
          </div>

          <div className="space-y-2">
            {formData.shiftsConfig.map((shift, index) => (
              <div key={index} className="flex items-center gap-2 p-2 bg-slate-50 rounded">
                <input
                  type="text"
                  value={shift.name}
                  maxLength={10}
                  onChange={e => updateShift(index, 'name', e.target.value)}
                  placeholder="Nome"
                  className="flex-1 border rounded px-2 py-1 text-sm uppercase"
                />
                <input
                  type="time"
                  value={shift.startTime}
                  onChange={e => updateShift(index, 'startTime', e.target.value)}
                  className="border rounded px-2 py-1 text-sm"
                />
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    min={1}
                    max={24}
                    value={shift.duration}
                    onChange={e => {
                      let val = parseInt(e.target.value) || 1;
                      if (val > 24) val = 24;
                      if (val < 1) val = 1;
                      updateShift(index, 'duration', val);
                    }}
                    className="w-16 border rounded px-2 py-1 text-sm"
                  />
                  <span className="text-xs text-slate-500">h</span>
                </div>
                <button
                  onClick={() => removeShift(index)}
                  className="text-red-500 hover:text-red-700 p-1"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Matriz de Escalas */}
        <div className="bg-white border rounded-lg p-4 space-y-4">
          <h4 className="font-semibold text-slate-700 flex items-center gap-2">
            <Calendar size={18} />
            Matriz de Escalas (Dia do Ciclo × Turno → Grupo)
          </h4>

          {formData.groups.length > 0 && formData.shiftsConfig.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr>
                    <th className="border p-2 bg-slate-100">Dia</th>
                    {formData.shiftsConfig.map((s, sIdx) => {
                      const shiftKey = (s.id || s.name || `shift-${sIdx}`).toString();
                      return <th key={shiftKey} className="border p-2 bg-slate-100">{s.name}</th>;
                    })}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: Math.min(formData.cycleLength, 35) }, (_, dayIdx) => (
                    <tr key={dayIdx}>
                      <td className="border p-2 text-center font-medium bg-slate-50">{dayIdx + 1}</td>
                      {formData.shiftsConfig.map((shift, shiftIdx) => {
                        const shiftKey = (shift.id || shift.name || `shift-${shiftIdx}`).toString();
                        // Buscar valor: tenta pelo id, depois pelo name (compatibilidade)
                        const dayData = formData.matrix[dayIdx] || {};
                        const currentValue = dayData[shiftKey] || dayData[shift.id] || dayData[shift.name] || '';

                        return (
                          <td key={shiftKey} className="border p-1">
                            <select
                              value={currentValue}
                              onChange={e => {
                                const newMatrix = { ...formData.matrix };
                                if (!newMatrix[dayIdx]) newMatrix[dayIdx] = {};
                                // Salvar em chave estável para evitar espelhamento entre colunas sem id.
                                newMatrix[dayIdx][shiftKey] = e.target.value;
                                setFormData({ ...formData, matrix: newMatrix });
                              }}
                              className="w-full border-0 bg-transparent text-center text-sm"
                            >
                              <option value="">-</option>
                              {formData.groups.map(g => (
                                <option key={g.code} value={g.code}>{g.code}</option>
                              ))}
                            </select>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              {formData.cycleLength > 35 && (
                <p className="text-xs text-slate-500 mt-2">
                  Mostrando apenas os primeiros 35 dias. A matriz completa será salva.
                </p>
              )}
            </div>
          ) : (
            <p className="text-slate-500 text-sm">Adicione grupos e turnos para configurar a matriz.</p>
          )}
        </div>

        {/* Matriz de Reforço */}
        {formData.hasReinforcement && (
          <div className="bg-white border rounded-lg p-4 space-y-4">
            <h4 className="font-semibold text-slate-700 flex items-center gap-2">
              <Calendar size={18} />
              Matriz de Reforço (Dia do Ciclo × Turno → Grupo de Reforço)
            </h4>

            {formData.groups.length > 0 && formData.shiftsConfig.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr>
                      <th className="border p-2 bg-amber-100">Dia</th>
                      {formData.shiftsConfig.map((s, sIdx) => {
                        const shiftKey = (s.id || s.name || `shift-${sIdx}`).toString();
                        return <th key={shiftKey} className="border p-2 bg-amber-100">{s.name}</th>;
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: Math.min(formData.cycleLength, 35) }, (_, dayIdx) => (
                      <tr key={dayIdx}>
                        <td className="border p-2 text-center font-medium bg-amber-50">{dayIdx + 1}</td>
                        {formData.shiftsConfig.map((shift, shiftIdx) => {
                          const shiftKey = (shift.id || shift.name || `shift-${shiftIdx}`).toString();
                          // Buscar valor: tenta pelo id, depois pelo name (compatibilidade)
                          const dayData = formData.reinforcementMatrix[dayIdx] || {};
                          const currentValue = dayData[shiftKey] || dayData[shift.id] || dayData[shift.name] || '';

                          return (
                            <td key={shiftKey} className="border p-1 bg-amber-50/30">
                              <select
                                value={currentValue}
                                onChange={e => {
                                  const newMatrix = { ...formData.reinforcementMatrix };
                                  if (!newMatrix[dayIdx]) newMatrix[dayIdx] = {};
                                  // Salvar em chave estável para evitar espelhamento entre colunas sem id.
                                  newMatrix[dayIdx][shiftKey] = e.target.value;
                                  setFormData({ ...formData, reinforcementMatrix: newMatrix });
                                }}
                                className="w-full border-0 bg-transparent text-center text-sm"
                              >
                                <option value="">-</option>
                                {formData.groups.map(g => (
                                  <option key={g.code} value={g.code}>{g.code}</option>
                                ))}
                              </select>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {formData.cycleLength > 35 && (
                  <p className="text-xs text-slate-500 mt-2">
                    Mostrando apenas os primeiros 35 dias. A matriz completa será salva.
                  </p>
                )}
              </div>
            ) : (
              <p className="text-slate-500 text-sm">Adicione grupos e turnos para configurar a matriz de reforço.</p>
            )}
          </div>
        )}

        {/* Botões de ação */}
        <div className="flex justify-end gap-3">
          <button
            onClick={() => {
              setFormData(null);
              setEditingCycle(null);
              setCurrentView('LIST');
            }}
            className="px-4 py-2 border rounded text-slate-600 hover:bg-slate-50"
            disabled={isLoading}
          >
            Cancelar
          </button>
          <button
            onClick={isEditing ? handleUpdateCycle : handleSaveNewTable}
            disabled={isLoading}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50"
          >
            {isLoading ? (
              <>Salvando...</>
            ) : (
              <>
                <Save size={18} />
                {isEditing ? 'Salvar Alterações' : 'Criar Tabela'}
              </>
            )}
          </button>
        </div>
      </div>
    );
  };

  // ============================================
  // Render principal
  // ============================================
  return (
    <div className="bg-slate-50 rounded-lg p-4">
      {currentView === 'LIST' && renderCycleList()}
      {(currentView === 'NEW_TABLE' || currentView === 'EDIT_CYCLE') && renderCycleForm()}
    </div>
  );
};

export default ShiftCycleManager;
